package handlers

import (
	"testing"

	"hospital-nav-backend/models"
)

func uintPtr(v uint) *uint {
	return &v
}

func buildConnectedSet(edges []models.MapEdge) map[uint]bool {
	set := make(map[uint]bool)
	for _, e := range edges {
		if e.IsActive {
			set[e.FromNode] = true
			set[e.ToNode] = true
		}
	}
	return set
}

func TestRoutePrefersLinkedOrangeArrivalPoint(t *testing.T) {
	greenBuilding := models.MapNode{
		ID:         10,
		Name:       "อาคารผู้ป่วยนอก",
		IsBuilding: true,
		IsActive:   true,
		NodeType:   "building",
	}
	orangeArrival := models.MapNode{
		ID:             20,
		Name:           "จุดถึง: อาคารผู้ป่วยนอก",
		IsBuilding:     false,
		IsActive:       true,
		NodeType:       "building_entrance",
		BuildingNodeID: uintPtr(10),
	}

	// Blue path: 1 -> 2 -> 20 (Orange entrance). Also add a legacy direct edge 2 -> 10 (Green center)
	// to verify routing stops cleanly at the Orange arrival point instead of cutting into Green center.
	edges := []models.MapEdge{
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 30, IsActive: true},
		{ID: 2, FromNode: 2, ToNode: 20, DistanceM: 12, IsActive: true},
		{ID: 3, FromNode: 2, ToNode: 10, DistanceM: 8, IsActive: true},
	}
	connected := buildConnectedSet(edges)
	arrivals := resolveBuildingArrivalCandidates(greenBuilding, []models.MapNode{orangeArrival}, connected)

	path, dist, ok := findShortestPathFromGraphNodeToTarget(edges, 1, greenBuilding, arrivals)
	if !ok {
		t.Fatalf("expected valid path to Orange arrival point")
	}
	if len(path) != 3 || path[0] != 1 || path[1] != 2 || path[2] != 20 {
		t.Fatalf("expected path [1 2 20] stopping at Orange arrival point, got %v", path)
	}
	if dist != 42 {
		t.Fatalf("expected total distance 42m, got %v", dist)
	}
}

func TestRouteSelectsClosestAmongMultipleOrangeArrivalPoints(t *testing.T) {
	greenBuilding := models.MapNode{
		ID:         10,
		Name:       "ตึก 8 ชั้น",
		IsBuilding: true,
		IsActive:   true,
		NodeType:   "building",
	}
	frontDoor := models.MapNode{
		ID:             20,
		Name:           "จุดถึง: ประตูหน้า",
		IsBuilding:     false,
		IsActive:       true,
		NodeType:       "building_entrance",
		BuildingNodeID: uintPtr(10),
	}
	sideDoor := models.MapNode{
		ID:             21,
		Name:           "จุดถึง: ประตูข้าง",
		IsBuilding:     false,
		IsActive:       true,
		NodeType:       "building_entrance",
		BuildingNodeID: uintPtr(10),
	}

	edges := []models.MapEdge{
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 20, IsActive: true},
		{ID: 2, FromNode: 2, ToNode: 20, DistanceM: 50, IsActive: true}, // total 70m
		{ID: 3, FromNode: 2, ToNode: 21, DistanceM: 15, IsActive: true}, // total 35m (closer!)
	}
	connected := buildConnectedSet(edges)
	arrivals := resolveBuildingArrivalCandidates(greenBuilding, []models.MapNode{frontDoor, sideDoor}, connected)

	path, dist, ok := findShortestPathFromGraphNodeToTarget(edges, 1, greenBuilding, arrivals)
	if !ok {
		t.Fatalf("expected valid path to closest Orange arrival point")
	}
	if len(path) != 3 || path[2] != 21 {
		t.Fatalf("expected path ending at closer Orange arrival point 21, got %v", path)
	}
	if dist != 35 {
		t.Fatalf("expected shortest distance 35m, got %v", dist)
	}
}

func TestRouteFallsBackToGreenBuildingWhenNoOrangeArrivalExists(t *testing.T) {
	greenBuilding := models.MapNode{
		ID:         10,
		Name:       "อาคารเก่า (ไม่มีจุดส้ม)",
		IsBuilding: true,
		IsActive:   true,
		NodeType:   "building",
	}
	edges := []models.MapEdge{
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 25, IsActive: true},
		{ID: 2, FromNode: 2, ToNode: 10, DistanceM: 10, IsActive: true},
	}
	connected := buildConnectedSet(edges)
	arrivals := resolveBuildingArrivalCandidates(greenBuilding, nil, connected)
	if len(arrivals) != 0 {
		t.Fatalf("expected 0 arrival candidates, got %v", arrivals)
	}

	path, dist, ok := findShortestPathFromGraphNodeToTarget(edges, 1, greenBuilding, arrivals)
	if !ok {
		t.Fatalf("expected fallback path to Green building node")
	}
	if len(path) != 3 || path[2] != 10 || dist != 35 {
		t.Fatalf("expected fallback path [1 2 10] with 35m, got %v (%vm)", path, dist)
	}
}

func TestRouteFallsBackToGreenBuildingWhenOrangeArrivalIsDisconnected(t *testing.T) {
	greenBuilding := models.MapNode{
		ID:         10,
		Name:       "อาคารฉุกเฉิน",
		IsBuilding: true,
		IsActive:   true,
		NodeType:   "building",
	}
	// Orange arrival exists on an isolated island (connected to 99 only), unreachable from 1.
	isolatedOrange := models.MapNode{
		ID:             20,
		Name:           "จุดถึง: ประตูชั่วคราว",
		IsBuilding:     false,
		IsActive:       true,
		NodeType:       "building_entrance",
		BuildingNodeID: uintPtr(10),
	}
	edges := []models.MapEdge{
		{ID: 1, FromNode: 1, ToNode: 10, DistanceM: 40, IsActive: true},
		{ID: 2, FromNode: 20, ToNode: 99, DistanceM: 5, IsActive: true},
	}
	connected := buildConnectedSet(edges)
	arrivals := resolveBuildingArrivalCandidates(greenBuilding, []models.MapNode{isolatedOrange}, connected)

	path, dist, ok := findShortestPathFromGraphNodeToTarget(edges, 1, greenBuilding, arrivals)
	if !ok {
		t.Fatalf("expected fallback path to Green building when Orange arrival is on disconnected island")
	}
	if len(path) != 2 || path[0] != 1 || path[1] != 10 || dist != 40 {
		t.Fatalf("expected fallback [1 10] (40m), got %v (%vm)", path, dist)
	}
}

func TestRouteBuildingToBuildingUsesBothOrangeArrivalPoints(t *testing.T) {
	buildingA := models.MapNode{ID: 10, Name: "ตึก A", IsBuilding: true, IsActive: true, NodeType: "building"}
	buildingB := models.MapNode{ID: 11, Name: "ตึก B", IsBuilding: true, IsActive: true, NodeType: "building"}
	entranceA := models.MapNode{ID: 20, IsBuilding: false, IsActive: true, NodeType: "building_entrance", BuildingNodeID: uintPtr(10)}
	entranceB := models.MapNode{ID: 21, IsBuilding: false, IsActive: true, NodeType: "building_entrance", BuildingNodeID: uintPtr(11)}

	edges := []models.MapEdge{
		{ID: 1, FromNode: 20, ToNode: 5, DistanceM: 18, IsActive: true},
		{ID: 2, FromNode: 5, ToNode: 21, DistanceM: 22, IsActive: true},
	}
	connected := buildConnectedSet(edges)
	entrances := []models.MapNode{entranceA, entranceB}

	path, dist, ok := findShortestPathWithArrivalFallback(edges, buildingA, buildingB, entrances, connected)
	if !ok {
		t.Fatalf("expected building-to-building path via Orange arrival points")
	}
	if len(path) != 3 || path[0] != 20 || path[1] != 5 || path[2] != 21 || dist != 40 {
		t.Fatalf("expected path [20 5 21] (40m), got %v (%vm)", path, dist)
	}
}

func TestClosedBuildingDisablesSpurAndRestoresCleanly(t *testing.T) {
	buildingA := models.MapNode{ID: 10, Name: "อาคารปิดปรับปรุง", IsBuilding: true, IsActive: false, NodeType: "building"}
	entranceA := models.MapNode{ID: 20, IsBuilding: false, IsActive: false, NodeType: "building_entrance", BuildingNodeID: uintPtr(10)}
	junction1 := models.MapNode{ID: 1, IsBuilding: false, IsActive: true, NodeType: "junction"}
	junction2 := models.MapNode{ID: 2, IsBuilding: false, IsActive: true, NodeType: "junction"}

	allNodes := []models.MapNode{buildingA, entranceA, junction1, junction2}
	allEdges := []models.MapEdge{
		{ID: 1, FromNode: 1, ToNode: 2, DistanceM: 25, IsActive: true},
		{ID: 2, FromNode: 2, ToNode: 20, DistanceM: 10, IsActive: true}, // dead-end spur (degree 1 at node 20)
		{ID: 3, FromNode: 1, ToNode: 99, DistanceM: 15, IsActive: false, ClosureReason: "ซ่อมทางเท้า"},
	}

	// 1. While closed: dead-end spur edge (ID 2) is auto-disabled, arrival candidates are empty
	effClosed, connectedClosed := filterEffectiveActiveEdges(allEdges, allNodes)
	if len(effClosed) != 1 || effClosed[0].ID != 1 {
		t.Fatalf("expected only corridor edge #1 active while building is closed, got %+v", effClosed)
	}
	if arrivals := resolveBuildingArrivalCandidates(buildingA, []models.MapNode{entranceA}, connectedClosed); len(arrivals) != 0 {
		t.Fatalf("expected 0 arrival candidates for closed building, got %v", arrivals)
	}

	// 2. When toggled back ON: spur edge #2 restores immediately, while manually closed edge #3 stays closed!
	buildingA.IsActive = true
	entranceA.IsActive = true
	reopenedNodes := []models.MapNode{buildingA, entranceA, junction1, junction2}
	effOpen, connectedOpen := filterEffectiveActiveEdges(allEdges, reopenedNodes)
	if len(effOpen) != 2 {
		t.Fatalf("expected 2 active edges after reopening (manual closure #3 must stay closed), got %+v", effOpen)
	}
	arrivals := resolveBuildingArrivalCandidates(buildingA, []models.MapNode{entranceA}, connectedOpen)
	path, dist, ok := findShortestPathFromGraphNodeToTarget(effOpen, 1, buildingA, arrivals)
	if !ok || len(path) != 3 || path[2] != 20 || dist != 35 {
		t.Fatalf("expected restored path [1 2 20] (35m), got %v (%vm, ok=%v)", path, dist, ok)
	}
}

func TestClosedBuildingPreservesMidCorridorPassThroughWalkway(t *testing.T) {
	closedBuildingA := models.MapNode{ID: 10, Name: "อาคารปิดกลางทางเดิน", IsBuilding: true, IsActive: false, NodeType: "building"}
	midCorridorOrangeA := models.MapNode{ID: 20, IsBuilding: false, IsActive: false, NodeType: "building_entrance", BuildingNodeID: uintPtr(10)}
	activeBuildingB := models.MapNode{ID: 11, Name: "อาคารปลายทางที่เปิด", IsBuilding: true, IsActive: true, NodeType: "building"}
	orangeB := models.MapNode{ID: 21, IsBuilding: false, IsActive: true, NodeType: "building_entrance", BuildingNodeID: uintPtr(11)}
	startJunc := models.MapNode{ID: 1, IsBuilding: false, IsActive: true, NodeType: "junction"}
	nextJunc := models.MapNode{ID: 2, IsBuilding: false, IsActive: true, NodeType: "junction"}

	// Mid-corridor Orange node 20 has degree 2 (1 <-> 20 <-> 2 -> 21): closing Building A must NOT sever 1 -> 20 -> 2!
	allNodes := []models.MapNode{closedBuildingA, midCorridorOrangeA, activeBuildingB, orangeB, startJunc, nextJunc}
	allEdges := []models.MapEdge{
		{ID: 1, FromNode: 1, ToNode: 20, DistanceM: 15, IsActive: true},
		{ID: 2, FromNode: 20, ToNode: 2, DistanceM: 20, IsActive: true},
		{ID: 3, FromNode: 2, ToNode: 21, DistanceM: 12, IsActive: true},
	}

	effEdges, connected := filterEffectiveActiveEdges(allEdges, allNodes)
	if len(effEdges) != 3 {
		t.Fatalf("expected mid-corridor pass-through edges to remain active (3 edges), got %d", len(effEdges))
	}

	// Closed Building A cannot be targeted
	if arrivalsA := resolveBuildingArrivalCandidates(closedBuildingA, []models.MapNode{midCorridorOrangeA, orangeB}, connected); len(arrivalsA) != 0 {
		t.Fatalf("expected 0 arrival candidates for closed Building A, got %v", arrivalsA)
	}

	// Active Building B remains reachable right past closed Building A's mid-corridor node
	arrivalsB := resolveBuildingArrivalCandidates(activeBuildingB, []models.MapNode{midCorridorOrangeA, orangeB}, connected)
	path, dist, ok := findShortestPathFromGraphNodeToTarget(effEdges, 1, activeBuildingB, arrivalsB)
	if !ok || len(path) != 4 || path[0] != 1 || path[1] != 20 || path[2] != 2 || path[3] != 21 || dist != 47 {
		t.Fatalf("expected pass-through path [1 20 2 21] (47m), got %v (%vm, ok=%v)", path, dist, ok)
	}
}
