package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"hospital-nav-backend/config"
	"hospital-nav-backend/keywords"
	"hospital-nav-backend/models"
)

// AuditEntry carries structured metadata for recording an admin action into audit_logs.
type AuditEntry struct {
	ActionType  string
	ActionLabel string
	EntityType  string
	EntityID    uint
	BadgeText   string
	TargetTitle string
	Summary     string
	Before      any
	After       any
}

func marshalAuditJSON(v any) models.JSONB {
	if v == nil {
		return models.JSONB("null")
	}
	raw, err := json.Marshal(v)
	if err != nil {
		return models.JSONB("null")
	}
	return models.JSONB(raw)
}

var bangkokLocation = time.FixedZone("Asia/Bangkok", 7*3600)

func parseBangkokDateRange(dateStr string) (time.Time, time.Time, bool) {
	parsed, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(dateStr), bangkokLocation)
	if err != nil {
		return time.Time{}, time.Time{}, false
	}
	return parsed, parsed.Add(24 * time.Hour), true
}

func resolveActorName(c *gin.Context) string {
	if c == nil {
		return "ระบบ"
	}
	for _, key := range []string{"username", "admin_username"} {
		if username, ok := c.Get(key); ok {
			if s, okStr := username.(string); okStr && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
	}
	return "Admin"
}

// ServiceStatusThaiLabel converts a service_status code into a Thai display label,
// preserving any custom status text verbatim.
func ServiceStatusThaiLabel(status string) string {
	s := strings.TrimSpace(status)
	switch s {
	case "", "open", "normal":
		return "เปิดบริการปกติ"
	case "open_24h", "24h":
		return "เปิด 24 ชั่วโมง"
	case "maintenance":
		return "ปิดปรับปรุง"
	default:
		return s
	}
}

// RecordAuditLog writes an audit entry asynchronously-safe (best effort; never fails the main request).
func RecordAuditLog(c *gin.Context, entry AuditEntry) {
	if config.DB == nil {
		return
	}
	row := models.AuditLog{
		ActionType:  strings.TrimSpace(entry.ActionType),
		ActionLabel: strings.TrimSpace(entry.ActionLabel),
		EntityType:  strings.TrimSpace(entry.EntityType),
		EntityID:    entry.EntityID,
		BadgeText:   strings.TrimSpace(entry.BadgeText),
		TargetTitle: strings.TrimSpace(entry.TargetTitle),
		Summary:     strings.TrimSpace(entry.Summary),
		ActorName:   resolveActorName(c),
		BeforeJSON:  marshalAuditJSON(entry.Before),
		AfterJSON:   marshalAuditJSON(entry.After),
	}
	if err := config.DB.Create(&row).Error; err != nil {
		log.Printf("Warning: failed to record audit log (%s): %v", entry.ActionType, err)
	}
}

func parseAuditPaginationParams(limitStr, offsetStr string) (limit int, offset int) {
	limit = 50
	if raw := strings.TrimSpace(limitStr); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			if parsed < 1 {
				limit = 1
			} else if parsed > 200 {
				limit = 200
			} else {
				limit = parsed
			}
		}
	}

	offset = 0
	if raw := strings.TrimSpace(offsetStr); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			offset = parsed
		}
	}
	return limit, offset
}

// GetAuditLogs returns admin change history with optional search (?q=), date (?date=YYYY-MM-DD),
// ?action_type=, and optional pagination (?limit=, ?offset=, or ?paginate=1).
// Legacy callers omitting pagination params still receive the bare JSON array for backward compatibility.
func GetAuditLogs(c *gin.Context) {
	q := strings.TrimSpace(c.Query("q"))
	dateStr := strings.TrimSpace(c.Query("date"))
	actionType := strings.TrimSpace(c.Query("action_type"))
	limitStr := strings.TrimSpace(c.Query("limit"))
	offsetStr := strings.TrimSpace(c.Query("offset"))
	usePagination := c.Query("paginate") == "1" || limitStr != "" || offsetStr != ""

	query := config.DB.Model(&models.AuditLog{})
	if q != "" {
		pattern := "%" + q + "%"
		query = query.Where(
			"target_title ILIKE ? OR summary ILIKE ? OR actor_name ILIKE ? OR action_label ILIKE ? OR badge_text ILIKE ?",
			pattern, pattern, pattern, pattern, pattern,
		)
	}
	if actionType != "" && actionType != "all" {
		query = query.Where("action_type = ?", actionType)
	}
	if dateStr != "" {
		if dayStart, dayEnd, ok := parseBangkokDateRange(dateStr); ok {
			query = query.Where("created_at >= ? AND created_at < ?", dayStart, dayEnd)
		}
	}

	if !usePagination {
		logs := make([]models.AuditLog, 0)
		if err := query.Order("created_at DESC, id DESC").Limit(200).Find(&logs).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงประวัติการแก้ไขได้"})
			return
		}
		c.JSON(http.StatusOK, logs)
		return
	}

	limit, offset := parseAuditPaginationParams(limitStr, offsetStr)

	var total int64
	if err := query.Count(&total).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถนับจำนวนประวัติการแก้ไขได้"})
		return
	}

	logs := make([]models.AuditLog, 0)
	if err := query.Order("created_at DESC, id DESC").Limit(limit).Offset(offset).Find(&logs).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงประวัติการแก้ไขได้"})
		return
	}

	hasMore := int64(offset+len(logs)) < total
	c.JSON(http.StatusOK, gin.H{
		"items":    logs,
		"total":    total,
		"limit":    limit,
		"offset":   offset,
		"has_more": hasMore,
	})
}

func isNullJSONB(b models.JSONB) bool {
	s := strings.TrimSpace(string(b))
	return s == "" || s == "null" || s == "{}"
}

type rollbackClientError struct {
	status  int
	message string
}

func (e rollbackClientError) Error() string {
	return e.message
}

func newRollbackErr(status int, message string) error {
	return rollbackClientError{status: status, message: message}
}

func parseEdgeSplitRollbackPayload(beforeJSON, afterJSON models.JSONB) (models.MapEdge, splitEdgeResponse, []uint, error) {
	if isNullJSONB(beforeJSON) || isNullJSONB(afterJSON) {
		return models.MapEdge{}, splitEdgeResponse{}, nil, newRollbackErr(http.StatusBadRequest, "ข้อมูลการแบ่งเส้นทางไม่ครบถ้วน ไม่สามารถย้อนกลับได้")
	}
	var before models.MapEdge
	if err := json.Unmarshal(beforeJSON, &before); err != nil {
		return models.MapEdge{}, splitEdgeResponse{}, nil, newRollbackErr(http.StatusBadRequest, "ข้อมูลเส้นทางเดิมก่อนแบ่งไม่ถูกต้อง")
	}
	var after splitEdgeResponse
	if err := json.Unmarshal(afterJSON, &after); err != nil {
		return models.MapEdge{}, splitEdgeResponse{}, nil, newRollbackErr(http.StatusBadRequest, "ข้อมูลผลลัพธ์การแบ่งเส้นทางไม่ถูกต้อง")
	}
	if before.ID == 0 || before.FromNode == 0 || before.ToNode == 0 || after.Node.ID == 0 {
		return models.MapEdge{}, splitEdgeResponse{}, nil, newRollbackErr(http.StatusBadRequest, "ข้อมูลรหัสจุดหรือเส้นทางของการแบ่งไม่ครบถ้วน")
	}
	childEdgeIDs := make([]uint, 0, len(after.Edges))
	seen := make(map[uint]bool, len(after.Edges))
	for _, e := range after.Edges {
		if e.ID > 0 && !seen[e.ID] {
			seen[e.ID] = true
			childEdgeIDs = append(childEdgeIDs, e.ID)
		}
	}
	if len(childEdgeIDs) == 0 {
		return models.MapEdge{}, splitEdgeResponse{}, nil, newRollbackErr(http.StatusBadRequest, "ไม่พบรหัสเส้นทางย่อยที่เกิดจากการแบ่ง")
	}
	return before, after, childEdgeIDs, nil
}

// RollbackAuditLog restores the entity state stored in before_json (or reverses create/delete)
// and records a new rollback entry in audit_logs.
func RollbackAuditLog(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสประวัติการแก้ไขไม่ถูกต้อง"})
		return
	}

	var logRow models.AuditLog
	var deletedNodeForPostCleanup *models.MapNode
	var restoredLiveVersionID uint

	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&logRow, id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return newRollbackErr(http.StatusNotFound, "ไม่พบรายการประวัติที่ต้องการย้อนกลับ")
			}
			return err
		}
		if logRow.IsRolledBack {
			return newRollbackErr(http.StatusConflict, "รายการนี้ถูกย้อนกลับค่าเดิมไปแล้ว")
		}
		if logRow.ActionType == "rollback" {
			return newRollbackErr(http.StatusBadRequest, "ไม่สามารถย้อนกลับซ้ำบนรายการย้อนกลับได้")
		}

		isCreate := strings.HasSuffix(logRow.ActionType, "_create")
		isDelete := strings.HasSuffix(logRow.ActionType, "_delete")

		switch logRow.EntityType {
		case "node":
			if isCreate {
				var existingNode models.MapNode
				if err := tx.First(&existingNode, logRow.EntityID).Error; err == nil {
					nodeCopy := existingNode
					deletedNodeForPostCleanup = &nodeCopy
				}
				if err := cleanupNodeReferencesTx(tx, logRow.EntityID); err != nil {
					return err
				}
				if err := tx.Delete(&models.MapNode{}, logRow.EntityID).Error; err != nil {
					return err
				}
			} else {
				if isNullJSONB(logRow.BeforeJSON) {
					return newRollbackErr(http.StatusBadRequest, "ไม่มีข้อมูลก่อนแก้ไขสำหรับย้อนกลับ")
				}
				var before models.MapNode
				if err := json.Unmarshal(logRow.BeforeJSON, &before); err != nil {
					return newRollbackErr(http.StatusBadRequest, "ข้อมูลก่อนแก้ไขไม่ถูกต้อง")
				}
				beforeImgJSON := string(before.ImageURLs)
				if strings.TrimSpace(beforeImgJSON) == "" || strings.TrimSpace(beforeImgJSON) == "null" {
					beforeImgJSON = "[]"
				}
				if isDelete {
					if err := tx.Exec(`
						INSERT INTO map_nodes (id, version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
						VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
						ON CONFLICT (id) DO UPDATE SET
							version_id = EXCLUDED.version_id,
							name = EXCLUDED.name,
							name_en = EXCLUDED.name_en,
							is_building = EXCLUDED.is_building,
							is_active = EXCLUDED.is_active,
							node_type = EXCLUDED.node_type,
							floor = EXCLUDED.floor,
							building_node_id = EXCLUDED.building_node_id,
							badge_label = EXCLUDED.badge_label,
							floor_range = EXCLUDED.floor_range,
							service_status = EXCLUDED.service_status,
							status_color = EXCLUDED.status_color,
							category_id = EXCLUDED.category_id,
							keywords = EXCLUDED.keywords,
							indoor_guide = EXCLUDED.indoor_guide,
							image_url = EXCLUDED.image_url,
							image_urls = EXCLUDED.image_urls,
							lat = EXCLUDED.lat,
							lng = EXCLUDED.lng,
							geom = EXCLUDED.geom
					`,
						before.ID, before.VersionID, before.Name, before.NameEn, before.IsBuilding, before.IsActive,
						before.NodeType, before.Floor, before.BuildingNodeID,
						before.BadgeLabel, before.FloorRange, before.ServiceStatus, before.StatusColor, before.CategoryID,
						before.Keywords, before.IndoorGuide, before.ImageURL, beforeImgJSON, before.Lat, before.Lng, before.Lng, before.Lat,
					).Error; err != nil {
						return err
					}
					if err := resyncSerialSequenceTx(tx, "map_nodes"); err != nil {
						return err
					}
				} else {
					res := tx.Exec(`
						UPDATE map_nodes
						SET name = ?,
						    name_en = ?,
						    is_building = ?,
						    is_active = ?,
						    node_type = ?,
						    floor = ?,
						    building_node_id = ?,
						    badge_label = ?,
						    floor_range = ?,
						    service_status = ?,
						    status_color = ?,
						    category_id = ?,
						    keywords = ?,
						    indoor_guide = ?,
						    image_url = ?,
						    image_urls = ?::jsonb,
						    lat = ?,
						    lng = ?,
						    geom = ST_SetSRID(ST_MakePoint(?, ?), 4326)
						WHERE id = ?
					`,
						before.Name, before.NameEn, before.IsBuilding, before.IsActive, before.NodeType, before.Floor, before.BuildingNodeID,
						before.BadgeLabel, before.FloorRange, before.ServiceStatus, before.StatusColor, before.CategoryID,
						before.Keywords, before.IndoorGuide, before.ImageURL, beforeImgJSON, before.Lat, before.Lng, before.Lng, before.Lat,
						logRow.EntityID,
					)
					if res.Error != nil {
						return res.Error
					}
					if res.RowsAffected == 0 {
						return newRollbackErr(http.StatusNotFound, "ไม่พบอาคาร/จุดพิกัดเดิมในฐานข้อมูลแล้ว")
					}
					if before.IsBuilding {
						if err := tx.Model(&models.MapNode{}).
							Where("version_id = ? AND is_building = ? AND node_type = ? AND building_node_id = ?", before.VersionID, false, "building_entrance", logRow.EntityID).
							Update("is_active", before.IsActive).Error; err != nil {
							return err
						}
					}
				}

				// Keep connected edges' geometry and distance in sync
				if err := tx.Exec(`
					UPDATE map_edges AS e
					SET distance_m = ST_Distance(a.geom::geography, b.geom::geography),
					    geom = ST_MakeLine(a.geom, b.geom)
					FROM map_nodes AS a, map_nodes AS b
					WHERE e.from_node = a.id
					  AND e.to_node = b.id
					  AND (e.from_node = ? OR e.to_node = ?)
				`, logRow.EntityID, logRow.EntityID).Error; err != nil {
					return err
				}
			}

		case "edge":
			if logRow.ActionType == "edge_split" {
				before, after, childEdgeIDs, parseErr := parseEdgeSplitRollbackPayload(logRow.BeforeJSON, logRow.AfterJSON)
				if parseErr != nil {
					return parseErr
				}
				// Guard: refuse rollback if extra edges were attached to the split waypoint node later.
				var extraEdgeCount int64
				if err := tx.Model(&models.MapEdge{}).
					Where("(from_node = ? OR to_node = ?) AND id NOT IN ?", after.Node.ID, after.Node.ID, childEdgeIDs).
					Count(&extraEdgeCount).Error; err != nil {
					return err
				}
				if extraEdgeCount > 0 {
					return newRollbackErr(http.StatusConflict, "ไม่สามารถย้อนกลับการแบ่งเส้นทางได้ เนื่องจากมีเส้นทางอื่นเชื่อมเพิ่มที่จุดนี้แล้ว")
				}
				if err := tx.Where("id IN ?", childEdgeIDs).Delete(&models.MapEdge{}).Error; err != nil {
					return err
				}
				if err := tx.Delete(&models.MapNode{}, after.Node.ID).Error; err != nil {
					return err
				}
				res := tx.Exec(`
					INSERT INTO map_edges (
						id, version_id, from_node, to_node, distance_m, instruction,
						is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason, geom
					)
					SELECT
						?, a.version_id, a.id, b.id,
						ST_Distance(a.geom::geography, b.geom::geography),
						?, ?, ?, ?, ?, ?,
						ST_MakeLine(a.geom, b.geom)
					FROM map_nodes AS a, map_nodes AS b
					WHERE a.id = ? AND b.id = ?
					ON CONFLICT (id) DO NOTHING
				`,
					before.ID,
					before.Instruction, before.IsWheelchairFriendly, before.IsActive,
					before.IsCovered, before.IsIndoorPassthrough, before.ClosureReason,
					before.FromNode, before.ToNode,
				)
				if res.Error != nil {
					return res.Error
				}
				if res.RowsAffected == 0 {
					return newRollbackErr(http.StatusConflict, "ไม่สามารถคืนค่าเส้นทางเดิมได้เนื่องจากจุดต้นทาง/ปลายทางถูกลบหรือมีเส้นทางเดิมอยู่แล้ว")
				}
				if err := resyncSerialSequenceTx(tx, "map_edges"); err != nil {
					return err
				}
			} else if isCreate {
				if err := tx.Delete(&models.MapEdge{}, logRow.EntityID).Error; err != nil {
					return err
				}
			} else {
				if isNullJSONB(logRow.BeforeJSON) {
					return newRollbackErr(http.StatusBadRequest, "ไม่มีข้อมูลเส้นทางก่อนแก้ไขสำหรับย้อนกลับ")
				}
				var before models.MapEdge
				if err := json.Unmarshal(logRow.BeforeJSON, &before); err != nil {
					return newRollbackErr(http.StatusBadRequest, "ข้อมูลเส้นทางก่อนแก้ไขไม่ถูกต้อง")
				}
				if isDelete {
					res := tx.Exec(`
						INSERT INTO map_edges (
							id, version_id, from_node, to_node, distance_m, instruction,
							is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason, geom
						)
						SELECT
							?, a.version_id, a.id, b.id,
							ST_Distance(a.geom::geography, b.geom::geography),
							?, ?, ?, ?, ?, ?,
							ST_MakeLine(a.geom, b.geom)
						FROM map_nodes AS a, map_nodes AS b
						WHERE a.id = ? AND b.id = ?
						ON CONFLICT (id) DO NOTHING
					`,
						before.ID,
						before.Instruction, before.IsWheelchairFriendly, before.IsActive,
						before.IsCovered, before.IsIndoorPassthrough, before.ClosureReason,
						before.FromNode, before.ToNode,
					)
					if res.Error != nil {
						return res.Error
					}
					if res.RowsAffected == 0 {
						return newRollbackErr(http.StatusConflict, "ไม่สามารถคืนค่าเส้นทางได้เนื่องจากจุดต้นทางหรือปลายทางถูกลบไปแล้ว")
					}
					if err := resyncSerialSequenceTx(tx, "map_edges"); err != nil {
						return err
					}
				} else {
					res := tx.Exec(`
						UPDATE map_edges
						SET instruction = ?,
						    is_wheelchair_friendly = ?,
						    is_active = ?,
						    is_covered = ?,
						    is_indoor_passthrough = ?,
						    closure_reason = ?
						WHERE id = ?
					`,
						before.Instruction, before.IsWheelchairFriendly, before.IsActive,
						before.IsCovered, before.IsIndoorPassthrough, before.ClosureReason,
						logRow.EntityID,
					)
					if res.Error != nil {
						return res.Error
					}
					if res.RowsAffected == 0 {
						return newRollbackErr(http.StatusNotFound, "ไม่พบเส้นทางเดิมในฐานข้อมูลแล้ว")
					}
				}
			}

		case "department":
			if isCreate {
				if err := tx.Delete(&models.Department{}, logRow.EntityID).Error; err != nil {
					return err
				}
				if !isNullJSONB(logRow.AfterJSON) {
					var after models.Department
					if err := json.Unmarshal(logRow.AfterJSON, &after); err == nil && after.NodeID > 0 {
						_ = keywords.SyncBuildingKeywords(tx, after.NodeID)
					}
				}
			} else {
				if isNullJSONB(logRow.BeforeJSON) {
					return newRollbackErr(http.StatusBadRequest, "ไม่มีข้อมูลแผนกก่อนแก้ไขสำหรับย้อนกลับ")
				}
				var before models.Department
				if err := json.Unmarshal(logRow.BeforeJSON, &before); err != nil {
					return newRollbackErr(http.StatusBadRequest, "ข้อมูลแผนกก่อนแก้ไขไม่ถูกต้อง")
				}
				before.Keywords = keywords.GenerateDepartmentKeywords(before)
				if isDelete {
					if err := tx.Create(&before).Error; err != nil {
						return err
					}
					if err := resyncSerialSequenceTx(tx, "departments"); err != nil {
						return err
					}
					_ = keywords.SyncBuildingKeywords(tx, before.NodeID)
				} else {
					var current models.Department
					_ = tx.First(&current, logRow.EntityID).Error
					res := tx.Model(&models.Department{}).Where("id = ?", logRow.EntityID).Updates(map[string]any{
						"node_id":         before.NodeID,
						"category_id":     before.CategoryID,
						"name":            before.Name,
						"floor":           before.Floor,
						"operating_hours": before.OperatingHours,
						"phone":           before.Phone,
						"keywords":        before.Keywords,
					})
					if res.Error != nil {
						return res.Error
					}
					if res.RowsAffected == 0 {
						return newRollbackErr(http.StatusNotFound, "ไม่พบแผนกเดิมในฐานข้อมูลแล้ว")
					}
					_ = keywords.SyncBuildingKeywords(tx, before.NodeID)
					if current.NodeID > 0 && current.NodeID != before.NodeID {
						_ = keywords.SyncBuildingKeywords(tx, current.NodeID)
					}
				}
			}

		case "category":
			if isCreate {
				var affectedBuildingIDs []uint
				if err := tx.Model(&models.MapNode{}).
					Where("category_id = ? AND is_building = ?", logRow.EntityID, true).
					Pluck("id", &affectedBuildingIDs).Error; err != nil {
					return err
				}
				if err := tx.Model(&models.MapNode{}).Where("category_id = ?", logRow.EntityID).Update("category_id", nil).Error; err != nil {
					return err
				}
				if err := tx.Model(&models.Department{}).Where("category_id = ?", logRow.EntityID).Update("category_id", nil).Error; err != nil {
					return err
				}
				if err := tx.Delete(&models.Category{}, logRow.EntityID).Error; err != nil {
					return err
				}
				for _, bID := range affectedBuildingIDs {
					_ = keywords.SyncBuildingKeywords(tx, bID)
				}
			} else {
				if isNullJSONB(logRow.BeforeJSON) {
					return newRollbackErr(http.StatusBadRequest, "ไม่มีข้อมูลหมวดหมู่ก่อนแก้ไขสำหรับย้อนกลับ")
				}
				var before models.Category
				if err := json.Unmarshal(logRow.BeforeJSON, &before); err != nil {
					return newRollbackErr(http.StatusBadRequest, "ข้อมูลหมวดหมู่ก่อนแก้ไขไม่ถูกต้อง")
				}
				if isDelete {
					if err := tx.Create(&before).Error; err != nil {
						return err
					}
					if err := resyncSerialSequenceTx(tx, "categories"); err != nil {
						return err
					}
				} else {
					res := tx.Model(&models.Category{}).Where("id = ?", logRow.EntityID).Updates(map[string]any{
						"name":           before.Name,
						"slug":           before.Slug,
						"color_hex":      before.ColorHex,
						"badge_bg":       before.BadgeBg,
						"sort_order":     before.SortOrder,
						"show_in_legend": before.ShowInLegend,
					})
					if res.Error != nil {
						return res.Error
					}
					if res.RowsAffected == 0 {
						return newRollbackErr(http.StatusNotFound, "ไม่พบหมวดหมู่เดิมในฐานข้อมูลแล้ว")
					}
				}
			}

		case "map_legend":
			if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", mapLegendAdvisoryLockKey).Error; err != nil {
				return err
			}
			if isNullJSONB(logRow.BeforeJSON) {
				return newRollbackErr(http.StatusBadRequest, "ไม่มีข้อมูลคำอธิบายสีแผนที่ก่อนแก้ไขสำหรับย้อนกลับ")
			}
			var beforeItems []models.MapLegendItem
			if err := json.Unmarshal(logRow.BeforeJSON, &beforeItems); err != nil {
				return newRollbackErr(http.StatusBadRequest, "ข้อมูลคำอธิบายสีแผนที่ก่อนแก้ไขไม่ถูกต้อง")
			}
			if err := tx.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&models.MapLegendItem{}).Error; err != nil {
				return err
			}
			for i := range beforeItems {
				beforeItems[i].ID = 0
				beforeItems[i].SortOrder = i + 1
			}
			if len(beforeItems) > 0 {
				if err := tx.Create(&beforeItems).Error; err != nil {
					return err
				}
			}

		case "map_version":
			if logRow.ActionType != "version_publish" {
				return newRollbackErr(http.StatusBadRequest, "รายการเวอร์ชันแผนที่ประเภทนี้ไม่รองรับการย้อนกลับอัตโนมัติ")
			}
			if isNullJSONB(logRow.BeforeJSON) {
				return newRollbackErr(http.StatusBadRequest, "ไม่มีข้อมูลเวอร์ชัน LIVE ก่อนหน้าสำหรับย้อนกลับ")
			}
			var beforeMeta struct {
				PreviousLiveVersionID uint `json:"previous_live_version_id"`
			}
			if err := json.Unmarshal(logRow.BeforeJSON, &beforeMeta); err != nil || beforeMeta.PreviousLiveVersionID == 0 {
				return newRollbackErr(http.StatusBadRequest, "ข้อมูลเวอร์ชัน LIVE ก่อนหน้าไม่ถูกต้องหรือไม่ครบถ้วน")
			}
			allVersions, lockErr := lockAllMapVersionsTx(tx)
			if lockErr != nil {
				return lockErr
			}
			var prevVer models.MapVersion
			foundPrev := false
			var currentLiveID uint
			for _, v := range allVersions {
				if v.IsLive && currentLiveID == 0 {
					currentLiveID = v.ID
				}
				if v.ID == beforeMeta.PreviousLiveVersionID {
					prevVer = v
					foundPrev = true
				}
			}
			if !foundPrev {
				return newRollbackErr(http.StatusNotFound, "ไม่พบเวอร์ชัน LIVE เดิมในระบบแล้ว (อาจถูกลบไปแล้ว)")
			}
			if err := tx.Model(&models.MapVersion{}).Where("is_live = ?", true).Update("is_live", false).Error; err != nil {
				return err
			}
			if err := tx.Model(&models.MapVersion{}).Where("id = ?", prevVer.ID).Updates(map[string]any{
				"is_live":    true,
				"updated_at": time.Now(),
			}).Error; err != nil {
				return err
			}
			if currentLiveID > 0 && currentLiveID != prevVer.ID {
				if err := remapCrossVersionReferencesTx(tx, currentLiveID, prevVer.ID, nil, nil); err != nil {
					return err
				}
			}
			restoredLiveVersionID = prevVer.ID

		default:
			return newRollbackErr(http.StatusBadRequest, "ประเภทข้อมูลนี้ยังไม่รองรับการย้อนกลับอัตโนมัติ")
		}

		// Mark original log as rolled back
		if err := tx.Model(&models.AuditLog{}).Where("id = ?", logRow.ID).Update("is_rolled_back", true).Error; err != nil {
			return err
		}

		// Record the rollback event itself
		rbEntry := models.AuditLog{
			ActionType:  "rollback",
			ActionLabel: "ย้อนกลับค่าเดิม",
			EntityType:  logRow.EntityType,
			EntityID:    logRow.EntityID,
			BadgeText:   logRow.BadgeText,
			TargetTitle: logRow.TargetTitle,
			Summary:     fmt.Sprintf("ย้อนกลับรายการ \"%s\" (#%d)", logRow.ActionLabel, logRow.ID),
			ActorName:   resolveActorName(c),
			BeforeJSON:  logRow.AfterJSON,
			AfterJSON:   logRow.BeforeJSON,
		}
		if err := tx.Create(&rbEntry).Error; err != nil {
			return err
		}

		return nil
	})

	if txErr != nil {
		var clientErr rollbackClientError
		if errors.As(txErr, &clientErr) {
			c.JSON(clientErr.status, gin.H{"error": clientErr.message})
			return
		}
		log.Printf("[Audit] Failed to rollback audit_log #%d: %v", id, txErr)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถย้อนกลับค่าเดิมได้ กรุณาลองใหม่อีกครั้ง"})
		return
	}

	if logRow.EntityType == "node" || logRow.EntityType == "edge" || logRow.EntityType == "map_version" {
		InvalidateAllRouteGraphCache()
	}

	if deletedNodeForPostCleanup != nil {
		cleanupNodePostDelete(*deletedNodeForPostCleanup)
	}
	if restoredLiveVersionID > 0 {
		syncLiveMap3DLegacyFile(restoredLiveVersionID)
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "ย้อนกลับค่าเดิมเรียบร้อยแล้ว",
		"id":      logRow.ID,
	})
}
