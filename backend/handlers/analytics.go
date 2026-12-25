package handlers

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

const (
	analyticsMaxBodyBytes       = 4096
	analyticsMaxSessionIDRunes  = 64
	analyticsTopDestinationsMax = 10
	analyticsTopQROriginsMax    = 10
	analyticsBatchSize          = 2000
	analyticsCustomMaxDays      = 366

	analyticsRateWindow       = time.Minute
	analyticsRateMaxPerIP     = 120
	analyticsRateMaxGlobal    = 2000
	analyticsRateMaxMapEntry = 4096
)

var (
	allowedAnalyticsEvents = map[string]struct{}{
		"page_view":        {},
		"qr_scan":          {},
		"route_preview":    {},
		"nav_start":        {},
		"nav_sim_start":    {},
		"manual_step_mode": {},
	}

	allowedDeviceOS = map[string]struct{}{
		"android": {},
		"ios":     {},
		"desktop": {},
		"other":   {},
	}

	allowedBrowserContexts = map[string]struct{}{
		"browser":   {},
		"line":      {},
		"facebook":  {},
		"messenger": {},
		"other":     {},
	}
)

// AnalyticsEventInput represents the JSON payload accepted by POST /api/analytics/event.
type AnalyticsEventInput struct {
	EventType      string `json:"event_type"`
	SessionID      string `json:"session_id"`
	TargetNodeID   *uint  `json:"target_node_id"`
	OriginNodeID   *uint  `json:"origin_node_id"`
	SearchQuery    string `json:"search_query"`
	QueryText      string `json:"query_text"`
	MatchedCount   int    `json:"matched_count"`
	TargetType     string `json:"target_type"`
	TargetID       *uint  `json:"target_id"`
	TargetLabel    string `json:"target_label"`
	DeviceOS       string `json:"device_os"`
	BrowserContext string `json:"browser_context"`
	MapViewMode    string `json:"map_view_mode"`
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	count := 0
	for idx := range s {
		if count == maxRunes {
			return s[:idx]
		}
		count++
	}
	return s
}

func normalizeAnalyticsMapViewMode(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "3d":
		return "3d"
	case "satellite":
		return "satellite"
	case "road", "street":
		return "road"
	default:
		return ""
	}
}

func normalizePositiveUintPtr(v *uint) *uint {
	if v == nil || *v == 0 {
		return nil
	}
	cp := *v
	return &cp
}

// normalizeAnalyticsEvent validates and sanitizes an incoming public analytics payload.
// Returns (event, shouldPersist, err).
func normalizeAnalyticsEvent(input AnalyticsEventInput, now time.Time) (models.AnalyticsEvent, bool, error) {
	eventType := strings.ToLower(strings.TrimSpace(input.EventType))
	if _, ok := allowedAnalyticsEvents[eventType]; !ok {
		return models.AnalyticsEvent{}, false, errors.New("invalid event_type")
	}

	sessionID := truncateRunes(strings.TrimSpace(input.SessionID), analyticsMaxSessionIDRunes)

	deviceOS := strings.ToLower(strings.TrimSpace(input.DeviceOS))
	if _, ok := allowedDeviceOS[deviceOS]; !ok {
		deviceOS = "other"
	}

	browserCtx := strings.ToLower(strings.TrimSpace(input.BrowserContext))
	if _, ok := allowedBrowserContexts[browserCtx]; !ok {
		browserCtx = "other"
	}

	evt := models.AnalyticsEvent{
		EventType:      eventType,
		SessionID:      sessionID,
		TargetNodeID:   normalizePositiveUintPtr(input.TargetNodeID),
		OriginNodeID:   normalizePositiveUintPtr(input.OriginNodeID),
		SearchQuery:    "",
		DeviceOS:       deviceOS,
		BrowserContext: browserCtx,
		MapViewMode:    normalizeAnalyticsMapViewMode(input.MapViewMode),
		CreatedAt:      now.UTC(),
	}
	return evt, true, nil
}

// --- Lightweight in-memory burst rate limiter (IPs are NEVER persisted or logged) ---

type analyticsWindowCounter struct {
	count       int
	windowStart time.Time
}

type analyticsRateLimiter struct {
	mu           sync.Mutex
	window       time.Duration
	maxPerIP     int
	maxGlobal    int
	global       analyticsWindowCounter
	perIP        map[string]*analyticsWindowCounter
	lastPruneAt  time.Time
}

func newAnalyticsRateLimiter(window time.Duration, maxPerIP, maxGlobal int) *analyticsRateLimiter {
	return &analyticsRateLimiter{
		window:    window,
		maxPerIP:  maxPerIP,
		maxGlobal: maxGlobal,
		perIP:     make(map[string]*analyticsWindowCounter),
	}
}

func (l *analyticsRateLimiter) pruneExpiredLocked(now time.Time) {
	for k, rec := range l.perIP {
		if now.Sub(rec.windowStart) >= l.window {
			delete(l.perIP, k)
		}
	}
	l.lastPruneAt = now
}

func (l *analyticsRateLimiter) Allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	if l.global.windowStart.IsZero() || now.Sub(l.global.windowStart) >= l.window {
		l.global.windowStart = now
		l.global.count = 0
	}
	if l.maxGlobal > 0 && l.global.count >= l.maxGlobal {
		return false
	}

	if l.lastPruneAt.IsZero() {
		l.lastPruneAt = now
	} else if len(l.perIP) >= analyticsRateMaxMapEntry || now.Sub(l.lastPruneAt) >= l.window {
		l.pruneExpiredLocked(now)
		// Hard cap in case of extreme distributed flood
		if len(l.perIP) >= analyticsRateMaxMapEntry {
			clear(l.perIP)
		}
	}

	if ip != "" && l.maxPerIP > 0 {
		rec, exists := l.perIP[ip]
		if !exists || now.Sub(rec.windowStart) >= l.window {
			rec = &analyticsWindowCounter{windowStart: now, count: 0}
			l.perIP[ip] = rec
		}
		if rec.count >= l.maxPerIP {
			return false
		}
		rec.count++
	}

	l.global.count++
	return true
}

var publicAnalyticsLimiter = newAnalyticsRateLimiter(
	analyticsRateWindow,
	analyticsRateMaxPerIP,
	analyticsRateMaxGlobal,
)

// RecordAnalyticsEvent handles POST /api/analytics/event (public, PDPA-safe).
func RecordAnalyticsEvent(c *gin.Context) {
	if !publicAnalyticsLimiter.Allow(c.ClientIP(), time.Now()) {
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "rate limit exceeded"})
		return
	}

	if c.Request.Body == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "empty request body"})
		return
	}
	limitedReader := http.MaxBytesReader(c.Writer, c.Request.Body, analyticsMaxBodyBytes)
	rawBody, err := io.ReadAll(limitedReader)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "payload too large"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	var input AnalyticsEventInput
	if err := json.Unmarshal(rawBody, &input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON payload"})
		return
	}

	eventType := strings.ToLower(strings.TrimSpace(input.EventType))
	switch eventType {
	case "search_select":
		searchEvt, shouldPersist := normalizeSearchEvent(input, time.Now().UTC())
		if !shouldPersist {
			c.Status(http.StatusNoContent)
			return
		}
		if config.DB == nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database unavailable"})
			return
		}
		if err := config.DB.Create(&searchEvt).Error; err != nil {
			log.Printf("[Analytics] Failed to insert search event (%s): %v", searchEvt.EventType, err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to record event"})
			return
		}
		c.JSON(http.StatusAccepted, gin.H{"status": "accepted"})
		return
	case "search_submit", "search_no_result":
		// Zero-result / raw submit search events are silently ignored and never persisted.
		c.Status(http.StatusNoContent)
		return
	}

	evt, shouldPersist, err := normalizeAnalyticsEvent(input, time.Now().UTC())
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if !shouldPersist {
		c.JSON(http.StatusAccepted, gin.H{"status": "ignored"})
		return
	}

	if config.DB == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database unavailable"})
		return
	}

	if err := config.DB.Create(&evt).Error; err != nil {
		log.Printf("[Analytics] Failed to insert event (%s): %v", evt.EventType, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to record event"})
		return
	}

	c.JSON(http.StatusAccepted, gin.H{"status": "accepted"})
}

// --- Summary Aggregation ---

type AnalyticsKPIs struct {
	PageViews       int64 `json:"page_views"`
	UniqueSessions  int64 `json:"unique_sessions"`
	NavStarts       int64 `json:"nav_starts"`
	NavStartsFromQR int64 `json:"nav_starts_from_qr"`
	NavSimStarts    int64 `json:"nav_sim_starts"`
	QRScans         int64 `json:"qr_scans"`
	RoutePreviews   int64 `json:"route_previews"`
	ManualStepModes int64 `json:"manual_step_modes"`
}

type AnalyticsDailyPoint struct {
	Date         string `json:"date"`
	PageViews    int64  `json:"page_views"`
	NavStarts    int64  `json:"nav_starts"`
	NavSimStarts int64  `json:"nav_sim_starts"`
}

type AnalyticsHourlyPoint struct {
	Hour  int    `json:"hour"`
	Label string `json:"label"`
	Count int64  `json:"count"`
}

type AnalyticsTopDestination struct {
	TargetNodeID uint   `json:"target_node_id"`
	Name         string `json:"name"`
	NavStarts    int64  `json:"nav_starts"`
	NavSimStarts int64  `json:"nav_sim_starts"`
	Total        int64  `json:"total"`
}

type AnalyticsTopQROrigin struct {
	OriginNodeID uint   `json:"origin_node_id"`
	Name         string `json:"name"`
	Scans        int64  `json:"scans"`
}

type AnalyticsBreakdownItem struct {
	Key   string `json:"key"`
	Count int64  `json:"count"`
}

type AnalyticsBreakdowns struct {
	DeviceOS        []AnalyticsBreakdownItem `json:"device_os"`
	BrowserContext  []AnalyticsBreakdownItem `json:"browser_context"`
	MapViewMode     []AnalyticsBreakdownItem `json:"map_view_mode"`
	ManualStepModes int64                    `json:"manual_step_modes"`
}

type AnalyticsSystemStatus struct {
	LiveVersionID         uint   `json:"live_version_id"`
	LiveVersionName       string `json:"live_version_name"`
	ActiveBuildings       int    `json:"active_buildings"`
	DisconnectedBuildings int    `json:"disconnected_buildings"`
}

type AnalyticsSummaryResponse struct {
	Range               string                       `json:"range"`
	From                string                       `json:"from,omitempty"`
	To                  string                       `json:"to,omitempty"`
	Timezone            string                       `json:"timezone"`
	GeneratedAt         string                       `json:"generated_at"`
	RetentionDays       int                          `json:"retention_days"`
	KPIs                AnalyticsKPIs                `json:"kpis"`
	DailyTrend          []AnalyticsDailyPoint        `json:"daily_trend"`
	PeakHours           []AnalyticsHourlyPoint       `json:"peak_hours"`
	TopDestinations     []AnalyticsTopDestination    `json:"top_destinations"`
	TopQROrigins        []AnalyticsTopQROrigin       `json:"top_qr_origins"`
	TopSelectedSearches []AnalyticsTopSelectedSearch `json:"top_selected_searches"`
	Breakdowns          AnalyticsBreakdowns          `json:"breakdowns"`
	SystemStatus        AnalyticsSystemStatus        `json:"system_status"`
}

type analyticsDateRange struct {
	rangeKey string
	fromDate string
	toDate   string
	since    *time.Time
	until    *time.Time
	startDay time.Time
	endDay   time.Time
}

func startOfBangkokDay(t time.Time) time.Time {
	loc := bangkokLocation
	local := t.In(loc)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
}

func resolveAnalyticsRange(raw string, now time.Time) (rangeKey string, since *time.Time, startDay time.Time, endDay time.Time) {
	todayStart := startOfBangkokDay(now)
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "today":
		s := todayStart
		return "today", &s, todayStart, todayStart
	case "30d":
		s := todayStart.AddDate(0, 0, -29)
		return "30d", &s, s, todayStart
	case "all":
		return "all", nil, time.Time{}, todayStart
	default:
		s := todayStart.AddDate(0, 0, -6)
		return "7d", &s, s, todayStart
	}
}

func resolveAnalyticsRangeWithCustom(rawRange, rawFrom, rawTo string, now time.Time) (analyticsDateRange, error) {
	normalized := strings.ToLower(strings.TrimSpace(rawRange))
	if normalized != "custom" {
		rangeKey, since, startDay, endDay := resolveAnalyticsRange(normalized, now)
		return analyticsDateRange{
			rangeKey: rangeKey,
			since:    since,
			until:    nil,
			startDay: startDay,
			endDay:   endDay,
		}, nil
	}

	fromStr := strings.TrimSpace(rawFrom)
	toStr := strings.TrimSpace(rawTo)
	if fromStr == "" || toStr == "" {
		return analyticsDateRange{}, errors.New("กรุณาระบุวันเริ่มต้น (from) และวันสิ้นสุด (to) ในรูปแบบ YYYY-MM-DD")
	}

	fromDay, err := time.ParseInLocation("2006-01-02", fromStr, bangkokLocation)
	if err != nil || fromDay.Format("2006-01-02") != fromStr {
		return analyticsDateRange{}, errors.New("รูปแบบวันเริ่มต้น (from) ไม่ถูกต้อง กรุณาใช้รูปแบบ YYYY-MM-DD")
	}
	toDay, err := time.ParseInLocation("2006-01-02", toStr, bangkokLocation)
	if err != nil || toDay.Format("2006-01-02") != toStr {
		return analyticsDateRange{}, errors.New("รูปแบบวันสิ้นสุด (to) ไม่ถูกต้อง กรุณาใช้รูปแบบ YYYY-MM-DD")
	}
	if fromDay.After(toDay) {
		return analyticsDateRange{}, errors.New("วันเริ่มต้นต้องไม่มากกว่าวันสิ้นสุด")
	}

	daySpan := int(toDay.Sub(fromDay)/(24*time.Hour)) + 1
	if daySpan > analyticsCustomMaxDays {
		return analyticsDateRange{}, fmt.Errorf("ช่วงวันที่เลือกต้องไม่เกิน %d วัน", analyticsCustomMaxDays)
	}

	since := fromDay
	until := toDay.AddDate(0, 0, 1)
	return analyticsDateRange{
		rangeKey: "custom",
		fromDate: fromStr,
		toDate:   toStr,
		since:    &since,
		until:    &until,
		startDay: fromDay,
		endDay:   toDay,
	}, nil
}

func isWithinTimeWindow(t time.Time, since, until *time.Time) bool {
	utc := t.UTC()
	if since != nil && utc.Before(since.UTC()) {
		return false
	}
	if until != nil && !utc.Before(until.UTC()) {
		return false
	}
	return true
}

func applyTimeWindow(query *gorm.DB, since, until *time.Time) *gorm.DB {
	if since != nil {
		query = query.Where("created_at >= ?", since.UTC())
	}
	if until != nil {
		query = query.Where("created_at < ?", until.UTC())
	}
	return query
}

func buildAnalyticsCSVFilename(dr analyticsDateRange, now time.Time) string {
	if dr.rangeKey == "custom" && dr.fromDate != "" && dr.toDate != "" {
		return fmt.Sprintf("analytics_%s_to_%s.csv", dr.fromDate, dr.toDate)
	}
	return fmt.Sprintf("hospital-nav-analytics-%s-%s.csv", dr.rangeKey, now.In(bangkokLocation).Format("20060102"))
}

type destAgg struct {
	navStarts    int64
	navSimStarts int64
}

type analyticsAccumulator struct {
	kpis           AnalyticsKPIs
	sessions       map[string]struct{}
	sessionOS      map[string]struct{}
	sessionBrowser map[string]struct{}
	daily          map[string]*AnalyticsDailyPoint
	earliestDay    time.Time
	hourly         [24]int64
	destinations   map[uint]*destAgg
	qrOrigins      map[uint]int64
	deviceOSCounts map[string]int64
	browserCounts  map[string]int64
	mapModeCounts  map[string]int64
}

func newAnalyticsAccumulator() *analyticsAccumulator {
	return &analyticsAccumulator{
		sessions:       make(map[string]struct{}),
		sessionOS:      make(map[string]struct{}),
		sessionBrowser: make(map[string]struct{}),
		daily:          make(map[string]*AnalyticsDailyPoint),
		destinations:   make(map[uint]*destAgg),
		qrOrigins:      make(map[uint]int64),
		deviceOSCounts: map[string]int64{
			"android": 0,
			"ios":     0,
			"desktop": 0,
			"other":   0,
		},
		browserCounts: map[string]int64{
			"browser":   0,
			"line":      0,
			"facebook":  0,
			"messenger": 0,
			"other":     0,
		},
		mapModeCounts: map[string]int64{
			"3d":        0,
			"satellite": 0,
			"road":      0,
		},
	}
}

func (a *analyticsAccumulator) add(evt models.AnalyticsEvent) {
	loc := bangkokLocation
	localTime := evt.CreatedAt.In(loc)
	dayKey := localTime.Format("2006-01-02")
	dayStart := time.Date(localTime.Year(), localTime.Month(), localTime.Day(), 0, 0, 0, 0, loc)
	if a.earliestDay.IsZero() || dayStart.Before(a.earliestDay) {
		a.earliestDay = dayStart
	}

	dp, exists := a.daily[dayKey]
	if !exists {
		dp = &AnalyticsDailyPoint{Date: dayKey}
		a.daily[dayKey] = dp
	}

	sid := strings.TrimSpace(evt.SessionID)
	if sid != "" {
		a.sessions[sid] = struct{}{}
	}

	osKey := evt.DeviceOS
	if _, ok := allowedDeviceOS[osKey]; !ok {
		osKey = "other"
	}
	if sid == "" {
		a.deviceOSCounts[osKey]++
	} else if _, seen := a.sessionOS[sid]; !seen {
		a.sessionOS[sid] = struct{}{}
		a.deviceOSCounts[osKey]++
	}

	brKey := evt.BrowserContext
	if _, ok := allowedBrowserContexts[brKey]; !ok {
		brKey = "other"
	}
	if sid == "" {
		a.browserCounts[brKey]++
	} else if _, seen := a.sessionBrowser[sid]; !seen {
		a.sessionBrowser[sid] = struct{}{}
		a.browserCounts[brKey]++
	}

	if modeKey := normalizeAnalyticsMapViewMode(evt.MapViewMode); modeKey != "" {
		a.mapModeCounts[modeKey]++
	}

	hour := localTime.Hour()
	switch evt.EventType {
	case "page_view":
		a.kpis.PageViews++
		dp.PageViews++
		a.hourly[hour]++
	case "qr_scan":
		a.kpis.QRScans++
		if evt.OriginNodeID != nil && *evt.OriginNodeID > 0 {
			a.qrOrigins[*evt.OriginNodeID]++
		}
	case "route_preview":
		a.kpis.RoutePreviews++
	case "nav_start":
		a.kpis.NavStarts++
		dp.NavStarts++
		a.hourly[hour]++
		if evt.OriginNodeID != nil && *evt.OriginNodeID > 0 {
			a.kpis.NavStartsFromQR++
		}
		if evt.TargetNodeID != nil && *evt.TargetNodeID > 0 {
			d, ok := a.destinations[*evt.TargetNodeID]
			if !ok {
				d = &destAgg{}
				a.destinations[*evt.TargetNodeID] = d
			}
			d.navStarts++
		}
	case "nav_sim_start":
		a.kpis.NavSimStarts++
		dp.NavSimStarts++
		a.hourly[hour]++
		if evt.TargetNodeID != nil && *evt.TargetNodeID > 0 {
			d, ok := a.destinations[*evt.TargetNodeID]
			if !ok {
				d = &destAgg{}
				a.destinations[*evt.TargetNodeID] = d
			}
			d.navSimStarts++
		}
	case "manual_step_mode":
		a.kpis.ManualStepModes++
	}
}

func (a *analyticsAccumulator) finalize(
	rangeKey string,
	now time.Time,
	startDay time.Time,
	endDay time.Time,
	nodeNames map[uint]string,
	sysStatus AnalyticsSystemStatus,
) AnalyticsSummaryResponse {
	return a.finalizeWithQRNames(rangeKey, now, startDay, endDay, nodeNames, nil, sysStatus)
}

func (a *analyticsAccumulator) finalizeWithQRNames(
	rangeKey string,
	now time.Time,
	startDay time.Time,
	endDay time.Time,
	nodeNames map[uint]string,
	qrNodeNames map[uint]string,
	sysStatus AnalyticsSystemStatus,
) AnalyticsSummaryResponse {
	a.kpis.UniqueSessions = int64(len(a.sessions))

	// Build continuous daily trend
	dailyTrend := make([]AnalyticsDailyPoint, 0)
	var fillStart time.Time
	if rangeKey == "all" {
		if !a.earliestDay.IsZero() {
			fillStart = a.earliestDay
		}
	} else {
		fillStart = startDay
	}
	if !fillStart.IsZero() && !fillStart.After(endDay) {
		for cur := fillStart; !cur.After(endDay); cur = cur.AddDate(0, 0, 1) {
			key := cur.Format("2006-01-02")
			if dp, ok := a.daily[key]; ok {
				dailyTrend = append(dailyTrend, *dp)
			} else {
				dailyTrend = append(dailyTrend, AnalyticsDailyPoint{Date: key})
			}
		}
	}

	// Build 24 hourly buckets (00..23 in Bangkok time)
	peakHours := make([]AnalyticsHourlyPoint, 24)
	for h := 0; h < 24; h++ {
		peakHours[h] = AnalyticsHourlyPoint{
			Hour:  h,
			Label: fmt.Sprintf("%02d", h),
			Count: a.hourly[h],
		}
	}

	resolveName := func(id uint) string {
		if nodeNames != nil {
			if name := strings.TrimSpace(nodeNames[id]); name != "" {
				return name
			}
		}
		return fmt.Sprintf("อาคาร #%d", id)
	}

	// Top 10 destinations
	topDests := make([]AnalyticsTopDestination, 0, len(a.destinations))
	for id, d := range a.destinations {
		topDests = append(topDests, AnalyticsTopDestination{
			TargetNodeID: id,
			Name:         resolveName(id),
			NavStarts:    d.navStarts,
			NavSimStarts: d.navSimStarts,
			Total:        d.navStarts + d.navSimStarts,
		})
	}
	sort.Slice(topDests, func(i, j int) bool {
		if topDests[i].Total != topDests[j].Total {
			return topDests[i].Total > topDests[j].Total
		}
		if topDests[i].NavStarts != topDests[j].NavStarts {
			return topDests[i].NavStarts > topDests[j].NavStarts
		}
		return topDests[i].TargetNodeID < topDests[j].TargetNodeID
	})
	if len(topDests) > analyticsTopDestinationsMax {
		topDests = topDests[:analyticsTopDestinationsMax]
	}

	resolveQRName := func(id uint) string {
		if qrNodeNames != nil {
			if name := strings.TrimSpace(qrNodeNames[id]); name != "" {
				return name
			}
		}
		if nodeNames != nil {
			if name := strings.TrimSpace(nodeNames[id]); name != "" {
				return name
			}
		}
		return fmt.Sprintf("จุดสแกน QR #%d", id)
	}

	// Top QR origins (always initialized as non-nil slice so JSON never emits null)
	topQR := make([]AnalyticsTopQROrigin, 0, len(a.qrOrigins))
	for id, scans := range a.qrOrigins {
		topQR = append(topQR, AnalyticsTopQROrigin{
			OriginNodeID: id,
			Name:         resolveQRName(id),
			Scans:        scans,
		})
	}
	sort.Slice(topQR, func(i, j int) bool {
		if topQR[i].Scans != topQR[j].Scans {
			return topQR[i].Scans > topQR[j].Scans
		}
		return topQR[i].OriginNodeID < topQR[j].OriginNodeID
	})
	if len(topQR) > analyticsTopQROriginsMax {
		topQR = topQR[:analyticsTopQROriginsMax]
	}

	loc := bangkokLocation
	breakdowns := AnalyticsBreakdowns{
		DeviceOS: []AnalyticsBreakdownItem{
			{Key: "android", Count: a.deviceOSCounts["android"]},
			{Key: "ios", Count: a.deviceOSCounts["ios"]},
			{Key: "desktop", Count: a.deviceOSCounts["desktop"]},
			{Key: "other", Count: a.deviceOSCounts["other"]},
		},
		BrowserContext: []AnalyticsBreakdownItem{
			{Key: "browser", Count: a.browserCounts["browser"]},
			{Key: "line", Count: a.browserCounts["line"]},
			{Key: "facebook", Count: a.browserCounts["facebook"]},
			{Key: "messenger", Count: a.browserCounts["messenger"]},
			{Key: "other", Count: a.browserCounts["other"]},
		},
		MapViewMode: []AnalyticsBreakdownItem{
			{Key: "3d", Count: a.mapModeCounts["3d"]},
			{Key: "satellite", Count: a.mapModeCounts["satellite"]},
			{Key: "road", Count: a.mapModeCounts["road"]},
		},
		ManualStepModes: a.kpis.ManualStepModes,
	}

	return AnalyticsSummaryResponse{
		Range:               rangeKey,
		Timezone:            "Asia/Bangkok",
		GeneratedAt:         now.In(loc).Format(time.RFC3339),
		RetentionDays:       config.AnalyticsRetentionDays,
		KPIs:                a.kpis,
		DailyTrend:          dailyTrend,
		PeakHours:           peakHours,
		TopDestinations:     topDests,
		TopQROrigins:        topQR,
		TopSelectedSearches: make([]AnalyticsTopSelectedSearch, 0),
		Breakdowns:          breakdowns,
		SystemStatus:        sysStatus,
	}
}

func qrNodeTypeThaiLabel(nodeType string) string {
	switch strings.ToLower(strings.TrimSpace(nodeType)) {
	case "entrance":
		return "ทางเข้า"
	case "elevator":
		return "ลิฟต์"
	case "stairs":
		return "บันได"
	case "junction":
		return "ทางแยก"
	case "waypoint":
		return "จุดทางเดิน"
	default:
		return "จุดสแกน QR"
	}
}

func formatQROriginNodeLabel(node models.MapNode, parentBuildingNames map[uint]string) string {
	if trimmed := strings.TrimSpace(node.Name); trimmed != "" {
		return trimmed
	}
	if node.BuildingNodeID != nil && *node.BuildingNodeID > 0 && parentBuildingNames != nil {
		if parentName := strings.TrimSpace(parentBuildingNames[*node.BuildingNodeID]); parentName != "" {
			return fmt.Sprintf("%s %s", qrNodeTypeThaiLabel(node.NodeType), parentName)
		}
	}
	if !node.IsBuilding {
		label := qrNodeTypeThaiLabel(node.NodeType)
		if label != "จุดสแกน QR" {
			return fmt.Sprintf("%s #%d", label, node.ID)
		}
	}
	return fmt.Sprintf("จุดสแกน QR #%d", node.ID)
}

// consolidateQROriginCounts remaps historical/old QR origin node IDs to their canonical
// current LIVE node IDs and sums scans so version publishes never split a QR point's count.
func consolidateQROriginCounts(rawCounts map[uint]int64, aliasMap map[uint]uint) map[uint]int64 {
	consolidated := make(map[uint]int64, len(rawCounts))
	for id, scans := range rawCounts {
		if id == 0 || scans <= 0 {
			continue
		}
		canonicalID := id
		if aliasMap != nil {
			if resolved, ok := aliasMap[id]; ok && resolved > 0 {
				canonicalID = resolved
			}
		}
		consolidated[canonicalID] += scans
	}
	return consolidated
}

func resolveQROriginAliases(db *gorm.DB, rawIDs []uint) map[uint]uint {
	aliasMap := make(map[uint]uint)
	if db == nil || len(rawIDs) == 0 {
		return aliasMap
	}
	for _, id := range rawIDs {
		if id == 0 {
			continue
		}
		if resolved, ok := ResolveNodeAlias(db, id); ok && resolved > 0 {
			aliasMap[id] = resolved
		}
	}
	return aliasMap
}

func buildQROriginLabelMap(
	db *gorm.DB,
	liveNodes []models.MapNode,
	neededIDs map[uint]struct{},
) map[uint]string {
	labels := make(map[uint]string, len(neededIDs))
	if len(neededIDs) == 0 {
		return labels
	}

	nodeByID := make(map[uint]models.MapNode, len(liveNodes))
	buildingNames := make(map[uint]string)
	for _, n := range liveNodes {
		nodeByID[n.ID] = n
		if trimmed := strings.TrimSpace(n.Name); trimmed != "" {
			buildingNames[n.ID] = trimmed
		}
	}

	missingNodeIDs := make([]uint, 0)
	for id := range neededIDs {
		if id == 0 {
			continue
		}
		if _, ok := nodeByID[id]; !ok {
			missingNodeIDs = append(missingNodeIDs, id)
		}
	}

	if db != nil && len(missingNodeIDs) > 0 {
		var rows []models.MapNode
		if err := db.Model(&models.MapNode{}).
			Select("id, name, is_building, node_type, building_node_id").
			Where("id IN ?", missingNodeIDs).
			Find(&rows).Error; err == nil {
			for _, n := range rows {
				nodeByID[n.ID] = n
				if trimmed := strings.TrimSpace(n.Name); trimmed != "" {
					buildingNames[n.ID] = trimmed
				}
			}
		}
	}

	// Fetch parent building names for unnamed sub-nodes (e.g. entrance/elevator/stairs/junction)
	// in case the parent building itself was not among the scanned origin_node_ids.
	missingParentIDs := make([]uint, 0)
	seenParents := make(map[uint]struct{})
	for id := range neededIDs {
		node, ok := nodeByID[id]
		if !ok || strings.TrimSpace(node.Name) != "" {
			continue
		}
		if node.BuildingNodeID != nil && *node.BuildingNodeID > 0 {
			parentID := *node.BuildingNodeID
			if _, hasName := buildingNames[parentID]; !hasName {
				if _, dup := seenParents[parentID]; !dup {
					seenParents[parentID] = struct{}{}
					missingParentIDs = append(missingParentIDs, parentID)
				}
			}
		}
	}

	if db != nil && len(missingParentIDs) > 0 {
		var parentRows []struct {
			ID   uint
			Name string
		}
		if err := db.Model(&models.MapNode{}).
			Select("id, name").
			Where("id IN ?", missingParentIDs).
			Scan(&parentRows).Error; err == nil {
			for _, p := range parentRows {
				if trimmed := strings.TrimSpace(p.Name); trimmed != "" {
					buildingNames[p.ID] = trimmed
				}
			}
		}
	}

	for id := range neededIDs {
		if node, ok := nodeByID[id]; ok {
			labels[id] = formatQROriginNodeLabel(node, buildingNames)
		}
	}
	return labels
}

func loadLiveNodeNamesAndSystemStatus() (map[uint]string, []models.MapNode, AnalyticsSystemStatus) {
	nodeNames := make(map[uint]string)
	var liveNodes []models.MapNode
	status := AnalyticsSystemStatus{}

	if config.DB == nil {
		return nodeNames, liveNodes, status
	}

	liveID, err := ResolveLiveVersionID()
	if err != nil || liveID == 0 {
		return nodeNames, liveNodes, status
	}
	status.LiveVersionID = liveID

	var ver models.MapVersion
	if err := config.DB.Select("id, name").Where("id = ?", liveID).First(&ver).Error; err == nil {
		status.LiveVersionName = ver.Name
	}

	snap, err := getRouteGraphSnapshot(liveID)
	if err != nil || snap == nil {
		return nodeNames, liveNodes, status
	}

	liveNodes = snap.AllNodes
	for _, n := range snap.AllNodes {
		if trimmed := strings.TrimSpace(n.Name); trimmed != "" {
			nodeNames[n.ID] = trimmed
		}
		if n.IsBuilding && n.IsActive {
			status.ActiveBuildings++
			entrances := resolveBuildingArrivalCandidates(n, snap.EntranceNodes, snap.ConnectedNodeSet)
			if len(entrances) == 0 && !snap.ConnectedNodeSet[n.ID] {
				status.DisconnectedBuildings++
			}
		}
	}

	return nodeNames, liveNodes, status
}

func backfillMissingNodeNames(nodeNames map[uint]string, ids ...map[uint]struct{}) {
	if config.DB == nil {
		return
	}
	missing := make([]uint, 0)
	seen := make(map[uint]struct{})
	for _, set := range ids {
		for id := range set {
			if id == 0 {
				continue
			}
			if _, ok := nodeNames[id]; ok {
				continue
			}
			if _, dup := seen[id]; dup {
				continue
			}
			seen[id] = struct{}{}
			missing = append(missing, id)
		}
	}
	if len(missing) == 0 {
		return
	}
	var rows []struct {
		ID   uint
		Name string
	}
	if err := config.DB.Model(&models.MapNode{}).
		Select("id, name").
		Where("id IN ?", missing).
		Scan(&rows).Error; err != nil {
		return
	}
	for _, r := range rows {
		if trimmed := strings.TrimSpace(r.Name); trimmed != "" {
			nodeNames[r.ID] = trimmed
		}
	}
}

// GetAnalyticsSummary handles GET /api/admin/analytics/summary?range=today|7d|30d|all|custom&from=YYYY-MM-DD&to=YYYY-MM-DD (protected).
func GetAnalyticsSummary(c *gin.Context) {
	now := time.Now().UTC()
	dr, err := resolveAnalyticsRangeWithCustom(c.Query("range"), c.Query("from"), c.Query("to"), now)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if config.DB == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database unavailable"})
		return
	}

	acc := newAnalyticsAccumulator()
	query := config.DB.Model(&models.AnalyticsEvent{}).
		Select("id, event_type, session_id, target_node_id, origin_node_id, search_query, device_os, browser_context, map_view_mode, created_at")
	query = applyTimeWindow(query, dr.since, dr.until)

	var batch []models.AnalyticsEvent
	if err := query.FindInBatches(&batch, analyticsBatchSize, func(_ *gorm.DB, _ int) error {
		for _, evt := range batch {
			acc.add(evt)
		}
		return nil
	}).Error; err != nil {
		log.Printf("[Analytics] Failed to aggregate summary: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถโหลดสรุปสถิติได้"})
		return
	}

	if len(acc.qrOrigins) > 0 {
		rawQRIDs := make([]uint, 0, len(acc.qrOrigins))
		for id := range acc.qrOrigins {
			rawQRIDs = append(rawQRIDs, id)
		}
		qrAliases := resolveQROriginAliases(config.DB, rawQRIDs)
		acc.qrOrigins = consolidateQROriginCounts(acc.qrOrigins, qrAliases)
	}

	nodeNames, liveNodes, sysStatus := loadLiveNodeNamesAndSystemStatus()
	destNeededIDs := make(map[uint]struct{}, len(acc.destinations))
	for id := range acc.destinations {
		destNeededIDs[id] = struct{}{}
	}
	qrNeededIDs := make(map[uint]struct{}, len(acc.qrOrigins))
	for id := range acc.qrOrigins {
		qrNeededIDs[id] = struct{}{}
	}
	backfillMissingNodeNames(nodeNames, destNeededIDs, qrNeededIDs)
	qrLabels := buildQROriginLabelMap(config.DB, liveNodes, qrNeededIDs)

	resp := acc.finalizeWithQRNames(dr.rangeKey, now, dr.startDay, dr.endDay, nodeNames, qrLabels, sysStatus)
	resp.From = dr.fromDate
	resp.To = dr.toDate
	topSelected, searchErr := aggregateSearchSummary(config.DB, dr.since, dr.until)
	if searchErr != nil {
		log.Printf("[Analytics] Warning: failed to aggregate search_events summary: %v", searchErr)
	} else {
		resp.TopSelectedSearches = topSelected
	}
	c.JSON(http.StatusOK, resp)
}

// --- CSV Export ---

// sanitizeCSVCell prefixes dangerous leading characters with a single quote
// to prevent spreadsheet formula injection (Excel / Google Sheets / LibreOffice).
func sanitizeCSVCell(value string) string {
	if value == "" {
		return ""
	}
	first := value[0]
	if first == '=' || first == '+' || first == '-' || first == '@' || first == '\t' || first == '\r' {
		return "'" + value
	}
	trimmedLeft := strings.TrimLeft(value, " \t\r\n")
	if trimmedLeft != "" {
		tf := trimmedLeft[0]
		if tf == '=' || tf == '+' || tf == '-' || tf == '@' {
			return "'" + value
		}
	}
	return value
}

func formatOptionalUint(v *uint) string {
	if v == nil || *v == 0 {
		return ""
	}
	return strconv.FormatUint(uint64(*v), 10)
}

const analyticsCSVBatchSize = 500

func streamAnalyticsEventsCSV(
	w io.Writer,
	nodeNames map[uint]string,
	fetchBatches func(onBatch func([]models.AnalyticsEvent) error) error,
) error {
	// UTF-8 BOM so Microsoft Excel renders Thai characters cleanly
	if _, err := w.Write([]byte{0xEF, 0xBB, 0xBF}); err != nil {
		return err
	}

	cw := csv.NewWriter(w)
	header := []string{
		"timestamp_bangkok",
		"event_type",
		"session_id",
		"target_node_id",
		"target_node_name",
		"origin_node_id",
		"origin_node_name",
		"search_query",
		"device_os",
		"browser_context",
		"map_view_mode",
	}
	if err := cw.Write(header); err != nil {
		return err
	}

	loc := bangkokLocation
	err := fetchBatches(func(events []models.AnalyticsEvent) error {
		for _, evt := range events {
			targetName := ""
			if evt.TargetNodeID != nil && *evt.TargetNodeID > 0 && nodeNames != nil {
				targetName = nodeNames[*evt.TargetNodeID]
			}
			originName := ""
			if evt.OriginNodeID != nil && *evt.OriginNodeID > 0 && nodeNames != nil {
				originName = nodeNames[*evt.OriginNodeID]
			}
			row := []string{
				evt.CreatedAt.In(loc).Format("2006-01-02 15:04:05"),
				evt.EventType,
				sanitizeCSVCell(evt.SessionID),
				formatOptionalUint(evt.TargetNodeID),
				sanitizeCSVCell(targetName),
				formatOptionalUint(evt.OriginNodeID),
				sanitizeCSVCell(originName),
				sanitizeCSVCell(evt.SearchQuery),
				evt.DeviceOS,
				evt.BrowserContext,
				evt.MapViewMode,
			}
			if err := cw.Write(row); err != nil {
				return err
			}
		}
		cw.Flush()
		return cw.Error()
	})
	if err != nil {
		return err
	}

	cw.Flush()
	return cw.Error()
}

func writeAnalyticsEventsCSV(w io.Writer, events []models.AnalyticsEvent, nodeNames map[uint]string) error {
	return streamAnalyticsEventsCSV(w, nodeNames, func(onBatch func([]models.AnalyticsEvent) error) error {
		return onBatch(events)
	})
}

// ExportAnalyticsCSV handles GET /api/admin/analytics/export?range=today|7d|30d|all|custom&from=YYYY-MM-DD&to=YYYY-MM-DD (protected).
// Streams rows in batches via FindInBatches directly into the CSV response to avoid loading all rows into RAM.
func ExportAnalyticsCSV(c *gin.Context) {
	now := time.Now().UTC()
	dr, err := resolveAnalyticsRangeWithCustom(c.Query("range"), c.Query("from"), c.Query("to"), now)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if config.DB == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database unavailable"})
		return
	}

	query := config.DB.Model(&models.AnalyticsEvent{}).
		Select("id, event_type, session_id, target_node_id, origin_node_id, search_query, device_os, browser_context, map_view_mode, created_at").
		Order("id ASC")
	query = applyTimeWindow(query, dr.since, dr.until)

	nodeNames, _, _ := loadLiveNodeNamesAndSystemStatus()
	if nodeNames == nil {
		nodeNames = make(map[uint]string)
	}
	checkedMissingIDs := make(map[uint]struct{})

	filename := buildAnalyticsCSVFilename(dr, now)
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Status(http.StatusOK)

	// Once streaming starts (200 OK + text/csv), log any mid-stream error and return cleanly
	// without injecting a JSON error body into the CSV payload.
	streamErr := streamAnalyticsEventsCSV(c.Writer, nodeNames, func(onBatch func([]models.AnalyticsEvent) error) error {
		var batch []models.AnalyticsEvent
		return query.FindInBatches(&batch, analyticsCSVBatchSize, func(_ *gorm.DB, _ int) error {
			neededIDs := make(map[uint]struct{})
			for _, evt := range batch {
				if evt.TargetNodeID != nil && *evt.TargetNodeID > 0 {
					id := *evt.TargetNodeID
					if _, known := nodeNames[id]; !known {
						if _, checked := checkedMissingIDs[id]; !checked {
							neededIDs[id] = struct{}{}
							checkedMissingIDs[id] = struct{}{}
						}
					}
				}
				if evt.OriginNodeID != nil && *evt.OriginNodeID > 0 {
					id := *evt.OriginNodeID
					if _, known := nodeNames[id]; !known {
						if _, checked := checkedMissingIDs[id]; !checked {
							neededIDs[id] = struct{}{}
							checkedMissingIDs[id] = struct{}{}
						}
					}
				}
			}
			if len(neededIDs) > 0 {
				backfillMissingNodeNames(nodeNames, neededIDs)
			}
			return onBatch(batch)
		}).Error
	})
	if streamErr != nil {
		log.Printf("[Analytics] Failed while streaming CSV export: %v", streamErr)
		return
	}
}
