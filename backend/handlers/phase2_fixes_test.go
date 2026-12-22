package handlers

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hospital-nav-backend/models"
	"hospital-nav-backend/services"
)

func TestParseOptionalTimeBangkokAndPatchAnnouncement(t *testing.T) {
	sptr := func(s string) *string { return &s }

	t.Run("parseOptionalTime interprets naive datetime-local in Asia/Bangkok (UTC+7)", func(t *testing.T) {
		got, err := parseOptionalTime(sptr("2026-12-17T08:30"))
		if err != nil || got == nil {
			t.Fatalf("unexpected error: %v", err)
		}
		_, offset := got.Zone()
		if offset != 7*3600 {
			t.Fatalf("expected UTC+7 offset (25200), got %d", offset)
		}
		wantUTC := time.Date(2026, 12, 17, 1, 30, 0, 0, time.UTC)
		if !got.UTC().Equal(wantUTC) {
			t.Fatalf("expected %s UTC, got %s UTC", wantUTC, got.UTC())
		}
	})

	t.Run("parseOptionalTime preserves explicit RFC3339 offset", func(t *testing.T) {
		got, err := parseOptionalTime(sptr("2026-12-17T08:30:00Z"))
		if err != nil || got == nil {
			t.Fatalf("unexpected error: %v", err)
		}
		wantUTC := time.Date(2026, 12, 17, 8, 30, 0, 0, time.UTC)
		if !got.UTC().Equal(wantUTC) {
			t.Fatalf("expected %s UTC, got %s UTC", wantUTC, got.UTC())
		}
	})

	t.Run("applyAnnouncementPatch preserves omitted fields and clears explicit null", func(t *testing.T) {
		start := time.Date(2026, 12, 17, 9, 0, 0, 0, bangkokLocation)
		end := time.Date(2026, 12, 20, 17, 0, 0, 0, bangkokLocation)
		item := models.Announcement{
			ID:               1,
			Title:            "หัวข้อเดิม",
			Message:          "ข้อความเดิม",
			Level:            "warning",
			IsActive:         true,
			Images:           models.JSONB(`["/uploads/a.jpg"]`),
			TargetBuildingID: "3529",
			StartsAt:         &start,
			ExpiresAt:        &end,
		}

		// Partial PATCH updating only is_active must preserve every other field
		var fields map[string]json.RawMessage
		_ = json.Unmarshal([]byte(`{"is_active": false}`), &fields)
		imgProvided, err := applyAnnouncementPatch(&item, fields)
		if err != nil {
			t.Fatalf("unexpected patch error: %v", err)
		}
		if imgProvided {
			t.Fatal("expected imagesProvided=false")
		}
		if item.IsActive || item.Title != "หัวข้อเดิม" || item.Message != "ข้อความเดิม" ||
			item.Level != "warning" || item.TargetBuildingID != "3529" ||
			item.StartsAt == nil || item.ExpiresAt == nil {
			t.Fatalf("partial patch unexpectedly overwrote fields: %+v", item)
		}

		// Explicit null clears expires_at, naive starts_at parses as UTC+7
		fields = nil
		_ = json.Unmarshal([]byte(`{"starts_at": "2026-12-18T10:00", "expires_at": null}`), &fields)
		if _, err := applyAnnouncementPatch(&item, fields); err != nil {
			t.Fatalf("unexpected patch error: %v", err)
		}
		if item.ExpiresAt != nil {
			t.Fatalf("expected expires_at to be cleared, got %v", item.ExpiresAt)
		}
		if item.StartsAt == nil || !item.StartsAt.UTC().Equal(time.Date(2026, 12, 18, 3, 0, 0, 0, time.UTC)) {
			t.Fatalf("expected starts_at 2026-12-18T03:00Z, got %v", item.StartsAt)
		}

		// Reject clearing all content (title + message + images)
		fields = nil
		_ = json.Unmarshal([]byte(`{"title": "", "message": "", "images": []}`), &fields)
		if _, err := applyAnnouncementPatch(&item, fields); err == nil {
			t.Fatal("expected error when clearing all announcement content")
		}
	})
}

func TestRoutingFilterDisabledBuildingsAndBestTotalSnapEdge(t *testing.T) {
	t.Run("filterEffectiveActiveEdges excludes edges to inactive building when computing degree", func(t *testing.T) {
		closedBldgID := uint(10)
		nodes := []models.MapNode{
			{ID: 1, IsBuilding: false, IsActive: true, NodeType: "junction"},
			{ID: 2, IsBuilding: false, IsActive: true, NodeType: "junction"},
			// Orange arrival point linked to closed building 10, connected only to junction 2 and closed building 10
			{ID: 20, IsBuilding: false, IsActive: false, NodeType: "building_entrance", BuildingNodeID: &closedBldgID},
			{ID: 10, IsBuilding: true, IsActive: false, NodeType: "building"},
		}
		edges := []models.MapEdge{
			{ID: 100, FromNode: 1, ToNode: 2, DistanceM: 10, IsActive: true},
			{ID: 101, FromNode: 2, ToNode: 20, DistanceM: 5, IsActive: true},  // dead-end spur -> must be pruned
			{ID: 102, FromNode: 20, ToNode: 10, DistanceM: 3, IsActive: true}, // edge to closed building -> must be pruned
		}

		effective, _ := filterEffectiveActiveEdges(edges, nodes)
		if len(effective) != 1 || effective[0].ID != 100 {
			t.Fatalf("expected only edge #100 to remain (spur #101 pruned), got %+v", effective)
		}
	})

	t.Run("selectReachableSnapEdge picks lower total effective cost over slightly closer detour edge", func(t *testing.T) {
		baseLat, baseLng := 17.16300, 104.15800
		userLat, userLng := baseLat, baseLng

		// Edge 101 (A-B) is ~2.2m north of user, but connects through a far-north detour node (500m) to target 99
		a := models.MapNode{ID: 1, Lat: baseLat + 0.00002, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction"}
		b := models.MapNode{ID: 2, Lat: baseLat + 0.00002, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction"}
		detour := models.MapNode{ID: 50, Lat: baseLat + 0.00250, Lng: baseLng + 0.00250, IsActive: true, NodeType: "junction"}
		// Edge 102 (C-D) is ~6.7m south of user (4.5m farther), and goes directly 10m to target 99
		c := models.MapNode{ID: 3, Lat: baseLat - 0.00006, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction"}
		d := models.MapNode{ID: 4, Lat: baseLat - 0.00006, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction"}
		target := models.MapNode{ID: 99, Lat: baseLat - 0.00015, Lng: baseLng + 0.00005, IsBuilding: true, IsActive: true, NodeType: "building"}

		nodeMap := map[uint]models.MapNode{1: a, 2: b, 50: detour, 3: c, 4: d, 99: target}
		edges := []models.MapEdge{
			{ID: 101, FromNode: 1, ToNode: 2, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true},
			{ID: 201, FromNode: 2, ToNode: 50, DistanceM: 250, IsActive: true, IsWheelchairFriendly: true},
			{ID: 203, FromNode: 50, ToNode: 99, DistanceM: 250, IsActive: true, IsWheelchairFriendly: true},
			{ID: 102, FromNode: 3, ToNode: 4, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true},
			{ID: 202, FromNode: 4, ToNode: 99, DistanceM: 10, IsActive: true, IsWheelchairFriendly: true},
		}

		opts := services.RoutingOptions{}
		reachPrimary := services.ComputeReachableNodes(edges, []uint{99}, opts)
		sel, ok := selectReachableSnapEdge(userLat, userLng, edges, nodeMap, target, []uint{99}, reachPrimary, reachPrimary, opts)
		if !ok {
			t.Fatal("expected reachable snap edge")
		}
		if sel.Edge.ID != 102 {
			t.Fatalf("expected shorter-total edge #102 to beat closer detour edge #101, got #%d", sel.Edge.ID)
		}
	})

	t.Run("selectReachableSnapEdge honors prefer_covered when comparing Top-K candidates", func(t *testing.T) {
		baseLat, baseLng := 17.16300, 104.15800
		userLat, userLng := baseLat, baseLng

		// Uncovered edge ~1.1m away, 100m to target
		a := models.MapNode{ID: 1, Lat: baseLat + 0.00001, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction"}
		b := models.MapNode{ID: 2, Lat: baseLat + 0.00001, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction"}
		// Covered edge ~2.2m away, 100m covered (82m weighted) to target
		c := models.MapNode{ID: 3, Lat: baseLat - 0.00002, Lng: baseLng - 0.00005, IsActive: true, NodeType: "junction"}
		d := models.MapNode{ID: 4, Lat: baseLat - 0.00002, Lng: baseLng + 0.00005, IsActive: true, NodeType: "junction"}
		target := models.MapNode{ID: 99, Lat: baseLat - 0.00100, Lng: baseLng + 0.00005, IsBuilding: true, IsActive: true, NodeType: "building"}

		nodeMap := map[uint]models.MapNode{1: a, 2: b, 3: c, 4: d, 99: target}
		edges := []models.MapEdge{
			{ID: 101, FromNode: 1, ToNode: 2, DistanceM: 10, IsActive: true, IsCovered: false},
			{ID: 201, FromNode: 2, ToNode: 99, DistanceM: 100, IsActive: true, IsCovered: false},
			{ID: 102, FromNode: 3, ToNode: 4, DistanceM: 10, IsActive: true, IsCovered: true},
			{ID: 202, FromNode: 4, ToNode: 99, DistanceM: 100, IsActive: true, IsCovered: true},
		}

		opts := services.RoutingOptions{PreferCovered: true}
		reach := services.ComputeReachableNodes(edges, []uint{99}, opts)
		sel, ok := selectReachableSnapEdge(userLat, userLng, edges, nodeMap, target, []uint{99}, reach, reach, opts)
		if !ok {
			t.Fatal("expected reachable snap edge")
		}
		if sel.Edge.ID != 102 {
			t.Fatalf("expected covered edge #102 to win with prefer_covered=true, got #%d", sel.Edge.ID)
		}
	})
}

func TestAuthPasswordByteLimitAndRateMapCap(t *testing.T) {
	t.Run("validateNewPassword enforces 8 runes min, 72 bytes max, and non-equal", func(t *testing.T) {
		if err := validateNewPassword("short77", "oldpass123"); err == nil {
			t.Fatal("expected error for < 8 runes")
		}
		if err := validateNewPassword("samepass1", "samepass1"); err == nil {
			t.Fatal("expected error when new == current")
		}
		if err := validateNewPassword(strings.Repeat("a", 72), "oldpass123"); err != nil {
			t.Fatalf("expected 72-byte ASCII password to pass, got: %v", err)
		}
		if err := validateNewPassword(strings.Repeat("a", 73), "oldpass123"); err == nil {
			t.Fatal("expected 73-byte ASCII password to fail")
		}
		// 25 Thai chars = 75 UTF-8 bytes > 72
		if err := validateNewPassword(strings.Repeat("ก", 25), "oldpass123"); err == nil {
			t.Fatal("expected 75-byte Thai password to fail")
		}
	})

	t.Run("loginRateMap stays capped at maxLoginRateEntries without clearing all active entries", func(t *testing.T) {
		loginRateMu.Lock()
		origMap := loginRateMap
		origPrune := lastLoginRatePrune
		loginRateMap = make(map[string]*loginAttemptRecord, maxLoginRateEntries)
		now := time.Now()
		lastLoginRatePrune = now
		for i := 0; i < maxLoginRateEntries; i++ {
			loginRateMap[fmt.Sprintf("10.0.%d.%d", i/256, i%256)] = &loginAttemptRecord{
				failures:    1,
				firstFailed: now.Add(-time.Duration(maxLoginRateEntries-i) * time.Millisecond),
			}
		}
		loginRateMu.Unlock()
		defer func() {
			loginRateMu.Lock()
			loginRateMap = origMap
			lastLoginRatePrune = origPrune
			loginRateMu.Unlock()
		}()

		recordLoginFailure("192.168.1.99")

		loginRateMu.Lock()
		size := len(loginRateMap)
		_, oldestExists := loginRateMap["10.0.0.0"]
		_, newestExists := loginRateMap["192.168.1.99"]
		_, otherExists := loginRateMap["10.0.15.255"]
		loginRateMu.Unlock()

		if size != maxLoginRateEntries {
			t.Fatalf("expected size capped at %d, got %d", maxLoginRateEntries, size)
		}
		if oldestExists {
			t.Fatal("expected oldest entry 10.0.0.0 to be evicted")
		}
		if !newestExists || !otherExists {
			t.Fatal("expected newest and non-oldest active entries to remain")
		}
	})
}

func TestRestoreBackupValidationAndStale3DCleanup(t *testing.T) {
	baseEmpty := `"categories":[],"departments":[],"service_points":[],"announcements":[],"survey_tracks":[]`

	t.Run("rejects 0 or 2 live versions when map_versions present", func(t *testing.T) {
		zeroLive := []byte(fmt.Sprintf(`{"map_versions":[{"id":1,"name":"D1","is_live":false}],"map_nodes":[],"map_edges":[],%s}`, baseEmpty))
		if _, err := parseAndValidateBackupRestorePayload(zeroLive); err == nil {
			t.Fatal("expected error for 0 live versions")
		}
		twoLive := []byte(fmt.Sprintf(`{"map_versions":[{"id":1,"name":"L1","is_live":true},{"id":2,"name":"L2","is_live":true}],"map_nodes":[],"map_edges":[],%s}`, baseEmpty))
		if _, err := parseAndValidateBackupRestorePayload(twoLive); err == nil {
			t.Fatal("expected error for 2 live versions")
		}
	})

	t.Run("rejects self-loop and cross-version edges", func(t *testing.T) {
		selfLoop := []byte(fmt.Sprintf(`{
			"map_versions":[{"id":1,"name":"L1","is_live":true}],
			"map_nodes":[{"id":1,"version_id":1,"lat":17.16,"lng":104.15}],
			"map_edges":[{"id":10,"version_id":1,"from_node":1,"to_node":1,"distance_m":5}],
			%s}`, baseEmpty))
		if _, err := parseAndValidateBackupRestorePayload(selfLoop); err == nil {
			t.Fatal("expected error for self-loop edge")
		}

		crossVer := []byte(fmt.Sprintf(`{
			"map_versions":[{"id":1,"name":"L1","is_live":true},{"id":2,"name":"D2","is_live":false}],
			"map_nodes":[{"id":1,"version_id":1,"lat":17.16,"lng":104.15},{"id":2,"version_id":2,"lat":17.17,"lng":104.16}],
			"map_edges":[{"id":10,"version_id":1,"from_node":1,"to_node":2,"distance_m":10}],
			%s}`, baseEmpty))
		if _, err := parseAndValidateBackupRestorePayload(crossVer); err == nil {
			t.Fatal("expected error for cross-version edge")
		}
	})

	t.Run("cleanupStaleMap3DVersionFilesUnlocked removes only unlisted version files", func(t *testing.T) {
		dir := t.TempDir()
		for _, name := range []string{
			"custom_3d_overrides.json",
			"custom_3d_overrides_v1.json",
			"custom_3d_overrides_v2.json",
			"custom_3d_overrides_v99.json",
			"notes.txt",
		} {
			if err := os.WriteFile(filepath.Join(dir, name), []byte("{}"), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		removed := cleanupStaleMap3DVersionFilesUnlocked(dir, map[uint]bool{1: true})
		if removed != 2 {
			t.Fatalf("expected 2 stale files removed, got %d", removed)
		}
		for _, kept := range []string{"custom_3d_overrides.json", "custom_3d_overrides_v1.json", "notes.txt"} {
			if _, err := os.Stat(filepath.Join(dir, kept)); err != nil {
				t.Fatalf("expected %s to remain, err=%v", kept, err)
			}
		}
		for _, gone := range []string{"custom_3d_overrides_v2.json", "custom_3d_overrides_v99.json"} {
			if _, err := os.Stat(filepath.Join(dir, gone)); !os.IsNotExist(err) {
				t.Fatalf("expected %s to be deleted", gone)
			}
		}
	})
}

func TestVersionDiffDetectsDepartmentAndKeywordEdits(t *testing.T) {
	oldNodes := []models.MapNode{{ID: 1, Name: "ตึก A", IsBuilding: true, Keywords: "kw1", Lat: 17.16, Lng: 104.15}}
	newNodesSame := []models.MapNode{{ID: 101, Name: "ตึก A", IsBuilding: true, Keywords: "kw1", Lat: 17.16, Lng: 104.15}}
	newNodesKw := []models.MapNode{{ID: 101, Name: "ตึก A", IsBuilding: true, Keywords: "kw1, ใหม่", Lat: 17.16, Lng: 104.15}}

	diffKw := compareMapVersionSnapshotsWithDepartments(oldNodes, newNodesKw, nil, nil, nil, nil, defaultMap3DPayload(), defaultMap3DPayload())
	if !diffKw.HasChanges || diffKw.BuildingsModified != 1 {
		t.Fatalf("expected keyword edit to trigger HasChanges (BuildingsModified=1), got %+v", diffKw)
	}

	oldDepts := []models.Department{{ID: 1, NodeID: 1, Name: "OPD", Floor: "1"}}
	newDepts := []models.Department{{ID: 2, NodeID: 101, Name: "OPD", Floor: "1"}, {ID: 3, NodeID: 101, Name: "ER", Floor: "1"}}
	diffDept := compareMapVersionSnapshotsWithDepartments(oldNodes, newNodesSame, nil, nil, oldDepts, newDepts, defaultMap3DPayload(), defaultMap3DPayload())
	if !diffDept.HasChanges || diffDept.DepartmentsAdded != 1 || diffDept.DepartmentsRemoved != 0 {
		t.Fatalf("expected department addition to be detected, got %+v", diffDept)
	}
	if !strings.Contains(diffDept.SummaryText, "แผนก/คลินิก") {
		t.Fatalf("expected summary to mention departments, got %q", diffDept.SummaryText)
	}
}

func TestParseEdgeSplitRollbackPayload(t *testing.T) {
	beforeRaw, _ := json.Marshal(models.MapEdge{ID: 50, FromNode: 1, ToNode: 2, DistanceM: 20})
	afterRaw, _ := json.Marshal(splitEdgeResponse{
		DeletedEdgeID: 50,
		Node:          models.MapNode{ID: 99},
		Edges:         []models.MapEdge{{ID: 51, FromNode: 1, ToNode: 99}, {ID: 52, FromNode: 99, ToNode: 2}},
	})
	before, after, childIDs, err := parseEdgeSplitRollbackPayload(beforeRaw, afterRaw)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if before.ID != 50 || after.Node.ID != 99 || len(childIDs) != 2 {
		t.Fatalf("unexpected parsed split rollback payload: before=%+v after=%+v childIDs=%v", before, after, childIDs)
	}

	// Reject missing child edges
	emptyAfter, _ := json.Marshal(splitEdgeResponse{DeletedEdgeID: 50, Node: models.MapNode{ID: 99}})
	if _, _, _, err := parseEdgeSplitRollbackPayload(beforeRaw, emptyAfter); err == nil {
		t.Fatal("expected error when after_json has no child edges")
	}
}

func TestStreamAnalyticsEventsCSVBatched(t *testing.T) {
	var buf bytes.Buffer
	tid := uint(10)
	ts := time.Date(2026, 12, 17, 1, 0, 0, 0, time.UTC)
	nodeNames := map[uint]string{10: "ตึก A"}

	err := streamAnalyticsEventsCSV(&buf, nodeNames, func(onBatch func([]models.AnalyticsEvent) error) error {
		if err := onBatch([]models.AnalyticsEvent{
			{ID: 1, EventType: "page_view", SessionID: "s1", CreatedAt: ts},
		}); err != nil {
			return err
		}
		return onBatch([]models.AnalyticsEvent{
			{ID: 2, EventType: "nav_start", SessionID: "s1", TargetNodeID: &tid, SearchQuery: "=SUM(A1)", CreatedAt: ts},
		})
	})
	if err != nil {
		t.Fatalf("unexpected stream error: %v", err)
	}
	data := buf.Bytes()
	if !bytes.HasPrefix(data, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatal("expected UTF-8 BOM prefix")
	}
	records, err := csv.NewReader(bytes.NewReader(data[3:])).ReadAll()
	if err != nil {
		t.Fatalf("failed to parse CSV: %v", err)
	}
	if len(records) != 3 {
		t.Fatalf("expected header + 2 rows = 3 records, got %d", len(records))
	}
	if records[2][4] != "ตึก A" {
		t.Fatalf("expected resolved target node name 'ตึก A', got %q", records[2][4])
	}
	if strings.HasPrefix(records[2][7], "=") {
		t.Fatalf("expected CSV formula cell to be sanitized, got %q", records[2][7])
	}

	// Propagates batch error cleanly
	var buf2 bytes.Buffer
	boom := errors.New("db disconnect")
	if err := streamAnalyticsEventsCSV(&buf2, nodeNames, func(onBatch func([]models.AnalyticsEvent) error) error {
		_ = onBatch([]models.AnalyticsEvent{{ID: 1, EventType: "page_view", CreatedAt: ts}})
		return boom
	}); !errors.Is(err, boom) {
		t.Fatalf("expected error %v, got %v", boom, err)
	}
}
