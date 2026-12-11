package handlers

import (
	"encoding/json"
	"testing"

	"hospital-nav-backend/models"
)

func TestBackupPayloadJSONSerializationIncludesMapLegendItems(t *testing.T) {
	payload := BackupPayload{
		SchemaVersion: currentBackupSchemaVersion,
		ExportedAt:    "2026-12-11T14:00:00+07:00",
		Hospital:      "โรงพยาบาลสกลนคร (Sakon Nakhon Hospital)",
		MapVersions:   []models.MapVersion{{ID: 1, Name: "Live", IsLive: true}},
		MapNodes: []models.MapNode{
			{ID: 10, VersionID: 1, Name: "อาคารอุบัติเหตุฉุกเฉิน", IsBuilding: true, IsActive: true, Lat: 17.1638, Lng: 104.1585, ImageURLs: models.JSONB("[]")},
		},
		MapEdges:      []models.MapEdge{},
		Categories:    []models.Category{{ID: 1, Name: "ฉุกเฉิน", Slug: "er", ColorHex: "#DC2626", BadgeBg: "#FEE2E2"}},
		Departments:   []models.Department{},
		ServicePoints: []models.ServicePoint{},
		Announcements: []models.Announcement{},
		SurveyTracks:  []models.SurveyTrack{},
		MapLegendItems: []models.MapLegendItem{
			{ID: 1, LabelTh: "ฉุกเฉิน / OPD", LabelEn: "Emergency / OPD", Color: "#A61B29", SortOrder: 1, IsVisible: true},
			{ID: 2, LabelTh: "ศูนย์หัวใจ", LabelEn: "Heart Center", Color: "#4A83B4", SortOrder: 2, IsVisible: true},
		},
		QuickMenus: []models.QuickMenuButton{
			{ID: 1, Label: "ฉุกเฉิน", Icon: "Siren", IconColor: "#DC2626", BuildingIDs: models.JSONB("[10]"), SortOrder: 1, IsActive: true},
		},
		Map3DOverrides:        defaultMap3DPayload(),
		Map3DVersions:         map[string]Map3DOverridesPayload{},
		ReferencedUploadFiles: []string{},
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("expected BackupPayload to marshal cleanly, got error: %v", err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("failed to unmarshal serialized backup: %v", err)
	}

	if gotVersion, ok := decoded["schema_version"].(float64); !ok || int(gotVersion) != currentBackupSchemaVersion {
		t.Fatalf("expected schema_version=%d, got %v", currentBackupSchemaVersion, decoded["schema_version"])
	}
	if decoded["exported_at"] != "2026-12-11T14:00:00+07:00" {
		t.Fatalf("unexpected exported_at: %v", decoded["exported_at"])
	}

	legendList, ok := decoded["map_legend_items"].([]any)
	if !ok || len(legendList) != 2 {
		t.Fatalf("expected 2 map_legend_items in serialized JSON, got %#v", decoded["map_legend_items"])
	}
	firstLegend, ok := legendList[0].(map[string]any)
	if !ok || firstLegend["label_th"] != "ฉุกเฉิน / OPD" || firstLegend["color"] != "#A61B29" {
		t.Fatalf("unexpected first map_legend_item: %#v", legendList[0])
	}

	quickMenus, ok := decoded["quick_menus"].([]any)
	if !ok || len(quickMenus) != 1 {
		t.Fatalf("expected 1 quick_menus item, got %#v", decoded["quick_menus"])
	}
}

func TestParseAndValidateBackupRestorePayload(t *testing.T) {
	t.Run("valid full backup including map_legend_items and quick_menus", func(t *testing.T) {
		raw := []byte(`{
			"schema_version": 2,
			"exported_at": "2026-12-11T14:00:00+07:00",
			"map_versions": [{"id": 1, "name": "Live", "is_live": true}],
			"map_nodes": [{"id": 1, "version_id": 1, "name": "อาคารหลัก", "lat": 17.1638, "lng": 104.1585, "image_urls": []}],
			"map_edges": [],
			"categories": [{"id": 1, "name": "ทั่วไป", "slug": "general"}],
			"departments": [],
			"service_points": [],
			"announcements": [],
			"survey_tracks": [],
			"map_legend_items": [{"id": 1, "label_th": "ฉุกเฉิน", "color": "#A61B29", "sort_order": 1, "is_visible": true}],
			"quick_menus": [{"id": 1, "label": "ฉุกเฉิน", "building_ids": [1], "sort_order": 1, "is_active": true}],
			"map_3d_overrides": {"overrides": {}, "custom_parts": []},
			"map_3d_versions": {"v1": {"overrides": {}, "custom_parts": []}}
		}`)

		parsed, err := parseAndValidateBackupRestorePayload(raw)
		if err != nil {
			t.Fatalf("expected valid full backup to pass, got error: %v", err)
		}
		if !parsed.HasMapVersions || len(parsed.MapVersions) != 1 {
			t.Fatalf("expected 1 map_version, got has=%v len=%d", parsed.HasMapVersions, len(parsed.MapVersions))
		}
		if !parsed.HasMapLegendItems || len(parsed.MapLegendItems) != 1 {
			t.Fatalf("expected 1 map_legend_item, got has=%v len=%d", parsed.HasMapLegendItems, len(parsed.MapLegendItems))
		}
		if !parsed.HasQuickMenus || len(parsed.QuickMenus) != 1 {
			t.Fatalf("expected 1 quick_menu, got has=%v len=%d", parsed.HasQuickMenus, len(parsed.QuickMenus))
		}
		if !parsed.HasMap3DOverrides || !parsed.HasMap3DVersions {
			t.Fatalf("expected 3D overrides and versions to be parsed")
		}
	})

	t.Run("legacy backup missing optional newer keys succeeds", func(t *testing.T) {
		raw := []byte(`{
			"exported_at": "2026-01-10T09:00:00+07:00",
			"map_nodes": [{"id": 5, "version_id": 99, "name": "ตึกเก่า", "lat": 17.1635, "lng": 104.1581}],
			"map_edges": [],
			"categories": [],
			"departments": [],
			"service_points": [],
			"announcements": [],
			"survey_tracks": []
		}`)

		parsed, err := parseAndValidateBackupRestorePayload(raw)
		if err != nil {
			t.Fatalf("expected legacy backup without optional keys to pass, got error: %v", err)
		}
		if parsed.HasMapLegendItems {
			t.Fatalf("expected HasMapLegendItems=false for legacy backup")
		}
		if parsed.HasQuickMenus {
			t.Fatalf("expected HasQuickMenus=false for legacy backup")
		}
		if parsed.HasMapVersions {
			t.Fatalf("expected HasMapVersions=false for legacy backup")
		}
		if len(parsed.MapNodes) != 1 || parsed.MapNodes[0].ID != 5 {
			t.Fatalf("unexpected parsed map_nodes: %+v", parsed.MapNodes)
		}
	})

	t.Run("rejects empty body and empty json object", func(t *testing.T) {
		if _, err := parseAndValidateBackupRestorePayload([]byte("   ")); err == nil {
			t.Fatal("expected error for empty payload")
		}
		if _, err := parseAndValidateBackupRestorePayload([]byte("{}")); err == nil {
			t.Fatal("expected error for empty JSON object")
		}
	})

	t.Run("rejects malformed json and non-object root", func(t *testing.T) {
		if _, err := parseAndValidateBackupRestorePayload([]byte(`{"map_nodes": [`)); err == nil {
			t.Fatal("expected error for malformed JSON")
		}
		if _, err := parseAndValidateBackupRestorePayload([]byte(`[]`)); err == nil {
			t.Fatal("expected error for array root")
		}
	})

	t.Run("rejects missing required collection or non-array collection", func(t *testing.T) {
		missingNodes := []byte(`{
			"map_edges": [],
			"categories": [],
			"departments": [],
			"service_points": [],
			"announcements": [],
			"survey_tracks": []
		}`)
		if _, err := parseAndValidateBackupRestorePayload(missingNodes); err == nil {
			t.Fatal("expected error when map_nodes is missing")
		}

		invalidNodesType := []byte(`{
			"map_nodes": {"id": 1},
			"map_edges": [],
			"categories": [],
			"departments": [],
			"service_points": [],
			"announcements": [],
			"survey_tracks": []
		}`)
		if _, err := parseAndValidateBackupRestorePayload(invalidNodesType); err == nil {
			t.Fatal("expected error when map_nodes is not an array")
		}
	})

	t.Run("rejects out-of-range node coordinates and unsafe map_3d_versions key", func(t *testing.T) {
		badCoords := []byte(`{
			"map_nodes": [{"id": 1, "name": "Bad", "lat": 999, "lng": 104.15}],
			"map_edges": [],
			"categories": [],
			"departments": [],
			"service_points": [],
			"announcements": [],
			"survey_tracks": []
		}`)
		if _, err := parseAndValidateBackupRestorePayload(badCoords); err == nil {
			t.Fatal("expected error for invalid lat/lng coordinates")
		}

		badVersionKey := []byte(`{
			"map_nodes": [],
			"map_edges": [],
			"categories": [],
			"departments": [],
			"service_points": [],
			"announcements": [],
			"survey_tracks": [],
			"map_3d_versions": {"../evil": {"overrides": {}, "custom_parts": []}}
		}`)
		if _, err := parseAndValidateBackupRestorePayload(badVersionKey); err == nil {
			t.Fatal("expected error for unsafe map_3d_versions key")
		}
	})
}
