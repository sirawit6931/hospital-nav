package handlers

import (
	"encoding/json"
	"os"
	"testing"
)

func TestVisualRoadVersions(t *testing.T) {
	t.Chdir(t.TempDir())
	var old, p Map3DOverridesPayload
	if err := json.Unmarshal([]byte(`{"overrides":{},"custom_parts":[]}`), &old); err != nil {
		t.Fatal(err)
	}
	if err := validateMap3DPayloadDimensions(old); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(`{
  "overrides":{},"custom_parts":[],
  "road_overrides":{"road-1":{"road_type":"walkway","width":4,"color":"#00AA55","name":""}},
  "hidden_road_ids":["road-1"],
  "custom_roads":[{"id":"new-1","name":"ถนนใหม่","road_type":"main","width":8,"casing_color":"#000000","coordinates":[[104,17],[104.1,17]]}]
 }`), &p); err != nil {
		t.Fatal(err)
	}
	if err := validateMap3DPayloadDimensions(p); err != nil {
		t.Fatal(err)
	}
	if !onlyVisualRoadsChanged(old, p) || map3DPayloadsEqual(old, p, nil) {
		t.Fatal("unexpected node sync or missing road diff")
	}
	diff := compareMapVersionSnapshots(nil, nil, nil, nil, old, p)
	if !diff.HasChanges || diff.Model3DRoadsChange != 2 {
		t.Fatalf("road diff: %+v", diff)
	}
	mixed := p
	mixed.Overrides = map[string]Building3DOverride{"b": {ID: "b", Height: 10}}
	if onlyVisualRoadsChanged(old, mixed) {
		t.Fatal("building changes must still sync")
	}
	if err := writeMap3DPayloadUnlocked(map3DVersionFilePath(7), p); err != nil {
		t.Fatal(err)
	}
	if _, conflict, err := verifyMap3DRevisionUnlocked(7, computeMap3DRevision(old)); err != nil || !conflict {
		t.Fatal("expected revision conflict", err)
	}
	if err := cloneMap3DOverridesFile(7, 8, nil); err != nil {
		t.Fatal(err)
	}
	syncLiveMap3DLegacyFile(8)
	data, err := os.ReadFile(map3DOverridesFile)
	var live Map3DOverridesPayload
	if err != nil || json.Unmarshal(data, &live) != nil || countRoadChanges(p, live) != 0 {
		t.Fatal("lost LIVE roads", err)
	}
	versions := collectAllMap3DVersionPayloads(map3DOverridesDir)
	raw, err := json.Marshal(map[string]any{"map_3d_versions": versions, "map_nodes": []int{}, "map_edges": []int{}, "categories": []int{}, "departments": []int{}, "service_points": []int{}, "announcements": []int{}, "survey_tracks": []int{}})
	if err != nil {
		t.Fatal(err)
	}
	restored, err := parseAndValidateBackupRestorePayload(raw)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"v7", "v8"} {
		got := restored.Map3DVersions[key]
		if countRoadChanges(p, got) != 0 || got.RoadOverrides["road-1"].RoadType != "walkway" {
			t.Fatal("lost roads", key)
		}
	}
	legacy := old
	preserveMissingRoads(&legacy, p)
	if countRoadChanges(legacy, p) != 0 {
		t.Fatal("legacy client erased road data")
	}
	cleared := Map3DOverridesPayload{CustomRoads: []CustomRoad{}, HiddenRoadIDs: []string{}, RoadOverrides: map[string]RoadOverride{}}
	preserveMissingRoads(&cleared, p)
	if countRoadChanges(cleared, old) != 0 {
		t.Fatal("explicit empty collections must clear roads")
	}
}

func TestRoadOnlySaveSkipsBuildingSync(t *testing.T) {
	id := uint(12)
	previous := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"b": {ID: "b", Name: "อาคารเดิม", LinkedNodeID: &id, CenterLat: 17.16, CenterLng: 104.15, Height: 10},
		},
	}
	next := previous
	next.HiddenRoadIDs = []string{"road-1"}
	updates, creates, err := prepareMap3DSave(previous, next)
	if err != nil || len(updates) != 0 || len(creates) != 0 {
		t.Fatal("road save scheduled graph mutations", err)
	}
	// A nil store would panic if any graph operation were attempted.
	res, err := applyMap3DNodeSyncAndCreates(nil, 7, &next, updates, creates)
	if err != nil || len(res.MovedNodeIDs) > 0 {
		t.Fatal("unexpected graph sync", err)
	}
}

func TestVisualRoadInvalidData(t *testing.T) {
	for _, body := range []string{
		`{"road_overrides":{"road-1":{"road_type":"bad"}}}`,
		`{"road_overrides":{"road-1":{"width":0}}}`,
		`{"road_overrides":{"road-1":{"color":"blue"}}}`,
		`{"road_overrides":{"road-1":{"coordinates":[[1,2]]}}}`,
		`{"road_overrides":{"road-1":{"coordinates":[[1,2],[1,2]]}}}`,
		`{"road_overrides":{"road-1":{"coordinates":[[1,2],[1,92]]}}}`,
		`{"custom_roads":[{"id":"new","coordinates":[[1,2],[3,4]]}]}`,
		`{"custom_roads":[{"id":"road-1","width":5,"coordinates":[[1,2],[3,4]]}]}`,
		`{"hidden_road_ids":["road-1","road-1"]}`,
	} {
		var p Map3DOverridesPayload
		if err := json.Unmarshal([]byte(body), &p); err != nil {
			t.Fatal(err)
		}
		if validateMap3DPayloadDimensions(p) == nil {
			t.Errorf("accepted %s", body)
		}
	}
}
