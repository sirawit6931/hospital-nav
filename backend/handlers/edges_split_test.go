package handlers

import (
	"bytes"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"hospital-nav-backend/models"
)

func TestProjectPointOntoSegment_MidpointAndClamping(t *testing.T) {
	aLat, aLng := 17.163000, 104.157000
	bLat, bLng := 17.163000, 104.159000

	// Click slightly north of the exact midpoint -> projects cleanly onto the line at midpoint
	pLat, pLng := projectPointOntoSegment(17.163500, 104.158000, aLat, aLng, bLat, bLng)
	if math.Abs(pLat-17.163000) > 1e-6 || math.Abs(pLng-104.158000) > 1e-6 {
		t.Fatalf("expected midpoint (17.163000, 104.158000), got (%.7f, %.7f)", pLat, pLng)
	}

	// Click far past endpoint A -> clamped to t = 0.02
	cLatA, cLngA := projectPointOntoSegment(17.163000, 104.155000, aLat, aLng, bLat, bLng)
	expectedLngA := aLng + 0.02*(bLng-aLng)
	if math.Abs(cLatA-aLat) > 1e-6 || math.Abs(cLngA-expectedLngA) > 1e-6 {
		t.Fatalf("expected clamped near A (%.7f, %.7f), got (%.7f, %.7f)", aLat, expectedLngA, cLatA, cLngA)
	}

	// Click far past endpoint B -> clamped to t = 0.98
	cLatB, cLngB := projectPointOntoSegment(17.163000, 104.165000, aLat, aLng, bLat, bLng)
	expectedLngB := aLng + 0.98*(bLng-aLng)
	if math.Abs(cLatB-bLat) > 1e-6 || math.Abs(cLngB-expectedLngB) > 1e-6 {
		t.Fatalf("expected clamped near B (%.7f, %.7f), got (%.7f, %.7f)", bLat, expectedLngB, cLatB, cLngB)
	}

	// Degenerate zero-length segment -> returns segment midpoint safely without NaN
	dLat, dLng := projectPointOntoSegment(17.1640, 104.1580, aLat, aLng, aLat, aLng)
	if math.IsNaN(dLat) || math.IsNaN(dLng) || math.Abs(dLat-aLat) > 1e-6 || math.Abs(dLng-aLng) > 1e-6 {
		t.Fatalf("expected degenerate fallback (%.7f, %.7f), got (%.7f, %.7f)", aLat, aLng, dLat, dLng)
	}
}

func TestCopySplitEdgeMetadata_PreservesAllAttributesAndVersion(t *testing.T) {
	src := models.MapEdge{
		ID:                   42,
		VersionID:            7,
		FromNode:             10,
		ToNode:               20,
		DistanceM:            55.4,
		Instruction:          "  เดินตามทางมีหลังคา  ",
		IsWheelchairFriendly: false,
		IsActive:             false,
		IsCovered:            true,
		IsIndoorPassthrough:  true,
		ClosureReason:        "  ซ่อมแซมพื้น  ",
	}

	meta := copySplitEdgeMetadata(src)
	if meta.VersionID != 7 {
		t.Errorf("expected VersionID=7, got %d", meta.VersionID)
	}
	if meta.Instruction != "เดินตามทางมีหลังคา" {
		t.Errorf("expected trimmed instruction, got %q", meta.Instruction)
	}
	if meta.IsWheelchairFriendly != false {
		t.Errorf("expected IsWheelchairFriendly=false")
	}
	if meta.IsActive != false {
		t.Errorf("expected IsActive=false")
	}
	if meta.IsCovered != true {
		t.Errorf("expected IsCovered=true")
	}
	if meta.IsIndoorPassthrough != true {
		t.Errorf("expected IsIndoorPassthrough=true")
	}
	if meta.ClosureReason != "ซ่อมแซมพื้น" {
		t.Errorf("expected trimmed ClosureReason, got %q", meta.ClosureReason)
	}
}

func TestSplitEdgeHandler_ValidationRejectsBadInput(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/api/admin/edges/:id/split", SplitEdge)

	cases := []struct {
		name string
		path string
		body string
	}{
		{
			name: "invalid edge id",
			path: "/api/admin/edges/abc/split",
			body: `{"lat":17.163,"lng":104.158}`,
		},
		{
			name: "zero edge id",
			path: "/api/admin/edges/0/split",
			body: `{"lat":17.163,"lng":104.158}`,
		},
		{
			name: "missing coordinates",
			path: "/api/admin/edges/12/split",
			body: `{}`,
		},
		{
			name: "out of range coordinates",
			path: "/api/admin/edges/12/split",
			body: `{"lat":120.5,"lng":104.158}`,
		},
		{
			name: "zero-zero coordinates",
			path: "/api/admin/edges/12/split",
			body: `{"lat":0,"lng":0}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, tc.path, bytes.NewBufferString(tc.body))
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if w.Code != http.StatusBadRequest {
				t.Fatalf("expected 400 Bad Request, got %d: %s", w.Code, w.Body.String())
			}
		})
	}
}
