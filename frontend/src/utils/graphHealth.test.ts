import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzeRoutingGraphHealth } from "./graphHealth";
import type { MapEdge, MapNode } from "../lib/api";

const BASE_LAT = 17.1633;
const BASE_LNG = 104.1581;

function makeNode(
  id: number,
  overrides: Partial<MapNode> = {}
): MapNode {
  return {
    id,
    name: `จุด #${id}`,
    is_building: false,
    is_active: true,
    node_type: "junction",
    floor: "",
    building_node_id: null,
    keywords: "",
    indoor_guide: "",
    image_url: "",
    lat: BASE_LAT + (id % 20) * 0.00001,
    lng: BASE_LNG + (id % 20) * 0.00001,
    ...overrides,
  };
}

function makeBuilding(
  id: number,
  name: string,
  overrides: Partial<MapNode> = {}
): MapNode {
  return makeNode(id, {
    name,
    is_building: true,
    node_type: "building",
    ...overrides,
  });
}

function makeEntrance(
  id: number,
  buildingNodeId: number | null,
  overrides: Partial<MapNode> = {}
): MapNode {
  return makeNode(id, {
    name: `ประตูอาคาร #${id}`,
    is_building: false,
    node_type: "building_entrance",
    building_node_id: buildingNodeId,
    ...overrides,
  });
}

function makeEdge(
  id: number,
  fromNode: number,
  toNode: number,
  overrides: Partial<MapEdge> = {}
): MapEdge {
  return {
    id,
    from_node: fromNode,
    to_node: toNode,
    distance_m: 15,
    instruction: "",
    is_wheelchair_friendly: true,
    is_active: true,
    ...overrides,
  };
}

describe("analyzeRoutingGraphHealth", () => {
  it("does NOT flag an active building with no edge on its Green center when an active linked Orange entrance has an active edge", () => {
    const building = makeBuilding(100, "อาคารผู้ป่วยนอก");
    const entrance = makeEntrance(3411, 100);
    const junction = makeNode(200);
    const edges = [makeEdge(1, 3411, 200)];

    const report = analyzeRoutingGraphHealth([building, entrance, junction], edges);

    assert.equal(report.unconnectedBuildings.length, 0);
    assert.equal(report.unconnectedArrivalPoints.length, 0);
    assert.equal(report.disconnectedIslands.length, 0);
    assert.equal(report.totalIssues, 0);
  });

  it("STILL flags an active building whose linked Orange entrance has NO active edge", () => {
    const building = makeBuilding(100, "อาคารรังสีวิทยา");
    const entrance = makeEntrance(3411, 100);
    const junctionA = makeNode(200);
    const junctionB = makeNode(201);
    const edges = [makeEdge(1, 200, 201)];

    const report = analyzeRoutingGraphHealth(
      [building, entrance, junctionA, junctionB],
      edges
    );

    assert.deepEqual(
      report.unconnectedBuildings.map((n) => n.id),
      [100]
    );
    assert.deepEqual(
      report.unconnectedArrivalPoints.map((n) => n.id),
      [3411]
    );
    assert.equal(report.totalIssues, 2);
  });

  it("STILL flags an active building when its linked Orange entrance only has an inactive edge", () => {
    const building = makeBuilding(100, "อาคารอุบัติเหตุ");
    const entrance = makeEntrance(3411, 100);
    const junction = makeNode(200);
    const edges = [makeEdge(1, 3411, 200, { is_active: false })];

    const report = analyzeRoutingGraphHealth([building, entrance, junction], edges);

    assert.deepEqual(
      report.unconnectedBuildings.map((n) => n.id),
      [100]
    );
    assert.deepEqual(
      report.unconnectedArrivalPoints.map((n) => n.id),
      [3411]
    );
  });

  it("does NOT flag an active building with a direct active edge on its Green center node (backward compatibility)", () => {
    const building = makeBuilding(100, "อาคารเก่า");
    const junction = makeNode(200);
    const edges = [makeEdge(1, 100, 200)];

    const report = analyzeRoutingGraphHealth([building, junction], edges);

    assert.equal(report.unconnectedBuildings.length, 0);
    assert.equal(report.totalIssues, 0);
  });

  it("immediately removes the building from warnings when an existing connected Orange entrance (#3411) is linked to it", () => {
    const building = makeBuilding(100, "อาคารหัวใจ");
    const unlinkedEntrance = makeEntrance(3411, null);
    const junction = makeNode(200);
    const edges = [makeEdge(1, 3411, 200)];

    const before = analyzeRoutingGraphHealth(
      [building, unlinkedEntrance, junction],
      edges
    );
    assert.deepEqual(
      before.unconnectedBuildings.map((n) => n.id),
      [100]
    );
    assert.equal(before.totalIssues, 1);

    const linkedEntrance = makeEntrance(3411, 100);
    const after = analyzeRoutingGraphHealth(
      [building, linkedEntrance, junction],
      edges
    );
    assert.equal(after.unconnectedBuildings.length, 0);
    assert.equal(after.totalIssues, 0);
  });

  it("counts buildings connected via Orange entrance nodes inside disconnected islands", () => {
    // Main component: 1 -- 2 -- 3 -- 4
    const mainNodes = [makeNode(1), makeNode(2), makeNode(3), makeNode(4)];
    // Isolated island: Orange entrance 3411 (linked to building 100) -- junction 50
    const isolatedBuilding = makeBuilding(100, "อาคารแยกส่วน");
    const isolatedEntrance = makeEntrance(3411, 100);
    const isolatedJunction = makeNode(50);

    const edges = [
      makeEdge(1, 1, 2),
      makeEdge(2, 2, 3),
      makeEdge(3, 3, 4),
      makeEdge(4, 3411, 50),
    ];

    const report = analyzeRoutingGraphHealth(
      [...mainNodes, isolatedBuilding, isolatedEntrance, isolatedJunction],
      edges
    );

    assert.equal(report.unconnectedBuildings.length, 0);
    assert.equal(report.disconnectedIslands.length, 1);
    assert.equal(report.disconnectedIslands[0].buildingCount, 1);
    assert.match(report.disconnectedIslands[0].sampleLabel, /อาคารแยกส่วน/);
  });

  it("does NOT count a building as isolated on a stray Green-center island when its Orange entrance is on the main component", () => {
    // Main component: 1 -- 2 -- 3 -- 3411 (Orange entrance of building 100)
    const building = makeBuilding(100, "อาคารหลัก");
    const entrance = makeEntrance(3411, 100);
    const mainNodes = [makeNode(1), makeNode(2), makeNode(3)];
    // Stray legacy edge on Green center: 100 -- 99
    const strayJunction = makeNode(99);

    const edges = [
      makeEdge(1, 1, 2),
      makeEdge(2, 2, 3),
      makeEdge(3, 3, 3411),
      makeEdge(4, 100, 99),
    ];

    const report = analyzeRoutingGraphHealth(
      [building, entrance, ...mainNodes, strayJunction],
      edges
    );

    assert.equal(report.unconnectedBuildings.length, 0);
    assert.equal(report.disconnectedIslands.length, 1);
    assert.equal(report.disconnectedIslands[0].buildingCount, 0);
  });

  it("excludes edges connected only to a closed Green building when evaluating connectivity", () => {
    const activeBuilding = makeBuilding(100, "อาคารเปิดใช้งาน");
    const closedBuilding = makeBuilding(101, "อาคารปิดปรับปรุง", {
      is_active: false,
    });
    const entrance = makeEntrance(3411, 100);
    const edges = [makeEdge(1, 3411, 101)];

    const report = analyzeRoutingGraphHealth(
      [activeBuilding, closedBuilding, entrance],
      edges
    );

    assert.deepEqual(
      report.unconnectedBuildings.map((n) => n.id),
      [100]
    );
    assert.deepEqual(
      report.unconnectedArrivalPoints.map((n) => n.id),
      [3411]
    );
  });
});
