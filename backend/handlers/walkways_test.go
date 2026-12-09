package handlers

import (
	"testing"

	"hospital-nav-backend/models"
)

func TestBuildPublicWalkwayEdges_FiltersInactiveOrphanedAndDisabled(t *testing.T) {
	disabledBldgID := uint(10)
	nodes := []models.MapNode{
		{ID: 1, IsActive: true, NodeType: "junction", Lat: 17.1631, Lng: 104.1579},
		{ID: 2, IsActive: true, NodeType: "junction", Lat: 17.1632, Lng: 104.1580},
		{ID: 3, IsActive: true, NodeType: "junction", Lat: 17.1633, Lng: 104.1581},
		{ID: disabledBldgID, IsBuilding: true, IsActive: false, NodeType: "building", Lat: 17.1634, Lng: 104.1582},
		{ID: 11, IsBuilding: false, IsActive: true, NodeType: "building_entrance", BuildingNodeID: &disabledBldgID, Lat: 17.16335, Lng: 104.15815},
		{ID: 12, IsActive: true, NodeType: "junction", Lat: 0, Lng: 0},
	}

	edges := []models.MapEdge{
		// Valid active edge between walkable junctions
		{ID: 101, FromNode: 1, ToNode: 2, IsActive: true},
		// Valid active edge
		{ID: 102, FromNode: 2, ToNode: 3, IsActive: true},
		// Inactive edge -> excluded
		{ID: 103, FromNode: 1, ToNode: 3, IsActive: false},
		// Orphaned edge (node 999 does not exist) -> excluded
		{ID: 104, FromNode: 2, ToNode: 999, IsActive: true},
		// Edge directly to disabled building -> excluded
		{ID: 105, FromNode: 3, ToNode: disabledBldgID, IsActive: true},
		// Dead-end spur to entrance of disabled building -> excluded
		{ID: 106, FromNode: 3, ToNode: 11, IsActive: true},
		// Self-loop -> excluded
		{ID: 107, FromNode: 1, ToNode: 1, IsActive: true},
		// Invalid (0,0) coordinate endpoint -> excluded
		{ID: 108, FromNode: 1, ToNode: 12, IsActive: true},
	}

	got := buildPublicWalkwayEdges(edges, nodes)
	if len(got) != 2 {
		t.Fatalf("expected 2 valid walkway edges, got %d: %+v", len(got), got)
	}
	if got[0].ID != 101 || got[0].From != [2]float64{17.1631, 104.1579} || got[0].To != [2]float64{17.1632, 104.1580} {
		t.Errorf("unexpected first edge: %+v", got[0])
	}
	if got[1].ID != 102 || got[1].From != [2]float64{17.1632, 104.1580} || got[1].To != [2]float64{17.1633, 104.1581} {
		t.Errorf("unexpected second edge: %+v", got[1])
	}
}
