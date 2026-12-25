import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ROAD_CASING_COLOR,
  DEFAULT_ROAD_CASING_OPACITY,
  ROAD_EDIT_CASING_COLOR,
  ROAD_EDIT_CASING_OPACITY,
  SHARED_JUNCTION_TOLERANCE_METERS,
  addBendPointToRoad,
  applyLiveJunctionDragToFeatures,
  canEditVisualRoads,
  changeRoad,
  collectRoadVerticesWithJunctionInfo,
  collectVisibleRoadVertices,
  computeRoadDeletePreview,
  connectRoadsWithJunctions,
  createConnectedRoad,
  createDrawnRoadWithJunctions,
  deleteRoadSegment,
  deleteRoadVertexOrJunction,
  findNearestRoadSegment,
  findNearestRoadVertex,
  findRoadVerticesAtPoint,
  getRoadCasingPaint,
  insertRoadBendPoint,
  mergeVisualRoads,
  moveSharedJunctionInEdits,
  resolveDragDropSnapTarget,
  resolveRoadSnapTarget,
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
  type RoadSnapTarget,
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
  it("collects visible road vertices and snaps to nearest vertex, segment, or free point", () => {
    const roadA: CustomRoad = {
      id: "snap-a",
      width: 6,
      coordinates: [
        [104.158, 17.164],
        [104.1585, 17.164],
        [104.159, 17.164],
      ],
      road_type: "internal",
      name: "ถนน A",
    };
    const roadB: CustomRoad = {
      id: "snap-b",
      width: 6,
      coordinates: [
        [104.159, 17.165],
        [104.159, 17.166],
      ],
      road_type: "internal",
      name: "ถนน B",
    };
    const merged = mergeVisualRoads(
      { type: "FeatureCollection", features: [] },
      { custom_roads: [roadA, roadB] }
    );

    const vertices = collectVisibleRoadVertices(merged.features);
    assert.equal(vertices.length, 5);
    assert.equal(vertices.filter((v) => v.isEndpoint).length, 4);
    assert.equal(vertices.find((v) => v.roadId === "snap-a" && v.vertexIndex === 1)?.isEndpoint, false);
    assert.equal(vertices.find((v) => v.roadId === "snap-a")?.vertexCount, 3);

    // Snaps to nearest vertex within threshold
    const vHit = findNearestRoadVertex(merged.features, [104.15801, 17.16401], {
      maxDistanceMeters: 5,
    });
    assert.ok(vHit);
    assert.equal(vHit.roadId, "snap-a");
    assert.equal(vHit.vertexIndex, 0);
    assert.equal(vHit.isEndpoint, true);
    assert.deepEqual(vHit.point, [104.158, 17.164]);

    // Returns null when outside threshold
    assert.equal(
      findNearestRoadVertex(merged.features, [104.165, 17.17], { maxDistanceMeters: 5 }),
      null
    );

    // Unified resolver: vertex > segment > free
    const snapVertex = resolveRoadSnapTarget(merged.features, [104.15801, 17.16401], {
      vertexSnapMeters: 6,
      segmentSnapMeters: 5,
      allowFreePoint: true,
    });
    assert.equal(snapVertex?.kind, "vertex");

    const snapSegment = resolveRoadSnapTarget(merged.features, [104.15825, 17.16401], {
      vertexSnapMeters: 4,
      segmentSnapMeters: 6,
      allowFreePoint: false,
    });
    assert.equal(snapSegment?.kind, "segment");
    if (snapSegment?.kind === "segment") {
      assert.equal(snapSegment.roadId, "snap-a");
      assert.ok(Math.abs(snapSegment.point[1] - 17.164) < 1e-6);
    }

    const snapNone = resolveRoadSnapTarget(merged.features, [104.165, 17.17], {
      vertexSnapMeters: 6,
      segmentSnapMeters: 5,
      allowFreePoint: false,
    });
    assert.equal(snapNone, null);

    const snapFree = resolveRoadSnapTarget(merged.features, [104.165, 17.17], {
      vertexSnapMeters: 6,
      segmentSnapMeters: 5,
      allowFreePoint: true,
    });
    assert.deepEqual(snapFree, { kind: "free", point: [104.165, 17.17] });
  });
  it("creates a connected custom road between two points without mutating existing roads", () => {
    const initial: RoadEdits = { custom_roads: [custom] };
    const snapshot = structuredClone(initial);

    // Rejects identical or too-short points
    const sameRes = createConnectedRoad(initial, [104.158, 17.164], [104.158, 17.164], {
      id: "conn-dup",
    });
    assert.equal(sameRes.created, false);
    assert.equal(sameRes.reason, "invalid_line");

    const shortRes = createConnectedRoad(initial, [104.158, 17.164], [104.1580005, 17.164], {
      id: "conn-short",
    });
    assert.equal(shortRes.created, false);
    assert.equal(shortRes.reason, "too_short");

    // Creates a valid connecting road with default width for road_type when width omitted
    const okRes = createConnectedRoad(initial, [104.159, 17.164], [104.159, 17.165], {
      id: "conn-1",
      road_type: "main",
    });
    assert.equal(okRes.created, true);
    assert.ok(okRes.road);
    assert.equal(okRes.road.width, 9);
    assert.equal(okRes.road.road_type, "main");
    assert.deepEqual(okRes.road.coordinates, [
      [104.159, 17.164],
      [104.159, 17.165],
    ]);
    assert.equal(okRes.edits.custom_roads?.length, 2);
    assert.deepEqual(okRes.edits.custom_roads?.[0], custom);
    assert.deepEqual(initial, snapshot);
  });

  it("connects roads with exact shared coordinates and auto-inserts T-junction vertices on both custom and base roads", () => {
    const emptyBase: RoadCollection = { type: "FeatureCollection", features: [] };
    const roadA: CustomRoad = {
      id: "top-a",
      width: 6,
      road_type: "internal",
      name: "ถนน A",
      coordinates: [
        [104.158, 17.164],
        [104.159, 17.164],
      ],
    };
    const roadB: CustomRoad = {
      id: "top-b",
      width: 6,
      road_type: "internal",
      name: "ถนน B",
      coordinates: [
        [104.1585, 17.165],
        [104.1595, 17.165],
      ],
    };

    // 1. Connect endpoint of roadB to the middle of roadA (T-junction)
    const startSnap: RoadSnapTarget = {
      kind: "vertex",
      roadId: "top-b",
      vertexIndex: 0,
      point: [104.1585, 17.165],
      isEndpoint: true,
      vertexCount: 2,
      distanceMeters: 0,
    };
    const endSnap: RoadSnapTarget = {
      kind: "segment",
      roadId: "top-a",
      segmentIndex: 0,
      insertIndex: 1,
      point: [104.1585, 17.164],
      distanceMeters: 0.1,
      tooCloseToVertex: false,
    };
    const conn = connectRoadsWithJunctions(
      { custom_roads: [roadA, roadB] },
      emptyBase,
      startSnap,
      endSnap,
      { id: "top-conn", road_type: "internal", width: 6 }
    );
    assert.equal(conn.created, true);
    assert.deepEqual(conn.insertedJunctionRoadIds, ["top-a"]);
    const updatedA = conn.edits.custom_roads!.find((r) => r.id === "top-a")!;
    const newConn = conn.edits.custom_roads!.find((r) => r.id === "top-conn")!;
    assert.equal(updatedA.coordinates.length, 3);
    assert.deepEqual(updatedA.coordinates[1], newConn.coordinates[1]);
    assert.deepEqual(roadB.coordinates[0], newConn.coordinates[0]);

    // Verify junction index recognizes both junctions as shared (attachedRoadCount === 2)
    const merged = mergeVisualRoads(emptyBase, conn.edits);
    const j1 = findRoadVerticesAtPoint(merged.features, newConn.coordinates[1]);
    assert.equal(j1.length, 2);
    const displayVerts = collectRoadVerticesWithJunctionInfo(merged.features);
    assert.equal(displayVerts.filter((v) => v.isJunction).length, 2);

    // 2. Connect to a base road middle segment -> creates road_override without losing road_type/width
    const baseRoad = base.features.find((f) => f.properties.id === id)!;
    const [b0, b1] = baseRoad.geometry.coordinates as RoadPoint[];
    const midBase: RoadPoint = [(b0[0] + b1[0]) / 2, (b0[1] + b1[1]) / 2];
    const baseSegSnap: RoadSnapTarget = {
      kind: "segment",
      roadId: id,
      segmentIndex: 0,
      insertIndex: 1,
      point: midBase,
      distanceMeters: 0,
      tooCloseToVertex: false,
    };
    const baseConn = connectRoadsWithJunctions(
      { custom_roads: [roadA] },
      base,
      {
        kind: "vertex",
        roadId: "top-a",
        vertexIndex: 0,
        point: roadA.coordinates[0],
        isEndpoint: true,
        vertexCount: 2,
        distanceMeters: 0,
      },
      baseSegSnap,
      { id: "conn-to-base", road_type: "internal", width: 6 }
    );
    assert.equal(baseConn.created, true);
    assert.equal(
      baseConn.edits.road_overrides?.[id]?.coordinates?.length,
      baseRoad.geometry.coordinates.length + 1
    );
    assert.equal(baseConn.edits.road_overrides?.[id]?.width, undefined);
    assert.equal(baseConn.edits.road_overrides?.[id]?.road_type, undefined);

    // 3. Draw polyline touching the SAME road twice (recomputes latest coords cleanly)
    const drawn = createDrawnRoadWithJunctions(
      { custom_roads: [roadA] },
      emptyBase,
      [
        {
          point: [104.1582, 17.164],
          snap: {
            kind: "segment",
            roadId: "top-a",
            segmentIndex: 0,
            insertIndex: 1,
            point: [104.1582, 17.164],
            distanceMeters: 0,
            tooCloseToVertex: false,
          },
        },
        { point: [104.1585, 17.1644], snap: null },
        {
          point: [104.1588, 17.164],
          snap: {
            kind: "segment",
            roadId: "top-a",
            segmentIndex: 0,
            insertIndex: 1,
            point: [104.1588, 17.164],
            distanceMeters: 0,
            tooCloseToVertex: false,
          },
        },
      ],
      { id: "drawn-loop", road_type: "internal", width: 6 }
    );
    assert.equal(drawn.created, true);
    const updatedAfterDraw = drawn.edits.custom_roads!.find((r) => r.id === "top-a")!;
    assert.equal(updatedAfterDraw.coordinates.length, 4);
    assert.ok(updatedAfterDraw.coordinates[1][0] < updatedAfterDraw.coordinates[2][0]);
  });

  it("drags shared junctions across multiple custom/base roads together, snaps on drop, and prevents road collapse", () => {
    const baseRoad = base.features.find((f) => f.properties.id === id)!;
    const baseEnd = baseRoad.geometry.coordinates[0] as RoadPoint;
    // Simulate a legacy custom road placed ~0.18m from baseEnd (within 0.35m tolerance)
    const nearBaseEnd: RoadPoint = [baseEnd[0] + 0.0000012, baseEnd[1]];
    const branch1: CustomRoad = {
      id: "drag-b1",
      width: 6,
      road_type: "internal",
      coordinates: [nearBaseEnd, [baseEnd[0] + 0.0006, baseEnd[1]]],
    };
    const branch2: CustomRoad = {
      id: "drag-b2",
      width: 6,
      road_type: "internal",
      coordinates: [
        [baseEnd[0], baseEnd[1] - 0.0006],
        [baseEnd[0], baseEnd[1]],
        [baseEnd[0] - 0.0005, baseEnd[1] + 0.0004],
      ],
    };
    const otherRoad: CustomRoad = {
      id: "drag-target",
      width: 6,
      road_type: "internal",
      coordinates: [
        [baseEnd[0] + 0.0002, baseEnd[1] + 0.0008],
        [baseEnd[0] + 0.0008, baseEnd[1] + 0.0008],
      ],
    };

    const initial: RoadEdits = { custom_roads: [branch1, branch2, otherRoad] };
    const baseAttachedCount = findRoadVerticesAtPoint(
      base.features,
      baseEnd,
      SHARED_JUNCTION_TOLERANCE_METERS
    ).length;
    const merged = mergeVisualRoads(base, initial);
    const attached = findRoadVerticesAtPoint(
      merged.features,
      baseEnd,
      SHARED_JUNCTION_TOLERANCE_METERS
    );
    assert.equal(attached.length, baseAttachedCount + 2);

    // 1. 60 FPS live preview updates all attached roads without mutating input
    const nextPt: RoadPoint = [baseEnd[0] + 0.00015, baseEnd[1] + 0.00015];
    const snapshot = structuredClone(merged.features);
    const live = applyLiveJunctionDragToFeatures(merged.features, attached, nextPt);
    assert.deepEqual(merged.features, snapshot);
    for (const ref of attached) {
      const f = live.find((feat) => feat.properties.id === ref.roadId)!;
      assert.deepEqual(f.geometry.coordinates[ref.vertexIndex], nextPt);
    }

    // 2. Atomic commit moves all attached roads and leaves untouched vertices unchanged
    const movedRes = moveSharedJunctionInEdits(initial, base, attached, nextPt, null);
    assert.equal(movedRes.moved, true);
    assert.equal(movedRes.movedRoadIds.length, baseAttachedCount + 2);
    const movedMerged = mergeVisualRoads(base, movedRes.edits);
    for (const ref of attached) {
      const f = movedMerged.features.find((feat) => feat.properties.id === ref.roadId)!;
      assert.deepEqual(f.geometry.coordinates[ref.vertexIndex], movedRes.finalPoint);
    }
    const movedB1 = movedRes.edits.custom_roads!.find((r) => r.id === "drag-b1")!;
    assert.deepEqual(movedB1.coordinates[1], branch1.coordinates[1]);

    // 3. Snap-on-drop onto another road's segment inserts T-junction vertex in same atomic step
    const dropPoint: RoadPoint = [baseEnd[0] + 0.0005, baseEnd[1] + 0.0008];
    const dropSnap = resolveDragDropSnapTarget(
      movedMerged.features,
      dropPoint,
      findRoadVerticesAtPoint(movedMerged.features, movedRes.finalPoint),
      { vertexSnapMeters: 5, segmentSnapMeters: 5 }
    );
    assert.equal(dropSnap?.kind, "segment");
    if (dropSnap?.kind === "segment") {
      assert.equal(dropSnap.roadId, "drag-target");
    }
    const snappedMove = moveSharedJunctionInEdits(
      movedRes.edits,
      base,
      findRoadVerticesAtPoint(movedMerged.features, movedRes.finalPoint),
      dropPoint,
      dropSnap
    );
    assert.equal(snappedMove.moved, true);
    const targetAfterSnap = snappedMove.edits.custom_roads!.find(
      (r) => r.id === "drag-target"
    )!;
    assert.equal(targetAfterSnap.coordinates.length, 3);

    // 4. Collapse prevention: dragging an endpoint onto its own adjacent neighbor is blocked
    const soloRoad: CustomRoad = {
      id: "solo-collapse",
      width: 6,
      road_type: "internal",
      coordinates: [
        [104.158, 17.164],
        [104.1585, 17.164],
      ],
    };
    const soloMerged = mergeVisualRoads(
      { type: "FeatureCollection", features: [] },
      { custom_roads: [soloRoad] }
    );
    const soloRefs = findRoadVerticesAtPoint(soloMerged.features, [104.158, 17.164]);
    // resolveDragDropSnapTarget must NOT snap to its own adjacent vertex [104.1585, 17.164]
    const selfSnap = resolveDragDropSnapTarget(
      soloMerged.features,
      [104.1585, 17.164],
      soloRefs,
      { vertexSnapMeters: 10, segmentSnapMeters: 10 }
    );
    assert.equal(selfSnap, null);
    // moveSharedJunctionInEdits must reject collapsing the 2-point road to length 0
    const blocked = moveSharedJunctionInEdits(
      { custom_roads: [soloRoad] },
      { type: "FeatureCollection", features: [] },
      soloRefs,
      [104.1585, 17.164],
      null
    );
    assert.equal(blocked.moved, false);
    assert.equal(blocked.reason, "collapse_prevented");
  });

  it("deletes middle segments by splitting into 2 intact roads and deletes vertices/shared junctions cleanly", () => {
    let idSeq = 1;
    const makeId = () => `split-${idSeq++}`;
    const emptyBase: RoadCollection = { type: "FeatureCollection", features: [] };

    const longRoad: CustomRoad = {
      id: "long-1",
      width: 8,
      road_type: "main",
      name: "ถนนยาว",
      coordinates: [
        [104.158, 17.164],
        [104.1583, 17.164],
        [104.1586, 17.164],
        [104.1589, 17.164],
      ],
    };

    // 1. Delete middle segment (index 1) -> splits into 2 valid roads with inherited style
    const splitRes = deleteRoadSegment(
      { custom_roads: [longRoad] },
      emptyBase,
      "long-1",
      1,
      makeId
    );
    assert.equal(splitRes.deleted, true);
    assert.ok(splitRes.splitCreatedRoadId);
    assert.equal(splitRes.edits.custom_roads?.length, 2);
    const leftPart = splitRes.edits.custom_roads!.find((r) => r.id === "long-1")!;
    const rightPart = splitRes.edits.custom_roads!.find(
      (r) => r.id === splitRes.splitCreatedRoadId
    )!;
    assert.equal(leftPart.coordinates.length, 2);
    assert.equal(rightPart.coordinates.length, 2);
    assert.equal(rightPart.width, 8);
    assert.equal(rightPart.road_type, "main");
    assert.equal(rightPart.name, "ถนนยาว");

    // 2. Delete first segment of a base road with >= 3 points -> stays in road_overrides[id] directly
    const multiBase = base.features.find((f) => f.geometry.coordinates.length >= 3)!;
    const baseDelFirst = deleteRoadSegment(
      {},
      base,
      multiBase.properties.id,
      0,
      makeId
    );
    assert.equal(baseDelFirst.deleted, true);
    assert.equal(baseDelFirst.splitCreatedRoadId, null);
    assert.equal(baseDelFirst.edits.hidden_road_ids?.includes(multiBase.properties.id), false);
    assert.equal(baseDelFirst.edits.custom_roads?.length, 0);
    assert.equal(
      baseDelFirst.edits.road_overrides?.[multiBase.properties.id]?.coordinates?.length,
      multiBase.geometry.coordinates.length - 1
    );

    // 3. Delete single interior bend vertex -> straightens cleanly
    const bendRoad: CustomRoad = {
      id: "bend-1",
      width: 6,
      road_type: "internal",
      coordinates: [
        [104.158, 17.164],
        [104.1585, 17.1645],
        [104.159, 17.164],
      ],
    };
    const bendDel = deleteRoadVertexOrJunction(
      { custom_roads: [bendRoad] },
      emptyBase,
      [104.1585, 17.1645],
      makeId
    );
    assert.equal(bendDel.deleted, true);
    assert.equal(bendDel.mode, "bend_removed");
    assert.equal(bendDel.edits.custom_roads![0].coordinates.length, 2);

    // 4. Delete endpoint of a 2-point road -> removes road cleanly (no 1-point road)
    const twoPt: CustomRoad = {
      id: "two-pt",
      width: 6,
      road_type: "internal",
      coordinates: [
        [104.158, 17.164],
        [104.1585, 17.164],
      ],
    };
    const twoPtDel = deleteRoadVertexOrJunction(
      { custom_roads: [twoPt] },
      emptyBase,
      [104.158, 17.164],
      makeId
    );
    assert.equal(twoPtDel.deleted, true);
    assert.equal(twoPtDel.mode, "road_removed");
    assert.equal(twoPtDel.edits.custom_roads?.length, 0);

    // 5. Delete shared junction where a 3-point road [A, J, B] meets a 2-point branch [J, C]
    //    -> both roads have 0 surviving runs >= 2 points, so BOTH are cleanly deleted!
    const J: RoadPoint = [104.1585, 17.164];
    const threePtThru: CustomRoad = {
      id: "thru-3",
      width: 6,
      road_type: "internal",
      coordinates: [[104.158, 17.164], J, [104.159, 17.164]],
    };
    const branch2Pt: CustomRoad = {
      id: "branch-2",
      width: 6,
      road_type: "internal",
      coordinates: [J, [104.1585, 17.1648]],
    };
    const jPreview = computeRoadDeletePreview(
      mergeVisualRoads(emptyBase, { custom_roads: [threePtThru, branch2Pt] }).features,
      { kind: "vertex", point: J }
    );
    assert.equal(jPreview?.kind, "junction");
    assert.equal(jPreview?.segments.length, 3);

    const jDel = deleteRoadVertexOrJunction(
      { custom_roads: [threePtThru, branch2Pt] },
      emptyBase,
      J,
      makeId
    );
    assert.equal(jDel.deleted, true);
    assert.equal(jDel.mode, "junction_deleted");
    assert.equal(jDel.edits.custom_roads?.length, 0);
  });

  it("restores all affected roads in 1 atomic Undo/Redo step after shared junction drag and deletion", () => {
    const emptyBase: RoadCollection = { type: "FeatureCollection", features: [] };
    const J: RoadPoint = [104.1585, 17.164];
    const initial: RoadEdits = roadFields({
      custom_roads: [
        {
          id: "u-1",
          width: 6,
          road_type: "internal",
          coordinates: [
            [104.158, 17.164],
            [104.1582, 17.164],
            J,
            [104.1588, 17.164],
            [104.159, 17.164],
          ],
        },
        {
          id: "u-2",
          width: 6,
          road_type: "internal",
          coordinates: [J, [104.1585, 17.165]],
        },
      ],
    });

    // Simulate page.tsx commitRoads / stepRoadHistory atomic stack
    let state = initial;
    let undoStack: RoadEdits[] = [];
    let redoStack: RoadEdits[] = [];
    const apply = (next: RoadEdits) => {
      if (sameRoads(state, next)) return;
      undoStack = [...undoStack, roadFields(state)];
      redoStack = [];
      state = roadFields(next);
    };
    const undo = () => {
      const snap = undoStack.at(-1);
      if (!snap) return;
      undoStack = undoStack.slice(0, -1);
      redoStack = [...redoStack, roadFields(state)];
      state = snap;
    };
    const redo = () => {
      const snap = redoStack.at(-1);
      if (!snap) return;
      redoStack = redoStack.slice(0, -1);
      undoStack = [...undoStack, roadFields(state)];
      state = snap;
    };

    // Action 1: Drag shared junction J -> moves both u-1 and u-2 in 1 atomic step
    const merged1 = mergeVisualRoads(emptyBase, state);
    const dragged = moveSharedJunctionInEdits(
      state,
      emptyBase,
      findRoadVerticesAtPoint(merged1.features, J),
      [104.1585, 17.1643],
      null
    );
    assert.equal(dragged.moved, true);
    apply(dragged.edits);
    assert.equal(undoStack.length, 1);

    // Undo 1x -> restores BOTH roads to exact initial state
    undo();
    assert.equal(sameRoads(state, initial), true);
    // Redo 1x -> restores BOTH roads to dragged state
    redo();
    assert.equal(sameRoads(state, dragged.edits), true);

    // Action 2: Delete shared junction at moved point -> splits u-1 into 2 intact roads and removes u-2
    let seq = 1;
    const deleted = deleteRoadVertexOrJunction(
      state,
      emptyBase,
      [104.1585, 17.1643],
      () => `undo-split-${seq++}`
    );
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.edits.custom_roads?.length, 2); // left & right of u-1; u-2 removed
    apply(deleted.edits);
    assert.equal(undoStack.length, 2);

    // Undo 1x -> restores u-1 intact AND u-2 intact simultaneously
    undo();
    assert.equal(sameRoads(state, dragged.edits), true);
    // Undo 2x -> restores original initial state
    undo();
    assert.equal(sameRoads(state, initial), true);
  });
});
