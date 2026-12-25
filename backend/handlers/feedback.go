package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

const (
	feedbackMaxBodyBytes         = 8192
	feedbackPatchMaxBodyBytes    = 4096
	feedbackMinMessageRunes      = 5
	feedbackMaxMessageRunes      = 1000
	feedbackMaxBuildingNameRunes = 200
	feedbackMaxAdminNoteRunes    = 500
	feedbackDefaultLimit         = 50
	feedbackMaxLimit             = 200

	feedbackRateWindow       = 10 * time.Minute
	feedbackRateMaxPerClient = 5
	feedbackRateMaxGlobal    = 300
)

var (
	errFeedbackNotFound = errors.New("feedback not found")
	errFeedbackDBDown   = errors.New("database unavailable")

	allowedFeedbackCategories = map[string]struct{}{
		"map_data":   {},
		"navigation": {},
		"bug":        {},
		"suggestion": {},
	}

	allowedFeedbackStatuses = map[string]struct{}{
		"new":         {},
		"in_progress": {},
		"resolved":    {},
	}

	publicFeedbackLimiter = newAnalyticsRateLimiter(
		feedbackRateWindow,
		feedbackRateMaxPerClient,
		feedbackRateMaxGlobal,
	)
)

// CreateFeedbackInput represents the JSON payload accepted by POST /api/feedback.
// Note: No IP address, GPS coordinates, or User-Agent are accepted or persisted (PDPA-Safe).
type CreateFeedbackInput struct {
	Category     string `json:"category"`
	BuildingID   *uint  `json:"building_id"`
	BuildingName string `json:"building_name"`
	Rating       *int   `json:"rating"`
	Message      string `json:"message"`
	Lang         string `json:"lang"`
	Website      string `json:"website"` // Honeypot field — must stay empty for real users
}

// UpdateFeedbackInput uses pointer fields for strict partial updates on PATCH /api/admin/feedback/:id.
type UpdateFeedbackInput struct {
	Status    *string `json:"status"`
	AdminNote *string `json:"admin_note"`
}

// FeedbackSummary aggregates status counts and average rating for a given time range.
type FeedbackSummary struct {
	Total           int64    `json:"total"`
	NewCount        int64    `json:"new_count"`
	InProgressCount int64    `json:"in_progress_count"`
	ResolvedCount   int64    `json:"resolved_count"`
	AvgRating       *float64 `json:"avg_rating"`
	RatedCount      int64    `json:"rated_count"`
}

// AdminFeedbackListResponse is returned by GET /api/admin/feedback.
type AdminFeedbackListResponse struct {
	Range         string                `json:"range"`
	Items         []models.UserFeedback `json:"items"`
	TotalFiltered int64                 `json:"total_filtered"`
	Limit         int                   `json:"limit"`
	Offset        int                   `json:"offset"`
	Summary       FeedbackSummary       `json:"summary"`
}

type feedbackListFilter struct {
	Since    *time.Time
	Status   string
	Category string
	Limit    int
	Offset   int
}

type feedbackStore interface {
	LookupBuildingName(id uint) string
	Create(fb *models.UserFeedback) error
	List(filter feedbackListFilter) ([]models.UserFeedback, int64, FeedbackSummary, error)
	Update(id uint, updates map[string]any) (models.UserFeedback, error)
	Delete(id uint) error
}

type gormFeedbackStore struct{}

func (s gormFeedbackStore) LookupBuildingName(id uint) string {
	if config.DB == nil || id == 0 {
		return ""
	}
	var row struct {
		Name string
	}
	// Safely ignore missing records or lookup errors so feedback submission never fails with 500.
	if err := config.DB.Model(&models.MapNode{}).
		Select("name").
		Where("id = ?", id).
		First(&row).Error; err != nil {
		return ""
	}
	return truncateRunes(strings.TrimSpace(row.Name), feedbackMaxBuildingNameRunes)
}

func (s gormFeedbackStore) Create(fb *models.UserFeedback) error {
	if config.DB == nil {
		return errFeedbackDBDown
	}
	return config.DB.Create(fb).Error
}

func (s gormFeedbackStore) List(filter feedbackListFilter) ([]models.UserFeedback, int64, FeedbackSummary, error) {
	if config.DB == nil {
		return nil, 0, FeedbackSummary{}, errFeedbackDBDown
	}

	// 1. Compute summary across the selected time range (independent of status/category filters)
	rangeQuery := config.DB.Model(&models.UserFeedback{})
	if filter.Since != nil {
		rangeQuery = rangeQuery.Where("created_at >= ?", filter.Since.UTC())
	}

	var agg struct {
		Total           int64
		NewCount        int64
		InProgressCount int64
		ResolvedCount   int64
		RatedCount      int64
		AvgRating       *float64
	}
	if err := rangeQuery.Select(`
		COUNT(*) AS total,
		COALESCE(SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END), 0) AS new_count,
		COALESCE(SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), 0) AS in_progress_count,
		COALESCE(SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END), 0) AS resolved_count,
		COUNT(rating) AS rated_count,
		AVG(CAST(rating AS DOUBLE PRECISION)) AS avg_rating
	`).Scan(&agg).Error; err != nil {
		return nil, 0, FeedbackSummary{}, err
	}

	summary := FeedbackSummary{
		Total:           agg.Total,
		NewCount:        agg.NewCount,
		InProgressCount: agg.InProgressCount,
		ResolvedCount:   agg.ResolvedCount,
		RatedCount:      agg.RatedCount,
	}
	if agg.RatedCount > 0 && agg.AvgRating != nil {
		rounded := math.Round(*agg.AvgRating*100) / 100
		summary.AvgRating = &rounded
	}

	// 2. Fetch filtered & paginated items
	listQuery := config.DB.Model(&models.UserFeedback{})
	if filter.Since != nil {
		listQuery = listQuery.Where("created_at >= ?", filter.Since.UTC())
	}
	if filter.Status != "" {
		listQuery = listQuery.Where("status = ?", filter.Status)
	}
	if filter.Category != "" {
		listQuery = listQuery.Where("category = ?", filter.Category)
	}

	var totalFiltered int64
	if err := listQuery.Count(&totalFiltered).Error; err != nil {
		return nil, 0, FeedbackSummary{}, err
	}

	items := make([]models.UserFeedback, 0)
	if err := listQuery.
		Order("created_at DESC, id DESC").
		Limit(filter.Limit).
		Offset(filter.Offset).
		Find(&items).Error; err != nil {
		return nil, 0, FeedbackSummary{}, err
	}

	return items, totalFiltered, summary, nil
}

func (s gormFeedbackStore) Update(id uint, updates map[string]any) (models.UserFeedback, error) {
	if config.DB == nil {
		return models.UserFeedback{}, errFeedbackDBDown
	}

	var existing models.UserFeedback
	if err := config.DB.Where("id = ?", id).First(&existing).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return models.UserFeedback{}, errFeedbackNotFound
		}
		return models.UserFeedback{}, err
	}

	if err := config.DB.Model(&existing).Updates(updates).Error; err != nil {
		return models.UserFeedback{}, err
	}

	if err := config.DB.Where("id = ?", id).First(&existing).Error; err != nil {
		return models.UserFeedback{}, err
	}
	return existing, nil
}

func (s gormFeedbackStore) Delete(id uint) error {
	if config.DB == nil {
		return errFeedbackDBDown
	}
	res := config.DB.Delete(&models.UserFeedback{}, id)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return errFeedbackNotFound
	}
	return nil
}

var activeFeedbackStore feedbackStore = gormFeedbackStore{}

func resolveFeedbackRange(raw string, now time.Time) (string, *time.Time) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	if trimmed == "" || trimmed == "all" {
		return "all", nil
	}
	rangeKey, since, _, _ := resolveAnalyticsRange(trimmed, now)
	return rangeKey, since
}

// normalizeFeedbackInput validates and sanitizes a public feedback payload.
// Returns (record, isHoneypot, err).
func normalizeFeedbackInput(
	input CreateFeedbackInput,
	now time.Time,
	lookupBuildingName func(uint) string,
) (models.UserFeedback, bool, error) {
	// Honeypot triggered — silently accept without persisting
	if strings.TrimSpace(input.Website) != "" {
		return models.UserFeedback{}, true, nil
	}

	category := strings.ToLower(strings.TrimSpace(input.Category))
	if _, ok := allowedFeedbackCategories[category]; !ok {
		return models.UserFeedback{}, false, errors.New("ประเภทข้อเสนอแนะไม่ถูกต้อง")
	}

	message := strings.TrimSpace(input.Message)
	msgLen := utf8.RuneCountInString(message)
	if msgLen < feedbackMinMessageRunes || msgLen > feedbackMaxMessageRunes {
		return models.UserFeedback{}, false, errors.New("กรุณากรอกรายละเอียดความยาวระหว่าง 5 ถึง 1,000 ตัวอักษร")
	}

	var ratingPtr *int
	if input.Rating != nil {
		r := *input.Rating
		if r < 1 || r > 5 {
			return models.UserFeedback{}, false, errors.New("คะแนนความพึงพอใจต้องอยู่ระหว่าง 1 ถึง 5 ดาว")
		}
		ratingPtr = &r
	}

	buildingID := normalizePositiveUintPtr(input.BuildingID)
	buildingName := truncateRunes(strings.TrimSpace(input.BuildingName), feedbackMaxBuildingNameRunes)
	if buildingID != nil && buildingName == "" && lookupBuildingName != nil {
		buildingName = truncateRunes(strings.TrimSpace(lookupBuildingName(*buildingID)), feedbackMaxBuildingNameRunes)
	}

	lang := strings.ToLower(strings.TrimSpace(input.Lang))
	if lang != "en" {
		lang = "th"
	}

	ts := now.UTC()
	return models.UserFeedback{
		Category:     category,
		BuildingID:   buildingID,
		BuildingName: buildingName,
		Rating:       ratingPtr,
		Message:      message,
		Status:       "new",
		AdminNote:    "",
		Lang:         lang,
		CreatedAt:    ts,
		UpdatedAt:    ts,
	}, false, nil
}

// normalizeFeedbackPatch validates a partial update payload for PATCH /api/admin/feedback/:id.
func normalizeFeedbackPatch(input UpdateFeedbackInput, now time.Time) (map[string]any, error) {
	if input.Status == nil && input.AdminNote == nil {
		return nil, errors.New("กรุณาระบุสถานะหรือหมายเหตุที่ต้องการอัปเดตอย่างน้อย 1 รายการ")
	}

	updates := make(map[string]any, 3)

	if input.Status != nil {
		status := strings.ToLower(strings.TrimSpace(*input.Status))
		if _, ok := allowedFeedbackStatuses[status]; !ok {
			return nil, errors.New("สถานะไม่ถูกต้อง (รองรับเฉพาะ new, in_progress, resolved)")
		}
		updates["status"] = status
	}

	if input.AdminNote != nil {
		note := strings.TrimSpace(*input.AdminNote)
		if utf8.RuneCountInString(note) > feedbackMaxAdminNoteRunes {
			return nil, errors.New("หมายเหตุผู้ดูแลระบบต้องไม่เกิน 500 ตัวอักษร")
		}
		updates["admin_note"] = note
	}

	updates["updated_at"] = now.UTC()
	return updates, nil
}

func parsePositiveFeedbackID(raw string) (uint, bool) {
	parsed, err := strconv.ParseUint(strings.TrimSpace(raw), 10, 64)
	if err != nil || parsed == 0 {
		return 0, false
	}
	return uint(parsed), true
}

// CreateUserFeedback handles POST /api/feedback (public, PDPA-safe).
func CreateUserFeedback(c *gin.Context) {
	// Lightweight in-memory rate guard; IP is NEVER written to the database or logged.
	if !publicFeedbackLimiter.Allow(c.ClientIP(), time.Now()) {
		c.JSON(http.StatusTooManyRequests, gin.H{
			"error": "คุณส่งข้อเสนอแนะถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง",
		})
		return
	}

	if c.Request.Body == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่พบข้อมูลที่ส่งมา"})
		return
	}

	limitedReader := http.MaxBytesReader(c.Writer, c.Request.Body, feedbackMaxBodyBytes)
	rawBody, err := io.ReadAll(limitedReader)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "ขนาดข้อมูลเกินกำหนด"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่สามารถอ่านข้อมูลคำขอได้"})
		return
	}

	var input CreateFeedbackInput
	if err := json.Unmarshal(rawBody, &input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบข้อมูล JSON ไม่ถูกต้อง"})
		return
	}

	now := time.Now().UTC()
	record, isHoneypot, err := normalizeFeedbackInput(input, now, activeFeedbackStore.LookupBuildingName)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if isHoneypot {
		// Silently reject spam bots without persisting anything to DB
		c.JSON(http.StatusCreated, gin.H{
			"id":         0,
			"status":     "new",
			"created_at": now.Format(time.RFC3339),
		})
		return
	}

	if err := activeFeedbackStore.Create(&record); err != nil {
		if errors.Is(err, errFeedbackDBDown) {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database unavailable"})
			return
		}
		log.Printf("[Feedback] Failed to insert user feedback: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกข้อเสนอแนะได้ กรุณาลองใหม่อีกครั้ง"})
		return
	}

	c.JSON(http.StatusCreated, record)
}

// GetAdminFeedbacks handles GET /api/admin/feedback (protected).
func GetAdminFeedbacks(c *gin.Context) {
	now := time.Now().UTC()
	rangeKey, since := resolveFeedbackRange(c.Query("range"), now)

	statusFilter := strings.ToLower(strings.TrimSpace(c.Query("status")))
	if statusFilter == "all" {
		statusFilter = ""
	}
	if statusFilter != "" {
		if _, ok := allowedFeedbackStatuses[statusFilter]; !ok {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ค่าตัวกรอง status ไม่ถูกต้อง"})
			return
		}
	}

	categoryFilter := strings.ToLower(strings.TrimSpace(c.Query("category")))
	if categoryFilter == "all" {
		categoryFilter = ""
	}
	if categoryFilter != "" {
		if _, ok := allowedFeedbackCategories[categoryFilter]; !ok {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ค่าตัวกรอง category ไม่ถูกต้อง"})
			return
		}
	}

	limit := feedbackDefaultLimit
	if rawLimit := strings.TrimSpace(c.Query("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed <= 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ค่า limit ต้องเป็นจำนวนเต็มบวก"})
			return
		}
		if parsed > feedbackMaxLimit {
			parsed = feedbackMaxLimit
		}
		limit = parsed
	}

	offset := 0
	if rawOffset := strings.TrimSpace(c.Query("offset")); rawOffset != "" {
		parsed, err := strconv.Atoi(rawOffset)
		if err != nil || parsed < 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ค่า offset ต้องมากกว่าหรือเท่ากับ 0"})
			return
		}
		offset = parsed
	}

	items, totalFiltered, summary, err := activeFeedbackStore.List(feedbackListFilter{
		Since:    since,
		Status:   statusFilter,
		Category: categoryFilter,
		Limit:    limit,
		Offset:   offset,
	})
	if err != nil {
		if errors.Is(err, errFeedbackDBDown) {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database unavailable"})
			return
		}
		log.Printf("[Feedback] Failed to list admin feedbacks: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถโหลดรายการข้อเสนอแนะได้"})
		return
	}

	if items == nil {
		items = make([]models.UserFeedback, 0)
	}

	c.JSON(http.StatusOK, AdminFeedbackListResponse{
		Range:         rangeKey,
		Items:         items,
		TotalFiltered: totalFiltered,
		Limit:         limit,
		Offset:        offset,
		Summary:       summary,
	})
}

// UpdateAdminFeedback handles PATCH /api/admin/feedback/:id (protected).
func UpdateAdminFeedback(c *gin.Context) {
	id, ok := parsePositiveFeedbackID(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสรายการไม่ถูกต้อง"})
		return
	}

	if c.Request.Body == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่พบข้อมูลคำขอ"})
		return
	}

	limitedReader := http.MaxBytesReader(c.Writer, c.Request.Body, feedbackPatchMaxBodyBytes)
	rawBody, err := io.ReadAll(limitedReader)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "ขนาดข้อมูลเกินกำหนด"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่สามารถอ่านข้อมูลคำขอได้"})
		return
	}

	var input UpdateFeedbackInput
	if err := json.Unmarshal(rawBody, &input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบข้อมูล JSON ไม่ถูกต้อง"})
		return
	}

	updates, err := normalizeFeedbackPatch(input, time.Now().UTC())
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	updated, err := activeFeedbackStore.Update(id, updates)
	if err != nil {
		if errors.Is(err, errFeedbackDBDown) {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database unavailable"})
			return
		}
		if errors.Is(err, errFeedbackNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบรายการข้อเสนอแนะนี้"})
			return
		}
		log.Printf("[Feedback] Failed to update feedback #%d: %v", id, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถอัปเดตรายการข้อเสนอแนะได้"})
		return
	}

	c.JSON(http.StatusOK, updated)
}

// DeleteAdminFeedback handles DELETE /api/admin/feedback/:id (protected).
func DeleteAdminFeedback(c *gin.Context) {
	id, ok := parsePositiveFeedbackID(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสรายการไม่ถูกต้อง"})
		return
	}

	if err := activeFeedbackStore.Delete(id); err != nil {
		if errors.Is(err, errFeedbackDBDown) {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database unavailable"})
			return
		}
		if errors.Is(err, errFeedbackNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบรายการข้อเสนอแนะนี้"})
			return
		}
		log.Printf("[Feedback] Failed to delete feedback #%d: %v", id, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถลบรายการข้อเสนอแนะได้"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"deleted": true,
		"id":      id,
	})
}
