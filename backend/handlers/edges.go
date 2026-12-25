package handlers

import (
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

// PublicWalkwayEdge is a lightweight read-only representation of an active routing edge
// for rendering the ground-level hospital walkway/road network on the public map.
type PublicWalkwayEdge struct {
	ID           uint       `json:"id"`
	From         [2]float64 `json:"from"`
	To           [2]float64 `json:"to"`
	FromBuilding bool       `json:"from_building,omitempty"`
	ToBuilding   bool       `json:"to_building,omitempty"`
	Hidden       bool       `json:"hidden,omitempty"`
	Indoor       bool       `json:"indoor,omitempty"`
}

// Only affects drawing. filterEffectiveActiveEdges already pruned closed entrance
// spurs; remaining entrance nodes can still carry through traffic.
func hiddenWalkwayNode(n models.MapNode) bool {
	return !n.IsActive && n.NodeType != "building_entrance"
}

func indoorWalkwayNode(n models.MapNode) bool {
	return n.NodeType == "indoor_walkway" || isUpperFloor(n.Floor)
}

func isValidWalkwayCoord(lat, lng float64) bool {
	if math.IsNaN(lat) || math.IsInf(lat, 0) || math.IsNaN(lng) || math.IsInf(lng, 0) {
		return false
	}
	if lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return false
	}
	if lat == 0 && lng == 0 {
		return false
	}
	return true
}

// buildPublicWalkwayEdges filters map_edges to valid, active routing edges connecting
// existing nodes within the same version (excluding deleted/orphaned edges and disabled
// buildings/dead-end spurs, without synthesizing any virtual building-center connectors).
func buildPublicWalkwayEdges(allEdges []models.MapEdge, allNodes []models.MapNode) []PublicWalkwayEdge {
	nodeByID := make(map[uint]models.MapNode, len(allNodes))
	for _, n := range allNodes {
		nodeByID[n.ID] = n
	}

	effectiveEdges, _ := filterEffectiveActiveEdges(allEdges, allNodes)
	result := make([]PublicWalkwayEdge, 0, len(effectiveEdges))
	for _, e := range effectiveEdges {
		if e.FromNode == e.ToNode {
			continue
		}
		fromNode, okFrom := nodeByID[e.FromNode]
		toNode, okTo := nodeByID[e.ToNode]
		if !okFrom || !okTo {
			continue
		}
		if !isValidWalkwayCoord(fromNode.Lat, fromNode.Lng) || !isValidWalkwayCoord(toNode.Lat, toNode.Lng) {
			continue
		}
		result = append(result, PublicWalkwayEdge{
			ID:           e.ID,
			From:         [2]float64{fromNode.Lat, fromNode.Lng},
			To:           [2]float64{toNode.Lat, toNode.Lng},
			FromBuilding: fromNode.IsBuilding,
			ToBuilding:   toNode.IsBuilding,
			Hidden:       hiddenWalkwayNode(fromNode) || hiddenWalkwayNode(toNode),
			Indoor:       e.IsIndoorPassthrough || indoorWalkwayNode(fromNode) || indoorWalkwayNode(toNode),
		})
	}
	return result
}

// GetPublicWalkways returns lightweight active walkway/road routing edges for the public map.
// Scoped to the Live version for public callers, or the previewed version for authenticated admins.
func GetPublicWalkways(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "preview_version_id", "version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var allNodes []models.MapNode
	if err := config.DB.
		Select("id, version_id, is_building, is_active, node_type, building_node_id, lat, lng, floor").
		Where("version_id = ?", versionID).
		Find(&allNodes).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to fetch walkway nodes",
		})
		return
	}

	var allEdges []models.MapEdge
	if err := config.DB.
		Select("id, version_id, from_node, to_node, is_active, is_indoor_passthrough").
		Where("version_id = ? AND is_active = ?", versionID, true).
		Order("id ASC").
		Find(&allEdges).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to fetch walkway edges",
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"edges": buildPublicWalkwayEdges(allEdges, allNodes),
	})
}

type createEdgeRequest struct {
	FromNode             uint   `json:"from_node" binding:"required"`
	ToNode               uint   `json:"to_node" binding:"required"`
	Instruction          string `json:"instruction"`
	IsWheelchairFriendly *bool  `json:"is_wheelchair_friendly"`
	IsCovered            *bool  `json:"is_covered"`
	IsIndoorPassthrough  *bool  `json:"is_indoor_passthrough"`
	ClosureReason        string `json:"closure_reason"`
}

type updateEdgeRequest struct {
	Instruction          *string `json:"instruction"`
	IsWheelchairFriendly *bool   `json:"is_wheelchair_friendly"`
	IsActive             *bool   `json:"is_active"`
	IsCovered            *bool   `json:"is_covered"`
	IsIndoorPassthrough  *bool   `json:"is_indoor_passthrough"`
	ClosureReason        *string `json:"closure_reason"`
}

// GetAllEdges returns map edges for admin management, scoped to ?version_id=... (defaults to Live version).
func GetAllEdges(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	edges := make([]models.MapEdge, 0)
	if err := config.DB.Where("version_id = ?", versionID).Order("id ASC").Find(&edges).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to fetch map edges",
		})
		return
	}

	c.JSON(http.StatusOK, edges)
}

// hasDuplicateUndirectedEdge reports whether an undirected edge between nodeA and nodeB
// already exists in the same map version.
func hasDuplicateUndirectedEdge(edges []models.MapEdge, versionID, nodeA, nodeB uint) bool {
	for _, e := range edges {
		if e.VersionID != versionID {
			continue
		}
		if (e.FromNode == nodeA && e.ToNode == nodeB) || (e.FromNode == nodeB && e.ToNode == nodeA) {
			return true
		}
	}
	return false
}

// CreateEdge creates a new map edge and calculates distance_m and LineString geom via PostGIS.
// Enforces that both endpoints belong to the same map version.
func CreateEdge(c *gin.Context) {
	var req createEdgeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid edge payload (from_node and to_node are required)",
		})
		return
	}

	if req.FromNode == req.ToNode {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "from_node and to_node must be different nodes",
		})
		return
	}

	var fromNode models.MapNode
	if err := config.DB.Select("id, version_id").First(&fromNode, req.FromNode).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{
			"error": "One or both specified nodes (from_node, to_node) were not found",
		})
		return
	}
	if rejectIfVersionLive(c, fromNode.VersionID) {
		return
	}

	// Prevent overlapping duplicate undirected edges (A->B or B->A) in the same map version
	var dupCount int64
	if err := config.DB.Model(&models.MapEdge{}).
		Where(
			"version_id = ? AND ((from_node = ? AND to_node = ?) OR (from_node = ? AND to_node = ?))",
			fromNode.VersionID, req.FromNode, req.ToNode, req.ToNode, req.FromNode,
		).
		Count(&dupCount).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "ไม่สามารถตรวจสอบเส้นทางซ้ำได้",
		})
		return
	}
	if dupCount > 0 {
		c.JSON(http.StatusConflict, gin.H{
			"error": "มีเส้นทางเชื่อมระหว่างจุดทั้งสองนี้อยู่แล้วในเวอร์ชันนี้",
		})
		return
	}

	wheelchairFriendly := true
	if req.IsWheelchairFriendly != nil {
		wheelchairFriendly = *req.IsWheelchairFriendly
	}
	isCovered := false
	if req.IsCovered != nil {
		isCovered = *req.IsCovered
	}
	isIndoor := false
	if req.IsIndoorPassthrough != nil {
		isIndoor = *req.IsIndoorPassthrough
	}

	var created models.MapEdge
	result := config.DB.Raw(`
		INSERT INTO map_edges (
			version_id, from_node, to_node, distance_m, instruction,
			is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason, geom
		)
		SELECT
			a.version_id,
			a.id,
			b.id,
			ST_Distance(a.geom::geography, b.geom::geography),
			?,
			?,
			true,
			?,
			?,
			?,
			ST_MakeLine(a.geom, b.geom)
		FROM map_nodes AS a, map_nodes AS b
		WHERE a.id = ? AND b.id = ? AND a.version_id = b.version_id
		RETURNING id, version_id, from_node, to_node, distance_m, instruction,
		          is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason
	`,
		strings.TrimSpace(req.Instruction),
		wheelchairFriendly,
		isCovered,
		isIndoor,
		strings.TrimSpace(req.ClosureReason),
		req.FromNode,
		req.ToNode,
	).Scan(&created)

	if result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to create map edge",
		})
		return
	}
	if result.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{
			"error": "One or both specified nodes (from_node, to_node) were not found",
		})
		return
	}

	InvalidateRouteGraphCache(created.VersionID)

	if shouldAuditVersion(created.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "edge_create",
			ActionLabel: "อัปเดตแผนที่ 3D",
			EntityType:  "edge",
			EntityID:    created.ID,
			BadgeText:   "MAP 3D",
			TargetTitle: fmt.Sprintf("เส้นทางเชื่อมจุด #%d → #%d", created.FromNode, created.ToNode),
			Summary:     fmt.Sprintf("เพิ่มเส้นทางเดินใหม่ระยะ %.0f ม.", created.DistanceM),
			Before:      nil,
			After:       created,
		})
	}

	c.JSON(http.StatusCreated, created)
}

// UpdateEdge updates edge attributes (instruction, wheelchair, active, covered, indoor passthrough, closure reason).
func UpdateEdge(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid edge ID"})
		return
	}

	var req updateEdgeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid edge update payload"})
		return
	}

	var existing models.MapEdge
	if err := config.DB.First(&existing, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Edge not found"})
		return
	}
	if rejectIfVersionLive(c, existing.VersionID) {
		return
	}
	beforeSnap := existing

	if req.Instruction != nil {
		existing.Instruction = strings.TrimSpace(*req.Instruction)
	}
	if req.IsWheelchairFriendly != nil {
		existing.IsWheelchairFriendly = *req.IsWheelchairFriendly
	}
	if req.IsActive != nil {
		existing.IsActive = *req.IsActive
	}
	if req.IsCovered != nil {
		existing.IsCovered = *req.IsCovered
	}
	if req.IsIndoorPassthrough != nil {
		existing.IsIndoorPassthrough = *req.IsIndoorPassthrough
	}
	if req.ClosureReason != nil {
		existing.ClosureReason = strings.TrimSpace(*req.ClosureReason)
	}
	// Clear closure reason automatically if re-opened and no reason explicitly set
	if existing.IsActive && req.ClosureReason == nil {
		existing.ClosureReason = ""
	}

	var updated models.MapEdge
	res := config.DB.Raw(`
		UPDATE map_edges
		SET instruction = ?,
		    is_wheelchair_friendly = ?,
		    is_active = ?,
		    is_covered = ?,
		    is_indoor_passthrough = ?,
		    closure_reason = ?
		WHERE id = ?
		RETURNING id, version_id, from_node, to_node, distance_m, instruction,
		          is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason
	`,
		existing.Instruction,
		existing.IsWheelchairFriendly,
		existing.IsActive,
		existing.IsCovered,
		existing.IsIndoorPassthrough,
		existing.ClosureReason,
		id,
	).Scan(&updated)
	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update map edge"})
		return
	}
	if res.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "Edge not found"})
		return
	}

	InvalidateRouteGraphCache(existing.VersionID)

	if shouldAuditVersion(updated.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "edge_update",
			ActionLabel: "อัปเดตแผนที่ 3D",
			EntityType:  "edge",
			EntityID:    updated.ID,
			BadgeText:   "MAP 3D",
			TargetTitle: fmt.Sprintf("เส้นทาง #%d (จุด #%d → #%d)", updated.ID, updated.FromNode, updated.ToNode),
			Summary:     fmt.Sprintf("อัปเดตคุณสมบัติเส้นทาง (สถานะ: %s)", map[bool]string{true: "เปิดใช้งาน", false: "ปิดชั่วคราว"}[updated.IsActive]),
			Before:      beforeSnap,
			After:       updated,
		})
	}

	c.JSON(http.StatusOK, updated)
}

// ToggleEdgeActive toggles is_active (or sets fields explicitly if provided in JSON body) for temporary path closures.
func ToggleEdgeActive(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid edge ID",
		})
		return
	}

	var req updateEdgeRequest
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid JSON body",
		})
		return
	}

	var existing models.MapEdge
	if err := config.DB.First(&existing, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Edge not found"})
		return
	}
	if rejectIfVersionLive(c, existing.VersionID) {
		return
	}
	beforeSnap := existing

	nextActive := !existing.IsActive
	if req.IsActive != nil {
		nextActive = *req.IsActive
	}
	nextCovered := existing.IsCovered
	if req.IsCovered != nil {
		nextCovered = *req.IsCovered
	}
	nextIndoor := existing.IsIndoorPassthrough
	if req.IsIndoorPassthrough != nil {
		nextIndoor = *req.IsIndoorPassthrough
	}
	nextReason := existing.ClosureReason
	if req.ClosureReason != nil {
		nextReason = strings.TrimSpace(*req.ClosureReason)
	} else if nextActive {
		nextReason = ""
	}

	var updated models.MapEdge
	res := config.DB.Raw(`
		UPDATE map_edges
		SET is_active = ?,
		    is_covered = ?,
		    is_indoor_passthrough = ?,
		    closure_reason = ?
		WHERE id = ?
		RETURNING id, version_id, from_node, to_node, distance_m, instruction,
		          is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason
	`, nextActive, nextCovered, nextIndoor, nextReason, id).Scan(&updated)

	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to update edge status",
		})
		return
	}
	if res.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{
			"error": "Edge not found",
		})
		return
	}

	InvalidateRouteGraphCache(existing.VersionID)

	if shouldAuditVersion(updated.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "edge_update",
			ActionLabel: "อัปเดตแผนที่ 3D",
			EntityType:  "edge",
			EntityID:    updated.ID,
			BadgeText:   "MAP 3D",
			TargetTitle: fmt.Sprintf("เส้นทาง #%d (จุด #%d → #%d)", updated.ID, updated.FromNode, updated.ToNode),
			Summary:     map[bool]string{true: "เปิดใช้งานเส้นทางเดิน", false: "ปิดเส้นทางชั่วคราว"}[updated.IsActive],
			Before:      beforeSnap,
			After:       updated,
		})
	}

	c.JSON(http.StatusOK, updated)
}

// DeleteEdge removes a map edge by ID.
func DeleteEdge(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid edge ID",
		})
		return
	}

	var before models.MapEdge
	if err := config.DB.First(&before, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{
			"error": "Edge not found",
		})
		return
	}
	if rejectIfVersionLive(c, before.VersionID) {
		return
	}

	result := config.DB.Delete(&models.MapEdge{}, id)
	if result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to delete map edge",
		})
		return
	}
	if result.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{
			"error": "Edge not found",
		})
		return
	}

	InvalidateRouteGraphCache(before.VersionID)

	if shouldAuditVersion(before.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "edge_delete",
			ActionLabel: "อัปเดตแผนที่ 3D",
			EntityType:  "edge",
			EntityID:    before.ID,
			BadgeText:   "MAP 3D",
			TargetTitle: fmt.Sprintf("เส้นทาง #%d (จุด #%d → #%d)", before.ID, before.FromNode, before.ToNode),
			Summary:     "ลบเส้นทางเชื่อมต่อออกจากแผนที่ 3D",
			Before:      before,
			After:       nil,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Edge deleted successfully",
		"id":      id,
	})
}

type splitEdgeRequest struct {
	Lat *float64 `json:"lat" binding:"required"`
	Lng *float64 `json:"lng" binding:"required"`
}

type splitEdgeResponse struct {
	DeletedEdgeID uint             `json:"deleted_edge_id"`
	Node          models.MapNode   `json:"node"`
	Edges         []models.MapEdge `json:"edges"`
}

type splitEdgeMetadata struct {
	VersionID            uint
	Instruction          string
	IsWheelchairFriendly bool
	IsActive             bool
	IsCovered            bool
	IsIndoorPassthrough  bool
	ClosureReason        string
}

func copySplitEdgeMetadata(src models.MapEdge) splitEdgeMetadata {
	return splitEdgeMetadata{
		VersionID:            src.VersionID,
		Instruction:          strings.TrimSpace(src.Instruction),
		IsWheelchairFriendly: src.IsWheelchairFriendly,
		IsActive:             src.IsActive,
		IsCovered:            src.IsCovered,
		IsIndoorPassthrough:  src.IsIndoorPassthrough,
		ClosureReason:        strings.TrimSpace(src.ClosureReason),
	}
}

// projectPointOntoSegment projects (lat, lng) onto the line segment A(aLat, aLng) -> B(bLat, bLng),
// clamping the interpolation parameter t to [0.02, 0.98] so the split node never collapses onto an endpoint.
func projectPointOntoSegment(lat, lng, aLat, aLng, bLat, bLng float64) (float64, float64) {
	midLat := (aLat + bLat) / 2.0
	cosLat := math.Cos(midLat * math.Pi / 180.0)
	if math.Abs(cosLat) < 1e-6 {
		cosLat = 1.0
	}

	dx := (bLng - aLng) * cosLat
	dy := bLat - aLat
	lenSq := dx*dx + dy*dy
	if lenSq <= 1e-18 {
		return midLat, (aLng + bLng) / 2.0
	}

	px := (lng - aLng) * cosLat
	py := lat - aLat
	t := (px*dx + py*dy) / lenSq
	if t < 0.02 {
		t = 0.02
	} else if t > 0.98 {
		t = 0.98
	}

	projLat := aLat + t*(bLat-aLat)
	projLng := aLng + t*(bLng-aLng)
	return math.Round(projLat*1e7) / 1e7, math.Round(projLng*1e7) / 1e7
}

// SplitEdge atomically inserts a new blue waypoint node (junction) projected onto an existing edge
// and splits edge A -- B into A -- NewNode and NewNode -- B within a single transaction,
// preserving edge metadata and recalculating segment distances & PostGIS LineString geometries.
func SplitEdge(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเส้นทางไม่ถูกต้อง"})
		return
	}

	var req splitEdgeRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Lat == nil || req.Lng == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณาระบุพิกัด lat และ lng ที่ต้องการแบ่งเส้นทาง"})
		return
	}
	if !isValidWalkwayCoord(*req.Lat, *req.Lng) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "พิกัดสำหรับแบ่งเส้นทางไม่อยู่ในช่วงที่ถูกต้อง"})
		return
	}

	var existing models.MapEdge
	if err := config.DB.First(&existing, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเส้นทางที่ต้องการแบ่ง"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถโหลดข้อมูลเส้นทางได้"})
		return
	}
	if rejectIfVersionLive(c, existing.VersionID) {
		return
	}

	var fromNode, toNode models.MapNode
	if err := config.DB.Select("id, version_id, lat, lng").
		Where("id = ? AND version_id = ?", existing.FromNode, existing.VersionID).
		First(&fromNode).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบจุดเริ่มต้นของเส้นทางนี้ในเวอร์ชันปัจจุบัน"})
		return
	}
	if err := config.DB.Select("id, version_id, lat, lng").
		Where("id = ? AND version_id = ?", existing.ToNode, existing.VersionID).
		First(&toNode).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบจุดปลายทางของเส้นทางนี้ในเวอร์ชันปัจจุบัน"})
		return
	}

	projLat, projLng := projectPointOntoSegment(*req.Lat, *req.Lng, fromNode.Lat, fromNode.Lng, toNode.Lat, toNode.Lng)
	meta := copySplitEdgeMetadata(existing)

	var createdNode models.MapNode
	var edge1, edge2 models.MapEdge

	err = config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Raw(`
			INSERT INTO map_nodes (
				version_id, name, name_en, is_building, is_active, node_type, floor,
				building_node_id, badge_label, floor_range, service_status, status_color,
				category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom
			)
			VALUES (
				?, '', '', false, true, 'junction', '',
				NULL, '', '', 'open', '',
				NULL, '', '', '', '[]'::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326)
			)
			RETURNING id, version_id, name, name_en, is_building, is_active, node_type, floor,
			          building_node_id, badge_label, floor_range, service_status, status_color,
			          category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, created_at
		`,
			meta.VersionID,
			projLat,
			projLng,
			projLng,
			projLat,
		).Scan(&createdNode).Error; err != nil {
			return err
		}
		if createdNode.ID == 0 {
			return errors.New("failed to insert split waypoint node")
		}

		insertSplitEdge := func(fromID, toID uint, out *models.MapEdge) error {
			res := tx.Raw(`
				INSERT INTO map_edges (
					version_id, from_node, to_node, distance_m, instruction,
					is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason, geom
				)
				SELECT
					a.version_id,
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
				WHERE a.id = ? AND b.id = ? AND a.version_id = b.version_id AND a.version_id = ?
				RETURNING id, version_id, from_node, to_node, distance_m, instruction,
				          is_wheelchair_friendly, is_active, is_covered, is_indoor_passthrough, closure_reason
			`,
				meta.Instruction,
				meta.IsWheelchairFriendly,
				meta.IsActive,
				meta.IsCovered,
				meta.IsIndoorPassthrough,
				meta.ClosureReason,
				fromID,
				toID,
				meta.VersionID,
			).Scan(out)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 0 {
				return errors.New("failed to insert split edge segment")
			}
			return nil
		}

		if err := insertSplitEdge(existing.FromNode, createdNode.ID, &edge1); err != nil {
			return err
		}
		if err := insertSplitEdge(createdNode.ID, existing.ToNode, &edge2); err != nil {
			return err
		}

		delRes := tx.Where("id = ? AND version_id = ?", existing.ID, meta.VersionID).Delete(&models.MapEdge{})
		if delRes.Error != nil {
			return delRes.Error
		}
		if delRes.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}

		return nil
	})
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบเส้นทางที่ต้องการแบ่ง"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถแบ่งเส้นทางได้"})
		return
	}

	InvalidateRouteGraphCache(existing.VersionID)

	resp := splitEdgeResponse{
		DeletedEdgeID: existing.ID,
		Node:          createdNode,
		Edges:         []models.MapEdge{edge1, edge2},
	}

	if shouldAuditVersion(existing.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "edge_split",
			ActionLabel: "อัปเดตแผนที่ 3D",
			EntityType:  "edge",
			EntityID:    existing.ID,
			BadgeText:   "MAP 3D",
			TargetTitle: fmt.Sprintf("แบ่งเส้นทาง #%d (จุด #%d → #%d)", existing.ID, existing.FromNode, existing.ToNode),
			Summary:     fmt.Sprintf("แทรกจุดทางเดิน #%d และแบ่งเป็น 2 เส้นทาง (%.0f ม. + %.0f ม.)", createdNode.ID, edge1.DistanceM, edge2.DistanceM),
			Before:      existing,
			After:       resp,
		})
	}

	c.JSON(http.StatusCreated, resp)
}
