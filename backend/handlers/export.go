package handlers

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

const (
	currentBackupSchemaVersion = 2
	maxBackupRestoreBytes      = 25 << 20 // 25 MB max backup restore JSON size
)

var (
	validMap3DVersionKeyPattern = regexp.MustCompile(`^v[1-9][0-9]*$`)
	map3DVersionFilenamePattern = regexp.MustCompile(`^custom_3d_overrides_v([1-9][0-9]*)\.json$`)
)

// cleanupStaleMap3DVersionFilesUnlocked removes custom_3d_overrides_v*.json files whose version ID
// is not present in keepVersionIDs. Caller must hold map3DMu.Lock().
func cleanupStaleMap3DVersionFilesUnlocked(dir string, keepVersionIDs map[uint]bool) int {
	entries, err := os.ReadDir(dir)
	if err != nil {
		if !os.IsNotExist(err) {
			log.Printf("[BackupRestore] Warning: failed to scan %s for stale 3D files: %v", dir, err)
		}
		return 0
	}
	removed := 0
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		matches := map3DVersionFilenamePattern.FindStringSubmatch(entry.Name())
		if len(matches) != 2 {
			continue
		}
		vid64, parseErr := strconv.ParseUint(matches[1], 10, 64)
		if parseErr != nil || vid64 == 0 {
			continue
		}
		if keepVersionIDs[uint(vid64)] {
			continue
		}
		fullPath := filepath.Join(dir, entry.Name())
		if rmErr := os.Remove(fullPath); rmErr != nil && !os.IsNotExist(rmErr) {
			log.Printf("[BackupRestore] Warning: failed to remove stale 3D file %s: %v", fullPath, rmErr)
			continue
		}
		removed++
	}
	return removed
}

// BackupPayload defines the complete JSON backup structure exported by GET /api/admin/export.
type BackupPayload struct {
	SchemaVersion         int                              `json:"schema_version"`
	ExportedAt            string                           `json:"exported_at"`
	Hospital              string                           `json:"hospital"`
	MapVersions           []models.MapVersion              `json:"map_versions"`
	MapNodes              []models.MapNode                 `json:"map_nodes"`
	MapEdges              []models.MapEdge                 `json:"map_edges"`
	Categories            []models.Category                `json:"categories"`
	Departments           []models.Department              `json:"departments"`
	ServicePoints         []models.ServicePoint            `json:"service_points"`
	Announcements         []models.Announcement            `json:"announcements"`
	SurveyTracks          []models.SurveyTrack             `json:"survey_tracks"`
	MapLegendItems        []models.MapLegendItem           `json:"map_legend_items"`
	QuickMenus            []models.QuickMenuButton         `json:"quick_menus"`
	Map3DOverrides        Map3DOverridesPayload            `json:"map_3d_overrides"`
	Map3DVersions         map[string]Map3DOverridesPayload `json:"map_3d_versions"`
	ReferencedUploadFiles []string                         `json:"referenced_upload_files"`
}

// parsedBackupRestore holds validated collections parsed from an uploaded backup JSON.
type parsedBackupRestore struct {
	SchemaVersion     int
	ExportedAt        string
	MapVersions       []models.MapVersion
	HasMapVersions    bool
	MapNodes          []models.MapNode
	MapEdges          []models.MapEdge
	Categories        []models.Category
	Departments       []models.Department
	ServicePoints     []models.ServicePoint
	Announcements     []models.Announcement
	SurveyTracks      []models.SurveyTrack
	MapLegendItems    []models.MapLegendItem
	HasMapLegendItems bool
	QuickMenus        []models.QuickMenuButton
	HasQuickMenus     bool
	Map3DOverrides    Map3DOverridesPayload
	HasMap3DOverrides bool
	Map3DVersions     map[string]Map3DOverridesPayload
	HasMap3DVersions  bool
}

// collectAllMap3DVersionPayloads reads every versioned 3D override JSON file inside dir
// (e.g. data/map3d/custom_3d_overrides_v20.json -> key "v20"). Always returns a non-nil map.
func collectAllMap3DVersionPayloads(dir string) map[string]Map3DOverridesPayload {
	result := make(map[string]Map3DOverridesPayload)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return result
	}

	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasPrefix(name, "custom_3d_overrides_v") || !strings.HasSuffix(name, ".json") {
			continue
		}
		versionKey := strings.TrimSuffix(strings.TrimPrefix(name, "custom_3d_overrides_"), ".json")
		if versionKey == "" {
			continue
		}
		raw, readErr := os.ReadFile(filepath.Join(dir, name))
		if readErr != nil || len(raw) == 0 {
			continue
		}
		var payload Map3DOverridesPayload
		if unmarshalErr := json.Unmarshal(raw, &payload); unmarshalErr != nil {
			continue
		}
		payload = normalizeMap3DPayloadForBackup(payload)
		result[versionKey] = payload
	}
	return result
}

func normalizeMap3DPayloadForBackup(payload Map3DOverridesPayload) Map3DOverridesPayload {
	if payload.Overrides == nil {
		payload.Overrides = map[string]Building3DOverride{}
	}
	if payload.CustomParts == nil {
		payload.CustomParts = []Custom3DPart{}
	}
	if payload.CustomElements == nil {
		payload.CustomElements = []CustomMapElement{}
	}
	if payload.HiddenElementIDs == nil {
		payload.HiddenElementIDs = []string{}
	}
	if payload.WalkwayLines == nil {
		payload.WalkwayLines = []WalkwayLineOverride{}
	}
	if payload.HiddenWalkwayLineIDs == nil {
		payload.HiddenWalkwayLineIDs = []string{}
	}
	return payload
}

// collectReferencedUploadFilenames returns a sorted, deduplicated list of filenames inside
// uploads/ that are currently referenced by map_nodes or announcements.
func collectReferencedUploadFilenames(nodes []models.MapNode, announcements []models.Announcement) []string {
	seen := make(map[string]struct{})
	addURL := func(raw string) {
		u := strings.TrimSpace(raw)
		if !strings.HasPrefix(u, "/uploads/") {
			return
		}
		name := strings.TrimPrefix(u, "/uploads/")
		if name == "" || strings.Contains(name, "/") || strings.Contains(name, "\\") || strings.Contains(name, "..") {
			return
		}
		seen[name] = struct{}{}
	}

	for _, n := range nodes {
		addURL(n.ImageURL)
		for _, u := range parseNodeImageURLs(n.ImageURLs) {
			addURL(u)
		}
	}
	for _, a := range announcements {
		for _, u := range parseAnnouncementImageList(a.Images) {
			addURL(u)
		}
	}

	out := make([]string, 0, len(seen))
	for name := range seen {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

// ExportAllBackup returns a complete JSON backup of all hospital navigation tables,
// versioned 3D model overrides, and the inventory of active uploaded image filenames.
func ExportAllBackup(c *gin.Context) {
	versions := make([]models.MapVersion, 0)
	nodes := make([]models.MapNode, 0)
	edges := make([]models.MapEdge, 0)
	categories := make([]models.Category, 0)
	departments := make([]models.Department, 0)
	servicePoints := make([]models.ServicePoint, 0)
	announcements := make([]models.Announcement, 0)
	surveyTracks := make([]models.SurveyTrack, 0)
	mapLegendItems := make([]models.MapLegendItem, 0)
	quickMenus := make([]models.QuickMenuButton, 0)

	// Run all 10 table reads inside a single REPEATABLE READ read-only transaction for a consistent snapshot.
	exportErr := config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Order("id ASC").Find(&versions).Error; err != nil {
			return fmt.Errorf("map_versions: %w", err)
		}
		if err := tx.Order("id ASC").Find(&nodes).Error; err != nil {
			return fmt.Errorf("map_nodes: %w", err)
		}
		if err := tx.Order("id ASC").Find(&edges).Error; err != nil {
			return fmt.Errorf("map_edges: %w", err)
		}
		if err := tx.Order("sort_order ASC, id ASC").Find(&categories).Error; err != nil {
			return fmt.Errorf("categories: %w", err)
		}
		if err := tx.Order("id ASC").Find(&departments).Error; err != nil {
			return fmt.Errorf("departments: %w", err)
		}
		if err := tx.Order("id ASC").Find(&servicePoints).Error; err != nil {
			return fmt.Errorf("service_points: %w", err)
		}
		if err := tx.Order("id ASC").Find(&announcements).Error; err != nil {
			return fmt.Errorf("announcements: %w", err)
		}
		if err := tx.Order("id ASC").Find(&surveyTracks).Error; err != nil {
			return fmt.Errorf("survey_tracks: %w", err)
		}
		if tx.Migrator().HasTable(&models.MapLegendItem{}) {
			if err := tx.Order("sort_order ASC, id ASC").Find(&mapLegendItems).Error; err != nil {
				return fmt.Errorf("map_legend_items: %w", err)
			}
		}
		if tx.Migrator().HasTable(&models.QuickMenuButton{}) {
			if err := tx.Order("sort_order ASC, id ASC").Find(&quickMenus).Error; err != nil {
				return fmt.Errorf("quick_menu_buttons: %w", err)
			}
		}
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if exportErr != nil {
		log.Printf("[BackupExport] Failed to export snapshot: %v", exportErr)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูลสำรองได้"})
		return
	}

	map3D := defaultMap3DPayload()
	map3DMu.RLock()
	if raw, err := os.ReadFile(map3DOverridesFile); err == nil {
		_ = json.Unmarshal(raw, &map3D)
		map3D = normalizeMap3DPayloadForBackup(map3D)
	}
	map3DVersions := collectAllMap3DVersionPayloads(map3DOverridesDir)
	map3DMu.RUnlock()

	referencedUploadFiles := collectReferencedUploadFilenames(nodes, announcements)

	payload := BackupPayload{
		SchemaVersion:         currentBackupSchemaVersion,
		ExportedAt:            time.Now().Format(time.RFC3339),
		Hospital:              "โรงพยาบาลสกลนคร (Sakon Nakhon Hospital)",
		MapVersions:           versions,
		MapNodes:              nodes,
		MapEdges:              edges,
		Categories:            categories,
		Departments:           departments,
		ServicePoints:         servicePoints,
		Announcements:         announcements,
		SurveyTracks:          surveyTracks,
		MapLegendItems:        mapLegendItems,
		QuickMenus:            quickMenus,
		Map3DOverrides:        map3D,
		Map3DVersions:         map3DVersions,
		ReferencedUploadFiles: referencedUploadFiles,
	}

	c.JSON(http.StatusOK, payload)
}

func isRawJSONNull(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	return len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null"))
}

func isRawJSONArray(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	return len(trimmed) >= 2 && trimmed[0] == '[' && trimmed[len(trimmed)-1] == ']'
}

func decodeRequiredArrayField[T any](fields map[string]json.RawMessage, key string) ([]T, error) {
	raw, exists := fields[key]
	if !exists || isRawJSONNull(raw) {
		return nil, fmt.Errorf("ไฟล์สำรองข้อมูลไม่ครบถ้วน: ไม่พบรายการ %s", key)
	}
	if !isRawJSONArray(raw) {
		return nil, fmt.Errorf("รูปแบบข้อมูล %s ไม่ถูกต้อง (ต้องเป็น JSON array)", key)
	}
	var out []T
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, fmt.Errorf("ไม่สามารถอ่านข้อมูล %s ได้: %w", key, err)
	}
	if out == nil {
		out = []T{}
	}
	return out, nil
}

func decodeOptionalArrayField[T any](fields map[string]json.RawMessage, keys ...string) ([]T, bool, error) {
	for _, key := range keys {
		raw, exists := fields[key]
		if !exists || isRawJSONNull(raw) {
			continue
		}
		if !isRawJSONArray(raw) {
			return nil, false, fmt.Errorf("รูปแบบข้อมูล %s ไม่ถูกต้อง (ต้องเป็น JSON array)", key)
		}
		var out []T
		if err := json.Unmarshal(raw, &out); err != nil {
			return nil, false, fmt.Errorf("ไม่สามารถอ่านข้อมูล %s ได้: %w", key, err)
		}
		if out == nil {
			out = []T{}
		}
		return out, true, nil
	}
	return nil, false, nil
}

// parseAndValidateBackupRestorePayload validates the raw JSON backup payload strictly
// BEFORE any database transaction is opened.
func parseAndValidateBackupRestorePayload(raw []byte) (*parsedBackupRestore, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, errors.New("ไฟล์สำรองข้อมูลว่างเปล่า")
	}
	if trimmed[0] != '{' {
		return nil, errors.New("รูปแบบไฟล์สำรองข้อมูลไม่ถูกต้อง (ต้องเป็น JSON object)")
	}

	var fields map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &fields); err != nil {
		return nil, errors.New("ไฟล์ JSON ไม่ถูกต้องหรือเสียหาย ไม่สามารถอ่านข้อมูลได้")
	}
	if len(fields) == 0 {
		return nil, errors.New("ไฟล์สำรองข้อมูลไม่มีข้อมูลสำหรับกู้คืน")
	}

	res := &parsedBackupRestore{}

	if vRaw, ok := fields["schema_version"]; ok && !isRawJSONNull(vRaw) {
		_ = json.Unmarshal(vRaw, &res.SchemaVersion)
	}
	if expRaw, ok := fields["exported_at"]; ok && !isRawJSONNull(expRaw) {
		_ = json.Unmarshal(expRaw, &res.ExportedAt)
	}

	var err error
	if res.MapNodes, err = decodeRequiredArrayField[models.MapNode](fields, "map_nodes"); err != nil {
		return nil, err
	}
	if res.MapEdges, err = decodeRequiredArrayField[models.MapEdge](fields, "map_edges"); err != nil {
		return nil, err
	}
	if res.Categories, err = decodeRequiredArrayField[models.Category](fields, "categories"); err != nil {
		return nil, err
	}
	if res.Departments, err = decodeRequiredArrayField[models.Department](fields, "departments"); err != nil {
		return nil, err
	}
	if res.ServicePoints, err = decodeRequiredArrayField[models.ServicePoint](fields, "service_points"); err != nil {
		return nil, err
	}
	if res.Announcements, err = decodeRequiredArrayField[models.Announcement](fields, "announcements"); err != nil {
		return nil, err
	}
	if res.SurveyTracks, err = decodeRequiredArrayField[models.SurveyTrack](fields, "survey_tracks"); err != nil {
		return nil, err
	}

	// Optional collections (legacy backups may omit these keys)
	if res.MapVersions, res.HasMapVersions, err = decodeOptionalArrayField[models.MapVersion](fields, "map_versions"); err != nil {
		return nil, err
	}
	if res.MapLegendItems, res.HasMapLegendItems, err = decodeOptionalArrayField[models.MapLegendItem](fields, "map_legend_items"); err != nil {
		return nil, err
	}
	if res.QuickMenus, res.HasQuickMenus, err = decodeOptionalArrayField[models.QuickMenuButton](fields, "quick_menu_buttons", "quick_menus"); err != nil {
		return nil, err
	}

	// Enforce exactly 1 live version when map_versions are present (legacy backups omitting map_versions stay allowed)
	if res.HasMapVersions && len(res.MapVersions) > 0 {
		liveCount := 0
		for _, v := range res.MapVersions {
			if v.IsLive {
				liveCount++
			}
		}
		if liveCount != 1 {
			return nil, fmt.Errorf("ไฟล์สำรองต้องมีเวอร์ชันที่เปิดใช้งานจริง (is_live = true) เพียง 1 เวอร์ชันเท่านั้น (พบ %d เวอร์ชัน)", liveCount)
		}
	}

	// Validate coordinates on all map nodes and index node versions for edge validation
	nodeVersionByID := make(map[uint]uint, len(res.MapNodes))
	for i, n := range res.MapNodes {
		if err := validateMap3DCoordinates(n.Lat, n.Lng); err != nil {
			return nil, fmt.Errorf("พิกัดของจุดแผนที่ลำดับที่ %d (ID %d) ไม่ถูกต้อง", i+1, n.ID)
		}
		if n.ID > 0 {
			nodeVersionByID[n.ID] = n.VersionID
		}
	}

	// Reject self-loops and cross-version edges in the backup payload
	for i, e := range res.MapEdges {
		if e.FromNode == e.ToNode {
			return nil, fmt.Errorf("เส้นทางลำดับที่ %d (ID %d) เชื่อมจุด #%d เข้าหาตัวเอง (self-loop)", i+1, e.ID, e.FromNode)
		}
		fromVer, hasFrom := nodeVersionByID[e.FromNode]
		toVer, hasTo := nodeVersionByID[e.ToNode]
		if hasFrom && hasTo {
			if fromVer != toVer {
				return nil, fmt.Errorf("เส้นทางลำดับที่ %d (ID %d) เชื่อมข้ามเวอร์ชันแผนที่ (จุด #%d v%d → จุด #%d v%d)", i+1, e.ID, e.FromNode, fromVer, e.ToNode, toVer)
			}
			if e.VersionID > 0 && fromVer > 0 && e.VersionID != fromVer {
				return nil, fmt.Errorf("เส้นทางลำดับที่ %d (ID %d) ระบุ version_id=%d ไม่ตรงกับจุดปลายทาง (v%d)", i+1, e.ID, e.VersionID, fromVer)
			}
		}
	}

	// Validate optional 3D overrides
	if raw3D, exists := fields["map_3d_overrides"]; exists && !isRawJSONNull(raw3D) {
		var payload3D Map3DOverridesPayload
		if err := json.Unmarshal(raw3D, &payload3D); err != nil {
			return nil, errors.New("รูปแบบข้อมูล map_3d_overrides ไม่ถูกต้อง")
		}
		payload3D = normalizeMap3DPayloadForBackup(payload3D)
		if err := validateMap3DPayloadDimensions(payload3D); err != nil {
			return nil, fmt.Errorf("ข้อมูล map_3d_overrides ไม่ถูกต้อง: %w", err)
		}
		res.Map3DOverrides = payload3D
		res.HasMap3DOverrides = true
	}

	if raw3DVersions, exists := fields["map_3d_versions"]; exists && !isRawJSONNull(raw3DVersions) {
		var versions3D map[string]Map3DOverridesPayload
		if err := json.Unmarshal(raw3DVersions, &versions3D); err != nil {
			return nil, errors.New("รูปแบบข้อมูล map_3d_versions ไม่ถูกต้อง")
		}
		cleaned := make(map[string]Map3DOverridesPayload, len(versions3D))
		for k, v := range versions3D {
			if !validMap3DVersionKeyPattern.MatchString(k) {
				return nil, fmt.Errorf("รหัสเวอร์ชัน 3D ไม่ถูกต้อง: %s", k)
			}
			v = normalizeMap3DPayloadForBackup(v)
			if err := validateMap3DPayloadDimensions(v); err != nil {
				return nil, fmt.Errorf("ข้อมูล map_3d_versions[%s] ไม่ถูกต้อง: %w", k, err)
			}
			cleaned[k] = v
		}
		res.Map3DVersions = cleaned
		res.HasMap3DVersions = true
	}

	return res, nil
}

func normalizeJSONBArrayString(raw models.JSONB) string {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" || !json.Valid([]byte(s)) {
		return "[]"
	}
	return s
}

func resyncSerialSequenceTx(tx *gorm.DB, tableName string) error {
	// Strictly allowlisted table names only
	switch tableName {
	case "map_versions", "map_nodes", "map_edges", "categories", "departments",
		"service_points", "announcements", "survey_tracks", "map_legend_items", "quick_menu_buttons":
	default:
		return fmt.Errorf("unsupported table for sequence resync: %s", tableName)
	}
	query := fmt.Sprintf(
		`SELECT setval(pg_get_serial_sequence('%s', 'id'), COALESCE((SELECT MAX(id) FROM %s), 1), (SELECT MAX(id) IS NOT NULL FROM %s)) WHERE pg_get_serial_sequence('%s', 'id') IS NOT NULL`,
		tableName, tableName, tableName, tableName,
	)
	return tx.Exec(query).Error
}

// RestoreBackup atomically restores hospital navigation data from a JSON backup inside
// a single PostgreSQL transaction without touching admin accounts, sessions, or audit logs.
func RestoreBackup(c *gin.Context) {
	if c.Request.Body == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่พบไฟล์สำรองข้อมูลในคำขอ"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBackupRestoreBytes)
	rawBody, err := io.ReadAll(c.Request.Body)
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "ขนาดไฟล์สำรองข้อมูลเกินขีดจำกัด 25MB"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่สามารถอ่านไฟล์สำรองข้อมูลได้"})
		return
	}

	parsed, err := parseAndValidateBackupRestorePayload(rawBody)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	restoredCounts := map[string]int{
		"map_versions":       0,
		"map_nodes":          0,
		"map_edges":          0,
		"categories":         0,
		"departments":        0,
		"service_points":     0,
		"announcements":      0,
		"survey_tracks":      0,
		"map_legend_items":   0,
		"quick_menu_buttons": 0,
		"map_3d_versions":    0,
	}
	skippedTables := make([]string, 0)
	var restoredVersionIDs map[uint]bool
	var restoredLiveVersionID uint

	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		hasLegendTable := tx.Migrator().HasTable(&models.MapLegendItem{})
		hasQuickMenuTable := tx.Migrator().HasTable(&models.QuickMenuButton{})
		hasNodeAliasTable := tx.Migrator().HasTable(&models.NodeIDAlias{})

		// 1. Delete existing rows in foreign-key-safe order (never touching admins, admin_sessions, audit_logs, system_migrations)
		if err := tx.Exec("DELETE FROM map_edges").Error; err != nil {
			return fmt.Errorf("ล้างข้อมูล map_edges ไม่สำเร็จ: %w", err)
		}
		if err := tx.Exec("DELETE FROM departments").Error; err != nil {
			return fmt.Errorf("ล้างข้อมูล departments ไม่สำเร็จ: %w", err)
		}
		if err := tx.Exec("DELETE FROM service_points").Error; err != nil {
			return fmt.Errorf("ล้างข้อมูล service_points ไม่สำเร็จ: %w", err)
		}
		if err := tx.Exec("DELETE FROM announcements").Error; err != nil {
			return fmt.Errorf("ล้างข้อมูล announcements ไม่สำเร็จ: %w", err)
		}
		if err := tx.Exec("DELETE FROM survey_tracks").Error; err != nil {
			return fmt.Errorf("ล้างข้อมูล survey_tracks ไม่สำเร็จ: %w", err)
		}
		if err := tx.Exec("UPDATE map_nodes SET building_node_id = NULL").Error; err != nil {
			return fmt.Errorf("รีเซ็ตการอ้างอิง map_nodes ไม่สำเร็จ: %w", err)
		}
		if err := tx.Exec("DELETE FROM map_nodes").Error; err != nil {
			return fmt.Errorf("ล้างข้อมูล map_nodes ไม่สำเร็จ: %w", err)
		}
		if hasNodeAliasTable {
			if err := tx.Exec("DELETE FROM node_id_aliases").Error; err != nil {
				return fmt.Errorf("ล้างข้อมูล node_id_aliases ไม่สำเร็จ: %w", err)
			}
		}
		if parsed.HasQuickMenus && hasQuickMenuTable {
			if err := tx.Exec("DELETE FROM quick_menu_buttons").Error; err != nil {
				return fmt.Errorf("ล้างข้อมูล quick_menu_buttons ไม่สำเร็จ: %w", err)
			}
		}
		if err := tx.Exec("DELETE FROM categories").Error; err != nil {
			return fmt.Errorf("ล้างข้อมูล categories ไม่สำเร็จ: %w", err)
		}
		if parsed.HasMapLegendItems && hasLegendTable {
			if err := tx.Exec("DELETE FROM map_legend_items").Error; err != nil {
				return fmt.Errorf("ล้างข้อมูล map_legend_items ไม่สำเร็จ: %w", err)
			}
		}
		if parsed.HasMapVersions && len(parsed.MapVersions) > 0 {
			if err := tx.Exec("DELETE FROM map_versions").Error; err != nil {
				return fmt.Errorf("ล้างข้อมูล map_versions ไม่สำเร็จ: %w", err)
			}
		}

		// 2. Restore or resolve map_versions (handles legacy backups omitting map_versions cleanly)
		validVersionIDs := make(map[uint]bool)
		var fallbackVersionID uint

		if parsed.HasMapVersions && len(parsed.MapVersions) > 0 {
			for _, v := range parsed.MapVersions {
				createdAt := v.CreatedAt
				if createdAt.IsZero() {
					createdAt = time.Now()
				}
				updatedAt := v.UpdatedAt
				if updatedAt.IsZero() {
					updatedAt = createdAt
				}
				if v.ID > 0 {
					if err := tx.Exec(`
						INSERT INTO map_versions (id, name, description, is_live, created_at, updated_at)
						VALUES (?, ?, ?, ?, ?, ?)
					`, v.ID, v.Name, v.Description, v.IsLive, createdAt, updatedAt).Error; err != nil {
						return fmt.Errorf("กู้คืน map_versions #%d ไม่สำเร็จ: %w", v.ID, err)
					}
					validVersionIDs[v.ID] = true
					if v.IsLive || fallbackVersionID == 0 {
						fallbackVersionID = v.ID
					}
				} else {
					var newID uint
					if err := tx.Raw(`
						INSERT INTO map_versions (name, description, is_live, created_at, updated_at)
						VALUES (?, ?, ?, ?, ?) RETURNING id
					`, v.Name, v.Description, v.IsLive, createdAt, updatedAt).Scan(&newID).Error; err != nil {
						return fmt.Errorf("กู้คืน map_versions ไม่สำเร็จ: %w", err)
					}
					validVersionIDs[newID] = true
					if v.IsLive || fallbackVersionID == 0 {
						fallbackVersionID = newID
					}
				}
				restoredCounts["map_versions"]++
			}
		} else {
			skippedTables = append(skippedTables, "map_versions")
			var existingVersions []models.MapVersion
			if err := tx.Order("is_live DESC, id ASC").Find(&existingVersions).Error; err != nil {
				return fmt.Errorf("ตรวจสอบ map_versions ปัจจุบันไม่สำเร็จ: %w", err)
			}
			if len(existingVersions) == 0 {
				var createdID uint
				now := time.Now()
				if err := tx.Raw(`
					INSERT INTO map_versions (name, description, is_live, created_at, updated_at)
					VALUES (?, ?, TRUE, ?, ?) RETURNING id
				`, "เวอร์ชันหลัก", "สร้างอัตโนมัติระหว่างกู้คืนข้อมูลจากไฟล์สำรอง", now, now).Scan(&createdID).Error; err != nil {
					return fmt.Errorf("สร้างเวอร์ชันแผนที่หลักไม่สำเร็จ: %w", err)
				}
				validVersionIDs[createdID] = true
				fallbackVersionID = createdID
			} else {
				for _, ev := range existingVersions {
					validVersionIDs[ev.ID] = true
					if ev.IsLive && fallbackVersionID == 0 {
						fallbackVersionID = ev.ID
					}
				}
				if fallbackVersionID == 0 {
					fallbackVersionID = existingVersions[0].ID
				}
			}
		}

		restoredVersionIDs = validVersionIDs
		restoredLiveVersionID = fallbackVersionID

		resolveVersionID := func(vid uint) uint {
			if vid > 0 && validVersionIDs[vid] {
				return vid
			}
			return fallbackVersionID
		}

		// 3. Restore categories
		validCategoryIDs := make(map[uint]bool, len(parsed.Categories))
		for _, cat := range parsed.Categories {
			createdAt := cat.CreatedAt
			if createdAt.IsZero() {
				createdAt = time.Now()
			}
			if cat.ID > 0 {
				if err := tx.Exec(`
					INSERT INTO categories (id, name, slug, color_hex, badge_bg, sort_order, show_in_legend, created_at)
					VALUES (?, ?, ?, ?, ?, ?, ?, ?)
				`, cat.ID, cat.Name, cat.Slug, cat.ColorHex, cat.BadgeBg, cat.SortOrder, cat.ShowInLegend, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน categories #%d ไม่สำเร็จ: %w", cat.ID, err)
				}
				validCategoryIDs[cat.ID] = true
			} else {
				var newID uint
				if err := tx.Raw(`
					INSERT INTO categories (name, slug, color_hex, badge_bg, sort_order, show_in_legend, created_at)
					VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id
				`, cat.Name, cat.Slug, cat.ColorHex, cat.BadgeBg, cat.SortOrder, cat.ShowInLegend, createdAt).Scan(&newID).Error; err != nil {
					return fmt.Errorf("กู้คืน categories ไม่สำเร็จ: %w", err)
				}
				validCategoryIDs[newID] = true
			}
			restoredCounts["categories"]++
		}

		// 4. Restore map_nodes (Pass 1: insert with building_node_id = NULL and PostGIS Point geom)
		validNodeIDs := make(map[uint]bool, len(parsed.MapNodes))
		type pendingBuildingLink struct {
			nodeID         uint
			buildingNodeID uint
		}
		pendingLinks := make([]pendingBuildingLink, 0)

		for _, n := range parsed.MapNodes {
			vid := resolveVersionID(n.VersionID)
			var catID *uint
			if n.CategoryID != nil && validCategoryIDs[*n.CategoryID] {
				cVal := *n.CategoryID
				catID = &cVal
			}
			imgJSON := normalizeJSONBArrayString(n.ImageURLs)
			nodeType := strings.TrimSpace(n.NodeType)
			if nodeType == "" {
				nodeType = "junction"
			}
			serviceStatus := strings.TrimSpace(n.ServiceStatus)
			if serviceStatus == "" {
				serviceStatus = "open"
			}
			createdAt := n.CreatedAt
			if createdAt.IsZero() {
				createdAt = time.Now()
			}

			var insertedNodeID uint
			if n.ID > 0 {
				if err := tx.Exec(`
					INSERT INTO map_nodes (
						id, version_id, name, name_en, is_building, is_active, node_type, floor,
						building_node_id, badge_label, floor_range, service_status, status_color,
						category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom, created_at
					)
					VALUES (
						?, ?, ?, ?, ?, ?, ?, ?,
						NULL, ?, ?, ?, ?,
						?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326), ?
					)
				`,
					n.ID, vid, n.Name, n.NameEn, n.IsBuilding, n.IsActive, nodeType, n.Floor,
					n.BadgeLabel, n.FloorRange, serviceStatus, n.StatusColor,
					catID, n.Keywords, n.IndoorGuide, n.ImageURL, imgJSON, n.Lat, n.Lng, n.Lng, n.Lat, createdAt,
				).Error; err != nil {
					return fmt.Errorf("กู้คืน map_nodes #%d ไม่สำเร็จ: %w", n.ID, err)
				}
				insertedNodeID = n.ID
			} else {
				if err := tx.Raw(`
					INSERT INTO map_nodes (
						version_id, name, name_en, is_building, is_active, node_type, floor,
						building_node_id, badge_label, floor_range, service_status, status_color,
						category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom, created_at
					)
					VALUES (
						?, ?, ?, ?, ?, ?, ?,
						NULL, ?, ?, ?, ?,
						?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326), ?
					) RETURNING id
				`,
					vid, n.Name, n.NameEn, n.IsBuilding, n.IsActive, nodeType, n.Floor,
					n.BadgeLabel, n.FloorRange, serviceStatus, n.StatusColor,
					catID, n.Keywords, n.IndoorGuide, n.ImageURL, imgJSON, n.Lat, n.Lng, n.Lng, n.Lat, createdAt,
				).Scan(&insertedNodeID).Error; err != nil {
					return fmt.Errorf("กู้คืน map_nodes ไม่สำเร็จ: %w", err)
				}
			}
			validNodeIDs[insertedNodeID] = true
			if n.BuildingNodeID != nil && *n.BuildingNodeID > 0 {
				pendingLinks = append(pendingLinks, pendingBuildingLink{
					nodeID:         insertedNodeID,
					buildingNodeID: *n.BuildingNodeID,
				})
			}
			restoredCounts["map_nodes"]++
		}

		// Pass 2: restore self-referencing building_node_id safely
		for _, link := range pendingLinks {
			if !validNodeIDs[link.buildingNodeID] {
				continue
			}
			if err := tx.Exec(`UPDATE map_nodes SET building_node_id = ? WHERE id = ?`, link.buildingNodeID, link.nodeID).Error; err != nil {
				return fmt.Errorf("เชื่อม building_node_id ของจุด #%d ไม่สำเร็จ: %w", link.nodeID, err)
			}
		}

		// 5. Restore map_edges with PostGIS LineString geom
		for _, edge := range parsed.MapEdges {
			if !validNodeIDs[edge.FromNode] || !validNodeIDs[edge.ToNode] {
				continue
			}
			vid := resolveVersionID(edge.VersionID)
			if edge.ID > 0 {
				if err := tx.Exec(`
					INSERT INTO map_edges (
						id, version_id, from_node, to_node, distance_m, instruction,
						is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason, geom
					)
					SELECT
						?, ?, a.id, b.id,
						CASE WHEN ? > 0 THEN ? ELSE ST_Distance(a.geom::geography, b.geom::geography) END,
						?, ?, ?, ?, ?, ?,
						ST_MakeLine(a.geom, b.geom)
					FROM map_nodes AS a, map_nodes AS b
					WHERE a.id = ? AND b.id = ? AND a.id <> b.id AND a.version_id = b.version_id
				`,
					edge.ID, vid,
					edge.DistanceM, edge.DistanceM,
					edge.Instruction, edge.IsWheelchairFriendly, edge.IsActive,
					edge.IsCovered, edge.IsIndoorPassthrough, edge.ClosureReason,
					edge.FromNode, edge.ToNode,
				).Error; err != nil {
					return fmt.Errorf("กู้คืน map_edges #%d ไม่สำเร็จ: %w", edge.ID, err)
				}
			} else {
				if err := tx.Exec(`
					INSERT INTO map_edges (
						version_id, from_node, to_node, distance_m, instruction,
						is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason, geom
					)
					SELECT
						?, a.id, b.id,
						CASE WHEN ? > 0 THEN ? ELSE ST_Distance(a.geom::geography, b.geom::geography) END,
						?, ?, ?, ?, ?, ?,
						ST_MakeLine(a.geom, b.geom)
					FROM map_nodes AS a, map_nodes AS b
					WHERE a.id = ? AND b.id = ? AND a.id <> b.id AND a.version_id = b.version_id
				`,
					vid,
					edge.DistanceM, edge.DistanceM,
					edge.Instruction, edge.IsWheelchairFriendly, edge.IsActive,
					edge.IsCovered, edge.IsIndoorPassthrough, edge.ClosureReason,
					edge.FromNode, edge.ToNode,
				).Error; err != nil {
					return fmt.Errorf("กู้คืน map_edges ไม่สำเร็จ: %w", err)
				}
			}
			restoredCounts["map_edges"]++
		}

		// 6. Restore departments
		for _, dept := range parsed.Departments {
			if !validNodeIDs[dept.NodeID] {
				continue
			}
			var catID *uint
			if dept.CategoryID != nil && validCategoryIDs[*dept.CategoryID] {
				cVal := *dept.CategoryID
				catID = &cVal
			}
			createdAt := dept.CreatedAt
			if createdAt.IsZero() {
				createdAt = time.Now()
			}
			if dept.ID > 0 {
				if err := tx.Exec(`
					INSERT INTO departments (id, node_id, category_id, name, floor, operating_hours, phone, keywords, created_at)
					VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
				`, dept.ID, dept.NodeID, catID, dept.Name, dept.Floor, dept.OperatingHours, dept.Phone, dept.Keywords, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน departments #%d ไม่สำเร็จ: %w", dept.ID, err)
				}
			} else {
				if err := tx.Exec(`
					INSERT INTO departments (node_id, category_id, name, floor, operating_hours, phone, keywords, created_at)
					VALUES (?, ?, ?, ?, ?, ?, ?, ?)
				`, dept.NodeID, catID, dept.Name, dept.Floor, dept.OperatingHours, dept.Phone, dept.Keywords, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน departments ไม่สำเร็จ: %w", err)
				}
			}
			restoredCounts["departments"]++
		}

		// 7. Restore service_points
		for _, sp := range parsed.ServicePoints {
			var nodeID *uint
			if sp.NodeID != nil && validNodeIDs[*sp.NodeID] {
				nVal := *sp.NodeID
				nodeID = &nVal
			}
			spType := strings.TrimSpace(sp.Type)
			if spType == "" {
				spType = "general"
			}
			createdAt := sp.CreatedAt
			if createdAt.IsZero() {
				createdAt = time.Now()
			}
			if sp.ID > 0 {
				if err := tx.Exec(`
					INSERT INTO service_points (id, node_id, type, name, description, phone, is_active, created_at)
					VALUES (?, ?, ?, ?, ?, ?, ?, ?)
				`, sp.ID, nodeID, spType, sp.Name, sp.Description, sp.Phone, sp.IsActive, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน service_points #%d ไม่สำเร็จ: %w", sp.ID, err)
				}
			} else {
				if err := tx.Exec(`
					INSERT INTO service_points (node_id, type, name, description, phone, is_active, created_at)
					VALUES (?, ?, ?, ?, ?, ?, ?)
				`, nodeID, spType, sp.Name, sp.Description, sp.Phone, sp.IsActive, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน service_points ไม่สำเร็จ: %w", err)
				}
			}
			restoredCounts["service_points"]++
		}

		// 8. Restore announcements
		for _, ann := range parsed.Announcements {
			imgJSON := normalizeJSONBArrayString(ann.Images)
			level := strings.TrimSpace(ann.Level)
			if level == "" {
				level = "info"
			}
			createdAt := ann.CreatedAt
			if createdAt.IsZero() {
				createdAt = time.Now()
			}
			if ann.ID > 0 {
				if err := tx.Exec(`
					INSERT INTO announcements (id, title, message, level, is_active, images, target_building_id, starts_at, expires_at, created_at)
					VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?)
				`, ann.ID, ann.Title, ann.Message, level, ann.IsActive, imgJSON, ann.TargetBuildingID, ann.StartsAt, ann.ExpiresAt, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน announcements #%d ไม่สำเร็จ: %w", ann.ID, err)
				}
			} else {
				if err := tx.Exec(`
					INSERT INTO announcements (title, message, level, is_active, images, target_building_id, starts_at, expires_at, created_at)
					VALUES (?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?)
				`, ann.Title, ann.Message, level, ann.IsActive, imgJSON, ann.TargetBuildingID, ann.StartsAt, ann.ExpiresAt, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน announcements ไม่สำเร็จ: %w", err)
				}
			}
			restoredCounts["announcements"]++
		}

		// 9. Restore survey_tracks
		for _, st := range parsed.SurveyTracks {
			ptsJSON := normalizeJSONBArrayString(st.PointsJSON)
			status := strings.TrimSpace(st.Status)
			if status == "" {
				status = "in_progress"
			}
			createdAt := st.CreatedAt
			if createdAt.IsZero() {
				createdAt = time.Now()
			}
			if st.ID > 0 {
				if err := tx.Exec(`
					INSERT INTO survey_tracks (id, name, zone, status, color_hex, points_json, created_at)
					VALUES (?, ?, ?, ?, ?, ?::jsonb, ?)
				`, st.ID, st.Name, st.Zone, status, st.ColorHex, ptsJSON, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน survey_tracks #%d ไม่สำเร็จ: %w", st.ID, err)
				}
			} else {
				if err := tx.Exec(`
					INSERT INTO survey_tracks (name, zone, status, color_hex, points_json, created_at)
					VALUES (?, ?, ?, ?, ?::jsonb, ?)
				`, st.Name, st.Zone, status, st.ColorHex, ptsJSON, createdAt).Error; err != nil {
					return fmt.Errorf("กู้คืน survey_tracks ไม่สำเร็จ: %w", err)
				}
			}
			restoredCounts["survey_tracks"]++
		}

		// 10. Restore map_legend_items (if present in backup)
		if parsed.HasMapLegendItems && hasLegendTable {
			for _, item := range parsed.MapLegendItems {
				color := strings.TrimSpace(item.Color)
				if color == "" {
					color = "#0F766E"
				}
				createdAt := item.CreatedAt
				if createdAt.IsZero() {
					createdAt = time.Now()
				}
				updatedAt := item.UpdatedAt
				if updatedAt.IsZero() {
					updatedAt = createdAt
				}
				if item.ID > 0 {
					if err := tx.Exec(`
						INSERT INTO map_legend_items (id, label_th, label_en, color, sort_order, is_visible, created_at, updated_at)
						VALUES (?, ?, ?, ?, ?, ?, ?, ?)
					`, item.ID, item.LabelTh, item.LabelEn, color, item.SortOrder, item.IsVisible, createdAt, updatedAt).Error; err != nil {
						return fmt.Errorf("กู้คืน map_legend_items #%d ไม่สำเร็จ: %w", item.ID, err)
					}
				} else {
					if err := tx.Exec(`
						INSERT INTO map_legend_items (label_th, label_en, color, sort_order, is_visible, created_at, updated_at)
						VALUES (?, ?, ?, ?, ?, ?, ?)
					`, item.LabelTh, item.LabelEn, color, item.SortOrder, item.IsVisible, createdAt, updatedAt).Error; err != nil {
						return fmt.Errorf("กู้คืน map_legend_items ไม่สำเร็จ: %w", err)
					}
				}
				restoredCounts["map_legend_items"]++
			}
		} else {
			skippedTables = append(skippedTables, "map_legend_items")
		}

		// 11. Restore quick_menu_buttons (if present in backup)
		if parsed.HasQuickMenus && hasQuickMenuTable {
			for _, qm := range parsed.QuickMenus {
				bldgJSON := normalizeJSONBArrayString(qm.BuildingIDs)
				icon := strings.TrimSpace(qm.Icon)
				if icon == "" {
					icon = "Building2"
				}
				iconColor := strings.TrimSpace(qm.IconColor)
				if iconColor == "" {
					iconColor = "#0f766e"
				}
				createdAt := qm.CreatedAt
				if createdAt.IsZero() {
					createdAt = time.Now()
				}
				updatedAt := qm.UpdatedAt
				if updatedAt.IsZero() {
					updatedAt = createdAt
				}
				if qm.ID > 0 {
					if err := tx.Exec(`
						INSERT INTO quick_menu_buttons (id, label, label_en, icon, icon_color, building_ids, sort_order, is_active, created_at, updated_at)
						VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?)
					`, qm.ID, qm.Label, qm.LabelEn, icon, iconColor, bldgJSON, qm.SortOrder, qm.IsActive, createdAt, updatedAt).Error; err != nil {
						return fmt.Errorf("กู้คืน quick_menu_buttons #%d ไม่สำเร็จ: %w", qm.ID, err)
					}
				} else {
					if err := tx.Exec(`
						INSERT INTO quick_menu_buttons (label, label_en, icon, icon_color, building_ids, sort_order, is_active, created_at, updated_at)
						VALUES (?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?)
					`, qm.Label, qm.LabelEn, icon, iconColor, bldgJSON, qm.SortOrder, qm.IsActive, createdAt, updatedAt).Error; err != nil {
						return fmt.Errorf("กู้คืน quick_menu_buttons ไม่สำเร็จ: %w", err)
					}
				}
				restoredCounts["quick_menu_buttons"]++
			}
		} else {
			skippedTables = append(skippedTables, "quick_menu_buttons")
		}

		// 12. Resync PostgreSQL primary-key sequences for every restored serial-ID table
		tablesToResync := []string{
			"map_versions",
			"map_nodes",
			"map_edges",
			"categories",
			"departments",
			"service_points",
			"announcements",
			"survey_tracks",
		}
		if parsed.HasMapLegendItems && hasLegendTable {
			tablesToResync = append(tablesToResync, "map_legend_items")
		}
		if parsed.HasQuickMenus && hasQuickMenuTable {
			tablesToResync = append(tablesToResync, "quick_menu_buttons")
		}
		for _, tbl := range tablesToResync {
			if err := resyncSerialSequenceTx(tx, tbl); err != nil {
				return fmt.Errorf("รีซิงก์ sequence ของตาราง %s ไม่สำเร็จ: %w", tbl, err)
			}
		}

		return nil
	})

	if txErr != nil {
		log.Printf("[BackupRestore] Transaction failed: %v", txErr)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถกู้คืนข้อมูลจากไฟล์สำรองได้ กรุณาตรวจสอบไฟล์สำรองหรือบันทึกของเซิร์ฟเวอร์"})
		return
	}

	InvalidateAllRouteGraphCache()

	// Restore 3D overrides files and prune stale version files safely after DB transaction commits
	if parsed.HasMap3DOverrides || parsed.HasMap3DVersions || parsed.HasMapVersions {
		map3DMu.Lock()
		if len(restoredVersionIDs) > 0 {
			if removed := cleanupStaleMap3DVersionFilesUnlocked(map3DOverridesDir, restoredVersionIDs); removed > 0 {
				log.Printf("[BackupRestore] Removed %d stale custom_3d_overrides_v*.json file(s)", removed)
			}
		}
		if parsed.HasMap3DOverrides {
			if err := writeMap3DPayloadUnlocked(map3DOverridesFile, parsed.Map3DOverrides); err != nil {
				log.Printf("[BackupRestore] Warning: failed to write %s: %v", map3DOverridesFile, err)
			}
		}
		if parsed.HasMap3DVersions {
			for versionKey, payload3D := range parsed.Map3DVersions {
				targetPath := filepath.Join(map3DOverridesDir, fmt.Sprintf("custom_3d_overrides_%s.json", versionKey))
				if err := writeMap3DPayloadUnlocked(targetPath, payload3D); err != nil {
					log.Printf("[BackupRestore] Warning: failed to write %s: %v", targetPath, err)
					continue
				}
				restoredCounts["map_3d_versions"]++
			}
		}
		if parsed.HasMap3DVersions && !parsed.HasMap3DOverrides && restoredLiveVersionID > 0 {
			if livePayload, readErr := readMap3DPayloadUnlocked(restoredLiveVersionID); readErr == nil {
				if writeErr := writeMap3DPayloadUnlocked(map3DOverridesFile, livePayload); writeErr != nil {
					log.Printf("[BackupRestore] Warning: failed to sync legacy 3D file from v%d: %v", restoredLiveVersionID, writeErr)
				}
			}
		}
		map3DMu.Unlock()
	}

	RecordAuditLog(c, AuditEntry{
		ActionType:  "backup_restore",
		ActionLabel: "กู้คืนข้อมูลจากไฟล์สำรอง",
		EntityType:  "system_backup",
		EntityID:    0,
		BadgeText:   "RESTORE",
		TargetTitle: "กู้คืนข้อมูลระบบนำทางจากไฟล์สำรอง",
		Summary: fmt.Sprintf(
			"กู้คืนจุดแผนที่ %d จุด, เส้นทาง %d เส้น, แผนก %d แผนก, คำอธิบายสี %d รายการ, ประกาศ %d รายการ",
			restoredCounts["map_nodes"],
			restoredCounts["map_edges"],
			restoredCounts["departments"],
			restoredCounts["map_legend_items"],
			restoredCounts["announcements"],
		),
		After: gin.H{
			"restored_counts": restoredCounts,
			"skipped_tables":  skippedTables,
			"exported_at":     parsed.ExportedAt,
			"schema_version":  parsed.SchemaVersion,
		},
	})

	c.JSON(http.StatusOK, gin.H{
		"message":         "กู้คืนข้อมูลจากไฟล์สำรองเรียบร้อยแล้ว",
		"restored_counts": restoredCounts,
		"skipped_tables":  skippedTables,
	})
}
