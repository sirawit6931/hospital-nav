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

func TestNormalizeSearchEventSelectOnly(t *testing.T) {
	now := time.Date(2026, 12, 25, 4, 30, 0, 0, time.UTC)

	// search_submit must NEVER be persisted (whether matched_count == 0 or > 0)
	if _, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:    "search_submit",
		QueryText:    "ศูนย์ไตเทียมใหม่",
		MatchedCount: 0,
	}, now); ok {
		t.Fatalf("expected search_submit with matched_count=0 to be rejected")
	}
	if _, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:    "search_submit",
		QueryText:    "คลินิกตา",
		MatchedCount: 5,
	}, now); ok {
		t.Fatalf("expected search_submit with matched_count>0 to be rejected")
	}

	// search_select with valid target and valid query_text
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

	// search_select: invalid query_text (PDPA / too short) is stripped while preserving valid target_label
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

	// search_select: invalid target_type rejected
	if _, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:   "search_select",
		TargetType:  "unknown_type",
		TargetLabel: "อาคารร่มเย็น",
	}, now); ok {
		t.Fatalf("expected invalid target_type to be rejected")
	}

	// search_select: blank target_label rejected
	if _, ok := normalizeSearchEvent(AnalyticsEventInput{
		EventType:   "search_select",
		TargetType:  "building",
		TargetLabel: "   ",
	}, now); ok {
		t.Fatalf("expected blank target_label to be rejected")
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
		{"zero_result_submit", `{"event_type":"search_submit","query_text":"ศูนย์ไตเทียมใหม่","matched_count":0}`},
		{"matched_submit", `{"event_type":"search_submit","query_text":"คลินิกตา","matched_count":3}`},
		{"pdpa_phone_submit", `{"event_type":"search_submit","query_text":"081-234-5678","matched_count":0}`},
		{"legacy_search_no_result", `{"event_type":"search_no_result","search_query":"คลินิกตา"}`},
		{"invalid_target_type_select", `{"event_type":"search_select","target_type":"bad","target_label":"ตึกร่มเย็น"}`},
		{"empty_label_select", `{"event_type":"search_select","target_type":"building","target_label":"  "}`},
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

func TestSearchSummaryAccumulatorPopularOnlyAndEmptySlice(t *testing.T) {
	// Empty accumulator must serialize as [] (never null) and omit zero_result_searches
	emptyAcc := newSearchSummaryAccumulator()
	emptySelected := emptyAcc.finalize()
	if emptySelected == nil {
		t.Fatalf("expected non-nil empty slice, got nil")
	}
	rawJSON, err := json.Marshal(AnalyticsSummaryResponse{
		TopSelectedSearches: emptySelected,
	})
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}
	if !strings.Contains(string(rawJSON), `"top_selected_searches":[]`) {
		t.Fatalf("expected empty top_selected_searches JSON array, got %s", string(rawJSON))
	}
	if strings.Contains(string(rawJSON), `"zero_result_searches"`) ||
		strings.Contains(string(rawJSON), `"top_zero_result_searches"`) {
		t.Fatalf("expected zero-result fields to be absent from JSON, got %s", string(rawJSON))
	}

	t1 := time.Date(2026, 12, 24, 2, 0, 0, 0, time.UTC)
	t2 := time.Date(2026, 12, 25, 3, 30, 0, 0, time.UTC)

	acc := newSearchSummaryAccumulator()
	events := []models.SearchEvent{
		{EventType: "search_select", TargetType: "building", TargetLabel: "อาคารร่มเย็น (ตึก 10 ชั้น)", CreatedAt: t1},
		{EventType: "search_select", TargetType: "building", TargetLabel: "อาคารร่มเย็น (ตึก 10 ชั้น)", CreatedAt: t2},
		{EventType: "search_select", TargetType: "department", TargetLabel: "คลินิกตา", CreatedAt: t1},
		// Legacy search_submit rows (if any) must be completely ignored
		{EventType: "search_submit", QueryText: "ร่มเย็น", MatchedCount: 2, CreatedAt: t2},
		{EventType: "search_submit", QueryText: "ศูนย์ไตเทียมใหม่", MatchedCount: 0, CreatedAt: t1},
	}
	for _, evt := range events {
		acc.add(evt)
	}

	topSelected := acc.finalize()
	if len(topSelected) != 2 {
		t.Fatalf("expected 2 top_selected_searches, got %d: %+v", len(topSelected), topSelected)
	}
	if topSelected[0].Label != "อาคารร่มเย็น (ตึก 10 ชั้น)" || topSelected[0].Count != 2 || topSelected[0].TargetType != "building" {
		t.Fatalf("unexpected topSelected[0]: %+v", topSelected[0])
	}
	if topSelected[0].LastSeenAt != t2.In(bangkokLocation).Format(time.RFC3339) {
		t.Fatalf("expected latest timestamp on topSelected[0], got %s", topSelected[0].LastSeenAt)
	}
	if topSelected[1].Label != "คลินิกตา" || topSelected[1].Count != 1 || topSelected[1].TargetType != "department" {
		t.Fatalf("unexpected topSelected[1]: %+v", topSelected[1])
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
