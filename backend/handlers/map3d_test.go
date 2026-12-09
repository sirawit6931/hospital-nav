package handlers

import (
	"bytes"
	"math"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"hospital-nav-backend/middleware"
	"hospital-nav-backend/models"
)

func TestCollectMap3DNodeSyncUsesMainBlocks(t *testing.T) {
	mainNodeID := uint(12)
	wingNodeID := uint(12)
	standaloneNodeID := uint(25)
	hiddenNodeID := uint(31)

	updates, err := collectMap3DNodeSync(Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"building-main": {
				ID:           "building-main",
				Name:         "Main building",
				CenterLat:    17.16,
				CenterLng:    104.15,
				LinkedNodeID: &mainNodeID,
			},
			"hidden-building": {
				ID:           "hidden-building",
				CenterLat:    17.17,
				CenterLng:    104.16,
				Hidden:       true,
				LinkedNodeID: &hiddenNodeID,
			},
		},
		CustomParts: []Custom3DPart{
			{
				ID:           "wing",
				IsWing:       true,
				CenterLat:    17.18,
				CenterLng:    104.17,
				LinkedNodeID: &wingNodeID,
			},
			{
				ID:           "standalone",
				Name:         "New building",
				CenterLat:    17.19,
				CenterLng:    104.18,
				LinkedNodeID: &standaloneNodeID,
			},
		},
	})
	if err != nil {
		t.Fatalf("collectMap3DNodeSync returned error: %v", err)
	}

	if len(updates) != 2 {
		t.Fatalf("expected 2 node updates, got %d", len(updates))
	}
	if updates[0].NodeID != 12 || updates[0].Lat != 17.16 || updates[0].Lng != 104.15 {
		t.Fatalf("unexpected main building update: %+v", updates[0])
	}
	if updates[1].NodeID != 25 || updates[1].Name != "New building" {
		t.Fatalf("unexpected standalone building update: %+v", updates[1])
	}
}

func TestCollectMap3DNodeSyncRejectsInvalidLinkedCoordinates(t *testing.T) {
	nodeID := uint(12)
	_, err := collectMap3DNodeSync(Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"building-main": {
				ID:           "building-main",
				CenterLat:    91,
				CenterLng:    104.15,
				LinkedNodeID: &nodeID,
			},
		},
	})
	if err == nil {
		t.Fatal("expected invalid coordinates to be rejected")
	}
}

func TestCollectMap3DNodeCreatesForUnlinkedBuildings(t *testing.T) {
	linkedNodeID := uint(44)
	payload := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"new-base-building": {
				ID:        "new-base-building",
				Name:      "Main building",
				CenterLat: 17.16,
				CenterLng: 104.15,
			},
			"hidden-building": {
				ID:        "hidden-building",
				CenterLat: 17.17,
				CenterLng: 104.16,
				Hidden:    true,
			},
			"linked-building": {
				ID:           "linked-building",
				CenterLat:    17.18,
				CenterLng:    104.17,
				LinkedNodeID: &linkedNodeID,
			},
		},
		CustomParts: []Custom3DPart{
			{
				ID:        "new-custom-building",
				Name:      "New building",
				CenterLat: 17.19,
				CenterLng: 104.18,
			},
			{
				ID:        "wing",
				IsWing:    true,
				CenterLat: 17.20,
				CenterLng: 104.19,
			},
		},
	}
	creates, err := collectMap3DNodeCreates(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeCreates returned error: %v", err)
	}

	if len(creates) != 2 {
		t.Fatalf("expected 2 new building records, got %d", len(creates))
	}
	if creates[0].OverrideID != "new-base-building" || creates[0].Name != "Main building" {
		t.Fatalf("unexpected base model creation: %+v", creates[0])
	}
	if !creates[1].IsCustomPart || creates[1].CustomPartIndex != 0 ||
		creates[1].Name != "New building" {
		t.Fatalf("unexpected custom model creation: %+v", creates[1])
	}

	payload.Overrides["new-base-building"] = Building3DOverride{
		ID:           "new-base-building",
		Name:         "Main building",
		CenterLat:    17.16,
		CenterLng:    104.15,
		LinkedNodeID: &linkedNodeID,
	}
	payload.CustomParts[0].LinkedNodeID = &linkedNodeID
	creates, err = collectMap3DNodeCreates(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeCreates returned error on linked models: %v", err)
	}
	if len(creates) != 0 {
		t.Fatalf("expected no duplicate building records after linking, got %d", len(creates))
	}
}

func TestMigrateLegacyMap3DFilesMovesOverridesSafely(t *testing.T) {
	origWd, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	tmpDir := t.TempDir()
	if err := os.Chdir(tmpDir); err != nil {
		t.Fatalf("chdir: %v", err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWd) })

	if err := os.MkdirAll("uploads", 0o755); err != nil {
		t.Fatalf("mkdir uploads: %v", err)
	}

	sampleJSON := `{"overrides":{"b1":{"id":"b1","opacity":0.5}},"custom_parts":[]}`
	if err := os.WriteFile(filepath.Join("uploads", "custom_3d_overrides_v20.json"), []byte(sampleJSON), 0o644); err != nil {
		t.Fatalf("write legacy override: %v", err)
	}
	if err := os.WriteFile(filepath.Join("uploads", "building_photo.jpg"), []byte("fakejpg"), 0o644); err != nil {
		t.Fatalf("write photo: %v", err)
	}

	if err := MigrateLegacyMap3DFiles(); err != nil {
		t.Fatalf("MigrateLegacyMap3DFiles failed: %v", err)
	}

	got, err := os.ReadFile(filepath.Join("data", "map3d", "custom_3d_overrides_v20.json"))
	if err != nil {
		t.Fatalf("expected migrated file in data/map3d: %v", err)
	}
	if string(got) != sampleJSON {
		t.Fatalf("migrated content mismatch: got %q, want %q", string(got), sampleJSON)
	}
	if _, err := os.Stat(filepath.Join("uploads", "custom_3d_overrides_v20.json")); !os.IsNotExist(err) {
		t.Fatalf("expected legacy JSON file removed from uploads/")
	}
	if _, err := os.Stat(filepath.Join("uploads", "building_photo.jpg")); err != nil {
		t.Fatalf("expected unrelated photo in uploads/ to remain intact: %v", err)
	}
}

func TestHasValidAdminSessionRejectsUnauthenticatedPreview(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("GET", "/api/buildings?preview_version_id=2", nil)

	if middleware.HasValidAdminSession(c) {
		t.Fatal("expected unauthenticated request to fail HasValidAdminSession")
	}
}

func TestMap3DOptimisticLockingRevisionCheck(t *testing.T) {
	origWd, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	tmpDir := t.TempDir()
	if err := os.Chdir(tmpDir); err != nil {
		t.Fatalf("chdir: %v", err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWd) })

	initial := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"b1": {ID: "b1", Name: "Building A", Height: 12},
		},
		CustomParts: []Custom3DPart{},
	}
	if err := writeMap3DPayloadUnlocked(map3DVersionFilePath(7), initial); err != nil {
		t.Fatalf("write initial payload: %v", err)
	}

	rev1 := computeMap3DRevision(initial)
	if rev1 == "" {
		t.Fatal("expected non-empty revision hash")
	}

	// Matching revision must succeed (no conflict)
	if _, conflict, err := verifyMap3DRevisionUnlocked(7, rev1); err != nil || conflict {
		t.Fatalf("expected matching revision to pass without conflict, got conflict=%v err=%v", conflict, err)
	}

	// Simulate another admin saving a newer change
	updated := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"b1": {ID: "b1", Name: "Building A", Height: 18},
		},
		CustomParts: []Custom3DPart{},
	}
	if err := writeMap3DPayloadUnlocked(map3DVersionFilePath(7), updated); err != nil {
		t.Fatalf("write updated payload: %v", err)
	}
	rev2 := computeMap3DRevision(updated)
	if rev2 == rev1 {
		t.Fatal("expected updated payload to produce a new revision token")
	}

	// Stale rev1 must be flagged as 409 Conflict
	curRev, conflict, err := verifyMap3DRevisionUnlocked(7, rev1)
	if err != nil {
		t.Fatalf("unexpected error on stale check: %v", err)
	}
	if !conflict || curRev != rev2 {
		t.Fatalf("expected conflict with current_revision=%q, got conflict=%v curRev=%q", rev2, conflict, curRev)
	}

	// Empty base_revision stays backward-compatible
	if _, conflict, err := verifyMap3DRevisionUnlocked(7, ""); err != nil || conflict {
		t.Fatalf("expected empty base_revision to remain backward-compatible, got conflict=%v err=%v", conflict, err)
	}
}

func TestDeleteUnreferencedFilesInDirPathSafety(t *testing.T) {
	tmpDir := t.TempDir()
	uploadsAbs := filepath.Join(tmpDir, "uploads")
	if err := os.MkdirAll(uploadsAbs, 0o755); err != nil {
		t.Fatalf("mkdir uploads: %v", err)
	}

	orphanPath := filepath.Join(uploadsAbs, "orphan.jpg")
	keepPath := filepath.Join(uploadsAbs, "shared.jpg")
	outsidePath := filepath.Join(tmpDir, "secret.txt")

	for _, p := range []string{orphanPath, keepPath, outsidePath} {
		if err := os.WriteFile(p, []byte("data"), 0o644); err != nil {
			t.Fatalf("write %s: %v", p, err)
		}
	}

	referenced := map[string]struct{}{
		"/uploads/shared.jpg": {},
	}
	candidates := []string{
		"/uploads/orphan.jpg",
		"/uploads/shared.jpg",
		"/uploads/../secret.txt",
		"../secret.txt",
	}

	deleted := deleteUnreferencedFilesInDir(uploadsAbs, candidates, referenced)
	if deleted != 1 {
		t.Fatalf("expected exactly 1 orphan file deleted, got %d", deleted)
	}
	if _, err := os.Stat(orphanPath); !os.IsNotExist(err) {
		t.Fatal("expected orphan.jpg to be deleted")
	}
	if _, err := os.Stat(keepPath); err != nil {
		t.Fatal("expected referenced shared.jpg to be preserved")
	}
	if _, err := os.Stat(outsidePath); err != nil {
		t.Fatal("expected outside file secret.txt to be untouched")
	}
}

func TestUploadImageRejectsOversizedFileCleanly(t *testing.T) {
	origWd, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	tmpDir := t.TempDir()
	if err := os.Chdir(tmpDir); err != nil {
		t.Fatalf("chdir: %v", err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWd) })

	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/api/admin/upload", UploadImage)

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", "huge.jpg")
	if err != nil {
		t.Fatalf("create form file: %v", err)
	}
	// Valid JPEG magic header + > 10MB payload
	jpegHeader := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00}
	_, _ = part.Write(jpegHeader)
	_, _ = part.Write(make([]byte, maxUploadFileSize+1024))
	_ = writer.Close()

	req := httptest.NewRequest(http.MethodPost, "/api/admin/upload", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 Request Entity Too Large, got %d (%s)", w.Code, w.Body.String())
	}
	entries, _ := os.ReadDir("uploads")
	if len(entries) != 0 {
		t.Fatalf("expected 0 partial files left in uploads/, found %d", len(entries))
	}
}

func TestResolveActorNameReadsUsernameFirst(t *testing.T) {
	gin.SetMode(gin.TestMode)

	w1 := httptest.NewRecorder()
	c1, _ := gin.CreateTestContext(w1)
	c1.Set("username", "nurse_somchai")
	if got := resolveActorName(c1); got != "nurse_somchai" {
		t.Fatalf("expected username 'nurse_somchai', got %q", got)
	}

	w2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(w2)
	c2.Set("admin_username", "legacy_staff")
	if got := resolveActorName(c2); got != "legacy_staff" {
		t.Fatalf("expected fallback 'legacy_staff', got %q", got)
	}

	w3 := httptest.NewRecorder()
	c3, _ := gin.CreateTestContext(w3)
	if got := resolveActorName(c3); got != "Admin" {
		t.Fatalf("expected default 'Admin', got %q", got)
	}
}

func TestParseBangkokDateRangeIncludesEarlyMorningThaiLogs(t *testing.T) {
	start, end, ok := parseBangkokDateRange("2026-12-05")
	if !ok {
		t.Fatal("expected valid Bangkok date range")
	}

	// 02:30 ICT on 2026-12-05 == 19:30 UTC on 2026-12-04 (must fall inside 2026-12-05 range!)
	earlyMorningUTC := time.Date(2026, 12, 4, 19, 30, 0, 0, time.UTC)
	if earlyMorningUTC.Before(start) || !earlyMorningUTC.Before(end) {
		t.Fatalf("expected %v (02:30 ICT) inside [%v, %v)", earlyMorningUTC, start, end)
	}

	// 23:30 ICT on 2026-12-04 == 16:30 UTC on 2026-12-04 (must fall BEFORE 2026-12-05 range!)
	prevNightUTC := time.Date(2026, 12, 4, 16, 30, 0, 0, time.UTC)
	if !prevNightUTC.Before(start) {
		t.Fatalf("expected %v (23:30 ICT prev day) before %v", prevNightUTC, start)
	}
}

func TestShouldRenewAdminSessionThreshold(t *testing.T) {
	now := time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)

	if middleware.ShouldRenewAdminSession(now, now.Add(45*time.Minute)) {
		t.Fatal("expected session with 45m left NOT to renew yet")
	}
	if !middleware.ShouldRenewAdminSession(now, now.Add(20*time.Minute)) {
		t.Fatal("expected session with 20m left (<30m) to trigger renewal")
	}
	if middleware.ShouldRenewAdminSession(now, now.Add(-1*time.Minute)) {
		t.Fatal("expected already-expired session NOT to renew")
	}
}

func TestHasDuplicateUndirectedEdge(t *testing.T) {
	edges := []models.MapEdge{
		{ID: 1, VersionID: 2, FromNode: 10, ToNode: 20},
		{ID: 2, VersionID: 3, FromNode: 30, ToNode: 40},
	}

	if !hasDuplicateUndirectedEdge(edges, 2, 10, 20) {
		t.Fatal("expected exact A->B duplicate in version 2 to be detected")
	}
	if !hasDuplicateUndirectedEdge(edges, 2, 20, 10) {
		t.Fatal("expected reversed B->A duplicate in version 2 to be detected")
	}
	if hasDuplicateUndirectedEdge(edges, 3, 10, 20) {
		t.Fatal("expected pair in different version 3 NOT to be flagged as duplicate")
	}
	if hasDuplicateUndirectedEdge(edges, 2, 10, 99) {
		t.Fatal("expected distinct pair NOT to be flagged as duplicate")
	}
}

func TestValidateMap3DPayloadDimensions(t *testing.T) {
	// Valid flat / 0-height / legacy items must pass cleanly
	validFlat := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"legacy_flat": {ID: "legacy_flat", Height: 0, BaseHeight: 0, WidthM: 0, DepthM: 0},
			"tower_10f":   {ID: "tower_10f", Height: 36, BaseHeight: 0, WidthM: 45, DepthM: 28, CenterLat: 17.1637, CenterLng: 104.1574},
		},
		CustomParts: []Custom3DPart{
			{ID: "skywalk_1", Height: 8, BaseHeight: 4, WidthM: 22, DepthM: 4},
		},
		CustomElements: []CustomMapElement{
			{ID: "label_1", Kind: "label", Height: 0, RadiusM: 0},
		},
	}
	if err := validateMap3DPayloadDimensions(validFlat); err != nil {
		t.Fatalf("expected valid flat/3D payload to pass, got error: %v", err)
	}

	// Negative height must be rejected
	negHeight := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"bad_neg": {ID: "bad_neg", Height: -5},
		},
	}
	if err := validateMap3DPayloadDimensions(negHeight); err == nil {
		t.Fatal("expected negative height to be rejected")
	}

	// NaN / Inf must be rejected
	nanPayload := Map3DOverridesPayload{
		CustomParts: []Custom3DPart{
			{ID: "bad_nan", Height: math.NaN()},
		},
	}
	if err := validateMap3DPayloadDimensions(nanPayload); err == nil {
		t.Fatal("expected NaN height to be rejected")
	}

	// Extreme height > 500m must be rejected
	hugePayload := Map3DOverridesPayload{
		CustomParts: []Custom3DPart{
			{ID: "bad_huge", Height: 9999},
		},
	}
	if err := validateMap3DPayloadDimensions(hugePayload); err == nil {
		t.Fatal("expected extreme height > 500m to be rejected")
	}
}

func TestExportHelpersHandleEmptyAndPopulatedData(t *testing.T) {
	// Missing dir returns non-nil empty map
	emptyMap := collectAllMap3DVersionPayloads(filepath.Join(t.TempDir(), "nonexistent"))
	if emptyMap == nil || len(emptyMap) != 0 {
		t.Fatalf("expected non-nil empty map for missing dir, got %#v", emptyMap)
	}

	// Populated dir loads only versioned JSON files
	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, "custom_3d_overrides_v1.json"), []byte(`{"overrides":{"a":{"id":"a","height":10}},"custom_parts":[]}`), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "custom_3d_overrides_v2.json"), []byte(`{"overrides":{},"custom_parts":[{"id":"w1","height":5}]}`), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "custom_3d_overrides.json"), []byte(`{"overrides":{},"custom_parts":[]}`), 0o644)

	loaded := collectAllMap3DVersionPayloads(dir)
	if len(loaded) != 2 {
		t.Fatalf("expected 2 versioned payloads (v1, v2), got %d", len(loaded))
	}
	if loaded["v1"].Overrides["a"].Height != 10 || len(loaded["v2"].CustomParts) != 1 {
		t.Fatalf("unexpected loaded payloads: %+v", loaded)
	}

	// Referenced upload filenames deduplicated, sorted, and traversal-safe
	nodes := []models.MapNode{
		{ImageURL: "/uploads/bldg_a.jpg", ImageURLs: models.JSONB(`["/uploads/bldg_a.jpg","/uploads/bldg_b.png","https://external.example/x.jpg"]`)},
	}
	anns := []models.Announcement{
		{Images: models.JSONB(`["/uploads/ann_1.webp","/uploads/bldg_b.png","/uploads/../escape.png"]`)},
	}
	refs := collectReferencedUploadFilenames(nodes, anns)
	want := []string{"ann_1.webp", "bldg_a.jpg", "bldg_b.png"}
	if len(refs) != len(want) {
		t.Fatalf("expected %v, got %v", want, refs)
	}
	for i := range want {
		if refs[i] != want[i] {
			t.Fatalf("mismatch at %d: got %q, want %q", i, refs[i], want[i])
		}
	}
}

func TestParseAuditPaginationParamsClamping(t *testing.T) {
	// Defaults
	if lim, off := parseAuditPaginationParams("", ""); lim != 50 || off != 0 {
		t.Fatalf("expected default (50, 0), got (%d, %d)", lim, off)
	}
	// Upper clamp > 200
	if lim, off := parseAuditPaginationParams("999", "25"); lim != 200 || off != 25 {
		t.Fatalf("expected clamped (200, 25), got (%d, %d)", lim, off)
	}
	// Lower clamp < 1 and negative offset
	if lim, off := parseAuditPaginationParams("-10", "-5"); lim != 1 || off != 0 {
		t.Fatalf("expected clamped (1, 0), got (%d, %d)", lim, off)
	}
	// Non-numeric strings fall back safely
	if lim, off := parseAuditPaginationParams("abc", "xyz"); lim != 50 || off != 0 {
		t.Fatalf("expected fallback (50, 0), got (%d, %d)", lim, off)
	}
}
