package handlers

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/keywords"
	"hospital-nav-backend/models"
)

const (
	map3DOverridesDir    = "data/map3d"
	map3DOverridesFile   = "data/map3d/custom_3d_overrides.json"
	maxMap3DPayloadBytes = 5 << 20 // 5 MB max JSON request body
	maxMap3DHeightM      = 500.0
	maxMap3DExtentM      = 2000.0
	maxMap3DRadiusM      = 1000.0
	maxWalkwayWidthM     = 100.0
)

var map3DMu sync.RWMutex

// MigrateLegacyMap3DFiles safely migrates any custom_3d_overrides*.json files out of
// public ./uploads/ into private ./data/map3d/ on startup, verifying each write before
// removing the legacy public copy so zero 3D building/skywalk/opacity edits are lost.
func MigrateLegacyMap3DFiles() error {
	map3DMu.Lock()
	defer map3DMu.Unlock()

	if err := os.MkdirAll(map3DOverridesDir, 0o755); err != nil {
		return fmt.Errorf("failed to create %s directory: %w", map3DOverridesDir, err)
	}

	entries, err := os.ReadDir(uploadDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("failed to scan %s for legacy 3D overrides: %w", uploadDir, err)
	}

	migrated := 0
	cleanedDuplicates := 0
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasPrefix(name, "custom_3d_overrides") || !strings.HasSuffix(name, ".json") {
			continue
		}

		srcPath := filepath.Join(uploadDir, name)
		dstPath := filepath.Join(map3DOverridesDir, name)

		if info, statErr := os.Stat(dstPath); statErr == nil && info.Size() > 0 {
			// Destination already exists with valid content; remove stale public copy in uploads/
			if rmErr := os.Remove(srcPath); rmErr != nil && !os.IsNotExist(rmErr) {
				log.Printf("[Map3D] Warning: failed to remove duplicate legacy file %s: %v", srcPath, rmErr)
			} else {
				cleanedDuplicates++
			}
			continue
		}

		raw, readErr := os.ReadFile(srcPath)
		if readErr != nil {
			return fmt.Errorf("failed to read legacy 3D override file %s: %w", srcPath, readErr)
		}

		tmpPath := dstPath + ".tmp"
		if writeErr := os.WriteFile(tmpPath, raw, 0o644); writeErr != nil {
			return fmt.Errorf("failed to write migrated 3D override file %s: %w", tmpPath, writeErr)
		}
		if renameErr := os.Rename(tmpPath, dstPath); renameErr != nil {
			_ = os.Remove(tmpPath)
			return fmt.Errorf("failed to finalize migrated 3D override file %s: %w", dstPath, renameErr)
		}

		dstInfo, verifyErr := os.Stat(dstPath)
		if verifyErr != nil || int(dstInfo.Size()) != len(raw) {
			return fmt.Errorf("verification failed for migrated 3D override file %s", dstPath)
		}

		if rmErr := os.Remove(srcPath); rmErr != nil && !os.IsNotExist(rmErr) {
			log.Printf("[Map3D] Warning: migrated %s but failed to remove old copy: %v", name, rmErr)
		}
		migrated++
	}

	if migrated > 0 || cleanedDuplicates > 0 {
		log.Printf("[Map3D] Migrated %d legacy 3D override file(s) from %s/ to %s/ (cleaned %d duplicate(s))", migrated, uploadDir, map3DOverridesDir, cleanedDuplicates)
	}
	return nil
}

// Building3DOverride represents admin customizations to an existing 3D building footprint.
type Building3DOverride struct {
	ID           string       `json:"id"`
	Name         string       `json:"name,omitempty"`
	ShortName    string       `json:"short_name"`
	CenterLat    float64      `json:"center_lat"`
	CenterLng    float64      `json:"center_lng"`
	WidthM       float64      `json:"width_m"`
	DepthM       float64      `json:"depth_m"`
	AngleDeg     float64      `json:"angle_deg"`
	Height       float64      `json:"height"`
	BaseHeight   float64      `json:"base_height"`
	Color        string       `json:"color"`
	Opacity      *float64     `json:"opacity,omitempty"`
	Hidden       bool         `json:"hidden,omitempty"`
	IsBlank      bool         `json:"is_blank,omitempty"`
	LinkedNodeID *uint        `json:"linked_node_id,omitempty"`
	ScaleX       *float64     `json:"scale_x,omitempty"`
	ScaleY       *float64     `json:"scale_y,omitempty"`
	PolygonRing  [][2]float64 `json:"polygon_ring,omitempty"`
	GroupID      string       `json:"group_id,omitempty"`
}

// Custom3DPart represents an admin-created extruded 3D wing or standalone custom building box.
type Custom3DPart struct {
	ID           string       `json:"id"`
	ParentID     string       `json:"parent_id,omitempty"`
	Name         string       `json:"name"`
	ShortName    string       `json:"short_name"`
	IsWing       bool         `json:"is_wing"`
	IsBlank      bool         `json:"is_blank,omitempty"`
	CenterLat    float64      `json:"center_lat"`
	CenterLng    float64      `json:"center_lng"`
	WidthM       float64      `json:"width_m"`
	DepthM       float64      `json:"depth_m"`
	AngleDeg     float64      `json:"angle_deg"`
	Height       float64      `json:"height"`
	BaseHeight   float64      `json:"base_height"`
	Color        string       `json:"color"`
	Opacity      *float64     `json:"opacity,omitempty"`
	LinkedNodeID *uint        `json:"linked_node_id,omitempty"`
	PolygonRing  [][2]float64 `json:"polygon_ring,omitempty"`
	GroupID      string       `json:"group_id,omitempty"`
}

// CustomMapElement represents an admin-placed campus element: parking, green lawn,
// water pond, covered walkway canopy, 3D tree, or freeform text label.
type CustomMapElement struct {
	ID          string       `json:"id"`
	Kind        string       `json:"kind"` // parking | green | water | walkway | tree | label
	Name        string       `json:"name"`
	IsBase      bool         `json:"is_base,omitempty"`
	CenterLat   float64      `json:"center_lat"`
	CenterLng   float64      `json:"center_lng"`
	WidthM      float64      `json:"width_m,omitempty"`
	DepthM      float64      `json:"depth_m,omitempty"`
	AngleDeg    float64      `json:"angle_deg"`
	RadiusM     float64      `json:"radius_m,omitempty"`
	Height      float64      `json:"height"`
	BaseHeight  float64      `json:"base_height"`
	Color       string       `json:"color,omitempty"`
	PolygonRing [][2]float64 `json:"polygon_ring,omitempty"`
	GroupID     string       `json:"group_id,omitempty"`
}

// Map3DGroup represents a non-destructive 3D Studio group combining multiple 3D blocks or elements.
type Map3DGroup struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	LinkedNodeID *uint    `json:"linked_node_id,omitempty"`
	Hidden       bool     `json:"hidden,omitempty"`
	Locked       bool     `json:"locked,omitempty"`
	AngleDeg     *float64 `json:"angle_deg,omitempty"`
	Notes        string   `json:"notes,omitempty"`
}

// WalkwayLineOverride represents an edited or newly drawn covered walkway (orange corridor) polyline.
type WalkwayLineOverride struct {
	ID          string       `json:"id"`
	Name        string       `json:"name"`
	WidthM      float64      `json:"width_m,omitempty"`
	Coordinates [][2]float64 `json:"coordinates"` // [lng, lat] pairs
}

// Map3DOverridesPayload stores all admin 3D building edits, added wings, campus elements, groups, and walkway lines.
type Map3DOverridesPayload struct {
	HiddenRoadIDs        []string                      `json:"hidden_road_ids,omitempty"`
	RoadOverrides        map[string]RoadOverride       `json:"road_overrides,omitempty"`
	CustomRoads          []CustomRoad                  `json:"custom_roads,omitempty"`
	Overrides            map[string]Building3DOverride `json:"overrides"`
	CustomParts          []Custom3DPart                `json:"custom_parts"`
	CustomElements       []CustomMapElement            `json:"custom_elements,omitempty"`
	HiddenElementIDs     []string                      `json:"hidden_element_ids,omitempty"`
	WalkwayLines         []WalkwayLineOverride         `json:"walkway_lines,omitempty"`
	HiddenWalkwayLineIDs []string                      `json:"hidden_walkway_line_ids,omitempty"`
	Groups               []Map3DGroup                  `json:"groups,omitempty"`
	Revision             string                        `json:"revision,omitempty"`
	BaseRevision         string                        `json:"base_revision,omitempty"`
}

func computeMap3DRevision(payload Map3DOverridesPayload) string {
	normalized := payload
	normalized.Revision = ""
	normalized.BaseRevision = ""
	if normalized.Overrides == nil {
		normalized.Overrides = map[string]Building3DOverride{}
	}
	if normalized.CustomParts == nil {
		normalized.CustomParts = []Custom3DPart{}
	}
	if normalized.CustomElements == nil {
		normalized.CustomElements = []CustomMapElement{}
	}
	if normalized.HiddenElementIDs == nil {
		normalized.HiddenElementIDs = []string{}
	}
	if normalized.WalkwayLines == nil {
		normalized.WalkwayLines = []WalkwayLineOverride{}
	}
	if normalized.HiddenWalkwayLineIDs == nil {
		normalized.HiddenWalkwayLineIDs = []string{}
	}
	if len(normalized.Groups) == 0 {
		normalized.Groups = nil
	}
	encoded, err := json.Marshal(normalized)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(encoded)
	return hex.EncodeToString(sum[:8])
}

func extractExpectedMap3DRevision(c *gin.Context, bodyBaseRevision string) string {
	if rev := strings.TrimSpace(bodyBaseRevision); rev != "" {
		return rev
	}
	ifMatch := strings.TrimSpace(c.GetHeader("If-Match"))
	if ifMatch == "" || ifMatch == "*" {
		return ""
	}
	ifMatch = strings.TrimPrefix(ifMatch, "W/")
	ifMatch = strings.Trim(ifMatch, `"`)
	return strings.TrimSpace(ifMatch)
}

func verifyMap3DRevisionUnlocked(versionID uint, expectedRevision string) (currentRevision string, conflict bool, err error) {
	if strings.TrimSpace(expectedRevision) == "" {
		return "", false, nil
	}
	currentPayload, readErr := readMap3DPayloadUnlocked(versionID)
	if readErr != nil {
		return "", false, readErr
	}
	currentRevision = computeMap3DRevision(currentPayload)
	return currentRevision, currentRevision != expectedRevision, nil
}

func defaultMap3DPayload() Map3DOverridesPayload {
	return Map3DOverridesPayload{
		Overrides:            map[string]Building3DOverride{},
		CustomParts:          []Custom3DPart{},
		CustomElements:       []CustomMapElement{},
		HiddenElementIDs:     []string{},
		WalkwayLines:         []WalkwayLineOverride{},
		HiddenWalkwayLineIDs: []string{},
	}
}

type map3DNodeSync struct {
	NodeID uint
	Name   string
	Lat    float64
	Lng    float64
}

type map3DNodeCreate struct {
	OverrideID      string
	CustomPartIndex int
	IsCustomPart    bool
	Name            string
	Lat             float64
	Lng             float64
}

func hasLinkedNodeID(nodeID *uint) bool {
	return nodeID != nil && *nodeID > 0
}

func validateFiniteRange(val, minVal, maxVal float64, label string) error {
	if math.IsNaN(val) || math.IsInf(val, 0) || val < minVal || val > maxVal {
		return fmt.Errorf("%s ไม่ถูกต้อง (ต้องอยู่ระหว่าง %.0f ถึง %.0f)", label, minVal, maxVal)
	}
	return nil
}

// validateMap3DPayloadDimensions rejects clearly corrupted values (NaN, Inf, negative heights,
// or extreme dimensions) while safely allowing 0-height/flat and legacy items.
func validateMap3DPayloadDimensions(payload Map3DOverridesPayload) error {
	if err := validateVisualRoads(payload); err != nil {
		return err
	}
	for id, ov := range payload.Overrides {
		if err := validateFiniteRange(ov.Height, 0, maxMap3DHeightM, fmt.Sprintf("ความสูงของตึก %s", id)); err != nil {
			return err
		}
		if err := validateFiniteRange(ov.BaseHeight, 0, maxMap3DHeightM, fmt.Sprintf("ระดับฐานของตึก %s", id)); err != nil {
			return err
		}
		if err := validateFiniteRange(ov.WidthM, 0, maxMap3DExtentM, fmt.Sprintf("ความกว้างของตึก %s", id)); err != nil {
			return err
		}
		if err := validateFiniteRange(ov.DepthM, 0, maxMap3DExtentM, fmt.Sprintf("ความลึกของตึก %s", id)); err != nil {
			return err
		}
		if err := validateFiniteRange(ov.AngleDeg, -3600, 3600, fmt.Sprintf("มุมหมุนของตึก %s", id)); err != nil {
			return err
		}
		if ov.CenterLat != 0 || ov.CenterLng != 0 {
			if err := validateMap3DCoordinates(ov.CenterLat, ov.CenterLng); err != nil {
				return err
			}
		}
	}
	for i, part := range payload.CustomParts {
		label := strings.TrimSpace(part.ID)
		if label == "" {
			label = fmt.Sprintf("#%d", i+1)
		}
		if err := validateFiniteRange(part.Height, 0, maxMap3DHeightM, fmt.Sprintf("ความสูงของชิ้นส่วน %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(part.BaseHeight, 0, maxMap3DHeightM, fmt.Sprintf("ระดับฐานของชิ้นส่วน %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(part.WidthM, 0, maxMap3DExtentM, fmt.Sprintf("ความกว้างของชิ้นส่วน %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(part.DepthM, 0, maxMap3DExtentM, fmt.Sprintf("ความลึกของชิ้นส่วน %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(part.AngleDeg, -3600, 3600, fmt.Sprintf("มุมหมุนของชิ้นส่วน %s", label)); err != nil {
			return err
		}
		if part.CenterLat != 0 || part.CenterLng != 0 {
			if err := validateMap3DCoordinates(part.CenterLat, part.CenterLng); err != nil {
				return err
			}
		}
	}
	for i, el := range payload.CustomElements {
		label := strings.TrimSpace(el.ID)
		if label == "" {
			label = fmt.Sprintf("#%d", i+1)
		}
		if err := validateFiniteRange(el.Height, 0, maxMap3DHeightM, fmt.Sprintf("ความสูงขององค์ประกอบ %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(el.BaseHeight, 0, maxMap3DHeightM, fmt.Sprintf("ระดับฐานขององค์ประกอบ %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(el.WidthM, 0, maxMap3DExtentM, fmt.Sprintf("ความกว้างขององค์ประกอบ %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(el.DepthM, 0, maxMap3DExtentM, fmt.Sprintf("ความลึกขององค์ประกอบ %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(el.AngleDeg, -3600, 3600, fmt.Sprintf("มุมหมุนขององค์ประกอบ %s", label)); err != nil {
			return err
		}
		if err := validateFiniteRange(el.RadiusM, 0, maxMap3DRadiusM, fmt.Sprintf("รัศมีขององค์ประกอบ %s", label)); err != nil {
			return err
		}
		if el.CenterLat != 0 || el.CenterLng != 0 {
			if err := validateMap3DCoordinates(el.CenterLat, el.CenterLng); err != nil {
				return err
			}
		}
	}
	for i, line := range payload.WalkwayLines {
		if err := validateFiniteRange(line.WidthM, 0, maxWalkwayWidthM, fmt.Sprintf("ความกว้างทางเชื่อม #%d", i+1)); err != nil {
			return err
		}
	}
	seenGroupIDs := make(map[string]struct{}, len(payload.Groups))
	for i, g := range payload.Groups {
		gid := strings.TrimSpace(g.ID)
		if gid == "" {
			return fmt.Errorf("รหัสกลุ่ม 3D #%d ไม่ถูกต้อง", i+1)
		}
		if _, dup := seenGroupIDs[gid]; dup {
			return fmt.Errorf("พบรหัสกลุ่ม 3D ซ้ำกัน (%s)", gid)
		}
		seenGroupIDs[gid] = struct{}{}
		if g.AngleDeg != nil {
			if err := validateFiniteRange(*g.AngleDeg, -3600, 3600, fmt.Sprintf("มุมหมุนของกลุ่ม %s", gid)); err != nil {
				return err
			}
		}
	}
	return nil
}

// unlinkNodeFromMap3DFileUnlocked clears any dangling linked_node_id referencing nodeID inside a
// single 3D override JSON file. Caller must hold map3DMu.Lock().
func unlinkNodeFromMap3DFileUnlocked(filePath string, nodeID uint) {
	raw, err := os.ReadFile(filePath)
	if err != nil {
		if !os.IsNotExist(err) {
			log.Printf("[Map3D] Warning: failed to read %s while unlinking node #%d: %v", filePath, nodeID, err)
		}
		return
	}

	var payload Map3DOverridesPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		log.Printf("[Map3D] Warning: failed to parse %s while unlinking node #%d: %v", filePath, nodeID, err)
		return
	}

	changed := false
	for k, ov := range payload.Overrides {
		if ov.LinkedNodeID != nil && *ov.LinkedNodeID == nodeID {
			ov.LinkedNodeID = nil
			payload.Overrides[k] = ov
			changed = true
		}
	}
	for i := range payload.CustomParts {
		if payload.CustomParts[i].LinkedNodeID != nil && *payload.CustomParts[i].LinkedNodeID == nodeID {
			payload.CustomParts[i].LinkedNodeID = nil
			changed = true
		}
	}
	for i := range payload.Groups {
		if payload.Groups[i].LinkedNodeID != nil && *payload.Groups[i].LinkedNodeID == nodeID {
			payload.Groups[i].LinkedNodeID = nil
			changed = true
		}
	}
	if !changed {
		return
	}

	if err := writeMap3DPayloadUnlocked(filePath, payload); err != nil {
		log.Printf("[Map3D] Warning: failed to persist unlinked node #%d in %s: %v", nodeID, filePath, err)
	}
}

// unlinkNodeFromMap3DVersion clears any dangling linked_node_id referencing nodeID inside the
// version's 3D override file (and legacy live file when applicable). Errors are logged non-fatally.
func unlinkNodeFromMap3DVersion(versionID, nodeID uint) {
	if versionID == 0 || nodeID == 0 {
		return
	}
	map3DMu.Lock()
	defer map3DMu.Unlock()

	unlinkNodeFromMap3DFileUnlocked(map3DVersionFilePath(versionID), nodeID)

	if liveID, liveErr := ResolveLiveVersionID(); liveErr == nil && liveID == versionID {
		unlinkNodeFromMap3DFileUnlocked(map3DOverridesFile, nodeID)
	}
}

func validateMap3DCoordinates(lat, lng float64) error {
	if math.IsNaN(lat) || math.IsInf(lat, 0) || lat < -90 || lat > 90 ||
		math.IsNaN(lng) || math.IsInf(lng, 0) || lng < -180 || lng > 180 {
		return fmt.Errorf("พิกัดอาคาร 3D ไม่ถูกต้อง")
	}
	return nil
}

// computeMap3DGroupCentroid computes the bounding-box centroid of all visible members belonging to groupID.
// Returns ok=false when the group has no valid/visible members so callers never write (0, 0) into map_nodes.
func computeMap3DGroupCentroid(payload Map3DOverridesPayload, groupID string) (float64, float64, bool) {
	gid := strings.TrimSpace(groupID)
	if gid == "" {
		return 0, 0, false
	}

	hiddenEls := make(map[string]struct{}, len(payload.HiddenElementIDs))
	for _, id := range payload.HiddenElementIDs {
		hiddenEls[id] = struct{}{}
	}

	minLat, maxLat := math.Inf(1), math.Inf(-1)
	minLng, maxLng := math.Inf(1), math.Inf(-1)
	found := false

	addPoint := func(lat, lng float64) {
		if math.IsNaN(lat) || math.IsInf(lat, 0) || math.IsNaN(lng) || math.IsInf(lng, 0) {
			return
		}
		if lat == 0 && lng == 0 {
			return
		}
		if lat < minLat {
			minLat = lat
		}
		if lat > maxLat {
			maxLat = lat
		}
		if lng < minLng {
			minLng = lng
		}
		if lng > maxLng {
			maxLng = lng
		}
		found = true
	}

	addRectCorners := func(centerLat, centerLng, widthM, depthM, angleDeg float64) {
		if centerLat == 0 && centerLng == 0 {
			return
		}
		if widthM <= 0 || depthM <= 0 {
			addPoint(centerLat, centerLng)
			return
		}
		mPerLat := 111320.0
		mPerLng := math.Max(1.0, 111320.0*math.Cos(centerLat*math.Pi/180.0))
		rad := angleDeg * math.Pi / 180.0
		cosA := math.Cos(rad)
		sinA := math.Sin(rad)
		hw := widthM * 0.5
		hd := depthM * 0.5
		corners := [4][2]float64{{-hw, -hd}, {hw, -hd}, {hw, hd}, {-hw, hd}}
		for _, c := range corners {
			rx := c[0]*cosA - c[1]*sinA
			ry := c[0]*sinA + c[1]*cosA
			addPoint(centerLat+ry/mPerLat, centerLng+rx/mPerLng)
		}
	}

	for _, ov := range payload.Overrides {
		if ov.Hidden || strings.TrimSpace(ov.GroupID) != gid {
			continue
		}
		if len(ov.PolygonRing) >= 3 {
			for _, pt := range ov.PolygonRing {
				addPoint(pt[1], pt[0])
			}
		} else {
			addRectCorners(ov.CenterLat, ov.CenterLng, ov.WidthM, ov.DepthM, ov.AngleDeg)
		}
	}
	for _, part := range payload.CustomParts {
		if strings.TrimSpace(part.GroupID) != gid {
			continue
		}
		if len(part.PolygonRing) >= 3 {
			for _, pt := range part.PolygonRing {
				addPoint(pt[1], pt[0])
			}
		} else {
			addRectCorners(part.CenterLat, part.CenterLng, part.WidthM, part.DepthM, part.AngleDeg)
		}
	}
	for _, el := range payload.CustomElements {
		if strings.TrimSpace(el.GroupID) != gid {
			continue
		}
		if _, isHidden := hiddenEls[el.ID]; isHidden {
			continue
		}
		if len(el.PolygonRing) >= 3 {
			for _, pt := range el.PolygonRing {
				addPoint(pt[1], pt[0])
			}
		} else if el.Kind == "tree" && el.RadiusM > 0 && (el.CenterLat != 0 || el.CenterLng != 0) {
			mPerLat := 111320.0
			mPerLng := math.Max(1.0, 111320.0*math.Cos(el.CenterLat*math.Pi/180.0))
			addPoint(el.CenterLat+el.RadiusM/mPerLat, el.CenterLng)
			addPoint(el.CenterLat-el.RadiusM/mPerLat, el.CenterLng)
			addPoint(el.CenterLat, el.CenterLng+el.RadiusM/mPerLng)
			addPoint(el.CenterLat, el.CenterLng-el.RadiusM/mPerLng)
		} else {
			addRectCorners(el.CenterLat, el.CenterLng, el.WidthM, el.DepthM, el.AngleDeg)
		}
	}

	if !found {
		return 0, 0, false
	}
	lat := math.Round(((minLat+maxLat)*0.5)*1e6) / 1e6
	lng := math.Round(((minLng+maxLng)*0.5)*1e6) / 1e6
	return lat, lng, true
}

func collectMap3DNodeSync(payload Map3DOverridesPayload) ([]map3DNodeSync, error) {
	updatesByNodeID := make(map[uint]map3DNodeSync)
	addUpdate := func(nodeID *uint, name string, lat, lng float64) error {
		if nodeID == nil || *nodeID == 0 {
			return nil
		}
		if lat == 0 && lng == 0 {
			return nil
		}
		if err := validateMap3DCoordinates(lat, lng); err != nil {
			return fmt.Errorf("พิกัดอาคาร 3D ที่เชื่อมกับจุด #%d ไม่ถูกต้อง", *nodeID)
		}
		trimmedName := strings.TrimSpace(name)
		if existing, exists := updatesByNodeID[*nodeID]; exists {
			if existing.Name == "" && trimmedName != "" {
				existing.Name = trimmedName
				updatesByNodeID[*nodeID] = existing
			}
			return nil
		}
		updatesByNodeID[*nodeID] = map3DNodeSync{
			NodeID: *nodeID,
			Name:   trimmedName,
			Lat:    lat,
			Lng:    lng,
		}
		return nil
	}

	validGroupIDs := make(map[string]struct{}, len(payload.Groups))
	for _, g := range payload.Groups {
		gid := strings.TrimSpace(g.ID)
		if gid == "" {
			continue
		}
		validGroupIDs[gid] = struct{}{}
		if g.Hidden || !hasLinkedNodeID(g.LinkedNodeID) {
			continue
		}
		lat, lng, ok := computeMap3DGroupCentroid(payload, gid)
		if !ok {
			continue
		}
		if err := addUpdate(g.LinkedNodeID, g.Name, lat, lng); err != nil {
			return nil, err
		}
	}

	overrideIDs := make([]string, 0, len(payload.Overrides))
	for id := range payload.Overrides {
		overrideIDs = append(overrideIDs, id)
	}
	sort.Strings(overrideIDs)
	for _, id := range overrideIDs {
		override := payload.Overrides[id]
		if override.Hidden {
			continue
		}
		if gid := strings.TrimSpace(override.GroupID); gid != "" {
			if _, grouped := validGroupIDs[gid]; grouped {
				continue
			}
		}
		if err := addUpdate(override.LinkedNodeID, override.Name, override.CenterLat, override.CenterLng); err != nil {
			return nil, err
		}
	}
	for _, part := range payload.CustomParts {
		// Wings and grouped child parts share a parent/group anchor and must not overwrite DB nodes independently.
		if part.IsWing {
			continue
		}
		if gid := strings.TrimSpace(part.GroupID); gid != "" {
			if _, grouped := validGroupIDs[gid]; grouped {
				continue
			}
		}
		if err := addUpdate(part.LinkedNodeID, part.Name, part.CenterLat, part.CenterLng); err != nil {
			return nil, err
		}
	}

	updates := make([]map3DNodeSync, 0, len(updatesByNodeID))
	for _, update := range updatesByNodeID {
		updates = append(updates, update)
	}
	sort.Slice(updates, func(i, j int) bool {
		return updates[i].NodeID < updates[j].NodeID
	})
	return updates, nil
}

func isNearNullIsland(lat, lng float64) bool {
	return math.Abs(lat) < 0.001 && math.Abs(lng) < 0.001
}

func collectMap3DNodeCreates(payload Map3DOverridesPayload) ([]map3DNodeCreate, error) {
	creates := make([]map3DNodeCreate, 0)
	addCreate := func(create map3DNodeCreate) error {
		if isNearNullIsland(create.Lat, create.Lng) {
			return nil
		}
		if err := validateMap3DCoordinates(create.Lat, create.Lng); err != nil {
			return err
		}
		create.Name = strings.TrimSpace(create.Name)
		if create.Name == "" {
			create.Name = "อาคารใหม่"
		}
		creates = append(creates, create)
		return nil
	}

	overrideIDs := make([]string, 0, len(payload.Overrides))
	for id := range payload.Overrides {
		overrideIDs = append(overrideIDs, id)
	}
	sort.Strings(overrideIDs)
	for _, id := range overrideIDs {
		override := payload.Overrides[id]
		if override.Hidden || override.IsBlank || strings.TrimSpace(override.GroupID) != "" || hasLinkedNodeID(override.LinkedNodeID) {
			continue
		}
		name := override.Name
		if strings.TrimSpace(name) == "" {
			name = fmt.Sprintf("อาคาร %s", id)
		}
		if err := addCreate(map3DNodeCreate{
			OverrideID: id,
			Name:       name,
			Lat:        override.CenterLat,
			Lng:        override.CenterLng,
		}); err != nil {
			return nil, err
		}
	}
	for index, part := range payload.CustomParts {
		if part.IsWing || part.IsBlank || strings.TrimSpace(part.GroupID) != "" || hasLinkedNodeID(part.LinkedNodeID) {
			continue
		}
		if err := addCreate(map3DNodeCreate{
			CustomPartIndex: index,
			IsCustomPart:    true,
			Name:            part.Name,
			Lat:             part.CenterLat,
			Lng:             part.CenterLng,
		}); err != nil {
			return nil, err
		}
	}
	return creates, nil
}

type map3DNodeStore interface {
	FindBuildingByID(versionID, nodeID uint) (models.MapNode, error)
	FindBuildingByExactName(versionID uint, name string) (models.MapNode, error)
	UpdateBuildingFrom3D(versionID uint, update map3DNodeSync) (models.MapNode, int64, error)
	CreateBuildingFrom3D(versionID uint, create map3DNodeCreate) (models.MapNode, error)
}

type gormMap3DNodeStore struct {
	tx *gorm.DB
}

func (s gormMap3DNodeStore) FindBuildingByID(versionID, nodeID uint) (models.MapNode, error) {
	var node models.MapNode
	err := s.tx.Where(
		"id = ? AND version_id = ? AND is_building = ?",
		nodeID,
		versionID,
		true,
	).First(&node).Error
	return node, err
}

func (s gormMap3DNodeStore) FindBuildingByExactName(versionID uint, name string) (models.MapNode, error) {
	var node models.MapNode
	err := s.tx.Where(
		"version_id = ? AND is_building = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))",
		versionID,
		true,
		name,
	).Order("id ASC").First(&node).Error
	return node, err
}

func buildUpdateBuildingFrom3DSQL(versionID uint, update map3DNodeSync) (string, []any) {
	const returningCols = `id, version_id, name, name_en, is_building, is_active, node_type, floor,
			building_node_id, source_node_id, badge_label, floor_range, service_status, status_color,
			category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, created_at`
	if update.Name != "" {
		query := `
		UPDATE map_nodes
		SET lat = ?,
		    lng = ?,
		    geom = ST_SetSRID(ST_MakePoint(?, ?), 4326),
		    name = ?
		WHERE id = ? AND version_id = ? AND is_building = true
		RETURNING ` + returningCols
		return query, []any{
			update.Lat,
			update.Lng,
			update.Lng, // PostGIS ST_MakePoint(longitude, latitude)
			update.Lat,
			update.Name,
			update.NodeID,
			versionID,
		}
	}
	query := `
		UPDATE map_nodes
		SET lat = ?,
		    lng = ?,
		    geom = ST_SetSRID(ST_MakePoint(?, ?), 4326)
		WHERE id = ? AND version_id = ? AND is_building = true
		RETURNING ` + returningCols
	return query, []any{
		update.Lat,
		update.Lng,
		update.Lng, // PostGIS ST_MakePoint(longitude, latitude)
		update.Lat,
		update.NodeID,
		versionID,
	}
}

func (s gormMap3DNodeStore) UpdateBuildingFrom3D(versionID uint, update map3DNodeSync) (models.MapNode, int64, error) {
	query, args := buildUpdateBuildingFrom3DSQL(versionID, update)
	var after models.MapNode
	result := s.tx.Raw(query, args...).Scan(&after)
	if result.Error != nil {
		return models.MapNode{}, 0, result.Error
	}
	if result.RowsAffected == 0 {
		return models.MapNode{}, 0, gorm.ErrRecordNotFound
	}
	return after, result.RowsAffected, nil
}

func (s gormMap3DNodeStore) CreateBuildingFrom3D(versionID uint, create map3DNodeCreate) (models.MapNode, error) {
	return createMapNodeFrom3D(s.tx, versionID, create)
}

type map3DNodeSyncResult struct {
	ChangedNodes       []models.MapNode
	ChangedNodesBefore []models.MapNode
	CreatedNodes       []models.MapNode
	MovedNodeIDs       []uint
	InvalidLinkedNode  bool
}

func applyMap3DNodeSyncAndCreates(
	store map3DNodeStore,
	versionID uint,
	payload *Map3DOverridesPayload,
	nodeUpdates []map3DNodeSync,
	nodeCreates []map3DNodeCreate,
) (map3DNodeSyncResult, error) {
	var res map3DNodeSyncResult
	movedSet := make(map[uint]struct{})

	for _, update := range nodeUpdates {
		before, err := store.FindBuildingByID(versionID, update.NodeID)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				// Stale linked_node_id (e.g., building deleted or from another version):
				// gracefully unlink it instead of blocking the entire 3D map save!
				for k, ov := range payload.Overrides {
					if ov.LinkedNodeID != nil && *ov.LinkedNodeID == update.NodeID {
						ov.LinkedNodeID = nil
						payload.Overrides[k] = ov
					}
				}
				for i := range payload.CustomParts {
					if payload.CustomParts[i].LinkedNodeID != nil && *payload.CustomParts[i].LinkedNodeID == update.NodeID {
						payload.CustomParts[i].LinkedNodeID = nil
					}
				}
				for i := range payload.Groups {
					if payload.Groups[i].LinkedNodeID != nil && *payload.Groups[i].LinkedNodeID == update.NodeID {
						payload.Groups[i].LinkedNodeID = nil
					}
				}
				continue
			}
			return res, err
		}

		after, rowsAffected, err := store.UpdateBuildingFrom3D(versionID, update)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) || rowsAffected == 0 {
				res.InvalidLinkedNode = true
			}
			return res, err
		}

		if before.Lat != after.Lat || before.Lng != after.Lng || before.Name != after.Name {
			res.ChangedNodesBefore = append(res.ChangedNodesBefore, before)
			res.ChangedNodes = append(res.ChangedNodes, after)
			if before.Lat != after.Lat || before.Lng != after.Lng {
				if _, seen := movedSet[update.NodeID]; !seen {
					movedSet[update.NodeID] = struct{}{}
					res.MovedNodeIDs = append(res.MovedNodeIDs, update.NodeID)
				}
			}
		}
	}

	for _, create := range nodeCreates {
		trimmedName := strings.TrimSpace(create.Name)
		// Guard against accidental duplicate building creation in the same version
		// when a building with the exact same trimmed name already exists.
		if trimmedName != "" && trimmedName != "อาคารใหม่" {
			existing, findErr := store.FindBuildingByExactName(versionID, trimmedName)
			if findErr == nil && existing.ID > 0 {
				linkedNodeID := existing.ID
				if create.IsCustomPart {
					payload.CustomParts[create.CustomPartIndex].LinkedNodeID = &linkedNodeID
				} else {
					override := payload.Overrides[create.OverrideID]
					override.LinkedNodeID = &linkedNodeID
					payload.Overrides[create.OverrideID] = override
				}
				continue
			}
			if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
				return res, findErr
			}
		}

		created, err := store.CreateBuildingFrom3D(versionID, create)
		if err != nil {
			return res, err
		}
		res.CreatedNodes = append(res.CreatedNodes, created)

		linkedNodeID := created.ID
		if create.IsCustomPart {
			payload.CustomParts[create.CustomPartIndex].LinkedNodeID = &linkedNodeID
		} else {
			override := payload.Overrides[create.OverrideID]
			override.LinkedNodeID = &linkedNodeID
			payload.Overrides[create.OverrideID] = override
		}
	}

	return res, nil
}

func createMapNodeFrom3D(tx *gorm.DB, versionID uint, building map3DNodeCreate) (models.MapNode, error) {
	var created models.MapNode
	err := tx.Raw(`
		INSERT INTO map_nodes (
			version_id, name, is_building, node_type, floor, building_node_id, badge_label, floor_range,
			service_status, category_id, keywords, indoor_guide, image_url, image_urls,
			lat, lng, geom
		)
		VALUES (?, ?, TRUE, 'building', '', NULL, '', '', 'open', NULL, '', '', '', '[]'::jsonb, ?, ?,
			ST_SetSRID(ST_MakePoint(?, ?), 4326))
		RETURNING id, version_id, name, is_building, is_active, node_type, floor, building_node_id, badge_label,
			floor_range, service_status, category_id, keywords, indoor_guide,
			image_url, image_urls, lat, lng, created_at
	`,
		versionID,
		building.Name,
		building.Lat,
		building.Lng,
		building.Lng,
		building.Lat,
	).Scan(&created).Error
	return created, err
}

func map3DVersionFilePath(versionID uint) string {
	return filepath.Join(map3DOverridesDir, fmt.Sprintf("custom_3d_overrides_v%d.json", versionID))
}

func readMap3DPayloadUnlocked(versionID uint) (Map3DOverridesPayload, error) {
	paths := []string{map3DVersionFilePath(versionID)}
	if liveID, err := ResolveLiveVersionID(); err == nil && liveID == versionID {
		paths = append(paths, map3DOverridesFile)
	}

	for _, p := range paths {
		data, err := os.ReadFile(p)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return defaultMap3DPayload(), err
		}
		var payload Map3DOverridesPayload
		if err := json.Unmarshal(data, &payload); err != nil {
			return defaultMap3DPayload(), fmt.Errorf("failed to parse 3D overrides file %s: %w", p, err)
		}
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
		return payload, nil
	}

	return defaultMap3DPayload(), nil
}

func writeMap3DPayloadUnlocked(filePath string, payload Map3DOverridesPayload) error {
	if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
		return err
	}
	encoded, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return err
	}
	tmpPath := filePath + ".tmp"
	if err := os.WriteFile(tmpPath, encoded, 0o644); err != nil {
		return err
	}
	return os.Rename(tmpPath, filePath)
}

// cloneMap3DOverridesFile deep-copies 3D overrides from srcVersionID to dstVersionID
// and remaps any linked_node_id using oldToNewNodeID.
func cloneMap3DOverridesFile(srcVersionID, dstVersionID uint, oldToNewNodeID map[uint]uint) error {
	map3DMu.Lock()
	defer map3DMu.Unlock()

	payload, err := readMap3DPayloadUnlocked(srcVersionID)
	if err != nil {
		return err
	}

	clonedOverrides := make(map[string]Building3DOverride, len(payload.Overrides))
	for k, ov := range payload.Overrides {
		if ov.LinkedNodeID != nil {
			if mapped, ok := oldToNewNodeID[*ov.LinkedNodeID]; ok {
				m := mapped
				ov.LinkedNodeID = &m
			} else {
				ov.LinkedNodeID = nil
			}
		}
		clonedOverrides[k] = ov
	}

	clonedParts := make([]Custom3DPart, len(payload.CustomParts))
	for i, part := range payload.CustomParts {
		if part.LinkedNodeID != nil {
			if mapped, ok := oldToNewNodeID[*part.LinkedNodeID]; ok {
				m := mapped
				part.LinkedNodeID = &m
			} else {
				part.LinkedNodeID = nil
			}
		}
		clonedParts[i] = part
	}

	var clonedGroups []Map3DGroup
	if len(payload.Groups) > 0 {
		clonedGroups = make([]Map3DGroup, len(payload.Groups))
		for i, g := range payload.Groups {
			if g.LinkedNodeID != nil {
				if mapped, ok := oldToNewNodeID[*g.LinkedNodeID]; ok {
					m := mapped
					g.LinkedNodeID = &m
				} else {
					g.LinkedNodeID = nil
				}
			}
			clonedGroups[i] = g
		}
	}

	return writeMap3DPayloadUnlocked(map3DVersionFilePath(dstVersionID), Map3DOverridesPayload{
		Overrides:            clonedOverrides,
		HiddenRoadIDs:        payload.HiddenRoadIDs,
		RoadOverrides:        payload.RoadOverrides,
		CustomRoads:          payload.CustomRoads,
		CustomParts:          clonedParts,
		CustomElements:       payload.CustomElements,
		HiddenElementIDs:     payload.HiddenElementIDs,
		WalkwayLines:         payload.WalkwayLines,
		HiddenWalkwayLineIDs: payload.HiddenWalkwayLineIDs,
		Groups:               clonedGroups,
	})
}

// syncLiveMap3DLegacyFile keeps data/map3d/custom_3d_overrides.json aligned with the current Live version.
func syncLiveMap3DLegacyFile(liveVersionID uint) {
	map3DMu.Lock()
	defer map3DMu.Unlock()

	payload, err := readMap3DPayloadUnlocked(liveVersionID)
	if err != nil {
		log.Printf("[Map3D] Warning: failed to read live version #%d overrides for legacy sync: %v", liveVersionID, err)
		return
	}
	if err := writeMap3DPayloadUnlocked(map3DOverridesFile, payload); err != nil {
		log.Printf("[Map3D] Warning: failed to sync legacy live 3D overrides file (%s): %v", map3DOverridesFile, err)
	}
}

// GetMap3DOverrides returns saved 3D model customizations for the requested version_id / preview_version_id,
// defaulting to the current Live version for public users.
func GetMap3DOverrides(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "version_id", "preview_version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	map3DMu.RLock()
	payload, readErr := readMap3DPayloadUnlocked(versionID)
	map3DMu.RUnlock()

	if readErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถอ่านข้อมูลการปรับแต่งโมเดล 3D ได้"})
		return
	}

	rev := computeMap3DRevision(payload)
	payload.Revision = rev
	payload.BaseRevision = ""
	c.Header("Cache-Control", "no-store, no-cache, must-revalidate")
	c.Header("Pragma", "no-cache")
	if rev != "" {
		c.Header("ETag", fmt.Sprintf("%q", rev))
	}

	c.JSON(http.StatusOK, payload)
}

// Road-only saves must not normalize buildings or enqueue writes to the navigation graph.
func prepareMap3DSave(previous, payload Map3DOverridesPayload) ([]map3DNodeSync, []map3DNodeCreate, error) {
	if onlyVisualRoadsChanged(previous, payload) {
		return nil, nil, nil
	}
	nodeUpdates, err := collectMap3DNodeSync(payload)
	if err != nil {
		return nil, nil, err
	}
	// Normalize optional per-block opacity into safe [0.1, 1.0] range
	for k, ov := range payload.Overrides {
		if ov.Opacity != nil {
			v := *ov.Opacity
			if math.IsNaN(v) || math.IsInf(v, 0) {
				ov.Opacity = nil
			} else {
				if v < 0.1 {
					v = 0.1
				} else if v > 1.0 {
					v = 1.0
				}
				v = math.Round(v*100) / 100
				ov.Opacity = &v
			}
			payload.Overrides[k] = ov
		}
	}
	for i := range payload.CustomParts {
		if payload.CustomParts[i].Opacity != nil {
			v := *payload.CustomParts[i].Opacity
			if math.IsNaN(v) || math.IsInf(v, 0) {
				payload.CustomParts[i].Opacity = nil
			} else {
				if v < 0.1 {
					v = 0.1
				} else if v > 1.0 {
					v = 1.0
				}
				v = math.Round(v*100) / 100
				payload.CustomParts[i].Opacity = &v
			}
		}
	}

	nodeCreates, err := collectMap3DNodeCreates(payload)
	if err != nil {
		return nil, nil, err
	}
	return nodeUpdates, nodeCreates, nil
}

// SaveMap3DOverrides persists admin 3D building customizations & custom extruded wings
// scoped to the specified ?version_id=... (defaults to Live version if omitted).
func SaveMap3DOverrides(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if rejectIfVersionLive(c, versionID) {
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxMap3DPayloadBytes)

	var payload Map3DOverridesPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "ขนาดข้อมูลโมเดล 3D เกินขีดจำกัด 5MB"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบข้อมูลโมเดล 3D ไม่ถูกต้อง"})
		return
	}

	if err := validateMap3DPayloadDimensions(payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	expectedRevision := extractExpectedMap3DRevision(c, payload.BaseRevision)
	payload.BaseRevision = ""
	payload.Revision = ""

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

	syncLegacyFile := false

	map3DMu.Lock()
	if currentRevision, conflict, revErr := verifyMap3DRevisionUnlocked(versionID, expectedRevision); revErr != nil {
		map3DMu.Unlock()
		log.Printf("[Map3D] Failed to verify 3D overrides revision for version #%d: %v", versionID, revErr)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถตรวจสอบเวอร์ชันข้อมูลโมเดล 3D ล่าสุดได้"})
		return
	} else if conflict {
		map3DMu.Unlock()
		c.JSON(http.StatusConflict, gin.H{
			"error":            "มีการบันทึกข้อมูลแผนที่ใหม่กว่าโดยเจ้าหน้าที่ท่านอื่น กรุณาโหลดข้อมูลล่าสุดก่อนบันทึก",
			"current_revision": currentRevision,
		})
		return
	}
	versionFilePath := map3DVersionFilePath(versionID)
	previousPayload, prevReadErr := readMap3DPayloadUnlocked(versionID)
	if prevReadErr != nil {
		map3DMu.Unlock()
		log.Printf("[Map3D] Refusing to overwrite unreadable/corrupt 3D overrides for version #%d: %v", versionID, prevReadErr)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไฟล์ข้อมูลโมเดล 3D เดิมเสียหายหรือไม่สามารถอ่านได้ จึงระงับการบันทึกเพื่อป้องกันข้อมูลสูญหาย"})
		return
	}
	// Older clients omit these keys. Explicit empty arrays/maps clear saved edits.
	preserveMissingRoads(&payload, previousPayload)
	nodeUpdates, nodeCreates, err := prepareMap3DSave(previousPayload, payload)
	if err != nil {
		map3DMu.Unlock()
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	previousFile, previousFileErr := os.ReadFile(versionFilePath)
	if previousFileErr != nil && !os.IsNotExist(previousFileErr) {
		map3DMu.Unlock()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถอ่านข้อมูลโมเดล 3D เดิมได้"})
		return
	}
	previousFileExists := previousFileErr == nil

	var changedNodes []models.MapNode
	var changedNodesBefore []models.MapNode
	var createdNodes []models.MapNode
	invalidLinkedNode := false
	fileWritten := false
	var writeErr error
	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		var ver models.MapVersion
		if err := tx.Select("id, is_live").First(&ver, versionID).Error; err == nil {
			syncLegacyFile = ver.IsLive
		}

		syncRes, syncErr := applyMap3DNodeSyncAndCreates(
			gormMap3DNodeStore{tx: tx},
			versionID,
			&payload,
			nodeUpdates,
			nodeCreates,
		)
		if syncErr != nil {
			invalidLinkedNode = syncRes.InvalidLinkedNode
			return syncErr
		}
		changedNodes = syncRes.ChangedNodes
		changedNodesBefore = syncRes.ChangedNodesBefore
		createdNodes = syncRes.CreatedNodes

		if len(syncRes.MovedNodeIDs) > 0 {
			if err := tx.Exec(`
				UPDATE map_edges AS e
				SET distance_m = ST_Distance(a.geom::geography, b.geom::geography),
				    geom = ST_MakeLine(a.geom, b.geom)
				FROM map_nodes AS a, map_nodes AS b
				WHERE e.version_id = ?
				  AND e.from_node = a.id
				  AND e.to_node = b.id
				  AND (e.from_node IN ? OR e.to_node IN ?)
			`, versionID, syncRes.MovedNodeIDs, syncRes.MovedNodeIDs).Error; err != nil {
				return err
			}
		}

		writeErr = writeMap3DPayloadUnlocked(versionFilePath, payload)
		if writeErr != nil {
			return writeErr
		}
		fileWritten = true
		return nil
	})
	if txErr != nil {
		if fileWritten {
			if previousFileExists {
				if restoreErr := os.WriteFile(versionFilePath, previousFile, 0o644); restoreErr != nil {
					log.Printf("Warning: failed to restore 3D override file after database transaction failure: %v", restoreErr)
				}
			} else if removeErr := os.Remove(versionFilePath); removeErr != nil && !os.IsNotExist(removeErr) {
				log.Printf("Warning: failed to remove 3D override file after database transaction failure: %v", removeErr)
			}
		}
		map3DMu.Unlock()
		if writeErr != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกข้อมูลโมเดล 3D ได้"})
			return
		}
		if invalidLinkedNode {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่พบอาคารที่เชื่อมกับโมเดล 3D ในเวอร์ชันนี้"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถอัปเดตข้อมูลอาคารจากโมเดล 3D ได้"})
		return
	}

	if syncLegacyFile {
		if err := writeMap3DPayloadUnlocked(map3DOverridesFile, payload); err != nil {
			log.Printf("Warning: failed to sync legacy 3D override file: %v", err)
		}
	}
	map3DMu.Unlock()

	for i := range createdNodes {
		if autoKw, syncErr := keywords.SyncNodeKeywords(config.DB, createdNodes[i].ID); syncErr != nil {
			log.Printf("[Map3D] Warning: failed to sync keywords for new building #%d: %v", createdNodes[i].ID, syncErr)
		} else {
			createdNodes[i].Keywords = autoKw
		}
	}
	for i := range changedNodes {
		if changedNodesBefore[i].Name != changedNodes[i].Name {
			if autoKw, syncErr := keywords.SyncNodeKeywords(config.DB, changedNodes[i].ID); syncErr != nil {
				log.Printf("[Map3D] Warning: failed to sync keywords for renamed building #%d: %v", changedNodes[i].ID, syncErr)
			} else {
				changedNodes[i].Keywords = autoKw
			}
		}
	}

	mirroredToDrafts := false
	if syncLegacyFile {
		for _, created := range createdNodes {
			if mirrorErr := syncNewLiveBuildingToDrafts(config.DB, created); mirrorErr != nil {
				log.Printf("[Map3D] Warning: failed to mirror new LIVE building #%d to drafts: %v", created.ID, mirrorErr)
			} else {
				mirroredToDrafts = true
			}
		}
		for i, after := range changedNodes {
			if !after.IsBuilding {
				continue
			}
			before := changedNodesBefore[i]
			if before.Name != after.Name {
				if updatedDrafts, mirrorErr := syncUpdatedLiveBuildingToDrafts(config.DB, before, after); mirrorErr != nil {
					log.Printf("[Map3D] Warning: failed to mirror renamed LIVE building #%d to drafts: %v", after.ID, mirrorErr)
				} else if updatedDrafts > 0 {
					mirroredToDrafts = true
				}
			}
		}
	}

	if mirroredToDrafts {
		InvalidateAllRouteGraphCache()
	} else if len(changedNodes) > 0 || len(createdNodes) > 0 {
		InvalidateRouteGraphCache(versionID)
	}

	savedRevision := computeMap3DRevision(payload)
	payload.Revision = savedRevision
	c.Header("Cache-Control", "no-store, no-cache, must-revalidate")
	c.Header("Pragma", "no-cache")
	if savedRevision != "" {
		c.Header("ETag", fmt.Sprintf("%q", savedRevision))
	}

	// Only record audit logs when editing the LIVE version directly (DRAFT edits are logged on Publish).
	// Also compare normalized 3D payload before vs after so repeated no-op saves do not spam history.
	if shouldAuditVersion(versionID) {
		for i, after := range changedNodes {
			before := changedNodesBefore[i]
			changes := []string{"ซิงก์ข้อมูลจากโมเดล 3D"}
			if before.Name != after.Name {
				changes = append(changes, fmt.Sprintf("เปลี่ยนชื่อเป็น \"%s\"", after.Name))
			}
			if before.Lat != after.Lat || before.Lng != after.Lng {
				changes = append(changes, "ปรับตำแหน่งพิกัด")
			}
			RecordAuditLog(c, AuditEntry{
				ActionType:  "node_update",
				ActionLabel: "ซิงก์ข้อมูลอาคารจากโมเดล 3D",
				EntityType:  "node",
				EntityID:    after.ID,
				BadgeText:   after.BadgeLabel,
				TargetTitle: after.Name,
				Summary:     strings.Join(changes, " • "),
				Before:      before,
				After:       after,
			})
		}
		for _, created := range createdNodes {
			RecordAuditLog(c, AuditEntry{
				ActionType:  "node_create",
				ActionLabel: "เพิ่มตึกจากโมเดล 3D",
				EntityType:  "node",
				EntityID:    created.ID,
				BadgeText:   "อาคาร",
				TargetTitle: created.Name,
				Summary:     "สร้างข้อมูลอาคารจากโมเดล 3D",
				Before:      nil,
				After:       created,
			})
		}

		var versionBuildings []models.MapNode
		_ = config.DB.Select("id, name, name_en, is_building").
			Where("version_id = ? AND is_building = ?", versionID, true).
			Find(&versionBuildings).Error
		nodeKeyByID := buildNodeBuildingKeyMap(versionBuildings)
		if !map3DPayloadsEqual(previousPayload, payload, nodeKeyByID) || len(changedNodes) > 0 || len(createdNodes) > 0 {
			RecordAuditLog(c, AuditEntry{
				ActionType:  "map3d_save",
				ActionLabel: "บันทึกโมเดลแผนที่ 3D",
				EntityType:  "map_3d",
				EntityID:    versionID,
				BadgeText:   "MAP 3D",
				TargetTitle: fmt.Sprintf("แผนที่ 3D เวอร์ชัน #%d", versionID),
				Summary: fmt.Sprintf(
					"บันทึกโมเดล 3D (rev: %s · ตึกปรับแต่ง %d · ชิ้นส่วนเสริม %d · กลุ่ม %d · องค์ประกอบ %d · ทางเชื่อม %d · ถนนเปลี่ยน %d)",
					savedRevision,
					len(payload.Overrides),
					len(payload.CustomParts),
					len(payload.Groups),
					len(payload.CustomElements),
					len(payload.WalkwayLines),
					countRoadChanges(previousPayload, payload),
				),
				Before: nil,
				After: gin.H{
					"version_id":      versionID,
					"revision":        savedRevision,
					"overrides_count": len(payload.Overrides),
					"custom_parts":    len(payload.CustomParts),
					"groups_count":    len(payload.Groups),
					"custom_elements": len(payload.CustomElements),
					"walkway_lines":   len(payload.WalkwayLines),
					"roads_changed":   countRoadChanges(previousPayload, payload),
					"synced_nodes":    len(changedNodes),
					"created_nodes":   len(createdNodes),
				},
			})
		}
	}

	c.JSON(http.StatusOK, payload)
}
