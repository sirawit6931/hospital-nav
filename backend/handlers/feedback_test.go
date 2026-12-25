package handlers

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"hospital-nav-backend/middleware"
	"hospital-nav-backend/models"
)

type memoryFeedbackStore struct {
	mu            sync.Mutex
	nextID        uint
	items         []models.UserFeedback
	buildingNames map[uint]string
}

func newMemoryFeedbackStore(buildingNames map[uint]string) *memoryFeedbackStore {
	return &memoryFeedbackStore{
		nextID:        1,
		items:         make([]models.UserFeedback, 0),
		buildingNames: buildingNames,
	}
}

func (m *memoryFeedbackStore) LookupBuildingName(id uint) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.buildingNames == nil {
		return ""
	}
	return m.buildingNames[id]
}

func (m *memoryFeedbackStore) Create(fb *models.UserFeedback) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	fb.ID = m.nextID
	m.nextID++
	cp := *fb
	if fb.BuildingID != nil {
		v := *fb.BuildingID
		cp.BuildingID = &v
	}
	if fb.Rating != nil {
		v := *fb.Rating
		cp.Rating = &v
	}
	m.items = append(m.items, cp)
	return nil
}

func (m *memoryFeedbackStore) List(filter feedbackListFilter) ([]models.UserFeedback, int64, FeedbackSummary, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	var inRange []models.UserFeedback
	for _, it := range m.items {
		if filter.Since != nil && it.CreatedAt.Before(filter.Since.UTC()) {
			continue
		}
		inRange = append(inRange, it)
	}

	var summary FeedbackSummary
	var ratingSum int64
	for _, it := range inRange {
		summary.Total++
		switch it.Status {
		case "new":
			summary.NewCount++
		case "in_progress":
			summary.InProgressCount++
		case "resolved":
			summary.ResolvedCount++
		}
		if it.Rating != nil {
			summary.RatedCount++
			ratingSum += int64(*it.Rating)
		}
	}
	if summary.RatedCount > 0 {
		avg := math.Round((float64(ratingSum)/float64(summary.RatedCount))*100) / 100
		summary.AvgRating = &avg
	}

	var filtered []models.UserFeedback
	for _, it := range inRange {
		if filter.Status != "" && it.Status != filter.Status {
			continue
		}
		if filter.Category != "" && it.Category != filter.Category {
			continue
		}
		filtered = append(filtered, it)
	}

	sort.Slice(filtered, func(i, j int) bool {
		if !filtered[i].CreatedAt.Equal(filtered[j].CreatedAt) {
			return filtered[i].CreatedAt.After(filtered[j].CreatedAt)
		}
		return filtered[i].ID > filtered[j].ID
	})

	totalFiltered := int64(len(filtered))
	start := filter.Offset
	if start > len(filtered) {
		return []models.UserFeedback{}, totalFiltered, summary, nil
	}
	end := start + filter.Limit
	if end > len(filtered) {
		end = len(filtered)
	}
	return append([]models.UserFeedback(nil), filtered[start:end]...), totalFiltered, summary, nil
}

func (m *memoryFeedbackStore) Update(id uint, updates map[string]any) (models.UserFeedback, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.items {
		if m.items[i].ID == id {
			if status, ok := updates["status"].(string); ok {
				m.items[i].Status = status
			}
			if note, ok := updates["admin_note"].(string); ok {
				m.items[i].AdminNote = note
			}
			if ts, ok := updates["updated_at"].(time.Time); ok {
				m.items[i].UpdatedAt = ts
			}
			return m.items[i], nil
		}
	}
	return models.UserFeedback{}, errFeedbackNotFound
}

func (m *memoryFeedbackStore) Delete(id uint) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.items {
		if m.items[i].ID == id {
			m.items = append(m.items[:i], m.items[i+1:]...)
			return nil
		}
	}
	return errFeedbackNotFound
}

func withMockFeedbackEnv(t *testing.T, store *memoryFeedbackStore, maxPerClient int) {
	t.Helper()
	origStore := activeFeedbackStore
	origLimiter := publicFeedbackLimiter
	activeFeedbackStore = store
	publicFeedbackLimiter = newAnalyticsRateLimiter(10*time.Minute, maxPerClient, 100)
	t.Cleanup(func() {
		activeFeedbackStore = origStore
		publicFeedbackLimiter = origLimiter
	})
}

func TestUserFeedbackModelIsPDPASafe(t *testing.T) {
	typ := reflect.TypeOf(models.UserFeedback{})
	forbidden := []string{"ip", "lat", "lng", "gps", "location", "useragent", "user_agent", "fingerprint"}
	for i := 0; i < typ.NumField(); i++ {
		f := typ.Field(i)
		lowerName := strings.ToLower(f.Name)
		lowerTag := strings.ToLower(string(f.Tag))
		for _, bad := range forbidden {
			if strings.Contains(lowerName, bad) || strings.Contains(lowerTag, bad) {
				t.Fatalf("PDPA violation: UserFeedback field %q (tag %q) contains forbidden term %q", f.Name, f.Tag, bad)
			}
		}
	}
}

func TestCreateUserFeedbackHandler(t *testing.T) {
	gin.SetMode(gin.TestMode)
	store := newMemoryFeedbackStore(map[uint]string{
		12: "อาคารหัวใจเพื่อแผ่นดิน",
	})
	withMockFeedbackEnv(t, store, 10)

	r := gin.New()
	r.POST("/api/feedback", CreateUserFeedback)

	t.Run("valid submission with building lookup fallback and rating returns 201", func(t *testing.T) {
		body := `{"category":"map_data","building_id":12,"rating":5,"message":"  ข้อมูลชั้น 2 อัปเดตชัดเจนมากครับ  ","lang":"th"}`
		req := httptest.NewRequest(http.MethodPost, "/api/feedback", strings.NewReader(body))
		req.RemoteAddr = "10.0.0.1:1234"
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)

		if w.Code != http.StatusCreated {
			t.Fatalf("expected 201, got %d body=%s", w.Code, w.Body.String())
		}
		var created models.UserFeedback
		if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil {
			t.Fatalf("failed to decode response: %v", err)
		}
		if created.ID == 0 || created.Category != "map_data" || created.Status != "new" {
			t.Fatalf("unexpected created record: %+v", created)
		}
		if created.BuildingName != "อาคารหัวใจเพื่อแผ่นดิน" {
			t.Fatalf("expected lookup fallback building_name, got %q", created.BuildingName)
		}
		if created.Rating == nil || *created.Rating != 5 {
			t.Fatalf("expected rating=5, got %v", created.Rating)
		}
		if created.Message != "ข้อมูลชั้น 2 อัปเดตชัดเจนมากครับ" {
			t.Fatalf("expected trimmed message, got %q", created.Message)
		}
	})

	t.Run("missing building_id in map_nodes skips lookup safely without 500", func(t *testing.T) {
		body := `{"category":"navigation","building_id":9999,"message":"ทางเดินเชื่อมปิดซ่อมชั่วคราว","lang":"en"}`
		req := httptest.NewRequest(http.MethodPost, "/api/feedback", strings.NewReader(body))
		req.RemoteAddr = "10.0.0.2:1234"
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)

		if w.Code != http.StatusCreated {
			t.Fatalf("expected 201, got %d body=%s", w.Code, w.Body.String())
		}
		var created models.UserFeedback
		if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil {
			t.Fatalf("decode failed: %v", err)
		}
		if created.BuildingName != "" || created.Lang != "en" {
			t.Fatalf("unexpected record: %+v", created)
		}
	})

	t.Run("validation errors return 400", func(t *testing.T) {
		cases := []struct {
			name string
			body string
		}{
			{"invalid category", `{"category":"other","message":"รายละเอียดครบถ้วน"}`},
			{"message too short", `{"category":"bug","message":"  1234  "}`},
			{"message too long (1001 Thai runes)", `{"category":"bug","message":"` + strings.Repeat("ก", 1001) + `"}`},
			{"rating too low", `{"category":"suggestion","rating":0,"message":"ทดสอบคะแนนต่ำกว่าเกณฑ์"}`},
			{"rating too high", `{"category":"suggestion","rating":6,"message":"ทดสอบคะแนนสูงกว่าเกณฑ์"}`},
		}
		for _, tc := range cases {
			req := httptest.NewRequest(http.MethodPost, "/api/feedback", strings.NewReader(tc.body))
			req.RemoteAddr = "10.0.0.3:1234"
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if w.Code != http.StatusBadRequest {
				t.Fatalf("%s: expected 400, got %d body=%s", tc.name, w.Code, w.Body.String())
			}
		}
	})

	t.Run("honeypot filled returns 201 silently without persisting", func(t *testing.T) {
		beforeCount := len(store.items)
		body := `{"category":"suggestion","message":"ซื้อของราคาถูกคลิกเลย","website":"https://spam.example"}`
		req := httptest.NewRequest(http.MethodPost, "/api/feedback", strings.NewReader(body))
		req.RemoteAddr = "10.0.0.4:1234"
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)

		if w.Code != http.StatusCreated {
			t.Fatalf("expected silent 201 for honeypot, got %d", w.Code)
		}
		if len(store.items) != beforeCount {
			t.Fatalf("honeypot submission must not be persisted (before=%d after=%d)", beforeCount, len(store.items))
		}
	})

	t.Run("in-memory rate limit returns 429", func(t *testing.T) {
		limitedStore := newMemoryFeedbackStore(nil)
		withMockFeedbackEnv(t, limitedStore, 2)
		body := `{"category":"suggestion","message":"ทดสอบจำกัดความถี่การส่ง"}`
		for i := 0; i < 2; i++ {
			req := httptest.NewRequest(http.MethodPost, "/api/feedback", strings.NewReader(body))
			req.RemoteAddr = "10.0.0.99:5555"
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if w.Code != http.StatusCreated {
				t.Fatalf("request %d expected 201, got %d", i+1, w.Code)
			}
		}
		req3 := httptest.NewRequest(http.MethodPost, "/api/feedback", strings.NewReader(body))
		req3.RemoteAddr = "10.0.0.99:5555"
		w3 := httptest.NewRecorder()
		r.ServeHTTP(w3, req3)
		if w3.Code != http.StatusTooManyRequests {
			t.Fatalf("expected 429 on 3rd request, got %d", w3.Code)
		}
	})
}

func TestAdminFeedbackAuthGuardFiltersPatchAndDelete(t *testing.T) {
	gin.SetMode(gin.TestMode)
	store := newMemoryFeedbackStore(nil)
	withMockFeedbackEnv(t, store, 50)

	now := time.Now().UTC()
	r5 := 5
	r3 := 3
	r4 := 4
	_ = store.Create(&models.UserFeedback{
		Category:     "map_data",
		BuildingName: "ตึก 9 ชั้น",
		Rating:       &r5,
		Message:      "ข้อมูลชั้น 1 ชัดเจนมาก",
		Status:       "new",
		AdminNote:    "หมายเหตุเดิมที่ต้องไม่หาย",
		Lang:         "th",
		CreatedAt:    now.Add(-1 * time.Hour),
		UpdatedAt:    now.Add(-1 * time.Hour),
	})
	_ = store.Create(&models.UserFeedback{
		Category:  "navigation",
		Rating:    &r3,
		Message:   "เส้นทางเดินตรงลานจอดรถอ้อมเล็กน้อย",
		Status:    "in_progress",
		Lang:      "th",
		CreatedAt: now.Add(-2 * 24 * time.Hour),
		UpdatedAt: now.Add(-2 * 24 * time.Hour),
	})
	_ = store.Create(&models.UserFeedback{
		Category:  "bug",
		Rating:    &r4,
		Message:   "Old issue from 20 days ago",
		Status:    "resolved",
		Lang:      "en",
		CreatedAt: now.Add(-20 * 24 * time.Hour),
		UpdatedAt: now.Add(-20 * 24 * time.Hour),
	})

	t.Run("GET /api/admin/feedback rejects unauthenticated requests with 401", func(t *testing.T) {
		protectedRouter := gin.New()
		admin := protectedRouter.Group("/api/admin")
		admin.Use(middleware.AdminAuthMiddleware())
		admin.GET("/feedback", GetAdminFeedbacks)

		req := httptest.NewRequest(http.MethodGet, "/api/admin/feedback", nil)
		w := httptest.NewRecorder()
		protectedRouter.ServeHTTP(w, req)
		if w.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 without admin cookie, got %d", w.Code)
		}
	})

	// Direct admin handler router (simulating authenticated admin session)
	r := gin.New()
	r.GET("/api/admin/feedback", GetAdminFeedbacks)
	r.PATCH("/api/admin/feedback/:id", UpdateAdminFeedback)
	r.DELETE("/api/admin/feedback/:id", DeleteAdminFeedback)

	t.Run("GET filters by range, status, category and computes accurate summary", func(t *testing.T) {
		// 7d range should include ID 1 (1h ago) and ID 2 (2d ago), exclude ID 3 (20d ago)
		req := httptest.NewRequest(http.MethodGet, "/api/admin/feedback?range=7d&status=new&category=map_data", nil)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
		}
		var resp AdminFeedbackListResponse
		if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode failed: %v", err)
		}
		if resp.Range != "7d" || resp.TotalFiltered != 1 || len(resp.Items) != 1 || resp.Items[0].ID != 1 {
			t.Fatalf("unexpected filtered items: %+v", resp)
		}
		// Summary reflects full 7d range (ID 1 + ID 2): total=2, new=1, in_progress=1, resolved=0, avg=(5+3)/2=4.0
		if resp.Summary.Total != 2 || resp.Summary.NewCount != 1 || resp.Summary.InProgressCount != 1 || resp.Summary.ResolvedCount != 0 {
			t.Fatalf("unexpected 7d summary counts: %+v", resp.Summary)
		}
		if resp.Summary.AvgRating == nil || *resp.Summary.AvgRating != 4.0 || resp.Summary.RatedCount != 2 {
			t.Fatalf("expected avg_rating=4.0 (rated=2), got %+v", resp.Summary)
		}

		// All range should include all 3 items with avg=(5+3+4)/3=4.0
		reqAll := httptest.NewRequest(http.MethodGet, "/api/admin/feedback?range=all&limit=2&offset=1", nil)
		wAll := httptest.NewRecorder()
		r.ServeHTTP(wAll, reqAll)
		var respAll AdminFeedbackListResponse
		if err := json.Unmarshal(wAll.Body.Bytes(), &respAll); err != nil {
			t.Fatalf("decode all failed: %v", err)
		}
		if respAll.Summary.Total != 3 || respAll.TotalFiltered != 3 || len(respAll.Items) != 2 {
			t.Fatalf("unexpected pagination/all response: %+v", respAll)
		}
	})

	t.Run("PATCH partial update preserves omitted admin_note and validates empty/bad payloads", func(t *testing.T) {
		// 1. Update status ONLY — existing admin_note must stay untouched
		reqStatus := httptest.NewRequest(http.MethodPatch, "/api/admin/feedback/1", strings.NewReader(`{"status":"in_progress"}`))
		wStatus := httptest.NewRecorder()
		r.ServeHTTP(wStatus, reqStatus)
		if wStatus.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d body=%s", wStatus.Code, wStatus.Body.String())
		}
		var updated models.UserFeedback
		if err := json.Unmarshal(wStatus.Body.Bytes(), &updated); err != nil {
			t.Fatalf("decode failed: %v", err)
		}
		if updated.Status != "in_progress" {
			t.Fatalf("expected status=in_progress, got %q", updated.Status)
		}
		if updated.AdminNote != "หมายเหตุเดิมที่ต้องไม่หาย" {
			t.Fatalf("partial status update must NOT wipe existing admin_note, got %q", updated.AdminNote)
		}

		// 2. Update admin_note ONLY — status must stay "in_progress"
		reqNote := httptest.NewRequest(http.MethodPatch, "/api/admin/feedback/1", strings.NewReader(`{"admin_note":"อัปเดตข้อมูลแล้ว"}`))
		wNote := httptest.NewRecorder()
		r.ServeHTTP(wNote, reqNote)
		if wNote.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d body=%s", wNote.Code, wNote.Body.String())
		}
		var updated2 models.UserFeedback
		_ = json.Unmarshal(wNote.Body.Bytes(), &updated2)
		if updated2.Status != "in_progress" || updated2.AdminNote != "อัปเดตข้อมูลแล้ว" {
			t.Fatalf("unexpected note-only update result: %+v", updated2)
		}

		// 3. Empty JSON object -> 400
		reqEmpty := httptest.NewRequest(http.MethodPatch, "/api/admin/feedback/1", strings.NewReader(`{}`))
		wEmpty := httptest.NewRecorder()
		r.ServeHTTP(wEmpty, reqEmpty)
		if wEmpty.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for empty patch payload, got %d", wEmpty.Code)
		}

		// 4. Invalid status -> 400
		reqBadStatus := httptest.NewRequest(http.MethodPatch, "/api/admin/feedback/1", strings.NewReader(`{"status":"archived"}`))
		wBadStatus := httptest.NewRecorder()
		r.ServeHTTP(wBadStatus, reqBadStatus)
		if wBadStatus.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for invalid status, got %d", wBadStatus.Code)
		}

		// 5. Note > 500 runes -> 400
		reqLongNote := httptest.NewRequest(http.MethodPatch, "/api/admin/feedback/1", strings.NewReader(`{"admin_note":"`+strings.Repeat("ข", 501)+`"}`))
		wLongNote := httptest.NewRecorder()
		r.ServeHTTP(wLongNote, reqLongNote)
		if wLongNote.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for >500-rune note, got %d", wLongNote.Code)
		}

		// 6. Non-existent ID -> 404
		reqNotFound := httptest.NewRequest(http.MethodPatch, "/api/admin/feedback/999", strings.NewReader(`{"status":"resolved"}`))
		wNotFound := httptest.NewRecorder()
		r.ServeHTTP(wNotFound, reqNotFound)
		if wNotFound.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for missing feedback ID, got %d", wNotFound.Code)
		}
	})

	t.Run("DELETE removes record and updates summary average rating", func(t *testing.T) {
		reqDel := httptest.NewRequest(http.MethodDelete, "/api/admin/feedback/1", nil)
		wDel := httptest.NewRecorder()
		r.ServeHTTP(wDel, reqDel)
		if wDel.Code != http.StatusOK {
			t.Fatalf("expected 200 on delete, got %d body=%s", wDel.Code, wDel.Body.String())
		}

		// Deleting again -> 404
		reqDelAgain := httptest.NewRequest(http.MethodDelete, "/api/admin/feedback/1", nil)
		wDelAgain := httptest.NewRecorder()
		r.ServeHTTP(wDelAgain, reqDelAgain)
		if wDelAgain.Code != http.StatusNotFound {
			t.Fatalf("expected 404 on deleting already removed ID, got %d", wDelAgain.Code)
		}

		// Verify summary after deleting ID 1 (rating=5): remaining ID 2 (rating=3) and ID 3 (rating=4) -> avg=3.5
		reqAfter := httptest.NewRequest(http.MethodGet, "/api/admin/feedback?range=all", nil)
		wAfter := httptest.NewRecorder()
		r.ServeHTTP(wAfter, reqAfter)
		var respAfter AdminFeedbackListResponse
		_ = json.Unmarshal(wAfter.Body.Bytes(), &respAfter)
		if respAfter.Summary.Total != 2 || respAfter.Summary.RatedCount != 2 || respAfter.Summary.AvgRating == nil || *respAfter.Summary.AvgRating != 3.5 {
			t.Fatalf("expected updated summary total=2 avg=3.5 after delete, got %+v", respAfter.Summary)
		}
	})
}
