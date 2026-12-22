package handlers

import (
	"errors"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
	"hospital-nav-backend/services"
)

const (
	walkingSpeedMetersPerMin    = 65.0
	wheelchairSpeedMetersPerMin = 55.0

	snapTopKCandidates        = 8
	snapIndoorPenaltyM        = 15.0
	snapUpperFloorPenaltyM    = 25.0
	snapFallbackTargetPenalty = 50.0
	// snapScoreWeight weights off-path snap distance + floor/indoor/fallback penalties above
	// on-path walking cost so users are not routed diagonally across buildings/lawns to skip
	// a nearby walkway corner, while a significantly shorter total path still beats a detour.
	snapScoreWeight = 6.0
)

func parseBoolQuery(raw string) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "true", "1", "yes":
		return true
	default:
		return false
	}
}

// isUpperFloor reports whether a node's floor label indicates an upper/non-ground level.
// Ground-level values ("", "1", "0", "G", "GF", "FL1", "F1", "1F", "ชั้น 1", "ชั้น G", etc.)
// return false so ground-level nodes carrying an explicit floor label are not penalized.
func isUpperFloor(floor string) bool {
	normalized := strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(floor)), " "))
	switch normalized {
	case "", "1", "0", "g", "gf", "fl1", "fl.1", "fl 1", "f1", "1f", "ground",
		"ชั้น 1", "ชั้น1", "ชั้น g", "ชั้นg":
		return false
	default:
		return true
	}
}

func walkingSpeedForOptions(opts services.RoutingOptions) float64 {
	if opts.WheelchairOnly {
		return wheelchairSpeedMetersPerMin
	}
	return walkingSpeedMetersPerMin
}

func distanceMetersTangent(lat1, lng1, lat2, lng2 float64) float64 {
	const metersPerDegLat = 111320.0
	metersPerDegLng := metersPerDegLat * math.Cos(lat1*math.Pi/180.0)
	if metersPerDegLng < 1.0 {
		metersPerDegLng = 1.0
	}
	dx := (lng2 - lng1) * metersPerDegLng
	dy := (lat2 - lat1) * metersPerDegLat
	return math.Hypot(dx, dy)
}

type RouteEdgeSummary struct {
	ID                   uint    `json:"id"`
	FromNode             uint    `json:"from_node"`
	ToNode               uint    `json:"to_node"`
	DistanceM            float64 `json:"distance_m"`
	Instruction          string  `json:"instruction"`
	IsWheelchairFriendly bool    `json:"is_wheelchair_friendly"`
	IsCovered            bool    `json:"is_covered"`
	IsIndoorPassthrough  bool    `json:"is_indoor_passthrough"`
}

type ClosedEdgeNotice struct {
	ID            uint   `json:"id"`
	FromNode      uint   `json:"from_node"`
	ToNode        uint   `json:"to_node"`
	ClosureReason string `json:"closure_reason"`
}

type RouteNodeSummary struct {
	ID             uint    `json:"id"`
	Name           string  `json:"name"`
	Lat            float64 `json:"lat"`
	Lng            float64 `json:"lng"`
	IsBuilding     bool    `json:"is_building"`
	NodeType       string  `json:"node_type"`
	Floor          string  `json:"floor"`
	BuildingNodeID *uint   `json:"building_node_id"`
}

type SnappedStartInfo struct {
	Lat               float64 `json:"lat"`
	Lng               float64 `json:"lng"`
	UserLat           float64 `json:"user_lat"`
	UserLng           float64 `json:"user_lng"`
	DistanceFromUserM float64 `json:"distance_from_user_m"`
	EdgeID            uint    `json:"edge_id"`
	IsOffPath         bool    `json:"is_off_path"`
}

// projectPointToSegmentMeters projects point (pLat, pLng) orthogonally onto segment A->B
// using a local tangent-plane metric approximation around (pLat, pLng).
func projectPointToSegmentMeters(
	pLat, pLng, aLat, aLng, bLat, bLng float64,
) (snapLat, snapLng, distFromUserM, distToAM, distToBM float64) {
	const metersPerDegLat = 111320.0
	metersPerDegLng := metersPerDegLat * math.Cos(pLat*math.Pi/180.0)
	if metersPerDegLng < 1.0 {
		metersPerDegLng = 1.0
	}

	ax := (aLng - pLng) * metersPerDegLng
	ay := (aLat - pLat) * metersPerDegLat
	bx := (bLng - pLng) * metersPerDegLng
	by := (bLat - pLat) * metersPerDegLat

	abx := bx - ax
	aby := by - ay
	lenSq := abx*abx + aby*aby

	t := 0.0
	if lenSq > 1e-9 {
		t = ((-ax)*abx + (-ay)*aby) / lenSq
		if t < 0 {
			t = 0
		} else if t > 1 {
			t = 1
		}
	}

	sx := ax + t*abx
	sy := ay + t*aby

	snapLat = aLat + t*(bLat-aLat)
	snapLng = aLng + t*(bLng-aLng)
	distFromUserM = math.Hypot(sx, sy)
	distToAM = math.Hypot(sx-ax, sy-ay)
	distToBM = math.Hypot(sx-bx, sy-by)
	return
}

func makeUndirectedEdgeKey(a, b uint) [2]uint {
	if a < b {
		return [2]uint{a, b}
	}
	return [2]uint{b, a}
}

// filterEffectiveActiveEdges applies smart corridor-safe closure filtering for temporarily
// disabled buildings (is_active = false) without mutating manually closed map_edges:
//   - Always excludes edges where edge.IsActive == false.
//   - Excludes any edge connected directly to a disabled Green building node (legacy direct link).
//   - Excludes any dead-end arrival spur edge (active degree <= 1) attached to a disabled Orange
//     building_entrance node.
//   - PRESERVES pass-through corridor edges (active degree >= 2) through mid-corridor Orange nodes
//     so patients can still walk past a closed building to reach other active buildings.
func filterEffectiveActiveEdges(
	allEdges []models.MapEdge,
	allNodes []models.MapNode,
) ([]models.MapEdge, map[uint]bool) {
	disabledBuildingIDs := make(map[uint]bool)
	for _, n := range allNodes {
		if n.IsBuilding && !n.IsActive {
			disabledBuildingIDs[n.ID] = true
		}
	}

	disabledArrivalIDs := make(map[uint]bool)
	for _, n := range allNodes {
		if !n.IsBuilding && n.NodeType == "building_entrance" {
			if !n.IsActive || (n.BuildingNodeID != nil && disabledBuildingIDs[*n.BuildingNodeID]) {
				disabledArrivalIDs[n.ID] = true
			}
		}
	}

	activeDegree := make(map[uint]int)
	for _, e := range allEdges {
		if !e.IsActive {
			continue
		}
		// Exclude edges connected to inactive buildings so dead-end Orange arrival points
		// linked only to a walkway + their closed building get degree 1 and are pruned.
		if disabledBuildingIDs[e.FromNode] || disabledBuildingIDs[e.ToNode] {
			continue
		}
		activeDegree[e.FromNode]++
		activeDegree[e.ToNode]++
	}

	effective := make([]models.MapEdge, 0, len(allEdges))
	connectedNodeSet := make(map[uint]bool)
	for _, e := range allEdges {
		if !e.IsActive {
			continue
		}
		// Direct legacy edge to a closed Green building center -> auto-disabled
		if disabledBuildingIDs[e.FromNode] || disabledBuildingIDs[e.ToNode] {
			continue
		}
		// Dead-end arrival spur (degree <= 1) to a disabled Orange arrival point -> auto-disabled
		if (disabledArrivalIDs[e.FromNode] && activeDegree[e.FromNode] <= 1) ||
			(disabledArrivalIDs[e.ToNode] && activeDegree[e.ToNode] <= 1) {
			continue
		}
		effective = append(effective, e)
		connectedNodeSet[e.FromNode] = true
		connectedNodeSet[e.ToNode] = true
	}
	return effective, connectedNodeSet
}

// resolveBuildingArrivalCandidates returns active, connected Orange arrival points
// (node_type == "building_entrance" && building_node_id == node.ID) when the
// given node is an active Green building center. If none exist or none are connected
// to active edges, it returns an empty slice so callers can fall back cleanly
// to the Green building node itself.
func resolveBuildingArrivalCandidates(
	node models.MapNode,
	entranceNodes []models.MapNode,
	connectedNodeSet map[uint]bool,
) []uint {
	if !node.IsBuilding || !node.IsActive {
		return nil
	}
	candidates := make([]uint, 0, 2)
	for _, n := range entranceNodes {
		if n.IsBuilding || !n.IsActive || n.NodeType != "building_entrance" || n.BuildingNodeID == nil {
			continue
		}
		if *n.BuildingNodeID != node.ID {
			continue
		}
		if connectedNodeSet[n.ID] {
			candidates = append(candidates, n.ID)
		}
	}
	sort.Slice(candidates, func(i, j int) bool { return candidates[i] < candidates[j] })
	return candidates
}

// findShortestPathToCandidates evaluates Dijkstra from startID to every target
// candidate and returns the shortest reachable path.
func findShortestPathToCandidates(
	activeEdges []models.MapEdge,
	startID uint,
	targetCandidates []uint,
) ([]uint, float64, bool) {
	path, dist, _, ok := findShortestPathToCandidatesWithOptions(activeEdges, startID, targetCandidates, services.RoutingOptions{})
	return path, dist, ok
}

func findShortestPathToCandidatesWithOptions(
	activeEdges []models.MapEdge,
	startID uint,
	targetCandidates []uint,
	opts services.RoutingOptions,
) ([]uint, float64, float64, bool) {
	return services.FindShortestPathToAny(activeEdges, startID, targetCandidates, opts)
}

// findShortestPathWithArrivalFallback resolves routes preferring Orange arrival
// points for building origins/destinations, and falls back smoothly to Green
// building nodes when no Orange arrival point exists or is reachable.
func findShortestPathWithArrivalFallback(
	activeEdges []models.MapEdge,
	startNode models.MapNode,
	targetNode models.MapNode,
	entranceNodes []models.MapNode,
	connectedNodeSet map[uint]bool,
) ([]uint, float64, bool) {
	return findShortestPathWithArrivalFallbackWithOptions(
		activeEdges,
		startNode,
		targetNode,
		entranceNodes,
		connectedNodeSet,
		services.RoutingOptions{},
	)
}

func findShortestPathWithArrivalFallbackWithOptions(
	activeEdges []models.MapEdge,
	startNode models.MapNode,
	targetNode models.MapNode,
	entranceNodes []models.MapNode,
	connectedNodeSet map[uint]bool,
	opts services.RoutingOptions,
) ([]uint, float64, bool) {
	startArrivals := resolveBuildingArrivalCandidates(startNode, entranceNodes, connectedNodeSet)
	targetArrivals := resolveBuildingArrivalCandidates(targetNode, entranceNodes, connectedNodeSet)

	startPrimary := startArrivals
	if len(startPrimary) == 0 {
		startPrimary = []uint{startNode.ID}
	}
	targetPrimary := targetArrivals
	if len(targetPrimary) == 0 {
		targetPrimary = []uint{targetNode.ID}
	}

	var bestPath []uint
	bestDist := math.Inf(1)
	bestCost := math.Inf(1)
	foundAny := false

	for _, sID := range startPrimary {
		path, dist, cost, ok := findShortestPathToCandidatesWithOptions(activeEdges, sID, targetPrimary, opts)
		if ok && (!foundAny || cost < bestCost || (cost == bestCost && dist < bestDist)) {
			bestPath = path
			bestDist = dist
			bestCost = cost
			foundAny = true
		}
	}
	if foundAny {
		return bestPath, bestDist, true
	}

	// Backward-compatible fallback: if Orange arrival points existed on a disconnected
	// sub-graph, try routing directly to/from the Green building center(s).
	if len(startArrivals) > 0 || len(targetArrivals) > 0 {
		return services.FindShortestPathWithOptions(activeEdges, startNode.ID, targetNode.ID, opts)
	}
	return nil, 0, false
}

// findShortestPathFromGraphNodeToTarget routes from a concrete graph node (e.g. snapped
// walkway endpoint or nearest node) to targetNode, preferring targetNode's
// connected Orange arrival points and falling back to targetNode.ID if needed.
func findShortestPathFromGraphNodeToTarget(
	activeEdges []models.MapEdge,
	startNodeID uint,
	targetNode models.MapNode,
	targetArrivals []uint,
) ([]uint, float64, bool) {
	path, dist, _, ok := findShortestPathFromGraphNodeToTargetWithOptions(
		activeEdges,
		startNodeID,
		targetNode,
		targetArrivals,
		services.RoutingOptions{},
	)
	return path, dist, ok
}

func findShortestPathFromGraphNodeToTargetWithOptions(
	activeEdges []models.MapEdge,
	startNodeID uint,
	targetNode models.MapNode,
	targetArrivals []uint,
	opts services.RoutingOptions,
) ([]uint, float64, float64, bool) {
	if len(targetArrivals) > 0 {
		if path, dist, cost, ok := findShortestPathToCandidatesWithOptions(activeEdges, startNodeID, targetArrivals, opts); ok {
			return path, dist, cost, true
		}
	}
	return services.FindShortestPathToAny(activeEdges, startNodeID, []uint{targetNode.ID}, opts)
}

type snapEdgeCandidate struct {
	Edge           models.MapEdge
	SnapLat        float64
	SnapLng        float64
	DistFromUserM  float64
	DistToAM       float64
	DistToBM       float64
	Score          float64
	ReachesPrimary bool
}

type snapEdgeSelection struct {
	StartNode        models.MapNode
	Edge             models.MapEdge
	SnapLat          float64
	SnapLng          float64
	DistFromUserM    float64
	SnapDistToStartM float64
	Path             []uint
	TotalDistanceM   float64
}

// rankReachableSnapEdgeCandidates filters activeEdges to allowed edges that can actually
// reach the destination and ranks them by point-to-segment distance plus preference penalties
// that favor ground-level outdoor walkways over indoor passthrough or upper-floor segments.
func rankReachableSnapEdgeCandidates(
	lat, lng float64,
	activeEdges []models.MapEdge,
	nodeMap map[uint]models.MapNode,
	reachablePrimary map[uint]bool,
	reachableFallback map[uint]bool,
	opts services.RoutingOptions,
) []snapEdgeCandidate {
	candidates := make([]snapEdgeCandidate, 0, len(activeEdges))
	hasPrimaryReachable := len(reachablePrimary) > 0

	for _, edge := range activeEdges {
		if !services.IsEdgeAllowed(edge, opts) {
			continue
		}
		a, okA := nodeMap[edge.FromNode]
		b, okB := nodeMap[edge.ToNode]
		if !okA || !okB {
			continue
		}

		reachesPrimary := reachablePrimary[edge.FromNode] || reachablePrimary[edge.ToNode]
		reachesFallback := reachableFallback[edge.FromNode] || reachableFallback[edge.ToNode]
		if !reachesPrimary && !reachesFallback {
			continue
		}

		sLat, sLng, dUser, dA, dB := projectPointToSegmentMeters(lat, lng, a.Lat, a.Lng, b.Lat, b.Lng)

		penalty := 0.0
		if isUpperFloor(a.Floor) || isUpperFloor(b.Floor) {
			penalty += snapUpperFloorPenaltyM
		} else if edge.IsIndoorPassthrough || a.NodeType == "indoor_walkway" || b.NodeType == "indoor_walkway" {
			penalty += snapIndoorPenaltyM
		}
		if hasPrimaryReachable && !reachesPrimary {
			penalty += snapFallbackTargetPenalty
		}

		candidates = append(candidates, snapEdgeCandidate{
			Edge:           edge,
			SnapLat:        sLat,
			SnapLng:        sLng,
			DistFromUserM:  dUser,
			DistToAM:       dA,
			DistToBM:       dB,
			Score:          dUser + penalty,
			ReachesPrimary: reachesPrimary,
		})
	}

	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].Score != candidates[j].Score {
			return candidates[i].Score < candidates[j].Score
		}
		if candidates[i].DistFromUserM != candidates[j].DistFromUserM {
			return candidates[i].DistFromUserM < candidates[j].DistFromUserM
		}
		return candidates[i].Edge.ID < candidates[j].Edge.ID
	})

	return candidates
}

// selectReachableSnapEdge evaluates the Top-K ranked reachable candidate edges and returns
// the best snapped start and verified path to targetNode.
func selectReachableSnapEdge(
	lat, lng float64,
	activeEdges []models.MapEdge,
	nodeMap map[uint]models.MapNode,
	targetNode models.MapNode,
	targetArrivals []uint,
	reachablePrimary map[uint]bool,
	reachableFallback map[uint]bool,
	opts services.RoutingOptions,
) (*snapEdgeSelection, bool) {
	candidates := rankReachableSnapEdgeCandidates(
		lat, lng, activeEdges, nodeMap, reachablePrimary, reachableFallback, opts,
	)
	limit := len(candidates)
	if limit > snapTopKCandidates {
		limit = snapTopKCandidates
	}

	var bestSelection *snapEdgeSelection
	bestEffectiveTotal := math.Inf(1)
	bestDistFromUser := math.Inf(1)

	consider := func(sel snapEdgeSelection, effectiveTotal float64) {
		if bestSelection == nil ||
			effectiveTotal < bestEffectiveTotal ||
			(effectiveTotal == bestEffectiveTotal && sel.DistFromUserM < bestDistFromUser) ||
			(effectiveTotal == bestEffectiveTotal && sel.DistFromUserM == bestDistFromUser && sel.Edge.ID < bestSelection.Edge.ID) {
			copied := sel
			bestSelection = &copied
			bestEffectiveTotal = effectiveTotal
			bestDistFromUser = sel.DistFromUserM
		}
	}

	for i := 0; i < limit; i++ {
		cand := candidates[i]
		pathA, distA, costA, okA := findShortestPathFromGraphNodeToTargetWithOptions(
			activeEdges, cand.Edge.FromNode, targetNode, targetArrivals, opts,
		)
		pathB, distB, costB, okB := findShortestPathFromGraphNodeToTargetWithOptions(
			activeEdges, cand.Edge.ToNode, targetNode, targetArrivals, opts,
		)

		edgeFactor := 1.0
		if opts.PreferCovered && cand.Edge.IsCovered {
			edgeFactor = services.CoveredWalkwayFactor
		}
		// cand.Score = DistFromUserM + upper-floor/indoor/fallback penalty. Weighting it by
		// snapScoreWeight preserves nearest-walkway & ground-outdoor preference (avoiding
		// corner-cutting via triangle inequality) while letting a much shorter total route win.
		snapWeighted := cand.Score * snapScoreWeight
		totalCostA := snapWeighted + cand.DistToAM*edgeFactor + costA
		totalCostB := snapWeighted + cand.DistToBM*edgeFactor + costB

		if okA && (!okB || totalCostA <= totalCostB) {
			consider(snapEdgeSelection{
				StartNode:        nodeMap[cand.Edge.FromNode],
				Edge:             cand.Edge,
				SnapLat:          cand.SnapLat,
				SnapLng:          cand.SnapLng,
				DistFromUserM:    cand.DistFromUserM,
				SnapDistToStartM: cand.DistToAM,
				Path:             pathA,
				TotalDistanceM:   distA,
			}, totalCostA)
		} else if okB {
			consider(snapEdgeSelection{
				StartNode:        nodeMap[cand.Edge.ToNode],
				Edge:             cand.Edge,
				SnapLat:          cand.SnapLat,
				SnapLng:          cand.SnapLng,
				DistFromUserM:    cand.DistFromUserM,
				SnapDistToStartM: cand.DistToBM,
				Path:             pathB,
				TotalDistanceM:   distB,
			}, totalCostB)
		}
	}

	if bestSelection != nil {
		return bestSelection, true
	}
	return nil, false
}

// findNearestReachableNode finds the closest node to (lat, lng) that can actually reach
// the destination, preferring ground-level outdoor nodes over indoor/upper-floor nodes so
// a disconnected island node 2m closer never shadows a reachable walkway 5m away.
func findNearestReachableNode(
	lat, lng float64,
	nodes []models.MapNode,
	reachablePrimary map[uint]bool,
	reachableFallback map[uint]bool,
) (models.MapNode, bool) {
	var bestNode models.MapNode
	bestScore := math.Inf(1)
	bestDist := math.Inf(1)
	found := false
	hasPrimaryReachable := len(reachablePrimary) > 0

	for _, n := range nodes {
		reachesPrimary := reachablePrimary[n.ID]
		reachesFallback := reachableFallback[n.ID]
		if !reachesPrimary && !reachesFallback {
			continue
		}

		d := distanceMetersTangent(lat, lng, n.Lat, n.Lng)
		penalty := 0.0
		if isUpperFloor(n.Floor) {
			penalty += snapUpperFloorPenaltyM
		} else if n.NodeType == "indoor_walkway" {
			penalty += snapIndoorPenaltyM
		}
		if hasPrimaryReachable && !reachesPrimary {
			penalty += snapFallbackTargetPenalty
		}

		score := d + penalty
		if !found || score < bestScore || (score == bestScore && d < bestDist) || (score == bestScore && d == bestDist && n.ID < bestNode.ID) {
			bestNode = n
			bestScore = score
			bestDist = d
			found = true
		}
	}

	return bestNode, found
}

// GetRoute calculates the shortest walking route from the user's current GPS position
// (or an explicit start_node_id from a QR code) to target_node_id.
// Query params: target_node_id, and either start_node_id or (lat, lng)
func GetRoute(c *gin.Context) {
	latStr := c.Query("lat")
	lngStr := c.Query("lng")
	startIDStr := c.Query("start_node_id")
	targetIDStr := c.Query("target_node_id")

	if targetIDStr == "" || (startIDStr == "" && (latStr == "" || lngStr == "")) {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Query parameter target_node_id and either start_node_id or (lat, lng) are required",
		})
		return
	}

	targetNodeID64, err := strconv.ParseUint(targetIDStr, 10, 64)
	if err != nil || targetNodeID64 == 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid target_node_id parameter",
		})
		return
	}
	targetNodeID := uint(targetNodeID64)

	// 0. Resolve active Live version (or admin ?preview_version_id=ID).
	versionID, verErr := ResolveRequestedVersionID(c, "preview_version_id", "version_id")
	if verErr != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": verErr.Error(),
		})
		return
	}

	// 1. Fetch the target building/node with its departments within the resolved version.
	// When querying LIVE, fall back to node_id_aliases so historical/shared links stay valid across publishes.
	var targetNode models.MapNode
	targetErr := config.DB.Preload("Departments", func(db *gorm.DB) *gorm.DB {
		return db.Order("floor ASC, name ASC")
	}).Where("id = ? AND version_id = ?", targetNodeID, versionID).First(&targetNode).Error
	if errors.Is(targetErr, gorm.ErrRecordNotFound) {
		if resolvedID, ok := ResolveNodeAliasForLiveVersion(config.DB, targetNodeID, versionID); ok {
			targetErr = config.DB.Preload("Departments", func(db *gorm.DB) *gorm.DB {
				return db.Order("floor ASC, name ASC")
			}).Where("id = ? AND version_id = ?", resolvedID, versionID).First(&targetNode).Error
		}
	}
	if targetErr != nil {
		if errors.Is(targetErr, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "ไม่พบอาคารหรือจุดปลายทางที่ระบุในระบบ",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to fetch target building",
		})
		return
	}

	// Reject routing to a temporarily closed building or inactive node
	if !targetNode.IsActive {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "อาคารนี้ปิดใช้งานชั่วคราว ไม่สามารถนำทางได้",
		})
		return
	}

	// Optional routing preference flags (backward-compatible).
	routeOpts := services.RoutingOptions{
		WheelchairOnly: parseBoolQuery(c.Query("wheelchair")),
		PreferCovered:  parseBoolQuery(c.Query("prefer_covered")),
	}

	// 2. Load the cached immutable routing graph snapshot for this version.
	// This avoids repeated full-table map_edges/map_nodes queries on every /api/route call
	// and automatically filters closed buildings & dead-end spurs while keeping corridors open.
	snapshot, graphErr := getRouteGraphSnapshot(versionID)
	if graphErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to load routing graph",
		})
		return
	}

	routeOpts.NodeTypes = snapshot.NodeTypes
	activeEdges := snapshot.ActiveEdges
	connectedNodeSet := snapshot.ConnectedNodeSet
	closedNotices := snapshot.ClosedNotices
	entranceNodes := snapshot.EntranceNodes
	nodeLookup := snapshot.NodeByID
	targetArrivals := resolveBuildingArrivalCandidates(targetNode, entranceNodes, connectedNodeSet)

	// 3. Resolve starting point: explicit start_node_id (QR code) OR Reachable Top-K Snap-to-Graph from (lat, lng).
	var startNode models.MapNode
	var snappedStart *SnappedStartInfo
	var connectorPath [][2]float64
	var snappedEdge *models.MapEdge
	var snapDistToStartM float64

	var nodeIDs []uint
	var totalDistance float64
	var found bool

	if startIDStr != "" {
		startID64, err := strconv.ParseUint(startIDStr, 10, 64)
		if err != nil || startID64 == 0 {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Invalid start_node_id parameter",
			})
			return
		}
		startNodeID := uint(startID64)
		cachedStart, exists := nodeLookup[startNodeID]
		if !exists {
			if resolvedID, ok := ResolveNodeAliasForLiveVersion(config.DB, startNodeID, versionID); ok {
				cachedStart, exists = nodeLookup[resolvedID]
			}
		}
		if !exists {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "ไม่พบจุดเริ่มต้นที่ระบุในระบบ",
			})
			return
		}
		startNode = cachedStart
		if !startNode.IsActive {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "อาคารต้นทางปิดใช้งานชั่วคราว ไม่สามารถนำทางได้",
			})
			return
		}
		nodeIDs, totalDistance, found = findShortestPathWithArrivalFallbackWithOptions(
			activeEdges,
			startNode,
			targetNode,
			entranceNodes,
			connectedNodeSet,
			routeOpts,
		)
	} else {
		lat, err := strconv.ParseFloat(latStr, 64)
		if err != nil || math.IsNaN(lat) || math.IsInf(lat, 0) {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Invalid lat parameter",
			})
			return
		}

		lng, err := strconv.ParseFloat(lngStr, 64)
		if err != nil || math.IsNaN(lng) || math.IsInf(lng, 0) {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Invalid lng parameter",
			})
			return
		}

		if !validateCoordinates(lat, lng) {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Coordinates out of range: lat must be [-90, 90] and lng must be [-180, 180]",
			})
			return
		}

		// Precompute reverse-BFS reachability from candidate target arrival points and targetNode
		// over the filtered active graph so Snap-to-Graph and nearest-node fallback never get
		// trapped on a disconnected island or inaccessible segment.
		reachablePrimary := services.ComputeReachableNodes(activeEdges, targetArrivals, routeOpts)
		reachableFallback := services.ComputeReachableNodes(activeEdges, []uint{targetNode.ID}, routeOpts)

		// Reachable Top-K Point-to-Segment Snap-to-Graph: prefer ground-level outdoor walkways
		// over upper-floor or indoor passthrough segments when starting from raw GPS coordinates.
		if len(activeEdges) > 0 {
			if sel, ok := selectReachableSnapEdge(
				lat, lng,
				activeEdges,
				nodeLookup,
				targetNode,
				targetArrivals,
				reachablePrimary,
				reachableFallback,
				routeOpts,
			); ok {
				startNode = sel.StartNode
				nodeIDs = sel.Path
				totalDistance = sel.TotalDistanceM
				snapDistToStartM = sel.SnapDistToStartM
				found = true

				edgeCopy := sel.Edge
				snappedEdge = &edgeCopy
				roundedUserDist := math.Round(sel.DistFromUserM*10) / 10
				snappedStart = &SnappedStartInfo{
					Lat:               sel.SnapLat,
					Lng:               sel.SnapLng,
					UserLat:           lat,
					UserLng:           lng,
					DistanceFromUserM: roundedUserDist,
					EdgeID:            sel.Edge.ID,
					IsOffPath:         sel.DistFromUserM >= 8.0,
				}
				// Include segment distance from snap point to chosen endpoint (plus off-path walk if >= 5m)
				totalDistance += snapDistToStartM
				if sel.DistFromUserM >= 5.0 {
					connectorPath = [][2]float64{
						{lat, lng},
						{sel.SnapLat, sel.SnapLng},
					}
					totalDistance += sel.DistFromUserM
				}
			}
		}

		// Reachability-aware fallback to nearest node so a disconnected node 2m closer
		// never shadows a reachable walkway 5m away.
		if !found {
			if len(snapshot.AllNodes) == 0 {
				c.JSON(http.StatusNotFound, gin.H{
					"error": "ยังไม่มีข้อมูลจุดนำทางในแผนที่",
				})
				return
			}
			if nearestNode, ok := findNearestReachableNode(
				lat, lng, snapshot.AllNodes, reachablePrimary, reachableFallback,
			); ok {
				startNode = nearestNode
				nodeIDs, totalDistance, _, found = findShortestPathFromGraphNodeToTargetWithOptions(
					activeEdges, startNode.ID, targetNode, targetArrivals, routeOpts,
				)
			}
		}
	}

	// 4. Return descriptive error if no valid path exists.
	if !found || len(nodeIDs) == 0 {
		errMsg := "ไม่สามารถค้นหาเส้นทางไปยังปลายทางได้ เนื่องจากยังไม่มีเส้นทางเชื่อมถึงหรือเส้นทางปิดปรับปรุงชั่วคราว"
		if len(closedNotices) > 0 {
			reasons := make([]string, 0, len(closedNotices))
			seen := make(map[string]bool)
			for _, n := range closedNotices {
				if !seen[n.ClosureReason] {
					seen[n.ClosureReason] = true
					reasons = append(reasons, n.ClosureReason)
				}
			}
			errMsg = errMsg + " (" + strings.Join(reasons, ", ") + ")"
		}
		c.JSON(http.StatusNotFound, gin.H{
			"error":          errMsg,
			"closed_notices": closedNotices,
		})
		return
	}

	// 5. Collect traversed edge metadata (covered walkways, indoor passthrough, wheelchair accessibility).
	edgeByPair := make(map[[2]uint]models.MapEdge, len(activeEdges))
	for _, edge := range activeEdges {
		if !services.IsEdgeAllowed(edge, routeOpts) {
			continue
		}
		key := makeUndirectedEdgeKey(edge.FromNode, edge.ToNode)
		if existing, exists := edgeByPair[key]; !exists ||
			services.EffectiveEdgeWeight(edge, routeOpts) < services.EffectiveEdgeWeight(existing, routeOpts) {
			edgeByPair[key] = edge
		}
	}

	routeEdges := make([]RouteEdgeSummary, 0, max(0, len(nodeIDs)-1))
	isWheelchairFriendly := true
	hasCoveredWalkway := false
	hasIndoorPassthrough := false

	if snappedEdge != nil && snapDistToStartM > 1.5 {
		if !snappedEdge.IsWheelchairFriendly {
			isWheelchairFriendly = false
		}
		if snappedEdge.IsCovered {
			hasCoveredWalkway = true
		}
		if snappedEdge.IsIndoorPassthrough {
			hasIndoorPassthrough = true
		}
	}

	for i := 0; i < len(nodeIDs)-1; i++ {
		u := nodeIDs[i]
		v := nodeIDs[i+1]
		if edge, ok := edgeByPair[makeUndirectedEdgeKey(u, v)]; ok {
			if !edge.IsWheelchairFriendly {
				isWheelchairFriendly = false
			}
			if edge.IsCovered {
				hasCoveredWalkway = true
			}
			if edge.IsIndoorPassthrough {
				hasIndoorPassthrough = true
			}
			routeEdges = append(routeEdges, RouteEdgeSummary{
				ID:                   edge.ID,
				FromNode:             u,
				ToNode:               v,
				DistanceM:            math.Round(edge.DistanceM*100) / 100,
				Instruction:          edge.Instruction,
				IsWheelchairFriendly: edge.IsWheelchairFriendly,
				IsCovered:            edge.IsCovered,
				IsIndoorPassthrough:  edge.IsIndoorPassthrough,
			})
		}
	}

	// 6. Resolve node coordinates for all nodes in the path from the cached snapshot.
	pathCoords := make([][2]float64, 0, len(nodeIDs)+1)
	if snappedStart != nil && snapDistToStartM > 1.5 {
		pathCoords = append(pathCoords, [2]float64{snappedStart.Lat, snappedStart.Lng})
	}
	routeNodes := make([]RouteNodeSummary, 0, len(nodeIDs))
	for _, id := range nodeIDs {
		node, ok := nodeLookup[id]
		if !ok {
			continue
		}
		pathCoords = append(pathCoords, [2]float64{node.Lat, node.Lng})
		routeNodes = append(routeNodes, RouteNodeSummary{
			ID:             node.ID,
			Name:           node.Name,
			Lat:            node.Lat,
			Lng:            node.Lng,
			IsBuilding:     node.IsBuilding,
			NodeType:       node.NodeType,
			Floor:          node.Floor,
			BuildingNodeID: node.BuildingNodeID,
		})
	}

	roundedDistance := math.Round(totalDistance*100) / 100
	walkSpeed := walkingSpeedForOptions(routeOpts)
	estimatedWalkMin := math.Round((totalDistance/walkSpeed)*100) / 100

	// Determine the concrete arrival point (Orange arrival dot if routed via entrance, else targetNode).
	arrivalNode := targetNode
	if len(nodeIDs) > 0 {
		if lastNode, ok := nodeLookup[nodeIDs[len(nodeIDs)-1]]; ok {
			arrivalNode = lastNode
		}
	}

	resp := gin.H{
		"path":                   pathCoords,
		"route_nodes":            routeNodes,
		"total_distance_m":       roundedDistance,
		"estimated_walk_min":     estimatedWalkMin,
		"target_building":        targetNode,
		"target_building_id":     targetNode.ID,
		"arrival_node_id":        arrivalNode.ID,
		"arrival_lat":            arrivalNode.Lat,
		"arrival_lng":            arrivalNode.Lng,
		"start_node":             startNode,
		"is_wheelchair_friendly": isWheelchairFriendly,
		"has_covered_walkway":    hasCoveredWalkway,
		"has_indoor_passthrough": hasIndoorPassthrough,
		"route_edges":            routeEdges,
		"closed_notices":         closedNotices,
	}
	if snappedStart != nil {
		resp["snapped_start"] = snappedStart
	}
	if len(connectorPath) >= 2 {
		resp["connector_path"] = connectorPath
	}

	c.JSON(http.StatusOK, resp)
}
