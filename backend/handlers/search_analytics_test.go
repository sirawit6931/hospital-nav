package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

func TestSanitizeSearchQueryNoiseAndPDPA(t *testing.T) {
	rejected := []struct {
		name  string
		input string
	}{
		{"empty", ""},
		{"spaces_only", "    "},
		{"single_thai_rune", "ก"},
		{"single_latin_rune", "a"},
		{"over_80_thai_runes", strings.Repeat("กขคง", 20) + "จ"},
		{"repeated_thai_gt_4", "งงงงงงง"},
		{"repeated_latin_gt_4", "aaaaa"},
		{"repeated_mixed_case_gt_4", "AaAaA"},
		{"symbols_only_dashes", "-----"},
		{"symbols_only_question", "??? !!!"},
		{"pdpa_phone_compact", "0812345678"},
		{"pdpa_phone_dashes", "081-234-5678"},
		{"pdpa_phone_spaces", "081 234 5678"},
		{"pdpa_phone_dots", "081.234.5678"},
		{"pdpa_phone_slashes", "081/234/5678"},
		{"pdpa_hn_7_digits", "HN 1234567"},
		{"pdpa_hn_dashed", "HN 123-4567"},
		{"pdpa_national_id", "1-4701-00123-45-6"},
		{"pdpa_thai_digits", "๐๘๑-๒๓๔-๕๖๗๘"},
	}

	for _, tc := range rejected {
		if got, ok := sanitizeSearchQuery(tc.input); ok {
			t.Fatalf("case %s (%q): expected rejected, got accepted %q", tc.name, tc.input, got)
		}
	}

	accepted := []struct {
		input string
		want  string
	}{
		{"  ตึก   10  ชั้น ", "ตึก 10 ชั้น"},
		{"  CT   Scan  2F ", "ct scan 2f"},
		{"ห้อง 204", "ห้อง 204"},
		{"ICU 2", "icu 2"},
		{"aaaa", "aaaa"},
		{strings.Repeat("กขคง", 20), strings.Repeat("กขคง", 20)},
	}

	for _, tc := range accepted {
		got, ok := sanitizeSearchQuery(tc.input)
		if !ok || got != tc.want {
			t.Fatalf("sanitizeSearchQuery(%q) = (%q, %v), want (%q, true)", tc.input, got, ok, tc.want)
		}
	}
}

func TestNormalizeSearchEventSubmitAndSelect(t *testing.T) {
	now := time.Date(2026, 12, 25, 4, 30, 0, 0, time.UTC)

	// Type 1: search_submit with 0 results
	submitEvt, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:    "search_submit",
		QueryText:    "  ศูนย์ไตเทียมใหม่  ",
		MatchedCount: 0,
	}, now)
	if !ok {
		t.Fatalf("expected valid search_submit to persist")
	}
	if submitEvt.EventType != "search_submit" || submitEvt.QueryText != "ศูนย์ไตเทียมใหม่" || submitEvt.MatchedCount != 0 {
		t.Fatalf("unexpected submitEvt: %+v", submitEvt)
	}

	// Negative matched_count clamped to 0
	submitNeg, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:    "search_submit",
		QueryText:    "คลินิกตา",
		MatchedCount: -5,
	}, now)
	if !ok || submitNeg.MatchedCount != 0 {
		t.Fatalf("expected negative matched_count clamped to 0, got %+v (ok=%v)", submitNeg, ok)
	}

	// Type 1 rejected on PDPA phone number
	if _, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:    "search_submit",
		QueryText:    "081-234-5678",
		MatchedCount: 0,
	}, now); ok {
		t.Fatalf("expected PDPA phone search_submit to be rejected")
	}

	// Type 2: search_select with valid target and valid query_text
	selectEvt, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:   "search_select",
		TargetType:  "department",
		TargetID:    uintPtr(15),
		TargetLabel: "  คลินิกตา  ",
		QueryText:   "  ตา ",
	}, now)
	if !ok {
		t.Fatalf("expected valid search_select to persist")
	}
	if selectEvt.TargetType != "department" || selectEvt.TargetLabel != "คลินิกตา" || selectEvt.QueryText != "ตา" {
		t.Fatalf("unexpected selectEvt: %+v", selectEvt)
	}
	if selectEvt.TargetID == nil || *selectEvt.TargetID != 15 {
		t.Fatalf("expected TargetID=15, got %v", selectEvt.TargetID)
	}

	// Type 2: invalid query_text (PDPA / too short) is stripped while preserving valid target_label
	selectStripped, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:   "search_select",
		TargetType:  "building",
		TargetID:    uintPtr(7),
		TargetLabel: "อาคารร่มเย็น (ตึก 10 ชั้น)",
		QueryText:   "081-234-5678",
	}, now)
	if !ok {
		t.Fatalf("expected search_select with valid target_label and invalid query_text to persist")
	}
	if selectStripped.QueryText != "" {
		t.Fatalf("expected invalid query_text to be stripped to empty, got %q", selectStripped.QueryText)
	}
	if selectStripped.TargetLabel != "อาคารร่มเย็น (ตึก 10 ชั้น)" {
		t.Fatalf("expected TargetLabel preserved, got %q", selectStripped.TargetLabel)
	}

	// Type 2: invalid target_type rejected
	if _, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:   "search_select",
		TargetType:  "unknown_type",
		TargetLabel: "อาคารร่มเย็น",
	}, now); ok {
		t.Fatalf("expected invalid target_type to be rejected")
	}
}

func TestSearchEventHandlerSilentRejects(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/api/analytics/event", RecordAnalyticsEvent)

	cases := []struct {
		name string
		body string
	}{
		{"pdpa_phone_submit", `{"event_type":"search_submit","query_text":"081-234-5678","matched_count":0}`},
		{"short_query_submit", `{"event_type":"search_submit","query_text":"ก","matched_count":0}`},
		{"repeated_noise_submit", `{"event_type":"search_submit","query_text":"งงงงงงง","matched_count":0}`},
		{"legacy_search_no_result", `{"event_type":"search_no_result","search_query":"คลินิกตา"}`},
		{"invalid_target_type_select", `{"event_type":"search_select","target_type":"bad","target_label":"ตึกร่มเย็น"}`},
	}

	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodPost, "/api/analytics/event", strings.NewReader(tc.body))
		req.RemoteAddr = "127.0.0.1:23456"
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusNoContent {
			t.Fatalf("case %s: expected 204 No Content, got %d (%s)", tc.name, w.Code, w.Body.String())
		}
	}
}

func TestSearchSummaryAccumulatorTwoTabsAndEmptySlices(t *testing.T) {
	// Empty accumulator must serialize as [] (never null)
	emptyAcc := newSearchSummaryAccumulator()
	emptySelected, emptyZero := emptyAcc.finalize()
	if emptySelected == nil || emptyZero == nil {
		t.Fatalf("expected non-nil empty slices, got selected=%v zero=%v", emptySelected, emptyZero)
	}
	rawJSON, err := json.Marshal(AnalyticsSummaryResponse{
		TopSelectedSearches: emptySelected,
		ZeroResultSearches:  emptyZero,
	})
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}
	if !strings.Contains(string(rawJSON), `"top_selected_searches":[]`) ||
		!strings.Contains(string(rawJSON), `"zero_result_searches":[]`) {
		t.Fatalf("expected empty JSON arrays, got %s", string(rawJSON))
	}

	t1 := time.Date(2026, 12, 24, 2, 0, 0, 0, time.UTC)
	t2 := time.Date(2026, 12, 25, 3, 30, 0, 0, time.UTC)

	acc := newSearchSummaryAccumulator()
	events := []models.SearchEvent{
		{EventType: "search_select", TargetType: "building", TargetLabel: "อาคารร่มเย็น (ตึก 10 ชั้น)", CreatedAt: t1},
		{EventType: "search_select", TargetType: "building", TargetLabel: "อาคารร่มเย็น (ตึก 10 ชั้น)", CreatedAt: t2},
		{EventType: "search_select", TargetType: "department", TargetLabel: "คลินิกตา", CreatedAt: t1},
		// Submitted with matched_count > 0 must NOT appear in zero_result_searches
		{EventType: "search_submit", QueryText: "ร่มเย็น", MatchedCount: 2, CreatedAt: t2},
		// Submitted with matched_count == 0 MUST appear in zero_result_searches
		{EventType: "search_submit", QueryText: "ศูนย์ไตเทียมใหม่", MatchedCount: 0, CreatedAt: t1},
		{EventType: "search_submit", QueryText: "ศูนย์ไตเทียมใหม่", MatchedCount: 0, CreatedAt: t2},
		{EventType: "search_submit", QueryText: "ห้องบัตร", MatchedCount: 0, CreatedAt: t1},
	}
	for _, evt := range events {
		acc.add(evt)
	}

	topSelected, zeroResults := acc.finalize()
	if len(topSelected) != 2 {
		t.Fatalf("expected 2 top_selected_searches, got %d: %+v", len(topSelected), topSelected)
	}
	if topSelected[0].Label != "อาคารร่มเย็น (ตึก 10 ชั้น)" || topSelected[0].Count != 2 || topSelected[0].TargetType != "building" {
		t.Fatalf("unexpected topSelected[0]: %+v", topSelected[0])
	}
	if topSelected[0].LastSeenAt != t2.In(bangkokLocation).Format(time.RFC3339) {
		t.Fatalf("expected latest timestamp on topSelected[0], got %s", topSelected[0].LastSeenAt)
	}

	if len(zeroResults) != 2 {
		t.Fatalf("expected 2 zero_result_searches, got %d: %+v", len(zeroResults), zeroResults)
	}
	if zeroResults[0].Query != "ศูนย์ไตเทียมใหม่" || zeroResults[0].Count != 2 {
		t.Fatalf("unexpected zeroResults[0]: %+v", zeroResults[0])
	}
	if zeroResults[1].Query != "ห้องบัตร" || zeroResults[1].Count != 1 {
		t.Fatalf("unexpected zeroResults[1]: %+v", zeroResults[1])
	}
}

func TestSearchEventRetentionCutoffAndNilGuard(t *testing.T) {
	now := time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)
	cutoff := config.SearchEventRetentionCutoff(now)
	expected := now.AddDate(0, 0, -90)
	if !cutoff.Equal(expected) {
		t.Fatalf("expected 90-day cutoff %v, got %v", expected, cutoff)
	}
	if config.SearchEventRetentionDays != 90 || config.SearchEventMaxRows != 20000 {
		t.Fatalf("unexpected retention constants: days=%d maxRows=%d", config.SearchEventRetentionDays, config.SearchEventMaxRows)
	}
	if _, _, err := config.PruneSearchEvents(nil, config.SearchEventMaxRows, now); err == nil {
		t.Fatalf("expected error when calling PruneSearchEvents with nil db")
	}
}
