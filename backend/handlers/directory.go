package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/keywords"
	"hospital-nav-backend/models"
)

// ==================== CATEGORIES ====================

type categoryRequest struct {
	Name         string `json:"name" binding:"required"`
	Slug         string `json:"slug" binding:"required"`
	ColorHex     string `json:"color_hex"`
	BadgeBg      string `json:"badge_bg"`
	SortOrder    int    `json:"sort_order"`
	ShowInLegend *bool  `json:"show_in_legend"`
}

func GetPublicCategories(c *gin.Context) {
	items := make([]models.Category, 0)
	if err := config.DB.Order("sort_order ASC, id ASC").Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงข้อมูลหมวดหมู่ได้"})
		return
	}
	c.JSON(http.StatusOK, items)
}

func GetAdminCategories(c *gin.Context) {
	GetPublicCategories(c)
}

func CreateCategory(c *gin.Context) {
	var req categoryRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณากรอกชื่อหมวดหมู่และ slug ให้ครบถ้วน"})
		return
	}

	showLegend := true
	if req.ShowInLegend != nil {
		showLegend = *req.ShowInLegend
	}
	colorHex := strings.TrimSpace(req.ColorHex)
	if colorHex == "" {
		colorHex = "#0F766E"
	}
	badgeBg := strings.TrimSpace(req.BadgeBg)
	if badgeBg == "" {
		badgeBg = "#CCFBF1"
	}

	item := models.Category{
		Name:         strings.TrimSpace(req.Name),
		Slug:         strings.ToLower(strings.TrimSpace(req.Slug)),
		ColorHex:     colorHex,
		BadgeBg:      badgeBg,
		SortOrder:    req.SortOrder,
		ShowInLegend: showLegend,
	}
	if err := config.DB.Create(&item).Error; err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": "ไม่สามารถสร้างหมวดหมู่ได้ (slug อาจซ้ำกัน)"})
		return
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "category_create",
		ActionLabel: "เพิ่มหมวดหมู่ใหม่",
		EntityType:  "category",
		EntityID:    item.ID,
		BadgeText:   "CAT",
		TargetTitle: fmt.Sprintf("หมวดหมู่: %s", item.Name),
		Summary:     fmt.Sprintf("เพิ่มหมวดหมู่ใหม่ \"%s\" (%s)", item.Name, item.Slug),
		Before:      nil,
		After:       item,
	})
	c.JSON(http.StatusCreated, item)
}

func UpdateCategory(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสหมวดหมู่ไม่ถูกต้อง"})
		return
	}
	var req categoryRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ข้อมูลหมวดหมู่ไม่ถูกต้อง"})
		return
	}
	var item models.Category
	if err := config.DB.First(&item, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบหมวดหมู่ที่ต้องการแก้ไข"})
		return
	}
	beforeSnap := item

	item.Name = strings.TrimSpace(req.Name)
	item.Slug = strings.ToLower(strings.TrimSpace(req.Slug))
	if strings.TrimSpace(req.ColorHex) != "" {
		item.ColorHex = strings.TrimSpace(req.ColorHex)
	}
	if strings.TrimSpace(req.BadgeBg) != "" {
		item.BadgeBg = strings.TrimSpace(req.BadgeBg)
	}
	item.SortOrder = req.SortOrder
	if req.ShowInLegend != nil {
		item.ShowInLegend = *req.ShowInLegend
	}

	if err := config.DB.Save(&item).Error; err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": "ไม่สามารถบันทึกหมวดหมู่ได้ (slug อาจซ้ำกัน)"})
		return
	}
	if beforeSnap.Name != item.Name {
		var affectedBuildingIDs []uint
		_ = config.DB.Model(&models.MapNode{}).Where("category_id = ? AND is_building = ?", item.ID, true).Pluck("id", &affectedBuildingIDs).Error
		for _, bID := range affectedBuildingIDs {
			_ = keywords.SyncBuildingKeywords(config.DB, bID)
		}
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "category_update",
		ActionLabel: "แก้ไขหมวดหมู่",
		EntityType:  "category",
		EntityID:    item.ID,
		BadgeText:   "CAT",
		TargetTitle: fmt.Sprintf("หมวดหมู่: %s", item.Name),
		Summary:     fmt.Sprintf("อัปเดตหมวดหมู่ \"%s\"", item.Name),
		Before:      beforeSnap,
		After:       item,
	})
	c.JSON(http.StatusOK, item)
}

func DeleteCategory(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสหมวดหมู่ไม่ถูกต้อง"})
		return
	}
	var before models.Category
	if err := config.DB.First(&before, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบหมวดหมู่ที่ต้องการลบ"})
		return
	}
	var affectedBuildingIDs []uint
	txErr := config.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&models.MapNode{}).Where("category_id = ? AND is_building = ?", id, true).Pluck("id", &affectedBuildingIDs).Error; err != nil {
			return err
		}
		if err := tx.Model(&models.MapNode{}).Where("category_id = ?", id).Update("category_id", nil).Error; err != nil {
			return err
		}
		if err := tx.Model(&models.Department{}).Where("category_id = ?", id).Update("category_id", nil).Error; err != nil {
			return err
		}
		res := tx.Delete(&models.Category{}, id)
		return res.Error
	})
	if txErr != nil {
		log.Printf("[Directory] Failed to delete category #%d: %v", id, txErr)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถลบหมวดหมู่ได้"})
		return
	}
	// Sync building keywords AFTER commit to avoid holding/contenting locks inside the delete transaction.
	for _, bID := range affectedBuildingIDs {
		_ = keywords.SyncBuildingKeywords(config.DB, bID)
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "category_delete",
		ActionLabel: "ลบหมวดหมู่",
		EntityType:  "category",
		EntityID:    before.ID,
		BadgeText:   "CAT",
		TargetTitle: fmt.Sprintf("หมวดหมู่: %s", before.Name),
		Summary:     fmt.Sprintf("ลบหมวดหมู่ \"%s\"", before.Name),
		Before:      before,
		After:       nil,
	})
	c.JSON(http.StatusOK, gin.H{"message": "ลบหมวดหมู่เรียบร้อยแล้ว", "id": id})
}

// ==================== DEPARTMENTS ====================

type departmentRequest struct {
	NodeID         uint   `json:"node_id" binding:"required"`
	CategoryID     *uint  `json:"category_id"`
	ClearCategory  bool   `json:"clear_category"`
	Name           string `json:"name" binding:"required"`
	Floor          string `json:"floor"`
	OperatingHours string `json:"operating_hours"`
	Phone          string `json:"phone"`
	Keywords       string `json:"keywords"`
}

func GetAdminDepartments(c *gin.Context) {
	items := make([]models.Department, 0)
	query := config.DB.Model(&models.Department{}).Order("departments.node_id ASC, departments.floor ASC, departments.name ASC, departments.id ASC")
	if nodeIDStr := strings.TrimSpace(c.Query("node_id")); nodeIDStr != "" {
		if nodeID, err := strconv.ParseUint(nodeIDStr, 10, 64); err == nil && nodeID > 0 {
			query = query.Where("departments.node_id = ?", nodeID)
		}
	}
	if versionIDStr := strings.TrimSpace(c.Query("version_id")); versionIDStr != "" {
		versionID, err := strconv.ParseUint(versionIDStr, 10, 64)
		if err != nil || versionID == 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสเวอร์ชัน (version_id) ไม่ถูกต้อง"})
			return
		}
		query = query.Where("departments.node_id IN (SELECT id FROM map_nodes WHERE version_id = ?)", uint(versionID))
	}
	if err := query.Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงข้อมูลแผนกได้"})
		return
	}
	c.JSON(http.StatusOK, items)
}

func CreateDepartment(c *gin.Context) {
	var req departmentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณาระบุอาคารและชื่อแผนกให้ครบถ้วน"})
		return
	}

	var node models.MapNode
	if err := config.DB.First(&node, req.NodeID).Error; err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่พบอาคาร (node_id) ที่เลือกในระบบ"})
		return
	}

	item := models.Department{
		NodeID:         req.NodeID,
		CategoryID:     req.CategoryID,
		Name:           strings.TrimSpace(req.Name),
		Floor:          strings.TrimSpace(req.Floor),
		OperatingHours: strings.TrimSpace(req.OperatingHours),
		Phone:          strings.TrimSpace(req.Phone),
	}
	item.Keywords = keywords.GenerateDepartmentKeywords(item)
	if err := config.DB.Create(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถสร้างแผนกได้"})
		return
	}
	_ = keywords.SyncBuildingKeywords(config.DB, item.NodeID)
	if node.IsBuilding {
		if isLive, liveErr := isMapVersionLive(node.VersionID); liveErr == nil && isLive {
			if _, mirrorErr := syncLiveBuildingDepartmentsToDrafts(config.DB, node); mirrorErr != nil {
				log.Printf("[Directory] Warning: failed to mirror new department #%d (building #%d) to drafts: %v", item.ID, node.ID, mirrorErr)
			}
		}
	}
	if shouldAuditVersion(node.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "department_create",
			ActionLabel: "แก้ไขข้อมูลตึก",
			EntityType:  "department",
			EntityID:    item.ID,
			BadgeText:   node.BadgeLabel,
			TargetTitle: node.Name,
			Summary:     fmt.Sprintf("เพิ่มแผนก \"%s\" (%s)", item.Name, item.Floor),
			Before:      nil,
			After:       item,
		})
	}
	c.JSON(http.StatusCreated, item)
}

func UpdateDepartment(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสแผนกไม่ถูกต้อง"})
		return
	}
	var req departmentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ข้อมูลแผนกไม่ถูกต้อง"})
		return
	}

	var node models.MapNode
	if err := config.DB.First(&node, req.NodeID).Error; err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่พบอาคาร (node_id) ที่เลือกในระบบ"})
		return
	}

	var item models.Department
	if err := config.DB.First(&item, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบแผนกที่ต้องการแก้ไข"})
		return
	}
	beforeSnap := item

	oldNodeID := beforeSnap.NodeID
	if oldNodeID != 0 && oldNodeID != req.NodeID {
		var oldNode models.MapNode
		if err := config.DB.Select("id, version_id").First(&oldNode, oldNodeID).Error; err == nil {
			if oldNode.VersionID != node.VersionID {
				c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่สามารถย้ายแผนกไปยังอาคารในเวอร์ชันแผนที่อื่นได้"})
				return
			}
		}
	}

	item.NodeID = req.NodeID
	if req.ClearCategory {
		item.CategoryID = nil
	} else if req.CategoryID != nil {
		item.CategoryID = req.CategoryID
	}
	item.Name = strings.TrimSpace(req.Name)
	item.Floor = strings.TrimSpace(req.Floor)
	item.OperatingHours = strings.TrimSpace(req.OperatingHours)
	item.Phone = strings.TrimSpace(req.Phone)
	item.Keywords = keywords.GenerateDepartmentKeywords(item)

	if err := config.DB.Save(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกข้อมูลแผนกได้"})
		return
	}
	// Auto-sync keywords on destination building, and also source building if moved across buildings.
	_ = keywords.SyncBuildingKeywords(config.DB, item.NodeID)
	if oldNodeID != 0 && oldNodeID != item.NodeID {
		_ = keywords.SyncBuildingKeywords(config.DB, oldNodeID)
	}
	if node.IsBuilding {
		if isLive, liveErr := isMapVersionLive(node.VersionID); liveErr == nil && isLive {
			if _, mirrorErr := syncLiveBuildingDepartmentsToDrafts(config.DB, node); mirrorErr != nil {
				log.Printf("[Directory] Warning: failed to mirror updated department #%d (building #%d) to drafts: %v", item.ID, node.ID, mirrorErr)
			}
			if oldNodeID != 0 && oldNodeID != item.NodeID {
				var oldNode models.MapNode
				if err := config.DB.First(&oldNode, oldNodeID).Error; err == nil && oldNode.IsBuilding {
					if _, mirrorErr := syncLiveBuildingDepartmentsToDrafts(config.DB, oldNode); mirrorErr != nil {
						log.Printf("[Directory] Warning: failed to mirror moved department #%d from old building #%d to drafts: %v", item.ID, oldNode.ID, mirrorErr)
					}
				}
			}
		}
	}
	if shouldAuditVersion(node.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "department_update",
			ActionLabel: "แก้ไขข้อมูลตึก",
			EntityType:  "department",
			EntityID:    item.ID,
			BadgeText:   node.BadgeLabel,
			TargetTitle: node.Name,
			Summary:     fmt.Sprintf("อัปเดตแผนก \"%s\" (%s)", item.Name, item.Floor),
			Before:      beforeSnap,
			After:       item,
		})
	}
	c.JSON(http.StatusOK, item)
}

func DeleteDepartment(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสแผนกไม่ถูกต้อง"})
		return
	}
	var before models.Department
	if err := config.DB.First(&before, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบแผนกที่ต้องการลบ"})
		return
	}
	var node models.MapNode
	_ = config.DB.First(&node, before.NodeID).Error

	res := config.DB.Delete(&models.Department{}, id)
	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถลบแผนกได้"})
		return
	}
	_ = keywords.SyncBuildingKeywords(config.DB, before.NodeID)
	if node.IsBuilding {
		if isLive, liveErr := isMapVersionLive(node.VersionID); liveErr == nil && isLive {
			if _, mirrorErr := syncLiveBuildingDepartmentsToDrafts(config.DB, node); mirrorErr != nil {
				log.Printf("[Directory] Warning: failed to mirror deleted department #%d (building #%d) to drafts: %v", before.ID, node.ID, mirrorErr)
			}
		}
	}
	targetTitle := node.Name
	if targetTitle == "" {
		targetTitle = fmt.Sprintf("อาคาร #%d", before.NodeID)
	}
	if shouldAuditVersion(node.VersionID) {
		RecordAuditLog(c, AuditEntry{
			ActionType:  "department_delete",
			ActionLabel: "แก้ไขข้อมูลตึก",
			EntityType:  "department",
			EntityID:    before.ID,
			BadgeText:   node.BadgeLabel,
			TargetTitle: targetTitle,
			Summary:     fmt.Sprintf("ลบแผนก \"%s\" (%s)", before.Name, before.Floor),
			Before:      before,
			After:       nil,
		})
	}
	c.JSON(http.StatusOK, gin.H{"message": "ลบแผนกเรียบร้อยแล้ว", "id": id})
}

// ==================== SERVICE POINTS ====================

type servicePointRequest struct {
	NodeID      *uint  `json:"node_id"`
	Type        string `json:"type"`
	Name        string `json:"name" binding:"required"`
	Description string `json:"description"`
	Phone       string `json:"phone"`
	IsActive    *bool  `json:"is_active"`
}

func GetPublicServicePoints(c *gin.Context) {
	items := make([]models.ServicePoint, 0)
	if err := config.DB.Where("is_active = ?", true).Order("id ASC").Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงข้อมูลจุดบริการได้"})
		return
	}
	c.JSON(http.StatusOK, items)
}

func GetAdminServicePoints(c *gin.Context) {
	items := make([]models.ServicePoint, 0)
	if err := config.DB.Order("id ASC").Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงข้อมูลจุดบริการได้"})
		return
	}
	c.JSON(http.StatusOK, items)
}

func CreateServicePoint(c *gin.Context) {
	var req servicePointRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณากรอกชื่อจุดบริการ"})
		return
	}

	if req.NodeID != nil && *req.NodeID > 0 {
		var count int64
		if err := config.DB.Model(&models.MapNode{}).Where("id = ?", *req.NodeID).Count(&count).Error; err != nil || count == 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่พบอาคาร (node_id) ที่ผูกไว้ในระบบ"})
			return
		}
	} else {
		req.NodeID = nil
	}

	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}
	spType := strings.TrimSpace(req.Type)
	if spType == "" {
		spType = "general"
	}

	item := models.ServicePoint{
		NodeID:      req.NodeID,
		Type:        spType,
		Name:        strings.TrimSpace(req.Name),
		Description: strings.TrimSpace(req.Description),
		Phone:       strings.TrimSpace(req.Phone),
		IsActive:    isActive,
	}
	if err := config.DB.Create(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถสร้างจุดบริการได้"})
		return
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "service_point_create",
		ActionLabel: "เพิ่มจุดบริการ",
		EntityType:  "service_point",
		EntityID:    item.ID,
		BadgeText:   "จุดบริการ",
		TargetTitle: item.Name,
		Summary:     fmt.Sprintf("เพิ่มจุดบริการ \"%s\" (%s)", item.Name, item.Type),
		Before:      nil,
		After:       item,
	})
	c.JSON(http.StatusCreated, item)
}

func UpdateServicePoint(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสจุดบริการไม่ถูกต้อง"})
		return
	}
	var req servicePointRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ข้อมูลจุดบริการไม่ถูกต้อง"})
		return
	}

	if req.NodeID != nil && *req.NodeID > 0 {
		var count int64
		if err := config.DB.Model(&models.MapNode{}).Where("id = ?", *req.NodeID).Count(&count).Error; err != nil || count == 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่พบอาคาร (node_id) ที่ผูกไว้ในระบบ"})
			return
		}
	} else {
		req.NodeID = nil
	}

	var item models.ServicePoint
	if err := config.DB.First(&item, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบจุดบริการที่ต้องการแก้ไข"})
		return
	}
	beforeSnap := item

	item.NodeID = req.NodeID
	if strings.TrimSpace(req.Type) != "" {
		item.Type = strings.TrimSpace(req.Type)
	}
	item.Name = strings.TrimSpace(req.Name)
	item.Description = strings.TrimSpace(req.Description)
	item.Phone = strings.TrimSpace(req.Phone)
	if req.IsActive != nil {
		item.IsActive = *req.IsActive
	}

	if err := config.DB.Save(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกจุดบริการได้"})
		return
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "service_point_update",
		ActionLabel: "แก้ไขจุดบริการ",
		EntityType:  "service_point",
		EntityID:    item.ID,
		BadgeText:   "จุดบริการ",
		TargetTitle: item.Name,
		Summary:     fmt.Sprintf("แก้ไขจุดบริการ \"%s\"", item.Name),
		Before:      beforeSnap,
		After:       item,
	})
	c.JSON(http.StatusOK, item)
}

func DeleteServicePoint(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสจุดบริการไม่ถูกต้อง"})
		return
	}
	var before models.ServicePoint
	if err := config.DB.First(&before, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบจุดบริการที่ต้องการลบ"})
		return
	}
	res := config.DB.Delete(&models.ServicePoint{}, id)
	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถลบจุดบริการได้"})
		return
	}
	if res.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบจุดบริการที่ต้องการลบ"})
		return
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "service_point_delete",
		ActionLabel: "ลบจุดบริการ",
		EntityType:  "service_point",
		EntityID:    before.ID,
		BadgeText:   "จุดบริการ",
		TargetTitle: before.Name,
		Summary:     fmt.Sprintf("ลบจุดบริการ \"%s\"", before.Name),
		Before:      before,
		After:       nil,
	})
	c.JSON(http.StatusOK, gin.H{"message": "ลบจุดบริการเรียบร้อยแล้ว", "id": id})
}

// ==================== ANNOUNCEMENTS ====================

const maxAnnouncementImages = 5

type announcementRequest struct {
	Title            string    `json:"title"`
	Message          string    `json:"message"`
	Level            string    `json:"level"`
	IsActive         *bool     `json:"is_active"`
	Images           *[]string `json:"images"`
	TargetBuildingID *string   `json:"target_building_id"`
	StartsAt         *string   `json:"starts_at"`
	ExpiresAt        *string   `json:"expires_at"`
}

func parseAnnouncementImageList(raw models.JSONB) []string {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" || trimmed == "[]" {
		return nil
	}
	var urls []string
	if err := json.Unmarshal(raw, &urls); err != nil {
		return nil
	}
	return urls
}

// cleanupUnreferencedUploadImages safely deletes uploaded image files from disk
// ONLY if they reside strictly inside `uploads/` and are NOT referenced by ANY
// remaining announcement (`announcements.images`) OR building/node (`map_nodes.image_url`, `map_nodes.image_urls`).
func cleanupUnreferencedUploadImages(candidateURLs []string) int {
	if len(candidateURLs) == 0 || config.DB == nil {
		return 0
	}

	absUploadDir, err := filepath.Abs(uploadDir)
	if err != nil {
		return 0
	}

	referenced := make(map[string]struct{})

	// 1. Collect all image URLs still referenced by any announcement
	var remainingAnnouncements []models.Announcement
	if err := config.DB.Select("images").Find(&remainingAnnouncements).Error; err != nil {
		log.Printf("[Uploads] Abort orphan cleanup: failed to inspect announcements references: %v", err)
		return 0
	}
	for _, a := range remainingAnnouncements {
		for _, u := range parseAnnouncementImageList(a.Images) {
			if trimmed := strings.TrimSpace(u); trimmed != "" {
				referenced[trimmed] = struct{}{}
			}
		}
	}

	// 2. Collect all image URLs still referenced by any map_node (building/node cover + gallery)
	var remainingNodes []struct {
		ImageURL  string       `gorm:"column:image_url"`
		ImageURLs models.JSONB `gorm:"column:image_urls"`
	}
	if err := config.DB.Table("map_nodes").Select("image_url, image_urls").Find(&remainingNodes).Error; err != nil {
		log.Printf("[Uploads] Abort orphan cleanup: failed to inspect map_nodes references: %v", err)
		return 0
	}
	for _, n := range remainingNodes {
		if trimmed := strings.TrimSpace(n.ImageURL); trimmed != "" {
			referenced[trimmed] = struct{}{}
		}
		for _, u := range parseNodeImageURLs(n.ImageURLs) {
			if trimmed := strings.TrimSpace(u); trimmed != "" {
				referenced[trimmed] = struct{}{}
			}
		}
	}

	return deleteUnreferencedFilesInDir(absUploadDir, candidateURLs, referenced)
}

// deleteUnreferencedFilesInDir performs path-traversal-safe deletion of upload files
// not present in `referenced`. Separated as a pure filesystem helper for unit testing.
func deleteUnreferencedFilesInDir(absUploadDir string, candidateURLs []string, referenced map[string]struct{}) int {
	seen := make(map[string]struct{}, len(candidateURLs))
	deletedCount := 0
	for _, rawURL := range candidateURLs {
		u := strings.TrimSpace(rawURL)
		if u == "" {
			continue
		}
		if _, dup := seen[u]; dup {
			continue
		}
		seen[u] = struct{}{}

		if _, stillUsed := referenced[u]; stillUsed {
			continue
		}
		if !strings.HasPrefix(u, "/uploads/") {
			continue
		}
		relName := strings.TrimPrefix(u, "/uploads/")
		if relName == "" || strings.Contains(relName, "/") || strings.Contains(relName, "\\") || strings.Contains(relName, "..") {
			continue
		}

		absTarget, err := filepath.Abs(filepath.Join(absUploadDir, relName))
		if err != nil {
			continue
		}
		relCheck, err := filepath.Rel(absUploadDir, absTarget)
		if err != nil || relCheck == "." || strings.HasPrefix(relCheck, "..") || filepath.IsAbs(relCheck) {
			continue
		}

		if err := os.Remove(absTarget); err == nil {
			deletedCount++
		}
	}

	return deletedCount
}

// cleanupUnreferencedAnnouncementImages delegates to cross-table orphan image cleanup.
func cleanupUnreferencedAnnouncementImages(candidateURLs []string) int {
	return cleanupUnreferencedUploadImages(candidateURLs)
}

// PurgeExpiredAnnouncements permanently hard-deletes expired announcements (DB rows + unreferenced images).
func PurgeExpiredAnnouncements() (int, int) {
	if config.DB == nil {
		return 0, 0
	}

	var expired []models.Announcement
	if err := config.DB.
		Select("id, images").
		Where("expires_at IS NOT NULL AND expires_at <= NOW()").
		Find(&expired).Error; err != nil {
		log.Printf("[Announcements] Failed to query expired announcements: %v", err)
		return 0, 0
	}
	if len(expired) == 0 {
		return 0, 0
	}

	ids := make([]uint, 0, len(expired))
	candidateImages := make([]string, 0)
	for _, item := range expired {
		ids = append(ids, item.ID)
		candidateImages = append(candidateImages, parseAnnouncementImageList(item.Images)...)
	}

	var deletedRows int64
	if err := config.DB.Transaction(func(tx *gorm.DB) error {
		res := tx.Where("id IN ?", ids).Delete(&models.Announcement{})
		if res.Error != nil {
			return res.Error
		}
		deletedRows = res.RowsAffected
		return nil
	}); err != nil {
		log.Printf("[Announcements] Failed to hard-delete expired announcements: %v", err)
		return 0, 0
	}

	deletedFiles := cleanupUnreferencedAnnouncementImages(candidateImages)
	if deletedRows > 0 || deletedFiles > 0 {
		log.Printf("[Announcements] Auto-deleted %d expired announcements and cleaned up %d image files", deletedRows, deletedFiles)
	}
	return int(deletedRows), deletedFiles
}

// StartAnnouncementExpiryWorker runs an initial purge on startup and periodically purges expired notices
// with panic recovery and clean cancellation via ctx.
func StartAnnouncementExpiryWorker(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 10 * time.Minute
	}

	runOnce := func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[Announcements] Recovered from panic during expiry purge: %v", r)
			}
		}()
		PurgeExpiredAnnouncements()
	}

	go func() {
		runOnce()
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				log.Println("[Announcements] Expiry worker stopped cleanly")
				return
			case <-ticker.C:
				runOnce()
			}
		}
	}()
}

func sanitizeAnnouncementImages(raw []string) models.JSONB {
	seen := make(map[string]struct{}, len(raw))
	clean := make([]string, 0, maxAnnouncementImages)
	for _, item := range raw {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" {
			continue
		}
		if _, dup := seen[trimmed]; dup {
			continue
		}
		seen[trimmed] = struct{}{}
		clean = append(clean, trimmed)
		if len(clean) >= maxAnnouncementImages {
			break
		}
	}
	if len(clean) == 0 {
		return models.JSONB("[]")
	}
	encoded, err := json.Marshal(clean)
	if err != nil {
		return models.JSONB("[]")
	}
	return models.JSONB(encoded)
}

func normalizeAnnouncementRecord(item *models.Announcement) {
	trimmed := strings.TrimSpace(string(item.Images))
	if trimmed == "" || trimmed == "null" {
		item.Images = models.JSONB("[]")
	}
}

func normalizeTargetBuildingID(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "0" {
		return ""
	}
	if len(trimmed) > 64 {
		return trimmed[:64]
	}
	return trimmed
}

func parseOptionalTime(raw *string) (*time.Time, error) {
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return nil, nil
	}
	s := strings.TrimSpace(*raw)
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, s); err == nil {
			return &t, nil
		}
	}
	naiveLayouts := []string{
		"2006-01-02T15:04:05",
		"2006-01-02T15:04",
		"2006-01-02",
	}
	for _, layout := range naiveLayouts {
		if t, err := time.ParseInLocation(layout, s, bangkokLocation); err == nil {
			return &t, nil
		}
	}
	return nil, http.ErrNotSupported
}

func GetPublicAnnouncements(c *gin.Context) {
	items := make([]models.Announcement, 0)
	if err := config.DB.
		Where("is_active = ? AND (starts_at IS NULL OR starts_at <= NOW()) AND (expires_at IS NULL OR expires_at > NOW())", true).
		Order("id DESC").
		Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงประกาศได้"})
		return
	}
	for i := range items {
		normalizeAnnouncementRecord(&items[i])
	}
	c.JSON(http.StatusOK, items)
}

func GetAdminAnnouncements(c *gin.Context) {
	items := make([]models.Announcement, 0)
	if err := config.DB.
		Where("expires_at IS NULL OR expires_at > NOW()").
		Order("id DESC").
		Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถดึงประกาศได้"})
		return
	}
	for i := range items {
		normalizeAnnouncementRecord(&items[i])
	}
	c.JSON(http.StatusOK, items)
}

func CreateAnnouncement(c *gin.Context) {
	var req announcementRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ข้อมูลประกาศไม่ถูกต้อง"})
		return
	}
	trimmedTitle := strings.TrimSpace(req.Title)
	trimmedMessage := strings.TrimSpace(req.Message)
	imagesJSON := models.JSONB("[]")
	if req.Images != nil {
		imagesJSON = sanitizeAnnouncementImages(*req.Images)
	}
	if trimmedTitle == "" && trimmedMessage == "" && len(parseAnnouncementImageList(imagesJSON)) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณาใส่หัวข้อ ข้อความ หรือแนบรูปภาพอย่างน้อย 1 อย่าง"})
		return
	}
	startsAt, err := parseOptionalTime(req.StartsAt)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบเวลาเริ่มแสดง (starts_at) ไม่ถูกต้อง"})
		return
	}
	exp, err := parseOptionalTime(req.ExpiresAt)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบวันหมดอายุ (expires_at) ไม่ถูกต้อง"})
		return
	}
	if startsAt != nil && exp != nil && !exp.After(*startsAt) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "เวลาหมดอายุต้องอยู่หลังเวลาเริ่มแสดง"})
		return
	}

	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}
	level := strings.TrimSpace(req.Level)
	if level == "" {
		level = "info"
	}

	targetBuildingID := ""
	if req.TargetBuildingID != nil {
		targetBuildingID = normalizeTargetBuildingID(*req.TargetBuildingID)
	}

	item := models.Announcement{
		Title:            trimmedTitle,
		Message:          trimmedMessage,
		Level:            level,
		IsActive:         isActive,
		Images:           imagesJSON,
		TargetBuildingID: targetBuildingID,
		StartsAt:         startsAt,
		ExpiresAt:        exp,
	}
	if err := config.DB.Create(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถสร้างประกาศได้"})
		return
	}
	normalizeAnnouncementRecord(&item)
	annTitle := item.Title
	if annTitle == "" {
		annTitle = fmt.Sprintf("ประกาศ #%d", item.ID)
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "announcement_create",
		ActionLabel: "สร้างประกาศหน้าเว็บ",
		EntityType:  "announcement",
		EntityID:    item.ID,
		BadgeText:   "ประกาศ",
		TargetTitle: annTitle,
		Summary:     fmt.Sprintf("สร้างประกาศ \"%s\" (ระดับ: %s, รูปแนบ %d รูป)", annTitle, item.Level, len(parseAnnouncementImageList(item.Images))),
		Before:      nil,
		After:       gin.H{"id": item.ID, "title": item.Title, "level": item.Level, "is_active": item.IsActive, "images_count": len(parseAnnouncementImageList(item.Images))},
	})
	c.JSON(http.StatusCreated, item)
}

func UpdateAnnouncement(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสประกาศไม่ถูกต้อง"})
		return
	}
	var req announcementRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ข้อมูลประกาศไม่ถูกต้อง"})
		return
	}
	startsAt, err := parseOptionalTime(req.StartsAt)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบเวลาเริ่มแสดง (starts_at) ไม่ถูกต้อง"})
		return
	}
	exp, err := parseOptionalTime(req.ExpiresAt)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบวันหมดอายุ (expires_at) ไม่ถูกต้อง"})
		return
	}
	if startsAt != nil && exp != nil && !exp.After(*startsAt) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "เวลาหมดอายุต้องอยู่หลังเวลาเริ่มแสดง"})
		return
	}

	var item models.Announcement
	if err := config.DB.First(&item, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบประกาศที่ต้องการแก้ไข"})
		return
	}
	beforeTitle := item.Title
	beforeActive := item.IsActive
	beforeLevel := item.Level

	oldImages := parseAnnouncementImageList(item.Images)

	trimmedTitle := strings.TrimSpace(req.Title)
	trimmedMessage := strings.TrimSpace(req.Message)
	nextImagesJSON := item.Images
	if req.Images != nil {
		nextImagesJSON = sanitizeAnnouncementImages(*req.Images)
	}
	if trimmedTitle == "" && trimmedMessage == "" && len(parseAnnouncementImageList(nextImagesJSON)) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณาใส่หัวข้อ ข้อความ หรือแนบรูปภาพอย่างน้อย 1 อย่าง"})
		return
	}

	item.Title = trimmedTitle
	item.Message = trimmedMessage
	if strings.TrimSpace(req.Level) != "" {
		item.Level = strings.TrimSpace(req.Level)
	}
	if req.IsActive != nil {
		item.IsActive = *req.IsActive
	}
	if req.Images != nil {
		item.Images = nextImagesJSON
	}
	if req.TargetBuildingID != nil {
		item.TargetBuildingID = normalizeTargetBuildingID(*req.TargetBuildingID)
	}
	item.StartsAt = startsAt
	item.ExpiresAt = exp

	if err := config.DB.Save(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกประกาศได้"})
		return
	}

	// Safely remove any images that were detached during this edit
	if req.Images != nil && len(oldImages) > 0 {
		newSet := make(map[string]struct{})
		for _, u := range parseAnnouncementImageList(item.Images) {
			newSet[u] = struct{}{}
		}
		removed := make([]string, 0)
		for _, oldU := range oldImages {
			if _, kept := newSet[oldU]; !kept {
				removed = append(removed, oldU)
			}
		}
		if len(removed) > 0 {
			cleanupUnreferencedAnnouncementImages(removed)
		}
	}

	normalizeAnnouncementRecord(&item)
	annTitle := item.Title
	if annTitle == "" {
		annTitle = fmt.Sprintf("ประกาศ #%d", item.ID)
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "announcement_update",
		ActionLabel: "แก้ไขประกาศหน้าเว็บ",
		EntityType:  "announcement",
		EntityID:    item.ID,
		BadgeText:   "ประกาศ",
		TargetTitle: annTitle,
		Summary:     fmt.Sprintf("แก้ไขประกาศ \"%s\" (สถานะ: %v, รูปแนบ %d รูป)", annTitle, item.IsActive, len(parseAnnouncementImageList(item.Images))),
		Before:      gin.H{"id": item.ID, "title": beforeTitle, "level": beforeLevel, "is_active": beforeActive},
		After:       gin.H{"id": item.ID, "title": item.Title, "level": item.Level, "is_active": item.IsActive, "images_count": len(parseAnnouncementImageList(item.Images))},
	})
	c.JSON(http.StatusOK, item)
}

func applyAnnouncementPatch(item *models.Announcement, fields map[string]json.RawMessage) (imagesProvided bool, err error) {
	if raw, ok := fields["title"]; ok {
		if isRawJSONNull(raw) {
			item.Title = ""
		} else {
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return false, errors.New("รูปแบบหัวข้อประกาศ (title) ไม่ถูกต้อง")
			}
			item.Title = strings.TrimSpace(v)
		}
	}
	if raw, ok := fields["message"]; ok {
		if isRawJSONNull(raw) {
			item.Message = ""
		} else {
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return false, errors.New("รูปแบบข้อความประกาศ (message) ไม่ถูกต้อง")
			}
			item.Message = strings.TrimSpace(v)
		}
	}
	if raw, ok := fields["level"]; ok && !isRawJSONNull(raw) {
		var v string
		if err := json.Unmarshal(raw, &v); err != nil {
			return false, errors.New("รูปแบบระดับประกาศ (level) ไม่ถูกต้อง")
		}
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			item.Level = trimmed
		}
	}
	if raw, ok := fields["is_active"]; ok && !isRawJSONNull(raw) {
		var v bool
		if err := json.Unmarshal(raw, &v); err != nil {
			return false, errors.New("รูปแบบสถานะประกาศ (is_active) ไม่ถูกต้อง")
		}
		item.IsActive = v
	}
	if raw, ok := fields["images"]; ok {
		imagesProvided = true
		if isRawJSONNull(raw) {
			item.Images = models.JSONB("[]")
		} else {
			var v []string
			if err := json.Unmarshal(raw, &v); err != nil {
				return false, errors.New("รูปแบบรายการรูปภาพ (images) ไม่ถูกต้อง")
			}
			item.Images = sanitizeAnnouncementImages(v)
		}
	}
	if raw, ok := fields["target_building_id"]; ok {
		if isRawJSONNull(raw) {
			item.TargetBuildingID = ""
		} else {
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return false, errors.New("รูปแบบรหัสอาคารเป้าหมาย (target_building_id) ไม่ถูกต้อง")
			}
			item.TargetBuildingID = normalizeTargetBuildingID(v)
		}
	}
	if raw, ok := fields["starts_at"]; ok {
		if isRawJSONNull(raw) {
			item.StartsAt = nil
		} else {
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return false, errors.New("รูปแบบเวลาเริ่มแสดง (starts_at) ไม่ถูกต้อง")
			}
			parsed, parseErr := parseOptionalTime(&v)
			if parseErr != nil {
				return false, errors.New("รูปแบบเวลาเริ่มแสดง (starts_at) ไม่ถูกต้อง")
			}
			item.StartsAt = parsed
		}
	}
	if raw, ok := fields["expires_at"]; ok {
		if isRawJSONNull(raw) {
			item.ExpiresAt = nil
		} else {
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return false, errors.New("รูปแบบวันหมดอายุ (expires_at) ไม่ถูกต้อง")
			}
			parsed, parseErr := parseOptionalTime(&v)
			if parseErr != nil {
				return false, errors.New("รูปแบบวันหมดอายุ (expires_at) ไม่ถูกต้อง")
			}
			item.ExpiresAt = parsed
		}
	}

	if item.StartsAt != nil && item.ExpiresAt != nil && !item.ExpiresAt.After(*item.StartsAt) {
		return false, errors.New("เวลาหมดอายุต้องอยู่หลังเวลาเริ่มแสดง")
	}
	if strings.TrimSpace(item.Title) == "" && strings.TrimSpace(item.Message) == "" && len(parseAnnouncementImageList(item.Images)) == 0 {
		return false, errors.New("กรุณาใส่หัวข้อ ข้อความ หรือแนบรูปภาพอย่างน้อย 1 อย่าง")
	}
	return imagesProvided, nil
}

// PatchAnnouncement performs a true partial update: omitted JSON fields are preserved unchanged.
func PatchAnnouncement(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสประกาศไม่ถูกต้อง"})
		return
	}
	rawBody, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ไม่สามารถอ่านข้อมูลประกาศได้"})
		return
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(rawBody, &fields); err != nil || fields == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ข้อมูลประกาศไม่ถูกต้อง"})
		return
	}

	var item models.Announcement
	if err := config.DB.First(&item, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบประกาศที่ต้องการแก้ไข"})
		return
	}
	beforeTitle := item.Title
	beforeActive := item.IsActive
	beforeLevel := item.Level
	oldImages := parseAnnouncementImageList(item.Images)

	imagesProvided, patchErr := applyAnnouncementPatch(&item, fields)
	if patchErr != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": patchErr.Error()})
		return
	}

	if err := config.DB.Save(&item).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกประกาศได้"})
		return
	}

	if imagesProvided && len(oldImages) > 0 {
		newSet := make(map[string]struct{})
		for _, u := range parseAnnouncementImageList(item.Images) {
			newSet[u] = struct{}{}
		}
		removed := make([]string, 0)
		for _, oldU := range oldImages {
			if _, kept := newSet[oldU]; !kept {
				removed = append(removed, oldU)
			}
		}
		if len(removed) > 0 {
			cleanupUnreferencedAnnouncementImages(removed)
		}
	}

	normalizeAnnouncementRecord(&item)
	annTitle := item.Title
	if annTitle == "" {
		annTitle = fmt.Sprintf("ประกาศ #%d", item.ID)
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "announcement_update",
		ActionLabel: "แก้ไขประกาศหน้าเว็บ",
		EntityType:  "announcement",
		EntityID:    item.ID,
		BadgeText:   "ประกาศ",
		TargetTitle: annTitle,
		Summary:     fmt.Sprintf("อัปเดตบางส่วนประกาศ \"%s\" (สถานะ: %v, รูปแนบ %d รูป)", annTitle, item.IsActive, len(parseAnnouncementImageList(item.Images))),
		Before:      gin.H{"id": item.ID, "title": beforeTitle, "level": beforeLevel, "is_active": beforeActive},
		After:       gin.H{"id": item.ID, "title": item.Title, "level": item.Level, "is_active": item.IsActive, "images_count": len(parseAnnouncementImageList(item.Images))},
	})
	c.JSON(http.StatusOK, item)
}

func DeleteAnnouncement(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รหัสประกาศไม่ถูกต้อง"})
		return
	}

	var item models.Announcement
	if err := config.DB.First(&item, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบประกาศที่ต้องการลบ"})
		return
	}
	candidateImages := parseAnnouncementImageList(item.Images)

	res := config.DB.Delete(&models.Announcement{}, id)
	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถลบประกาศได้"})
		return
	}
	if res.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบประกาศที่ต้องการลบ"})
		return
	}

	cleanupUnreferencedAnnouncementImages(candidateImages)
	annTitle := item.Title
	if annTitle == "" {
		annTitle = fmt.Sprintf("ประกาศ #%d", item.ID)
	}
	RecordAuditLog(c, AuditEntry{
		ActionType:  "announcement_delete",
		ActionLabel: "ลบประกาศหน้าเว็บ",
		EntityType:  "announcement",
		EntityID:    item.ID,
		BadgeText:   "ประกาศ",
		TargetTitle: annTitle,
		Summary:     fmt.Sprintf("ลบประกาศ \"%s\"", annTitle),
		Before:      gin.H{"id": item.ID, "title": item.Title, "level": item.Level},
		After:       nil,
	})
	c.JSON(http.StatusOK, gin.H{"message": "ลบประกาศเรียบร้อยแล้ว", "id": id})
}
