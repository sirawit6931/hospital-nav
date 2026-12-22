package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/keywords"
	"hospital-nav-backend/models"
)

type nodeRequest struct {
	Name           string    `json:"name"`
	NameEn         *string   `json:"name_en"`
	IsBuilding     bool      `json:"is_building"`
	IsActive       *bool     `json:"is_active"`
	NodeType       string    `json:"node_type"`
	Floor          string    `json:"floor"`
	BuildingNodeID uint      `json:"building_node_id"`
	BadgeLabel     *string   `json:"badge_label"`
	FloorRange     *string   `json:"floor_range"`
	ServiceStatus  *string   `json:"service_status"`
	StatusColor    *string   `json:"status_color"`
	CategoryID     *uint     `json:"category_id"`
	ClearCategory  bool      `json:"clear_category"`
	Keywords       string    `json:"keywords"`
	IndoorGuide    string    `json:"indoor_guide"`
	ImageURL       string    `json:"image_url"`
	ImageURLs      *[]string `json:"image_urls"`
	Lat            *float64  `json:"lat" binding:"required"`
	Lng            *float64  `json:"lng" binding:"required"`
}

func normalizeNodeType(raw string, isBuilding bool) (string, error) {
	if isBuilding {
		return "building", nil
	}
	nodeType := strings.TrimSpace(raw)
	if nodeType == "" {
		return "junction", nil
	}
	switch nodeType {
	case "building", "junction", "building_entrance", "indoor_walkway", "elevator", "stairs":
		return nodeType, nil
	default:
		return "", fmt.Errorf("ประเภทจุดนำทางไม่ถูกต้อง")
	}
}

func validateBuildingNodeID(db *gorm.DB, versionID, buildingNodeID, nodeID uint) (bool, error) {
	if buildingNodeID == 0 {
		return true, nil
	}
	if buildingNodeID == nodeID {
		return false, nil
	}
	var count int64
	if err := db.Model(&models.MapNode{}).
		Where("id = ? AND version_id = ? AND is_building = ?", buildingNodeID, versionID, true).
		Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

func sanitizeImageURLs(urls []string, coverURL string) ([]string, string) {
	seen := make(map[string]struct{}, len(urls)+1)
	clean := make([]string, 0, len(urls)+1)
	cover := strings.TrimSpace(coverURL)

	for _, u := range urls {
		trimmed := strings.TrimSpace(u)
		if trimmed == "" {
			continue
		}
		if _, dup := seen[trimmed]; dup {
			continue
		}
		seen[trimmed] = struct{}{}
		clean = append(clean, trimmed)
	}

	if cover != "" {
		if _, exists := seen[cover]; !exists {
			clean = append([]string{cover}, clean...)
		}
	} else if len(clean) > 0 {
		cover = clean[0]
	}
	return clean, cover
}

func parseNodeImageURLs(raw models.JSONB) []string {
	if len(raw) == 0 {
		return nil
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil
	}
	return list
}

func encodeImageURLsJSON(urls []string) string {
	if len(urls) == 0 {
		return "[]"
	}
	b, err := json.Marshal(urls)
	if err != nil {
		return "[]"
	}
	return string(b)
}

func normalizeServiceStatus(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "open"
	}
	switch trimmed {
	case "open", "normal", "เปิดบริการปกติ":
		return "open"
	case "open_24h", "24h", "เปิด 24 ชั่วโมง":
		return "open_24h"
	case "maintenance", "ปิดปรับปรุง":
		return "maintenance"
	default:
		runes := []rune(trimmed)
		if len(runes) > 120 {
			return string(runes[:120])
		}
		return trimmed
	}
}

var statusColorHexRegex = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func normalizeStatusColor(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if !statusColorHexRegex.MatchString(trimmed) {
		return "", fmt.Errorf("รูปแบบรหัสสีสถานะไม่ถูกต้อง (ต้องเป็น #RRGGBB)")
	}
	return strings.ToLower(trimmed), nil
}

func validateCoordinates(lat, lng float64) bool {
	return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

// SearchBuildings returns public building nodes (is_building = true) with attached departments,
// scoped to the active Live map version (or ?preview_version_id=ID for admin preview).
func SearchBuildings(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "preview_version_id", "version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	q := strings.TrimSpace(c.Query("q"))

	query := config.DB.Model(&models.MapNode{}).
		Preload("Departments", func(db *gorm.DB) *gorm.DB {
			return db.Order("floor ASC, name ASC, id ASC")
		}).
		Where("version_id = ? AND is_building = ?", versionID, true)
	if q != "" {
		pattern := "%" + q + "%"
		query = query.Where(
			`name ILIKE ? OR COALESCE(name_en, '') ILIKE ? OR COALESCE(keywords, '') ILIKE ? OR COALESCE(indoor_guide, '') ILIKE ?
			 OR COALESCE(badge_label, '') ILIKE ?
			 OR EXISTS (
				SELECT 1 FROM departments d
				WHERE d.node_id = map_nodes.id
				  AND (d.name ILIKE ? OR COALESCE(d.keywords, '') ILIKE ? OR COALESCE(d.floor, '') ILIKE ?)
			 )`,
			pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern,
		)
	}

	buildings := make([]models.MapNode, 0)
	if err := query.Order("name ASC, id ASC").Find(&buildings).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to fetch buildings",
		})
		return
	}

	c.JSON(http.StatusOK, buildings)
}

// GetPublicNodeByID returns any map node (building or walkway junction) by ID,
// scoped to the active Live map version (or ?preview_version_id=ID for authenticated admins),
// used for QR Code start_node deep-linking and service-point navigation.
func GetPublicNodeByID(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "preview_version_id", "version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid node ID"})
		return
	}

	var node models.MapNode
	err = config.DB.Preload("Departments", func(db *gorm.DB) *gorm.DB {
		return db.Order("floor ASC, name ASC, id ASC")
	}).Where("id = ? AND version_id = ?", uint(id), versionID).First(&node).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		if resolvedID, ok := ResolveNodeAliasForLiveVersion(config.DB, uint(id), versionID); ok {
			err = config.DB.Preload("Departments", func(db *gorm.DB) *gorm.DB {
				return db.Order("floor ASC, name ASC, id ASC")
			}).Where("id = ? AND version_id = ?", resolvedID, versionID).First(&node).Error
		}
	}
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบจุดพิกัดที่ระบุในระบบ"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch node"})
		return
	}

	c.JSON(http.StatusOK, node)
}

// GetAllNodes returns map nodes (both buildings and road intersections) for admin management,
// scoped to ?version_id=... (defaults to the current Live version).
func GetAllNodes(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	nodes := make([]models.MapNode, 0)
	if err := config.DB.Where("version_id = ?", versionID).Order("id ASC").Find(&nodes).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to fetch map nodes",
		})
		return
	}

	c.JSON(http.StatusOK, nodes)
}

// CreateNode creates a new map node in the specified ?version_id=... (or Live version)
// and automatically computes PostGIS geom using ST_MakePoint(lng, lat).
func CreateNode(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var req nodeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid node payload (lat and lng are required)",
		})
		return
	}

	if !validateCoordinates(*req.Lat, *req.Lng) {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Coordinates out of range: lat must be [-90, 90] and lng must be [-180, 180]",
		})
		return
	}
	nodeType, err := normalizeNodeType(req.NodeType, req.IsBuilding)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	// Allow creating buildings directly from Admin Directory even on LIVE version;
	// keep walkway/routing graph nodes protected by Draft mode.
	if !req.IsBuilding && nodeType != "building" {
		if rejectIfVersionLive(c, versionID) {
			return
		}
	}
	validBuilding, err := validateBuildingNodeID(config.DB, versionID, req.BuildingNodeID, 0)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to validate building association"})
		return
	}
	if !validBuilding {
		c.JSON(http.StatusBadRequest, gin.H{"error": "อาคารที่เลือกไม่ถูกต้องสำหรับจุดนี้"})
		return
	}

	nameEn := ""
	if req.NameEn != nil {
		nameEn = strings.TrimSpace(*req.NameEn)
	}
	badgeLabel := ""
	if req.BadgeLabel != nil {
		badgeLabel = strings.TrimSpace(*req.BadgeLabel)
	}
	floorRange := ""
	if req.FloorRange != nil {
		floorRange = strings.TrimSpace(*req.FloorRange)
	}
	serviceStatus := "open"
	if req.ServiceStatus != nil {
		serviceStatus = normalizeServiceStatus(*req.ServiceStatus)
	}
	statusColor := ""
	if req.StatusColor != nil {
		normalizedColor, colorErr := normalizeStatusColor(*req.StatusColor)
		if colorErr != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": colorErr.Error()})
			return
		}
		statusColor = normalizedColor
	}
	var categoryID *uint
	if req.CategoryID != nil && *req.CategoryID > 0 {
		v := *req.CategoryID
		categoryID = &v
	}

	var reqImageList []string
	if req.ImageURLs != nil {
		reqImageList = *req.ImageURLs
	}
	cleanImages, coverImage := sanitizeImageURLs(reqImageList, req.ImageURL)
	imagesJSON := encodeImageURLsJSON(cleanImages)

	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}

	var created models.MapNode
	err = config.DB.Raw(`
		INSERT INTO map_nodes (version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
		VALUES (?, ?, ?, ?, ?, ?, ?, NULLIF(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
		RETURNING id, version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, created_at
	`,
		versionID,
		strings.TrimSpace(req.Name),
		nameEn,
		req.IsBuilding,
		isActive,
		nodeType,
		strings.TrimSpace(req.Floor),
		req.BuildingNodeID,
		badgeLabel,
		floorRange,
		serviceStatus,
		statusColor,
		categoryID,
		"",
		strings.TrimSpace(req.IndoorGuide),
		coverImage,
		imagesJSON,
		*req.Lat,
		*req.Lng,
		*req.Lng, // PostGIS ST_MakePoint takes (longitude, latitude)
		*req.Lat,
	).Scan(&created).Error
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to create map node",
		})
		return
	}

	if autoKw, syncErr := keywords.SyncNodeKeywords(config.DB, created.ID); syncErr == nil {
		created.Keywords = autoKw
	}

	// When a new building is created in the LIVE version (e.g. from /admin directory),
	// immediately mirror it into existing DRAFT versions that don't yet have it.
	mirroredToDrafts := false
	if created.IsBuilding {
		if isLive, liveErr := isMapVersionLive(versionID); liveErr == nil && isLive {
			if mirrorErr := syncNewLiveBuildingToDrafts(config.DB, created); mirrorErr != nil {
				// Non-fatal: admin can still trigger manual sync in /admin/map
				fmt.Printf("[Nodes] Warning: failed to mirror new LIVE building #%d to drafts: %v\n", created.ID, mirrorErr)
			} else {
				mirroredToDrafts = true
			}
		}
	}
	if mirroredToDrafts {
		InvalidateAllRouteGraphCache()
	} else {
		InvalidateRouteGraphCache(created.VersionID)
	}

	actionLabel := "อัปเดตแผนที่ 3D"
	badge := "MAP 3D"
	title := created.Name
	if created.IsBuilding {
		actionLabel = "เพิ่มตึกใหม่"
		if created.BadgeLabel != "" {
			badge = created.BadgeLabel
		} else {
			badge = "อาคาร"
		}
	}
	if title == "" {
		title = fmt.Sprintf("จุดพิกัด #%d", created.ID)
	}
	if shouldAuditVersion(created.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "node_create",
			ActionLabel: actionLabel,
			EntityType:  "node",
			EntityID:    created.ID,
			BadgeText:   badge,
			TargetTitle: title,
			Summary:     fmt.Sprintf("เพิ่ม%s \"%s\" ลงในระบบ", map[bool]string{true: "อาคาร", false: "จุดเชื่อมต่อแผนที่"}[created.IsBuilding], title),
			Before:      nil,
			After:       created,
		})
	}

	c.JSON(http.StatusCreated, created)
}

// UpdateNode updates an existing map node, recalculates its PostGIS geom, and refreshes connected edges.
func UpdateNode(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid node ID",
		})
		return
	}

	var req nodeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid node payload (lat and lng are required)",
		})
		return
	}

	if !validateCoordinates(*req.Lat, *req.Lng) {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Coordinates out of range: lat must be [-90, 90] and lng must be [-180, 180]",
		})
		return
	}

	var before models.MapNode
	if err := config.DB.First(&before, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, gin.H{"error": "Node not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch existing node"})
		return
	}
	nodeType, err := normalizeNodeType(req.NodeType, req.IsBuilding)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	// Allow updating building directory info & photos directly on LIVE version when coordinates are unchanged;
	// keep map-geometry edits (moving pins or editing walkway nodes) protected by Draft mode.
	isGeometryMove := math.Abs(*req.Lat-before.Lat) > 1e-7 || math.Abs(*req.Lng-before.Lng) > 1e-7
	isBuildingRecord := before.IsBuilding && nodeType == "building"
	if !isBuildingRecord || isGeometryMove {
		if rejectIfVersionLive(c, before.VersionID) {
			return
		}
	}
	validBuilding, err := validateBuildingNodeID(config.DB, before.VersionID, req.BuildingNodeID, uint(id))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to validate building association"})
		return
	}
	if !validBuilding {
		c.JSON(http.StatusBadRequest, gin.H{"error": "อาคารที่เลือกไม่ถูกต้องสำหรับจุดนี้"})
		return
	}

	nextNameEn := before.NameEn
	if req.NameEn != nil {
		nextNameEn = strings.TrimSpace(*req.NameEn)
	}
	nextBadge := before.BadgeLabel
	if req.BadgeLabel != nil {
		nextBadge = strings.TrimSpace(*req.BadgeLabel)
	}
	nextFloors := before.FloorRange
	if req.FloorRange != nil {
		nextFloors = strings.TrimSpace(*req.FloorRange)
	}
	nextStatus := before.ServiceStatus
	if req.ServiceStatus != nil {
		nextStatus = normalizeServiceStatus(*req.ServiceStatus)
	}
	nextStatusColor := before.StatusColor
	if req.StatusColor != nil {
		normalizedColor, colorErr := normalizeStatusColor(*req.StatusColor)
		if colorErr != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": colorErr.Error()})
			return
		}
		nextStatusColor = normalizedColor
	}
	nextCategoryID := before.CategoryID
	if req.ClearCategory {
		nextCategoryID = nil
	} else if req.CategoryID != nil {
		if *req.CategoryID == 0 {
			nextCategoryID = nil
		} else {
			v := *req.CategoryID
			nextCategoryID = &v
		}
	}

	var nextImages []string
	var nextCover string
	if req.ImageURLs != nil {
		nextImages, nextCover = sanitizeImageURLs(*req.ImageURLs, req.ImageURL)
	} else {
		existingImages := parseNodeImageURLs(before.ImageURLs)
		trimmedCover := strings.TrimSpace(req.ImageURL)
		if trimmedCover != "" {
			nextImages, nextCover = sanitizeImageURLs(existingImages, trimmedCover)
		} else if before.ImageURL != "" && trimmedCover == "" {
			// Caller explicitly cleared single image_url without passing image_urls
			filtered := make([]string, 0, len(existingImages))
			for _, u := range existingImages {
				if u != before.ImageURL {
					filtered = append(filtered, u)
				}
			}
			nextImages, nextCover = sanitizeImageURLs(filtered, "")
		} else {
			nextImages, nextCover = sanitizeImageURLs(existingImages, before.ImageURL)
		}
	}
	nextImagesJSON := encodeImageURLsJSON(nextImages)

	nextIsActive := before.IsActive
	if req.IsActive != nil {
		nextIsActive = *req.IsActive
	}

	var updated models.MapNode
	err = config.DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Raw(`
			UPDATE map_nodes
			SET name = ?,
			    name_en = ?,
			    is_building = ?,
			    is_active = ?,
			    node_type = ?,
			    floor = ?,
			    building_node_id = NULLIF(?, 0),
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
			RETURNING id, version_id, name, name_en, is_building, is_active, node_type, floor, building_node_id, badge_label, floor_range, service_status, status_color, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, created_at
		`,
			strings.TrimSpace(req.Name),
			nextNameEn,
			req.IsBuilding,
			nextIsActive,
			nodeType,
			strings.TrimSpace(req.Floor),
			req.BuildingNodeID,
			nextBadge,
			nextFloors,
			nextStatus,
			nextStatusColor,
			nextCategoryID,
			before.Keywords,
			strings.TrimSpace(req.IndoorGuide),
			nextCover,
			nextImagesJSON,
			*req.Lat,
			*req.Lng,
			*req.Lng, // PostGIS ST_MakePoint takes (longitude, latitude)
			*req.Lat,
			id,
		).Scan(&updated)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}

		// Keep connected edges' distance_m and LineString geom in sync when a node moves.
		if err := tx.Exec(`
			UPDATE map_edges AS e
			SET distance_m = ST_Distance(a.geom::geography, b.geom::geography),
			    geom = ST_MakeLine(a.geom, b.geom)
			FROM map_nodes AS a, map_nodes AS b
			WHERE e.from_node = a.id
			  AND e.to_node = b.id
			  AND (e.from_node = ? OR e.to_node = ?)
		`, id, id).Error; err != nil {
			return err
		}

		// Cascade building is_active changes to linked Orange building_entrance arrival points
		// without deleting nodes, clearing building_node_id, or overwriting manually closed edges.
		if updated.IsBuilding && before.IsActive != updated.IsActive {
			if err := tx.Model(&models.MapNode{}).
				Where("version_id = ? AND is_building = ? AND node_type = ? AND building_node_id = ?", updated.VersionID, false, "building_entrance", updated.ID).
				Update("is_active", updated.IsActive).Error; err != nil {
				return err
			}
		}

		// Recalculate automatic keywords for this node (and any child nodes if building).
		if autoKw, syncErr := keywords.SyncNodeKeywords(tx, updated.ID); syncErr == nil {
			updated.Keywords = autoKw
		}

		return nil
	})
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Node not found",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to update map node",
		})
		return
	}

	mirroredToDrafts := false
	if updated.IsBuilding {
		if isLive, liveErr := isMapVersionLive(updated.VersionID); liveErr == nil && isLive {
			if updatedDrafts, mirrorErr := syncUpdatedLiveBuildingToDrafts(config.DB, before, updated); mirrorErr != nil {
				fmt.Printf("[Nodes] Warning: failed to mirror updated LIVE building #%d to drafts: %v\n", updated.ID, mirrorErr)
			} else if updatedDrafts > 0 {
				mirroredToDrafts = true
			}
		}
	}
	if mirroredToDrafts {
		InvalidateAllRouteGraphCache()
	} else {
		InvalidateRouteGraphCache(updated.VersionID)
	}

	// Clean up any replaced/removed building images no longer referenced anywhere in DB
	var removedImageCandidates []string
	nextImageSet := make(map[string]struct{}, len(nextImages)+1)
	for _, u := range nextImages {
		if trimmed := strings.TrimSpace(u); trimmed != "" {
			nextImageSet[trimmed] = struct{}{}
		}
	}
	if trimmed := strings.TrimSpace(nextCover); trimmed != "" {
		nextImageSet[trimmed] = struct{}{}
	}
	for _, oldURL := range append(parseNodeImageURLs(before.ImageURLs), before.ImageURL) {
		trimmed := strings.TrimSpace(oldURL)
		if trimmed != "" {
			if _, kept := nextImageSet[trimmed]; !kept {
				removedImageCandidates = append(removedImageCandidates, trimmed)
			}
		}
	}
	if len(removedImageCandidates) > 0 {
		cleanupUnreferencedUploadImages(removedImageCandidates)
	}

	// Build concise Thai diff summary for Audit Log
	moved := math.Abs(before.Lat-updated.Lat) > 1e-6 || math.Abs(before.Lng-updated.Lng) > 1e-6
	statusChanged := before.ServiceStatus != updated.ServiceStatus
	title := updated.Name
	if title == "" {
		title = fmt.Sprintf("จุดพิกัด #%d", updated.ID)
	}
	badge := updated.BadgeLabel
	if badge == "" && !updated.IsBuilding {
		badge = "MAP 3D"
	}

	actionType := "node_update"
	actionLabel := "แก้ไขข้อมูลตึก"
	changes := make([]string, 0)
	if statusChanged && before.Name == updated.Name && !moved && before.IndoorGuide == updated.IndoorGuide && before.Keywords == updated.Keywords && before.ImageURL == updated.ImageURL {
		actionType = "status_change"
		actionLabel = "เปลี่ยนสถานะบริการ"
		changes = append(changes, fmt.Sprintf("เปลี่ยนสถานะจาก \"%s\" เป็น \"%s\"", ServiceStatusThaiLabel(before.ServiceStatus), ServiceStatusThaiLabel(updated.ServiceStatus)))
	} else {
		if moved && !updated.IsBuilding {
			actionLabel = "อัปเดตแผนที่ 3D"
		} else if moved && before.Name == updated.Name && !statusChanged {
			actionLabel = "อัปเดตแผนที่ 3D"
		}
		if before.Name != updated.Name {
			changes = append(changes, fmt.Sprintf("เปลี่ยนชื่อเป็น \"%s\"", updated.Name))
		}
		if statusChanged {
			changes = append(changes, fmt.Sprintf("สถานะ: %s", ServiceStatusThaiLabel(updated.ServiceStatus)))
		}
		if before.FloorRange != updated.FloorRange {
			changes = append(changes, fmt.Sprintf("จำนวนชั้น: %s", updated.FloorRange))
		}
		if before.ImageURL != updated.ImageURL {
			changes = append(changes, "อัปเดตรูปภาพอาคาร")
		}
		if moved {
			changes = append(changes, "ปรับตำแหน่งพิกัดบนแผนที่ 3D")
		}
		if len(changes) == 0 {
			changes = append(changes, "อัปเดตรายละเอียดข้อมูลอาคาร")
		}
	}

	if shouldAuditVersion(updated.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  actionType,
			ActionLabel: actionLabel,
			EntityType:  "node",
			EntityID:    updated.ID,
			BadgeText:   badge,
			TargetTitle: title,
			Summary:     strings.Join(changes, " • "),
			Before:      before,
			After:       updated,
		})
	}

	c.JSON(http.StatusOK, updated)
}

type toggleNodeActiveRequest struct {
	IsActive *bool `json:"is_active" binding:"required"`
}

// ToggleNodeActive toggles a building (or node) between active and temporarily closed.
// When toggling a building, it atomically cascades is_active to all linked Orange arrival
// points (node_type = 'building_entrance' AND building_node_id = building.ID) while
// preserving all node links and never overwriting manually closed map_edges.
func ToggleNodeActive(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid node ID"})
		return
	}

	var req toggleNodeActiveRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.IsActive == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Field is_active (boolean) is required"})
		return
	}
	nextActive := *req.IsActive

	var before models.MapNode
	if err := config.DB.First(&before, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, gin.H{"error": "Node not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load node"})
		return
	}

	// Allow toggling buildings active/inactive directly from Admin Directory on LIVE;
	// keep walkway/routing graph nodes protected by Draft mode (matching CreateNode & DeleteNode).
	if !before.IsBuilding {
		if rejectIfVersionLive(c, before.VersionID) {
			return
		}
	}

	var updated models.MapNode
	affectedArrivalIDs := make([]uint, 0)

	err = config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&models.MapNode{}).
			Where("id = ?", id).
			Update("is_active", nextActive).Error; err != nil {
			return err
		}
		if err := tx.First(&updated, id).Error; err != nil {
			return err
		}

		if updated.IsBuilding {
			var linkedArrivals []models.MapNode
			if err := tx.Select("id").
				Where("version_id = ? AND is_building = ? AND node_type = ? AND building_node_id = ?", updated.VersionID, false, "building_entrance", updated.ID).
				Find(&linkedArrivals).Error; err != nil {
				return err
			}
			for _, a := range linkedArrivals {
				affectedArrivalIDs = append(affectedArrivalIDs, a.ID)
			}
			if len(affectedArrivalIDs) > 0 {
				if err := tx.Model(&models.MapNode{}).
					Where("id IN ?", affectedArrivalIDs).
					Update("is_active", nextActive).Error; err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update building active state"})
		return
	}

	mirroredActiveToDrafts := false
	if updated.IsBuilding {
		if isLive, liveErr := isMapVersionLive(updated.VersionID); liveErr == nil && isLive {
			if updatedDrafts, mirrorErr := syncUpdatedLiveBuildingToDrafts(config.DB, before, updated); mirrorErr != nil {
				fmt.Printf("[Nodes] Warning: failed to mirror active toggle for LIVE building #%d to drafts: %v\n", updated.ID, mirrorErr)
			} else if updatedDrafts > 0 {
				mirroredActiveToDrafts = true
			}
		}
	}
	if mirroredActiveToDrafts {
		InvalidateAllRouteGraphCache()
	} else {
		InvalidateRouteGraphCache(updated.VersionID)
	}

	nodeLabel := strings.TrimSpace(updated.Name)
	if nodeLabel == "" {
		nodeLabel = fmt.Sprintf("จุด #%d", updated.ID)
	}
	actionLabel := "เปิดใช้งานอาคาร"
	summary := fmt.Sprintf("เปิดใช้งานอาคาร \"%s\"", nodeLabel)
	if !nextActive {
		actionLabel = "ปิดใช้งานอาคารชั่วคราว"
		summary = fmt.Sprintf("ปิดใช้งานอาคาร \"%s\" ชั่วคราว", nodeLabel)
	}
	if shouldAuditVersion(updated.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "status_change",
			ActionLabel: actionLabel,
			EntityType:  "node",
			EntityID:    updated.ID,
			BadgeText:   updated.BadgeLabel,
			TargetTitle: nodeLabel,
			Summary:     summary,
			Before:      before,
			After:       updated,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"node":                 updated,
		"affected_arrival_ids": affectedArrivalIDs,
	})
}

// cleanupNodeReferencesTx cleans up all dependent edges, departments, child/arrival links,
// service points, announcements, and quick-menu references for a node inside an active DB transaction.
func cleanupNodeReferencesTx(tx *gorm.DB, nodeID uint) error {
	// 1. Remove connected edges
	if err := tx.Where("from_node = ? OR to_node = ?", nodeID, nodeID).Delete(&models.MapEdge{}).Error; err != nil {
		return err
	}
	// 2. Remove departments belonging to this building node
	if err := tx.Where("node_id = ?", nodeID).Delete(&models.Department{}).Error; err != nil {
		return err
	}
	// 2.5 Unlink any child/arrival nodes (e.g. Orange building_entrance dots) referencing this building
	if err := tx.Model(&models.MapNode{}).Where("building_node_id = ?", nodeID).Update("building_node_id", nil).Error; err != nil {
		return err
	}
	// 3. Detach service_points safely (node_id is nullable)
	if err := tx.Model(&models.ServicePoint{}).Where("node_id = ?", nodeID).Update("node_id", nil).Error; err != nil {
		return err
	}
	// 4. Clear stale announcement target_building_id links pointing to this deleted building
	if tx.Migrator().HasColumn(&models.Announcement{}, "target_building_id") {
		if err := tx.Model(&models.Announcement{}).
			Where("target_building_id = ?", strconv.FormatUint(uint64(nodeID), 10)).
			Update("target_building_id", "").Error; err != nil {
			return err
		}
	}
	// 5. Remove deleted node ID from quick_menu_buttons.building_ids JSONB arrays (if table exists)
	if tx.Migrator().HasTable(&models.QuickMenuButton{}) {
		var menus []models.QuickMenuButton
		if err := tx.Select("id, building_ids").Find(&menus).Error; err == nil {
			for _, m := range menus {
				trimmed := strings.TrimSpace(string(m.BuildingIDs))
				if trimmed == "" || trimmed == "null" || trimmed == "[]" {
					continue
				}
				var ids []uint
				if unmarshalErr := json.Unmarshal(m.BuildingIDs, &ids); unmarshalErr != nil || len(ids) == 0 {
					continue
				}
				filtered := make([]uint, 0, len(ids))
				changed := false
				for _, bid := range ids {
					if bid == nodeID {
						changed = true
						continue
					}
					filtered = append(filtered, bid)
				}
				if changed {
					if updErr := tx.Model(&models.QuickMenuButton{}).
						Where("id = ?", m.ID).
						Update("building_ids", normalizeBuildingIDsJSON(filtered)).Error; updErr != nil {
						return updErr
					}
				}
			}
		}
	}
	return nil
}

// cleanupNodePostDelete removes unreferenced uploaded images and unlinks dangling 3D override references
// after a node has been committed as deleted.
func cleanupNodePostDelete(node models.MapNode) {
	deletedImageCandidates := append(parseNodeImageURLs(node.ImageURLs), node.ImageURL)
	cleanupUnreferencedUploadImages(deletedImageCandidates)
	unlinkNodeFromMap3DVersion(node.VersionID, node.ID)
}

// DeleteNode safely deletes a node, its connected edges, linked departments, and detaches service points inside a transaction.
func DeleteNode(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid node ID",
		})
		return
	}

	var before models.MapNode
	if err := config.DB.First(&before, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, gin.H{"error": "Node not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch node"})
		return
	}
	// Allow deleting buildings from Admin Directory even on LIVE version;
	// keep walkway/routing graph nodes protected by Draft mode.
	if !before.IsBuilding {
		if rejectIfVersionLive(c, before.VersionID) {
			return
		}
	}

	err = config.DB.Transaction(func(tx *gorm.DB) error {
		if err := cleanupNodeReferencesTx(tx, uint(id)); err != nil {
			return err
		}

		result := tx.Delete(&models.MapNode{}, id)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Node not found",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to delete map node",
		})
		return
	}

	mirroredDeleteToDrafts := false
	if before.IsBuilding {
		if isLive, liveErr := isMapVersionLive(before.VersionID); liveErr == nil && isLive {
			if deletedDrafts, mirrorErr := syncDeletedLiveBuildingToDrafts(config.DB, before); mirrorErr != nil {
				fmt.Printf("[Nodes] Warning: failed to mirror deleted LIVE building #%d to drafts: %v\n", before.ID, mirrorErr)
			} else if len(deletedDrafts) > 0 {
				mirroredDeleteToDrafts = true
			}
		}
	}
	if mirroredDeleteToDrafts {
		InvalidateAllRouteGraphCache()
	} else {
		InvalidateRouteGraphCache(before.VersionID)
	}
	cleanupNodePostDelete(before)

	title := before.Name
	if title == "" {
		title = fmt.Sprintf("จุดพิกัด #%d", before.ID)
	}
	if shouldAuditVersion(before.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "node_delete",
			ActionLabel: map[bool]string{true: "ลบข้อมูลตึก", false: "อัปเดตแผนที่ 3D"}[before.IsBuilding],
			EntityType:  "node",
			EntityID:    before.ID,
			BadgeText:   before.BadgeLabel,
			TargetTitle: title,
			Summary:     fmt.Sprintf("ลบ \"%s\" ออกจากแผนที่", title),
			Before:      before,
			After:       nil,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Node deleted successfully",
		"id":      id,
	})
}
