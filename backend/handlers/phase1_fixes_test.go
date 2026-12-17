package handlers

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"hospital-nav-backend/models"
)

func TestBuildUpdateBuildingFrom3DSQLAndNullIsland(t *testing.T) {
	t.Run("includes explicit PostGIS geom update and name when provided", func(t *testing.T) {
		query, args := buildUpdateBuildingFrom3DSQL(33, map3DNodeSync{
			NodeID: 3529,
			Name:   "ตึก 10 ชั้น (ตึกร่มเย็น)",
			Lat:    17.163663,
			Lng:    104.157557,
		})
		if !strings.Contains(query, "geom = ST_SetSRID(ST_MakePoint(?, ?), 4326)") {
			t.Fatalf("expected raw SQL to update PostGIS geom, got:\n%s", query)
		}
		if !strings.Contains(query, "name = ?") {
			t.Fatalf("expected raw SQL to update name when non-empty, got:\n%s", query)
		}
		if !strings.Contains(query, "RETURNING") {
			t.Fatalf("expected RETURNING clause, got:\n%s", query)
		}
		wantArgs := []any{
			17.163663,
			104.157557,
			104.157557, // lng first for ST_MakePoint(lng, lat)
			17.163663,  // lat second
			"ตึก 10 ชั้น (ตึกร่มเย็น)",
			uint(3529),
			uint(33),
		}
		if !reflect.DeepEqual(args, wantArgs) {
			t.Fatalf("args mismatch:\n got: %#v\nwant: %#v", args, wantArgs)
		}
	})

	t.Run("omits name assignment when Name is empty while still updating geom", func(t *testing.T) {
		query, args := buildUpdateBuildingFrom3DSQL(33, map3DNodeSync{
			NodeID: 3530,
			Name:   "",
			Lat:    17.163419,
			Lng:    104.158319,
		})
		if !strings.Contains(query, "geom = ST_SetSRID(ST_MakePoint(?, ?), 4326)") {
			t.Fatalf("expected raw SQL to update PostGIS geom, got:\n%s", query)
		}
		if strings.Contains(query, "name = ?") {
			t.Fatalf("expected name assignment to be omitted when empty, got:\n%s", query)
		}
		if len(args) != 6 || args[2] != 104.158319 || args[3] != 17.163419 {
			t.Fatalf("unexpected args for unnamed update: %#v", args)
		}
	})

	t.Run("collectMap3DNodeCreates skips (0,0) and near-Null-Island coordinates", func(t *testing.T) {
		creates, err := collectMap3DNodeCreates(Map3DOverridesPayload{
			Overrides: map[string]Building3DOverride{
				"zero":        {ID: "zero", Name: "Zero", CenterLat: 0, CenterLng: 0},
				"near-zero":   {ID: "near-zero", Name: "NearZero", CenterLat: 0.0005, CenterLng: -0.0005},
				"valid-bldg":  {ID: "valid-bldg", Name: "อาคารจริง", CenterLat: 17.1635, CenterLng: 104.1582},
				"edge-of-box": {ID: "edge-of-box", Name: "OutsideBox", CenterLat: 0.002, CenterLng: 0.0},
			},
			CustomParts: []Custom3DPart{
				{ID: "part-zero", Name: "PartZero", CenterLat: 0, CenterLng: 0},
				{ID: "part-near", Name: "PartNear", CenterLat: -0.0009, CenterLng: 0.0009},
				{ID: "part-valid", Name: "PartValid", CenterLat: 17.1640, CenterLng: 104.1590},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(creates) != 3 {
			t.Fatalf("expected 3 valid creates (skipping 4 Null Island entries), got %d: %+v", len(creates), creates)
		}
		names := map[string]bool{}
		for _, c := range creates {
			names[c.Name] = true
		}
		for _, want := range []string{"อาคารจริง", "OutsideBox", "PartValid"} {
			if !names[want] {
				t.Fatalf("missing expected create %q in %+v", want, creates)
			}
		}
	})
}

func TestReadMap3DPayloadUnlockedFailsClosedOnCorruptJSON(t *testing.T) {
	tmpDir := t.TempDir()
	t.Chdir(tmpDir)

	dir := filepath.Join(tmpDir, map3DOverridesDir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("failed to create temp map3d dir: %v", err)
	}

	corruptPath := map3DVersionFilePath(999)
	if err := os.WriteFile(corruptPath, []byte(`{"overrides": {"broken": `), 0o644); err != nil {
		t.Fatalf("failed to write corrupt file: %v", err)
	}

	if _, err := readMap3DPayloadUnlocked(999); err == nil {
		t.Fatal("expected error when reading corrupt 3D overrides JSON, got nil")
	}

	// Missing file for a brand-new version should still succeed with an empty payload.
	emptyPayload, err := readMap3DPayloadUnlocked(1000)
	if err != nil {
		t.Fatalf("expected nil error for missing version file, got: %v", err)
	}
	if emptyPayload.Overrides == nil || len(emptyPayload.Overrides) != 0 {
		t.Fatalf("expected empty non-nil overrides map, got: %#v", emptyPayload.Overrides)
	}
}

func TestCrossVersionNodeMappingAndRemapping(t *testing.T) {
	uptr := func(v uint) *uint { return &v }

	t.Run("maps via lineage (forward, reverse, shared ancestor), name+proximity, and waypoint fallback", func(t *testing.T) {
		oldNodes := []models.MapNode{
			// 10 -> 110 via direct forward source_node_id (even after rename)
			{ID: 10, Name: "ตึกเก่าชื่อเดิม", IsBuilding: true, Lat: 17.1630, Lng: 104.1580},
			// 11 -> 111 via reverse source_node_id (old cloned from new)
			{ID: 11, SourceNodeID: uptr(111), Name: "ตึกรีเวิร์ส", IsBuilding: true, Lat: 17.1631, Lng: 104.1581},
			// 12 -> 112 via shared ancestor 5 (sibling drafts)
			{ID: 12, SourceNodeID: uptr(5), Name: "ตึกพี่น้อง", IsBuilding: true, Lat: 17.1632, Lng: 104.1582},
			// 13 & 14 share duplicate name "อาคารพักญาติ" -> disambiguated by proximity
			{ID: 13, Name: "อาคารพักญาติ", IsBuilding: true, Lat: 17.16194, Lng: 104.15870},
			{ID: 14, Name: "อาคารพักญาติ", IsBuilding: true, Lat: 17.16179, Lng: 104.15863},
			// 20 -> 120 waypoint fallback (same type, floor, <= 2m, mapped building 10 -> 110)
			{ID: 20, IsBuilding: false, NodeType: "building_entrance", Floor: "1", BuildingNodeID: uptr(10), Lat: 17.16300, Lng: 104.15800},
			// 99 -> unmapped (no match in new version)
			{ID: 99, Name: "ตึกที่ถูกลบ", IsBuilding: true, Lat: 17.1690, Lng: 104.1600},
		}
		newNodes := []models.MapNode{
			{ID: 110, SourceNodeID: uptr(10), Name: "ตึกใหม่เปลี่ยนชื่อ", IsBuilding: true, Lat: 17.1650, Lng: 104.1590},
			{ID: 111, Name: "ตึกรีเวิร์ส", IsBuilding: true, Lat: 17.1631, Lng: 104.1581},
			{ID: 112, SourceNodeID: uptr(5), Name: "ตึกพี่น้อง v2", IsBuilding: true, Lat: 17.1632, Lng: 104.1582},
			// Intentionally reversed ID order vs proximity
			{ID: 113, Name: "อาคารพักญาติ", IsBuilding: true, Lat: 17.16179, Lng: 104.15863},
			{ID: 114, Name: "อาคารพักญาติ", IsBuilding: true, Lat: 17.16194, Lng: 104.15870},
			{ID: 120, IsBuilding: false, NodeType: "building_entrance", Floor: "1", BuildingNodeID: uptr(110), Lat: 17.163005, Lng: 104.15800},
		}

		got := buildCrossVersionNodeMap(oldNodes, newNodes, nil)
		want := map[uint]uint{
			10: 110,
			11: 111,
			12: 112,
			13: 114,
			14: 113,
			20: 120,
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("cross-version mapping mismatch:\n got: %#v\nwant: %#v", got, want)
		}
	})

	t.Run("remapBuildingIDs maps, deduplicates, and preserves unmapped IDs", func(t *testing.T) {
		oldToNew := map[uint]uint{10: 110, 11: 111}
		oldSet := map[uint]bool{10: true, 11: true, 99: true}

		updated, changed, unmapped := remapBuildingIDs([]uint{10, 99, 110, 0, 11, 500}, oldToNew, oldSet)
		if !changed {
			t.Fatal("expected changed=true")
		}
		// 10->110, 99 preserved (unmapped in oldSet), duplicate 110 removed, 0 removed, 11->111, 500 preserved (other version)
		wantUpdated := []uint{110, 99, 111, 500}
		if !reflect.DeepEqual(updated, wantUpdated) {
			t.Fatalf("updated IDs mismatch: got %v, want %v", updated, wantUpdated)
		}
		wantUnmapped := []uint{99}
		if !reflect.DeepEqual(unmapped, wantUnmapped) {
			t.Fatalf("unmapped IDs mismatch: got %v, want %v", unmapped, wantUnmapped)
		}
	})

	t.Run("remapAnnouncementTargetID handles mapped, unmapped, empty, and non-numeric", func(t *testing.T) {
		oldToNew := map[uint]uint{10: 110}
		oldSet := map[uint]bool{10: true, 99: true}

		if next, changed, unmapped := remapAnnouncementTargetID("10", oldToNew, oldSet); next != "110" || !changed || unmapped != 0 {
			t.Fatalf("unexpected result for mapped ID: next=%q changed=%v unmapped=%d", next, changed, unmapped)
		}
		if next, changed, unmapped := remapAnnouncementTargetID("99", oldToNew, oldSet); next != "99" || changed || unmapped != 99 {
			t.Fatalf("unexpected result for unmapped ID: next=%q changed=%v unmapped=%d", next, changed, unmapped)
		}
		if next, changed, unmapped := remapAnnouncementTargetID("", oldToNew, oldSet); next != "" || changed || unmapped != 0 {
			t.Fatalf("unexpected result for empty: next=%q changed=%v unmapped=%d", next, changed, unmapped)
		}
		if next, changed, unmapped := remapAnnouncementTargetID("bldg-er", oldToNew, oldSet); next != "bldg-er" || changed || unmapped != 0 {
			t.Fatalf("unexpected result for non-numeric: next=%q changed=%v unmapped=%d", next, changed, unmapped)
		}
	})

	t.Run("resolveNodeAliasFromMap handles 1-hop, multi-hop, cycles, and missing", func(t *testing.T) {
		aliases := map[uint]uint{
			1:  2,
			2:  3,
			10: 11,
			11: 10, // cycle
			20: 20, // self-cycle
		}
		if got, ok := resolveNodeAliasFromMap(2, aliases, 10); !ok || got != 3 {
			t.Fatalf("expected 2->3, got %d (ok=%v)", got, ok)
		}
		if got, ok := resolveNodeAliasFromMap(1, aliases, 10); !ok || got != 3 {
			t.Fatalf("expected 1->3, got %d (ok=%v)", got, ok)
		}
		if got, ok := resolveNodeAliasFromMap(10, aliases, 10); ok {
			t.Fatalf("expected cycle to fail safely, got %d", got)
		}
		if got, ok := resolveNodeAliasFromMap(20, aliases, 10); ok {
			t.Fatalf("expected self-cycle to fail safely, got %d", got)
		}
		if got, ok := resolveNodeAliasFromMap(999, aliases, 10); ok {
			t.Fatalf("expected missing alias to return false, got %d", got)
		}
	})
}

func TestBuildClonedVersionName(t *testing.T) {
	now := time.Date(2026, 12, 17, 15, 30, 0, 0, time.UTC)

	t.Run("strips repeated prefixes and stacked timestamps", func(t *testing.T) {
		v29Name := "ฉบับร่างจาก ฉบับร่างจาก ชุดเส้นทางใหม่จาก ชุดเส้นทางใหม่จาก ฉบับร่างจาก ฉบับร่างจาก ชุดร่างเวอร์ชั่นสุดยอด (03/12 15:05) (09/12 09:29) (11/12 11:52) (14/12 09:17)"
		got := buildClonedVersionName(v29Name, now)
		want := "ฉบับร่างจาก ชุดร่างเวอร์ชั่นสุดยอด (17/12 15:30)"
		if got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})

	t.Run("falls back to default base name when stripped to empty", func(t *testing.T) {
		got := buildClonedVersionName("ฉบับร่างจาก (15/12 16:15)", now)
		want := "ฉบับร่างจาก แผนที่ (17/12 15:30)"
		if got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})

	t.Run("truncates long Thai names safely to <= 255 UTF-8 runes", func(t *testing.T) {
		longName := strings.Repeat("อาคารโรงพยาบาลสกลนคร", 30)
		got := buildClonedVersionName(longName, now)
		if !utf8.ValidString(got) {
			t.Fatal("resulting string is not valid UTF-8")
		}
		if rc := utf8.RuneCountInString(got); rc > 255 {
			t.Fatalf("expected <= 255 runes, got %d", rc)
		}
		if !strings.HasSuffix(got, "... (17/12 15:30)") {
			t.Fatalf("expected ellipsis + timestamp suffix, got %q", got)
		}
	})
}

func TestCloneDepartmentForNodePreservesCategoryID(t *testing.T) {
	catID := uint(4)
	orig := models.Department{
		ID:             781,
		NodeID:         3529,
		CategoryID:     &catID,
		Name:           "NICU",
		Floor:          "ชั้น 1",
		OperatingHours: "24 ชม.",
		Phone:          "042-176-000",
		Keywords:       "NICU, ทารก",
	}

	cloned := cloneDepartmentForNode(orig, 4001)
	if cloned.ID != 0 {
		t.Fatalf("expected cloned ID to be 0 for new insert, got %d", cloned.ID)
	}
	if cloned.NodeID != 4001 {
		t.Fatalf("expected NodeID 4001, got %d", cloned.NodeID)
	}
	if cloned.CategoryID == nil || *cloned.CategoryID != 4 {
		t.Fatalf("expected CategoryID 4, got %v", cloned.CategoryID)
	}
	// Mutating original pointer must not affect clone
	catID = 99
	if *cloned.CategoryID != 4 {
		t.Fatalf("expected deep-copied CategoryID 4, got %d", *cloned.CategoryID)
	}

	// Nil CategoryID stays nil
	orig.CategoryID = nil
	clonedNil := cloneDepartmentForNode(orig, 4002)
	if clonedNil.CategoryID != nil {
		t.Fatalf("expected nil CategoryID, got %v", *clonedNil.CategoryID)
	}
}
