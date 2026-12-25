package handlers

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"

	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

// MapVersionDiffResult summarizes actual differences between two map versions
// (ignoring auto-generated database IDs and slice ordering).
type MapVersionDiffResult struct {
	HasChanges             bool   `json:"has_changes"`
	BuildingsAdded         int    `json:"buildings_added"`
	BuildingsRemoved       int    `json:"buildings_removed"`
	BuildingsModified      int    `json:"buildings_modified"`
	WaypointsAdded         int    `json:"waypoints_added"`
	WaypointsRemoved       int    `json:"waypoints_removed"`
	EdgesAdded             int    `json:"edges_added"`
	EdgesRemoved           int    `json:"edges_removed"`
	DepartmentsAdded       int    `json:"departments_added"`
	DepartmentsRemoved     int    `json:"departments_removed"`
	Model3DOverridesChange int    `json:"model3d_overrides_changed"`
	Model3DPartsChange     int    `json:"model3d_parts_changed"`
	Model3DElementsChange  int    `json:"model3d_elements_changed"`
	Model3DRoadsChange     int    `json:"model3d_roads_changed"`
	Model3DWalkwaysChange  int    `json:"model3d_walkways_changed"`
	SummaryText            string `json:"summary_text"`
}

// shouldAuditVersion returns true only when the given map version is currently LIVE.
// Edits made inside DRAFT versions are intentionally excluded from audit_logs until published.
func shouldAuditVersion(versionID uint) bool {
	if config.DB == nil || versionID == 0 {
		return false
	}
	isLive, err := isMapVersionLive(versionID)
	return err == nil && isLive
}

func roundFloat(v float64, decimals int) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	pow := math.Pow10(decimals)
	rounded := math.Round(v*pow) / pow
	if rounded == 0 {
		return 0 // normalize -0.0 to +0.0
	}
	return rounded
}

func roundFloatPtr(v *float64, decimals int) *float64 {
	if v == nil {
		return nil
	}
	r := roundFloat(*v, decimals)
	return &r
}

func normalizeRing6(ring [][2]float64) [][2]float64 {
	if len(ring) == 0 {
		return nil
	}
	out := make([][2]float64, len(ring))
	for i, pt := range ring {
		out[i] = [2]float64{roundFloat(pt[0], 6), roundFloat(pt[1], 6)}
	}
	return out
}

func normalizeUniqueSortedStrings(items []string) []string {
	if len(items) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, s := range items {
		t := strings.TrimSpace(s)
		if t == "" {
			continue
		}
		if _, ok := seen[t]; ok {
			continue
		}
		seen[t] = struct{}{}
		out = append(out, t)
	}
	sort.Strings(out)
	return out
}

func canonicalImageURLsJSON(raw models.JSONB) string {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" || s == "[]" {
		return "[]"
	}
	var urls []string
	if err := json.Unmarshal(raw, &urls); err != nil {
		return s
	}
	cleaned := make([]string, 0, len(urls))
	for _, u := range urls {
		if t := strings.TrimSpace(u); t != "" {
			cleaned = append(cleaned, t)
		}
	}
	if len(cleaned) == 0 {
		return "[]"
	}
	b, _ := json.Marshal(cleaned)
	return string(b)
}

func buildNodeBuildingKeyMap(nodes []models.MapNode) map[uint]string {
	m := make(map[uint]string, len(nodes))
	for _, n := range nodes {
		if n.IsBuilding {
			m[n.ID] = normalizeBuildingMatchKey(n.Name, n.NameEn)
		}
	}
	return m
}

func canonicalBuildingSignature(n models.MapNode) string {
	catID := uint(0)
	if n.CategoryID != nil {
		catID = *n.CategoryID
	}
	payload := struct {
		Name          string  `json:"name"`
		NameEn        string  `json:"name_en"`
		IsActive      bool    `json:"is_active"`
		NodeType      string  `json:"node_type"`
		Floor         string  `json:"floor"`
		BadgeLabel    string  `json:"badge_label"`
		FloorRange    string  `json:"floor_range"`
		ServiceStatus string  `json:"service_status"`
		StatusColor   string  `json:"status_color"`
		CategoryID    uint    `json:"category_id"`
		Keywords      string  `json:"keywords"`
		IndoorGuide   string  `json:"indoor_guide"`
		ImageURL      string  `json:"image_url"`
		ImageURLs     string  `json:"image_urls"`
		Lat           float64 `json:"lat"`
		Lng           float64 `json:"lng"`
	}{
		Name:          strings.TrimSpace(n.Name),
		NameEn:        strings.TrimSpace(n.NameEn),
		IsActive:      n.IsActive,
		NodeType:      strings.TrimSpace(n.NodeType),
		Floor:         strings.TrimSpace(n.Floor),
		BadgeLabel:    strings.TrimSpace(n.BadgeLabel),
		FloorRange:    strings.TrimSpace(n.FloorRange),
		ServiceStatus: strings.TrimSpace(n.ServiceStatus),
		StatusColor:   strings.TrimSpace(n.StatusColor),
		CategoryID:    catID,
		Keywords:      strings.TrimSpace(n.Keywords),
		IndoorGuide:   strings.TrimSpace(n.IndoorGuide),
		ImageURL:      strings.TrimSpace(n.ImageURL),
		ImageURLs:     canonicalImageURLsJSON(n.ImageURLs),
		Lat:           roundFloat(n.Lat, 6),
		Lng:           roundFloat(n.Lng, 6),
	}
	b, _ := json.Marshal(payload)
	return string(b)
}

// compareBuildingNodes uses multiset matching so duplicate normalized building names
// never overwrite each other in a map.
func compareBuildingNodes(oldNodes, newNodes []models.MapNode) (added, removed, modified int) {
	oldSigCounts := make(map[string]int)
	oldSigToKey := make(map[string]string)
	for _, n := range oldNodes {
		if !n.IsBuilding {
			continue
		}
		sig := canonicalBuildingSignature(n)
		oldSigCounts[sig]++
		oldSigToKey[sig] = normalizeBuildingMatchKey(n.Name, n.NameEn)
	}

	unmatchedNewByKey := make(map[string]int)
	for _, n := range newNodes {
		if !n.IsBuilding {
			continue
		}
		sig := canonicalBuildingSignature(n)
		if oldSigCounts[sig] > 0 {
			oldSigCounts[sig]--
			continue
		}
		key := normalizeBuildingMatchKey(n.Name, n.NameEn)
		unmatchedNewByKey[key]++
	}

	unmatchedOldByKey := make(map[string]int)
	for sig, count := range oldSigCounts {
		if count <= 0 {
			continue
		}
		key := oldSigToKey[sig]
		unmatchedOldByKey[key] += count
	}

	// Pair remaining unmatched buildings that share the same normalized name as "modified"
	allKeys := make(map[string]struct{}, len(unmatchedOldByKey)+len(unmatchedNewByKey))
	for k := range unmatchedOldByKey {
		allKeys[k] = struct{}{}
	}
	for k := range unmatchedNewByKey {
		allKeys[k] = struct{}{}
	}
	for k := range allKeys {
		oc := unmatchedOldByKey[k]
		nc := unmatchedNewByKey[k]
		if k != "" {
			m := oc
			if nc < m {
				m = nc
			}
			modified += m
			oc -= m
			nc -= m
		}
		removed += oc
		added += nc
	}
	return added, removed, modified
}

func canonicalWaypointSignature(n models.MapNode, buildingKeyByID map[uint]string) string {
	bKey := ""
	if n.BuildingNodeID != nil {
		bKey = buildingKeyByID[*n.BuildingNodeID]
	}
	return fmt.Sprintf(
		"%s|f:%s|a%t|%.6f,%.6f|b:%s|n:%s",
		strings.TrimSpace(n.NodeType),
		strings.TrimSpace(n.Floor),
		n.IsActive,
		roundFloat(n.Lat, 6),
		roundFloat(n.Lng, 6),
		bKey,
		strings.TrimSpace(n.Name),
	)
}

func compareWaypointNodes(oldNodes, newNodes []models.MapNode, oldBKeys, newBKeys map[uint]string) (added, removed int) {
	oldCounts := make(map[string]int)
	for _, n := range oldNodes {
		if n.IsBuilding {
			continue
		}
		oldCounts[canonicalWaypointSignature(n, oldBKeys)]++
	}
	for _, n := range newNodes {
		if n.IsBuilding {
			continue
		}
		sig := canonicalWaypointSignature(n, newBKeys)
		if oldCounts[sig] > 0 {
			oldCounts[sig]--
		} else {
			added++
		}
	}
	for _, count := range oldCounts {
		removed += count
	}
	return added, removed
}

func canonicalEdgeSignature(e models.MapEdge, nodeByID map[uint]models.MapNode) string {
	from, okA := nodeByID[e.FromNode]
	to, okB := nodeByID[e.ToNode]
	epA := fmt.Sprintf("id:%d", e.FromNode)
	epB := fmt.Sprintf("id:%d", e.ToNode)
	if okA {
		epA = fmt.Sprintf("%.6f,%.6f,f:%s", roundFloat(from.Lat, 6), roundFloat(from.Lng, 6), strings.TrimSpace(from.Floor))
	}
	if okB {
		epB = fmt.Sprintf("%.6f,%.6f,f:%s", roundFloat(to.Lat, 6), roundFloat(to.Lng, 6), strings.TrimSpace(to.Floor))
	}
	if epB < epA {
		epA, epB = epB, epA
	}
	return fmt.Sprintf(
		"%s<->%s|a:%t|w:%t|c:%t|i:%t|cr:%s|ins:%s",
		epA,
		epB,
		e.IsActive,
		e.IsWheelchairFriendly,
		e.IsCovered,
		e.IsIndoorPassthrough,
		strings.TrimSpace(e.ClosureReason),
		strings.TrimSpace(e.Instruction),
	)
}

func compareMapEdges(oldEdges, newEdges []models.MapEdge, oldNodeMap, newNodeMap map[uint]models.MapNode) (added, removed int) {
	oldCounts := make(map[string]int, len(oldEdges))
	for _, e := range oldEdges {
		oldCounts[canonicalEdgeSignature(e, oldNodeMap)]++
	}
	for _, e := range newEdges {
		sig := canonicalEdgeSignature(e, newNodeMap)
		if oldCounts[sig] > 0 {
			oldCounts[sig]--
		} else {
			added++
		}
	}
	for _, count := range oldCounts {
		removed += count
	}
	return added, removed
}

func canonicalDepartmentSignature(d models.Department, buildingKeyByID map[uint]string) string {
	catID := uint(0)
	if d.CategoryID != nil {
		catID = *d.CategoryID
	}
	payload := struct {
		BuildingKey    string `json:"building_key"`
		CategoryID     uint   `json:"category_id"`
		Name           string `json:"name"`
		Floor          string `json:"floor"`
		OperatingHours string `json:"operating_hours"`
		Phone          string `json:"phone"`
		Keywords       string `json:"keywords"`
	}{
		BuildingKey:    buildingKeyByID[d.NodeID],
		CategoryID:     catID,
		Name:           strings.TrimSpace(d.Name),
		Floor:          strings.TrimSpace(d.Floor),
		OperatingHours: strings.TrimSpace(d.OperatingHours),
		Phone:          strings.TrimSpace(d.Phone),
		Keywords:       strings.TrimSpace(d.Keywords),
	}
	b, _ := json.Marshal(payload)
	return string(b)
}

func compareDepartments(oldDepts, newDepts []models.Department, oldBKeys, newBKeys map[uint]string) (added, removed int) {
	if len(oldDepts) == 0 && len(newDepts) == 0 {
		return 0, 0
	}
	oldCounts := make(map[string]int, len(oldDepts))
	for _, d := range oldDepts {
		oldCounts[canonicalDepartmentSignature(d, oldBKeys)]++
	}
	for _, d := range newDepts {
		sig := canonicalDepartmentSignature(d, newBKeys)
		if oldCounts[sig] > 0 {
			oldCounts[sig]--
		} else {
			added++
		}
	}
	for _, count := range oldCounts {
		removed += count
	}
	return added, removed
}

type normalizedBuilding3DOverride struct {
	ID                string       `json:"id"`
	Name              string       `json:"name"`
	ShortName         string       `json:"short_name"`
	CenterLat         float64      `json:"center_lat"`
	CenterLng         float64      `json:"center_lng"`
	WidthM            float64      `json:"width_m"`
	DepthM            float64      `json:"depth_m"`
	AngleDeg          float64      `json:"angle_deg"`
	Height            float64      `json:"height"`
	BaseHeight        float64      `json:"base_height"`
	Color             string       `json:"color"`
	Opacity           *float64     `json:"opacity,omitempty"`
	Hidden            bool         `json:"hidden"`
	IsBlank           bool         `json:"is_blank"`
	LinkedBuildingKey string       `json:"linked_building_key"`
	ScaleX            *float64     `json:"scale_x,omitempty"`
	ScaleY            *float64     `json:"scale_y,omitempty"`
	PolygonRing       [][2]float64 `json:"polygon_ring,omitempty"`
	GroupID           string       `json:"group_id,omitempty"`
}

type normalizedCustom3DPart struct {
	ID                string       `json:"id"`
	ParentID          string       `json:"parent_id"`
	Name              string       `json:"name"`
	ShortName         string       `json:"short_name"`
	IsWing            bool         `json:"is_wing"`
	IsBlank           bool         `json:"is_blank"`
	CenterLat         float64      `json:"center_lat"`
	CenterLng         float64      `json:"center_lng"`
	WidthM            float64      `json:"width_m"`
	DepthM            float64      `json:"depth_m"`
	AngleDeg          float64      `json:"angle_deg"`
	Height            float64      `json:"height"`
	BaseHeight        float64      `json:"base_height"`
	Color             string       `json:"color"`
	Opacity           *float64     `json:"opacity,omitempty"`
	LinkedBuildingKey string       `json:"linked_building_key"`
	PolygonRing       [][2]float64 `json:"polygon_ring,omitempty"`
	GroupID           string       `json:"group_id,omitempty"`
}

type normalizedCustomMapElement struct {
	ID          string       `json:"id"`
	Kind        string       `json:"kind"`
	Name        string       `json:"name"`
	CenterLat   float64      `json:"center_lat"`
	CenterLng   float64      `json:"center_lng"`
	WidthM      float64      `json:"width_m"`
	DepthM      float64      `json:"depth_m"`
	AngleDeg    float64      `json:"angle_deg"`
	RadiusM     float64      `json:"radius_m"`
	Height      float64      `json:"height"`
	BaseHeight  float64      `json:"base_height"`
	Color       string       `json:"color"`
	PolygonRing [][2]float64 `json:"polygon_ring,omitempty"`
	GroupID     string       `json:"group_id,omitempty"`
}

type normalizedMap3DGroup struct {
	ID                string   `json:"id"`
	Name              string   `json:"name"`
	LinkedBuildingKey string   `json:"linked_building_key"`
	Hidden            bool     `json:"hidden"`
	Locked            bool     `json:"locked"`
	AngleDeg          *float64 `json:"angle_deg,omitempty"`
	Notes             string   `json:"notes,omitempty"`
}

type normalizedWalkwayLine struct {
	ID          string       `json:"id"`
	Name        string       `json:"name"`
	WidthM      float64      `json:"width_m"`
	Coordinates [][2]float64 `json:"coordinates,omitempty"`
}

func resolveLinkedBuildingKey(linkedID *uint, nodeKeyByID map[uint]string) string {
	if linkedID == nil || *linkedID == 0 {
		return ""
	}
	if key, ok := nodeKeyByID[*linkedID]; ok {
		return key
	}
	return fmt.Sprintf("node:%d", *linkedID)
}

func canonicalOverrideJSON(ov Building3DOverride, nodeKeyByID map[uint]string) string {
	norm := normalizedBuilding3DOverride{
		ID:                strings.TrimSpace(ov.ID),
		Name:              strings.TrimSpace(ov.Name),
		ShortName:         strings.TrimSpace(ov.ShortName),
		CenterLat:         roundFloat(ov.CenterLat, 6),
		CenterLng:         roundFloat(ov.CenterLng, 6),
		WidthM:            roundFloat(ov.WidthM, 2),
		DepthM:            roundFloat(ov.DepthM, 2),
		AngleDeg:          roundFloat(ov.AngleDeg, 2),
		Height:            roundFloat(ov.Height, 2),
		BaseHeight:        roundFloat(ov.BaseHeight, 2),
		Color:             strings.ToLower(strings.TrimSpace(ov.Color)),
		Opacity:           roundFloatPtr(ov.Opacity, 2),
		Hidden:            ov.Hidden,
		IsBlank:           ov.IsBlank,
		LinkedBuildingKey: resolveLinkedBuildingKey(ov.LinkedNodeID, nodeKeyByID),
		ScaleX:            roundFloatPtr(ov.ScaleX, 2),
		ScaleY:            roundFloatPtr(ov.ScaleY, 2),
		PolygonRing:       normalizeRing6(ov.PolygonRing),
		GroupID:           strings.TrimSpace(ov.GroupID),
	}
	b, _ := json.Marshal(norm)
	return string(b)
}

func canonicalPartJSON(p Custom3DPart, nodeKeyByID map[uint]string) string {
	norm := normalizedCustom3DPart{
		ID:                strings.TrimSpace(p.ID),
		ParentID:          strings.TrimSpace(p.ParentID),
		Name:              strings.TrimSpace(p.Name),
		ShortName:         strings.TrimSpace(p.ShortName),
		IsWing:            p.IsWing,
		IsBlank:           p.IsBlank,
		CenterLat:         roundFloat(p.CenterLat, 6),
		CenterLng:         roundFloat(p.CenterLng, 6),
		WidthM:            roundFloat(p.WidthM, 2),
		DepthM:            roundFloat(p.DepthM, 2),
		AngleDeg:          roundFloat(p.AngleDeg, 2),
		Height:            roundFloat(p.Height, 2),
		BaseHeight:        roundFloat(p.BaseHeight, 2),
		Color:             strings.ToLower(strings.TrimSpace(p.Color)),
		Opacity:           roundFloatPtr(p.Opacity, 2),
		LinkedBuildingKey: resolveLinkedBuildingKey(p.LinkedNodeID, nodeKeyByID),
		PolygonRing:       normalizeRing6(p.PolygonRing),
		GroupID:           strings.TrimSpace(p.GroupID),
	}
	b, _ := json.Marshal(norm)
	return string(b)
}

func canonicalElementJSON(el CustomMapElement) string {
	norm := normalizedCustomMapElement{
		ID:          strings.TrimSpace(el.ID),
		Kind:        strings.ToLower(strings.TrimSpace(el.Kind)),
		Name:        strings.TrimSpace(el.Name),
		CenterLat:   roundFloat(el.CenterLat, 6),
		CenterLng:   roundFloat(el.CenterLng, 6),
		WidthM:      roundFloat(el.WidthM, 2),
		DepthM:      roundFloat(el.DepthM, 2),
		AngleDeg:    roundFloat(el.AngleDeg, 2),
		RadiusM:     roundFloat(el.RadiusM, 2),
		Height:      roundFloat(el.Height, 2),
		BaseHeight:  roundFloat(el.BaseHeight, 2),
		Color:       strings.ToLower(strings.TrimSpace(el.Color)),
		PolygonRing: normalizeRing6(el.PolygonRing),
		GroupID:     strings.TrimSpace(el.GroupID),
	}
	b, _ := json.Marshal(norm)
	return string(b)
}

func canonicalGroupJSON(g Map3DGroup, nodeKeyByID map[uint]string) string {
	norm := normalizedMap3DGroup{
		ID:                strings.TrimSpace(g.ID),
		Name:              strings.TrimSpace(g.Name),
		LinkedBuildingKey: resolveLinkedBuildingKey(g.LinkedNodeID, nodeKeyByID),
		Hidden:            g.Hidden,
		Locked:            g.Locked,
		AngleDeg:          roundFloatPtr(g.AngleDeg, 2),
		Notes:             strings.TrimSpace(g.Notes),
	}
	b, _ := json.Marshal(norm)
	return string(b)
}

func canonicalWalkwayJSON(wl WalkwayLineOverride) string {
	norm := normalizedWalkwayLine{
		ID:          strings.TrimSpace(wl.ID),
		Name:        strings.TrimSpace(wl.Name),
		WidthM:      roundFloat(wl.WidthM, 2),
		Coordinates: normalizeRing6(wl.Coordinates),
	}
	b, _ := json.Marshal(norm)
	return string(b)
}

type keyedCanonicalItem struct {
	id  string
	sig string
}

// countKeyedSliceDiff compares two order-independent slices of items (each with an ID and
// canonical signature) using multiset elimination first, then pairing unmatched items by ID
// so modifying an item counts as 1 change rather than 2, and slice ordering never causes false positives.
func countKeyedSliceDiff(oldItems, newItems []keyedCanonicalItem) int {
	oldSigCounts := make(map[string]int, len(oldItems))
	oldSigToID := make(map[string]string, len(oldItems))
	for _, it := range oldItems {
		oldSigCounts[it.sig]++
		oldSigToID[it.sig] = it.id
	}

	unmatchedNewByID := make(map[string]int)
	for _, it := range newItems {
		if oldSigCounts[it.sig] > 0 {
			oldSigCounts[it.sig]--
			continue
		}
		unmatchedNewByID[it.id]++
	}

	unmatchedOldByID := make(map[string]int)
	for sig, count := range oldSigCounts {
		if count <= 0 {
			continue
		}
		unmatchedOldByID[oldSigToID[sig]] += count
	}

	allIDs := make(map[string]struct{}, len(unmatchedOldByID)+len(unmatchedNewByID))
	for id := range unmatchedOldByID {
		allIDs[id] = struct{}{}
	}
	for id := range unmatchedNewByID {
		allIDs[id] = struct{}{}
	}

	changed := 0
	for id := range allIDs {
		oc := unmatchedOldByID[id]
		nc := unmatchedNewByID[id]
		if id != "" {
			if oc > nc {
				changed += oc
			} else {
				changed += nc
			}
		} else {
			changed += oc + nc
		}
	}
	return changed
}

func countStringSetSymmetricDiff(a, b []string) int {
	normA := normalizeUniqueSortedStrings(a)
	normB := normalizeUniqueSortedStrings(b)
	setA := make(map[string]struct{}, len(normA))
	for _, s := range normA {
		setA[s] = struct{}{}
	}
	setB := make(map[string]struct{}, len(normB))
	for _, s := range normB {
		setB[s] = struct{}{}
	}
	diff := 0
	for s := range setA {
		if _, ok := setB[s]; !ok {
			diff++
		}
	}
	for s := range setB {
		if _, ok := setA[s]; !ok {
			diff++
		}
	}
	return diff
}

func compareMap3DPayloads(
	oldPayload, newPayload Map3DOverridesPayload,
	oldNodeKeyByID, newNodeKeyByID map[uint]string,
) (overridesChanged, partsChanged, elementsChanged, walkwaysChanged int) {
	// 1. Overrides map (order-independent)
	allOverrideKeys := make(map[string]struct{}, len(oldPayload.Overrides)+len(newPayload.Overrides))
	for k := range oldPayload.Overrides {
		allOverrideKeys[k] = struct{}{}
	}
	for k := range newPayload.Overrides {
		allOverrideKeys[k] = struct{}{}
	}
	for k := range allOverrideKeys {
		ovOld, hasOld := oldPayload.Overrides[k]
		ovNew, hasNew := newPayload.Overrides[k]
		if hasOld != hasNew {
			overridesChanged++
			continue
		}
		if canonicalOverrideJSON(ovOld, oldNodeKeyByID) != canonicalOverrideJSON(ovNew, newNodeKeyByID) {
			overridesChanged++
		}
	}

	// 2. CustomParts & Groups (order-independent)
	oldParts := make([]keyedCanonicalItem, len(oldPayload.CustomParts))
	for i, p := range oldPayload.CustomParts {
		oldParts[i] = keyedCanonicalItem{id: strings.TrimSpace(p.ID), sig: canonicalPartJSON(p, oldNodeKeyByID)}
	}
	newParts := make([]keyedCanonicalItem, len(newPayload.CustomParts))
	for i, p := range newPayload.CustomParts {
		newParts[i] = keyedCanonicalItem{id: strings.TrimSpace(p.ID), sig: canonicalPartJSON(p, newNodeKeyByID)}
	}
	oldGroups := make([]keyedCanonicalItem, len(oldPayload.Groups))
	for i, g := range oldPayload.Groups {
		oldGroups[i] = keyedCanonicalItem{id: strings.TrimSpace(g.ID), sig: canonicalGroupJSON(g, oldNodeKeyByID)}
	}
	newGroups := make([]keyedCanonicalItem, len(newPayload.Groups))
	for i, g := range newPayload.Groups {
		newGroups[i] = keyedCanonicalItem{id: strings.TrimSpace(g.ID), sig: canonicalGroupJSON(g, newNodeKeyByID)}
	}
	partsChanged = countKeyedSliceDiff(oldParts, newParts) + countKeyedSliceDiff(oldGroups, newGroups)

	// 3. CustomElements + HiddenElementIDs (order-independent)
	oldEls := make([]keyedCanonicalItem, len(oldPayload.CustomElements))
	for i, el := range oldPayload.CustomElements {
		oldEls[i] = keyedCanonicalItem{id: strings.TrimSpace(el.ID), sig: canonicalElementJSON(el)}
	}
	newEls := make([]keyedCanonicalItem, len(newPayload.CustomElements))
	for i, el := range newPayload.CustomElements {
		newEls[i] = keyedCanonicalItem{id: strings.TrimSpace(el.ID), sig: canonicalElementJSON(el)}
	}
	elementsChanged = countKeyedSliceDiff(oldEls, newEls) +
		countStringSetSymmetricDiff(oldPayload.HiddenElementIDs, newPayload.HiddenElementIDs)

	// 4. WalkwayLines + HiddenWalkwayLineIDs (order-independent)
	oldWalkways := make([]keyedCanonicalItem, len(oldPayload.WalkwayLines))
	for i, wl := range oldPayload.WalkwayLines {
		oldWalkways[i] = keyedCanonicalItem{id: strings.TrimSpace(wl.ID), sig: canonicalWalkwayJSON(wl)}
	}
	newWalkways := make([]keyedCanonicalItem, len(newPayload.WalkwayLines))
	for i, wl := range newPayload.WalkwayLines {
		newWalkways[i] = keyedCanonicalItem{id: strings.TrimSpace(wl.ID), sig: canonicalWalkwayJSON(wl)}
	}
	walkwaysChanged = countKeyedSliceDiff(oldWalkways, newWalkways) +
		countStringSetSymmetricDiff(oldPayload.HiddenWalkwayLineIDs, newPayload.HiddenWalkwayLineIDs)

	return overridesChanged, partsChanged, elementsChanged, walkwaysChanged
}

// map3DPayloadsEqual checks whether two 3D payloads are semantically identical
// after coordinate/height rounding and order-independent normalization.
func map3DPayloadsEqual(a, b Map3DOverridesPayload, nodeKeyByID map[uint]string) bool {
	ov, parts, els, walkways := compareMap3DPayloads(a, b, nodeKeyByID, nodeKeyByID)
	return ov == 0 && parts == 0 && els == 0 && walkways == 0 && countRoadChanges(a, b) == 0
}

func buildVersionDiffSummaryText(diff MapVersionDiffResult) string {
	sections := make([]string, 0, 4)

	if diff.BuildingsAdded > 0 || diff.BuildingsModified > 0 || diff.BuildingsRemoved > 0 {
		sub := make([]string, 0, 3)
		if diff.BuildingsAdded > 0 {
			sub = append(sub, fmt.Sprintf("+%d", diff.BuildingsAdded))
		}
		if diff.BuildingsModified > 0 {
			sub = append(sub, fmt.Sprintf("แก้ไข %d", diff.BuildingsModified))
		}
		if diff.BuildingsRemoved > 0 {
			sub = append(sub, fmt.Sprintf("-%d", diff.BuildingsRemoved))
		}
		sections = append(sections, fmt.Sprintf("อาคาร (%s)", strings.Join(sub, ", ")))
	}

	if diff.WaypointsAdded > 0 || diff.WaypointsRemoved > 0 {
		sub := make([]string, 0, 2)
		if diff.WaypointsAdded > 0 {
			sub = append(sub, fmt.Sprintf("+%d", diff.WaypointsAdded))
		}
		if diff.WaypointsRemoved > 0 {
			sub = append(sub, fmt.Sprintf("-%d", diff.WaypointsRemoved))
		}
		sections = append(sections, fmt.Sprintf("จุดทางเดิน (%s)", strings.Join(sub, ", ")))
	}

	if diff.EdgesAdded > 0 || diff.EdgesRemoved > 0 {
		sub := make([]string, 0, 2)
		if diff.EdgesAdded > 0 {
			sub = append(sub, fmt.Sprintf("+%d", diff.EdgesAdded))
		}
		if diff.EdgesRemoved > 0 {
			sub = append(sub, fmt.Sprintf("-%d", diff.EdgesRemoved))
		}
		sections = append(sections, fmt.Sprintf("เส้นทางเดิน (%s)", strings.Join(sub, ", ")))
	}

	if diff.DepartmentsAdded > 0 || diff.DepartmentsRemoved > 0 {
		sub := make([]string, 0, 2)
		if diff.DepartmentsAdded > 0 {
			sub = append(sub, fmt.Sprintf("+%d", diff.DepartmentsAdded))
		}
		if diff.DepartmentsRemoved > 0 {
			sub = append(sub, fmt.Sprintf("-%d", diff.DepartmentsRemoved))
		}
		sections = append(sections, fmt.Sprintf("แผนก/คลินิก (%s)", strings.Join(sub, ", ")))
	}

	model3DTotal := diff.Model3DOverridesChange + diff.Model3DPartsChange + diff.Model3DElementsChange + diff.Model3DWalkwaysChange + diff.Model3DRoadsChange
	if model3DTotal > 0 {
		sections = append(sections, fmt.Sprintf("โมเดล 3D (%d รายการ)", model3DTotal))
	}

	return strings.Join(sections, " · ")
}

// compareMapVersionSnapshots is a pure in-memory comparison function (backward-compatible wrapper
// that omits departments; use compareMapVersionSnapshotsWithDepartments when departments are loaded).
func compareMapVersionSnapshots(
	oldNodes, newNodes []models.MapNode,
	oldEdges, newEdges []models.MapEdge,
	old3D, new3D Map3DOverridesPayload,
) MapVersionDiffResult {
	return compareMapVersionSnapshotsWithDepartments(oldNodes, newNodes, oldEdges, newEdges, nil, nil, old3D, new3D)
}

// compareMapVersionSnapshotsWithDepartments compares nodes (including keywords), edges, departments,
// and 3D overrides between two map versions independent of DB IDs and slice ordering.
func compareMapVersionSnapshotsWithDepartments(
	oldNodes, newNodes []models.MapNode,
	oldEdges, newEdges []models.MapEdge,
	oldDepts, newDepts []models.Department,
	old3D, new3D Map3DOverridesPayload,
) MapVersionDiffResult {
	oldNodeMap := make(map[uint]models.MapNode, len(oldNodes))
	for _, n := range oldNodes {
		oldNodeMap[n.ID] = n
	}
	newNodeMap := make(map[uint]models.MapNode, len(newNodes))
	for _, n := range newNodes {
		newNodeMap[n.ID] = n
	}

	oldBKeys := buildNodeBuildingKeyMap(oldNodes)
	newBKeys := buildNodeBuildingKeyMap(newNodes)

	var res MapVersionDiffResult
	res.BuildingsAdded, res.BuildingsRemoved, res.BuildingsModified = compareBuildingNodes(oldNodes, newNodes)
	res.WaypointsAdded, res.WaypointsRemoved = compareWaypointNodes(oldNodes, newNodes, oldBKeys, newBKeys)
	res.EdgesAdded, res.EdgesRemoved = compareMapEdges(oldEdges, newEdges, oldNodeMap, newNodeMap)
	res.DepartmentsAdded, res.DepartmentsRemoved = compareDepartments(oldDepts, newDepts, oldBKeys, newBKeys)
	res.Model3DRoadsChange = countRoadChanges(old3D, new3D)
	res.Model3DOverridesChange, res.Model3DPartsChange, res.Model3DElementsChange, res.Model3DWalkwaysChange =
		compareMap3DPayloads(old3D, new3D, oldBKeys, newBKeys)

	res.HasChanges = res.BuildingsAdded > 0 ||
		res.BuildingsRemoved > 0 ||
		res.BuildingsModified > 0 ||
		res.WaypointsAdded > 0 ||
		res.WaypointsRemoved > 0 ||
		res.EdgesAdded > 0 ||
		res.EdgesRemoved > 0 ||
		res.DepartmentsAdded > 0 ||
		res.DepartmentsRemoved > 0 ||
		res.Model3DOverridesChange > 0 ||
		res.Model3DPartsChange > 0 ||
		res.Model3DElementsChange > 0 ||
		res.Model3DWalkwaysChange > 0 || res.Model3DRoadsChange > 0

	if res.HasChanges {
		res.SummaryText = buildVersionDiffSummaryText(res)
	}
	return res
}

func loadDepartmentsForNodesTx(db *gorm.DB, nodes []models.MapNode) ([]models.Department, error) {
	if db == nil || len(nodes) == 0 {
		return nil, nil
	}
	nodeIDs := make([]uint, 0, len(nodes))
	for _, n := range nodes {
		if n.ID > 0 {
			nodeIDs = append(nodeIDs, n.ID)
		}
	}
	if len(nodeIDs) == 0 {
		return nil, nil
	}
	var depts []models.Department
	if err := db.Where("node_id IN ?", nodeIDs).Order("id ASC").Find(&depts).Error; err != nil {
		return nil, err
	}
	return depts, nil
}

// compareMapVersions loads both versions from DB and 3D override files and computes their semantic diff.
func compareMapVersions(db *gorm.DB, oldVersionID, newVersionID uint) (MapVersionDiffResult, error) {
	if oldVersionID == 0 || newVersionID == 0 || oldVersionID == newVersionID {
		return MapVersionDiffResult{HasChanges: false}, nil
	}

	var oldNodes, newNodes []models.MapNode
	if err := db.Where("version_id = ?", oldVersionID).Find(&oldNodes).Error; err != nil {
		return MapVersionDiffResult{}, err
	}
	if err := db.Where("version_id = ?", newVersionID).Find(&newNodes).Error; err != nil {
		return MapVersionDiffResult{}, err
	}

	var oldEdges, newEdges []models.MapEdge
	if err := db.Where("version_id = ?", oldVersionID).Find(&oldEdges).Error; err != nil {
		return MapVersionDiffResult{}, err
	}
	if err := db.Where("version_id = ?", newVersionID).Find(&newEdges).Error; err != nil {
		return MapVersionDiffResult{}, err
	}

	oldDepts, err := loadDepartmentsForNodesTx(db, oldNodes)
	if err != nil {
		return MapVersionDiffResult{}, err
	}
	newDepts, err := loadDepartmentsForNodesTx(db, newNodes)
	if err != nil {
		return MapVersionDiffResult{}, err
	}

	map3DMu.RLock()
	old3D, old3DErr := readMap3DPayloadUnlocked(oldVersionID)
	new3D, new3DErr := readMap3DPayloadUnlocked(newVersionID)
	map3DMu.RUnlock()
	if old3DErr != nil {
		return MapVersionDiffResult{}, old3DErr
	}
	if new3DErr != nil {
		return MapVersionDiffResult{}, new3DErr
	}

	return compareMapVersionSnapshotsWithDepartments(oldNodes, newNodes, oldEdges, newEdges, oldDepts, newDepts, old3D, new3D), nil
}
