package handlers

import (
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
	"hospital-nav-backend/models"
)

const map3DOverridesFile = "uploads/custom_3d_overrides.json"

var map3DMu sync.RWMutex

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
}

// CustomMapElement represents an admin-placed campus element: parking, green lawn,
// water pond, covered walkway canopy, 3D tree, or freeform text label.
type CustomMapElement struct {
	ID          string       `json:"id"`
	Kind        string       `json:"kind"` // parking | green | water | walkway | tree | label
	Name        string       `json:"name"`
	CenterLat   float64      `json:"center_lat"`
	CenterLng   float64      `json:"center_lng"`
	WidthM      float64      `json:"width_m,omitempty"`
	DepthM      float64      `json:"depth_m,omitempty"`
	AngleDeg    float64      `json:"angle_deg,omitempty"`
	RadiusM     float64      `json:"radius_m,omitempty"`
	Height      float64      `json:"height,omitempty"`
	BaseHeight  float64      `json:"base_height,omitempty"`
	Color       string       `json:"color,omitempty"`
	PolygonRing [][2]float64 `json:"polygon_ring,omitempty"`
}

// WalkwayLineOverride represents an edited or newly drawn covered walkway (orange corridor) polyline.
type WalkwayLineOverride struct {
	ID          string       `json:"id"`
	Name        string       `json:"name"`
	WidthM      float64      `json:"width_m,omitempty"`
	Coordinates [][2]float64 `json:"coordinates"` // [lng, lat] pairs
}

// Map3DOverridesPayload stores all admin 3D building edits, added wings, campus elements, and walkway lines.
type Map3DOverridesPayload struct {
	Overrides            map[string]Building3DOverride `json:"overrides"`
	CustomParts          []Custom3DPart                `json:"custom_parts"`
	CustomElements       []CustomMapElement            `json:"custom_elements,omitempty"`
	HiddenElementIDs     []string                      `json:"hidden_element_ids,omitempty"`
	WalkwayLines         []WalkwayLineOverride         `json:"walkway_lines,omitempty"`
	HiddenWalkwayLineIDs []string                      `json:"hidden_walkway_line_ids,omitempty"`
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

func validateMap3DCoordinates(lat, lng float64) error {
	if math.IsNaN(lat) || math.IsInf(lat, 0) || lat < -90 || lat > 90 ||
		math.IsNaN(lng) || math.IsInf(lng, 0) || lng < -180 || lng > 180 {
		return fmt.Errorf("พิกัดอาคาร 3D ไม่ถูกต้อง")
	}
	return nil
}

func collectMap3DNodeSync(payload Map3DOverridesPayload) ([]map3DNodeSync, error) {
	updatesByNodeID := make(map[uint]map3DNodeSync)
	addUpdate := func(nodeID *uint, name string, lat, lng float64) error {
		if nodeID == nil || *nodeID == 0 {
			return nil
		}
		if err := validateMap3DCoordinates(lat, lng); err != nil {
			return fmt.Errorf("พิกัดอาคาร 3D ที่เชื่อมกับจุด #%d ไม่ถูกต้อง", *nodeID)
		}
		if _, exists := updatesByNodeID[*nodeID]; exists {
			return nil
		}
		updatesByNodeID[*nodeID] = map3DNodeSync{
			NodeID: *nodeID,
			Name:   strings.TrimSpace(name),
			Lat:    lat,
			Lng:    lng,
		}
		return nil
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
		if err := addUpdate(override.LinkedNodeID, override.Name, override.CenterLat, override.CenterLng); err != nil {
			return nil, err
		}
	}
	for _, part := range payload.CustomParts {
		// Wings share a building node but should not move its database anchor.
		if part.IsWing {
			continue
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

func collectMap3DNodeCreates(payload Map3DOverridesPayload) ([]map3DNodeCreate, error) {
	creates := make([]map3DNodeCreate, 0)
	addCreate := func(create map3DNodeCreate) error {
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
		if override.Hidden || override.IsBlank || hasLinkedNodeID(override.LinkedNodeID) {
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
		if part.IsWing || part.IsBlank || hasLinkedNodeID(part.LinkedNodeID) {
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
		RETURNING id, version_id, name, is_building, node_type, floor, building_node_id, badge_label,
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
	return fmt.Sprintf("uploads/custom_3d_overrides_v%d.json", versionID)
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
			return defaultMap3DPayload(), nil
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

	return writeMap3DPayloadUnlocked(map3DVersionFilePath(dstVersionID), Map3DOverridesPayload{
		Overrides:            clonedOverrides,
		CustomParts:          clonedParts,
		CustomElements:       payload.CustomElements,
		HiddenElementIDs:     payload.HiddenElementIDs,
		WalkwayLines:         payload.WalkwayLines,
		HiddenWalkwayLineIDs: payload.HiddenWalkwayLineIDs,
	})
}

// syncLiveMap3DLegacyFile keeps uploads/custom_3d_overrides.json aligned with the current Live version.
func syncLiveMap3DLegacyFile(liveVersionID uint) {
	map3DMu.Lock()
	defer map3DMu.Unlock()

	if payload, err := readMap3DPayloadUnlocked(liveVersionID); err == nil {
		_ = writeMap3DPayloadUnlocked(map3DOverridesFile, payload)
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

	c.JSON(http.StatusOK, payload)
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

	var payload Map3DOverridesPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบข้อมูลโมเดล 3D ไม่ถูกต้อง"})
		return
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

	nodeUpdates, err := collectMap3DNodeSync(payload)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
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
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	liveVersionID, liveVersionErr := ResolveLiveVersionID()
	syncLegacyFile := liveVersionErr == nil && liveVersionID == versionID

	map3DMu.Lock()
	versionFilePath := map3DVersionFilePath(versionID)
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
		nodeIDs := make([]uint, 0, len(nodeUpdates))
		for _, update := range nodeUpdates {
			var before models.MapNode
			if err := tx.Where(
				"id = ? AND version_id = ? AND is_building = ?",
				update.NodeID,
				versionID,
				true,
			).First(&before).Error; err != nil {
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
					continue
				}
				return err
			}

			updates := map[string]any{
				"lat":  update.Lat,
				"lng":  update.Lng,
				"geom": gorm.Expr("ST_SetSRID(ST_MakePoint(?, ?), 4326)", update.Lng, update.Lat),
			}
			if update.Name != "" {
				updates["name"] = update.Name
			}
			result := tx.Model(&models.MapNode{}).
				Where("id = ? AND version_id = ? AND is_building = ?", update.NodeID, versionID, true).
				Updates(updates)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				invalidLinkedNode = true
				return gorm.ErrRecordNotFound
			}

			var after models.MapNode
			if err := tx.First(&after, update.NodeID).Error; err != nil {
				return err
			}
			if before.Lat != after.Lat || before.Lng != after.Lng || before.Name != after.Name {
				changedNodesBefore = append(changedNodesBefore, before)
				changedNodes = append(changedNodes, after)
				nodeIDs = append(nodeIDs, update.NodeID)
			}
		}

		for _, create := range nodeCreates {
			created, err := createMapNodeFrom3D(tx, versionID, create)
			if err != nil {
				return err
			}
			createdNodes = append(createdNodes, created)

			linkedNodeID := created.ID
			if create.IsCustomPart {
				payload.CustomParts[create.CustomPartIndex].LinkedNodeID = &linkedNodeID
			} else {
				override := payload.Overrides[create.OverrideID]
				override.LinkedNodeID = &linkedNodeID
				payload.Overrides[create.OverrideID] = override
			}
		}

		if len(nodeIDs) > 0 {
			if err := tx.Exec(`
				UPDATE map_edges AS e
				SET distance_m = ST_Distance(a.geom::geography, b.geom::geography),
				    geom = ST_MakeLine(a.geom, b.geom)
				FROM map_nodes AS a, map_nodes AS b
				WHERE e.version_id = ?
				  AND e.from_node = a.id
				  AND e.to_node = b.id
				  AND (e.from_node IN ? OR e.to_node IN ?)
			`, versionID, nodeIDs, nodeIDs).Error; err != nil {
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

	c.JSON(http.StatusOK, payload)
}
