package handlers

import (
	"bytes"
	"encoding/json"
	"math"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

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

func TestMap3DPayloadRoundTripPreservesAllFieldsAndZeroValues(t *testing.T) {
	origWd, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	tmpDir := t.TempDir()
	if err := os.Chdir(tmpDir); err != nil {
		t.Fatalf("chdir: %v", err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWd) })

	linkedID := uint(2679)
	op := 0.85
	ring := [][2]float64{
		{104.157145, 17.163707},
		{104.157643, 17.163496},
		{104.157735, 17.163693},
		{104.157237, 17.163904},
	}

	input := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"bldg-romyen-10f": {
				ID:           "bldg-romyen-10f",
				Name:         "ตึก 10 ชั้น (ตึกร่มเย็น)",
				ShortName:    "ตึกร่มเย็น",
				CenterLat:    17.163635,
				CenterLng:    104.157629,
				WidthM:       53,
				DepthM:       23,
				AngleDeg:     0, // explicit 0 must survive JSON round-trip
				Height:       26.5,
				BaseHeight:   0, // explicit 0 must survive JSON round-trip
				Color:        "#881337",
				Opacity:      &op,
				LinkedNodeID: &linkedID,
				PolygonRing:  ring,
			},
		},
		CustomParts: []Custom3DPart{
			{
				ID:           "skybridge-1",
				ParentID:     "bldg-romyen-10f",
				Name:         "ทางเชื่อมลอยฟ้า",
				ShortName:    "",
				IsWing:       true,
				CenterLat:    17.16371,
				CenterLng:    104.1578,
				WidthM:       18,
				DepthM:       4,
				AngleDeg:     0,
				Height:       8,
				BaseHeight:   4,
				Color:        "#FDBA74",
				LinkedNodeID: &linkedID,
			},
		},
		CustomElements: []CustomMapElement{
			{
				ID:         "canopy-central-spine",
				Kind:       "walkway",
				Name:       "ทางเชื่อมระหว่างอาคาร",
				IsBase:     true,
				CenterLat:  17.1636,
				CenterLng:  104.1579,
				WidthM:     24,
				DepthM:     4,
				AngleDeg:   0, // explicit 0 must NOT be omitted
				Height:     6.5,
				BaseHeight: 0, // explicit 0 must NOT be omitted
				Color:      "#FDBA74",
			},
		},
	}

	// Verify raw JSON explicitly contains zero-valued angle_deg and base_height keys
	rawBytes, err := json.Marshal(input)
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}
	var rawMap map[string]any
	if err := json.Unmarshal(rawBytes, &rawMap); err != nil {
		t.Fatalf("unmarshal rawMap failed: %v", err)
	}
	els := rawMap["custom_elements"].([]any)
	elMap := els[0].(map[string]any)
	if _, ok := elMap["angle_deg"]; !ok {
		t.Fatal("expected custom_elements[0] JSON to preserve explicit angle_deg=0")
	}
	if _, ok := elMap["base_height"]; !ok {
		t.Fatal("expected custom_elements[0] JSON to preserve explicit base_height=0")
	}
	if isBase, ok := elMap["is_base"].(bool); !ok || !isBase {
		t.Fatalf("expected custom_elements[0] JSON to preserve is_base=true, got %#v", elMap["is_base"])
	}

	// Write and reload via versioned file helpers
	filePath := map3DVersionFilePath(42)
	if err := writeMap3DPayloadUnlocked(filePath, input); err != nil {
		t.Fatalf("writeMap3DPayloadUnlocked failed: %v", err)
	}
	loaded, err := readMap3DPayloadUnlocked(42)
	if err != nil {
		t.Fatalf("readMap3DPayloadUnlocked failed: %v", err)
	}

	gotOv, ok := loaded.Overrides["bldg-romyen-10f"]
	if !ok {
		t.Fatal("expected bldg-romyen-10f override after reload")
	}
	if gotOv.Height != 26.5 || gotOv.BaseHeight != 0 || gotOv.WidthM != 53 || gotOv.DepthM != 23 || gotOv.AngleDeg != 0 {
		t.Fatalf("building override dimensions altered on round-trip: %+v", gotOv)
	}
	if gotOv.CenterLat != 17.163635 || gotOv.CenterLng != 104.157629 {
		t.Fatalf("building override coordinates altered on round-trip: %+v", gotOv)
	}
	if gotOv.LinkedNodeID == nil || *gotOv.LinkedNodeID != linkedID {
		t.Fatalf("expected linked_node_id=%d, got %v", linkedID, gotOv.LinkedNodeID)
	}
	if gotOv.Opacity == nil || *gotOv.Opacity != 0.85 {
		t.Fatalf("expected opacity=0.85, got %v", gotOv.Opacity)
	}
	if len(gotOv.PolygonRing) != len(ring) {
		t.Fatalf("expected %d polygon_ring vertices, got %d", len(ring), len(gotOv.PolygonRing))
	}

	if len(loaded.CustomElements) != 1 || !loaded.CustomElements[0].IsBase ||
		loaded.CustomElements[0].Height != 6.5 || loaded.CustomElements[0].BaseHeight != 0 || loaded.CustomElements[0].AngleDeg != 0 {
		t.Fatalf("custom walkway element altered on round-trip: %+v", loaded.CustomElements)
	}
}

func TestCollectMap3DNodeSyncSkipsZeroCoordinates(t *testing.T) {
	nodeID := uint(2679)
	updates, err := collectMap3DNodeSync(Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"missing-coords": {
				ID:           "missing-coords",
				Name:         "ตึก 10 ชั้น",
				CenterLat:    0,
				CenterLng:    0,
				LinkedNodeID: &nodeID,
			},
		},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(updates) != 0 {
		t.Fatalf("expected zero-coordinate override to be skipped, got %+v", updates)
	}
}

func TestCustomMapElementWalkwayResizeSaveAndReloadRoundTrip(t *testing.T) {
	origWd, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	tmpDir := t.TempDir()
	if err := os.Chdir(tmpDir); err != nil {
		t.Fatalf("chdir: %v", err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWd) })

	const versionID = uint(99)
	filePath := map3DVersionFilePath(versionID)

	// Step 1: Place a new "หลังคาทางเชื่อม 3D" with default 20 x 4 m dimensions
	initial := Map3DOverridesPayload{
		Overrides:   map[string]Building3DOverride{},
		CustomParts: []Custom3DPart{},
		CustomElements: []CustomMapElement{
			{
				ID:         "custom-el-walkway-1700000000000",
				Kind:       "walkway",
				Name:       "หลังคาทางเชื่อม 3D",
				CenterLat:  17.163512,
				CenterLng:  104.157845,
				WidthM:     20,
				DepthM:     4,
				AngleDeg:   -24,
				Height:     6.5,
				BaseHeight: 3.5,
			},
		},
	}
	if err := validateMap3DPayloadDimensions(initial); err != nil {
		t.Fatalf("validateMap3DPayloadDimensions failed for initial walkway: %v", err)
	}
	if err := writeMap3DPayloadUnlocked(filePath, initial); err != nil {
		t.Fatalf("writeMap3DPayloadUnlocked (initial) failed: %v", err)
	}
	revInitial := computeMap3DRevision(initial)

	// Step 2: Resize width_m from 20 -> 40 and save again
	resized := initial
	resized.CustomElements = []CustomMapElement{
		{
			ID:         "custom-el-walkway-1700000000000",
			Kind:       "walkway",
			Name:       "หลังคาทางเชื่อม 3D",
			CenterLat:  17.163512,
			CenterLng:  104.157845,
			WidthM:     40,
			DepthM:     4,
			AngleDeg:   -24,
			Height:     6.5,
			BaseHeight: 3.5,
		},
	}
	if err := validateMap3DPayloadDimensions(resized); err != nil {
		t.Fatalf("validateMap3DPayloadDimensions failed for resized walkway: %v", err)
	}
	if err := writeMap3DPayloadUnlocked(filePath, resized); err != nil {
		t.Fatalf("writeMap3DPayloadUnlocked (resized) failed: %v", err)
	}
	revResized := computeMap3DRevision(resized)
	if revResized == "" || revResized == revInitial {
		t.Fatalf("expected revision to change after resizing width_m 20 -> 40, got initial=%q resized=%q", revInitial, revResized)
	}

	// Step 3: Reload from disk (simulating post-save reload) and verify verbatim persistence
	loaded, err := readMap3DPayloadUnlocked(versionID)
	if err != nil {
		t.Fatalf("readMap3DPayloadUnlocked failed: %v", err)
	}
	if len(loaded.CustomElements) != 1 {
		t.Fatalf("expected 1 custom_element after reload, got %d", len(loaded.CustomElements))
	}
	el := loaded.CustomElements[0]
	if el.ID != "custom-el-walkway-1700000000000" || el.Kind != "walkway" || el.Name != "หลังคาทางเชื่อม 3D" {
		t.Fatalf("unexpected walkway identity after reload: %+v", el)
	}
	if el.WidthM != 40 || el.DepthM != 4 {
		t.Fatalf("expected resized walkway dimensions 40x4m to persist, got %.2fx%.2fm", el.WidthM, el.DepthM)
	}
	if el.Height != 6.5 || el.BaseHeight != 3.5 || el.AngleDeg != -24 {
		t.Fatalf("expected walkway height/base_height/angle_deg to persist, got %+v", el)
	}
	if el.CenterLat != 17.163512 || el.CenterLng != 104.157845 {
		t.Fatalf("expected walkway coordinates to persist, got (%f, %f)", el.CenterLat, el.CenterLng)
	}

	// Verify raw JSON on disk explicitly contains width_m: 40 and depth_m: 4
	rawBytes, err := os.ReadFile(filePath)
	if err != nil {
		t.Fatalf("read persisted file: %v", err)
	}
	var rawDoc map[string]any
	if err := json.Unmarshal(rawBytes, &rawDoc); err != nil {
		t.Fatalf("unmarshal persisted JSON: %v", err)
	}
	rawEls, ok := rawDoc["custom_elements"].([]any)
	if !ok || len(rawEls) != 1 {
		t.Fatalf("expected custom_elements array in persisted JSON, got %#v", rawDoc["custom_elements"])
	}
	rawEl := rawEls[0].(map[string]any)
	if rawEl["width_m"] != float64(40) || rawEl["depth_m"] != float64(4) {
		t.Fatalf("expected persisted JSON width_m=40, depth_m=4, got width_m=%#v depth_m=%#v", rawEl["width_m"], rawEl["depth_m"])
	}
}

type fakeMap3DNodeStore struct {
	nodes       map[uint]models.MapNode
	nextID      uint
	createCount int
}

func (f *fakeMap3DNodeStore) FindBuildingByID(versionID, nodeID uint) (models.MapNode, error) {
	node, ok := f.nodes[nodeID]
	if !ok || node.VersionID != versionID || !node.IsBuilding {
		return models.MapNode{}, gorm.ErrRecordNotFound
	}
	return node, nil
}

func (f *fakeMap3DNodeStore) FindBuildingByExactName(versionID uint, name string) (models.MapNode, error) {
	target := strings.ToLower(strings.TrimSpace(name))
	var found models.MapNode
	for _, node := range f.nodes {
		if node.VersionID != versionID || !node.IsBuilding {
			continue
		}
		if strings.ToLower(strings.TrimSpace(node.Name)) == target {
			if found.ID == 0 || node.ID < found.ID {
				found = node
			}
		}
	}
	if found.ID == 0 {
		return models.MapNode{}, gorm.ErrRecordNotFound
	}
	return found, nil
}

func (f *fakeMap3DNodeStore) UpdateBuildingFrom3D(versionID uint, update map3DNodeSync) (models.MapNode, int64, error) {
	node, ok := f.nodes[update.NodeID]
	if !ok || node.VersionID != versionID || !node.IsBuilding {
		return models.MapNode{}, 0, gorm.ErrRecordNotFound
	}
	node.Lat = update.Lat
	node.Lng = update.Lng
	if update.Name != "" {
		node.Name = update.Name
	}
	f.nodes[update.NodeID] = node
	return node, 1, nil
}

func (f *fakeMap3DNodeStore) CreateBuildingFrom3D(versionID uint, create map3DNodeCreate) (models.MapNode, error) {
	f.nextID++
	f.createCount++
	node := models.MapNode{
		ID:         f.nextID,
		VersionID:  versionID,
		Name:       create.Name,
		IsBuilding: true,
		NodeType:   "building",
		Lat:        create.Lat,
		Lng:        create.Lng,
	}
	f.nodes[node.ID] = node
	return node, nil
}

func TestSaveMap3DCustomPartRenameUpdatesLinkedBuildingInPlace(t *testing.T) {
	const versionID = uint(7)
	linkedID := uint(42)

	store := &fakeMap3DNodeStore{
		nextID: 100,
		nodes: map[uint]models.MapNode{
			linkedID: {
				ID:         linkedID,
				VersionID:  versionID,
				Name:       "ศาลพระองค์ดำ",
				IsBuilding: true,
				NodeType:   "building",
				Lat:        17.1636,
				Lng:        104.1576,
			},
		},
	}

	payload := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{},
		CustomParts: []Custom3DPart{
			{
				ID:           "custom-3d-shrine",
				Name:         "เลไล",
				ShortName:    "เลไล",
				IsWing:       false,
				CenterLat:    17.1636,
				CenterLng:    104.1576,
				WidthM:       14,
				DepthM:       10,
				Height:       8,
				LinkedNodeID: &linkedID,
			},
		},
	}

	nodeUpdates, err := collectMap3DNodeSync(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeSync error: %v", err)
	}
	if len(nodeUpdates) != 1 || nodeUpdates[0].NodeID != linkedID || nodeUpdates[0].Name != "เลไล" {
		t.Fatalf("expected 1 update renaming node #%d to 'เลไล', got %+v", linkedID, nodeUpdates)
	}

	nodeCreates, err := collectMap3DNodeCreates(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeCreates error: %v", err)
	}
	if len(nodeCreates) != 0 {
		t.Fatalf("expected 0 node creates for linked custom part, got %d (%+v)", len(nodeCreates), nodeCreates)
	}

	res, err := applyMap3DNodeSyncAndCreates(store, versionID, &payload, nodeUpdates, nodeCreates)
	if err != nil {
		t.Fatalf("applyMap3DNodeSyncAndCreates error: %v", err)
	}
	if store.createCount != 0 || len(res.CreatedNodes) != 0 {
		t.Fatalf("expected 0 new nodes created, got createCount=%d createdNodes=%d", store.createCount, len(res.CreatedNodes))
	}
	if len(store.nodes) != 1 {
		t.Fatalf("expected total nodes in store to remain 1, got %d", len(store.nodes))
	}
	if got := store.nodes[linkedID].Name; got != "เลไล" {
		t.Fatalf("expected existing node #%d to be renamed to 'เลไล', got %q", linkedID, got)
	}
	if len(res.ChangedNodes) != 1 || res.ChangedNodesBefore[0].Name != "ศาลพระองค์ดำ" || res.ChangedNodes[0].Name != "เลไล" {
		t.Fatalf("expected 1 changed node recording rename for cache invalidation/audit, got before=%+v after=%+v", res.ChangedNodesBefore, res.ChangedNodes)
	}
	if payload.CustomParts[0].LinkedNodeID == nil || *payload.CustomParts[0].LinkedNodeID != linkedID {
		t.Fatalf("expected custom part linked_node_id to stay %d, got %v", linkedID, payload.CustomParts[0].LinkedNodeID)
	}
}

func TestSaveMap3DUnlinkedCustomPartLinksExistingExactNameBuilding(t *testing.T) {
	const versionID = uint(7)
	existingID := uint(42)

	store := &fakeMap3DNodeStore{
		nextID: 100,
		nodes: map[uint]models.MapNode{
			existingID: {
				ID:         existingID,
				VersionID:  versionID,
				Name:       "เลไล",
				IsBuilding: true,
				NodeType:   "building",
				Lat:        17.1636,
				Lng:        104.1576,
			},
		},
	}

	payload := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{},
		CustomParts: []Custom3DPart{
			{
				ID:        "custom-3d-unlinked",
				Name:      "  เลไล  ",
				ShortName: "เลไล",
				IsWing:    false,
				CenterLat: 17.1637,
				CenterLng: 104.1577,
			},
		},
	}

	nodeUpdates, err := collectMap3DNodeSync(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeSync error: %v", err)
	}
	nodeCreates, err := collectMap3DNodeCreates(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeCreates error: %v", err)
	}

	res, err := applyMap3DNodeSyncAndCreates(store, versionID, &payload, nodeUpdates, nodeCreates)
	if err != nil {
		t.Fatalf("applyMap3DNodeSyncAndCreates error: %v", err)
	}
	if store.createCount != 0 || len(res.CreatedNodes) != 0 {
		t.Fatalf("expected 0 duplicate nodes created when exact trimmed name exists, got %d", store.createCount)
	}
	if payload.CustomParts[0].LinkedNodeID == nil || *payload.CustomParts[0].LinkedNodeID != existingID {
		t.Fatalf("expected unlinked part to link to existing node #%d, got %v", existingID, payload.CustomParts[0].LinkedNodeID)
	}
}

func TestMap3DGroupsSaveReloadRoundTripAndBackwardCompat(t *testing.T) {
	origWd, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	tmpDir := t.TempDir()
	if err := os.Chdir(tmpDir); err != nil {
		t.Fatalf("chdir: %v", err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWd) })

	// 1. Legacy JSON without "groups" loads cleanly and preserves revision compatibility
	legacyPath := map3DVersionFilePath(11)
	if err := os.MkdirAll(filepath.Dir(legacyPath), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	legacyJSON := `{"overrides":{"b1":{"id":"b1","height":12}},"custom_parts":[]}`
	if err := os.WriteFile(legacyPath, []byte(legacyJSON), 0o644); err != nil {
		t.Fatalf("write legacy json: %v", err)
	}
	loadedLegacy, err := readMap3DPayloadUnlocked(11)
	if err != nil {
		t.Fatalf("readMap3DPayloadUnlocked legacy failed: %v", err)
	}
	if len(loadedLegacy.Groups) != 0 {
		t.Fatalf("expected 0 groups for legacy file, got %d", len(loadedLegacy.Groups))
	}

	// 2. Payload with Map3DGroup + group_id on parts/elements/overrides round-trips verbatim
	linkedID := uint(88)
	zeroAngle := 0.0
	input := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"base-shrine": {
				ID:         "base-shrine",
				Name:       "ฐานล่าง",
				CenterLat:  17.1635,
				CenterLng:  104.1575,
				WidthM:     20,
				DepthM:     18,
				AngleDeg:   -24,
				Height:     4,
				BaseHeight: 0,
				Color:      "#EAB308",
				GroupID:    "grp-leilai",
			},
		},
		CustomParts: []Custom3DPart{
			{
				ID:         "tier-2",
				Name:       "ชั้นที่ 2",
				CenterLat:  17.1635,
				CenterLng:  104.1575,
				WidthM:     14,
				DepthM:     12,
				AngleDeg:   -24,
				Height:     8,
				BaseHeight: 4,
				Color:      "#D97706",
				GroupID:    "grp-leilai",
			},
		},
		CustomElements: []CustomMapElement{
			{
				ID:        "el-tree-1",
				Kind:      "tree",
				Name:      "ต้นโพธิ์",
				CenterLat: 17.1636,
				CenterLng: 104.1576,
				RadiusM:   3,
				Height:    6,
				GroupID:   "grp-leilai",
			},
		},
		Groups: []Map3DGroup{
			{
				ID:           "grp-leilai",
				Name:         "โบสถ์หลวงพ่อเลไลย์",
				LinkedNodeID: &linkedID,
				Hidden:       false,
				Locked:       true,
				AngleDeg:     &zeroAngle,
				Notes:        "โครงสร้างซ้อนหลายชั้น",
			},
		},
	}

	if err := validateMap3DPayloadDimensions(input); err != nil {
		t.Fatalf("validateMap3DPayloadDimensions failed: %v", err)
	}
	if err := writeMap3DPayloadUnlocked(map3DVersionFilePath(12), input); err != nil {
		t.Fatalf("writeMap3DPayloadUnlocked failed: %v", err)
	}
	reloaded, err := readMap3DPayloadUnlocked(12)
	if err != nil {
		t.Fatalf("readMap3DPayloadUnlocked failed: %v", err)
	}
	if len(reloaded.Groups) != 1 {
		t.Fatalf("expected 1 group after reload, got %d", len(reloaded.Groups))
	}
	g := reloaded.Groups[0]
	if g.ID != "grp-leilai" || g.Name != "โบสถ์หลวงพ่อเลไลย์" || !g.Locked || g.Notes != "โครงสร้างซ้อนหลายชั้น" {
		t.Fatalf("group metadata altered on round-trip: %+v", g)
	}
	if g.LinkedNodeID == nil || *g.LinkedNodeID != linkedID {
		t.Fatalf("expected group linked_node_id=%d, got %v", linkedID, g.LinkedNodeID)
	}
	if g.AngleDeg == nil || *g.AngleDeg != 0 {
		t.Fatalf("expected explicit group angle_deg=0 to survive round-trip, got %v", g.AngleDeg)
	}
	if reloaded.Overrides["base-shrine"].GroupID != "grp-leilai" ||
		reloaded.CustomParts[0].GroupID != "grp-leilai" ||
		reloaded.CustomElements[0].GroupID != "grp-leilai" {
		t.Fatalf("expected group_id preserved on override, part, and element")
	}
}

func TestMap3DGroupedPartsDoNotCreateDuplicateMapNodesAndGuardEmptyCentroid(t *testing.T) {
	const versionID = uint(7)
	linkedID := uint(42)
	emptyGroupNodeID := uint(99)

	store := &fakeMap3DNodeStore{
		nextID: 100,
		nodes: map[uint]models.MapNode{
			linkedID: {
				ID:         linkedID,
				VersionID:  versionID,
				Name:       "โบสถ์หลวงพ่อเลไลย์",
				IsBuilding: true,
				NodeType:   "building",
				Lat:        17.1630,
				Lng:        104.1570,
			},
			emptyGroupNodeID: {
				ID:         emptyGroupNodeID,
				VersionID:  versionID,
				Name:       "อาคารเดิม",
				IsBuilding: true,
				NodeType:   "building",
				Lat:        17.1640,
				Lng:        104.1580,
			},
		},
	}

	payload := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{},
		CustomParts: []Custom3DPart{
			{
				ID:         "leilai-tier-1",
				Name:       "ฐานล่าง",
				IsWing:     false,
				IsBlank:    false,
				CenterLat:  17.1635,
				CenterLng:  104.1575,
				WidthM:     20,
				DepthM:     18,
				AngleDeg:   -24,
				Height:     4,
				BaseHeight: 0,
				GroupID:    "grp-leilai",
			},
			{
				ID:         "leilai-tier-2",
				Name:       "ชั้นกลาง",
				IsWing:     false,
				IsBlank:    false,
				CenterLat:  17.1635,
				CenterLng:  104.1575,
				WidthM:     14,
				DepthM:     12,
				AngleDeg:   -24,
				Height:     8,
				BaseHeight: 4,
				GroupID:    "grp-leilai",
			},
			{
				ID:         "leilai-tier-3",
				Name:       "ยอดโบสถ์",
				IsWing:     false,
				IsBlank:    false,
				CenterLat:  17.1635,
				CenterLng:  104.1575,
				WidthM:     8,
				DepthM:     6,
				AngleDeg:   -24,
				Height:     12,
				BaseHeight: 8,
				GroupID:    "grp-leilai",
			},
		},
		Groups: []Map3DGroup{
			{
				ID:           "grp-leilai",
				Name:         "โบสถ์หลวงพ่อเลไลย์ (ปรับปรุง)",
				LinkedNodeID: &linkedID,
			},
			{
				ID:           "grp-empty",
				Name:         "กลุ่มว่าง",
				LinkedNodeID: &emptyGroupNodeID,
			},
		},
	}

	// Empty group must return ok=false so (0, 0) is NEVER written to map_nodes
	if _, _, ok := computeMap3DGroupCentroid(payload, "grp-empty"); ok {
		t.Fatal("expected computeMap3DGroupCentroid to return ok=false for empty group")
	}

	nodeCreates, err := collectMap3DNodeCreates(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeCreates error: %v", err)
	}
	if len(nodeCreates) != 0 {
		t.Fatalf("expected 0 MapNode creates for grouped child parts, got %d (%+v)", len(nodeCreates), nodeCreates)
	}

	nodeUpdates, err := collectMap3DNodeSync(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeSync error: %v", err)
	}
	if len(nodeUpdates) != 1 || nodeUpdates[0].NodeID != linkedID {
		t.Fatalf("expected exactly 1 node sync for linked non-empty group #%d, got %+v", linkedID, nodeUpdates)
	}
	if math.Abs(nodeUpdates[0].Lat-17.1635) > 1e-4 || math.Abs(nodeUpdates[0].Lng-104.1575) > 1e-4 {
		t.Fatalf("unexpected group centroid synced: (%f, %f)", nodeUpdates[0].Lat, nodeUpdates[0].Lng)
	}

	res, err := applyMap3DNodeSyncAndCreates(store, versionID, &payload, nodeUpdates, nodeCreates)
	if err != nil {
		t.Fatalf("applyMap3DNodeSyncAndCreates error: %v", err)
	}
	if store.createCount != 0 || len(res.CreatedNodes) != 0 {
		t.Fatalf("expected 0 new MapNode rows created, got %d", store.createCount)
	}
	if len(res.ChangedNodes) != 1 || res.ChangedNodes[0].Name != "โบสถ์หลวงพ่อเลไลย์ (ปรับปรุง)" {
		t.Fatalf("expected in-place rename & centroid sync on linked node #%d, got %+v", linkedID, res.ChangedNodes)
	}
	if store.nodes[emptyGroupNodeID].Lat != 17.1640 || store.nodes[emptyGroupNodeID].Lng != 104.1580 {
		t.Fatalf("expected empty group node coordinates to remain untouched, got (%f, %f)", store.nodes[emptyGroupNodeID].Lat, store.nodes[emptyGroupNodeID].Lng)
	}
}

func TestMap3DPayloadsEqualDetectsGroupMutations(t *testing.T) {
	linkedID := uint(42)
	angle := -24.0
	nodeKeys := map[uint]string{42: "โบสถ์หลวงพ่อเลไลย์"}

	base := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{},
		CustomParts: []Custom3DPart{
			{ID: "p1", CenterLat: 17.1635, CenterLng: 104.1575, WidthM: 12, DepthM: 10, Height: 6, GroupID: "g1"},
			{ID: "p2", CenterLat: 17.1635, CenterLng: 104.1575, WidthM: 8, DepthM: 6, Height: 10, BaseHeight: 6, GroupID: "g1"},
		},
		Groups: []Map3DGroup{
			{ID: "g1", Name: "โบสถ์หลวงพ่อเลไลย์", LinkedNodeID: &linkedID, AngleDeg: &angle},
		},
	}

	sameReordered := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{},
		CustomParts: []Custom3DPart{
			base.CustomParts[1],
			base.CustomParts[0],
		},
		Groups: []Map3DGroup{
			{ID: "g1", Name: "โบสถ์หลวงพ่อเลไลย์", LinkedNodeID: &linkedID, AngleDeg: &angle},
		},
	}
	if !map3DPayloadsEqual(base, sameReordered, nodeKeys) {
		t.Fatal("expected semantically identical grouped payloads to be equal")
	}

	renamed := sameReordered
	renamed.Groups = []Map3DGroup{
		{ID: "g1", Name: "โบสถ์หลวงพ่อเลไลย์ (ใหม่)", LinkedNodeID: &linkedID, AngleDeg: &angle},
	}
	if map3DPayloadsEqual(base, renamed, nodeKeys) {
		t.Fatal("expected group rename to be detected as a real diff")
	}

	ungrouped := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{},
		CustomParts: []Custom3DPart{
			{ID: "p1", CenterLat: 17.1635, CenterLng: 104.1575, WidthM: 12, DepthM: 10, Height: 6},
			{ID: "p2", CenterLat: 17.1635, CenterLng: 104.1575, WidthM: 8, DepthM: 6, Height: 10, BaseHeight: 6},
		},
	}
	if map3DPayloadsEqual(base, ungrouped, nodeKeys) {
		t.Fatal("expected ungrouping to be detected as a real diff")
	}
}
