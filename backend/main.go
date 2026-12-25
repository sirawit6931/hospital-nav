package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"

	"hospital-nav-backend/config"
	"hospital-nav-backend/handlers"
	"hospital-nav-backend/keywords"
	"hospital-nav-backend/middleware"
)

func loadAllowedOrigins() map[string]bool {
	raw := strings.TrimSpace(os.Getenv("ALLOWED_ORIGINS"))
	if raw == "" {
		raw = "http://localhost:3000,http://127.0.0.1:3000"
	}
	allowed := make(map[string]bool)
	for _, part := range strings.Split(raw, ",") {
		o := strings.TrimRight(strings.TrimSpace(part), "/")
		if o != "" {
			allowed[strings.ToLower(o)] = true
		}
	}
	return allowed
}

func isAllowedOrigin(origin string, allowedOrigins map[string]bool, allowCloudflareTunnel bool) bool {
	normalized := strings.ToLower(strings.TrimRight(strings.TrimSpace(origin), "/"))
	if normalized == "" {
		return false
	}
	if allowedOrigins[normalized] {
		return true
	}

	if !allowCloudflareTunnel {
		return false
	}

	parsed, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return false
	}

	host := strings.ToLower(parsed.Hostname())
	return strings.HasSuffix(host, ".trycloudflare.com")
}

func corsMiddleware() gin.HandlerFunc {
	allowedOrigins := loadAllowedOrigins()
	allowCloudflareTunnel := strings.EqualFold(strings.TrimSpace(os.Getenv("ALLOW_CLOUDFLARE_TUNNEL")), "true")
	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" && isAllowedOrigin(origin, allowedOrigins, allowCloudflareTunnel) {
			c.Header("Access-Control-Allow-Origin", origin)
			c.Header("Vary", "Origin")
			c.Header("Access-Control-Allow-Credentials", "true")
			c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			c.Header("Access-Control-Allow-Headers", "Origin, Content-Type, Accept, Authorization, X-Allow-Live-Edit, If-Match")
		}

		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}

		c.Next()
	}
}

func healthCheckHandler(c *gin.Context) {
	if config.DB == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"status":   "error",
			"database": "not_initialized",
		})
		return
	}

	sqlDB, err := config.DB.DB()
	if err != nil {
		log.Printf("[Health] Failed to get sql.DB: %v", err)
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"status":   "error",
			"database": "disconnected",
		})
		return
	}

	if err := sqlDB.Ping(); err != nil {
		log.Printf("[Health] Database ping failed: %v", err)
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"status":   "error",
			"database": "disconnected",
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"status":   "ok",
		"database": "connected",
	})
}

func main() {
	if err := godotenv.Load(); err != nil {
		log.Println("Warning: .env file not found, falling back to system environment variables")
	}

	if err := config.ConnectDatabase(); err != nil {
		log.Fatalf("Database connection error: %v", err)
	}

	if err := config.SeedDefaultAdmin(); err != nil {
		log.Fatalf("Admin seed error: %v", err)
	}

	if err := config.SeedInitialBuildings(); err != nil {
		log.Fatalf("Initial buildings seed error: %v", err)
	}

	// Safely migrate any legacy 3D override JSON files out of public ./uploads/ into private ./data/map3d/
	if err := handlers.MigrateLegacyMap3DFiles(); err != nil {
		log.Fatalf("3D overrides migration error: %v", err)
	}

	if err := config.MigrateAndSeedAdminTables(); err != nil {
		log.Fatalf("Admin tables migration/seed error: %v", err)
	}

	shutdownCtx, stopSignals := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stopSignals()

	config.StartAuditRetentionWorker(shutdownCtx, 6*time.Hour)
	config.StartAnalyticsRetentionWorker(shutdownCtx, 24*time.Hour)

	if err := keywords.SyncAllKeywords(config.DB); err != nil {
		log.Printf("Warning: auto-keywords sync failed: %v", err)
	}

	// Ensure uploads directory exists for serving building photos.
	if err := os.MkdirAll("uploads", 0o755); err != nil {
		log.Fatalf("Failed to create uploads directory: %v", err)
	}

	// Periodically hard-delete expired announcements and clean up their unreferenced image files.
	handlers.StartAnnouncementExpiryWorker(shutdownCtx, 10*time.Minute)

	router := gin.Default()
	router.MaxMultipartMemory = 10 << 20 // 10 MB

	// Configure trusted proxies explicitly (nil by default so spoofed X-Forwarded-For headers are ignored)
	rawTrustedProxies := strings.TrimSpace(os.Getenv("TRUSTED_PROXIES"))
	if rawTrustedProxies == "" {
		if err := router.SetTrustedProxies(nil); err != nil {
			log.Printf("Warning: failed to disable trusted proxies: %v", err)
		}
	} else {
		var proxies []string
		for _, p := range strings.Split(rawTrustedProxies, ",") {
			if trimmed := strings.TrimSpace(p); trimmed != "" {
				proxies = append(proxies, trimmed)
			}
		}
		if err := router.SetTrustedProxies(proxies); err != nil {
			log.Fatalf("Invalid TRUSTED_PROXIES configuration: %v", err)
		}
	}

	router.Use(corsMiddleware())

	// Static route for uploaded building & announcement photos (unique timestamp+hex filenames).
	uploadsGroup := router.Group("/uploads")
	uploadsGroup.Use(func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
		c.Next()
	})
	uploadsGroup.Static("/", "./uploads")

	api := router.Group("/api")
	{
		// Public endpoints
		api.GET("/health", healthCheckHandler)
		api.GET("/buildings", handlers.SearchBuildings)
		api.GET("/nodes/:id", handlers.GetPublicNodeByID)
		api.GET("/walkways", handlers.GetPublicWalkways)
		api.GET("/route", handlers.GetRoute)
		api.GET("/map-3d-overrides", handlers.GetMap3DOverrides)
		api.GET("/categories", handlers.GetPublicCategories)
		api.GET("/service-points", handlers.GetPublicServicePoints)
		api.GET("/announcements", handlers.GetPublicAnnouncements)
		api.GET("/quick-menus", handlers.GetPublicQuickMenus)
		api.GET("/map-legend", handlers.GetMapLegend)
		api.POST("/analytics/event", handlers.RecordAnalyticsEvent)
		api.POST("/feedback", handlers.CreateUserFeedback)

		// Public admin authentication & logout
		api.POST("/admin/login", handlers.AdminLogin)
		api.POST("/admin/logout", handlers.AdminLogout)

		// Protected admin endpoints (HttpOnly Cookie session required)
		admin := api.Group("/admin")
		admin.Use(middleware.AdminAuthMiddleware())
		{
			// Current Admin Session (Sliding Expiration) & Password Change
			admin.GET("/me", handlers.AdminMe)
			admin.POST("/change-password", handlers.AdminChangePassword)

			// Map Versions (Live / Clone Draft / Switch Live)
			admin.GET("/map-versions", handlers.GetMapVersions)
			admin.POST("/map-versions/:id/clone", handlers.CloneMapVersion)
			admin.PUT("/map-versions/:id", handlers.UpdateMapVersion)
			admin.POST("/map-versions/:id/publish", handlers.PublishMapVersion)
			admin.POST("/map-versions/:id/clear-paths", handlers.ClearVersionPaths)
			admin.POST("/map-versions/:id/sync-buildings", handlers.SyncBuildingsFromLive)
			admin.DELETE("/map-versions/:id", handlers.DeleteMapVersion)

			// Map Nodes
			admin.GET("/nodes", handlers.GetAllNodes)
			admin.POST("/nodes", handlers.CreateNode)
			admin.PUT("/nodes/:id", handlers.UpdateNode)
			admin.PATCH("/nodes/:id/active", handlers.ToggleNodeActive)
			admin.DELETE("/nodes/:id", handlers.DeleteNode)

			// Map Edges
			admin.GET("/edges", handlers.GetAllEdges)
			admin.POST("/edges", handlers.CreateEdge)
			admin.POST("/edges/:id/split", handlers.SplitEdge)
			admin.PUT("/edges/:id", handlers.UpdateEdge)
			admin.PATCH("/edges/:id", handlers.ToggleEdgeActive)
			admin.DELETE("/edges/:id", handlers.DeleteEdge)

			// Categories CRUD
			admin.GET("/categories", handlers.GetAdminCategories)
			admin.POST("/categories", handlers.CreateCategory)
			admin.PUT("/categories/:id", handlers.UpdateCategory)
			admin.DELETE("/categories/:id", handlers.DeleteCategory)

			// Departments CRUD
			admin.GET("/departments", handlers.GetAdminDepartments)
			admin.POST("/departments", handlers.CreateDepartment)
			admin.PUT("/departments/:id", handlers.UpdateDepartment)
			admin.DELETE("/departments/:id", handlers.DeleteDepartment)

			// Service Points CRUD
			admin.GET("/service-points", handlers.GetAdminServicePoints)
			admin.POST("/service-points", handlers.CreateServicePoint)
			admin.PUT("/service-points/:id", handlers.UpdateServicePoint)
			admin.DELETE("/service-points/:id", handlers.DeleteServicePoint)

			// Announcements CRUD + Image Upload
			admin.GET("/announcements", handlers.GetAdminAnnouncements)
			admin.POST("/announcements", handlers.CreateAnnouncement)
			admin.PUT("/announcements/:id", handlers.UpdateAnnouncement)
			admin.PATCH("/announcements/:id", handlers.PatchAnnouncement)
			admin.DELETE("/announcements/:id", handlers.DeleteAnnouncement)
			admin.POST("/announcements/upload", handlers.UploadImage)

			// Quick Menu Buttons CRUD
			admin.GET("/quick-menus", handlers.GetAdminQuickMenus)
			admin.POST("/quick-menus", handlers.CreateQuickMenu)
			admin.PUT("/quick-menus/:id", handlers.UpdateQuickMenu)
			admin.DELETE("/quick-menus/:id", handlers.DeleteQuickMenu)

			// Map Color Legend
			admin.PUT("/map-legend", handlers.SaveMapLegend)

			// Survey Tracks (legacy + upgraded /survey-tracks endpoints with append, merge, split)
			admin.GET("/surveys", handlers.GetSurveys)
			admin.POST("/surveys", handlers.CreateSurvey)
			admin.DELETE("/surveys/:id", handlers.DeleteSurvey)

			admin.GET("/survey-tracks", handlers.GetSurveys)
			admin.POST("/survey-tracks", handlers.CreateSurvey)
			admin.PUT("/survey-tracks/:id", handlers.UpdateSurvey)
			admin.PUT("/survey-tracks/:id/append", handlers.AppendSurveyTrack)
			admin.POST("/survey-tracks/merge", handlers.MergeSurveyTracks)
			admin.POST("/survey-tracks/:id/split", handlers.SplitSurveyTrack)
			admin.DELETE("/survey-tracks/:id", handlers.DeleteSurvey)

			// Building Photo Upload
			admin.POST("/upload", handlers.UploadImage)

			// 3D Model Overrides & Custom Extruded Wings
			admin.PUT("/map-3d-overrides", handlers.SaveMap3DOverrides)

			// Full JSON Backup Export & Atomic Restore
			admin.GET("/export", handlers.ExportAllBackup)
			admin.POST("/backup/restore", handlers.RestoreBackup)

			// Audit Logs & Rollback
			admin.GET("/audit-logs", handlers.GetAuditLogs)
			admin.POST("/audit-logs/:id/rollback", handlers.RollbackAuditLog)

			// PDPA-Safe Analytics Dashboard & CSV Export
			admin.GET("/analytics/summary", handlers.GetAnalyticsSummary)
			admin.GET("/analytics/export", handlers.ExportAnalyticsCSV)

			// PDPA-Safe User Feedback & Issue Reports
			admin.GET("/feedback", handlers.GetAdminFeedbacks)
			admin.PATCH("/feedback/:id", handlers.UpdateAdminFeedback)
			admin.DELETE("/feedback/:id", handlers.DeleteAdminFeedback)
		}
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	serverErrCh := make(chan error, 1)
	go func() {
		log.Printf("Server listening on http://localhost:%s", port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErrCh <- err
		}
		close(serverErrCh)
	}()

	select {
	case err := <-serverErrCh:
		if err != nil {
			log.Fatalf("Server error: %v", err)
		}
	case <-shutdownCtx.Done():
		log.Println("Shutdown signal received; draining active HTTP requests...")
		drainCtx, cancelDrain := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancelDrain()
		if err := srv.Shutdown(drainCtx); err != nil {
			log.Printf("Graceful shutdown timed out or failed: %v", err)
		} else {
			log.Println("Server shut down cleanly")
		}
	}
}
