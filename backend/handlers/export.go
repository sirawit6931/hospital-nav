package handlers

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

// collectAllMap3DVersionPayloads reads every versioned 3D override JSON file inside dir
// (e.g. data/map3d/custom_3d_overrides_v20.json -> key "v20"). Always returns a non-nil map.
func collectAllMap3DVersionPayloads(dir string) map[string]Map3DOverridesPayload {
	result := make(map[string]Map3DOverridesPayload)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return result
	}

	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasPrefix(name, "custom_3d_overrides_v") || !strings.HasSuffix(name, ".json") {
			continue
		}
		versionKey := strings.TrimSuffix(strings.TrimPrefix(name, "custom_3d_overrides_"), ".json")
		if versionKey == "" {
			continue
		}
		raw, readErr := os.ReadFile(filepath.Join(dir, name))
		if readErr != nil || len(raw) == 0 {
			continue
		}
		var payload Map3DOverridesPayload
		if unmarshalErr := json.Unmarshal(raw, &payload); unmarshalErr != nil {
			continue
		}
		if payload.Overrides == nil {
			payload.Overrides = map[string]Building3DOverride{}
		}
		if payload.CustomParts == nil {
			payload.CustomParts = []Custom3DPart{}
		}
		result[versionKey] = payload
	}
	return result
}

// collectReferencedUploadFilenames returns a sorted, deduplicated list of filenames inside
// uploads/ that are currently referenced by map_nodes or announcements.
func collectReferencedUploadFilenames(nodes []models.MapNode, announcements []models.Announcement) []string {
	seen := make(map[string]struct{})
	addURL := func(raw string) {
		u := strings.TrimSpace(raw)
		if !strings.HasPrefix(u, "/uploads/") {
			return
		}
		name := strings.TrimPrefix(u, "/uploads/")
		if name == "" || strings.Contains(name, "/") || strings.Contains(name, "\\") || strings.Contains(name, "..") {
			return
		}
		seen[name] = struct{}{}
	}

	for _, n := range nodes {
		addURL(n.ImageURL)
		for _, u := range parseNodeImageURLs(n.ImageURLs) {
			addURL(u)
		}
	}
	for _, a := range announcements {
		for _, u := range parseAnnouncementImageList(a.Images) {
			addURL(u)
		}
	}

	out := make([]string, 0, len(seen))
	for name := range seen {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

// ExportAllBackup returns a complete JSON backup of all hospital navigation tables,
// versioned 3D model overrides, and the inventory of active uploaded image filenames.
func ExportAllBackup(c *gin.Context) {
	versions := make([]models.MapVersion, 0)
	nodes := make([]models.MapNode, 0)
	edges := make([]models.MapEdge, 0)
	categories := make([]models.Category, 0)
	departments := make([]models.Department, 0)
	servicePoints := make([]models.ServicePoint, 0)
	announcements := make([]models.Announcement, 0)
	surveyTracks := make([]models.SurveyTrack, 0)
	quickMenus := make([]models.QuickMenuButton, 0)

	if err := config.DB.Order("id ASC").Find(&versions).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล map_versions ได้"})
		return
	}
	if err := config.DB.Order("id ASC").Find(&nodes).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล map_nodes ได้"})
		return
	}
	if err := config.DB.Order("id ASC").Find(&edges).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล map_edges ได้"})
		return
	}
	if err := config.DB.Order("sort_order ASC, id ASC").Find(&categories).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล categories ได้"})
		return
	}
	if err := config.DB.Order("id ASC").Find(&departments).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล departments ได้"})
		return
	}
	if err := config.DB.Order("id ASC").Find(&servicePoints).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล service_points ได้"})
		return
	}
	if err := config.DB.Order("id ASC").Find(&announcements).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล announcements ได้"})
		return
	}
	if err := config.DB.Order("id ASC").Find(&surveyTracks).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล survey_tracks ได้"})
		return
	}
	if config.DB.Migrator().HasTable(&models.QuickMenuButton{}) {
		if err := config.DB.Order("sort_order ASC, id ASC").Find(&quickMenus).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถส่งออกข้อมูล quick_menu_buttons ได้"})
			return
		}
	}

	map3D := defaultMap3DPayload()
	map3DMu.RLock()
	if raw, err := os.ReadFile(map3DOverridesFile); err == nil {
		_ = json.Unmarshal(raw, &map3D)
	}
	map3DVersions := collectAllMap3DVersionPayloads(map3DOverridesDir)
	map3DMu.RUnlock()

	referencedUploadFiles := collectReferencedUploadFilenames(nodes, announcements)

	c.JSON(http.StatusOK, gin.H{
		"exported_at":             time.Now().Format(time.RFC3339),
		"hospital":                "โรงพยาบาลสกลนคร (Sakon Nakhon Hospital)",
		"map_versions":            versions,
		"map_nodes":               nodes,
		"map_edges":               edges,
		"categories":              categories,
		"departments":             departments,
		"service_points":          servicePoints,
		"announcements":           announcements,
		"survey_tracks":           surveyTracks,
		"quick_menus":             quickMenus,
		"map_3d_overrides":        map3D,
		"map_3d_versions":         map3DVersions,
		"referenced_upload_files": referencedUploadFiles,
	})
}
