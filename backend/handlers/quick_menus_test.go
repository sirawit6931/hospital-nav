package handlers

import (
	"encoding/json"
	"testing"
)

func TestNormalizeBuildingIDsJSON(t *testing.T) {
	tests := []struct {
		name string
		ids  []uint
		want string
	}{
		{
			name: "nil slice produces empty JSON array",
			ids:  nil,
			want: "[]",
		},
		{
			name: "empty slice produces empty JSON array",
			ids:  []uint{},
			want: "[]",
		},
		{
			name: "zero and duplicate IDs are removed preserving order",
			ids:  []uint{0, 12, 5, 12, 0, 8, 5},
			want: "[12,5,8]",
		},
		{
			name: "all zero IDs produce empty JSON array",
			ids:  []uint{0, 0},
			want: "[]",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := normalizeBuildingIDsJSON(tc.ids)
			if string(got) != tc.want {
				t.Fatalf("normalizeBuildingIDsJSON(%v) = %q, want %q", tc.ids, string(got), tc.want)
			}
			val, err := got.Value()
			if err != nil {
				t.Fatalf("JSONB.Value() error = %v", err)
			}
			if val != tc.want {
				t.Fatalf("JSONB.Value() = %v, want %q", val, tc.want)
			}
		})
	}
}

func TestQuickMenuRequestUnmarshalEmptyBuildingIDs(t *testing.T) {
	t.Run("explicit empty array is non-nil so update clears building_ids to []", func(t *testing.T) {
		raw := `{"label":"ฉุกเฉิน ER","building_ids":[]}`
		var req quickMenuRequest
		if err := json.Unmarshal([]byte(raw), &req); err != nil {
			t.Fatalf("json.Unmarshal error = %v", err)
		}
		if req.BuildingIDs == nil {
			t.Fatalf("expected non-nil BuildingIDs slice when JSON contains []")
		}
		if len(req.BuildingIDs) != 0 {
			t.Fatalf("expected 0 building IDs, got %d", len(req.BuildingIDs))
		}
		normalized := normalizeBuildingIDsJSON(req.BuildingIDs)
		if string(normalized) != "[]" {
			t.Fatalf("expected normalized JSONB to be [], got %q", string(normalized))
		}
	})

	t.Run("omitted building_ids remains nil so partial update preserves existing list", func(t *testing.T) {
		raw := `{"label":"ฉุกเฉิน ER"}`
		var req quickMenuRequest
		if err := json.Unmarshal([]byte(raw), &req); err != nil {
			t.Fatalf("json.Unmarshal error = %v", err)
		}
		if req.BuildingIDs != nil {
			t.Fatalf("expected nil BuildingIDs when field is omitted, got %v", req.BuildingIDs)
		}
	})
}
