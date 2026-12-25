import type { ExpressionSpecification } from "maplibre-gl";
import type { PublicWalkwayEdge } from "../lib/api";
import { pointInRing, type MapViewMode } from "../lib/hospital3d";

type Pair = [number, number];
type Polygon = number[][][];
type Edge = PublicWalkwayEdge & { is_closed?: boolean; is_active?: boolean; is_indoor_passthrough?: boolean };
type RoofLine = { geometry: { coordinates: number[][] }; properties: { width_m?: number; id: string } };

// Some Studio roofs are centerlines only. Use the same default width as apply3DOverrides.
function roofStrips(lines: readonly RoofLine[]): Polygon[] {
  const strips: Polygon[] = [];
  for (const { geometry, properties } of lines) {
    const halfWidth = (properties.width_m ?? 4) / 2;
    for (let i = 1; i < geometry.coordinates.length; i++) {
      const [x, y] = geometry.coordinates[i - 1], [u, v] = geometry.coordinates[i];
      const scale = 111320 * Math.cos((y + v) * Math.PI / 360);
      const dx = (u - x) * scale, dy = (v - y) * 111320;
      const length = Math.hypot(dx, dy);
      if (!length || !(halfWidth > 0)) continue;
      const ox = -dy * halfWidth / length / scale, oy = dx * halfWidth / length / 111320;
      strips.push([[[x + ox, y + oy], [u + ox, v + oy], [u - ox, v - oy],
        [x - ox, y - oy], [x + ox, y + oy]]]);
    }
  }
  return strips;
}

function valid(p: Pair) {
  return Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180 &&
    (p[0] !== 0 || p[1] !== 0);
}

function contains(poly: Polygon, [x, y]: Pair) {
  return pointInRing(x, y, poly[0]) &&
    !poly.some((ring, i) => i > 0 && pointInRing(x, y, ring));
}

// Work in segment fractions so cuts from overlapping blocks and holes share one order.
export function buildPublicWalkwayFeatures(
  edges: readonly Edge[], footprints: readonly Polygon[],
  roofs: readonly Polygon[] = [], roofLines: readonly RoofLine[] = []
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  const blocks = [...footprints, ...roofs, ...roofStrips(roofLines)].filter(p => p[0]?.length >= 4).map(poly => {
    const xs = poly[0].map(p => p[0]), ys = poly[0].map(p => p[1]);
    return { poly, west: Math.min(...xs), east: Math.max(...xs),
      south: Math.min(...ys), north: Math.max(...ys) };
  });
  for (const e of edges) {
    if (!e || e.hidden || e.is_closed || e.is_active === false || !valid(e.from) || !valid(e.to)) continue;
    const [y, x] = e.from, [endY, endX] = e.to;
    const dx = endX - x, dy = endY - y;
    if (dx === 0 && dy === 0) continue;
    const at = (t: number): Pair => t === 1 ? [endX, endY] : [x + t * dx, y + t * dy];
    const emit = (start: number, end: number, indoor: boolean) => {
      features.push({ type: "Feature", properties: { id: e.id, segment_kind: indoor ? "indoor" : "outdoor" },
        geometry: { type: "LineString", coordinates: [at(start), at(end)] } });
    };
    if (e.indoor || e.is_indoor_passthrough) {
      emit(0, 1, true);
      continue;
    }
    const nearby = blocks.filter(b => b.east >= Math.min(x, endX) &&
      b.west <= Math.max(x, endX) && b.north >= Math.min(y, endY) &&
      b.south <= Math.max(y, endY));
    const inside = (p: Pair) => nearby.some(b => contains(b.poly, p));
    const cuts = [0, 1];
    for (const { poly } of nearby) {
      for (const ring of poly) {
        for (let i = 1; i < ring.length; i++) {
          const [a, b] = ring[i - 1];
          const ux = ring[i][0] - a, uy = ring[i][1] - b;
          const det = dx * uy - dy * ux;
          if (det === 0) continue;
          const t = ((a - x) * uy - (b - y) * ux) / det;
          const u = ((a - x) * dy - (b - y) * dx) / det;
          if (t > 0 && t < 1 && u >= -1e-9 && u <= 1 + 1e-9) cuts.push(t);
        }
      }
    }
    cuts.sort((a, b) => a - b);
    // Share the exact same cut between runs. Even short intervals belong to the path.
    let start = 0;
    let indoor: boolean | undefined;
    for (let i = 1; i < cuts.length; i++) {
      const left = cuts[i - 1], right = cuts[i];
      if (right - left < 1e-10) continue;
      const next = inside(at((left + right) / 2));
      if (indoor !== undefined && next !== indoor) {
        emit(start, left, indoor);
        start = left;
      }
      indoor = next;
    }
    emit(start, 1, indoor ?? false);
  }
  return { type: "FeatureCollection", features };
}

const styles = {
  street: {
    far: 15.8, near: 17,
    outdoor: { color: "#64748B", widths: [1.5, 3, 3.8], opacity: [0.40, 0.85] },
    indoor: { color: "#64748B", widths: [1.2, 2.5, 3.2], opacity: [0.20, 0.42] },
    casing: { color: "rgba(255,255,255,0.9)", opacity: [0.35, 1] },
  },
  satellite: {
    far: 15.8, near: 17,
    outdoor: { color: "#E2E8F0", widths: [1.6, 3, 3.8], opacity: [0.82, 0.82] },
    indoor: { color: "#F1F5F9", widths: [1.3, 2.5, 3.2], opacity: [0.25, 0.48] },
    casing: { color: "#334155", opacity: [0.72, 0.72] },
  },
  "3d": {
    far: 16, near: 17.5,
    outdoor: { color: "#64748B", widths: [1.3, 2.6, 3.4], opacity: [0.20, 0.62] },
    indoor: { color: "#475569", widths: [1.1, 2.2, 2.8], opacity: [0.12, 0.32] },
    casing: { color: "#64748B", opacity: [0, 0] },
  },
} as const;

export function publicWalkwayPaint(mode: MapViewMode, active: boolean, part: "outdoor" | "indoor" | "casing") {
  const s = styles[mode];
  const [thin, mid, thick] = part === "indoor" ? s.indoor.widths : s.outdoor.widths;
  const extra = part === "casing" && mode !== "3d" ? 1.8 : 0;
  const width: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"],
    s.far, thin + extra, s.near, mid + extra, 19, thick + extra];
  const [low, high] = s[part].opacity;
  const limit = active ? (part === "indoor" ? 0.16 : 0.22) : 1;
  // Interpolate only to the crossing so the cap never brightens a distant line.
  const end = low < limit && limit < high
    ? s.far + (s.near - s.far) * (limit - low) / (high - low) : s.near;
  const opacity: number | ExpressionSpecification = low === high || low >= limit
    ? Math.min(low, limit)
    : ["interpolate", ["linear"], ["zoom"], s.far, low, end, Math.min(high, limit)];
  return { "line-color": s[part].color, "line-width": width, "line-opacity": opacity };
}
