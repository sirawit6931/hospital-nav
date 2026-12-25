import clip, { type MultiPolygon, type Pair, type Polygon, type Ring } from "polygon-clipping";
import { routePassesThroughRing, type Building3DProps, type GeoJSONPolygonFeature } from "./hospital3d";

type Block = GeoJSONPolygonFeature<Building3DProps>;
type Shape = { color: string; height: number; polygon: Polygon };
export interface BuildingFootprint {
  memberIds: string[];
  outline: MultiPolygon;
  fills: { color: string; coordinates: MultiPolygon }[];
}

const MAX_GAP_M = 0.2;
const METRES_PER_DEGREE = 111320;

// Normalize winding on a copy. Measure signed area relative to the first
// vertex, avoiding cancellation for small footprints at large longitudes.
function validPolygon(block: Block): Polygon | null {
  const rings = block.geometry?.coordinates;
  if (!Array.isArray(rings) || !rings.length) return null;
  const result: Polygon = [];
  for (const points of rings) {
    if (!Array.isArray(points)) return null;
    const ring: Ring = [];
    for (const point of points) {
      if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
          Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) return null;
      const last = ring.at(-1);
      if (!last || last[0] !== point[0] || last[1] !== point[1]) ring.push([point[0], point[1]]);
    }
    if (ring.length < 3) return null;
    const [x, y] = ring[0];
    if (ring.at(-1)![0] !== x || ring.at(-1)![1] !== y) ring.push([x, y]);
    let area = 0;
    for (let i = 1; i < ring.length; i++) {
      const [a, b] = ring[i - 1];
      const [c, d] = ring[i];
      area += (a - x) * (d - y) - (b - y) * (c - x);
    }
    if (Math.abs(area) < 1e-15) return null;
    result.push(area < 0 ? ring.reverse() : ring);
  }
  return result;
}

// Compare facing exterior edges in a local metre frame. Bridge just their
// shared span, never a whole bounding box, corner gap, courtyard or route.
function bridges(a: Ring, b: Ring, paths: Pair[][]): Polygon[] {
  const result: Polygon[] = [];
  const sy = METRES_PER_DEGREE;
  const sx = sy * Math.cos(a[0][1] * Math.PI / 180);
  for (let i = 1; i < a.length; i++) {
    const [x, y] = a[i - 1];
    const dx = (a[i][0] - x) * sx;
    const dy = (a[i][1] - y) * sy;
    const length = Math.hypot(dx, dy);
    if (length < 0.5) continue;
    const u = dx / length, v = dy / length;
    // s runs along the edge, t points outwards from the CCW outer ring.
    const local = ([lng, lat]: Pair): Pair => [
      (lng - x) * sx * u + (lat - y) * sy * v,
      (lng - x) * sx * v - (lat - y) * sy * u,
    ];
    const world = (s: number, t: number): Pair => [x + (s * u + t * v) / sx, y + (s * v - t * u) / sy];
    for (let j = 1; j < b.length; j++) {
      const [s0, t0] = local(b[j]);
      const [s1, t1] = local(b[j - 1]);
      const start = Math.max(0, s0), end = Math.min(length, s1);
      if (end - start < 0.5 || Math.abs(t1 - t0) > (s1 - s0) * 0.035) continue;
      const distance = (s: number) => t0 + (t1 - t0) * (s - s0) / (s1 - s0);
      // Six-decimal Studio coordinates introduce small tapers. Measure the
      // nominal separation at mid-span, accepting at most 2 cm of end drift.
      const left = distance(start), right = distance(end);
      const gap = (left + right) / 2;
      if (gap <= 1e-7 || gap > MAX_GAP_M + 1e-7 || Math.max(left, right) > MAX_GAP_M + 0.02) continue;
      // A millimetre of overlap avoids floating-point slivers at rotated joins.
      const ring = [world(start, -0.001), world(end, -0.001),
        world(end, Math.max(0, right) + 0.001), world(start, Math.max(0, left) + 0.001)];
      ring.push(ring[0]);
      if (!paths.some(path => routePassesThroughRing(path, ring))) result.push([ring]);
    }
  }
  return result;
}

// Three facing edges can enclose a pinhole between the new strips. Limit
// cleanup to sub-30 cm pockets, and never remove an existing interior ring.
function isJoinPocket(ring: Ring, paths: Pair[][]) {
  const [x, y] = ring[0];
  const sx = METRES_PER_DEGREE * Math.cos(y * Math.PI / 180);
  return ring.every(([lng, lat]) =>
    Math.hypot((lng - x) * sx, (lat - y) * METRES_PER_DEGREE) < 0.30
  ) && !paths.some(path => routePassesThroughRing(path, ring));
}

function mergeGroup(shapes: Shape[], paths: Pair[][]): Pick<BuildingFootprint, "outline" | "fills"> {
  const pieces = [...shapes];
  for (let i = 0; i < shapes.length; i++) {
    const a = shapes[i];
    for (const b of shapes.slice(i + 1)) {
      if (a.color !== b.color) continue;
      for (const polygon of bridges(a.polygon[0], b.polygon[0], paths)) {
        pieces.push({ polygon, color: a.color, height: Math.min(a.height, b.height) });
      }
    }
  }
  const footprint = clip.union(pieces.map(p => p.polygon));
  // Retain courtyards in the fill, but stroke exterior rings only.
  const outline = footprint.map(([exterior]) => [exterior]);
  if (!outline.length) throw new Error("Empty footprint");
  if (pieces.every(p => p.color === pieces[0].color)) {
    if (pieces.length >= shapes.length + 2 && shapes.every(s => s.polygon.length === 1)) {
      for (const polygon of footprint) {
        for (let i = polygon.length - 1; i > 0; i--) {
          if (isJoinPocket(polygon[i], paths)) polygon.splice(i, 1);
        }
      }
    }
    return { outline, fills: [{ color: pieces[0].color, coordinates: footprint }] };
  }

  // Higher roofs win. For equal heights the last Studio block is on top.
  const visible = new Map<string, MultiPolygon>();
  let covered: MultiPolygon = [];
  for (const { polygon, color } of pieces.reverse().sort((a, b) => b.height - a.height)) {
    const exposed = covered.length ? clip.difference(polygon, covered) : [polygon];
    if (!exposed.length) continue;
    visible.set(color, clip.union(visible.get(color) ?? [], exposed));
    covered = clip.union(covered, polygon);
  }
  return { outline, fills: Array.from(visible, ([color, coordinates]) => ({ color, coordinates })) };
}

// Paths use the [lat, lng] convention of routePassesThroughRing. All GeoJSON
// coordinates remain [lng, lat]. Only explicit Studio links can join blocks.
export function mergeBuildingFootprints(blocks: readonly Block[], paths: Pair[][] = []): BuildingFootprint[] {
  const byId = new Map(blocks.map(b => [b.properties.id, b.properties]));
  const groups = new Map<string, { memberIds: string[]; shapes: Shape[] }>();
  for (const block of blocks) {
    const polygon = validPolygon(block);
    if (!polygon) continue;
    const p = block.properties;
    const parent = p.parent_id ? byId.get(p.parent_id) : undefined;
    const groupId = p.group_id || parent?.group_id;
    const nodeId = parent ? parent.linked_node_id : p.linked_node_id;
    const key = groupId ? "group:" + groupId : nodeId ? "node:" + nodeId : "part:" + (p.parent_id || p.id);
    let group = groups.get(key);
    if (!group) {
      group = { memberIds: [], shapes: [] };
      groups.set(key, group);
    }
    group.memberIds.push(p.id);
    group.shapes.push({ polygon, color: (p.color || "#94A3B8").toUpperCase(), height: p.height });
  }
  return Array.from(groups.values(), ({ memberIds, shapes }) => {
    try {
      return { memberIds, ...mergeGroup(shapes, paths) };
    } catch {
      // Keep a bad Studio group isolated without losing other destinations.
      return { memberIds, outline: shapes.map(s => [s.polygon[0]]),
        fills: shapes.map(s => ({ color: s.color, coordinates: [s.polygon] })) };
    }
  });
}
