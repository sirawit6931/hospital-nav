import type { LineLayerSpecification } from "maplibre-gl";
import type { Map3DOverridesPayload, SakonHospital3DDataset } from "./hospital3d";

export type RoadPoint = [number, number];
export type RoadType = "main" | "internal" | "walkway";
export interface RoadOverride {
  coordinates?: RoadPoint[];
  width?: number;
  road_type?: RoadType;
  color?: string;
  casing_color?: string;
  name?: string;
}
export interface CustomRoad extends RoadOverride {
  id: string;
  coordinates: RoadPoint[];
  width: number;
}
export interface RoadEdits {
  hidden_road_ids?: string[];
  road_overrides?: Record<string, RoadOverride>;
  custom_roads?: CustomRoad[];
}

export type RoadCollection = SakonHospital3DDataset["roads"];
export type RoadFeature = RoadCollection["features"][number];

// The road hit test is opt-in. A new route tool should never gain it by default.
export function canEditVisualRoads(workspace: string, readOnly: boolean, routeOnly: boolean, mode: string) {
  return workspace === "edit" && !readOnly && !routeOnly && mode === "edit_roads";
}

// Only these three fields belong to the road editor. Explicit empty collections
// clear the last edit on the server, while omitted keys preserve older data.
export function roadFields(data: RoadEdits): Required<RoadEdits> {
  return {
    hidden_road_ids: data.hidden_road_ids ?? [],
    road_overrides: data.road_overrides ?? {},
    custom_roads: data.custom_roads ?? [],
  };
}

// Go can return object keys in a different order. Coordinates and array order matter.
function serialize(value: unknown) {
  return JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}

export function sameRoads(a: RoadEdits, b: RoadEdits) {
  return serialize(roadFields(a)) === serialize(roadFields(b));
}

export function roadSaveState(saved: Map3DOverridesPayload, current: Map3DOverridesPayload) {
  const otherFields = (data: Map3DOverridesPayload) => ({
    ...data, ...roadFields({}), revision: undefined, base_revision: undefined,
  });
  return {
    payload: { ...saved, ...roadFields(current) },
    roadsDirty: !sameRoads(saved, current),
    otherDirty: serialize(otherFields(current)) !== serialize(otherFields(saved)),
  };
}

export function changeRoad(data: RoadEdits, id: string, patch: RoadOverride): RoadEdits {
  const roads = roadFields(data);
  if (roads.custom_roads.some(r => r.id === id)) {
    return { ...roads, custom_roads: roads.custom_roads.map(r => r.id !== id ? r : {
      ...r, ...patch, width: patch.width ?? r.width, coordinates: patch.coordinates ?? r.coordinates,
    }) };
  }
  const edit = { ...roads.road_overrides[id], ...patch };
  const overrides = { ...roads.road_overrides, [id]: edit };
  if (Object.values(edit).every(v => v === undefined)) delete overrides[id];
  return { ...roads, road_overrides: overrides };
}

export function toggleRoad(data: RoadEdits, id: string): RoadEdits {
  const roads = roadFields(data);
  if (roads.custom_roads.some(r => r.id === id)) {
    return { ...roads, custom_roads: roads.custom_roads.filter(r => r.id !== id) };
  }
  const hidden = new Set(roads.hidden_road_ids);
  if (hidden.has(id)) hidden.delete(id);
  else hidden.add(id);
  return { ...roads, hidden_road_ids: [...hidden] };
}

export const DEFAULT_ROAD_FILL_COLOR = "#FFFFFF";
export const DEFAULT_ROAD_CASING_COLOR = "#8A9BB0";
export const ROAD_EDIT_CASING_COLOR = "#64748B";
export const DEFAULT_ROAD_CASING_OPACITY = 0.95;
export const ROAD_EDIT_CASING_OPACITY = 1.0;

export const ROAD_TYPE_DEFAULT_WIDTH: Record<RoadType, number> = {
  main: 9,
  internal: 6,
  walkway: 3,
};

export interface NearestRoadSegmentMatch {
  segmentIndex: number;
  insertIndex: number;
  point: RoadPoint;
  distanceMeters: number;
  t: number;
  tooCloseToVertex: boolean;
}

export interface InsertRoadBendResult {
  coordinates: RoadPoint[];
  insertedIndex: number;
  point: RoadPoint;
  inserted: boolean;
  reason?: "invalid_line" | "duplicate_vertex";
}

export interface AddBendPointToRoadResult {
  edits: RoadEdits;
  insertedIndex: number;
  point: RoadPoint;
  inserted: boolean;
  reason?: "road_not_found" | "invalid_line" | "duplicate_vertex";
}

export interface RoadVertexInfo {
  roadId: string;
  vertexIndex: number;
  point: RoadPoint;
  isEndpoint: boolean;
  vertexCount: number;
}

export interface NearestRoadVertexMatch extends RoadVertexInfo {
  distanceMeters: number;
}

export type RoadSnapTarget =
  | {
      kind: "vertex";
      roadId: string;
      vertexIndex: number;
      point: RoadPoint;
      isEndpoint: boolean;
      vertexCount: number;
      distanceMeters: number;
    }
  | {
      kind: "segment";
      roadId: string;
      segmentIndex: number;
      insertIndex: number;
      point: RoadPoint;
      distanceMeters: number;
      tooCloseToVertex: boolean;
    }
  | {
      kind: "free";
      point: RoadPoint;
    };

export interface CreateConnectedRoadResult {
  edits: RoadEdits;
  road: CustomRoad | null;
  created: boolean;
  reason?: "invalid_line" | "too_short";
}

export function validRoadLine(points: readonly (readonly number[])[]): points is RoadPoint[] {
  return Array.isArray(points) && points.length >= 2 &&
    points.every(p => Array.isArray(p) && p.length === 2 &&
      Number.isFinite(p[0]) && Math.abs(p[0]) <= 180 &&
      Number.isFinite(p[1]) && Math.abs(p[1]) <= 90) &&
    points.some(p => p[0] !== points[0][0] || p[1] !== points[0][1]);
}

export function approxRoadDistanceMeters(a: RoadPoint, b: RoadPoint): number {
  const meanLatRad = (((a[1] + b[1]) / 2) * Math.PI) / 180;
  const metersPerDegLng = Math.max(1e-6, 111320 * Math.cos(meanLatRad));
  const dx = (b[0] - a[0]) * metersPerDegLng;
  const dy = (b[1] - a[1]) * 111320;
  return Math.hypot(dx, dy);
}

/**
 * Collects all vertices across visible road features for GPU vertex rendering
 * and snapping/connecting interactions.
 */
export function collectVisibleRoadVertices(
  features: readonly RoadFeature[]
): RoadVertexInfo[] {
  const result: RoadVertexInfo[] = [];
  for (const feature of features) {
    const roadId = feature.properties?.id;
    const coords = feature.geometry?.coordinates as RoadPoint[] | undefined;
    if (!roadId || !coords || !validRoadLine(coords)) continue;
    const count = coords.length;
    for (let i = 0; i < count; i++) {
      result.push({
        roadId,
        vertexIndex: i,
        point: [coords[i][0], coords[i][1]],
        isEndpoint: i === 0 || i === count - 1,
        vertexCount: count,
      });
    }
  }
  return result;
}

/**
 * Finds the nearest existing road vertex within `maxDistanceMeters`.
 * Slightly prefers road endpoints when two candidates are nearly coincident.
 */
export function findNearestRoadVertex(
  features: readonly RoadFeature[],
  clickPoint: RoadPoint,
  options?: { maxDistanceMeters?: number; preferEndpoints?: boolean }
): NearestRoadVertexMatch | null {
  if (
    !Array.isArray(clickPoint) ||
    clickPoint.length !== 2 ||
    !Number.isFinite(clickPoint[0]) ||
    !Number.isFinite(clickPoint[1])
  ) {
    return null;
  }

  const maxDist = options?.maxDistanceMeters ?? 8;
  const preferEndpoints = options?.preferEndpoints !== false;
  let best: NearestRoadVertexMatch | null = null;

  for (const feature of features) {
    const roadId = feature.properties?.id;
    const coords = feature.geometry?.coordinates as RoadPoint[] | undefined;
    if (!roadId || !coords || !validRoadLine(coords)) continue;
    const count = coords.length;
    for (let i = 0; i < count; i++) {
      const pt = coords[i];
      const dist = approxRoadDistanceMeters(clickPoint, pt);
      if (dist > maxDist) continue;
      const isEndpoint = i === 0 || i === count - 1;
      if (
        !best ||
        dist < best.distanceMeters - 0.25 ||
        (preferEndpoints &&
          isEndpoint &&
          !best.isEndpoint &&
          Math.abs(dist - best.distanceMeters) <= 0.5)
      ) {
        best = {
          roadId,
          vertexIndex: i,
          point: [pt[0], pt[1]],
          isEndpoint,
          vertexCount: count,
          distanceMeters: dist,
        };
      }
    }
  }

  return best;
}

/**
 * Unified snap target resolver for road drawing, 2-point connecting, and point placement.
 * Priority: existing road vertex > projected point on nearest road segment > free ground point.
 */
export function resolveRoadSnapTarget(
  features: readonly RoadFeature[],
  clickPoint: RoadPoint,
  options?: {
    vertexSnapMeters?: number;
    segmentSnapMeters?: number;
    allowSegmentSnap?: boolean;
    allowFreePoint?: boolean;
    minVertexDistanceMeters?: number;
  }
): RoadSnapTarget | null {
  if (
    !Array.isArray(clickPoint) ||
    clickPoint.length !== 2 ||
    !Number.isFinite(clickPoint[0]) ||
    !Number.isFinite(clickPoint[1])
  ) {
    return null;
  }

  const vertexSnapMeters = options?.vertexSnapMeters ?? 6;
  const segmentSnapMeters = options?.segmentSnapMeters ?? 4.5;
  const allowSegmentSnap = options?.allowSegmentSnap !== false;

  const vertexHit = findNearestRoadVertex(features, clickPoint, {
    maxDistanceMeters: vertexSnapMeters,
  });
  if (vertexHit) {
    return {
      kind: "vertex",
      ...vertexHit,
    };
  }

  if (allowSegmentSnap) {
    let bestSeg: Extract<RoadSnapTarget, { kind: "segment" }> | null = null;
    for (const feature of features) {
      const roadId = feature.properties?.id;
      const coords = feature.geometry?.coordinates as RoadPoint[] | undefined;
      if (!roadId || !coords || !validRoadLine(coords)) continue;
      const match = findNearestRoadSegment(coords, clickPoint, {
        minVertexDistanceMeters: options?.minVertexDistanceMeters,
      });
      if (!match || match.distanceMeters > segmentSnapMeters) continue;
      if (!bestSeg || match.distanceMeters < bestSeg.distanceMeters) {
        bestSeg = {
          kind: "segment",
          roadId,
          segmentIndex: match.segmentIndex,
          insertIndex: match.insertIndex,
          point: match.point,
          distanceMeters: match.distanceMeters,
          tooCloseToVertex: match.tooCloseToVertex,
        };
      }
    }
    if (bestSeg) {
      return bestSeg;
    }
  }

  if (options?.allowFreePoint) {
    return {
      kind: "free",
      point: [
        Number(clickPoint[0].toFixed(7)),
        Number(clickPoint[1].toFixed(7)),
      ],
    };
  }

  return null;
}

/**
 * Creates a new custom road connecting `startPoint` to `endPoint` without mutating
 * `data` or modifying/hiding any existing base or custom road.
 */
export function createConnectedRoad(
  data: RoadEdits,
  startPoint: RoadPoint,
  endPoint: RoadPoint,
  options: {
    id: string;
    road_type?: RoadType;
    width?: number;
    name?: string;
    minLengthMeters?: number;
  }
): CreateConnectedRoadResult {
  const roads = roadFields(data);
  const coordinates: RoadPoint[] = [
    [startPoint[0], startPoint[1]],
    [endPoint[0], endPoint[1]],
  ];
  if (!validRoadLine(coordinates)) {
    return {
      edits: roads,
      road: null,
      created: false,
      reason: "invalid_line",
    };
  }
  const minLen = options.minLengthMeters ?? 0.25;
  if (approxRoadDistanceMeters(coordinates[0], coordinates[1]) < minLen) {
    return {
      edits: roads,
      road: null,
      created: false,
      reason: "too_short",
    };
  }

  const roadType: RoadType = options.road_type ?? "internal";
  const width =
    options.width !== undefined &&
    Number.isFinite(options.width) &&
    options.width > 0
      ? options.width
      : ROAD_TYPE_DEFAULT_WIDTH[roadType];

  const road: CustomRoad = {
    id: options.id,
    name: options.name ?? "ถนนเชื่อมต่อ",
    width,
    road_type: roadType,
    coordinates,
  };

  return {
    edits: {
      ...roads,
      custom_roads: [...roads.custom_roads, road],
    },
    road,
    created: true,
  };
}

/**
 * Projects `clickPoint` onto the nearest segment of a road LineString using
 * local meter coordinates and flags when the projected spot is too close to an
 * existing vertex (preventing duplicate bend points).
 */
export function findNearestRoadSegment(
  coords: readonly RoadPoint[],
  clickPoint: RoadPoint,
  options?: { minVertexDistanceMeters?: number }
): NearestRoadSegmentMatch | null {
  if (!validRoadLine(coords)) return null;
  if (
    !Array.isArray(clickPoint) ||
    clickPoint.length !== 2 ||
    !Number.isFinite(clickPoint[0]) ||
    !Number.isFinite(clickPoint[1])
  ) {
    return null;
  }

  const minVertexDist = options?.minVertexDistanceMeters ?? 0.35;
  const refLatRad = (clickPoint[1] * Math.PI) / 180;
  const metersPerDegLng = Math.max(1e-6, 111320 * Math.cos(refLatRad));

  let best: NearestRoadSegmentMatch | null = null;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const abx = (b[0] - a[0]) * metersPerDegLng;
    const aby = (b[1] - a[1]) * 111320;
    const apx = (clickPoint[0] - a[0]) * metersPerDegLng;
    const apy = (clickPoint[1] - a[1]) * 111320;
    const abLenSq = abx * abx + aby * aby;

    const rawT = abLenSq > 1e-12 ? (apx * abx + apy * aby) / abLenSq : 0;
    const t = Math.max(0, Math.min(1, rawT));
    const projPoint: RoadPoint = [
      Number((a[0] + t * (b[0] - a[0])).toFixed(7)),
      Number((a[1] + t * (b[1] - a[1])).toFixed(7)),
    ];
    const distM = Math.hypot(apx - abx * t, apy - aby * t);

    if (!best || distM < best.distanceMeters) {
      const tooCloseToVertex =
        approxRoadDistanceMeters(projPoint, a) < minVertexDist ||
        approxRoadDistanceMeters(projPoint, b) < minVertexDist;
      best = {
        segmentIndex: i,
        insertIndex: i + 1,
        point: projPoint,
        distanceMeters: distM,
        t,
        tooCloseToVertex,
      };
    }
  }

  return best;
}

/**
 * Pure zero-metadata bend-point insertion into a LineString coordinate array.
 * Never mutates the input array and refuses to insert duplicate vertices.
 */
export function insertRoadBendPoint(
  coords: readonly RoadPoint[],
  clickPoint: RoadPoint,
  options?: { minVertexDistanceMeters?: number }
): InsertRoadBendResult {
  const match = findNearestRoadSegment(coords, clickPoint, options);
  if (!match) {
    return {
      coordinates: coords.map(([lng, lat]) => [lng, lat] as RoadPoint),
      insertedIndex: -1,
      point: clickPoint,
      inserted: false,
      reason: "invalid_line",
    };
  }
  if (match.tooCloseToVertex) {
    return {
      coordinates: coords.map(([lng, lat]) => [lng, lat] as RoadPoint),
      insertedIndex: -1,
      point: match.point,
      inserted: false,
      reason: "duplicate_vertex",
    };
  }

  const next = coords.map(([lng, lat]) => [lng, lat] as RoadPoint);
  next.splice(match.insertIndex, 0, match.point);
  return {
    coordinates: next,
    insertedIndex: match.insertIndex,
    point: match.point,
    inserted: true,
  };
}

/**
 * Inserts a plain `[lng, lat]` bend point onto `roadId` (either a base road via
 * `road_overrides` or a custom road via `custom_roads`) without creating any
 * `map_node`, touching `map_edges`, or affecting any other road.
 */
export function addBendPointToRoad(
  data: RoadEdits,
  base: RoadCollection,
  roadId: string,
  clickPoint: RoadPoint,
  options?: { minVertexDistanceMeters?: number }
): AddBendPointToRoadResult {
  const roads = roadFields(data);
  if (roads.hidden_road_ids.includes(roadId)) {
    return { edits: roads, insertedIndex: -1, point: clickPoint, inserted: false, reason: "road_not_found" };
  }

  const merged = mergeVisualRoads(base, roads);
  const feature = merged.features.find(f => f.properties.id === roadId);
  if (!feature) {
    return { edits: roads, insertedIndex: -1, point: clickPoint, inserted: false, reason: "road_not_found" };
  }

  const currentCoords = feature.geometry.coordinates as RoadPoint[];
  const result = insertRoadBendPoint(currentCoords, clickPoint, options);
  if (!result.inserted) {
    return {
      edits: roads,
      insertedIndex: -1,
      point: result.point,
      inserted: false,
      reason: result.reason,
    };
  }

  return {
    edits: changeRoad(roads, roadId, { coordinates: result.coordinates }),
    insertedIndex: result.insertedIndex,
    point: result.point,
    inserted: true,
  };
}

export function roadStyle(scope: RoadFeature["properties"]["scope"], edit?: RoadOverride) {
  const kind = edit?.road_type ?? scope;
  const [fill, border] = kind === "main" || kind === "major" ? [9, 3.5] :
    kind === "external" ? [5, 3] : kind === "walkway" ? [3, 3] : [6, 3.5];
  const width = edit?.width && Number.isFinite(edit.width) && edit.width > 0 ? edit.width : fill;
  const isHex = (v: string | undefined): v is string => Boolean(v && /^#[0-9a-f]{6}$/i.test(v));
  const color = (v: string | undefined, fallback: string) => (isHex(v) ? v : fallback);
  return {
    width,
    casing_width: width + border,
    color: color(edit?.color, DEFAULT_ROAD_FILL_COLOR),
    casing_color: color(edit?.casing_color, DEFAULT_ROAD_CASING_COLOR),
    has_custom_casing_color: isHex(edit?.casing_color),
  };
}

export interface RoadCasingPaintConfig {
  casingColor: unknown[];
  casingOpacity: number;
  fillOpacity: number;
}

/**
 * Computes MapLibre paint properties for road casing & fill layers.
 * - Normal mode (Admin non-road modes + Public 2D/3D): `#8A9BB0` default casing, opacity `0.95`.
 * - Active `edit_roads` mode: emphasizes default casing to `#64748B` (opacity `1.0`)
 *   while strictly preserving any admin-customized `casing_color`.
 */
export function getRoadCasingPaint(
  isEditingRoads: boolean,
  options?: { showSatelliteUnderlay?: boolean; routeOnlyMode?: boolean }
): RoadCasingPaintConfig {
  const satOn = Boolean(options?.showSatelliteUnderlay);
  const routeOnly = Boolean(options?.routeOnlyMode);
  const casingColor = isEditingRoads
    ? [
        "case",
        ["==", ["get", "has_custom_casing_color"], true],
        ["get", "casing_color"],
        ROAD_EDIT_CASING_COLOR,
      ]
    : ["get", "casing_color"];
  const casingOpacity = satOn
    ? 0.25
    : routeOnly
      ? 0.75
      : isEditingRoads
        ? ROAD_EDIT_CASING_OPACITY
        : DEFAULT_ROAD_CASING_OPACITY;
  const fillOpacity = satOn ? 0.25 : routeOnly ? 0.75 : 1;
  return { casingColor, casingOpacity, fillOpacity };
}

// Always merge from the original dataset. Hidden roads retain their edits for restoration.
export function mergeVisualRoads(base: RoadCollection, edits?: RoadEdits | null): RoadCollection {
  const hidden = new Set(edits?.hidden_road_ids);
  const ids = new Set(base.features.map(f => f.properties.id));
  const features: RoadFeature[] = [];
  const add = (feature: RoadFeature, edit?: RoadOverride) => {
    const p = feature.properties;
    const scope = edit?.road_type === "main" ? "major" : edit?.road_type ? "internal" : p.scope;
    features.push({
      type: "Feature",
      properties: {
        ...p, scope, name: edit?.name ?? p.name, road_type: edit?.road_type,
        ...roadStyle(scope, edit),
      },
      geometry: {
        type: "LineString",
        coordinates: edit?.coordinates && validRoadLine(edit.coordinates)
          ? edit.coordinates : feature.geometry.coordinates,
      },
    });
  };
  for (const f of base.features) {
    const id = f.properties.id;
    if (!hidden.has(id)) add(f, edits?.road_overrides?.[id]);
  }
  for (const r of edits?.custom_roads ?? []) {
    if (!r?.id?.trim() || ids.has(r.id) || /^road-\d+$/.test(r.id) ||
        !validRoadLine(r.coordinates) || !Number.isFinite(r.width) || r.width <= 0) continue;
    ids.add(r.id);
    add({
      type: "Feature",
      geometry: { type: "LineString", coordinates: r.coordinates },
      properties: { id: r.id, name: r.name ?? "", scope: "internal", highway: "service" },
    }, r);
  }
  return { type: "FeatureCollection", features };
}

export const visualRoadLayers: LineLayerSpecification[] = [];
for (const group of ["external", "internal"]) {
  for (const part of ["casing", "fill"]) {
    const casing = part === "casing";
    visualRoadLayers.push({
      id: `roads-${group}-${part}`,
      type: "line", source: "roads",
      filter: group === "internal"
        ? ["==", ["get", "scope"], "internal"] : ["!=", ["get", "scope"], "internal"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", casing ? "casing_color" : "color"],
        "line-width": ["get", casing ? "casing_width" : "width"],
        "line-opacity": casing ? DEFAULT_ROAD_CASING_OPACITY : 1,
      },
    });
  }
}
export const visualRoadLayerIds = visualRoadLayers.map(l => l.id);

export * from "./roadTopology";
