package handlers

import (
	"math"
	"testing"

	"hospital-nav-backend/models"
	"hospital-nav-backend/services"
)

func TestIsUpperFloorClassification(t *testing.T) {
	groundValues := []string{
		"", " ", "1", " 1 ", "0", "G", "g", "GF", "gf", "FL1", "fl.1", "fl 1",
		"F1", "1F", "ground", "ชั้น 1", "ชั้น1", " ชั้น  1 ", "ชั้น G", "ชั้นg",
	}
	for _, v := range groundValues {
		if isUpperFloor(v) {
			t.Errorf("expected floor %q to be treated as ground-level (false), got true", v)
		}
	}

	upperValues := []string{"2", "3", "FL2", "2F", "ชั้น 2", "ชั้น 5", "B1", "M"}
	for _, v := range upperValues {
		if !isUpperFloor(v) {
			t.Errorf("expected floor %q to be treated as upper-level (true), got false", v)
		}
	}
}

func TestSnapToGraphSkipsCloserDisconnectedIsland(t *testing.T) {
	// Base coordinate around hospital campus; ~0.00001 deg lat ~= 1.11m
	baseLat, baseLng := 13.75000, 100.50000
	userLat, userLng := baseLat, baseLng

	// Disconnected island edge is only ~2.2m away from user
	islandA := models.MapNode{ID: 90, Lat: baseLat + 0.00002, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction"}
	islandB := models.MapNode{ID: 91, Lat: baseLat + 0.00002, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction"}

	// Reachable ground walkway is ~11m away from user and connects to target entrance 20
	walkA := models.MapNode{ID: 1, Lat: baseLat + 0.00010, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction"}
	walkB := models.MapNode{ID: 2, Lat: baseLat + 0.00010, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction"}
	entrance := models.MapNode{ID: 20, Lat: baseLat + 0.00020, Lng: baseLng + 0.00005, IsActive: true, NodeType: "building_entrance", BuildingNodeID: uintPtr(10)}
	targetBldg := models.MapNode{ID: 10, Lat: baseLat + 0.00022, Lng: baseLng + 0.00005, IsBuilding: true, IsActive: true, NodeType: "building"}

	nodeMap := map[uint]models.MapNode{
		90: islandA, 91: islandB, 1: walkA, 2: walkB, 20: entrance, 10: targetBldg,
	}
	edges := []models.MapEdge{
		{ID: 100, FromNode: 90, ToNode: 91, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true},
		{ID: 200, FromNode: 1, ToNode: 2, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true},
		{ID: 201, FromNode: 2, ToNode: 20, DistanceM: 12, IsActive: true, IsWheelchairFriendly: true},
	}

	opts := services.RoutingOptions{}
	targetArrivals := []uint{20}
	reachPrimary := services.ComputeReachableNodes(edges, targetArrivals, opts)
	reachFallback := services.ComputeReachableNodes(edges, []uint{targetBldg.ID}, opts)

	sel, ok := selectReachableSnapEdge(userLat, userLng, edges, nodeMap, targetBldg, targetArrivals, reachPrimary, reachFallback, opts)
	if !ok {
		t.Fatalf("expected reachable snap edge to be found")
	}
	if sel.Edge.ID != 200 {
		t.Fatalf("expected snap to skip disconnected island #100 and select reachable walkway #200, got edge #%d", sel.Edge.ID)
	}
	if len(sel.Path) == 0 || sel.Path[len(sel.Path)-1] != 20 {
		t.Fatalf("expected path ending at Orange entrance 20, got %v", sel.Path)
	}
}

func TestSnapToGraphPrefersGroundOutdoorOverUpperFloorAndIndoor(t *testing.T) {
	baseLat, baseLng := 13.75000, 100.50000
	userLat, userLng := baseLat, baseLng

	// Upper-floor edge (floor="2") is ~2.2m from user
	upA := models.MapNode{ID: 30, Lat: baseLat + 0.00002, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction", Floor: "2"}
	upB := models.MapNode{ID: 31, Lat: baseLat + 0.00002, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction", Floor: "2"}

	// Indoor passthrough edge is ~3.3m from user
	inA := models.MapNode{ID: 40, Lat: baseLat + 0.00003, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction", Floor: ""}
	inB := models.MapNode{ID: 41, Lat: baseLat + 0.00003, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction", Floor: ""}

	// Ground outdoor walkway (explicitly labeled "ชั้น 1" to verify ground-level labels are not penalized) is ~8.9m from user
	outA := models.MapNode{ID: 1, Lat: baseLat + 0.00008, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction", Floor: "ชั้น 1"}
	outB := models.MapNode{ID: 2, Lat: baseLat + 0.00008, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction", Floor: "G"}

	target := models.MapNode{ID: 20, Lat: baseLat + 0.00020, Lng: baseLng + 0.00005, IsActive: true, NodeType: "building_entrance", BuildingNodeID: uintPtr(10)}
	bldg := models.MapNode{ID: 10, Lat: baseLat + 0.00022, Lng: baseLng + 0.00005, IsBuilding: true, IsActive: true, NodeType: "building"}

	nodeMap := map[uint]models.MapNode{
		30: upA, 31: upB, 40: inA, 41: inB, 1: outA, 2: outB, 20: target, 10: bldg,
	}
	edges := []models.MapEdge{
		{ID: 101, FromNode: 30, ToNode: 31, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true},
		{ID: 102, FromNode: 31, ToNode: 20, DistanceM: 20, IsActive: true, IsWheelchairFriendly: true},
		{ID: 103, FromNode: 40, ToNode: 41, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true, IsIndoorPassthrough: true},
		{ID: 104, FromNode: 41, ToNode: 20, DistanceM: 18, IsActive: true, IsWheelchairFriendly: true, IsIndoorPassthrough: true},
		{ID: 105, FromNode: 1, ToNode: 2, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true},
		{ID: 106, FromNode: 2, ToNode: 20, DistanceM: 15, IsActive: true, IsWheelchairFriendly: true},
	}

	opts := services.RoutingOptions{}
	targetArrivals := []uint{20}
	reachPrimary := services.ComputeReachableNodes(edges, targetArrivals, opts)
	reachFallback := services.ComputeReachableNodes(edges, []uint{bldg.ID}, opts)

	sel, ok := selectReachableSnapEdge(userLat, userLng, edges, nodeMap, bldg, targetArrivals, reachPrimary, reachFallback, opts)
	if !ok {
		t.Fatalf("expected snap edge to be found")
	}
	if sel.Edge.ID != 105 {
		t.Fatalf("expected ground outdoor walkway #105 to beat closer upper-floor #101 and indoor #103, got edge #%d", sel.Edge.ID)
	}
}

func TestFallbackNearestNodeSkipsCloserDisconnectedNode(t *testing.T) {
	baseLat, baseLng := 13.75000, 100.50000
	userLat, userLng := baseLat, baseLng

	// Disconnected node ~2.2m away
	disconnected := models.MapNode{ID: 99, Lat: baseLat + 0.00002, Lng: baseLng, IsActive: true, NodeType: "junction"}
	// Reachable walkway node ~5.5m away
	reachableWalk := models.MapNode{ID: 5, Lat: baseLat + 0.00005, Lng: baseLng, IsActive: true, NodeType: "junction"}

	nodes := []models.MapNode{disconnected, reachableWalk}
	reachPrimary := map[uint]bool{5: true}
	reachFallback := map[uint]bool{}

	picked, ok := findNearestReachableNode(userLat, userLng, nodes, reachPrimary, reachFallback)
	if !ok {
		t.Fatalf("expected reachable fallback node to be found")
	}
	if picked.ID != 5 {
		t.Fatalf("expected reachable node #5 (5.5m) instead of closer disconnected node #99 (2.2m), got #%d", picked.ID)
	}
}

func TestHospitalWalkingSpeedOptions(t *testing.T) {
	if speed := walkingSpeedForOptions(services.RoutingOptions{}); math.Abs(speed-65.0) > 1e-6 {
		t.Fatalf("expected default hospital walking speed 65.0 m/min, got %.2f", speed)
	}
	if speed := walkingSpeedForOptions(services.RoutingOptions{WheelchairOnly: true}); math.Abs(speed-55.0) > 1e-6 {
		t.Fatalf("expected wheelchair speed 55.0 m/min, got %.2f", speed)
	}
}
