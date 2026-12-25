package handlers

import (
	"bytes"
	"encoding/csv"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

func TestNormalizeAnalyticsEventValidation(t *testing.T) {
	now := time.Date(2026, 12, 17, 4, 30, 0, 0, time.UTC)

	validTypes := []string{
		"page_view",
		"qr_scan",
		"route_preview",
		"nav_start",
		"nav_sim_start",
		"manual_step_mode",
	}
	for _, et := range validTypes {
		evt, persist, err := normalizeAnalyticsEvent(AnalyticsEventInput{
			EventType:      et,
			SessionID:      "sess-123",
			SearchQuery:    "should be cleared",
			DeviceOS:       "ANDROID",
			BrowserContext: "LINE",
			MapViewMode:    "street",
			TargetNodeID:   uintPtr(0),
			OriginNodeID:   uintPtr(42),
		}, now)
		if err != nil {
			t.Fatalf("expected %s to be valid, got err=%v", et, err)
		}
		if !persist {
			t.Fatalf("expected %s to be persisted", et)
		}
		if evt.SearchQuery != "" {
			t.Fatalf("expected SearchQuery cleared for %s, got %q", et, evt.SearchQuery)
		}
		if evt.DeviceOS != "android" || evt.BrowserContext != "line" || evt.MapViewMode != "road" {
			t.Fatalf("unexpected normalized metadata: os=%s br=%s mode=%s", evt.DeviceOS, evt.BrowserContext, evt.MapViewMode)
		}
		if evt.TargetNodeID != nil {
			t.Fatalf("expected zero TargetNodeID to become nil, got %v", *evt.TargetNodeID)
		}
		if evt.OriginNodeID == nil || *evt.OriginNodeID != 42 {
			t.Fatalf("expected OriginNodeID=42, got %v", evt.OriginNodeID)
		}
	}

	// Disallowed event types (including arrival KPI attempt and legacy search_no_result)
	for _, bad := range []string{"", "nav_arrived", "arrival", "click", "PAGE VIEW", "search_no_result"} {
		if _, _, err := normalizeAnalyticsEvent(AnalyticsEventInput{EventType: bad}, now); err == nil {
			t.Fatalf("expected event_type %q to be rejected", bad)
		}
	}

	// SessionID truncation at 64 runes
	evtSess, persistSess, errSess := normalizeAnalyticsEvent(AnalyticsEventInput{
		EventType: "page_view",
		SessionID: strings.Repeat("x", 90),
	}, now)
	if errSess != nil || !persistSess {
		t.Fatalf("expected valid page_view, err=%v persist=%v", errSess, persistSess)
	}
	if len([]rune(evtSess.SessionID)) != 64 {
		t.Fatalf("expected SessionID capped at 64 runes, got %d", len([]rune(evtSess.SessionID)))
	}
}

func TestAnalyticsBangkokTimezoneBucketingAndSummary(t *testing.T) {
	// 2026-12-17 10:00:00 +07:00 == 2026-12-17 03:00:00 UTC
	nowUTC := time.Date(2026, 12, 17, 3, 0, 0, 0, time.UTC)
	rangeKey, since, startDay, endDay := resolveAnalyticsRange("7d", nowUTC)
	if rangeKey != "7d" || since == nil {
		t.Fatalf("unexpected rangeKey=%s since=%v", rangeKey, since)
	}
	if startDay.Format("2006-01-02") != "2026-12-11" || endDay.Format("2006-01-02") != "2026-12-17" {
		t.Fatalf("expected 2026-12-11..2026-12-17, got %s..%s", startDay.Format("2006-01-02"), endDay.Format("2006-01-02"))
	}

	// 2026-12-16 17:30:00 UTC == 2026-12-17 00:30:00 Asia/Bangkok (next calendar day, hour 00!)
	crossingUTC := time.Date(2026, 12, 16, 17, 30, 0, 0, time.UTC)
	// 2026-12-15 02:15:00 UTC == 2026-12-15 09:15:00 Asia/Bangkok
	earlierUTC := time.Date(2026, 12, 15, 2, 15, 0, 0, time.UTC)

	acc := newAnalyticsAccumulator()
	events := []models.AnalyticsEvent{
		{EventType: "page_view", SessionID: "s1", DeviceOS: "android", BrowserContext: "line", MapViewMode: "3d", CreatedAt: crossingUTC},
		{EventType: "qr_scan", SessionID: "s1", OriginNodeID: uintPtr(10), DeviceOS: "android", BrowserContext: "line", CreatedAt: crossingUTC},
		{EventType: "route_preview", SessionID: "s1", TargetNodeID: uintPtr(2), OriginNodeID: uintPtr(10), MapViewMode: "3d", CreatedAt: crossingUTC},
		{EventType: "nav_start", SessionID: "s1", TargetNodeID: uintPtr(2), OriginNodeID: uintPtr(10), DeviceOS: "android", BrowserContext: "line", MapViewMode: "3d", CreatedAt: crossingUTC},
		{EventType: "nav_sim_start", SessionID: "s2", TargetNodeID: uintPtr(2), DeviceOS: "ios", BrowserContext: "browser", MapViewMode: "satellite", CreatedAt: earlierUTC},
		{EventType: "nav_start", SessionID: "s2", TargetNodeID: uintPtr(3), DeviceOS: "ios", BrowserContext: "browser", MapViewMode: "road", CreatedAt: earlierUTC},
		{EventType: "manual_step_mode", SessionID: "s2", TargetNodeID: uintPtr(3), CreatedAt: earlierUTC},
	}
	for _, e := range events {
		acc.add(e)
	}

	nodeNames := map[uint]string{
		2:  "อาคาร 9 ชั้น",
		3:  "อาคารหัวใจ",
		10: "ประตูหลัก",
	}
	sysStatus := AnalyticsSystemStatus{
		LiveVersionID:         5,
		LiveVersionName:       "v5",
		ActiveBuildings:       24,
		DisconnectedBuildings: 1,
	}

	summary := acc.finalize(rangeKey, nowUTC, startDay, endDay, nodeNames, sysStatus)

	if summary.KPIs.PageViews != 1 || summary.KPIs.UniqueSessions != 2 ||
		summary.KPIs.NavStarts != 2 || summary.KPIs.NavStartsFromQR != 1 ||
		summary.KPIs.NavSimStarts != 1 || summary.KPIs.QRScans != 1 ||
		summary.KPIs.RoutePreviews != 1 || summary.KPIs.ManualStepModes != 1 {
		t.Fatalf("unexpected KPIs: %+v", summary.KPIs)
	}

	// Zero-day filling for 7d -> exactly 7 days
	if len(summary.DailyTrend) != 7 {
		t.Fatalf("expected 7 daily buckets, got %d", len(summary.DailyTrend))
	}
	lastDay := summary.DailyTrend[6]
	if lastDay.Date != "2026-12-17" || lastDay.PageViews != 1 || lastDay.NavStarts != 1 {
		t.Fatalf("expected UTC 17:30 event to bucket into Bangkok 2026-12-17, got %+v", lastDay)
	}
	if summary.DailyTrend[0].Date != "2026-12-11" || summary.DailyTrend[0].PageViews != 0 {
		t.Fatalf("expected zero-filled start day 2026-12-11, got %+v", summary.DailyTrend[0])
	}

	// Peak hours: hour 00 has page_view + nav_start = 2; hour 09 has nav_sim_start + nav_start = 2
	if len(summary.PeakHours) != 24 {
		t.Fatalf("expected 24 hourly buckets, got %d", len(summary.PeakHours))
	}
	if summary.PeakHours[0].Count != 2 || summary.PeakHours[9].Count != 2 {
		t.Fatalf("unexpected peak hours: h0=%d h9=%d", summary.PeakHours[0].Count, summary.PeakHours[9].Count)
	}

	// Top destinations sorted by total desc
	if len(summary.TopDestinations) != 2 || summary.TopDestinations[0].TargetNodeID != 2 || summary.TopDestinations[0].Total != 2 {
		t.Fatalf("unexpected top destinations: %+v", summary.TopDestinations)
	}
	if summary.TopDestinations[0].NavStarts != 1 || summary.TopDestinations[0].NavSimStarts != 1 {
		t.Fatalf("expected nav=1 sim=1 for node 2, got %+v", summary.TopDestinations[0])
	}

	// Top QR origins
	if len(summary.TopQROrigins) != 1 || summary.TopQROrigins[0].OriginNodeID != 10 || summary.TopQROrigins[0].Scans != 1 {
		t.Fatalf("unexpected top QR origins: %+v", summary.TopQROrigins)
	}

	// Unique-session OS breakdown (s1=android, s2=ios)
	osMap := make(map[string]int64)
	for _, item := range summary.Breakdowns.DeviceOS {
		osMap[item.Key] = item.Count
	}
	if osMap["android"] != 1 || osMap["ios"] != 1 {
		t.Fatalf("expected android=1 ios=1 per unique session, got %+v", osMap)
	}
}

func TestAnalyticsTopDestinationsCap(t *testing.T) {
	now := time.Date(2026, 12, 17, 3, 0, 0, 0, time.UTC)
	acc := newAnalyticsAccumulator()
	for i := uint(1); i <= 15; i++ {
		acc.add(models.AnalyticsEvent{EventType: "nav_start", SessionID: "s", TargetNodeID: uintPtr(i), CreatedAt: now})
	}
	rk, _, sd, ed := resolveAnalyticsRange("today", now)
	s := acc.finalize(rk, now, sd, ed, nil, AnalyticsSystemStatus{})
	if len(s.TopDestinations) != 10 {
		t.Fatalf("expected top destinations capped at 10, got %d", len(s.TopDestinations))
	}
	if s.TopDestinations[0].Name != "อาคาร #1" {
		t.Fatalf("expected fallback node name 'อาคาร #1', got %q", s.TopDestinations[0].Name)
	}
	if len(s.DailyTrend) != 1 {
		t.Fatalf("expected today daily trend length 1, got %d", len(s.DailyTrend))
	}
}

func TestAnalyticsCSVExportBOMAndFormulaInjection(t *testing.T) {
	cases := map[string]string{
		"=CMD|' /C calc'!A0": "'=CMD|' /C calc'!A0",
		"+1+1":               "'+1+1",
		"-2+3":               "'-2+3",
		"@SUM(1,2)":          "'@SUM(1,2)",
		"\t=1":               "'\t=1",
		"  =evil":            "'  =evil",
		"ปกติ":               "ปกติ",
		"":                   "",
	}
	for in, want := range cases {
		if got := sanitizeCSVCell(in); got != want {
			t.Fatalf("sanitizeCSVCell(%q) = %q, want %q", in, got, want)
		}
	}

	var buf bytes.Buffer
	events := []models.AnalyticsEvent{
		{
			EventType:      "search_no_result",
			SessionID:      "s1",
			TargetNodeID:   uintPtr(7),
			SearchQuery:    "=1+1",
			DeviceOS:       "android",
			BrowserContext: "browser",
			MapViewMode:    "3d",
			CreatedAt:      time.Date(2026, 12, 17, 1, 0, 0, 0, time.UTC),
		},
	}
	nodeNames := map[uint]string{7: "@DangerBuilding"}

	if err := writeAnalyticsEventsCSV(&buf, events, nodeNames); err != nil {
		t.Fatalf("writeAnalyticsEventsCSV failed: %v", err)
	}
	raw := buf.Bytes()
	if len(raw) < 3 || raw[0] != 0xEF || raw[1] != 0xBB || raw[2] != 0xBF {
		t.Fatalf("expected UTF-8 BOM prefix")
	}

	records, err := csv.NewReader(bytes.NewReader(raw[3:])).ReadAll()
	if err != nil {
		t.Fatalf("failed to parse CSV: %v", err)
	}
	if len(records) != 2 {
		t.Fatalf("expected header + 1 row, got %d rows", len(records))
	}
	row := records[1]
	if row[0] != "2026-12-17 08:00:00" {
		t.Fatalf("expected Bangkok timestamp 2026-12-17 08:00:00, got %q", row[0])
	}
	if row[4] != "'@DangerBuilding" {
		t.Fatalf("expected sanitized target_node_name, got %q", row[4])
	}
	if row[7] != "'=1+1" {
		t.Fatalf("expected sanitized search_query, got %q", row[7])
	}
}

func TestAnalyticsRetentionCutoffAndRateLimiter(t *testing.T) {
	now := time.Date(2026, 12, 17, 0, 0, 0, 0, time.UTC)
	cutoff := config.AnalyticsRetentionCutoff(now)
	expected := now.AddDate(0, 0, -180)
	if !cutoff.Equal(expected) {
		t.Fatalf("expected 180-day cutoff %v, got %v", expected, cutoff)
	}

	limiter := newAnalyticsRateLimiter(time.Minute, 2, 3)
	if !limiter.Allow("1.2.3.4", now) || !limiter.Allow("1.2.3.4", now) {
		t.Fatalf("expected first 2 requests for IP to pass")
	}
	if limiter.Allow("1.2.3.4", now) {
		t.Fatalf("expected 3rd request for same IP within window to be blocked")
	}
	if !limiter.Allow("5.6.7.8", now) {
		t.Fatalf("expected 1st request from another IP to pass under global cap")
	}
	if limiter.Allow("9.9.9.9", now) {
		t.Fatalf("expected global cap (3) to block 4th request")
	}
	if !limiter.Allow("1.2.3.4", now.Add(time.Minute)) {
		t.Fatalf("expected window reset after 1 minute")
	}
	// Expired IP entries (5.6.7.8) should have been pruned from memory on window advance
	limiter.mu.Lock()
	remainingIPs := len(limiter.perIP)
	_, hasOldIP := limiter.perIP["5.6.7.8"]
	limiter.mu.Unlock()
	if hasOldIP || remainingIPs != 1 {
		t.Fatalf("expected expired IP entries to be pruned, remaining=%d hasOldIP=%v", remainingIPs, hasOldIP)
	}

	// Verify handler rejects invalid event_type and ignores unknown JSON fields on ignored blank search
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/api/analytics/event", RecordAnalyticsEvent)

	reqBad := httptest.NewRequest(http.MethodPost, "/api/analytics/event", strings.NewReader(`{"event_type":"bad_event"}`))
	reqBad.RemoteAddr = "127.0.0.1:12345"
	wBad := httptest.NewRecorder()
	r.ServeHTTP(wBad, reqBad)
	if wBad.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid event_type, got %d", wBad.Code)
	}

	reqIgnore := httptest.NewRequest(http.MethodPost, "/api/analytics/event", strings.NewReader(`{"event_type":"search_no_result","search_query":"  ","unknown_field":true}`))
	reqIgnore.RemoteAddr = "127.0.0.1:12345"
	wIgnore := httptest.NewRecorder()
	r.ServeHTTP(wIgnore, reqIgnore)
	if wIgnore.Code != http.StatusNoContent {
		t.Fatalf("expected 204 for ignored legacy search_no_result with unknown field, got %d", wIgnore.Code)
	}
}

func TestAnalyticsTopQROriginsConsolidationAndReadableLabels(t *testing.T) {
	now := time.Date(2026, 12, 25, 6, 30, 0, 0, time.UTC)

	// 1. Empty accumulator must still return non-nil TopQROrigins slice (never JSON null)
	emptyAcc := newAnalyticsAccumulator()
	rk, _, sd, ed := resolveAnalyticsRange("7d", now)
	emptySummary := emptyAcc.finalizeWithQRNames(rk, now, sd, ed, nil, nil, AnalyticsSystemStatus{})
	if emptySummary.TopQROrigins == nil || len(emptySummary.TopQROrigins) != 0 {
		t.Fatalf("expected non-nil empty TopQROrigins slice, got %#v", emptySummary.TopQROrigins)
	}

	// 2. Alias consolidation merges historical old_node_id scans into current LIVE node ID
	acc := newAnalyticsAccumulator()
	events := []models.AnalyticsEvent{
		{EventType: "qr_scan", SessionID: "s1", OriginNodeID: uintPtr(5001), CreatedAt: now}, // old alias -> 7091
		{EventType: "qr_scan", SessionID: "s2", OriginNodeID: uintPtr(7091), CreatedAt: now}, // current LIVE
		{EventType: "qr_scan", SessionID: "s3", OriginNodeID: uintPtr(7091), CreatedAt: now}, // current LIVE
		{EventType: "qr_scan", SessionID: "s4", OriginNodeID: uintPtr(7200), CreatedAt: now}, // unnamed entrance with parent building
		{EventType: "qr_scan", SessionID: "s5", OriginNodeID: uintPtr(7200), CreatedAt: now},
		{EventType: "qr_scan", SessionID: "s6", OriginNodeID: uintPtr(9999), CreatedAt: now}, // deleted node without alias
	}
	for _, e := range events {
		acc.add(e)
	}

	acc.qrOrigins = consolidateQROriginCounts(acc.qrOrigins, map[uint]uint{
		5001: 7091,
	})

	parentBuildingID := uint(7100)
	liveNodes := []models.MapNode{
		{ID: 7091, Name: "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก", IsBuilding: true, NodeType: "building"},
		{ID: 7100, Name: "อาคารเภสัชกรรม", IsBuilding: true, NodeType: "building"},
		{ID: 7200, Name: "", IsBuilding: false, NodeType: "entrance", BuildingNodeID: &parentBuildingID},
	}
	qrNeeded := map[uint]struct{}{
		7091: {},
		7200: {},
		9999: {},
	}
	qrLabels := buildQROriginLabelMap(nil, liveNodes, qrNeeded)
	summary := acc.finalizeWithQRNames(rk, now, sd, ed, nil, qrLabels, AnalyticsSystemStatus{})

	if summary.KPIs.QRScans != 6 {
		t.Fatalf("expected QRScans KPI=6, got %d", summary.KPIs.QRScans)
	}
	if len(summary.TopQROrigins) != 3 {
		t.Fatalf("expected 3 consolidated QR origins, got %d (%+v)", len(summary.TopQROrigins), summary.TopQROrigins)
	}

	// Ranked desc: 7091 (3 scans), 7200 (2 scans), 9999 (1 scan)
	if summary.TopQROrigins[0].OriginNodeID != 7091 || summary.TopQROrigins[0].Scans != 3 ||
		summary.TopQROrigins[0].Name != "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก" {
		t.Fatalf("unexpected rank 1 QR origin: %+v", summary.TopQROrigins[0])
	}
	if summary.TopQROrigins[1].OriginNodeID != 7200 || summary.TopQROrigins[1].Scans != 2 ||
		summary.TopQROrigins[1].Name != "ทางเข้า อาคารเภสัชกรรม" {
		t.Fatalf("unexpected rank 2 QR origin (expected parent building label): %+v", summary.TopQROrigins[1])
	}
	if summary.TopQROrigins[2].OriginNodeID != 9999 || summary.TopQROrigins[2].Scans != 1 ||
		summary.TopQROrigins[2].Name != "จุดสแกน QR #9999" {
		t.Fatalf("unexpected rank 3 QR origin (expected readable QR fallback): %+v", summary.TopQROrigins[2])
	}
}

func TestAnalyticsCustomDateRangeBangkokParsingAndValidation(t *testing.T) {
	nowUTC := time.Date(2026, 12, 25, 7, 0, 0, 0, time.UTC)

	// 1. Valid custom range: 2026-12-01..2026-12-15 in Asia/Bangkok (+07:00)
	dr, err := resolveAnalyticsRangeWithCustom("custom", "2026-12-01", "2026-12-15", nowUTC)
	if err != nil {
		t.Fatalf("expected valid custom range, got err=%v", err)
	}
	if dr.rangeKey != "custom" || dr.fromDate != "2026-12-01" || dr.toDate != "2026-12-15" {
		t.Fatalf("unexpected custom range metadata: %+v", dr)
	}
	wantSinceUTC := time.Date(2026, 11, 30, 17, 0, 0, 0, time.UTC) // 2026-12-01 00:00:00 +07:00
	wantUntilUTC := time.Date(2026, 12, 15, 17, 0, 0, 0, time.UTC) // 2026-12-16 00:00:00 +07:00
	if dr.since == nil || !dr.since.UTC().Equal(wantSinceUTC) {
		t.Fatalf("expected since=%v UTC, got %v", wantSinceUTC, dr.since)
	}
	if dr.until == nil || !dr.until.UTC().Equal(wantUntilUTC) {
		t.Fatalf("expected until=%v UTC, got %v", wantUntilUTC, dr.until)
	}
	if dr.startDay.Format("2006-01-02") != "2026-12-01" || dr.endDay.Format("2006-01-02") != "2026-12-15" {
		t.Fatalf("unexpected start/end days: %s..%s", dr.startDay.Format("2006-01-02"), dr.endDay.Format("2006-01-02"))
	}

	// 2. Single-day custom range and 366-day leap-year range should pass
	singleDay, err := resolveAnalyticsRangeWithCustom("custom", "2026-12-10", "2026-12-10", nowUTC)
	if err != nil {
		t.Fatalf("expected single-day custom range to pass, got %v", err)
	}
	if singleDay.until.Sub(*singleDay.since) != 24*time.Hour {
		t.Fatalf("expected exact 24h half-open window for single day, got %v", singleDay.until.Sub(*singleDay.since))
	}
	if _, err := resolveAnalyticsRangeWithCustom("custom", "2024-01-01", "2024-12-31", nowUTC); err != nil {
		t.Fatalf("expected 366-day leap year span to pass, got %v", err)
	}

	// 3. Backward compatibility: today/7d/30d/all keep until == nil
	for _, rk := range []string{"today", "7d", "30d", "all", ""} {
		legacy, err := resolveAnalyticsRangeWithCustom(rk, "", "", nowUTC)
		if err != nil {
			t.Fatalf("expected legacy range %q to succeed, got %v", rk, err)
		}
		if legacy.until != nil {
			t.Fatalf("expected legacy range %q to have nil until, got %v", rk, legacy.until)
		}
	}

	// 4. Invalid custom ranges must fail with error
	badCases := []struct {
		name string
		from string
		to   string
	}{
		{"missing_both", "", ""},
		{"missing_to", "2026-12-01", ""},
		{"missing_from", "", "2026-12-15"},
		{"bad_format_slash", "2026/12/01", "2026/12/15"},
		{"invalid_month", "2026-13-01", "2026-12-15"},
		{"non_leap_feb29", "2026-02-29", "2026-03-01"},
		{"from_after_to", "2026-12-16", "2026-12-15"},
		{"exceeds_366_days", "2025-01-01", "2026-01-02"},
	}
	for _, tc := range badCases {
		if _, err := resolveAnalyticsRangeWithCustom("custom", tc.from, tc.to, nowUTC); err == nil {
			t.Fatalf("case %s (%s..%s): expected error, got nil", tc.name, tc.from, tc.to)
		}
	}

	// 5. HTTP 400 validation on both GetAnalyticsSummary and ExportAnalyticsCSV
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/api/admin/analytics/summary", GetAnalyticsSummary)
	r.GET("/api/admin/analytics/export", ExportAnalyticsCSV)

	badURLs := []string{
		"/api/admin/analytics/summary?range=custom&from=2026-12-20&to=2026-12-10",
		"/api/admin/analytics/summary?range=custom&from=bad-date&to=2026-12-10",
		"/api/admin/analytics/export?range=custom&from=2026-12-20&to=2026-12-10",
		"/api/admin/analytics/export?range=custom",
	}
	for _, url := range badURLs {
		req := httptest.NewRequest(http.MethodGet, url, nil)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("GET %s: expected 400 Bad Request, got %d (%s)", url, w.Code, w.Body.String())
		}
		if !strings.Contains(w.Body.String(), `"error"`) {
			t.Fatalf("GET %s: expected JSON error body, got %s", url, w.Body.String())
		}
	}
}

func TestAnalyticsCustomWindowFilteringAndCSVExport(t *testing.T) {
	nowUTC := time.Date(2026, 12, 25, 7, 0, 0, 0, time.UTC)
	dr, err := resolveAnalyticsRangeWithCustom("custom", "2026-12-01", "2026-12-15", nowUTC)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	// Boundary timestamps around [2026-12-01 00:00:00 +07:00, 2026-12-16 00:00:00 +07:00)
	beforeStartUTC := time.Date(2026, 11, 30, 16, 59, 59, 0, time.UTC) // 2026-11-30 23:59:59 +07:00 -> OUT
	exactStartUTC := time.Date(2026, 11, 30, 17, 0, 0, 0, time.UTC)    // 2026-12-01 00:00:00 +07:00 -> IN
	exactEndInUTC := time.Date(2026, 12, 15, 16, 59, 59, 0, time.UTC)  // 2026-12-15 23:59:59 +07:00 -> IN
	exactAfterUTC := time.Date(2026, 12, 15, 17, 0, 0, 0, time.UTC)    // 2026-12-16 00:00:00 +07:00 -> OUT

	// 1. Analytics events filtering + continuous 15-day DailyTrend
	allAnalytics := []models.AnalyticsEvent{
		{EventType: "page_view", SessionID: "out-before", DeviceOS: "android", BrowserContext: "browser", CreatedAt: beforeStartUTC},
		{EventType: "page_view", SessionID: "in-start", DeviceOS: "android", BrowserContext: "line", CreatedAt: exactStartUTC},
		{EventType: "nav_start", SessionID: "in-end", TargetNodeID: uintPtr(5), DeviceOS: "ios", BrowserContext: "browser", CreatedAt: exactEndInUTC},
		{EventType: "page_view", SessionID: "out-after", DeviceOS: "desktop", BrowserContext: "browser", CreatedAt: exactAfterUTC},
	}

	acc := newAnalyticsAccumulator()
	filteredEvents := make([]models.AnalyticsEvent, 0)
	for _, evt := range allAnalytics {
		if isWithinTimeWindow(evt.CreatedAt, dr.since, dr.until) {
			acc.add(evt)
			filteredEvents = append(filteredEvents, evt)
		}
	}
	summary := acc.finalizeWithQRNames(dr.rangeKey, nowUTC, dr.startDay, dr.endDay, map[uint]string{5: "อาคาร OPD"}, nil, AnalyticsSystemStatus{})

	if summary.KPIs.PageViews != 1 || summary.KPIs.NavStarts != 1 || summary.KPIs.UniqueSessions != 2 {
		t.Fatalf("expected only in-window analytics events, got KPIs=%+v", summary.KPIs)
	}
	if len(summary.DailyTrend) != 15 {
		t.Fatalf("expected 15 continuous daily points for Dec 1..15, got %d", len(summary.DailyTrend))
	}
	if summary.DailyTrend[0].Date != "2026-12-01" || summary.DailyTrend[0].PageViews != 1 {
		t.Fatalf("expected Dec 1 to have 1 page_view, got %+v", summary.DailyTrend[0])
	}
	if summary.DailyTrend[7].Date != "2026-12-08" || summary.DailyTrend[7].PageViews != 0 {
		t.Fatalf("expected Dec 8 zero-filled day, got %+v", summary.DailyTrend[7])
	}
	if summary.DailyTrend[14].Date != "2026-12-15" || summary.DailyTrend[14].NavStarts != 1 {
		t.Fatalf("expected Dec 15 to have 1 nav_start, got %+v", summary.DailyTrend[14])
	}

	// 2. Search events filtering within the exact same [since, until) window (popular search_select only)
	allSearch := []models.SearchEvent{
		{EventType: "search_select", TargetType: "building", TargetLabel: "นอกช่วงก่อน", CreatedAt: beforeStartUTC},
		{EventType: "search_select", TargetType: "building", TargetLabel: "อาคาร OPD", CreatedAt: exactStartUTC},
		{EventType: "search_submit", QueryText: "คลินิกนอกเวลา", MatchedCount: 0, CreatedAt: exactEndInUTC},
		{EventType: "search_select", TargetType: "building", TargetLabel: "นอกช่วงหลัง", CreatedAt: exactAfterUTC},
	}
	searchAcc := newSearchSummaryAccumulator()
	for _, se := range allSearch {
		if isWithinTimeWindow(se.CreatedAt, dr.since, dr.until) {
			searchAcc.add(se)
		}
	}
	topSelected := searchAcc.finalize()
	if len(topSelected) != 1 || topSelected[0].Label != "อาคาร OPD" {
		t.Fatalf("expected only in-window search_select, got %+v", topSelected)
	}

	// 3. CSV export filename & rows for custom range
	if got := buildAnalyticsCSVFilename(dr, nowUTC); got != "analytics_2026-12-01_to_2026-12-15.csv" {
		t.Fatalf("unexpected custom CSV filename: %q", got)
	}
	legacy7d, _ := resolveAnalyticsRangeWithCustom("7d", "", "", nowUTC)
	if got := buildAnalyticsCSVFilename(legacy7d, nowUTC); got != "hospital-nav-analytics-7d-20261225.csv" {
		t.Fatalf("unexpected legacy CSV filename: %q", got)
	}

	var buf bytes.Buffer
	if err := writeAnalyticsEventsCSV(&buf, filteredEvents, map[uint]string{5: "อาคาร OPD"}); err != nil {
		t.Fatalf("writeAnalyticsEventsCSV failed: %v", err)
	}
	records, err := csv.NewReader(bytes.NewReader(buf.Bytes()[3:])).ReadAll()
	if err != nil {
		t.Fatalf("csv parse failed: %v", err)
	}
	if len(records) != 3 { // header + 2 in-window rows
		t.Fatalf("expected header + 2 in-window CSV rows, got %d", len(records))
	}
	if records[1][0] != "2026-12-01 00:00:00" || records[2][0] != "2026-12-15 23:59:59" {
		t.Fatalf("unexpected Bangkok CSV timestamps: %q, %q", records[1][0], records[2][0])
	}
}
