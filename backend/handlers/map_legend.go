package handlers

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

var mapLegendHexColorRegex = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)

type mapLegendItemInput struct {
	ID        uint   `json:"id,omitempty"`
	LabelTh   string `json:"label_th"`
	LabelEn   string `json:"label_en"`
	Color     string `json:"color"`
	SortOrder *int   `json:"sort_order,omitempty"`
	IsVisible *bool  `json:"is_visible,omitempty"`
}

type mapLegendSaveRequest struct {
	Items []mapLegendItemInput `json:"items"`
}

// parseMapLegendSavePayload accepts either {"items": [...]} or a bare JSON array [...].
func parseMapLegendSavePayload(raw []byte) ([]mapLegendItemInput, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return nil, fmt.Errorf("ข้อมูลคำอธิบายสีแผนที่ต้องไม่เป็นค่าว่าง")
	}

	if strings.HasPrefix(trimmed, "[") {
		var list []mapLegendItemInput
		if err := json.Unmarshal(raw, &list); err != nil {
			return nil, fmt.Errorf("รูปแบบข้อมูลรายการคำอธิบายสีแผนที่ไม่ถูกต้อง")
		}
		return list, nil
	}

	var req mapLegendSaveRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		return nil, fmt.Errorf("รูปแบบข้อมูลคำอธิบายสีแผนที่ไม่ถูกต้อง")
	}
	if req.Items == nil {
		return nil, fmt.Errorf("กรุณาระบุรายการคำอธิบายสีแผนที่ (items)")
	}
	return req.Items, nil
}

// validateAndNormalizeMapLegendItems validates each legend entry and returns normalized model rows
// ordered 1..N with uppercase #RRGGBB hex colors.
func validateAndNormalizeMapLegendItems(inputs []mapLegendItemInput) ([]models.MapLegendItem, error) {
	if len(inputs) > 50 {
		return nil, fmt.Errorf("จำนวนรายการคำอธิบายสีแผนที่ต้องไม่เกิน 50 รายการ")
	}

	normalized := make([]models.MapLegendItem, 0, len(inputs))
	for i, item := range inputs {
		labelTh := strings.TrimSpace(item.LabelTh)
		if labelTh == "" {
			return nil, fmt.Errorf("รายการที่ %d: กรุณากรอกชื่อคำอธิบายสีภาษาไทย", i+1)
		}

		color := strings.ToUpper(strings.TrimSpace(item.Color))
		if !mapLegendHexColorRegex.MatchString(color) {
			return nil, fmt.Errorf("รายการที่ %d (%s): รหัสสีต้องอยู่ในรูปแบบ #RRGGBB", i+1, labelTh)
		}

		isVisible := true
		if item.IsVisible != nil {
			isVisible = *item.IsVisible
		}

		normalized = append(normalized, models.MapLegendItem{
			LabelTh:   labelTh,
			LabelEn:   strings.TrimSpace(item.LabelEn),
			Color:     color,
			SortOrder: i + 1,
			IsVisible: isVisible,
		})
	}

	return normalized, nil
}

// GetMapLegend returns all map color legend items ordered by sort_order ASC, id ASC.
// Both public map views (filtering is_visible === true) and admin editors consume this endpoint.
func GetMapLegend(c *gin.Context) {
	items := make([]models.MapLegendItem, 0)
	if err := config.DB.Order("sort_order ASC, id ASC").Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงข้อมูลคำอธิบายสีแผนที่ได้"})
		return
	}
	c.JSON(http.StatusOK, items)
}

// mapLegendAdvisoryLockKey serializes concurrent SaveMapLegend / rollback transactions
// under PostgreSQL READ COMMITTED so DELETE + INSERT cannot leave duplicate rows.
const mapLegendAdvisoryLockKey int64 = 742019

// SaveMapLegend atomically replaces the ordered list of map color legend items inside a DB transaction
// and records an audit log entry.
func SaveMapLegend(c *gin.Context) {
	if c.Request.Body == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่สามารถอ่านข้อมูลคำขอได้"})
		return
	}
	rawBody, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่สามารถอ่านข้อมูลคำขอได้"})
		return
	}

	inputs, err := parseMapLegendSavePayload(rawBody)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	normalized, err := validateAndNormalizeMapLegendItems(inputs)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var beforeItems []models.MapLegendItem
	var afterItems []models.MapLegendItem

	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", mapLegendAdvisoryLockKey).Error; err != nil {
			return err
		}
		beforeItems = make([]models.MapLegendItem, 0)
		if err := tx.Order("sort_order ASC, id ASC").Find(&beforeItems).Error; err != nil {
			return err
		}

		if err := tx.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&models.MapLegendItem{}).Error; err != nil {
			return err
		}

		if len(normalized) > 0 {
			if err := tx.Create(&normalized).Error; err != nil {
				return err
			}
		}

		afterItems = make([]models.MapLegendItem, 0, len(normalized))
		if err := tx.Order("sort_order ASC, id ASC").Find(&afterItems).Error; err != nil {
			return err
		}

		return nil
	})
	if txErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกคำอธิบายสีแผนที่ได้"})
		return
	}

	visibleCount := 0
	for _, item := range afterItems {
		if item.IsVisible {
			visibleCount++
		}
	}

	RecordAuditLog(c, AuditEntry{
		ActionType:  "map_legend_update",
		ActionLabel: "แก้ไขคำอธิบายสีแผนที่",
		EntityType:  "map_legend",
		EntityID:    0,
		BadgeText:   "LEGEND",
		TargetTitle: "คำอธิบายสีแผนที่",
		Summary:     fmt.Sprintf("อัปเดตคำอธิบายสีแผนที่ทั้งหมด %d รายการ (แสดง %d รายการ)", len(afterItems), visibleCount),
		Before:      beforeItems,
		After:       afterItems,
	})

	c.JSON(http.StatusOK, afterItems)
}
