package handlers

import (
	"testing"

	"hospital-nav-backend/models"
)

func testFloat64Ptr(v float64) *float64 { return &v }

func TestCompareMapVersionSnapshots_ClonedUntouchedHasNoChanges(t *testing.T) {
	oldNodes := []models.MapNode{
		{ID: 10, VersionID: 1, Name: "อาคารผู้ป่วยนอก", IsBuilding: true, IsActive: true, NodeType: "building", Floor: "1", Lat: 17.1541234, Lng: 104.1476543},
		{ID: 11, VersionID: 1, Name: "ทางเข้าหลัก", IsBuilding: false, IsActive: true, NodeType: "building_entrance", Floor: "1", BuildingNodeID: uintPtr(10), Lat: 17.1542000, Lng: 104.1477000},
		{ID: 12, VersionID: 1, Name: "", IsBuilding: false, IsActive: true, NodeType: "junction", Floor: "1", Lat: 17.1543000, Lng: 104.1478000},
	}
	// Cloned version has completely different DB IDs, reversed edge direction, and tiny float jitter within rounding precision
	newNodes := []models.MapNode{
		{ID: 210, VersionID: 2, Name: "อาคารผู้ป่วยนอก", IsBuilding: true, IsActive: true, NodeType: "building", Floor: "1", Lat: 17.15412341, Lng: 104.14765429},
		{ID: 211, VersionID: 2, Name: "ทางเข้าหลัก", IsBuilding: false, IsActive: true, NodeType: "building_entrance", Floor: "1", BuildingNodeID: uintPtr(210), Lat: 17.15420002, Lng: 104.14770001},
		{ID: 212, VersionID: 2, Name: "", IsBuilding: false, IsActive: true, NodeType: "junction", Floor: "1", Lat: 17.1543000, Lng: 104.1478000},
	}

	oldEdges := []models.MapEdge{
		{ID: 1, VersionID: 1, FromNode: 11, ToNode: 12, IsActive: true, IsWheelchairFriendly: true, IsCovered: true},
	}
	newEdges := []models.MapEdge{
		{ID: 99, VersionID: 2, FromNode: 212, ToNode: 211, IsActive: true, IsWheelchairFriendly: true, IsCovered: true},
	}

	old3D := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"b1": {
				ID: "b1", Name: "อาคารผู้ป่วยนอก", CenterLat: 17.1541234, CenterLng: 104.1476543,
				WidthM: 30.001, DepthM: 20.0, Height: 18.5, Color: "#AABBCC", Opacity: testFloat64Ptr(0.9),
				LinkedNodeID: uintPtr(10),
			},
		},
		CustomParts: []Custom3DPart{
			{ID: "p1", Name: "ปีกซ้าย", Height: 12.0, LinkedNodeID: uintPtr(10)},
			{ID: "p2", Name: "ปีกขวา", Height: 10.0, LinkedNodeID: uintPtr(10)},
		},
		CustomElements: []CustomMapElement{
			{ID: "e1", Kind: "parking", Name: "ลานจอด A", CenterLat: 17.155, CenterLng: 104.148},
			{ID: "e2", Kind: "green", Name: "สวน", CenterLat: 17.156, CenterLng: 104.149},
		},
		HiddenElementIDs: []string{"h2", "h1"},
		WalkwayLines: []WalkwayLineOverride{
			{ID: "w1", Name: "ทางเชื่อม 1", WidthM: 3.5, Coordinates: [][2]float64{{104.147, 17.154}, {104.148, 17.155}}},
			{ID: "w2", Name: "ทางเชื่อม 2", WidthM: 2.5, Coordinates: [][2]float64{{104.148, 17.155}, {104.149, 17.156}}},
		},
		HiddenWalkwayLineIDs: []string{"hw2", "hw1", "hw1"},
	}
	// Same 3D data with remapped LinkedNodeID, reordered slices, different hex case, and sub-rounding jitter
	new3D := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"b1": {
				ID: "b1", Name: "อาคารผู้ป่วยนอก", CenterLat: 17.15412342, CenterLng: 104.14765431,
				WidthM: 30.004, DepthM: 20.000, Height: 18.501, Color: "#aabbcc", Opacity: testFloat64Ptr(0.901),
				LinkedNodeID: uintPtr(210),
			},
		},
		CustomParts: []Custom3DPart{
			{ID: "p2", Name: "ปีกขวา", Height: 10.0, LinkedNodeID: uintPtr(210)},
			{ID: "p1", Name: "ปีกซ้าย", Height: 12.0, LinkedNodeID: uintPtr(210)},
		},
		CustomElements: []CustomMapElement{
			{ID: "e2", Kind: "GREEN", Name: "สวน", CenterLat: 17.156, CenterLng: 104.149},
			{ID: "e1", Kind: "parking", Name: "ลานจอด A", CenterLat: 17.155, CenterLng: 104.148},
		},
		HiddenElementIDs: []string{"h1", "h2"},
		WalkwayLines: []WalkwayLineOverride{
			{ID: "w2", Name: "ทางเชื่อม 2", WidthM: 2.5, Coordinates: [][2]float64{{104.148, 17.155}, {104.149, 17.156}}},
			{ID: "w1", Name: "ทางเชื่อม 1", WidthM: 3.5, Coordinates: [][2]float64{{104.147, 17.154}, {104.148, 17.155}}},
		},
		HiddenWalkwayLineIDs: []string{"hw1", "hw2"},
	}

	diff := compareMapVersionSnapshots(oldNodes, newNodes, oldEdges, newEdges, old3D, new3D)
	if diff.HasChanges {
		t.Fatalf("expected HasChanges=false for untouched clone, got true: %+v", diff)
	}
	if diff.SummaryText != "" {
		t.Fatalf("expected empty SummaryText, got %q", diff.SummaryText)
	}
}

func TestCompareBuildingNodes_DuplicateNormalizedNamesMultiset(t *testing.T) {
	oldNodes := []models.MapNode{
		{ID: 1, Name: "ร้านค้าสวัสดิการ", IsBuilding: true, IsActive: true, Lat: 17.151000, Lng: 104.141000},
		{ID: 2, Name: "ร้านค้าสวัสดิการ", IsBuilding: true, IsActive: true, Lat: 17.152000, Lng: 104.142000},
	}
	// First is unchanged, second moved coordinates, third duplicate added
	newNodes := []models.MapNode{
		{ID: 101, Name: "ร้านค้าสวัสดิการ", IsBuilding: true, IsActive: true, Lat: 17.151000, Lng: 104.141000},
		{ID: 102, Name: "ร้านค้าสวัสดิการ", IsBuilding: true, IsActive: true, Lat: 17.152500, Lng: 104.142500},
		{ID: 103, Name: "ร้านค้าสวัสดิการ", IsBuilding: true, IsActive: true, Lat: 17.153000, Lng: 104.143000},
	}

	added, removed, modified := compareBuildingNodes(oldNodes, newNodes)
	if added != 1 || removed != 0 || modified != 1 {
		t.Fatalf("expected added=1 removed=0 modified=1, got added=%d removed=%d modified=%d", added, removed, modified)
	}
}

func TestCompareMapEdges_DistinguishesDifferentFloorsAtSameCoordinates(t *testing.T) {
	oldNodes := []models.MapNode{
		{ID: 1, Floor: "1", Lat: 17.154000, Lng: 104.147000},
		{ID: 2, Floor: "1", Lat: 17.154100, Lng: 104.147100},
	}
	newNodes := []models.MapNode{
		{ID: 11, Floor: "2", Lat: 17.154000, Lng: 104.147000},
		{ID: 12, Floor: "2", Lat: 17.154100, Lng: 104.147100},
	}
	oldEdges := []models.MapEdge{{ID: 1, FromNode: 1, ToNode: 2, IsActive: true}}
	newEdges := []models.MapEdge{{ID: 2, FromNode: 11, ToNode: 12, IsActive: true}}

	diff := compareMapVersionSnapshots(oldNodes, newNodes, oldEdges, newEdges, defaultMap3DPayload(), defaultMap3DPayload())
	if !diff.HasChanges || diff.EdgesAdded != 1 || diff.EdgesRemoved != 1 {
		t.Fatalf("expected floor difference to be detected on edges, got %+v", diff)
	}
}

func TestMap3DPayloadsEqual_DetectsRealChangeAndIgnoresOrder(t *testing.T) {
	nodeKeys := map[uint]string{10: "อาคาร a"}
	a := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"b1": {ID: "b1", Height: 15.0, Color: "#FFFFFF", LinkedNodeID: uintPtr(10)},
		},
		HiddenElementIDs: []string{"x", "y"},
	}
	bSame := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"b1": {ID: "b1", Height: 15.001, Color: "#ffffff", LinkedNodeID: uintPtr(10)},
		},
		HiddenElementIDs: []string{"y", "x"},
	}
	bChanged := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"b1": {ID: "b1", Height: 22.0, Color: "#ffffff", LinkedNodeID: uintPtr(10)},
		},
		HiddenElementIDs: []string{"y", "x"},
	}

	if !map3DPayloadsEqual(a, bSame, nodeKeys) {
		t.Fatalf("expected semantically identical payloads to be equal")
	}
	if map3DPayloadsEqual(a, bChanged, nodeKeys) {
		t.Fatalf("expected height change to be detected as unequal")
	}
}
