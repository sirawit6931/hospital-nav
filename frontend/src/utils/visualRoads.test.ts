import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ROAD_CASING_COLOR,
  DEFAULT_ROAD_CASING_OPACITY,
  ROAD_EDIT_CASING_COLOR,
  ROAD_EDIT_CASING_OPACITY,
  addBendPointToRoad,
  canEditVisualRoads,
  changeRoad,
  findNearestRoadSegment,
  getRoadCasingPaint,
  insertRoadBendPoint,
  mergeVisualRoads,
  roadFields,
  roadSaveState,
  roadStyle,
  sameRoads,
  toggleRoad,
  validRoadLine,
  visualRoadLayers,
  type CustomRoad,
  type RoadCollection,
  type RoadEdits,
  type RoadPoint,
} from "../lib/visualRoads";

const base: RoadCollection = JSON.parse(readFileSync(
  new URL("../../public/data/sakon-hospital-3d.json", import.meta.url), "utf8"
)).roads;
const id = "road-96697082";
const path: RoadPoint[] = [[104.158, 17.164], [104.159, 17.164]];
const custom: CustomRoad = { id: "new-1", width: 8, coordinates: path, road_type: "main", name: "ถนนใหม่" };
const find = (edits?: RoadEdits) => mergeVisualRoads(base, edits).features.find(f => f.properties.id === id);

describe("Visual roads", () => {
  it("permits road hit tests only in the dedicated editable road mode", () => {
    assert.equal(canEditVisualRoads("edit", false, false, "edit_roads"), true);
    assert.equal(canEditVisualRoads("viewer", false, false, "edit_roads"), false);
    assert.equal(canEditVisualRoads("edit", true, false, "edit_roads"), false);
    assert.equal(canEditVisualRoads("edit", false, true, "edit_roads"), false);
    for (const mode of ["draw_path", "connect_edge", "place_node", "add_node", "select", "delete", "toggle_edge", "customize_3d"]) {
      assert.equal(canEditVisualRoads("edit", false, false, mode), false);
    }
  });
  it("edits a custom road without mutating its undo snapshot, then removes the final road", () => {
    const before = roadFields({ custom_roads: [custom] });
    const coordinates: RoadPoint[] = [...path, [104.16, 17.165]];
    const after = changeRoad(before, custom.id, { coordinates, width: 11.5, road_type: "walkway" });
    const feature = mergeVisualRoads(base, after).features.at(-1)!;
    assert.deepEqual(feature.geometry.coordinates, coordinates);
    assert.equal(feature.properties.casing_width, 14.5);
    assert.equal(feature.properties.road_type, "walkway");
    assert.equal(before.custom_roads[0].width, 8);
    assert.deepEqual(toggleRoad(after, custom.id), roadFields({}));
    assert.deepEqual(after.road_overrides, {});
  });
  it("hides and restores the same edited base road while keeping custom roads intact", () => {
    const data = { custom_roads: [custom] };
    const edit = changeRoad(data, id, { width: 12, road_type: "main", coordinates: path });
    const hidden = toggleRoad(edit, id);
    assert.equal(find(hidden), undefined);
    const restored = toggleRoad(hidden, id);
    assert.deepEqual(restored, edit);
    assert.deepEqual(find(restored)?.geometry.coordinates, path);
    assert.equal(find(restored)?.properties.casing_width, 15.5);
    assert.deepEqual(restored.custom_roads, [custom]);
  });
  it("merges roads into the saved version, preserving unrelated dirty work and edits during PUT", () => {
    const saved = { overrides: {}, custom_parts: [], hidden_element_ids: ["saved"] };
    const local = { ...saved, hidden_element_ids: ["unsaved"], custom_roads: [custom] };
    const { payload, roadsDirty, otherDirty } = roadSaveState(saved, local);
    assert.equal(roadsDirty && otherDirty, true);
    assert.deepEqual(payload, { ...saved, ...roadFields(local) });
    const after = roadSaveState(payload, local);
    assert.equal(after.roadsDirty, false);
    assert.equal(after.otherDirty, true);
    assert.equal(roadSaveState(payload, { ...local, ...toggleRoad(local, id) }).roadsDirty, true);
    assert.equal(roadSaveState(payload, payload).otherDirty, false);
    assert.equal(roadSaveState(saved, { ...saved, ...roadFields({}) }).roadsDirty, false);
    assert.equal(sameRoads({ road_overrides: { [id]: { width: 5, coordinates: path } } },
      { road_overrides: { [id]: { coordinates: path, width: 5 } } }), true);
  });
  it("keeps all original lines, IDs, scopes and sharpened default casing widths/colors", () => {
    const old = mergeVisualRoads(base, {});
    assert.equal(old.features.length, 50);
    assert.deepEqual(old, mergeVisualRoads(base, null));
    for (const [i, f] of old.features.entries()) {
      const { scope, id, width, casing_width, color, casing_color, has_custom_casing_color } = f.properties;
      assert.equal(id, base.features[i].properties.id);
      assert.equal(scope, base.features[i].properties.scope);
      assert.deepEqual(f.geometry, base.features[i].geometry);
      assert.deepEqual(
        [width, casing_width],
        scope === "major" ? [9, 12.5] : scope === "internal" ? [6, 9.5] : [5, 8]
      );
      assert.deepEqual([color, casing_color], ["#FFFFFF", DEFAULT_ROAD_CASING_COLOR]);
      assert.equal(has_custom_casing_color, false);
    }
    assert.equal(visualRoadLayers.length, 4);
    assert.ok(visualRoadLayers.every(l => l.source === "roads"));
    for (const layer of visualRoadLayers) {
      const expectedOpacity = layer.id.endsWith("-casing") ? DEFAULT_ROAD_CASING_OPACITY : 1;
      assert.equal(layer.paint?.["line-opacity"], expectedOpacity);
    }
  });
  it("hides before merging, restores previous edits, preserves custom casing_color, and never mutates input", () => {
    const prev = structuredClone(base);
    const edits = {road_overrides:{[id]:{width:11, coordinates:path, color:"#112233", casing_color:"#445566", name:""}}};
    assert.equal(find({...edits,hidden_road_ids:[id]}), undefined);
    const f = find(edits)!;
    assert.deepEqual(f.geometry.coordinates, path);
    assert.equal(f.properties.width, 11);
    assert.equal(f.properties.casing_width, 14);
    assert.equal(f.properties.color, "#112233");
    assert.equal(f.properties.casing_color, "#445566");
    assert.equal(f.properties.has_custom_casing_color, true);
    assert.equal(f.properties.name, "");
    assert.deepEqual(base, prev);
  });
  it("computes sharper road casing paint for edit_roads while respecting custom casing_color", () => {
    const normal = getRoadCasingPaint(false);
    assert.deepEqual(normal.casingColor, ["get", "casing_color"]);
    assert.equal(normal.casingOpacity, DEFAULT_ROAD_CASING_OPACITY);
    assert.equal(normal.fillOpacity, 1);

    const editing = getRoadCasingPaint(true);
    assert.deepEqual(editing.casingColor, [
      "case",
      ["==", ["get", "has_custom_casing_color"], true],
      ["get", "casing_color"],
      ROAD_EDIT_CASING_COLOR,
    ]);
    assert.equal(editing.casingOpacity, ROAD_EDIT_CASING_OPACITY);
    assert.equal(editing.fillOpacity, 1);

    const sat = getRoadCasingPaint(true, { showSatelliteUnderlay: true });
    assert.equal(sat.casingOpacity, 0.25);
    assert.equal(sat.fillOpacity, 0.25);

    const xray = getRoadCasingPaint(false, { routeOnlyMode: true });
    assert.equal(xray.casingOpacity, 0.75);
    assert.equal(xray.fillOpacity, 0.75);
  });
  it("switches base type without losing identity and restores external style", () => {
    const result = find({road_overrides:{[id]:{road_type:"main"}}})!;
    assert.equal(result.properties.scope,"major");
    assert.equal(result.properties.width,9);
    assert.equal(find({road_overrides:{[id]:{road_type:undefined}}})!.properties.width,5);
    assert.equal(roadStyle("internal",{road_type:"walkway",width:8}).casing_width,11);
  });
  it("adds a unique custom road and changes its type while keeping explicit width", () => {
    const {features} = mergeVisualRoads(base,{custom_roads:[custom,custom,{...custom,id}]});
    assert.equal(features.length,51);
    assert.equal(features.at(-1)?.properties.casing_width,11.5);
    const f = mergeVisualRoads(base,{custom_roads:[{...custom,road_type:"internal"}]}).features.at(-1)!;
    assert.equal(f.properties.width,8);
    assert.equal(f.properties.casing_width,11.5);
    assert.deepEqual(f.geometry.coordinates,path);
  });
  it("rejects degenerate or malformed lines, prevents collisions and ignores invalid style", () => {
    for (const line of [[],[[1,2]],[[1,2],[1,2]],[[NaN,2],[3,4]],[[1,2],[3,91]],[[1,2,3],[3,4]]]) {
      assert.equal(validRoadLine(line), false);
    }
    assert.equal(mergeVisualRoads(base,{custom_roads:[{...custom,width:-1},{...custom,coordinates:[]}]}).features.length,50);
    const f = find({road_overrides:{[id]:{width:0,color:"bad",coordinates:[]}}})!;
    assert.deepEqual(f,find());
  });
  it("inserts a zero-metadata bend point on the nearest segment without duplicating vertices or mutating input", () => {
    const polyline: RoadPoint[] = [
      [104.158, 17.164],
      [104.159, 17.164],
      [104.159, 17.165],
    ];
    const snapshot = structuredClone(polyline);

    // Click near middle of segment 1 (vertical segment from [104.159, 17.164] to [104.159, 17.165])
    const match = findNearestRoadSegment(polyline, [104.15902, 17.1645]);
    assert.ok(match);
    assert.equal(match.segmentIndex, 1);
    assert.equal(match.insertIndex, 2);
    assert.equal(match.tooCloseToVertex, false);

    const inserted = insertRoadBendPoint(polyline, [104.15902, 17.1645]);
    assert.equal(inserted.inserted, true);
    assert.equal(inserted.insertedIndex, 2);
    assert.equal(inserted.coordinates.length, 4);
    assert.deepEqual(inserted.coordinates[0], polyline[0]);
    assert.deepEqual(inserted.coordinates[1], polyline[1]);
    assert.deepEqual(inserted.coordinates[3], polyline[2]);
    assert.ok(Math.abs(inserted.coordinates[2][0] - 104.159) < 1e-6);
    assert.ok(Math.abs(inserted.coordinates[2][1] - 17.1645) < 1e-6);
    assert.deepEqual(polyline, snapshot);

    // Clicking directly on an existing vertex must NOT insert a duplicate point
    const dup = insertRoadBendPoint(polyline, [104.159, 17.164]);
    assert.equal(dup.inserted, false);
    assert.equal(dup.reason, "duplicate_vertex");
    assert.deepEqual(dup.coordinates, polyline);
  });
  it("adds bend points to both base roads and custom roads without affecting other roads", () => {
    const otherCustom: CustomRoad = {
      id: "new-2",
      width: 6,
      coordinates: [[104.156, 17.162], [104.157, 17.162]],
      road_type: "internal",
      name: "ถนนอีกเส้น",
    };
    const initial: RoadEdits = { custom_roads: [custom, otherCustom] };

    // 1. Insert on custom road
    const resCustom = addBendPointToRoad(initial, base, custom.id, [104.1585, 17.16401]);
    assert.equal(resCustom.inserted, true);
    assert.equal(resCustom.insertedIndex, 1);
    const updatedCustom = resCustom.edits.custom_roads?.find(r => r.id === custom.id)!;
    const untouchedCustom = resCustom.edits.custom_roads?.find(r => r.id === otherCustom.id)!;
    assert.equal(updatedCustom.coordinates.length, 3);
    assert.deepEqual(untouchedCustom, otherCustom);

    // 2. Insert on base road (stored in road_overrides only)
    const baseRoad = base.features.find(f => f.properties.id === id)!;
    const [p0, p1] = baseRoad.geometry.coordinates as RoadPoint[];
    const mid: RoadPoint = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
    const resBase = addBendPointToRoad(resCustom.edits, base, id, mid);
    assert.equal(resBase.inserted, true);
    assert.equal(resBase.edits.road_overrides?.[id]?.coordinates?.length, baseRoad.geometry.coordinates.length + 1);
    assert.deepEqual(resBase.edits.custom_roads, resCustom.edits.custom_roads);

    // 3. Hidden road cannot receive a bend point
    const hiddenEdits = toggleRoad(resBase.edits, id);
    const resHidden = addBendPointToRoad(hiddenEdits, base, id, mid);
    assert.equal(resHidden.inserted, false);
    assert.equal(resHidden.reason, "road_not_found");
  });
});
