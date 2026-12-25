import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPublicWalkwayFeatures as build, publicWalkwayPaint as paint } from "./publicWalkways";

const edge = { id: 42, from: [17, 104], to: [17, 104.001] } as const;
function path(a = 0, b = 1000): Parameters<typeof build>[0][number] {
  return { id: edge.id, from: [17, 104 + a / 1e6], to: [17, 104 + b / 1e6] };
}
function wall(a: number, b: number) {
  const x = 104 + a / 1e6, y = 104 + b / 1e6;
  return [[x, 16.99], [y, 16.99], [y, 17.01], [x, 17.01], [x, 16.99]];
}
function spans(result: ReturnType<typeof build>) {
  return result.features.map(f => f.geometry.coordinates.map(([x]) => Math.round((x - 104) * 1e6)));
}

test("reject closed, hidden, invalid and degenerate edges without changing GPS input", () => {
  const original = path();
  const result = build([original, { ...path(), hidden: true }, { ...path(), is_closed: true },
    { ...path(), is_active: false, indoor: true }, path(0, 0), { ...path(), from: [0, 0] }, { ...path(), to: [91, 104] },
    { ...path(), to: [17, Infinity] }, { ...path(), from: [17, 181] }], []);
  assert.deepEqual(original, edge);
  assert.deepEqual(result.features.map(f => f.geometry.coordinates), [[[104, 17], [104.001, 17]]]);
});

function kinds(result: ReturnType<typeof build>) {
  return result.features.map(f => f.properties?.segment_kind);
}

test("keep building centers, courtyards, overlaps and short intervals continuous", () => {
  const both = { ...path(), from_building: true, to_building: true };
  const result = build([both], [[wall(-10, 200)], [wall(700, 1100)]], [[wall(198, 500)], [wall(502, 600)]]);
  assert.deepEqual(spans(result), [[0, 500], [500, 502], [502, 600], [600, 700], [700, 1000]]);
  assert.deepEqual(kinds(result), ["indoor", "outdoor", "indoor", "outdoor", "indoor"]);
  for (let i = 1; i < result.features.length; i++) {
    assert.deepEqual(result.features[i - 1].geometry.coordinates[1], result.features[i].geometry.coordinates[0]);
  }
  assert.deepEqual(spans(build([both], [])), [[0, 1000]]);
  const yard = build([path(1000, 0)], [[wall(100, 800), wall(200, 300)], [wall(700, 900)]]);
  assert.deepEqual(spans(yard), [[1000, 900], [900, 300], [300, 200], [200, 100], [100, 0]]);
  assert.deepEqual(kinds(yard), ["outdoor", "indoor", "outdoor", "indoor", "outdoor"]);
});

test("keep indoor and covered routes even without an enclosing building", () => {
  const result = build([{ ...path(), indoor: true }, { ...path(), is_indoor_passthrough: true },
    path(200, 300), path(600, 650)], [[wall(100, 400)]], [[wall(500, 700)]]);
  assert.deepEqual(kinds(result), ["indoor", "indoor", "indoor", "indoor"]);
  const crossing = build([path()], [], [], [{ properties: { id: "roof", width_m: 4 },
    geometry: { coordinates: [[104.0005, 16.99], [104.0005, 17.01]] } }]);
  assert.deepEqual(kinds(crossing), ["outdoor", "indoor", "outdoor"]);
  assert.deepEqual(spans(crossing), [[0, 481], [481, 519], [519, 1000]]);
});

function value(v: ReturnType<typeof paint>["line-opacity"], zoom: number) {
  if (typeof v === "number") return v;
  assert.equal(v[0], "interpolate");
  const stops = v.slice(3).map(Number);
  if (zoom <= stops[0]) return stops[1];
  for (let i = 2; i < stops.length; i += 2) {
    if (zoom > stops[i]) continue;
    const t = (zoom - stops[i - 2]) / (stops[i] - stops[i - 2]);
    return stops[i - 1] + t * (stops[i + 1] - stops[i - 1]);
  }
  return stops[stops.length - 1];
}
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, a + " != " + b);

for (const [mode, far, near, outdoor, indoor, rim, rimOpacity] of [
  ["street", 15.8, 17, ["#64748B", 1.5, 3, 3.8, 0.4, 0.85], ["#64748B", 1.2, 2.5, 3.2, 0.2, 0.42], "rgba(255,255,255,0.9)", 1],
  ["satellite", 15.8, 17, ["#E2E8F0", 1.6, 3, 3.8, 0.82, 0.82], ["#F1F5F9", 1.3, 2.5, 3.2, 0.25, 0.48], "#334155", 0.72],
  ["3d", 16, 17.5, ["#64748B", 1.3, 2.6, 3.4, 0.2, 0.62], ["#475569", 1.1, 2.2, 2.8, 0.12, 0.32], "#64748B", 0],
] as const) {
  test(mode + " solid strokes, zoom, indoor contrast and route cap", () => {
    for (const [part, [color, a, b, c, low, high]] of [["outdoor", outdoor], ["indoor", indoor]] as const) {
      const normal = paint(mode, false, part);
      assert.equal(normal["line-color"], color);
      close(value(normal["line-opacity"], far), low);
      close(value(normal["line-opacity"], near), high);
      close(value(normal["line-width"], far), a);
      close(value(normal["line-width"], near), b);
      close(value(normal["line-width"], 19), c);
    }
    assert.equal(paint(mode, false, "casing")["line-color"], rim);
    close(value(paint(mode, false, "casing")["line-opacity"], 19), rimOpacity);
    for (const active of [false, true, false]) {
      for (const z of [15, far, far + 0.01, 16.5, near, 18, 19, 21]) {
        for (const part of ["casing", "indoor", "outdoor"] as const) {
          const p = paint(mode, active, part);
          assert.ok(!("line-dasharray" in p));
          const base = value(paint(mode, false, part)["line-opacity"], z);
          close(value(p["line-opacity"], z), active ? Math.min(base, part === "indoor" ? 0.16 : 0.22) : base);
        }
        const outer = paint(mode, active, "outdoor"), inner = paint(mode, active, "indoor");
        const casing = paint(mode, active, "casing");
        assert.ok(value(inner["line-opacity"], z) < value(outer["line-opacity"], z));
        close(value(casing["line-width"], z) - value(outer["line-width"], z), mode === "3d" ? 0 : 1.8);
        if (mode === "3d") assert.equal(casing["line-opacity"], 0);
      }
    }
  });
}
