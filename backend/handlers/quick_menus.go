package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

type quickMenuRequest struct {
	Label       string `json:"label" binding:"required"`
	LabelEn     string `json:"label_en"`
	Icon        string `json:"icon"`
	IconColor   string `json:"icon_color"`
	BuildingIDs []uint `json:"building_ids"`
	SortOrder   *int   `json:"sort_order"`
	IsActive    *bool  `json:"is_active"`
}

func normalizeBuildingIDsJSON(ids []uint) models.JSONB {
	seen := make(map[uint]bool, len(ids))
	cleaned := make([]uint, 0, len(ids))
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			cleaned = append(cleaned, id)
		}
	}
	raw, err := json.Marshal(cleaned)
	if err != nil {
		return models.JSONB("[]")
	}
	return models.JSONB(raw)
}

// GetPublicQuickMenus returns active quick menu buttons ordered by sort_order ASC, id ASC.
func GetPublicQuickMenus(c *gin.Context) {
	items := make([]models.QuickMenuButton, 0)
	if err := config.DB.Where("is_active = ?", true).Order("sort_order ASC, id ASC").Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงรายการปุ่มเมนูลัดได้"})
		return
	}
	c.JSON(http.StatusOK, items)
}

// GetAdminQuickMenus returns all quick menu buttons (active and inactive) ordered by sort_order ASC, id ASC.
func GetAdminQuickMenus(c *gin.Context) {
	items := make([]models.QuickMenuButton, 0)
	if err := config.DB.Order("sort_order ASC, id ASC").Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงรายการปุ่มเมนูลัดได้"})
		return
	}
	c.JSON(http.StatusOK, items)
}

// CreateQuickMenu creates a new top quick menu button.
func CreateQuickMenu(c *gin.Context) {
	var req quickMenuRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณากรอกชื่อปุ่มเมนูลัดให้ครบถ้วน"})
		return
	}

	label := strings.TrimSpace(req.Label)
	if label == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ชื่อปุ่มเมนูลัดต้องไม่เป็นค่าว่าง"})
		return
	}

	icon := strings.TrimSpace(req.Icon)
	if icon == "" {
		icon = "Building2"
	}
	iconColor := strings.TrimSpace(req.IconColor)
	if iconColor == "" {
		iconColor = "#0F766E"
	}

	sortOrder := 0
	if req.SortOrder != nil {
		sortOrder = *req.SortOrder
	} else {
		var maxOrder int
		_ = config.DB.Model(&models.QuickMenuButton{}).Select("COALESCE(MAX(sort_order), 0)").Scan(&maxOrder).Error
		sortOrder = maxOrder + 1
	}

	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}

	item := models.QuickMenuButton{
		Label:       label,
		LabelEn:     strings.TrimSpace(req.LabelEn),
		Icon:        icon,
		IconColor:   iconColor,
		BuildingIDs: normalizeBuildingIDsJSON(req.BuildingIDs),
		SortOrder:   sortOrder,
		IsActive:    isActive,
	}

	if err := config.DB.Create(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถสร้างปุ่มเมนูลัดได้"})
		return
	}

	RecordAuditLog(c, AuditEntry{
		ActionType:  "quick_menu_create",
		ActionLabel: "เพิ่มปุ่มเมนูลัด",
		EntityType:  "quick_menu",
		EntityID:    item.ID,
		BadgeText:   "MENU",
		TargetTitle: fmt.Sprintf("ปุ่มเมนูลัด: %s", item.Label),
		Summary:     fmt.Sprintf("เพิ่มปุ่มเมนูลัด \"%s\" (ผูก %d อาคาร)", item.Label, len(req.BuildingIDs)),
		Before:      nil,
		After:       item,
	})

	c.JSON(http.StatusCreated, item)
}

// UpdateQuickMenu updates an existing top quick menu button.
func UpdateQuickMenu(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสปุ่มเมนูลัดไม่ถูกต้อง"})
		return
	}

	var req quickMenuRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ข้อมูลปุ่มเมนูลัดไม่ถูกต้อง"})
		return
	}

	var item models.QuickMenuButton
	if err := config.DB.First(&item, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบปุ่มเมนูลัดที่ต้องการแก้ไข"})
		return
	}

	label := strings.TrimSpace(req.Label)
	if label == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ชื่อปุ่มเมนูลัดต้องไม่เป็นค่าว่าง"})
		return
	}

	beforeSnap := item

	item.Label = label
	item.LabelEn = strings.TrimSpace(req.LabelEn)
	if strings.TrimSpace(req.Icon) != "" {
		item.Icon = strings.TrimSpace(req.Icon)
	}
	if strings.TrimSpace(req.IconColor) != "" {
		item.IconColor = strings.TrimSpace(req.IconColor)
	}
	if req.BuildingIDs != nil {
		item.BuildingIDs = normalizeBuildingIDsJSON(req.BuildingIDs)
	}
	if req.SortOrder != nil {
		item.SortOrder = *req.SortOrder
	}
	if req.IsActive != nil {
		item.IsActive = *req.IsActive
	}

	if err := config.DB.Save(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกการแก้ไขปุ่มเมนูลัดได้"})
		return
	}

	var boundIDs []uint
	_ = json.Unmarshal(item.BuildingIDs, &boundIDs)

	RecordAuditLog(c, AuditEntry{
		ActionType:  "quick_menu_update",
		ActionLabel: "แก้ไขปุ่มเมนูลัด",
		EntityType:  "quick_menu",
		EntityID:    item.ID,
		BadgeText:   "MENU",
		TargetTitle: fmt.Sprintf("ปุ่มเมนูลัด: %s", item.Label),
		Summary:     fmt.Sprintf("อัปเดตปุ่มเมนูลัด \"%s\" (ผูก %d อาคาร, ลำดับ %d)", item.Label, len(boundIDs), item.SortOrder),
		Before:      beforeSnap,
		After:       item,
	})

	c.JSON(http.StatusOK, item)
}

// DeleteQuickMenu deletes a top quick menu button by ID.
func DeleteQuickMenu(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสปุ่มเมนูลัดไม่ถูกต้อง"})
		return
	}

	var item models.QuickMenuButton
	if err := config.DB.First(&item, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบปุ่มเมนูลัดที่ต้องการลบ"})
		return
	}

	if err := config.DB.Delete(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถลบปุ่มเมนูลัดได้"})
		return
	}

	RecordAuditLog(c, AuditEntry{
		ActionType:  "quick_menu_delete",
		ActionLabel: "ลบปุ่มเมนูลัด",
		EntityType:  "quick_menu",
		EntityID:    item.ID,
		BadgeText:   "MENU",
		TargetTitle: fmt.Sprintf("ปุ่มเมนูลัด: %s", item.Label),
		Summary:     fmt.Sprintf("ลบปุ่มเมนูลัด \"%s\"", item.Label),
		Before:      item,
		After:       nil,
	})

	c.JSON(http.StatusOK, gin.H{"message": "ลบปุ่มเมนูลัดเรียบร้อยแล้ว", "id": id})
}
