package services

import (
	"math"
	"testing"

	"hospital-nav-backend/models"
)

func TestFindShortestPathWithWheelchairOnlySkipsInaccessibleEdgesAndStairs(t *testing.T) {
	edges := []models.MapEdge{
		// Shortest direct path 1 -> 2 -> 4 is NOT wheelchair friendly
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 10, IsActive: true, IsWheelchairFriendly: false},
		{ID: 2, FromNode: 2, ToNode: 4, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true},
		// Second path 1 -> 3 -> 4 passes through a "stairs" node even though edge flags are true
		{ID: 3, FromNode: 1, ToNode: 3, DistanceM: 15, IsActive: true, IsWheelchairFriendly: true},
		{ID: 4, FromNode: 3, ToNode: 4, DistanceM: 15, IsActive: true, IsWheelchairFriendly: true},
		// Accessible ramp path 1 -> 5 -> 4 (45m)
		{ID: 5, FromNode: 1, ToNode: 5, DistanceM: 20, IsActive: true, IsWheelchairFriendly: true},
		{ID: 6, FromNode: 5, ToNode: 4, DistanceM: 25, IsActive: true, IsWheelchairFriendly: true},
	}

	nodeTypes := map[uint]string{
		1: "junction",
		2: "junction",
		3: "stairs",
		4: "building_entrance",
		5: "junction",
	}

	// Default options pick shortest 1 -> 2 -> 4 (20m)
	pathDefault, distDefault, ok := FindShortestPath(edges, 1, 4)
	if !ok || len(pathDefault) != 3 || pathDefault[1] != 2 || distDefault != 20 {
		t.Fatalf("expected default path [1 2 4] (20m), got %v (%.2fm, ok=%v)", pathDefault, distDefault, ok)
	}

	// WheelchairOnly avoids both non-wheelchair edge (node 2) and stairs node (node 3)
	pathWC, distWC, ok := FindShortestPathWithOptions(edges, 1, 4, RoutingOptions{
		WheelchairOnly: true,
		NodeTypes:      nodeTypes,
	})
	if !ok || len(pathWC) != 3 || pathWC[0] != 1 || pathWC[1] != 5 || pathWC[2] != 4 || distWC != 45 {
		t.Fatalf("expected wheelchair path [1 5 4] (45m), got %v (%.2fm, ok=%v)", pathWC, distWC, ok)
	}
}

func TestFindShortestPathPreferCoveredPicksReasonableCoveredWalkwayAndPreservesPhysicalDistance(t *testing.T) {
	edges := []models.MapEdge{
		// Exposed direct path: 1 -> 2 -> 4 = 100m (weighted cost 100.0)
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 50, IsActive: true, IsWheelchairFriendly: true, IsCovered: false},
		{ID: 2, FromNode: 2, ToNode: 4, DistanceM: 50, IsActive: true, IsWheelchairFriendly: true, IsCovered: false},
		// Covered walkway: 1 -> 3 -> 4 = 115m (weighted cost 115 * 0.82 = 94.3 < 100.0)
		{ID: 3, FromNode: 1, ToNode: 3, DistanceM: 55, IsActive: true, IsWheelchairFriendly: true, IsCovered: true},
		{ID: 4, FromNode: 3, ToNode: 4, DistanceM: 60, IsActive: true, IsWheelchairFriendly: true, IsCovered: true},
	}

	// Without PreferCovered, picks shorter 100m exposed path
	pathNormal, distNormal, ok := FindShortestPathWithOptions(edges, 1, 4, RoutingOptions{})
	if !ok || len(pathNormal) != 3 || pathNormal[1] != 2 || distNormal != 100 {
		t.Fatalf("expected normal path [1 2 4] (100m), got %v (%.2fm, ok=%v)", pathNormal, distNormal, ok)
	}

	// With PreferCovered, picks 115m covered walkway AND reports true physical distance 115m (not 94.3m)
	pathCovered, distCovered, ok := FindShortestPathWithOptions(edges, 1, 4, RoutingOptions{
		PreferCovered: true,
	})
	if !ok || len(pathCovered) != 3 || pathCovered[1] != 3 {
		t.Fatalf("expected covered path [1 3 4], got %v (ok=%v)", pathCovered, ok)
	}
	if math.Abs(distCovered-115.0) > 1e-6 {
		t.Fatalf("expected true physical distance 115.0m for covered path, got %.4fm", distCovered)
	}
}

func TestFindShortestPathPreferCoveredRejectsExtremeDetour(t *testing.T) {
	edges := []models.MapEdge{
		// Exposed direct path: 100m (cost 100.0)
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 100, IsActive: true, IsWheelchairFriendly: true, IsCovered: false},
		// Extreme covered detour: 150m (cost 150 * 0.82 = 123.0 > 100.0)
		{ID: 2, FromNode: 1, ToNode: 3, DistanceM: 75, IsActive: true, IsWheelchairFriendly: true, IsCovered: true},
		{ID: 3, FromNode: 3, ToNode: 2, DistanceM: 75, IsActive: true, IsWheelchairFriendly: true, IsCovered: true},
	}

	path, dist, ok := FindShortestPathWithOptions(edges, 1, 2, RoutingOptions{
		PreferCovered: true,
	})
	if !ok || len(path) != 2 || path[0] != 1 || path[1] != 2 || dist != 100 {
		t.Fatalf("expected extreme covered detour to be rejected in favor of [1 2] (100m), got %v (%.2fm, ok=%v)", path, dist, ok)
	}
}

func TestFindShortestPathClampsZeroDistanceEdges(t *testing.T) {
	edges := []models.MapEdge{
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 0, IsActive: true, IsWheelchairFriendly: true},
		{ID: 2, FromNode: 2, ToNode: 3, DistanceM: 0.02, IsActive: true, IsWheelchairFriendly: true},
		{ID: 3, FromNode: 3, ToNode: 4, DistanceM: 10.0, IsActive: true, IsWheelchairFriendly: true},
	}

	path, dist, ok := FindShortestPath(edges, 1, 4)
	if !ok || len(path) != 4 {
		t.Fatalf("expected valid path through clamped edges, got %v (ok=%v)", path, ok)
	}
	expected := MinEdgeWeightM + MinEdgeWeightM + 10.0
	if math.Abs(dist-expected) > 1e-6 {
		t.Fatalf("expected clamped distance %.2fm, got %.4fm", expected, dist)
	}
}

func TestComputeReachableNodesExcludesDisconnectedIslandAndRespectsWheelchair(t *testing.T) {
	edges := []models.MapEdge{
		// Main reachable component: 1 -- 2 -- 10
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 15, IsActive: true, IsWheelchairFriendly: true},
		{ID: 2, FromNode: 2, ToNode: 10, DistanceM: 15, IsActive: true, IsWheelchairFriendly: true},
		// Non-wheelchair branch: 3 -- 10
		{ID: 3, FromNode: 3, ToNode: 10, DistanceM: 10, IsActive: true, IsWheelchairFriendly: false},
		// Disconnected island: 90 -- 91
		{ID: 4, FromNode: 90, ToNode: 91, DistanceM: 5, IsActive: true, IsWheelchairFriendly: true},
	}

	reachNormal := ComputeReachableNodes(edges, []uint{10}, RoutingOptions{})
	if !reachNormal[1] || !reachNormal[2] || !reachNormal[3] || !reachNormal[10] {
		t.Fatalf("expected nodes 1,2,3,10 reachable in normal mode, got %+v", reachNormal)
	}
	if reachNormal[90] || reachNormal[91] {
		t.Fatalf("expected disconnected island 90,91 unreachable, got %+v", reachNormal)
	}

	reachWC := ComputeReachableNodes(edges, []uint{10}, RoutingOptions{WheelchairOnly: true})
	if !reachWC[1] || !reachWC[2] || !reachWC[10] {
		t.Fatalf("expected nodes 1,2,10 reachable in wheelchair mode, got %+v", reachWC)
	}
	if reachWC[3] {
		t.Fatalf("expected non-wheelchair branch node 3 unreachable in wheelchair mode")
	}
}
