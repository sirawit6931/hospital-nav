package middleware

import (
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

const (
	AdminSessionCookieName      = "admin_session"
	AdminSessionSlidingDuration = 60 * time.Minute
	AdminSessionRenewThreshold  = 30 * time.Minute
)

// ShouldRenewAdminSession returns true when an active session has less than
// AdminSessionRenewThreshold remaining before expiration, avoiding DB writes on every request.
func ShouldRenewAdminSession(now, expiresAt time.Time) bool {
	if !expiresAt.After(now) {
		return false
	}
	return expiresAt.Sub(now) < AdminSessionRenewThreshold
}

// IsSecureRequest detects whether the client connected over HTTPS (directly or via reverse proxy / Cloudflare Tunnel).
func IsSecureRequest(c *gin.Context) bool {
	if c.Request.TLS != nil {
		return true
	}
	if strings.EqualFold(strings.TrimSpace(c.GetHeader("X-Forwarded-Proto")), "https") {
		return true
	}
	origin := strings.ToLower(strings.TrimSpace(c.GetHeader("Origin")))
	return strings.HasPrefix(origin, "https://")
}

// ClearAdminCookie expires the admin_session cookie immediately.
func ClearAdminCookie(c *gin.Context) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     AdminSessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   IsSecureRequest(c),
		SameSite: http.SameSiteLaxMode,
	})
}

// HasValidAdminSession checks whether the request carries an active, non-revoked
// admin_session cookie (or has already been authenticated by AdminAuthMiddleware)
// without aborting the request or modifying response headers.
func HasValidAdminSession(c *gin.Context) bool {
	if c == nil || config.DB == nil {
		return false
	}
	if adminID, exists := c.Get("admin_id"); exists {
		if id, ok := adminID.(uint); ok && id > 0 {
			return true
		}
	}

	tokenString, err := c.Cookie(AdminSessionCookieName)
	tokenString = strings.TrimSpace(tokenString)
	if err != nil || tokenString == "" {
		return false
	}

	secret := os.Getenv("JWT_SECRET")
	if secret == "" {
		return false
	}

	token, parseErr := jwt.Parse(tokenString, func(token *jwt.Token) (any, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
		}
		return []byte(secret), nil
	})
	if parseErr != nil || token == nil || !token.Valid {
		return false
	}

	claims, ok := token.Claims.(jwt.MapClaims)
	if !ok {
		return false
	}

	sid, _ := claims["sid"].(string)
	sid = strings.TrimSpace(sid)
	if sid == "" {
		return false
	}

	var session models.AdminSession
	if err := config.DB.Select("id, revoked, expires_at").Where("id = ?", sid).First(&session).Error; err != nil {
		return false
	}
	if session.Revoked || time.Now().After(session.ExpiresAt) {
		return false
	}
	return true
}

// AdminAuthMiddleware validates the JWT stored in the HttpOnly `admin_session` cookie
// and checks server-side session revocation in the `admin_sessions` table.
func AdminAuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		tokenString, err := c.Cookie(AdminSessionCookieName)
		tokenString = strings.TrimSpace(tokenString)
		if err != nil || tokenString == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "กรุณาเข้าสู่ระบบผู้ดูแลก่อนใช้งาน",
			})
			return
		}

		secret := os.Getenv("JWT_SECRET")
		if secret == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "JWT secret is not configured",
			})
			return
		}

		token, parseErr := jwt.Parse(tokenString, func(token *jwt.Token) (any, error) {
			if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
			}
			return []byte(secret), nil
		})
		if parseErr != nil || !token.Valid {
			ClearAdminCookie(c)
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่",
			})
			return
		}

		claims, ok := token.Claims.(jwt.MapClaims)
		if !ok {
			ClearAdminCookie(c)
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "ข้อมูลยืนยันตัวตนไม่ถูกต้อง",
			})
			return
		}

		sid, _ := claims["sid"].(string)
		sid = strings.TrimSpace(sid)
		if sid == "" {
			ClearAdminCookie(c)
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "เซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่",
			})
			return
		}

		now := time.Now()
		var session models.AdminSession
		if err := config.DB.Where("id = ?", sid).First(&session).Error; err != nil || session.Revoked || now.After(session.ExpiresAt) {
			ClearAdminCookie(c)
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "เซสชันถูกยกเลิกหรือหมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่",
			})
			return
		}

		// Sliding session renewal: only write DB & refresh cookie when < 30 min remain
		if ShouldRenewAdminSession(now, session.ExpiresAt) {
			nextExpiry := now.Add(AdminSessionSlidingDuration)
			if err := config.DB.Model(&models.AdminSession{}).
				Where("id = ?", session.ID).
				Updates(map[string]any{
					"expires_at": nextExpiry,
					"updated_at": now,
				}).Error; err == nil {
				usernameStr, _ := claims["username"].(string)
				refreshedClaims := jwt.MapClaims{
					"sid":         session.ID,
					"admin_id":    session.AdminID,
					"username":    usernameStr,
					"remember_me": session.RememberMe,
					"iat":         now.Unix(),
					"exp":         nextExpiry.Unix(),
				}
				if refreshedToken, signErr := jwt.NewWithClaims(jwt.SigningMethodHS256, refreshedClaims).SignedString([]byte(secret)); signErr == nil {
					cookie := &http.Cookie{
						Name:     AdminSessionCookieName,
						Value:    refreshedToken,
						Path:     "/",
						HttpOnly: true,
						Secure:   IsSecureRequest(c),
						SameSite: http.SameSiteLaxMode,
					}
					if session.RememberMe {
						cookie.MaxAge = int(time.Until(nextExpiry).Seconds())
						cookie.Expires = nextExpiry
					}
					http.SetCookie(c.Writer, cookie)
				}
			}
		}

		c.Set("session_id", session.ID)
		c.Set("remember_me", session.RememberMe)
		c.Set("admin_id", session.AdminID)
		if username, exists := claims["username"]; exists {
			c.Set("username", username)
		}

		c.Next()
	}
}
