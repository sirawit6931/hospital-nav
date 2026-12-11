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
