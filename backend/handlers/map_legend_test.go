package handlers

import (
	"encoding/json"
	"testing"

	"hospital-nav-backend/models"
)

func boolPtr(v bool) *bool {
	return &v
}

func TestParseMapLegendSavePayload(t *testing.T) {
	t.Run("wrapped object payload", func(t *testing.T) {
		raw := []byte(`{"items":[{"label_th":"ฉุกเฉิน / OPD","label_en":"Emergency / OPD","color":"#a61b29","is_visible":true}]}`)
		items, err := parseMapLegendSavePayload(raw)
		if err != nil {
			t.Fatalf("expected no error, got %v", err)
		}
		if len(items) != 1 || items[0].LabelTh != "ฉุกเฉิน / OPD" {
			t.Fatalf("unexpected parsed items: %+v", items)
		}
	})

	t.Run("bare array payload", func(t *testing.T) {
		raw := []byte(`[{"label_th":"ศูนย์หัวใจ","color":"#4A83B4","is_visible":false}]`)
		items, err := parseMapLegendSavePayload(raw)
		if err != nil {
			t.Fatalf("expected no error, got %v", err)
		}
		if len(items) != 1 || items[0].IsVisible == nil || *items[0].IsVisible {
			t.Fatalf("unexpected parsed bare array items: %+v", items)
		}
	})

	t.Run("empty list is allowed", func(t *testing.T) {
		raw := []byte(`{"items":[]}`)
		items, err := parseMapLegendSavePayload(raw)
		if err != nil {
			t.Fatalf("expected no error for empty items list, got %v", err)
		}
		if len(items) != 0 {
			t.Fatalf("expected 0 items, got %d", len(items))
		}
	})

	t.Run("missing items key rejected", func(t *testing.T) {
		if _, err := parseMapLegendSavePayload([]byte(`{}`)); err == nil {
			t.Fatal("expected error when items field is missing")
		}
	})

	t.Run("empty body rejected", func(t *testing.T) {
		if _, err := parseMapLegendSavePayload([]byte("   ")); err == nil {
			t.Fatal("expected error for empty payload")
		}
	})
}

func TestValidateAndNormalizeMapLegendItems(t *testing.T) {
	t.Run("valid items normalized and ordered", func(t *testing.T) {
		inputs := []mapLegendItemInput{
			{LabelTh: "  ฉุกเฉิน / OPD  ", LabelEn: " Emergency / OPD ", Color: "#a61b29", IsVisible: boolPtr(true)},
			{LabelTh: "อาคารบริการและสนับสนุน", LabelEn: "", Color: " #6d4c41 ", IsVisible: boolPtr(false)},
			{LabelTh: "ศูนย์หัวใจเพื่อแผ่นดิน", Color: "#4A83B4"},
		}

		got, err := validateAndNormalizeMapLegendItems(inputs)
		if err != nil {
			t.Fatalf("expected valid items, got error: %v", err)
		}
		if len(got) != 3 {
			t.Fatalf("expected 3 items, got %d", len(got))
		}

		if got[0].LabelTh != "ฉุกเฉิน / OPD" || got[0].LabelEn != "Emergency / OPD" || got[0].Color != "#A61B29" || got[0].SortOrder != 1 || !got[0].IsVisible {
			t.Fatalf("unexpected item[0]: %+v", got[0])
		}
		if got[1].Color != "#6D4C41" || got[1].SortOrder != 2 || got[1].IsVisible {
			t.Fatalf("unexpected item[1]: %+v", got[1])
		}
		if got[2].SortOrder != 3 || !got[2].IsVisible {
			t.Fatalf("expected default is_visible=true and sort_order=3, got %+v", got[2])
		}
	})

	t.Run("rejects empty Thai label", func(t *testing.T) {
		_, err := validateAndNormalizeMapLegendItems([]mapLegendItemInput{
			{LabelTh: "   ", Color: "#A61B29"},
		})
		if err == nil {
			t.Fatal("expected error for empty Thai label")
		}
	})

	t.Run("rejects invalid hex colors", func(t *testing.T) {
		badColors := []string{"", "#FFF", "A61B29", "#GGGGGG", "red", "#1234567"}
		for _, color := range badColors {
			_, err := validateAndNormalizeMapLegendItems([]mapLegendItemInput{
				{LabelTh: "ทดสอบ", Color: color},
			})
			if err == nil {
				t.Errorf("expected error for invalid hex color %q", color)
			}
		}
	})
}

func TestMapLegendItemJSONSerialization(t *testing.T) {
	item := models.MapLegendItem{
		ID:        7,
		LabelTh:   "ฉุกเฉิน / OPD",
		LabelEn:   "Emergency / OPD",
		Color:     "#A61B29",
		SortOrder: 1,
		IsVisible: true,
	}

	raw, err := json.Marshal(item)
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}

	if decoded["label_th"] != "ฉุกเฉิน / OPD" {
		t.Fatalf("unexpected label_th: %v", decoded["label_th"])
	}
	if decoded["label_en"] != "Emergency / OPD" {
		t.Fatalf("unexpected label_en: %v", decoded["label_en"])
	}
	if decoded["color"] != "#A61B29" {
		t.Fatalf("unexpected color: %v", decoded["color"])
	}
	if decoded["is_visible"] != true {
		t.Fatalf("unexpected is_visible: %v", decoded["is_visible"])
	}
}
