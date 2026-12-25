import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MultiPolygon } from "polygon-clipping";
import { mergeBuildingFootprints as merge } from "../lib/building2dMerge";
import type { Building3DProps, GeoJSONPolygonFeature } from "../lib/hospital3d";

const metre = 1 / 111320;
function block(id: string, x: number, y = 0, props: Partial<Building3DProps> = {}): GeoJSONPolygonFeature<Building3DProps> {
  const ring = [[x,y], [x+4,y], [x+4,y+4], [x,y+4], [x,y]].map(([u,v]) => [u * metre, v * metre]);
  return {
    type: "Feature",
    properties: { id, group_id: "a", height: 10, color: "#aabbcc", ...props } as Building3DProps,
    geometry: { type: "Polygon", coordinates: [ring] },
  };
}

function area(polygons: MultiPolygon) {
  let sum = 0;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        const [x, y] = ring[i - 1], [u, v] = ring[i];
        sum += x * v - y * u;
      }
    }
  }
  return Math.round(sum / (2 * metre ** 2) * 1e5) / 1e5;
}

describe("public street building geometry", () => {
  it("dissolves shared edges and overlaps into one rectangle, preserving member IDs and originals", () => {
    const blocks = [block("a", 0), block("b", 2), block("c", 6)];
    const original = structuredClone(blocks);
    const [group] = merge(blocks);
    assert.deepEqual(group.memberIds, ["a", "b", "c"]);
    assert.equal(group.outline.length, 1);
    assert.equal(group.outline[0][0].length, 5);
    assert.equal(group.fills.length, 1);
    assert.equal(area(group.fills[0].coordinates), 40);
    assert.deepEqual(blocks, original);
  });

  it("keeps groups separate despite a shared destination and adjacent edges", () => {
    const a = block("a", 0, 0, { linked_node_id: 5 });
    const b = block("b", 4, 0, { linked_node_id: 5, group_id: "b", parent_id: "a" });
    assert.equal(merge([a, b]).length, 2);
    assert.equal(merge([block("c", 0, 0, { group_id: null }), block("d", 1, 0, { group_id: null })]).length, 2);
  });

  it("resolves wings by parent or explicit node when no group is assigned", () => {
    const main = block("main", 0, 0, { group_id: null, linked_node_id: 7 });
    const wing = block("wing", 4, 0, { group_id: null, parent_id: "main" });
    const part = block("part", 8, 0, { group_id: null, linked_node_id: 7 });
    assert.equal(merge([wing, main, part]).length, 1);
  });

  it("joins aligned 5–20 cm gaps including reversed rings, leaving wider gaps and corners open", () => {
    for (const gap of [0.05, 0.184, 0.2, 0.201, 0.5]) {
      const b = block("b", 4 + gap);
      b.geometry.coordinates[0].reverse();
      const [group] = merge([block("a", 0), b]);
      assert.equal(group.outline.length, gap <= 0.2 ? 1 : 2);
      assert.equal(area(group.fills[0].coordinates), gap <= 0.2 ? 32 + 4 * gap : 32);
    }
    assert.equal(merge([block("a", 0), block("b", 4.1, 4.1)])[0].outline.length, 2);
  });

  it("handles small tapers from rounded coordinates without joining a wide wedge", () => {
    const b = block("b", 4.18);
    b.geometry.coordinates[0][3][0] = 4.217 * metre;
    assert.equal(merge([block("a", 0), b])[0].outline.length, 1);
    b.geometry.coordinates[0][3][0] = 4.26 * metre;
    assert.equal(merge([block("a", 0), b])[0].outline.length, 2);
  });

  it("avoids a pinhole where multiple joins meet", () => {
    const [group] = merge([block("a", 0), block("b", 4.15), block("c", 0, 4.15), block("d", 4.15, 4.15)]);
    assert.equal(group.fills[0].coordinates.length, 1);
    assert.equal(group.fills[0].coordinates[0].length, 1);
    assert.equal(area(group.fills[0].coordinates), 8.15 * 8.15);
  });

  it("does not close a mapped footpath or bridge across colours", () => {
    const a = block("a", 0), b = block("b", 4.1);
    const x = 4.05 * metre;
    assert.equal(merge([a, b], [[[-metre, x], [5 * metre, x]]])[0].outline.length, 2);
    b.properties.color = "#CCAA00";
    assert.equal(merge([a, b])[0].outline.length, 2);
  });

  it("paints the highest visible roof once even when colours alternate", () => {
    const blocks = [block("base", 0), block("top", 2, 0, { height: 21 }),
      block("middle", 1, 0, { height: 15, color: "#ffeedd" })];
    const [group] = merge(blocks);
    assert.equal(group.outline.length, 1);
    assert.equal(group.fills.length, 2);
    assert.equal(area(group.fills.find(f => f.color === "#FFEEDD")!.coordinates), 4);
    assert.equal(area(group.fills.find(f => f.color === "#AABBCC")!.coordinates), 20);
  });

  it("retains courtyard holes in the fill with only an exterior stroke", () => {
    const a = block("a", 0);
    a.geometry.coordinates.push([[1,1],[1,3],[3,3],[3,1],[1,1]].map(([x,y]) => [x * metre, y * metre]));
    const [group] = merge([a, block("b", 4)]);
    assert.equal(group.outline[0].length, 1);
    assert.equal(group.fills[0].coordinates[0].length, 2);
    assert.equal(area(group.fills[0].coordinates), 28);
  });

  it("skips invalid or zero-area rings without dropping valid siblings", () => {
    const bad = block("bad", 0);
    for (const ring of [[], [[0,0],[1,1]], [[0,0],[1,1],[2,2]], [[NaN,0],[1,0],[0,1]]]) {
      bad.geometry.coordinates = [ring];
      assert.deepEqual(merge([bad]), []);
      assert.deepEqual(merge([bad, block("ok", 0)])[0].memberIds, ["ok"]);
    }
  });
});
