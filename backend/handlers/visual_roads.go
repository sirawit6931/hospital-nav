package handlers

import (
	"errors"
	"math"
	"reflect"
	"regexp"
	"strings"
)

type RoadOverride struct {
	Coordinates [][]float64 `json:"coordinates,omitempty"`
	Width       *float64    `json:"width,omitempty"`
	Name        *string     `json:"name,omitempty"`
	RoadType    string      `json:"road_type,omitempty"`
	Color       string      `json:"color,omitempty"`
	CasingColor string      `json:"casing_color,omitempty"`
}

type CustomRoad struct {
	ID string `json:"id"`
	RoadOverride
}

var roadColor = regexp.MustCompile("^#[0-9a-fA-F]{6}$")
var baseRoadID = regexp.MustCompile("^road-[0-9]+$")

func validateVisualRoads(p Map3DOverridesPayload) error {
	invalid := errors.New("ข้อมูลถนนไม่ถูกต้อง โปรดตรวจรหัส พิกัด ความกว้าง สี และประเภทถนน")
	valid := func(r RoadOverride, custom bool) bool {
		switch r.RoadType {
		case "", "internal", "main", "walkway":
		default:
			return false
		}
		for _, color := range []string{r.Color, r.CasingColor} {
			if color != "" && !roadColor.MatchString(color) {
				return false
			}
		}
		if custom && (r.Width == nil || r.Coordinates == nil) {
			return false
		}
		if r.Width != nil && (!(*r.Width > 0) || math.IsInf(*r.Width, 0)) {
			return false
		}
		if r.Coordinates == nil {
			return true
		}
		distinct := false
		for _, c := range r.Coordinates {
			if len(c) != 2 || !(math.Abs(c[0]) <= 180 && math.Abs(c[1]) <= 90) {
				return false
			}
			if c[0] != r.Coordinates[0][0] || c[1] != r.Coordinates[0][1] {
				distinct = true
			}
		}
		return distinct
	}
	seen := make(map[string]bool)
	for _, id := range p.HiddenRoadIDs {
		if !baseRoadID.MatchString(id) || seen[id] {
			return invalid
		}
		seen[id] = true
	}
	for id, r := range p.RoadOverrides {
		if !baseRoadID.MatchString(id) || !valid(r, false) {
			return invalid
		}
	}
	for _, r := range p.CustomRoads {
		if strings.TrimSpace(r.ID) == "" || baseRoadID.MatchString(r.ID) || seen[r.ID] || !valid(r.RoadOverride, true) {
			return invalid
		}
		seen[r.ID] = true
	}
	return nil
}

func preserveMissingRoads(next *Map3DOverridesPayload, previous Map3DOverridesPayload) {
	if next.HiddenRoadIDs == nil {
		next.HiddenRoadIDs = previous.HiddenRoadIDs
	}
	if next.RoadOverrides == nil {
		next.RoadOverrides = previous.RoadOverrides
	}
	if next.CustomRoads == nil {
		next.CustomRoads = previous.CustomRoads
	}
}

// Exclude road fields when deciding whether to run the existing building sync.
func onlyVisualRoadsChanged(a, b Map3DOverridesPayload) bool {
	if countRoadChanges(a, b) == 0 {
		return false
	}
	a.HiddenRoadIDs, a.RoadOverrides, a.CustomRoads = b.HiddenRoadIDs, b.RoadOverrides, b.CustomRoads
	return computeMap3DRevision(a) == computeMap3DRevision(b)
}

// Count each changed road once, even if it was both reshaped and hidden.
func countRoadChanges(a, b Map3DOverridesPayload) int {
	type item struct {
		Edit   *RoadOverride
		Hidden bool
	}
	index := func(p Map3DOverridesPayload) map[string]item {
		m := make(map[string]item)
		for id, r := range p.RoadOverrides {
			m[id] = item{Edit: &r}
		}
		for _, r := range p.CustomRoads {
			m[r.ID] = item{Edit: &r.RoadOverride}
		}
		for _, id := range p.HiddenRoadIDs {
			v := m[id]
			v.Hidden = true
			m[id] = v
		}
		return m
	}
	left, right := index(a), index(b)
	count := 0
	for id, r := range left {
		if !reflect.DeepEqual(r, right[id]) {
			count++
		}
		delete(right, id)
	}
	return count + len(right)
}
