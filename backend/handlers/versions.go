package handlers

import (
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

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

const liveVersionReadOnlyErrMsg = "ไม่สามารถแก้ไขเวอร์ชันที่ใช้งานจริง (LIVE) ได้ กรุณาคัดลอกเป็นฉบับร่าง (DRAFT) ก่อนแก้ไข"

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

// ResolveLiveVersionID returns the ID of the currently live map version.
func ResolveLiveVersionID() (uint, error) {
	if config.DB == nil {
		return 0, errors.New("ไม่พบการเชื่อมต่อฐานข้อมูล")
	}
	var live models.MapVersion
	if err := config.DB.Where("is_live = ?", true).Order("id ASC").First(&live).Error; err == nil && live.ID > 0 {
		return live.ID, nil
	}
	if err := config.DB.Order("id ASC").First(&live).Error; err == nil && live.ID > 0 {
		return live.ID, nil
	}
	return 0, errors.New("ไม่พบข้อมูลเวอร์ชันแผนที่ในระบบ")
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
		newName = fmt.Sprintf("ฉบับร่างจาก %s (%s)", srcVersion.Name, time.Now().Format("02/01 15:04"))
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
				INSERT INTO map_nodes (version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
				VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
				RETURNING id
			`,
				createdVersion.ID,
				n.Name,
				n.NameEn,
				n.IsBuilding,
				n.IsActive,
				n.NodeType,
				n.Floor,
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
						clonedDepts = append(clonedDepts, models.Department{
							NodeID:         mappedNodeID,
							Name:           d.Name,
							Floor:          d.Floor,
							OperatingHours: d.OperatingHours,
							Phone:          d.Phone,
							Keywords:       d.Keywords,
						})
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

	RecordAuditLog(c, AuditEntry{
		ActionType:  "version_clone",
		ActionLabel: "สร้างเวอร์ชันฉบับร่าง",
		EntityType:  "map_version",
		EntityID:    createdVersion.ID,
		BadgeText:   "VERSION",
		TargetTitle: createdVersion.Name,
		Summary:     fmt.Sprintf("คัดลอกจากเวอร์ชัน #%d เป็นฉบับร่าง #%d", srcVersionID, createdVersion.ID),
		Before:      nil,
		After:       gin.H{"id": createdVersion.ID, "name": createdVersion.Name, "source_version_id": srcVersionID},
	})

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

	var version models.MapVersion
	if err := config.DB.First(&version, uint(id)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันแผนที่ที่ต้องการแก้ไข"})
		return
	}
	if version.IsLive {
		c.JSON(http.StatusForbidden, gin.H{"error": liveVersionReadOnlyErrMsg})
		return
	}

	version.Name = name
	version.Description = strings.TrimSpace(req.Description)
	if err := config.DB.Save(&version).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกชื่อเวอร์ชันได้"})
		return
	}

	c.JSON(http.StatusOK, buildVersionSummary(version))
}

// PublishMapVersion atomically marks the specified version as Live (is_live = true)
// and demotes all other versions to Draft (is_live = false) inside a transaction.
func PublishMapVersion(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชันไม่ถูกต้อง"})
		return
	}

	var target models.MapVersion
	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&target, uint(id)).Error; err != nil {
			return err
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

	// Keep private data/map3d/custom_3d_overrides.json in sync with the newly Live version
	syncLiveMap3DLegacyFile(target.ID)

	RecordAuditLog(c, AuditEntry{
		ActionType:  "version_publish",
		ActionLabel: "เผยแพร่แผนที่ใช้งานจริง",
		EntityType:  "map_version",
		EntityID:    target.ID,
		BadgeText:   "LIVE",
		TargetTitle: target.Name,
		Summary:     fmt.Sprintf("เผยแพร่เวอร์ชัน #%d (%s) เป็นแผนที่ใช้งานจริง", target.ID, target.Name),
		Before:      nil,
		After:       gin.H{"id": target.ID, "name": target.Name, "is_live": true},
	})

	c.JSON(http.StatusOK, buildVersionSummary(target))
}

// DeleteMapVersion deletes a non-live Draft map version along with its nodes, edges, departments, and 3D file.
func DeleteMapVersion(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชันไม่ถูกต้อง"})
		return
	}

	var target models.MapVersion
	if err := config.DB.First(&target, uint(id)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันแผนที่ที่ต้องการลบ"})
		return
	}
	if target.IsLive {
		c.JSON(http.StatusForbidden, gin.H{
			"error": liveVersionReadOnlyErrMsg,
		})
		return
	}

	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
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
			if err := tx.Model(&models.ServicePoint{}).Where("node_id IN ?", nodeIDs).Update("node_id", nil).Error; err != nil {
				return err
			}
		}
		if err := tx.Where("version_id = ?", target.ID).Delete(&models.MapNode{}).Error; err != nil {
			return err
		}
		return tx.Delete(&models.MapVersion{}, target.ID).Error
	})
	if txErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถลบเวอร์ชันแผนที่ได้"})
		return
	}

	// Clean up versioned 3D overrides file if it exists
	_ = os.Remove(map3DVersionFilePath(target.ID))

	RecordAuditLog(c, AuditEntry{
		ActionType:  "version_delete",
		ActionLabel: "ลบเวอร์ชันฉบับร่าง",
		EntityType:  "map_version",
		EntityID:    target.ID,
		BadgeText:   "VERSION",
		TargetTitle: target.Name,
		Summary:     fmt.Sprintf("ลบเวอร์ชันฉบับร่าง #%d (%s)", target.ID, target.Name),
		Before:      gin.H{"id": target.ID, "name": target.Name},
		After:       nil,
	})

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
	if err := config.DB.First(&target, uint(id)).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเวอร์ชันแผนที่"})
		return
	}
	if target.IsLive {
		c.JSON(http.StatusForbidden, gin.H{
			"error": liveVersionReadOnlyErrMsg,
		})
		return
	}

	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("version_id = ?", target.ID).Delete(&models.MapEdge{}).Error; err != nil {
			return err
		}
		if err := tx.Where("version_id = ? AND is_building = ?", target.ID, false).Delete(&models.MapNode{}).Error; err != nil {
			return err
		}
		return nil
	})
	if txErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถล้างเส้นทางเดิมได้"})
		return
	}

	RecordAuditLog(c, AuditEntry{
		ActionType:  "version_clear_paths",
		ActionLabel: "ล้างเส้นทางแผนที่",
		EntityType:  "map_version",
		EntityID:    target.ID,
		BadgeText:   "VERSION",
		TargetTitle: target.Name,
		Summary:     fmt.Sprintf("ล้างเส้นทางและจุดทางแยกทั้งหมดในเวอร์ชัน #%d (คงข้อมูลตึกไว้)", target.ID),
		Before:      nil,
		After:       gin.H{"id": target.ID, "name": target.Name},
	})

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
				INSERT INTO map_nodes (version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
				VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
				RETURNING id, version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, created_at
			`,
				target.ID,
				n.Name,
				n.NameEn,
				true,
				n.IsActive,
				n.NodeType,
				n.Floor,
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
						clonedDepts = append(clonedDepts, models.Department{
							NodeID:         mappedNodeID,
							Name:           d.Name,
							Floor:          d.Floor,
							OperatingHours: d.OperatingHours,
							Phone:          d.Phone,
							Keywords:       d.Keywords,
						})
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
	message := "ข้อมูลอาคารในฉบับร่างนี้ครบตรงกับ LIVE แล้ว"
	if syncedCount > 0 {
		message = fmt.Sprintf("ดึงตึกใหม่จาก LIVE เข้าสู่ฉบับร่างแล้ว %d อาคาร", syncedCount)
		RecordAuditLog(c, AuditEntry{
			ActionType:  "version_sync_buildings",
			ActionLabel: "ซิงค์ตึกใหม่จาก LIVE",
			EntityType:  "map_version",
			EntityID:    target.ID,
			BadgeText:   "VERSION",
			TargetTitle: target.Name,
			Summary:     fmt.Sprintf("ซิงค์อาคารใหม่จาก LIVE (#%d) เข้าสู่ฉบับร่าง #%d จำนวน %d อาคาร (%s)", liveVersionID, target.ID, syncedCount, strings.Join(syncedNames, ", ")),
			Before:      nil,
			After:       gin.H{"target_version_id": target.ID, "live_version_id": liveVersionID, "synced_count": syncedCount, "synced_names": syncedNames},
		})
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
				INSERT INTO map_nodes (version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
				VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
			`,
				draft.ID,
				created.Name,
				created.NameEn,
				true,
				created.IsActive,
				created.NodeType,
				created.Floor,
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
