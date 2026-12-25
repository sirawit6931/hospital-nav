package handlers

import (
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"gorm.io/gorm"

	"hospital-nav-backend/models"
)

const (
	searchMinQueryRunes         = 2
	searchMaxQueryRunes         = 80
	searchMinTargetLabelRunes   = 2
	searchMaxTargetLabelRunes   = 160
	searchMaxRepeatedRuneStreak = 4
	searchPDPAIdentifierDigits  = 7
	searchSummaryTopLimit       = 15
)

var allowedSearchTargetTypes = map[string]struct{}{
	"building":   {},
	"department": {},
	"service":    {},
}

// AnalyticsTopSelectedSearch represents an item users intentionally selected from search suggestions.
type AnalyticsTopSelectedSearch struct {
	Label      string `json:"label"`
	TargetType string `json:"target_type"`
	Count      int64  `json:"count"`
	LastSeenAt string `json:"last_seen_at"`
}

// AnalyticsZeroResultSearchItem represents an intentionally submitted search query that returned 0 results.
type AnalyticsZeroResultSearchItem struct {
	Query      string `json:"query"`
	Count      int64  `json:"count"`
	LastSeenAt string `json:"last_seen_at"`
}

func collapseWhitespace(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	return strings.Join(strings.Fields(trimmed), " ")
}

func hasLetterOrDigit(s string) bool {
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return true
		}
	}
	return false
}

func hasExcessiveRepeatedRune(s string, maxStreak int) bool {
	var prev rune
	streak := 0
	for _, r := range s {
		norm := unicode.ToLower(r)
		if streak > 0 && norm == prev {
			streak++
			if streak > maxStreak {
				return true
			}
		} else {
			prev = norm
			streak = 1
		}
	}
	return false
}

func isPDPADigitSeparator(r rune) bool {
	return unicode.IsSpace(r) || r == '-' || r == '.' || r == '/'
}

// containsPDPAIdentifierDigits returns true when input contains 7 or more consecutive digits
// (ASCII or Thai digits), allowing '-', '.', '/', or whitespace separators between digits
// (e.g., phone numbers, HN numbers, or national ID numbers).
func containsPDPAIdentifierDigits(s string) bool {
	digitStreak := 0
	for _, r := range s {
		if unicode.IsDigit(r) {
			digitStreak++
			if digitStreak >= searchPDPAIdentifierDigits {
				return true
			}
			continue
		}
		if digitStreak > 0 && isPDPADigitSeparator(r) {
			continue
		}
		digitStreak = 0
	}
	return false
}

// sanitizeSearchQuery validates and normalizes user-typed search queries.
// Rejects queries shorter than 2 runes, longer than 80 runes, symbol-only strings,
// strings with >4 identical consecutive runes, or PDPA-sensitive >=7 digit identifiers.
func sanitizeSearchQuery(raw string) (string, bool) {
	collapsed := collapseWhitespace(raw)
	if collapsed == "" {
		return "", false
	}
	runeLen := utf8.RuneCountInString(collapsed)
	if runeLen < searchMinQueryRunes || runeLen > searchMaxQueryRunes {
		return "", false
	}
	if !hasLetterOrDigit(collapsed) {
		return "", false
	}
	if hasExcessiveRepeatedRune(collapsed, searchMaxRepeatedRuneStreak) {
		return "", false
	}
	if containsPDPAIdentifierDigits(collapsed) {
		return "", false
	}
	return strings.ToLower(collapsed), true
}

// sanitizeSearchTargetLabel validates the selected item label while preserving Thai/English casing.
func sanitizeSearchTargetLabel(raw string) (string, bool) {
	collapsed := collapseWhitespace(raw)
	if collapsed == "" {
		return "", false
	}
	runeLen := utf8.RuneCountInString(collapsed)
	if runeLen < searchMinTargetLabelRunes || runeLen > searchMaxTargetLabelRunes {
		return "", false
	}
	if !hasLetterOrDigit(collapsed) {
		return "", false
	}
	if containsPDPAIdentifierDigits(collapsed) {
		return "", false
	}
	return collapsed, true
}

// normalizeSearchEvent validates and converts an AnalyticsEventInput with event_type
// "search_submit" or "search_select" into a PDPA-safe SearchEvent.
// Returns (event, shouldPersist). Invalid/filtered payloads return shouldPersist=false
// so the handler can reply silently (204 No Content).
func normalizeSearchEvent(input AnalyticsEventInput, now time.Time) (models.SearchEvent, bool) {
	eventType := strings.ToLower(strings.TrimSpace(input.EventType))
	rawQuery := input.QueryText
	if rawQuery == "" {
		rawQuery = input.SearchQuery
	}

	switch eventType {
	case "search_submit":
		cleanQuery, ok := sanitizeSearchQuery(rawQuery)
		if !ok {
			return models.SearchEvent{}, false
		}
		matched := input.MatchedCount
		if matched < 0 {
			matched = 0
		}
		return models.SearchEvent{
			EventType:    "search_submit",
			QueryText:    cleanQuery,
			MatchedCount: matched,
			CreatedAt:    now.UTC(),
		}, true

	case "search_select":
		targetType := strings.ToLower(strings.TrimSpace(input.TargetType))
		if _, ok := allowedSearchTargetTypes[targetType]; !ok {
			return models.SearchEvent{}, false
		}
		cleanLabel, ok := sanitizeSearchTargetLabel(input.TargetLabel)
		if !ok {
			return models.SearchEvent{}, false
		}
		cleanQuery := ""
		if strings.TrimSpace(rawQuery) != "" {
			if q, valid := sanitizeSearchQuery(rawQuery); valid {
				cleanQuery = q
			}
		}
		targetID := normalizePositiveUintPtr(input.TargetID)
		if targetID == nil {
			targetID = normalizePositiveUintPtr(input.TargetNodeID)
		}
		return models.SearchEvent{
			EventType:   "search_select",
			QueryText:   cleanQuery,
			TargetType:  targetType,
			TargetID:    targetID,
			TargetLabel: cleanLabel,
			CreatedAt:   now.UTC(),
		}, true

	default:
		return models.SearchEvent{}, false
	}
}

type selectedSearchAgg struct {
	label      string
	targetType string
	count      int64
	lastSeenAt time.Time
}

type searchSummaryAccumulator struct {
	selected map[string]*selectedSearchAgg
	zero     map[string]*searchAgg
}

func newSearchSummaryAccumulator() *searchSummaryAccumulator {
	return &searchSummaryAccumulator{
		selected: make(map[string]*selectedSearchAgg),
		zero:     make(map[string]*searchAgg),
	}
}

func (a *searchSummaryAccumulator) add(evt models.SearchEvent) {
	switch evt.EventType {
	case "search_select":
		label := collapseWhitespace(evt.TargetLabel)
		targetType := strings.ToLower(strings.TrimSpace(evt.TargetType))
		if label == "" {
			return
		}
		if _, ok := allowedSearchTargetTypes[targetType]; !ok {
			targetType = "building"
		}
		key := targetType + "::" + strings.ToLower(label)
		rec, ok := a.selected[key]
		if !ok {
			rec = &selectedSearchAgg{
				label:      label,
				targetType: targetType,
				lastSeenAt: evt.CreatedAt,
			}
			a.selected[key] = rec
		}
		rec.count++
		if evt.CreatedAt.After(rec.lastSeenAt) {
			rec.lastSeenAt = evt.CreatedAt
			rec.label = label
		}

	case "search_submit":
		if evt.MatchedCount != 0 {
			return
		}
		q, ok := sanitizeSearchQuery(evt.QueryText)
		if !ok {
			return
		}
		rec, exists := a.zero[q]
		if !exists {
			rec = &searchAgg{lastSeenAt: evt.CreatedAt}
			a.zero[q] = rec
		}
		rec.count++
		if evt.CreatedAt.After(rec.lastSeenAt) {
			rec.lastSeenAt = evt.CreatedAt
		}
	}
}

func (a *searchSummaryAccumulator) finalize() ([]AnalyticsTopSelectedSearch, []AnalyticsZeroResultSearchItem) {
	loc := bangkokLocation

	topSelected := make([]AnalyticsTopSelectedSearch, 0, len(a.selected))
	for _, rec := range a.selected {
		topSelected = append(topSelected, AnalyticsTopSelectedSearch{
			Label:      rec.label,
			TargetType: rec.targetType,
			Count:      rec.count,
			LastSeenAt: rec.lastSeenAt.In(loc).Format(time.RFC3339),
		})
	}
	sort.Slice(topSelected, func(i, j int) bool {
		if topSelected[i].Count != topSelected[j].Count {
			return topSelected[i].Count > topSelected[j].Count
		}
		if topSelected[i].LastSeenAt != topSelected[j].LastSeenAt {
			return topSelected[i].LastSeenAt > topSelected[j].LastSeenAt
		}
		return topSelected[i].Label < topSelected[j].Label
	})
	if len(topSelected) > searchSummaryTopLimit {
		topSelected = topSelected[:searchSummaryTopLimit]
	}

	zeroResults := make([]AnalyticsZeroResultSearchItem, 0, len(a.zero))
	for q, rec := range a.zero {
		zeroResults = append(zeroResults, AnalyticsZeroResultSearchItem{
			Query:      q,
			Count:      rec.count,
			LastSeenAt: rec.lastSeenAt.In(loc).Format(time.RFC3339),
		})
	}
	sort.Slice(zeroResults, func(i, j int) bool {
		if zeroResults[i].Count != zeroResults[j].Count {
			return zeroResults[i].Count > zeroResults[j].Count
		}
		if zeroResults[i].LastSeenAt != zeroResults[j].LastSeenAt {
			return zeroResults[i].LastSeenAt > zeroResults[j].LastSeenAt
		}
		return zeroResults[i].Query < zeroResults[j].Query
	})
	if len(zeroResults) > searchSummaryTopLimit {
		zeroResults = zeroResults[:searchSummaryTopLimit]
	}

	return topSelected, zeroResults
}

func aggregateSearchSummary(db *gorm.DB, since *time.Time) ([]AnalyticsTopSelectedSearch, []AnalyticsZeroResultSearchItem, error) {
	topSelected := make([]AnalyticsTopSelectedSearch, 0)
	zeroResults := make([]AnalyticsZeroResultSearchItem, 0)
	if db == nil {
		return topSelected, zeroResults, nil
	}

	acc := newSearchSummaryAccumulator()
	query := db.Model(&models.SearchEvent{}).
		Select("id, event_type, query_text, matched_count, target_type, target_id, target_label, created_at")
	if since != nil {
		query = query.Where("created_at >= ?", since.UTC())
	}

	var batch []models.SearchEvent
	if err := query.FindInBatches(&batch, analyticsBatchSize, func(_ *gorm.DB, _ int) error {
		for _, evt := range batch {
			acc.add(evt)
		}
		return nil
	}).Error; err != nil {
		return topSelected, zeroResults, err
	}

	topSelected, zeroResults = acc.finalize()
	return topSelected, zeroResults, nil
}
