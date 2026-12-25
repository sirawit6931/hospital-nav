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

	// Disallowed event type (including arrival KPI attempt)
	for _, bad := range []string{"", "nav_arrived", "arrival", "click", "PAGE VIEW"} {
		if _, _, err := normalizeAnalyticsEvent(AnalyticsEventInput{EventType: bad}, now); err == nil {
			t.Fatalf("expected event_type %q to be rejected", bad)
		}
	}

	// search_no_result normalization, rune-safe truncation (120 runes), and blank ignore
	longThai := strings.Repeat("ก", 140)
	evt, persist, err := normalizeAnalyticsEvent(AnalyticsEventInput{
		EventType:   "search_no_result",
		SessionID:   strings.Repeat("x", 90),
		SearchQuery: "  " + longThai + "  ",
	}, now)
	if err != nil || !persist {
		t.Fatalf("expected valid search_no_result, err=%v persist=%v", err, persist)
	}
	if len([]rune(evt.SearchQuery)) != 120 {
		t.Fatalf("expected SearchQuery capped at 120 runes, got %d", len([]rune(evt.SearchQuery)))
	}
	if len([]rune(evt.SessionID)) != 64 {
		t.Fatalf("expected SessionID capped at 64 runes, got %d", len([]rune(evt.SessionID)))
	}

	evtCase, persistCase, errCase := normalizeAnalyticsEvent(AnalyticsEventInput{
		EventType:   "search_no_result",
		SearchQuery: "  CT   Scan  ",
	}, now)
	if errCase != nil || !persistCase || evtCase.SearchQuery != "ct scan" {
		t.Fatalf("expected lowercased collapsed 'ct scan', got %q (err=%v persist=%v)", evtCase.SearchQuery, errCase, persistCase)
	}

	if _, persistEmpty, errEmpty := normalizeAnalyticsEvent(AnalyticsEventInput{
		EventType:   "search_no_result",
		SearchQuery: "   ",
	}, now); errEmpty != nil || persistEmpty {
		t.Fatalf("expected blank search_no_result to be ignored without error, persist=%v err=%v", persistEmpty, errEmpty)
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
		{EventType: "search_no_result", SessionID: "s1", SearchQuery: "คลินิกตา", CreatedAt: earlierUTC},
		{EventType: "search_no_result", SessionID: "s2", SearchQuery: "คลินิกตา", CreatedAt: crossingUTC},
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

	// Top zero-result searches grouped with latest timestamp
	if len(summary.TopZeroResultSearches) != 1 || summary.TopZeroResultSearches[0].Count != 2 {
		t.Fatalf("unexpected top zero-result searches: %+v", summary.TopZeroResultSearches)
	}
	if summary.TopZeroResultSearches[0].LastSeenAt != crossingUTC.In(bangkokLocation).Format(time.RFC3339) {
		t.Fatalf("unexpected last_seen_at: %s", summary.TopZeroResultSearches[0].LastSeenAt)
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

func TestAnalyticsTopDestinationsAndSearchesCaps(t *testing.T) {
	now := time.Date(2026, 12, 17, 3, 0, 0, 0, time.UTC)
	acc := newAnalyticsAccumulator()
	for i := uint(1); i <= 15; i++ {
		acc.add(models.AnalyticsEvent{EventType: "nav_start", SessionID: "s", TargetNodeID: uintPtr(i), CreatedAt: now})
	}
	for i := 0; i < 20; i++ {
		acc.add(models.AnalyticsEvent{
			EventType:   "search_no_result",
			SessionID:   "s",
			SearchQuery: strings.Repeat("a", i+2),
			CreatedAt:   now,
		})
	}
	rk, _, sd, ed := resolveAnalyticsRange("today", now)
	s := acc.finalize(rk, now, sd, ed, nil, AnalyticsSystemStatus{})
	if len(s.TopDestinations) != 10 {
		t.Fatalf("expected top destinations capped at 10, got %d", len(s.TopDestinations))
	}
	if s.TopDestinations[0].Name != "อาคาร #1" {
		t.Fatalf("expected fallback node name 'อาคาร #1', got %q", s.TopDestinations[0].Name)
	}
	if len(s.TopZeroResultSearches) != 15 {
		t.Fatalf("expected top zero-result searches capped at 15, got %d", len(s.TopZeroResultSearches))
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
