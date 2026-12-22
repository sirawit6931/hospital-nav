package handlers

import (
	"testing"

	"hospital-nav-backend/models"
)

func TestFindMissingLiveBuildings(t *testing.T) {
	t.Run("detects newly created building in LIVE not yet in DRAFT", func(t *testing.T) {
		live := []models.MapNode{
			{ID: 1, Name: "อาคารพัสดุ 1", IsBuilding: true},
			{ID: 2, Name: "อาคารพัสดุ 2", IsBuilding: true},
			{ID: 3, Name: "ตึกอุบัติเหตุ-ฉุกเฉิน", IsBuilding: true},
		}
		draft := []models.MapNode{
			{ID: 101, Name: "อาคารพัสดุ 1", IsBuilding: true},
			{ID: 102, Name: "  ตึกอุบัติเหตุ-ฉุกเฉิน  ", IsBuilding: true},
		}

		missing := findMissingLiveBuildings(live, draft)
		if len(missing) != 1 {
			t.Fatalf("expected 1 missing building, got %d", len(missing))
		}
		if missing[0].Name != "อาคารพัสดุ 2" {
			t.Fatalf("expected missing building 'อาคารพัสดุ 2', got %q", missing[0].Name)
		}
	})

	t.Run("normalizes whitespace and case and skips duplicates in LIVE", func(t *testing.T) {
		live := []models.MapNode{
			{ID: 1, Name: "Building   A", IsBuilding: true},
			{ID: 2, Name: "อาคาร  ใหม่", IsBuilding: true},
			{ID: 3, Name: "อาคาร ใหม่", IsBuilding: true},
			{ID: 4, Name: "", NameEn: "ER Annex", IsBuilding: true},
		}
		draft := []models.MapNode{
			{ID: 201, Name: "building a", IsBuilding: true},
		}

		missing := findMissingLiveBuildings(live, draft)
		if len(missing) != 2 {
			t.Fatalf("expected 2 missing buildings, got %d", len(missing))
		}
		if missing[0].ID != 2 || missing[1].ID != 4 {
			t.Fatalf("unexpected missing building IDs: %d, %d", missing[0].ID, missing[1].ID)
		}
	})

	t.Run("returns empty when draft already has all live buildings", func(t *testing.T) {
		live := []models.MapNode{
			{ID: 1, Name: "อาคารผู้ป่วยนอก", IsBuilding: true},
		}
		draft := []models.MapNode{
			{ID: 11, Name: "อาคารผู้ป่วยนอก", IsBuilding: true},
			{ID: 12, Name: "อาคารเฉพาะในฉบับร่าง", IsBuilding: true},
		}

		missing := findMissingLiveBuildings(live, draft)
		if len(missing) != 0 {
			t.Fatalf("expected 0 missing buildings, got %d", len(missing))
		}
	})
}

func TestPlanDraftBuildingSync(t *testing.T) {
	t.Run("matches renamed building via source_node_id lineage without creating duplicates", func(t *testing.T) {
		live := []models.MapNode{
			{ID: 100, Name: "อาคารผู้ป่วยนอก (ชื่อใหม่)", IsBuilding: true, IsActive: true, NodeType: "building", Lat: 17.163, Lng: 104.158},
		}
		draft := []models.MapNode{
			{ID: 200, SourceNodeID: uintPtr(100), Name: "อาคารผู้ป่วยนอก (ชื่อเดิม)", IsBuilding: true, IsActive: true, NodeType: "building", Lat: 17.1631, Lng: 104.1582},
		}

		plan := planDraftBuildingSync(live, draft, nil)
		if len(plan.MissingLive) != 0 {
			t.Fatalf("expected 0 missing buildings on rename, got %d", len(plan.MissingLive))
		}
		if len(plan.StaleDrafts) != 0 {
			t.Fatalf("expected 0 stale drafts on rename, got %d", len(plan.StaleDrafts))
		}
		if len(plan.MatchedPairs) != 1 || plan.MatchedPairs[0].Draft.ID != 200 {
			t.Fatalf("expected 1 matched pair (draft #200), got %+v", plan.MatchedPairs)
		}
		if !buildingMetadataDiffers(plan.MatchedPairs[0].Live, plan.MatchedPairs[0].Draft) {
			t.Fatalf("expected metadata diff for renamed building")
		}
	})

	t.Run("detects stale cloned buildings deleted from LIVE while preserving draft-only buildings", func(t *testing.T) {
		live := []models.MapNode{
			{ID: 100, Name: "อาคาร A", IsBuilding: true, IsActive: true, NodeType: "building"},
		}
		draft := []models.MapNode{
			{ID: 200, SourceNodeID: uintPtr(100), Name: "อาคาร A", IsBuilding: true, IsActive: true, NodeType: "building"},
			{ID: 201, SourceNodeID: uintPtr(101), Name: "อาคารที่ถูกลบใน LIVE", IsBuilding: true, IsActive: true, NodeType: "building"},
			{ID: 202, SourceNodeID: nil, Name: "อาคารสร้างใหม่เฉพาะในร่าง", IsBuilding: true, IsActive: true, NodeType: "building"},
		}

		plan := planDraftBuildingSync(live, draft, nil)
		if len(plan.MissingLive) != 0 {
			t.Fatalf("expected 0 missing, got %d", len(plan.MissingLive))
		}
		if len(plan.StaleDrafts) != 1 || plan.StaleDrafts[0].ID != 201 {
			t.Fatalf("expected only cloned stale draft #201 to be pruned, got %+v", plan.StaleDrafts)
		}
	})

	t.Run("pairs duplicate-name buildings strictly 1-to-1 by lineage and proximity", func(t *testing.T) {
		live := []models.MapNode{
			{ID: 5556, Name: "อาคารดอกลำดวล", IsBuilding: true, IsActive: true, NodeType: "building", Lat: 17.162703, Lng: 104.157010},
			{ID: 5557, Name: "อาคารดอกลำดวล", IsBuilding: true, IsActive: true, NodeType: "building", Lat: 17.162703, Lng: 104.157004},
		}
		draft := []models.MapNode{
			{ID: 6556, SourceNodeID: uintPtr(5556), Name: "อาคารดอกลำดวล", IsBuilding: true, IsActive: true, NodeType: "building", Lat: 17.162703, Lng: 104.157010},
			{ID: 6557, SourceNodeID: uintPtr(5557), Name: "อาคารดอกลำดวล", IsBuilding: true, IsActive: true, NodeType: "building", Lat: 17.162703, Lng: 104.157004},
		}

		plan := planDraftBuildingSync(live, draft, nil)
		if len(plan.MissingLive) != 0 || len(plan.StaleDrafts) != 0 || len(plan.MatchedPairs) != 2 {
			t.Fatalf("expected 2 exact pairs with 0 missing/stale, got pairs=%d missing=%d stale=%d",
				len(plan.MatchedPairs), len(plan.MissingLive), len(plan.StaleDrafts))
		}
	})
}

func TestMatchSingleDraftBuildingDuplicateNameGuardrail(t *testing.T) {
	t.Run("prioritizes source_node_id lineage 1-to-1 when duplicate names exist 0.6m apart", func(t *testing.T) {
		deletedLive := models.MapNode{
			ID: 5557, Name: "อาคารดอกลำดวล", IsBuilding: true, Lat: 17.162703, Lng: 104.157004,
		}
		draftBuildings := []models.MapNode{
			{ID: 6556, SourceNodeID: uintPtr(5556), Name: "อาคารดอกลำดวล", IsBuilding: true, Lat: 17.162703, Lng: 104.157010},
			{ID: 6557, SourceNodeID: uintPtr(5557), Name: "อาคารดอกลำดวล", IsBuilding: true, Lat: 17.162703, Lng: 104.157004},
		}

		matched, ok := matchSingleDraftBuildingForLiveNode(deletedLive, nil, draftBuildings, nil)
		if !ok || matched.ID != 6557 {
			t.Fatalf("expected strictly draft #6557 by lineage, got ok=%v id=%d", ok, matched.ID)
		}
	})

	t.Run("falls back to strictly 1 closest row when source_node_id is absent on duplicate names", func(t *testing.T) {
		deletedLive := models.MapNode{
			ID: 5557, Name: "อาคารดอกลำดวล", IsBuilding: true, Lat: 17.162703, Lng: 104.157004,
		}
		draftBuildings := []models.MapNode{
			{ID: 7001, SourceNodeID: nil, Name: "อาคารดอกลำดวล", IsBuilding: true, Lat: 17.162703, Lng: 104.157010},
			{ID: 7002, SourceNodeID: nil, Name: "อาคารดอกลำดวล", IsBuilding: true, Lat: 17.162703, Lng: 104.157004},
		}

		matched, ok := matchSingleDraftBuildingForLiveNode(deletedLive, nil, draftBuildings, nil)
		if !ok || matched.ID != 7002 {
			t.Fatalf("expected strictly closest single row #7002, got ok=%v id=%d", ok, matched.ID)
		}
	})
}

func TestNormalizeNodeTypeBuildingScope(t *testing.T) {
	// is_building == true must always normalize to "building"
	for _, raw := range []string{"", "junction", "building", "building_entrance"} {
		got, err := normalizeNodeType(raw, true)
		if err != nil || got != "building" {
			t.Fatalf("expected (building, nil) for isBuilding=true raw=%q, got (%q, %v)", raw, got, err)
		}
	}

	// is_building == false must preserve non-building types untouched
	nonBuildingCases := map[string]string{
		"":                  "junction",
		"junction":          "junction",
		"building_entrance": "building_entrance",
		"indoor_walkway":    "indoor_walkway",
		"elevator":          "elevator",
		"stairs":            "stairs",
	}
	for raw, want := range nonBuildingCases {
		got, err := normalizeNodeType(raw, false)
		if err != nil || got != want {
			t.Fatalf("expected (%q, nil) for isBuilding=false raw=%q, got (%q, %v)", want, raw, got, err)
		}
	}
}

func TestBuildDraftSyncMessage(t *testing.T) {
	if got := buildDraftSyncMessage(0, 0, 0); got != "ข้อมูลอาคารในฉบับร่างนี้ครบตรงกับ LIVE แล้ว" {
		t.Fatalf("unexpected zero message: %q", got)
	}
	got := buildDraftSyncMessage(1, 2, 3)
	want := "ซิงค์ข้อมูลอาคารจาก LIVE แล้ว: เพิ่มใหม่ 1 อาคาร, อัปเดต 2 อาคาร, นำตึกที่ถูกลบใน LIVE ออก 3 อาคาร"
	if got != want {
		t.Fatalf("expected %q, got %q", want, got)
	}
}

func TestDepartmentsDiffer(t *testing.T) {
	cat1 := uint(1)
	cat2 := uint(2)

	t.Run("treats identical multisets in different order and different IDs as equal", func(t *testing.T) {
		a := []models.Department{
			{ID: 1, NodeID: 100, CategoryID: &cat1, Name: "ตึกตา", Floor: "ชั้น 6", Phone: "1066-7"},
			{ID: 2, NodeID: 100, CategoryID: nil, Name: "ตึกนรีเวชกรรม", Floor: "ชั้น 8", Phone: "1086-7"},
		}
		b := []models.Department{
			{ID: 50, NodeID: 200, CategoryID: nil, Name: " ตึกนรีเวชกรรม ", Floor: "ชั้น 8", Phone: "1086-7"},
			{ID: 51, NodeID: 200, CategoryID: &cat1, Name: "ตึกตา", Floor: "ชั้น 6", Phone: "1066-7"},
		}
		if departmentsDiffer(a, b) {
			t.Fatalf("expected identical department multisets to be considered equal")
		}
	})

	t.Run("detects floor, phone, category, or count changes", func(t *testing.T) {
		base := []models.Department{
			{ID: 1, NodeID: 100, CategoryID: &cat1, Name: "ตึกตา", Floor: "ชั้น 6", Phone: "1066-7"},
		}
		floorChanged := []models.Department{
			{ID: 2, NodeID: 200, CategoryID: &cat1, Name: "ตึกตา", Floor: "ชั้น 7", Phone: "1066-7"},
		}
		catChanged := []models.Department{
			{ID: 2, NodeID: 200, CategoryID: &cat2, Name: "ตึกตา", Floor: "ชั้น 6", Phone: "1066-7"},
		}
		added := []models.Department{
			{ID: 2, NodeID: 200, CategoryID: &cat1, Name: "ตึกตา", Floor: "ชั้น 6", Phone: "1066-7"},
			{ID: 3, NodeID: 200, CategoryID: nil, Name: "คลินิกนมแม่", Floor: "ชั้น 9", Phone: "1098"},
		}

		if !departmentsDiffer(base, floorChanged) {
			t.Fatalf("expected floor change to be detected")
		}
		if !departmentsDiffer(base, catChanged) {
			t.Fatalf("expected category change to be detected")
		}
		if !departmentsDiffer(base, added) {
			t.Fatalf("expected added department to be detected")
		}
	})
}
