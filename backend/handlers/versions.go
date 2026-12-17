package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"hospital-nav-backend/config"
	"hospital-nav-backend/middleware"
	"hospital-nav-backend/models"
)

type MapVersionSummary struct {
	ID            uint      `json:"id"`
	Name          string    `json:"name"`
	Description   string    `json:"description"`
	IsLive        bool      `json:"is_live"`
	NodeCount     int64     `json:"node_count"`
	BuildingCount int64     `json:"building_count"`
	EdgeCount     int64     `json:"edge_count"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

type mapVersionMetaRequest struct {
	Name              string `json:"name"`
	Description       string `json:"description"`
	KeepBuildingsOnly bool   `json:"keep_buildings_only"`
}

const (
	liveVersionReadOnlyErrMsg      = "ไม่สามารถแก้ไขเวอร์ชันที่ใช้งานจริง (LIVE) ได้ กรุณาคัดลอกเป็นฉบับร่าง (DRAFT) ก่อนแก้ไข"
	maxMapVersionNameRunes         = 255
	maxBuildingNameMatchDistanceM  = 200.0
	maxWaypointCoordMatchDistanceM = 2.0
	maxNodeLineageDepth            = 16
	maxNodeAliasHops               = 10
)

var (
	errMapVersionIsLive      = errors.New(liveVersionReadOnlyErrMsg)
	clonedTimestampSuffixRe  = regexp.MustCompile(`\s*\(\d{2}/\d{2}\s+\d{2}:\d{2}\)\s*$`)
	clonedVersionNamePrefixs = []string{
		"ฉบับร่างจาก",
		"ชุดเส้นทางใหม่จาก",
	}
)

// lockAllMapVersionsTx locks every row in map_versions in deterministic id ASC order using FOR UPDATE.
// Because map_versions holds only a small number of rows, locking all rows eliminates READ COMMITTED
// snapshot races between concurrent PublishMapVersion / DeleteMapVersion / RollbackAuditLog calls.
func lockAllMapVersionsTx(tx *gorm.DB) ([]models.MapVersion, error) {
	var versions []models.MapVersion
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Order("id ASC").Find(&versions).Error; err != nil {
		return nil, err
	}
	return versions, nil
}

// buildClonedVersionName strips stacked clone prefixes ("ฉบับร่างจาก", "ชุดเส้นทางใหม่จาก")
// and repeated trailing "(dd/mm hh:mm)" timestamps, then truncates the base name in UTF-8 runes
// so the resulting name always fits PostgreSQL VARCHAR(255).
func buildClonedVersionName(srcName string, now time.Time) string {
	base := strings.TrimSpace(srcName)
	for {
		prev := base
		base = strings.TrimSpace(base)
		for _, prefix := range clonedVersionNamePrefixs {
			if strings.HasPrefix(base, prefix) {
				rest := strings.TrimPrefix(base, prefix)
				if rest == "" || strings.HasPrefix(rest, " ") || strings.HasPrefix(rest, "\t") {
					base = strings.TrimSpace(rest)
				}
			}
		}
		base = strings.TrimSpace(clonedTimestampSuffixRe.ReplaceAllString(base, ""))
		if base == prev {
			break
		}
	}
	if base == "" {
		base = "แผนที่"
	}

	const prefix = "ฉบับร่างจาก "
	suffix := fmt.Sprintf(" (%s)", now.Format("02/01 15:04"))
	maxBaseRunes := maxMapVersionNameRunes - utf8.RuneCountInString(prefix) - utf8.RuneCountInString(suffix)
	if maxBaseRunes < 1 {
		return truncateRunes(prefix+base+suffix, maxMapVersionNameRunes)
	}
	if utf8.RuneCountInString(base) > maxBaseRunes {
		if maxBaseRunes > 3 {
			base = strings.TrimSpace(truncateRunes(base, maxBaseRunes-3)) + "..."
		} else {
			base = truncateRunes(base, maxBaseRunes)
		}
	}
	return prefix + base + suffix
}

// cloneDepartmentForNode clones a Department record for targetNodeID while preserving CategoryID safely.
func cloneDepartmentForNode(d models.Department, targetNodeID uint) models.Department {
	var catID *uint
	if d.CategoryID != nil {
		v := *d.CategoryID
		catID = &v
	}
	return models.Department{
		NodeID:         targetNodeID,
		CategoryID:     catID,
		Name:           d.Name,
		Floor:          d.Floor,
		OperatingHours: d.OperatingHours,
		Phone:          d.Phone,
		Keywords:       d.Keywords,
	}
}

// isMapVersionLive checks whether the specified map version is currently LIVE (is_live = true).
func isMapVersionLive(versionID uint) (bool, error) {
	if versionID == 0 {
		return false, nil
	}
	var v models.MapVersion
	if err := config.DB.Select("id, is_live").First(&v, versionID).Error; err != nil {
		return false, err
	}
	return v.IsLive, nil
}

// rejectIfVersionLive writes HTTP 403 Forbidden and returns true when attempting to mutate a LIVE map version
// unless the admin explicitly opted into live editing via X-Allow-Live-Edit: true (after UI confirmation).
func rejectIfVersionLive(c *gin.Context, versionID uint) bool {
	if strings.EqualFold(strings.TrimSpace(c.GetHeader("X-Allow-Live-Edit")), "true") ||
		strings.EqualFold(strings.TrimSpace(c.Query("allow_live_edit")), "true") {
		return false
	}
	isLive, err := isMapVersionLive(versionID)
	if err == nil && isLive {
		c.JSON(http.StatusForbidden, gin.H{
			"error": liveVersionReadOnlyErrMsg,
		})
		return true
	}
	return false
}

// ResolveLiveVersionID returns the ID of the currently live map version,
// using the in-memory graph cache to avoid redundant DB lookups.
func ResolveLiveVersionID() (uint, error) {
	if config.DB == nil {
		return 0, errors.New("ไม่พบการเชื่อมต่อฐานข้อมูล")
	}
	return routeGraphCache.GetOrLoadLiveVersionID(func() (uint, error) {
		var live models.MapVersion
		if err := config.DB.Where("is_live = ?", true).Order("id ASC").First(&live).Error; err == nil && live.ID > 0 {
			return live.ID, nil
		}
		if err := config.DB.Order("id ASC").First(&live).Error; err == nil && live.ID > 0 {
			return live.ID, nil
		}
		return 0, errors.New("ไม่พบข้อมูลเวอร์ชันแผนที่ในระบบ")
	})
}

// ResolveRequestedVersionID parses the given query param (e.g. version_id or preview_version_id)
// ONLY when the request carries a valid authenticated admin_session cookie; otherwise it ignores
// the override parameter and serves the currently active Live version.
func ResolveRequestedVersionID(c *gin.Context, queryKeys ...string) (uint, error) {
	isAdmin := middleware.HasValidAdminSession(c)
	for _, key := range queryKeys {
		raw := strings.TrimSpace(c.Query(key))
		if raw == "" {
			continue
		}
		if !isAdmin {
			// Unauthenticated callers may only read the active published Live version.
			return ResolveLiveVersionID()
		}
		parsed, err := strconv.ParseUint(raw, 10, 64)
		if err != nil || parsed == 0 {
			return 0, fmt.Errorf("พารามิเตอร์ %s ไม่ถูกต้อง", key)
		}
		var v models.MapVersion
		if err := config.DB.First(&v, uint(parsed)).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return 0, fmt.Errorf("ไม่พบเวอร์ชันแผนที่ #%d", parsed)
			}
			log.Printf("[Versions] Failed to query map version #%d: %v", parsed, err)
			return 0, errors.New("ไม่สามารถตรวจสอบเวอร์ชันแผนที่ได้")
		}
		return v.ID, nil
	}
	return ResolveLiveVersionID()
}

func buildVersionSummary(v models.MapVersion) MapVersionSummary {
	var nodeCount, buildingCount, edgeCount int64
	config.DB.Model(&models.MapNode{}).Where("version_id = ?", v.ID).Count(&nodeCount)
	config.DB.Model(&models.MapNode{}).Where("version_id = ? AND is_building = ?", v.ID, true).Count(&buildingCount)
	config.DB.Model(&models.MapEdge{}).Where("version_id = ?", v.ID).Count(&edgeCount)

	return MapVersionSummary{
		ID:            v.ID,
		Name:          v.Name,
		Description:   v.Description,
		IsLive:        v.IsLive,
		NodeCount:     nodeCount,
		BuildingCount: buildingCount,
		EdgeCount:     edgeCount,
		CreatedAt:     v.CreatedAt,
		UpdatedAt:     v.UpdatedAt,
	}
}

// GetMapVersions returns all map versions with live status and aggregated node/building/edge counts
// using 2 GROUP BY queries (avoiding N+1 COUNT queries).
func GetMapVersions(c *gin.Context) {
	versions := make([]models.MapVersion, 0)
	if err := config.DB.Order("is_live DESC, id ASC").Find(&versions).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงรายการเวอร์ชันแผนที่ได้"})
		return
	}

	type nodeAgg struct {
		VersionID     uint  `gorm:"column:version_id"`
		NodeCount     int64 `gorm:"column:node_count"`
		BuildingCount int64 `gorm:"column:building_count"`
	}
	type edgeAgg struct {
		VersionID uint  `gorm:"column:version_id"`
		EdgeCount int64 `gorm:"column:edge_count"`
	}

	nodeCounts := make(map[uint]nodeAgg, len(versions))
	var nodeRows []nodeAgg
	if err := config.DB.Table("map_nodes").
		Select("version_id, COUNT(*) AS node_count, COALESCE(SUM(CASE WHEN is_building THEN 1 ELSE 0 END), 0) AS building_count").
		Group("version_id").
		Scan(&nodeRows).Error; err == nil {
		for _, r := range nodeRows {
			nodeCounts[r.VersionID] = r
		}
	}

	edgeCounts := make(map[uint]int64, len(versions))
	var edgeRows []edgeAgg
	if err := config.DB.Table("map_edges").
		Select("version_id, COUNT(*) AS edge_count").
		Group("version_id").
		Scan(&edgeRows).Error; err == nil {
		for _, r := range edgeRows {
			edgeCounts[r.VersionID] = r.EdgeCount
		}
	}

	summaries := make([]MapVersionSummary, 0, len(versions))
	for _, v := range versions {
		nc := nodeCounts[v.ID]
		summaries = append(summaries, MapVersionSummary{
			ID:            v.ID,
			Name:          v.Name,
			Description:   v.Description,
			IsLive:        v.IsLive,
			NodeCount:     nc.NodeCount,
			BuildingCount: nc.BuildingCount,
			EdgeCount:     edgeCounts[v.ID],
			CreatedAt:     v.CreatedAt,
			UpdatedAt:     v.UpdatedAt,
		})
	}

	c.JSON(http.StatusOK, summaries)
}

// CloneMapVersion deep-copies map_nodes, departments, map_edges (with remapped node IDs),
// and 3D model overrides from the source version into a new Draft version.
func CloneMapVersion(c *gin.Context) {
	srcID64, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || srcID64 == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชันต้นแบบไม่ถูกต้อง"})
		return
	}
	srcVersionID := uint(srcID64)

	var req mapVersionMetaRequest
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบข้อมูลเวอร์ชันใหม่ไม่ถูกต้อง"})
		return
	}

	var srcVersion models.MapVersion
	if err := config.DB.First(&srcVersion, srcVersionID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันต้นแบบที่ต้องการคัดลอก"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถตรวจสอบเวอร์ชันต้นแบบได้"})
		return
	}

	newName := strings.TrimSpace(req.Name)
	if newName == "" {
		newName = buildClonedVersionName(srcVersion.Name, time.Now())
	} else {
		newName = truncateRunes(newName, maxMapVersionNameRunes)
	}
	newDesc := strings.TrimSpace(req.Description)
	if newDesc == "" {
		newDesc = fmt.Sprintf("คัดลอกจากเวอร์ชัน #%d (%s)", srcVersion.ID, srcVersion.Name)
	}

	var createdVersion models.MapVersion
	oldToNewNodeID := make(map[uint]uint)

	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		createdVersion = models.MapVersion{
			Name:        newName,
			Description: newDesc,
			IsLive:      false,
		}
		if err := tx.Create(&createdVersion).Error; err != nil {
			return err
		}

		// 1. Clone map_nodes from source version (optionally keeping only green buildings so admin can draw fresh paths)
		var srcNodes []models.MapNode
		nodeQuery := tx.Where("version_id = ?", srcVersionID)
		if req.KeepBuildingsOnly {
			nodeQuery = nodeQuery.Where("is_building = ?", true)
		}
		if err := nodeQuery.Order("id ASC").Find(&srcNodes).Error; err != nil {
			return err
		}

		for _, n := range srcNodes {
			imgJSON := string(n.ImageURLs)
			if strings.TrimSpace(imgJSON) == "" || strings.TrimSpace(imgJSON) == "null" {
				imgJSON = "[]"
			}
			var newNodeID uint
			if err := tx.Raw(`
				INSERT INTO map_nodes (version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, source_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
				VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
				RETURNING id
			`,
				createdVersion.ID,
				n.Name,
				n.NameEn,
				n.IsBuilding,
				n.IsActive,
				n.NodeType,
				n.Floor,
				n.ID,
				n.BadgeLabel,
				n.FloorRange,
				n.ServiceStatus,
				n.StatusColor,
				n.CategoryID,
				n.Keywords,
				n.IndoorGuide,
				n.ImageURL,
				imgJSON,
				n.Lat,
				n.Lng,
				n.Lng,
				n.Lat,
			).Scan(&newNodeID).Error; err != nil {
				return err
			}
			oldToNewNodeID[n.ID] = newNodeID
		}

		for _, node := range srcNodes {
			if node.BuildingNodeID == nil {
				continue
			}
			newNodeID, nodeExists := oldToNewNodeID[node.ID]
			newBuildingID, buildingExists := oldToNewNodeID[*node.BuildingNodeID]
			if !nodeExists || !buildingExists {
				continue
			}
			if err := tx.Model(&models.MapNode{}).
				Where("id = ?", newNodeID).
				Update("building_node_id", newBuildingID).Error; err != nil {
				return err
			}
		}

		// 2. Clone departments linked to source nodes so cloned buildings retain full department data
		if len(srcNodes) > 0 {
			srcNodeIDs := make([]uint, 0, len(srcNodes))
			for _, n := range srcNodes {
				srcNodeIDs = append(srcNodeIDs, n.ID)
			}
			var srcDepts []models.Department
			if err := tx.Where("node_id IN ?", srcNodeIDs).Order("id ASC").Find(&srcDepts).Error; err != nil {
				return err
			}
			if len(srcDepts) > 0 {
				clonedDepts := make([]models.Department, 0, len(srcDepts))
				for _, d := range srcDepts {
					if mappedNodeID, ok := oldToNewNodeID[d.NodeID]; ok {
						clonedDepts = append(clonedDepts, cloneDepartmentForNode(d, mappedNodeID))
					}
				}
				if len(clonedDepts) > 0 {
					if err := tx.Create(&clonedDepts).Error; err != nil {
						return err
					}
				}
			}
		}

		// 3. Clone all map_edges with remapped from_node / to_node and PostGIS LineString geom
		// (Skipped when KeepBuildingsOnly is true so admin starts with a clean path canvas)
		var srcEdges []models.MapEdge
		if !req.KeepBuildingsOnly {
			if err := tx.Where("version_id = ?", srcVersionID).Order("id ASC").Find(&srcEdges).Error; err != nil {
				return err
			}
		}
		for _, e := range srcEdges {
			newFrom, okFrom := oldToNewNodeID[e.FromNode]
			newTo, okTo := oldToNewNodeID[e.ToNode]
			if !okFrom || !okTo {
				continue
			}
			if err := tx.Exec(`
				INSERT INTO map_edges (
					version_id, from_node, to_node, distance_m, instruction,
					is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason, geom
				)
				SELECT
					?,
					a.id,
					b.id,
					ST_Distance(a.geom::geography, b.geom::geography),
					?,
					?,
					?,
					?,
					?,
					?,
					ST_MakeLine(a.geom, b.geom)
				FROM map_nodes AS a, map_nodes AS b
				WHERE a.id = ? AND b.id = ?
			`,
				createdVersion.ID,
				e.Instruction,
				e.IsWheelchairFriendly,
				e.IsActive,
				e.IsCovered,
				e.IsIndoorPassthrough,
				e.ClosureReason,
				newFrom,
				newTo,
			).Error; err != nil {
				return err
			}
		}

		return nil
	})
	if txErr != nil {
		log.Printf("[Versions] Failed to clone map version #%d: %v", srcVersionID, txErr)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถคัดลอกเวอร์ชันแผนที่ได้"})
		return
	}

	// 4. Deep-copy 3D model overrides JSON and remap linked_node_id; rollback half-created DB version on failure
	if err := cloneMap3DOverridesFile(srcVersionID, createdVersion.ID, oldToNewNodeID); err != nil {
		log.Printf("[Versions] Failed to clone 3D overrides for version #%d (cleaning up DB draft): %v", createdVersion.ID, err)
		if cleanupErr := config.DB.Transaction(func(tx *gorm.DB) error {
			var nodeIDs []uint
			if err := tx.Model(&models.MapNode{}).Where("version_id = ?", createdVersion.ID).Pluck("id", &nodeIDs).Error; err != nil {
				return err
			}
			if err := tx.Where("version_id = ?", createdVersion.ID).Delete(&models.MapEdge{}).Error; err != nil {
				return err
			}
			if len(nodeIDs) > 0 {
				if err := tx.Where("node_id IN ?", nodeIDs).Delete(&models.Department{}).Error; err != nil {
					return err
				}
			}
			if err := tx.Where("version_id = ?", createdVersion.ID).Delete(&models.MapNode{}).Error; err != nil {
				return err
			}
			return tx.Delete(&models.MapVersion{}, createdVersion.ID).Error
		}); cleanupErr != nil {
			log.Printf("[Versions] Warning: failed to clean up half-created draft #%d: %v", createdVersion.ID, cleanupErr)
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถคัดลอกโมเดล 3D ได้ จึงยกเลิกการสร้างฉบับร่างเพื่อป้องกันข้อมูลไม่สมบูรณ์"})
		return
	}

	InvalidateRouteGraphCache(createdVersion.ID)

	c.JSON(http.StatusCreated, buildVersionSummary(createdVersion))
}

// UpdateMapVersion updates name and description of a map version.
func UpdateMapVersion(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชันไม่ถูกต้อง"})
		return
	}

	var req mapVersionMetaRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบข้อมูลไม่ถูกต้อง"})
		return
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณาระบุชื่อเวอร์ชันแผนที่"})
		return
	}

	name = truncateRunes(name, maxMapVersionNameRunes)
	var version models.MapVersion
	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		allVersions, lockErr := lockAllMapVersionsTx(tx)
		if lockErr != nil {
			return lockErr
		}
		found := false
		for _, v := range allVersions {
			if v.ID == uint(id) {
				version = v
				found = true
				break
			}
		}
		if !found {
			return gorm.ErrRecordNotFound
		}
		if version.IsLive {
			return errMapVersionIsLive
		}
		version.Name = name
		version.Description = strings.TrimSpace(req.Description)
		return tx.Save(&version).Error
	})
	if txErr != nil {
		if errors.Is(txErr, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันแผนที่ที่ต้องการแก้ไข"})
			return
		}
		if errors.Is(txErr, errMapVersionIsLive) {
			c.JSON(http.StatusForbidden, gin.H{"error": liveVersionReadOnlyErrMsg})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกชื่อเวอร์ชันได้"})
		return
	}

	c.JSON(http.StatusOK, buildVersionSummary(version))
}

// PublishMapVersion atomically marks the specified version as Live (is_live = true)
// and demotes all other versions to Draft (is_live = false) inside a transaction.
// It computes a semantic diff against the previous Live version and records an audit log
// ONLY when actual updates exist.
func PublishMapVersion(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชันไม่ถูกต้อง"})
		return
	}

	// Pre-read 3D overrides OUTSIDE the DB transaction to avoid lock-order inversion with map3DMu.
	var preReadPrevLiveID uint
	if currentLiveID, liveErr := ResolveLiveVersionID(); liveErr == nil && currentLiveID > 0 {
		preReadPrevLiveID = currentLiveID
	}
	var old3D, new3D Map3DOverridesPayload
	var old3DErr, new3DErr error
	map3DMu.RLock()
	new3D, new3DErr = readMap3DPayloadUnlocked(uint(id))
	if preReadPrevLiveID > 0 && preReadPrevLiveID != uint(id) {
		old3D, old3DErr = readMap3DPayloadUnlocked(preReadPrevLiveID)
	}
	map3DMu.RUnlock()

	var (
		prevLive    models.MapVersion
		hasPrevLive bool
		target      models.MapVersion
		oldNodes    []models.MapNode
		newNodes    []models.MapNode
		oldEdges    []models.MapEdge
		newEdges    []models.MapEdge
	)

	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		allVersions, lockErr := lockAllMapVersionsTx(tx)
		if lockErr != nil {
			return lockErr
		}
		foundTarget := false
		for _, v := range allVersions {
			if v.IsLive && !hasPrevLive {
				prevLive = v
				hasPrevLive = true
			}
			if v.ID == uint(id) {
				target = v
				foundTarget = true
			}
		}
		if !foundTarget {
			return gorm.ErrRecordNotFound
		}

		switchingVersion := hasPrevLive && prevLive.ID != target.ID
		if switchingVersion {
			if err := tx.Where("version_id = ?", prevLive.ID).Order("id ASC").Find(&oldNodes).Error; err != nil {
				return err
			}
			if err := tx.Where("version_id = ?", target.ID).Order("id ASC").Find(&newNodes).Error; err != nil {
				return err
			}
			if err := tx.Where("version_id = ?", prevLive.ID).Order("id ASC").Find(&oldEdges).Error; err != nil {
				return err
			}
			if err := tx.Where("version_id = ?", target.ID).Order("id ASC").Find(&newEdges).Error; err != nil {
				return err
			}
		}

		if err := tx.Model(&models.MapVersion{}).Where("is_live = ?", true).Update("is_live", false).Error; err != nil {
			return err
		}
		if err := tx.Model(&models.MapVersion{}).Where("id = ?", target.ID).Updates(map[string]any{
			"is_live":    true,
			"updated_at": time.Now(),
		}).Error; err != nil {
			return err
		}
		target.IsLive = true

		if switchingVersion {
			if err := remapCrossVersionReferencesTx(tx, prevLive.ID, target.ID, oldNodes, newNodes); err != nil {
				return err
			}
		}
		return nil
	})
	if txErr != nil {
		if errors.Is(txErr, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันแผนที่ที่ต้องการเผยแพร่"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถตั้งค่าเวอร์ชันใช้งานจริงได้"})
		return
	}

	InvalidateAllRouteGraphCache()

	// Compute semantic diff after commit using the locked DB snapshots + 3D payloads (no lock nesting).
	var diff MapVersionDiffResult
	if hasPrevLive && prevLive.ID != target.ID {
		if prevLive.ID != preReadPrevLiveID {
			map3DMu.RLock()
			old3D, old3DErr = readMap3DPayloadUnlocked(prevLive.ID)
			map3DMu.RUnlock()
		}
		if old3DErr != nil || new3DErr != nil {
			log.Printf("[Versions] Warning: failed to read 3D overrides for diff between LIVE #%d and #%d (oldErr=%v, newErr=%v)", prevLive.ID, target.ID, old3DErr, new3DErr)
			diff = MapVersionDiffResult{
				HasChanges:  true,
				SummaryText: fmt.Sprintf("เผยแพร่เวอร์ชัน #%d (%s) เป็นแผนที่ใช้งานจริง", target.ID, target.Name),
			}
		} else {
			diff = compareMapVersionSnapshots(oldNodes, newNodes, oldEdges, newEdges, old3D, new3D)
		}
	} else if !hasPrevLive {
		diff = MapVersionDiffResult{
			HasChanges:  true,
			SummaryText: fmt.Sprintf("เผยแพร่เวอร์ชัน #%d (%s) เป็นแผนที่ใช้งานจริงครั้งแรก", target.ID, target.Name),
		}
	}

	// Keep private data/map3d/custom_3d_overrides.json in sync with the newly Live version
	syncLiveMap3DLegacyFile(target.ID)

	if diff.HasChanges {
		var beforePayload any
		if hasPrevLive && prevLive.ID != target.ID {
			beforePayload = gin.H{
				"previous_live_version_id":   prevLive.ID,
				"previous_live_version_name": prevLive.Name,
			}
		}
		summary := diff.SummaryText
		if summary == "" {
			summary = fmt.Sprintf("เผยแพร่เวอร์ชัน #%d (%s) เป็นแผนที่ใช้งานจริง", target.ID, target.Name)
		} else if hasPrevLive && prevLive.ID != target.ID {
			summary = fmt.Sprintf("อัปเดตจาก \"%s\" → \"%s\": %s", prevLive.Name, target.Name, summary)
		}
		RecordAuditLog(c, AuditEntry{
			ActionType:  "version_publish",
			ActionLabel: "อัปเดตแผนที่ 3D ขึ้น LIVE",
			EntityType:  "map_version",
			EntityID:    target.ID,
			BadgeText:   "LIVE",
			TargetTitle: target.Name,
			Summary:     summary,
			Before:      beforePayload,
			After: gin.H{
				"id":      target.ID,
				"name":    target.Name,
				"is_live": true,
				"diff":    diff,
			},
		})
	}

	type publishMapVersionResponse struct {
		MapVersionSummary
		HasChanges    bool   `json:"has_changes"`
		ChangeSummary string `json:"change_summary,omitempty"`
	}
	c.JSON(http.StatusOK, publishMapVersionResponse{
		MapVersionSummary: buildVersionSummary(target),
		HasChanges:        diff.HasChanges,
		ChangeSummary:     diff.SummaryText,
	})
}

// DeleteMapVersion deletes a non-live Draft map version along with its nodes, edges, departments, and 3D file.
func DeleteMapVersion(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชันไม่ถูกต้อง"})
		return
	}

	var target models.MapVersion
	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		allVersions, lockErr := lockAllMapVersionsTx(tx)
		if lockErr != nil {
			return lockErr
		}
		found := false
		for _, v := range allVersions {
			if v.ID == uint(id) {
				target = v
				found = true
				break
			}
		}
		if !found {
			return gorm.ErrRecordNotFound
		}
		if target.IsLive {
			return errMapVersionIsLive
		}

		var nodeIDs []uint
		if err := tx.Model(&models.MapNode{}).Where("version_id = ?", target.ID).Pluck("id", &nodeIDs).Error; err != nil {
			return err
		}
		if err := tx.Where("version_id = ?", target.ID).Delete(&models.MapEdge{}).Error; err != nil {
			return err
		}
		if len(nodeIDs) > 0 {
			if err := tx.Where("node_id IN ?", nodeIDs).Delete(&models.Department{}).Error; err != nil {
				return err
			}
			if err := cleanupVersionNodeReferencesTx(tx, target.ID, nodeIDs); err != nil {
				return err
			}
		}
		if err := tx.Where("version_id = ?", target.ID).Delete(&models.MapNode{}).Error; err != nil {
			return err
		}
		return tx.Delete(&models.MapVersion{}, target.ID).Error
	})
	if txErr != nil {
		if errors.Is(txErr, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันแผนที่ที่ต้องการลบ"})
			return
		}
		if errors.Is(txErr, errMapVersionIsLive) {
			c.JSON(http.StatusForbidden, gin.H{"error": liveVersionReadOnlyErrMsg})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถลบเวอร์ชันแผนที่ได้"})
		return
	}

	InvalidateAllRouteGraphCache()

	// Clean up versioned 3D overrides file safely under map3DMu.Lock()
	map3DMu.Lock()
	_ = os.Remove(map3DVersionFilePath(target.ID))
	map3DMu.Unlock()

	c.JSON(http.StatusOK, gin.H{
		"message": "ลบเวอร์ชันแผนที่เรียบร้อยแล้ว",
		"id":      target.ID,
	})
}

// ClearVersionPaths removes all map_edges and non-building junction nodes (is_building = false)
// in a Draft map version while keeping all green building nodes (is_building = true) and their departments intact.
func ClearVersionPaths(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชันไม่ถูกต้อง"})
		return
	}

	var target models.MapVersion
	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		allVersions, lockErr := lockAllMapVersionsTx(tx)
		if lockErr != nil {
			return lockErr
		}
		found := false
		for _, v := range allVersions {
			if v.ID == uint(id) {
				target = v
				found = true
				break
			}
		}
		if !found {
			return gorm.ErrRecordNotFound
		}
		if target.IsLive {
			return errMapVersionIsLive
		}
		if err := tx.Where("version_id = ?", target.ID).Delete(&models.MapEdge{}).Error; err != nil {
			return err
		}
		if err := tx.Where("version_id = ? AND is_building = ?", target.ID, false).Delete(&models.MapNode{}).Error; err != nil {
			return err
		}
		return nil
	})
	if txErr != nil {
		if errors.Is(txErr, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันแผนที่"})
			return
		}
		if errors.Is(txErr, errMapVersionIsLive) {
			c.JSON(http.StatusForbidden, gin.H{"error": liveVersionReadOnlyErrMsg})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถล้างเส้นทางเดิมได้"})
		return
	}

	InvalidateRouteGraphCache(target.ID)

	c.JSON(http.StatusOK, gin.H{
		"message": "ล้างเส้นทางและจุดทางแยกเดิมเรียบร้อยแล้ว (ข้อมูลตึกสีเขียวอยู่ครบทั้งหมด)",
		"version": buildVersionSummary(target),
	})
}

func normalizeBuildingMatchKey(name, nameEn string) string {
	raw := strings.TrimSpace(name)
	if raw == "" {
		raw = strings.TrimSpace(nameEn)
	}
	if raw == "" {
		return ""
	}
	return strings.ToLower(strings.Join(strings.Fields(raw), " "))
}

// findMissingLiveBuildings returns buildings present in LIVE that do not yet exist in the target DRAFT,
// matching by normalized building name so existing draft buildings and 3D overrides remain untouched.
func findMissingLiveBuildings(liveBuildings, draftBuildings []models.MapNode) []models.MapNode {
	existingKeys := make(map[string]struct{}, len(draftBuildings))
	for _, b := range draftBuildings {
		key := normalizeBuildingMatchKey(b.Name, b.NameEn)
		if key != "" {
			existingKeys[key] = struct{}{}
		}
	}

	missing := make([]models.MapNode, 0)
	seenNew := make(map[string]struct{})
	for _, b := range liveBuildings {
		key := normalizeBuildingMatchKey(b.Name, b.NameEn)
		if key == "" {
			continue
		}
		if _, exists := existingKeys[key]; exists {
			continue
		}
		if _, dup := seenNew[key]; dup {
			continue
		}
		seenNew[key] = struct{}{}
		missing = append(missing, b)
	}
	return missing
}

// SyncBuildingsFromLive safely copies any building present in the active LIVE version
// that does not yet exist in the target DRAFT version (along with its departments),
// leaving all existing draft buildings, edits, paths, and 3D overrides untouched.
func SyncBuildingsFromLive(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชันไม่ถูกต้อง"})
		return
	}

	var target models.MapVersion
	if err := config.DB.First(&target, uint(id)).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันแผนที่ที่ต้องการซิงค์"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถตรวจสอบเวอร์ชันแผนที่ได้"})
		return
	}
	if target.IsLive {
		c.JSON(http.StatusBadRequest, gin.H{"error": "เวอร์ชันนี้คือเวอร์ชันใช้งานจริง (LIVE) อยู่แล้ว ไม่จำเป็นต้องซิงค์"})
		return
	}

	liveVersionID, err := ResolveLiveVersionID()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่พบเวอร์ชันใช้งานจริง (LIVE) ในระบบ"})
		return
	}
	if liveVersionID == target.ID {
		c.JSON(http.StatusOK, gin.H{
			"synced_count":     0,
			"synced_buildings": []models.MapNode{},
			"version":          buildVersionSummary(target),
			"message":          "ข้อมูลอาคารในฉบับร่างนี้ครบตรงกับ LIVE แล้ว",
		})
		return
	}

	syncedBuildings := make([]models.MapNode, 0)
	syncedNames := make([]string, 0)

	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		var liveBuildings []models.MapNode
		if err := tx.Where("version_id = ? AND is_building = ?", liveVersionID, true).
			Order("id ASC").
			Find(&liveBuildings).Error; err != nil {
			return err
		}

		var draftBuildings []models.MapNode
		if err := tx.Where("version_id = ? AND is_building = ?", target.ID, true).
			Find(&draftBuildings).Error; err != nil {
			return err
		}

		missing := findMissingLiveBuildings(liveBuildings, draftBuildings)
		if len(missing) == 0 {
			return nil
		}

		oldToNewNodeID := make(map[uint]uint, len(missing))
		srcNodeIDs := make([]uint, 0, len(missing))

		for _, n := range missing {
			imgJSON := string(n.ImageURLs)
			if strings.TrimSpace(imgJSON) == "" || strings.TrimSpace(imgJSON) == "null" {
				imgJSON = "[]"
			}
			var created models.MapNode
			if err := tx.Raw(`
				INSERT INTO map_nodes (version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, source_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
				VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
				RETURNING id, version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, source_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, created_at
			`,
				target.ID,
				n.Name,
				n.NameEn,
				true,
				n.IsActive,
				n.NodeType,
				n.Floor,
				n.ID,
				n.BadgeLabel,
				n.FloorRange,
				n.ServiceStatus,
				n.StatusColor,
				n.CategoryID,
				n.Keywords,
				n.IndoorGuide,
				n.ImageURL,
				imgJSON,
				n.Lat,
				n.Lng,
				n.Lng,
				n.Lat,
			).Scan(&created).Error; err != nil {
				return err
			}
			oldToNewNodeID[n.ID] = created.ID
			srcNodeIDs = append(srcNodeIDs, n.ID)
			syncedBuildings = append(syncedBuildings, created)
			syncedNames = append(syncedNames, created.Name)
		}

		// Clone departments attached to the newly synced buildings
		if len(srcNodeIDs) > 0 {
			var srcDepts []models.Department
			if err := tx.Where("node_id IN ?", srcNodeIDs).Order("id ASC").Find(&srcDepts).Error; err != nil {
				return err
			}
			if len(srcDepts) > 0 {
				clonedDepts := make([]models.Department, 0, len(srcDepts))
				for _, d := range srcDepts {
					if mappedNodeID, ok := oldToNewNodeID[d.NodeID]; ok {
						clonedDepts = append(clonedDepts, cloneDepartmentForNode(d, mappedNodeID))
					}
				}
				if len(clonedDepts) > 0 {
					if err := tx.Create(&clonedDepts).Error; err != nil {
						return err
					}
				}
			}
		}

		return nil
	})
	if txErr != nil {
		log.Printf("[Versions] Failed to sync buildings from LIVE #%d into DRAFT #%d: %v", liveVersionID, target.ID, txErr)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงข้อมูลตึกใหม่จาก LIVE ได้"})
		return
	}

	syncedCount := len(syncedBuildings)
	if syncedCount > 0 {
		InvalidateRouteGraphCache(target.ID)
	}
	message := "ข้อมูลอาคารในฉบับร่างนี้ครบตรงกับ LIVE แล้ว"
	if syncedCount > 0 {
		message = fmt.Sprintf("ดึงตึกใหม่จาก LIVE เข้าสู่ฉบับร่างแล้ว %d อาคาร", syncedCount)
	}

	c.JSON(http.StatusOK, gin.H{
		"synced_count":     syncedCount,
		"synced_buildings": syncedBuildings,
		"version":          buildVersionSummary(target),
		"message":          message,
	})
}

// syncNewLiveBuildingToDrafts mirrors a newly created building from the active LIVE version
// into all existing non-live DRAFT versions that do not yet contain a building with the same
// normalized name. Edits and deletes are never propagated so draft version isolation stays intact.
func syncNewLiveBuildingToDrafts(db *gorm.DB, created models.MapNode) error {
	if db == nil || !created.IsBuilding {
		return nil
	}
	targetKey := normalizeBuildingMatchKey(created.Name, created.NameEn)
	if targetKey == "" {
		return nil
	}

	var draftVersions []models.MapVersion
	if err := db.Where("is_live = ? AND id <> ?", false, created.VersionID).
		Order("id ASC").
		Find(&draftVersions).Error; err != nil {
		return err
	}
	if len(draftVersions) == 0 {
		return nil
	}

	imgJSON := string(created.ImageURLs)
	if strings.TrimSpace(imgJSON) == "" || strings.TrimSpace(imgJSON) == "null" {
		imgJSON = "[]"
	}

	return db.Transaction(func(tx *gorm.DB) error {
		for _, draft := range draftVersions {
			var draftBuildings []models.MapNode
			if err := tx.Select("id, name, name_en").
				Where("version_id = ? AND is_building = ?", draft.ID, true).
				Find(&draftBuildings).Error; err != nil {
				return err
			}
			exists := false
			for _, b := range draftBuildings {
				if normalizeBuildingMatchKey(b.Name, b.NameEn) == targetKey {
					exists = true
					break
				}
			}
			if exists {
				continue
			}

			if err := tx.Exec(`
				INSERT INTO map_nodes (version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, source_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
				VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
			`,
				draft.ID,
				created.Name,
				created.NameEn,
				true,
				created.IsActive,
				created.NodeType,
				created.Floor,
				created.ID,
				created.BadgeLabel,
				created.FloorRange,
				created.ServiceStatus,
				created.StatusColor,
				created.CategoryID,
				created.Keywords,
				created.IndoorGuide,
				created.ImageURL,
				imgJSON,
				created.Lat,
				created.Lng,
				created.Lng,
				created.Lat,
			).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func versionNodeDistanceM(lat1, lng1, lat2, lng2 float64) float64 {
	const earthRadiusM = 6371000.0
	dLat := (lat2 - lat1) * math.Pi / 180.0
	dLng := (lng2 - lng1) * math.Pi / 180.0
	lat1Rad := lat1 * math.Pi / 180.0
	lat2Rad := lat2 * math.Pi / 180.0
	sinDLat := math.Sin(dLat / 2.0)
	sinDLng := math.Sin(dLng / 2.0)
	a := sinDLat*sinDLat + math.Cos(lat1Rad)*math.Cos(lat2Rad)*sinDLng*sinDLng
	if a < 0 {
		a = 0
	} else if a > 1 {
		a = 1
	}
	return 2.0 * earthRadiusM * math.Atan2(math.Sqrt(a), math.Sqrt(1.0-a))
}

func resolveLineageRoot(startID uint, lineageMap map[uint]uint, maxDepth int) uint {
	if startID == 0 || len(lineageMap) == 0 || maxDepth <= 0 {
		return startID
	}
	curr := startID
	visited := make(map[uint]bool, 4)
	visited[curr] = true
	for hop := 0; hop < maxDepth; hop++ {
		parent, ok := lineageMap[curr]
		if !ok || parent == 0 || visited[parent] {
			break
		}
		visited[parent] = true
		curr = parent
	}
	return curr
}

// buildCrossVersionNodeMap deterministically computes a 1-to-1 mapping from oldNodes (previous LIVE)
// to newNodes (newly published LIVE) across 3 ordered tiers:
//  1. source_node_id lineage (direct forward, direct reverse, or shared ancestor via lineageMap)
//  2. Buildings (is_building=true): normalized name match + closest Haversine distance <= 200m
//  3. Non-buildings (waypoints/entrances): same node_type & floor (+ mapped building preference) <= 2m
func buildCrossVersionNodeMap(oldNodes, newNodes []models.MapNode, lineageMap map[uint]uint) map[uint]uint {
	oldToNew := make(map[uint]uint)
	if len(oldNodes) == 0 || len(newNodes) == 0 {
		return oldToNew
	}

	sortedOld := make([]models.MapNode, len(oldNodes))
	copy(sortedOld, oldNodes)
	sort.Slice(sortedOld, func(i, j int) bool { return sortedOld[i].ID < sortedOld[j].ID })

	sortedNew := make([]models.MapNode, len(newNodes))
	copy(sortedNew, newNodes)
	sort.Slice(sortedNew, func(i, j int) bool { return sortedNew[i].ID < sortedNew[j].ID })

	usedNew := make(map[uint]bool, len(sortedNew))
	newByID := make(map[uint]models.MapNode, len(sortedNew))
	newBySource := make(map[uint][]models.MapNode, len(sortedNew))
	for _, n := range sortedNew {
		newByID[n.ID] = n
		if n.SourceNodeID != nil && *n.SourceNodeID > 0 {
			newBySource[*n.SourceNodeID] = append(newBySource[*n.SourceNodeID], n)
		}
	}

	// Tier 1a: direct forward lineage (new.SourceNodeID == old.ID)
	for _, o := range sortedOld {
		for _, cand := range newBySource[o.ID] {
			if !usedNew[cand.ID] {
				oldToNew[o.ID] = cand.ID
				usedNew[cand.ID] = true
				break
			}
		}
	}

	// Tier 1b: direct reverse lineage (old.SourceNodeID == new.ID, e.g., rollback/re-publish)
	for _, o := range sortedOld {
		if _, matched := oldToNew[o.ID]; matched {
			continue
		}
		if o.SourceNodeID == nil || *o.SourceNodeID == 0 {
			continue
		}
		if cand, exists := newByID[*o.SourceNodeID]; exists && !usedNew[cand.ID] {
			oldToNew[o.ID] = cand.ID
			usedNew[cand.ID] = true
		}
	}

	// Tier 1c: shared ancestor lineage (e.g., sibling drafts cloned from the same parent)
	if len(lineageMap) > 0 || len(newBySource) > 0 {
		mergedLineage := make(map[uint]uint, len(lineageMap)+len(sortedOld)+len(sortedNew))
		for k, v := range lineageMap {
			if k > 0 && v > 0 {
				mergedLineage[k] = v
			}
		}
		for _, o := range sortedOld {
			if o.SourceNodeID != nil && *o.SourceNodeID > 0 {
				mergedLineage[o.ID] = *o.SourceNodeID
			}
		}
		for _, n := range sortedNew {
			if n.SourceNodeID != nil && *n.SourceNodeID > 0 {
				mergedLineage[n.ID] = *n.SourceNodeID
			}
		}
		newByRoot := make(map[uint][]models.MapNode)
		for _, n := range sortedNew {
			if usedNew[n.ID] {
				continue
			}
			root := resolveLineageRoot(n.ID, mergedLineage, maxNodeLineageDepth)
			if root != 0 && root != n.ID {
				newByRoot[root] = append(newByRoot[root], n)
			}
		}
		for _, o := range sortedOld {
			if _, matched := oldToNew[o.ID]; matched {
				continue
			}
			root := resolveLineageRoot(o.ID, mergedLineage, maxNodeLineageDepth)
			if root == 0 || root == o.ID {
				continue
			}
			cands := newByRoot[root]
			var picked *models.MapNode
			for i := range cands {
				c := &cands[i]
				if usedNew[c.ID] {
					continue
				}
				if c.IsBuilding == o.IsBuilding {
					picked = c
					break
				}
				if picked == nil {
					picked = c
				}
			}
			if picked != nil {
				oldToNew[o.ID] = picked.ID
				usedNew[picked.ID] = true
			}
		}
	}

	// Tier 2: buildings matched by normalized name + proximity (<= 200m)
	newBuildingsByKey := make(map[string][]models.MapNode)
	for _, n := range sortedNew {
		if !n.IsBuilding || usedNew[n.ID] {
			continue
		}
		if key := normalizeBuildingMatchKey(n.Name, n.NameEn); key != "" {
			newBuildingsByKey[key] = append(newBuildingsByKey[key], n)
		}
	}
	for _, o := range sortedOld {
		if !o.IsBuilding {
			continue
		}
		if _, matched := oldToNew[o.ID]; matched {
			continue
		}
		key := normalizeBuildingMatchKey(o.Name, o.NameEn)
		if key == "" {
			continue
		}
		bestID := uint(0)
		bestDist := math.Inf(1)
		for _, cand := range newBuildingsByKey[key] {
			if usedNew[cand.ID] {
				continue
			}
			d := versionNodeDistanceM(o.Lat, o.Lng, cand.Lat, cand.Lng)
			if d <= maxBuildingNameMatchDistanceM && (d < bestDist || (d == bestDist && (bestID == 0 || cand.ID < bestID))) {
				bestDist = d
				bestID = cand.ID
			}
		}
		if bestID > 0 {
			oldToNew[o.ID] = bestID
			usedNew[bestID] = true
		}
	}

	// Tier 3: non-buildings matched by node_type + floor + optional mapped building + proximity (<= 2m)
	for _, o := range sortedOld {
		if o.IsBuilding {
			continue
		}
		if _, matched := oldToNew[o.ID]; matched {
			continue
		}
		oldType := strings.TrimSpace(o.NodeType)
		oldFloor := strings.TrimSpace(o.Floor)
		var mappedOldBuilding uint
		if o.BuildingNodeID != nil && *o.BuildingNodeID > 0 {
			mappedOldBuilding = oldToNew[*o.BuildingNodeID]
		}

		bestID := uint(0)
		bestBuildingMatch := false
		bestDist := math.Inf(1)
		for _, cand := range sortedNew {
			if cand.IsBuilding || usedNew[cand.ID] {
				continue
			}
			if strings.TrimSpace(cand.NodeType) != oldType || strings.TrimSpace(cand.Floor) != oldFloor {
				continue
			}
			d := versionNodeDistanceM(o.Lat, o.Lng, cand.Lat, cand.Lng)
			if d > maxWaypointCoordMatchDistanceM {
				continue
			}
			sameBuilding := mappedOldBuilding > 0 && cand.BuildingNodeID != nil && *cand.BuildingNodeID == mappedOldBuilding
			better := false
			if bestID == 0 {
				better = true
			} else if sameBuilding && !bestBuildingMatch {
				better = true
			} else if sameBuilding == bestBuildingMatch && (d < bestDist || (d == bestDist && cand.ID < bestID)) {
				better = true
			}
			if better {
				bestID = cand.ID
				bestBuildingMatch = sameBuilding
				bestDist = d
			}
		}
		if bestID > 0 {
			oldToNew[o.ID] = bestID
			usedNew[bestID] = true
		}
	}

	return oldToNew
}

// remapBuildingIDs replaces mapped IDs from oldToNew, deduplicates preserving order,
// and preserves unmapped IDs (never silently wiping them to []).
func remapBuildingIDs(ids []uint, oldToNew map[uint]uint, oldVersionNodeSet map[uint]bool) (updated []uint, changed bool, unmapped []uint) {
	updated = make([]uint, 0, len(ids))
	seen := make(map[uint]bool, len(ids))
	for _, id := range ids {
		if id == 0 {
			changed = true
			continue
		}
		targetID := id
		if mapped, ok := oldToNew[id]; ok && mapped > 0 {
			if mapped != id {
				changed = true
			}
			targetID = mapped
		} else if oldVersionNodeSet[id] {
			unmapped = append(unmapped, id)
		}
		if seen[targetID] {
			changed = true
			continue
		}
		seen[targetID] = true
		updated = append(updated, targetID)
	}
	return updated, changed, unmapped
}

func remapAnnouncementTargetID(raw string, oldToNew map[uint]uint, oldVersionNodeSet map[uint]bool) (next string, changed bool, unmappedID uint) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return raw, false, 0
	}
	parsed, err := strconv.ParseUint(trimmed, 10, 64)
	if err != nil || parsed == 0 {
		return raw, false, 0
	}
	id := uint(parsed)
	if mapped, ok := oldToNew[id]; ok && mapped > 0 {
		if mapped == id {
			return raw, false, 0
		}
		return strconv.FormatUint(uint64(mapped), 10), true, 0
	}
	if oldVersionNodeSet[id] {
		return raw, false, id
	}
	return raw, false, 0
}

// remapCrossVersionReferencesTx remaps unversioned references (service_points, quick_menu_buttons,
// announcements) and updates flattened node_id_aliases inside the active publish/rollback transaction.
func remapCrossVersionReferencesTx(tx *gorm.DB, prevLiveID, targetID uint, oldNodes, newNodes []models.MapNode) error {
	if tx == nil || prevLiveID == 0 || targetID == 0 || prevLiveID == targetID {
		return nil
	}
	if oldNodes == nil {
		if err := tx.Where("version_id = ?", prevLiveID).Order("id ASC").Find(&oldNodes).Error; err != nil {
			return err
		}
	}
	if newNodes == nil {
		if err := tx.Where("version_id = ?", targetID).Order("id ASC").Find(&newNodes).Error; err != nil {
			return err
		}
	}

	type lineageRow struct {
		ID           uint
		SourceNodeID *uint
	}
	var lineageRows []lineageRow
	if err := tx.Model(&models.MapNode{}).
		Select("id, source_node_id").
		Where("source_node_id IS NOT NULL").
		Find(&lineageRows).Error; err != nil {
		return err
	}
	lineageMap := make(map[uint]uint, len(lineageRows))
	for _, r := range lineageRows {
		if r.SourceNodeID != nil && *r.SourceNodeID > 0 {
			lineageMap[r.ID] = *r.SourceNodeID
		}
	}

	oldToNew := buildCrossVersionNodeMap(oldNodes, newNodes, lineageMap)
	oldNodeSet := make(map[uint]bool, len(oldNodes))
	oldNodeIDs := make([]uint, 0, len(oldNodes))
	for _, n := range oldNodes {
		oldNodeSet[n.ID] = true
		oldNodeIDs = append(oldNodeIDs, n.ID)
	}

	// 1. Remap service_points.node_id
	if len(oldNodeIDs) > 0 {
		var sps []models.ServicePoint
		if err := tx.Where("node_id IN ?", oldNodeIDs).Order("id ASC").Find(&sps).Error; err != nil {
			return err
		}
		for _, sp := range sps {
			if sp.NodeID == nil || *sp.NodeID == 0 {
				continue
			}
			oldID := *sp.NodeID
			if newID, ok := oldToNew[oldID]; ok && newID > 0 {
				if err := tx.Model(&models.ServicePoint{}).Where("id = ?", sp.ID).Update("node_id", newID).Error; err != nil {
					return err
				}
			} else {
				log.Printf("[Versions] Warning: service_point #%d (%q) references unmapped node #%d (v%d -> v%d); preserved unchanged",
					sp.ID, sp.Name, oldID, prevLiveID, targetID)
			}
		}
	}

	// 2. Remap quick_menu_buttons.building_ids (preserve unmapped IDs, never wipe silently)
	if tx.Migrator().HasTable(&models.QuickMenuButton{}) {
		var menus []models.QuickMenuButton
		if err := tx.Select("id, label, building_ids").Order("id ASC").Find(&menus).Error; err != nil {
			return err
		}
		for _, m := range menus {
			trimmed := strings.TrimSpace(string(m.BuildingIDs))
			if trimmed == "" || trimmed == "null" || trimmed == "[]" {
				continue
			}
			var ids []uint
			if err := json.Unmarshal(m.BuildingIDs, &ids); err != nil || len(ids) == 0 {
				continue
			}
			updatedIDs, changed, unmapped := remapBuildingIDs(ids, oldToNew, oldNodeSet)
			if len(unmapped) > 0 {
				log.Printf("[Versions] Warning: quick_menu #%d (%q) has unmapped building_ids %v (v%d -> v%d); preserved unchanged",
					m.ID, m.Label, unmapped, prevLiveID, targetID)
			}
			if changed {
				if err := tx.Model(&models.QuickMenuButton{}).
					Where("id = ?", m.ID).
					Update("building_ids", normalizeBuildingIDsJSON(updatedIDs)).Error; err != nil {
					return err
				}
			}
		}
	}

	// 3. Remap announcements.target_building_id
	if tx.Migrator().HasColumn(&models.Announcement{}, "target_building_id") {
		var anns []models.Announcement
		if err := tx.Select("id, title, target_building_id").
			Where("COALESCE(TRIM(target_building_id), '') <> ''").
			Order("id ASC").
			Find(&anns).Error; err != nil {
			return err
		}
		for _, a := range anns {
			nextTarget, changed, unmappedID := remapAnnouncementTargetID(a.TargetBuildingID, oldToNew, oldNodeSet)
			if unmappedID > 0 {
				log.Printf("[Versions] Warning: announcement #%d (%q) references unmapped node #%d (v%d -> v%d); preserved unchanged",
					a.ID, a.Title, unmappedID, prevLiveID, targetID)
			}
			if changed {
				if err := tx.Model(&models.Announcement{}).
					Where("id = ?", a.ID).
					Update("target_building_id", nextTarget).Error; err != nil {
					return err
				}
			}
		}
	}

	// 4. Flatten and upsert node_id_aliases for stable printed QR resolution
	if len(oldToNew) > 0 && tx.Migrator().HasTable(&models.NodeIDAlias{}) {
		oldKeys := make([]uint, 0, len(oldToNew))
		for oldID := range oldToNew {
			oldKeys = append(oldKeys, oldID)
		}
		sort.Slice(oldKeys, func(i, j int) bool { return oldKeys[i] < oldKeys[j] })

		// Flatten existing chains pointing to oldID -> newID (oldKeys and newIDs are disjoint across versions)
		for _, oldID := range oldKeys {
			newID := oldToNew[oldID]
			if oldID == 0 || newID == 0 || oldID == newID {
				continue
			}
			if err := tx.Exec(`
				UPDATE node_id_aliases
				SET current_node_id = ?, updated_at = NOW()
				WHERE current_node_id = ?
			`, newID, oldID).Error; err != nil {
				return err
			}
		}
		for _, oldID := range oldKeys {
			newID := oldToNew[oldID]
			if oldID == 0 || newID == 0 || oldID == newID {
				continue
			}
			if err := tx.Exec(`
				INSERT INTO node_id_aliases (old_node_id, current_node_id, updated_at)
				VALUES (?, ?, NOW())
				ON CONFLICT (old_node_id) DO UPDATE
				SET current_node_id = EXCLUDED.current_node_id, updated_at = NOW()
			`, oldID, newID).Error; err != nil {
				return err
			}
		}
		// Always eliminate self-aliases (e.g., when rolling back/re-publishing a previous version)
		if err := tx.Exec(`DELETE FROM node_id_aliases WHERE old_node_id = current_node_id`).Error; err != nil {
			return err
		}
	}

	log.Printf("[Versions] Remapped %d/%d node(s) from v%d -> v%d", len(oldToNew), len(oldNodes), prevLiveID, targetID)
	return nil
}

// cleanupVersionNodeReferencesTx removes dangling references to nodeIDs when deleting a non-live version,
// keeping behavior consistent with DeleteNode's cleanupNodeReferencesTx.
func cleanupVersionNodeReferencesTx(tx *gorm.DB, versionID uint, nodeIDs []uint) error {
	if len(nodeIDs) == 0 {
		return nil
	}
	nodeIDSet := make(map[uint]bool, len(nodeIDs))
	nodeIDStrings := make([]string, 0, len(nodeIDs))
	for _, id := range nodeIDs {
		nodeIDSet[id] = true
		nodeIDStrings = append(nodeIDStrings, strconv.FormatUint(uint64(id), 10))
	}

	spRes := tx.Model(&models.ServicePoint{}).Where("node_id IN ?", nodeIDs).Update("node_id", nil)
	if spRes.Error != nil {
		return spRes.Error
	}

	var annCleared int64
	if tx.Migrator().HasColumn(&models.Announcement{}, "target_building_id") {
		annRes := tx.Model(&models.Announcement{}).
			Where("target_building_id IN ?", nodeIDStrings).
			Update("target_building_id", "")
		if annRes.Error != nil {
			return annRes.Error
		}
		annCleared = annRes.RowsAffected
	}

	var menusUpdated int
	if tx.Migrator().HasTable(&models.QuickMenuButton{}) {
		var menus []models.QuickMenuButton
		if err := tx.Select("id, building_ids").Find(&menus).Error; err != nil {
			return err
		}
		for _, m := range menus {
			trimmed := strings.TrimSpace(string(m.BuildingIDs))
			if trimmed == "" || trimmed == "null" || trimmed == "[]" {
				continue
			}
			var ids []uint
			if err := json.Unmarshal(m.BuildingIDs, &ids); err != nil || len(ids) == 0 {
				continue
			}
			filtered := make([]uint, 0, len(ids))
			changed := false
			for _, bid := range ids {
				if nodeIDSet[bid] {
					changed = true
					continue
				}
				filtered = append(filtered, bid)
			}
			if changed {
				if err := tx.Model(&models.QuickMenuButton{}).
					Where("id = ?", m.ID).
					Update("building_ids", normalizeBuildingIDsJSON(filtered)).Error; err != nil {
					return err
				}
				menusUpdated++
			}
		}
	}

	if spRes.RowsAffected > 0 || annCleared > 0 || menusUpdated > 0 {
		log.Printf("[Versions] Warning: cleaned dangling refs while deleting draft v%d (service_points=%d, announcements=%d, quick_menus=%d)",
			versionID, spRes.RowsAffected, annCleared, menusUpdated)
	}
	return nil
}

// resolveNodeAliasFromMap follows alias hops in memory, safely guarding against cycles and hop limits.
func resolveNodeAliasFromMap(startID uint, aliases map[uint]uint, maxHops int) (uint, bool) {
	if startID == 0 || len(aliases) == 0 || maxHops <= 0 {
		return 0, false
	}
	curr := startID
	visited := make(map[uint]bool, 4)
	visited[curr] = true
	moved := false
	for hop := 0; hop < maxHops; hop++ {
		next, ok := aliases[curr]
		if !ok || next == 0 {
			break
		}
		if visited[next] {
			return 0, false
		}
		visited[next] = true
		curr = next
		moved = true
	}
	if !moved || curr == startID {
		return 0, false
	}
	return curr, true
}

// ResolveNodeAlias follows node_id_aliases from nodeID to the current LIVE node ID (cycle-safe, max 10 hops).
func ResolveNodeAlias(db *gorm.DB, nodeID uint) (uint, bool) {
	if db == nil || nodeID == 0 {
		return 0, false
	}
	curr := nodeID
	visited := make(map[uint]bool, 4)
	visited[curr] = true
	moved := false
	for hop := 0; hop < maxNodeAliasHops; hop++ {
		var alias models.NodeIDAlias
		if err := db.Select("old_node_id, current_node_id").Where("old_node_id = ?", curr).First(&alias).Error; err != nil {
			break
		}
		if alias.CurrentNodeID == 0 || visited[alias.CurrentNodeID] {
			return 0, false
		}
		visited[alias.CurrentNodeID] = true
		curr = alias.CurrentNodeID
		moved = true
	}
	if !moved || curr == nodeID {
		return 0, false
	}
	return curr, true
}

// ResolveNodeAliasForLiveVersion resolves an old/historical node ID only when versionID is the active LIVE version.
func ResolveNodeAliasForLiveVersion(db *gorm.DB, nodeID, versionID uint) (uint, bool) {
	if db == nil || nodeID == 0 || versionID == 0 {
		return 0, false
	}
	liveID, err := ResolveLiveVersionID()
	if err != nil || liveID != versionID {
		return 0, false
	}
	return ResolveNodeAlias(db, nodeID)
}
