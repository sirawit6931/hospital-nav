import { mergeVisualRoads, type RoadEdits, type RoadType } from "./visualRoads";
import type { MapNode } from "./api";
import { calculateDistanceMeters, classifyBuilding } from "./hospital";
import {
  classifyBuildingLabelTier,
  computeBuildingLabelSortKey,
  formatMapBuildingLabel,
  type BuildingLabelTier,
} from "./mapLabels";

export type MapViewMode = "3d" | "satellite" | "street";

/** Stepped 10% opacity buckets (1..9 => 0.1..0.9; 10 => default opaque 1.0). */
export const BUILDING_OPACITY_BUCKETS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function normalizeBuildingOpacity(raw?: number | null): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 1;
  return Math.max(0.1, Math.min(1, Math.round(raw * 100) / 100));
}

export function computeOpacityBucket(raw?: number | null): number {
  const normalized = normalizeBuildingOpacity(raw);
  return Math.max(1, Math.min(10, Math.round(normalized * 10)));
}

export interface GeoJSONPolygonFeature<P = Record<string, unknown>> {
  type: "Feature";
  id?: string | number;
  properties: P;
  geometry: {
    type: "Polygon";
    coordinates: number[][][];
  };
}

export interface GeoJSONLineFeature<P = Record<string, unknown>> {
  type: "Feature";
  properties: P;
  geometry: {
    type: "LineString";
    coordinates: number[][];
  };
}

export interface GeoJSONPointFeature<P = Record<string, unknown>> {
  type: "Feature";
  properties: P;
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
}

export interface Building3DProps {
  id: string;
  name: string;
  short_name: string;
  category:
    | "er"
    | "opd"
    | "specialty"
    | "diagnostic"
    | "maternal_child"
    | "support";
  levels: number;
  height: number;
  base_height: number;
  priority: number;
  keywords?: string;
  indoor_guide?: string;
  color: string;
  opacity?: number;
  opacity_bucket?: number;
  source: string;
  has_helipad?: boolean;
  is_wing?: boolean;
  is_blank?: boolean;
  parent_id?: string | null;
  group_id?: string | null;
  group_name?: string | null;
  width_m?: number;
  depth_m?: number;
  angle_deg?: number;
  center_lng: number;
  center_lat: number;
  linked_node_id?: number | null;
  is_target?: boolean;
  is_selected?: boolean;
  is_disabled?: boolean;
  route_through?: boolean;
  user_inside?: boolean;
}

export interface Building3DOverride {
  id: string;
  name?: string;
  short_name?: string;
  center_lat: number;
  center_lng: number;
  width_m: number;
  depth_m: number;
  angle_deg: number;
  height: number;
  base_height: number;
  color: string;
  opacity?: number;
  hidden?: boolean;
  is_blank?: boolean;
  linked_node_id?: number | null;
  polygon_ring?: [number, number][];
  group_id?: string;
}

export interface Custom3DPart {
  id: string;
  parent_id?: string;
  name: string;
  short_name: string;
  is_wing: boolean;
  is_blank?: boolean;
  center_lat: number;
  center_lng: number;
  width_m: number;
  depth_m: number;
  angle_deg: number;
  height: number;
  base_height: number;
  color: string;
  opacity?: number;
  linked_node_id?: number | null;
  polygon_ring?: [number, number][];
  group_id?: string;
}

export type CustomMapElementKind =
  | "parking"
  | "green"
  | "water"
  | "walkway"
  | "tree"
  | "label";

export interface CustomMapElement {
  id: string;
  kind: CustomMapElementKind;
  name: string;
  is_base?: boolean;
  center_lat: number;
  center_lng: number;
  width_m?: number;
  depth_m?: number;
  angle_deg?: number;
  radius_m?: number;
  height?: number;
  base_height?: number;
  color?: string;
  polygon_ring?: [number, number][];
  group_id?: string;
}

export interface Map3DGroup {
  id: string;
  name: string;
  linked_node_id?: number | null;
  hidden?: boolean;
  locked?: boolean;
  angle_deg?: number;
  notes?: string;
}

export interface WalkwayLineOverride {
  id: string;
  name: string;
  width_m?: number;
  coordinates: [number, number][]; // [lng, lat] pairs
}

export interface Map3DOverridesPayload extends RoadEdits {
  overrides: Record<string, Building3DOverride>;
  custom_parts: Custom3DPart[];
  custom_elements?: CustomMapElement[];
  hidden_element_ids?: string[];
  walkway_lines?: WalkwayLineOverride[];
  hidden_walkway_line_ids?: string[];
  groups?: Map3DGroup[];
  revision?: string;
  base_revision?: string;
}

export const EMPTY_MAP_3D_OVERRIDES: Map3DOverridesPayload = {
  hidden_road_ids: [],
  road_overrides: {},
  custom_roads: [],
  overrides: {},
  custom_parts: [],
  custom_elements: [],
  hidden_element_ids: [],
  walkway_lines: [],
  hidden_walkway_line_ids: [],
  groups: [],
};

export const WALL_MAP_COLOR_PRESETS: { label: string; color: string }[] = [
  { label: "แดงฉุกเฉิน", color: "#A61B29" },
  { label: "เหลืองร่มธรรม", color: "#EAB308" },
  { label: "แดงเลือดหมูร่มเย็น", color: "#881337" },
  { label: "ฟ้าหัวใจฯ", color: "#4A83B4" },
  { label: "เขียวรังสีฯ", color: "#2E7D32" },
  { label: "เขียวศัลยกรรม", color: "#65A30D" },
  { label: "เขียวอมฟ้าวิเคราะห์", color: "#1F8A70" },
  { label: "น้ำเงินพัสดุ", color: "#2563EB" },
  { label: "น้ำตาลร่มโพธิ์", color: "#6D4C41" },
  { label: "ม่วงสวัสดิการ", color: "#7E3B6B" },
  { label: "ทองโบสถ์", color: "#D97706" },
  { label: "ขาวเทาอาคารทั่วไป", color: "#E2E8F0" },
];

export interface Entrance3DProps {
  id: string;
  name: string;
  kind: "water" | "parking" | "entrance" | "er_entrance" | "helipad";
}

export interface BuildingLabelProps {
  id: string;
  name: string;
  short_name: string;
  display_label: string;
  category: string;
  priority: number;
  tier: BuildingLabelTier;
  height: number;
  is_target: boolean;
  is_selected?: boolean;
  is_disabled?: boolean;
  linked_node_id: number | null;
  sort_key: number;
}

export interface SakonHospital3DDataset {
  meta: {
    name: string;
    osmCampusWayId: number;
    center: [number, number];
    bounds: [[number, number], [number, number]];
  };
  campus: {
    type: "FeatureCollection";
    features: GeoJSONPolygonFeature<{ id: string; name: string }>[];
  };
  water: {
    type: "FeatureCollection";
    features: GeoJSONPolygonFeature<{ id: string; name: string }>[];
  };
  greens: {
    type: "FeatureCollection";
    features: GeoJSONPolygonFeature<{ id: string; name: string }>[];
  };
  parking: {
    type: "FeatureCollection";
    features: GeoJSONPolygonFeature<{
      id: string;
      name: string;
      short_name?: string;
    }>[];
  };
  roads: {
    type: "FeatureCollection";
    features: GeoJSONLineFeature<{
      id: string;
      highway: string;
      name: string;
      scope: "internal" | "major" | "external";
      road_type?: RoadType;
      width?: number;
      casing_width?: number;
      color?: string;
      casing_color?: string;
      has_custom_casing_color?: boolean;
    }>[];
  };
  walkways: {
    type: "FeatureCollection";
    features: GeoJSONPolygonFeature<{
      id: string;
      name: string;
      height: number;
      base_height?: number;
    }>[];
  };
  covered_walkway_lines?: {
    type: "FeatureCollection";
    features: GeoJSONLineFeature<{ id: string; name: string }>[];
  };
  trees?: {
    type: "FeatureCollection";
    features: GeoJSONPolygonFeature<{
      id: string;
      base_height: number;
      height: number;
      color: string;
    }>[];
  };
  buildings: {
    type: "FeatureCollection";
    features: GeoJSONPolygonFeature<Building3DProps>[];
  };
  labels: {
    type: "FeatureCollection";
    features: GeoJSONPointFeature<{
      id: string;
      name: string;
      short_name: string;
      category: string;
      priority: number;
      height: number;
    }>[];
  };
  entrances: {
    type: "FeatureCollection";
    features: GeoJSONPointFeature<Entrance3DProps>[];
  };
}

export function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function ccw(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): boolean {
  return (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

/**
 * Detects whether an active walking route passes through (or enters the ground floor of) a building polygon.
 * Used to render that 3D building at opacity 0.35 so the ground-floor walking route stays clearly visible.
 */
export function routePassesThroughRing(
  routePath: [number, number][] | null,
  ring: number[][]
): boolean {
  if (!routePath || routePath.length < 2 || !ring || ring.length < 4) {
    return false;
  }

  // Check intermediate points & segment midpoints inside polygon, or segment crossing polygon edges
  for (let i = 0; i < routePath.length; i++) {
    const [lat, lng] = routePath[i];
    if (pointInRing(lng, lat, ring)) {
      return true;
    }
  }

  for (let i = 0; i < routePath.length - 1; i++) {
    const [lat1, lng1] = routePath[i];
    const [lat2, lng2] = routePath[i + 1];

    // Midpoint check catches chords crossing inside the building
    if (pointInRing((lng1 + lng2) * 0.5, (lat1 + lat2) * 0.5, ring)) {
      return true;
    }

    // Segment-edge intersection check
    for (let j = 0; j < ring.length - 1; j++) {
      if (
        segmentsIntersect(
          lng1,
          lat1,
          lng2,
          lat2,
          ring[j][0],
          ring[j][1],
          ring[j + 1][0],
          ring[j + 1][1]
        )
      ) {
        return true;
      }
    }
  }

  return false;
}

function pointToSegmentDistMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((pLat * Math.PI) / 180);
  const ax = (aLng - pLng) * metersPerDegLng;
  const ay = (aLat - pLat) * metersPerDegLat;
  const bx = (bLng - pLng) * metersPerDegLng;
  const by = (bLat - pLat) * metersPerDegLat;
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  let t = 0;
  if (lenSq > 1e-9) {
    t = Math.max(0, Math.min(1, ((-ax) * abx + (-ay) * aby) / lenSq));
  }
  const sx = ax + t * abx;
  const sy = ay + t * aby;
  return Math.hypot(sx, sy);
}

/**
 * Checks whether a polyline (route or chase-camera sightline) intersects OR passes within
 * `bufferMeters` of a 3D building polygon ring. Used during Active Navigation to auto-fade
 * flanking/foreground buildings so they never occlude the walking path or user arrow.
 */
export function routeNearRing(
  path: [number, number][] | null,
  ring: number[][],
  bufferMeters = 14
): boolean {
  if (!path || path.length < 2 || !ring || ring.length < 4) {
    return false;
  }

  // Fast bounding-box pre-filter
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const lng = ring[i][0];
    const lat = ring[i][1];
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const padLat = (bufferMeters + 2) / 111320;
  const padLng = (bufferMeters + 2) / (111320 * Math.cos((((minLat + maxLat) * 0.5) * Math.PI) / 180));

  let bboxOverlaps = false;
  for (let i = 0; i < path.length - 1; i++) {
    const segMinLat = Math.min(path[i][0], path[i + 1][0]);
    const segMaxLat = Math.max(path[i][0], path[i + 1][0]);
    const segMinLng = Math.min(path[i][1], path[i + 1][1]);
    const segMaxLng = Math.max(path[i][1], path[i + 1][1]);
    if (
      segMaxLat >= minLat - padLat &&
      segMinLat <= maxLat + padLat &&
      segMaxLng >= minLng - padLng &&
      segMinLng <= maxLng + padLng
    ) {
      bboxOverlaps = true;
      break;
    }
  }
  if (!bboxOverlaps) return false;

  if (routePassesThroughRing(path, ring)) {
    return true;
  }

  // Check distance from every polygon vertex to each path segment
  for (let j = 0; j < ring.length - 1; j++) {
    const vLng = ring[j][0];
    const vLat = ring[j][1];
    for (let i = 0; i < path.length - 1; i++) {
      if (
        pointToSegmentDistMeters(
          vLat,
          vLng,
          path[i][0],
          path[i][1],
          path[i + 1][0],
          path[i + 1][1]
        ) <= bufferMeters
      ) {
        return true;
      }
    }
  }

  // Check distance from every path vertex to each polygon edge
  for (let i = 0; i < path.length; i++) {
    const [pLat, pLng] = path[i];
    for (let j = 0; j < ring.length - 1; j++) {
      if (
        pointToSegmentDistMeters(
          pLat,
          pLng,
          ring[j][1],
          ring[j][0],
          ring[j + 1][1],
          ring[j + 1][0]
        ) <= bufferMeters
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Computes the shortest distance in meters from `point` ([lat, lng]) to a polygon ring's edge.
 * Returns 0 when the point is inside the polygon.
 */
function distancePointToRingMeters(
  pLat: number,
  pLng: number,
  ring: number[][]
): number {
  if (!ring || ring.length < 4) return Infinity;
  if (pointInRing(pLng, pLat, ring)) return 0;

  let minDist = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const d = pointToSegmentDistMeters(
      pLat,
      pLng,
      ring[i][1],
      ring[i][0],
      ring[i + 1][1],
      ring[i + 1][0]
    );
    if (d < minDist) minDist = d;
  }
  return minDist;
}

/**
 * Returns sorted unique IDs of 3D building features whose footprint edge is within `maxM` meters
 * of `point` ([lat, lng]) — including 0m when inside the building.
 * Also includes parent buildings and sibling wings/roof layers sharing the same `parent_id`
 * so the entire building structure fades together without visual artifacts.
 */
export function buildingIdsNearPoint(
  features: GeoJSONPolygonFeature<Building3DProps>[],
  point: [number, number],
  maxM: number
): string[] {
  if (!features || features.length === 0 || maxM < 0) return [];
  const [pLat, pLng] = point;
  if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) return [];

  const padLat = (maxM + 4) / 111320;
  const padLng = (maxM + 4) / (111320 * Math.cos((pLat * Math.PI) / 180));

  const matchedRoots = new Set<string>();
  const matchedGroupIds = new Set<string>();
  const matchedIds = new Set<string>();

  for (const feat of features) {
    const ring = feat?.geometry?.coordinates?.[0];
    const id = feat?.properties?.id;
    if (!ring || ring.length < 4 || !id) continue;

    // Fast bounding-box pre-check
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      const lng = ring[i][0];
      const lat = ring[i][1];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
    if (
      pLat < minLat - padLat ||
      pLat > maxLat + padLat ||
      pLng < minLng - padLng ||
      pLng > maxLng + padLng
    ) {
      continue;
    }

    if (distancePointToRingMeters(pLat, pLng, ring) <= maxM) {
      matchedIds.add(id);
      const parentId = feat.properties.parent_id;
      matchedRoots.add(parentId || id);
      if (feat.properties.group_id) {
        matchedGroupIds.add(feat.properties.group_id);
      }
    }
  }

  if (matchedRoots.size === 0 && matchedGroupIds.size === 0) return [];

  // Expand to include main building + all wings/crowns sharing the same parent_id or group_id
  for (const feat of features) {
    const id = feat?.properties?.id;
    if (!id) continue;
    const parentId = feat.properties.parent_id;
    const groupId = feat.properties.group_id;
    if (
      matchedRoots.has(id) ||
      (parentId && matchedRoots.has(parentId)) ||
      (groupId && matchedGroupIds.has(groupId))
    ) {
      matchedIds.add(id);
    }
  }

  return Array.from(matchedIds).sort();
}

/**
 * Builds a ground-projected sightline segment from the chase camera behind the user
 * to the user's current position, so foreground buildings standing between camera and user auto-fade.
 */
export function buildCameraOcclusionRay(
  userCoords: [number, number],
  headingDeg: number,
  behindMeters = 38
): [number, number][] {
  const [lat, lng] = userCoords;
  const behindRad = (((headingDeg + 180) % 360) * Math.PI) / 180;
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((lat * Math.PI) / 180);
  const camLat = lat + (Math.cos(behindRad) * behindMeters) / metersPerDegLat;
  const camLng = lng + (Math.sin(behindRad) * behindMeters) / metersPerDegLng;
  return [
    [camLat, camLng],
    [lat, lng],
  ];
}

function inferHeightFromNodeName(name: string, fallbackHeight: number): number {
  const floorMatch = name.match(/(\d+)\s*ชั้น/);
  if (floorMatch) {
    const floors = Number(floorMatch[1]);
    if (floors === 9) return 34;
    if (floors === 8) return 30;
    if (floors === 10) return 40;
    if (floors >= 1 && floors <= 20) {
      return floors * 4;
    }
  }
  return fallbackHeight;
}

function categoryColorForNode(node: MapNode): {
  category: Building3DProps["category"];
  color: string;
} {
  const info = classifyBuilding(node);
  if (info.badgeStyle.text === "#BE123C") {
    return { category: "er", color: "#E11D48" };
  }
  if (info.category === "er_opd") {
    return { category: "opd", color: "#2563EB" };
  }
  if (info.category === "diagnostic") {
    return { category: "diagnostic", color: "#0284C7" };
  }
  if (info.category === "maternal_child") {
    return { category: "maternal_child", color: "#059669" };
  }
  return { category: "specialty", color: "#0F766E" };
}

export function createRectBuildingRing(
  lat: number,
  lng: number,
  widthM = 28,
  depthM = 20,
  angleDeg = -24
): number[][] {
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * cosLat;
  const hw = Math.max(2, widthM) / 2;
  const hd = Math.max(2, depthM) / 2;
  const corners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
    [-hw, -hd],
  ];
  return corners.map(([lx, ly]) => {
    const rx = lx * cosA - ly * sinA;
    const ry = lx * sinA + ly * cosA;
    return [
      Number((lng + rx / mPerDegLng).toFixed(6)),
      Number((lat + ry / mPerDegLat).toFixed(6)),
    ];
  });
}

export function createCircleRing(
  lat: number,
  lng: number,
  radiusM = 3.5,
  segments = 10
): number[][] {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * cosLat;
  const r = Math.max(1, radiusM);
  const ring: number[][] = [];
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    ring.push([
      Number((lng + (Math.cos(theta) * r) / mPerDegLng).toFixed(6)),
      Number((lat + (Math.sin(theta) * r) / mPerDegLat).toFixed(6)),
    ]);
  }
  return ring;
}

export function closePolygonRing(ring: [number, number][]): number[][] {
  if (ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  const closed: number[][] = ring.map(([lng, lat]) => [
    Number(lng.toFixed(6)),
    Number(lat.toFixed(6)),
  ]);
  if (first[0] !== last[0] || first[1] !== last[1]) {
    closed.push([Number(first[0].toFixed(6)), Number(first[1].toFixed(6))]);
  }
  return closed;
}

export function ringCentroid(ring: [number, number][]): {
  lat: number;
  lng: number;
} {
  if (ring.length === 0) return { lat: 17.1633, lng: 104.1581 };
  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of ring) {
    sumLng += lng;
    sumLat += lat;
  }
  return {
    lng: Number((sumLng / ring.length).toFixed(6)),
    lat: Number((sumLat / ring.length).toFixed(6)),
  };
}

function createSyntheticBuildingPolygon(
  lat: number,
  lng: number,
  widthM = 28,
  depthM = 20,
  angleDeg = -24
): number[][] {
  return createRectBuildingRing(lat, lng, widthM, depthM, angleDeg);
}

/**
 * Applies saved Admin 3D overrides (extrusion width/depth/angle/height/base_height/color/position)
 * and appends admin-created custom extruded wings or buildings.
 */
export function apply3DOverrides(
  dataset: SakonHospital3DDataset,
  payload: Map3DOverridesPayload | null | undefined
): SakonHospital3DDataset {
  if (!payload) return { ...dataset, roads: mergeVisualRoads(dataset.roads) };
  const overrides = payload.overrides || {};
  const customParts = payload.custom_parts || [];
  const customElements = payload.custom_elements || [];
  const hiddenIds = new Set(payload.hidden_element_ids || []);
  const groupById = new Map<string, Map3DGroup>();
  for (const g of payload.groups || []) {
    if (g?.id) groupById.set(g.id, g);
  }

  const updatedBuildings: GeoJSONPolygonFeature<Building3DProps>[] = [];
  for (const feat of dataset.buildings.features) {
    const ov = overrides[feat.properties.id];
    if (!ov) {
      const baseOp = normalizeBuildingOpacity(feat.properties.opacity);
      updatedBuildings.push({
        ...feat,
        properties: {
          ...feat.properties,
          opacity: baseOp,
          opacity_bucket: computeOpacityBucket(baseOp),
        },
      });
      continue;
    }
    const ovGroup = ov.group_id ? groupById.get(ov.group_id) : undefined;
    if (ov.hidden || ovGroup?.hidden) {
      continue;
    }
    const nextLat = ov.center_lat ?? feat.properties.center_lat;
    const nextLng = ov.center_lng ?? feat.properties.center_lng;
    const nextW = ov.width_m ?? feat.properties.width_m ?? 28;
    const nextD = ov.depth_m ?? feat.properties.depth_m ?? 20;
    const nextAngle = ov.angle_deg ?? feat.properties.angle_deg ?? -24;
    const hasCustomRing =
      Array.isArray(ov.polygon_ring) && ov.polygon_ring.length >= 3;
    const centroid = hasCustomRing
      ? ringCentroid(ov.polygon_ring!)
      : { lat: nextLat, lng: nextLng };

    updatedBuildings.push({
      ...feat,
      properties: {
        ...feat.properties,
        name: ov.name || feat.properties.name,
        short_name:
          ov.short_name !== undefined
            ? ov.short_name
            : ov.is_blank
              ? ""
              : feat.properties.short_name,
        center_lat: centroid.lat,
        center_lng: centroid.lng,
        width_m: nextW,
        depth_m: nextD,
        angle_deg: nextAngle,
        height: ov.height ?? feat.properties.height,
        base_height: ov.base_height ?? feat.properties.base_height ?? 0,
        levels: Math.max(1, Math.round((ov.height ?? feat.properties.height) / 4)),
        color: ov.color || feat.properties.color,
        opacity: normalizeBuildingOpacity(ov.opacity ?? feat.properties.opacity),
        opacity_bucket: computeOpacityBucket(ov.opacity ?? feat.properties.opacity),
        is_blank:
          ov.is_blank !== undefined
            ? ov.is_blank
            : feat.properties.is_blank ?? false,
        group_id: ovGroup ? ovGroup.id : null,
        group_name: ovGroup ? ovGroup.name : null,
        linked_node_id: ovGroup
          ? ovGroup.linked_node_id ?? null
          : ov.linked_node_id !== undefined
            ? ov.linked_node_id
            : feat.properties.linked_node_id ?? null,
      },
      geometry: {
        type: "Polygon",
        coordinates: [
          hasCustomRing
            ? closePolygonRing(ov.polygon_ring!)
            : createRectBuildingRing(nextLat, nextLng, nextW, nextD, nextAngle),
        ],
      },
    });
  }

  for (const part of customParts) {
    const partGroup = part.group_id ? groupById.get(part.group_id) : undefined;
    if (partGroup?.hidden) {
      continue;
    }
    const hasCustomRing =
      Array.isArray(part.polygon_ring) && part.polygon_ring.length >= 3;
    const centroid = hasCustomRing
      ? ringCentroid(part.polygon_ring!)
      : { lat: part.center_lat, lng: part.center_lng };
    updatedBuildings.push({
      type: "Feature",
      properties: {
        id: part.id,
        name: part.name || (part.is_blank ? "บล็อกเปล่า" : "ส่วนยื่นอาคาร 3D"),
        short_name: part.is_wing
          ? ""
          : part.is_blank
            ? (part.short_name || "").trim()
            : part.short_name || part.name || "",
        category: "support",
        levels: Math.max(1, Math.round(part.height / 4)),
        height: part.height,
        base_height: part.base_height || 0,
        priority: part.is_wing || part.is_blank ? 3 : 2,
        color: part.color || (part.is_blank ? "#94A3B8" : "#E2E8F0"),
        opacity: normalizeBuildingOpacity(part.opacity),
        opacity_bucket: computeOpacityBucket(part.opacity),
        source: "admin-custom-3d",
        is_wing: part.is_wing,
        is_blank: Boolean(part.is_blank),
        parent_id: part.parent_id || null,
        group_id: partGroup ? partGroup.id : null,
        group_name: partGroup ? partGroup.name : null,
        width_m: part.width_m,
        depth_m: part.depth_m,
        angle_deg: part.angle_deg,
        center_lat: centroid.lat,
        center_lng: centroid.lng,
        linked_node_id: partGroup
          ? partGroup.linked_node_id ?? null
          : part.linked_node_id ?? null,
      },
      geometry: {
        type: "Polygon",
        coordinates: [
          hasCustomRing
            ? closePolygonRing(part.polygon_ring!)
            : createRectBuildingRing(
                part.center_lat,
                part.center_lng,
                part.width_m,
                part.depth_m,
                part.angle_deg
              ),
        ],
      },
    });
  }

  // Merge custom campus elements (parking, greens, water, walkways, 3D trees, freeform labels)
  const replacementIds = (kind: CustomMapElementKind) =>
    new Set(customElements.filter((el) => el.kind === kind).map((el) => el.id));
  const parkingReplacementIds = replacementIds("parking");
  const greenReplacementIds = replacementIds("green");
  const waterReplacementIds = replacementIds("water");
  const walkwayReplacementIds = replacementIds("walkway");
  const treeReplacementIds = replacementIds("tree");
  const parkingFeatures = dataset.parking.features.filter(
    (f) => !hiddenIds.has(f.properties.id) && !parkingReplacementIds.has(f.properties.id)
  );
  const greenFeatures = dataset.greens.features.filter(
    (f) => !hiddenIds.has(f.properties.id) && !greenReplacementIds.has(f.properties.id)
  );
  const waterFeatures = dataset.water.features.filter(
    (f) => !hiddenIds.has(f.properties.id) && !waterReplacementIds.has(f.properties.id)
  );
  const walkwayFeatures = dataset.walkways.features.filter(
    (f) => !hiddenIds.has(f.properties.id) && !walkwayReplacementIds.has(f.properties.id)
  );
  const treeFeatures = (dataset.trees?.features || []).filter(
    (f) => !hiddenIds.has(f.properties.id) && !treeReplacementIds.has(f.properties.id)
  );
  const entranceFeatures = dataset.entrances.features.filter(
    (f) => !hiddenIds.has(f.properties.id)
  );

  for (const el of customElements) {
    const elGroup = el.group_id ? groupById.get(el.group_id) : undefined;
    if (hiddenIds.has(el.id) || elGroup?.hidden) continue;
    const hasRing =
      Array.isArray(el.polygon_ring) && el.polygon_ring.length >= 3;
    const centroid = hasRing
      ? ringCentroid(el.polygon_ring!)
      : { lat: el.center_lat, lng: el.center_lng };

    const getPolyRing = (defW: number, defD: number) =>
      hasRing
        ? closePolygonRing(el.polygon_ring!)
        : createRectBuildingRing(
            el.center_lat,
            el.center_lng,
            el.width_m ?? defW,
            el.depth_m ?? defD,
            el.angle_deg ?? -24
          );

    if (el.kind === "parking") {
      parkingFeatures.push({
        type: "Feature",
        properties: {
          id: el.id,
          name: el.name || "ลานจอดรถ",
          short_name: el.name || "ลานจอดรถ",
        },
        geometry: {
          type: "Polygon",
          coordinates: [getPolyRing(24, 14)],
        },
      });
      if (el.name?.trim()) {
        entranceFeatures.push({
          type: "Feature",
          properties: {
            id: `${el.id}-lbl`,
            name: el.name.trim(),
            kind: "parking",
          },
          geometry: {
            type: "Point",
            coordinates: [centroid.lng, centroid.lat],
          },
        });
      }
    } else if (el.kind === "green") {
      greenFeatures.push({
        type: "Feature",
        properties: {
          id: el.id,
          name: el.name || "สนามหญ้า",
        },
        geometry: {
          type: "Polygon",
          coordinates: [getPolyRing(20, 20)],
        },
      });
    } else if (el.kind === "water") {
      waterFeatures.push({
        type: "Feature",
        properties: {
          id: el.id,
          name: el.name || "สระน้ำ",
        },
        geometry: {
          type: "Polygon",
          coordinates: [getPolyRing(22, 16)],
        },
      });
      if (el.name?.trim()) {
        entranceFeatures.push({
          type: "Feature",
          properties: {
            id: `${el.id}-lbl`,
            name: el.name.trim(),
            kind: "water",
          },
          geometry: {
            type: "Point",
            coordinates: [centroid.lng, centroid.lat],
          },
        });
      }
    } else if (el.kind === "walkway") {
      walkwayFeatures.push({
        type: "Feature",
        properties: {
          id: el.id,
          name: el.name || "ทางเชื่อมมีหลังคา",
          height: el.height ?? 6.5,
          base_height: el.base_height ?? 3.5,
        },
        geometry: {
          type: "Polygon",
          coordinates: [getPolyRing(20, 4)],
        },
      });
    } else if (el.kind === "tree") {
      treeFeatures.push({
        type: "Feature",
        properties: {
          id: el.id,
          base_height: el.base_height ?? 1.5,
          height: el.height ?? 6,
          color: el.color || "#22c55e",
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            hasRing
              ? closePolygonRing(el.polygon_ring!)
              : createCircleRing(el.center_lat, el.center_lng, el.radius_m ?? 3.5, 16),
          ],
        },
      });
    } else if (el.kind === "label" && el.name?.trim()) {
      entranceFeatures.push({
        type: "Feature",
        properties: {
          id: el.id,
          name: el.name.trim(),
          kind: "entrance",
        },
        geometry: {
          type: "Point",
          coordinates: [el.center_lng, el.center_lat],
        },
      });
    }
  }

  // Merge edited & newly drawn orange covered walkway lines (and filter deleted ones)
  const hiddenWalkwayIds = new Set(payload.hidden_walkway_line_ids || []);
  const walkwayOverridesById = new Map<string, WalkwayLineOverride>();
  for (const wl of payload.walkway_lines || []) {
    if (wl && wl.id && Array.isArray(wl.coordinates) && wl.coordinates.length >= 2) {
      walkwayOverridesById.set(wl.id, wl);
    }
  }
  const seenWalkwayIds = new Set<string>();
  const mergedWalkwayLines: GeoJSONLineFeature<{
    id: string;
    name: string;
    width_m?: number;
  }>[] = [];

  for (const feat of dataset.covered_walkway_lines?.features || []) {
    const id = feat.properties.id;
    if (hiddenWalkwayIds.has(id)) continue;
    const ov = walkwayOverridesById.get(id);
    if (ov) {
      seenWalkwayIds.add(id);
      mergedWalkwayLines.push({
        type: "Feature",
        properties: {
          id: ov.id,
          name: ov.name || feat.properties.name,
          width_m: ov.width_m ?? 4,
        },
        geometry: {
          type: "LineString",
          coordinates: ov.coordinates.map(([lng, lat]) => [lng, lat]),
        },
      });
    } else {
      seenWalkwayIds.add(id);
      mergedWalkwayLines.push(feat);
    }
  }

  for (const wl of payload.walkway_lines || []) {
    if (
      !wl ||
      !wl.id ||
      seenWalkwayIds.has(wl.id) ||
      hiddenWalkwayIds.has(wl.id) ||
      !Array.isArray(wl.coordinates) ||
      wl.coordinates.length < 2
    ) {
      continue;
    }
    mergedWalkwayLines.push({
      type: "Feature",
      properties: {
        id: wl.id,
        name: wl.name || "ทางเชื่อมมีหลังคา",
        width_m: wl.width_m ?? 4,
      },
      geometry: {
        type: "LineString",
        coordinates: wl.coordinates.map(([lng, lat]) => [lng, lat]),
      },
    });
  }

  return {
    ...dataset,
    roads: mergeVisualRoads(dataset.roads, payload),
    buildings: {
      type: "FeatureCollection",
      features: updatedBuildings,
    },
    parking: { type: "FeatureCollection", features: parkingFeatures },
    greens: { type: "FeatureCollection", features: greenFeatures },
    water: { type: "FeatureCollection", features: waterFeatures },
    walkways: { type: "FeatureCollection", features: walkwayFeatures },
    covered_walkway_lines: {
      type: "FeatureCollection",
      features: mergedWalkwayLines,
    },
    trees: { type: "FeatureCollection", features: treeFeatures },
    entrances: { type: "FeatureCollection", features: entranceFeatures },
  };
}

export interface BoundBuildingResult {
  features: GeoJSONPolygonFeature<Building3DProps>[];
  labelFeatures: GeoJSONPointFeature<BuildingLabelProps>[];
  nodeByFeatureId: Map<string, MapNode>;
  featureIdByNodeId: Map<number, string>;
  hasRouteThroughAnyBuilding: boolean;
  userInsideBuildingName: string | null;
}

/**
 * Spatially binds live PostgreSQL `map_nodes` (is_building = true) to the 3D Sakon Nakhon Hospital
 * footprints, computes zoom-prioritized label points for MapLibre Symbol Layers, and flags buildings
 * as translucent (`route_through: true`) when crossed by the active route OR when the user's current
 * GPS position is inside that building (including all linked wings/roof tiers).
 */
export function bindMapNodesTo3DBuildings(
  dataset: SakonHospital3DDataset,
  dbBuildings: MapNode[],
  targetNodeId: number | null,
  routePath: [number, number][] | null = null,
  forceTranslucent = false,
  selectedBuildingId: string | null = null,
  userCoords: [number, number] | null = null,
  navOptions?: {
    isNavigating?: boolean;
    cameraRay?: [number, number][] | null;
    corridorBufferM?: number;
  }
): BoundBuildingResult {
  const clonedFeatures: GeoJSONPolygonFeature<Building3DProps>[] =
    dataset.buildings.features.map((f, idx) => ({
      ...f,
      id: idx + 1,
      properties: {
        ...f.properties,
        priority: f.properties.priority ?? 2,
        linked_node_id: f.properties.linked_node_id ?? null,
        is_target: false,
        is_selected: selectedBuildingId === f.properties.id,
        route_through: false,
      },
    }));

  const nodeByFeatureId = new Map<string, MapNode>();
  const featureIdByNodeId = new Map<number, string>();
  const claimedFeatureIds = new Set<string>();
  const dbNodeById = new Map<number, MapNode>();
  for (const node of dbBuildings) {
    dbNodeById.set(node.id, node);
  }

  // 0. Honor explicit admin-assigned linked_node_id first (supports multi-block buildings, groups & wings!)
  for (const f of clonedFeatures) {
    if (f.properties.is_blank && !f.properties.group_id) continue;
    const explicitId = f.properties.linked_node_id;
    if (explicitId && dbNodeById.has(explicitId)) {
      const node = dbNodeById.get(explicitId)!;
      if (node.name) {
        f.properties.name = node.name;
        if (!f.properties.is_wing) {
          f.properties.short_name = node.name;
        }
      }
      f.properties.keywords = node.keywords || f.properties.keywords;
      f.properties.indoor_guide = node.indoor_guide || f.properties.indoor_guide;
      nodeByFeatureId.set(f.properties.id, node);
      if (!featureIdByNodeId.has(node.id)) {
        featureIdByNodeId.set(node.id, f.properties.id);
      }
      f.properties.is_target = targetNodeId === node.id;
      if (node.is_active === false) {
        f.properties.is_disabled = true;
        f.properties.color = "#CBD5E1";
        f.properties.opacity_bucket = 5;
      }
      claimedFeatureIds.add(f.properties.id);
    }
  }

  for (const node of dbBuildings) {
    // Skip nodes already explicitly linked to one or more admin-customized 3D blocks
    if (featureIdByNodeId.has(node.id)) {
      continue;
    }
    let matched: GeoJSONPolygonFeature<Building3DProps> | null = null;

    // 1. Exact Point-in-Polygon containment check (skip architectural wings, grouped tiers & standalone blank blocks)
    for (const f of clonedFeatures) {
      if (
        f.properties.is_wing ||
        f.properties.is_blank ||
        f.properties.group_id ||
        claimedFeatureIds.has(f.properties.id)
      ) {
        continue;
      }
      const ring = f.geometry.coordinates[0];
      if (ring && pointInRing(node.lng, node.lat, ring)) {
        matched = f;
        break;
      }
    }

    // 2. Fallback: nearest unclaimed main building footprint within 32 meters
    if (!matched) {
      let bestDist = 32;
      for (const f of clonedFeatures) {
        if (
          f.properties.is_wing ||
          f.properties.is_blank ||
          f.properties.group_id ||
          claimedFeatureIds.has(f.properties.id)
        ) {
          continue;
        }
        const d = calculateDistanceMeters(
          node.lat,
          node.lng,
          f.properties.center_lat,
          f.properties.center_lng
        );
        if (d < bestDist) {
          bestDist = d;
          matched = f;
        }
      }
    }

    const { category, color } = categoryColorForNode(node);

    if (matched) {
      claimedFeatureIds.add(matched.properties.id);
      if (node.name) {
        matched.properties.name = node.name;
        if (!matched.properties.is_wing) {
          matched.properties.short_name = node.name;
        }
      }
      matched.properties.category = category;
      if (!matched.properties.color) {
        matched.properties.color = color;
      }
      matched.properties.keywords = node.keywords || matched.properties.keywords;
      matched.properties.indoor_guide =
        node.indoor_guide || matched.properties.indoor_guide;
      matched.properties.linked_node_id = node.id;
      matched.properties.is_target = targetNodeId === node.id;
      if (node.is_active === false) {
        matched.properties.is_disabled = true;
        matched.properties.color = "#CBD5E1";
        matched.properties.opacity_bucket = 5;
      }

      nodeByFeatureId.set(matched.properties.id, node);
      featureIdByNodeId.set(node.id, matched.properties.id);
    }
    // Buildings not yet placed on the 3D map (no explicit linked_node_id and no matching 3D footprint)
    // intentionally do NOT spawn synthetic ghost boxes — admins place them explicitly via 3D Studio.
  }

  // Flag buildings crossed by the active route, user walking inside, or X-Ray mode ON
  let hasRouteThroughAnyBuilding = false;
  let userInsideBuildingName: string | null = null;
  const userInsideGroupIds = new Set<string>();
  const userInsideBuildingGroupIds = new Set<string>();
  const userInsideLinkedNodeIds = new Set<number>();

  // Pass 1: detect which building/wing/group the user's current position is inside
  if (userCoords) {
    const [userLat, userLng] = userCoords;
    for (const f of clonedFeatures) {
      const ring = f.geometry.coordinates[0];
      if (ring && ring.length >= 4 && pointInRing(userLng, userLat, ring)) {
        f.properties.user_inside = true;
        userInsideGroupIds.add(f.properties.id);
        if (f.properties.parent_id) {
          userInsideGroupIds.add(f.properties.parent_id);
        }
        if (f.properties.group_id) {
          userInsideBuildingGroupIds.add(f.properties.group_id);
        }
        if (f.properties.linked_node_id) {
          userInsideLinkedNodeIds.add(f.properties.linked_node_id);
        }
        if (!userInsideBuildingName && (f.properties.group_name || f.properties.short_name)) {
          userInsideBuildingName = f.properties.group_name || f.properties.short_name;
        }
      }
    }
  }

  // Pass 2: propagate translucency to the entire multi-part building (main block + all wings/roof tiers/group members),
  // plus corridor flanking buildings & camera-occluding foreground buildings during Active Navigation.
  const isNavMode = Boolean(navOptions?.isNavigating);
  const corridorBufferM = navOptions?.corridorBufferM ?? 13;
  const cameraRay = navOptions?.cameraRay ?? null;
  const occludedGroupIds = new Set<string>();
  const occludedBuildingGroupIds = new Set<string>();
  const occludedLinkedNodeIds = new Set<number>();

  if (isNavMode) {
    for (const f of clonedFeatures) {
      const ring = f.geometry.coordinates[0];
      if (!ring || ring.length < 4) continue;
      const nearCorridor =
        !f.properties.is_target &&
        Boolean(
          routePath &&
            routePath.length >= 2 &&
            routeNearRing(routePath, ring, corridorBufferM)
        );
      const blocksCamera = Boolean(
        cameraRay &&
          cameraRay.length >= 2 &&
          routeNearRing(cameraRay, ring, 7)
      );
      if (nearCorridor || blocksCamera) {
        occludedGroupIds.add(f.properties.id);
        if (f.properties.parent_id) {
          occludedGroupIds.add(f.properties.parent_id);
        }
        if (f.properties.group_id) {
          occludedBuildingGroupIds.add(f.properties.group_id);
        }
        if (f.properties.linked_node_id != null) {
          occludedLinkedNodeIds.add(f.properties.linked_node_id);
        }
      }
    }
  }

  for (const f of clonedFeatures) {
    const ring = f.geometry.coordinates[0];
    const inUserGroup =
      Boolean(f.properties.user_inside) ||
      userInsideGroupIds.has(f.properties.id) ||
      Boolean(
        f.properties.parent_id && userInsideGroupIds.has(f.properties.parent_id)
      ) ||
      Boolean(
        f.properties.group_id &&
          userInsideBuildingGroupIds.has(f.properties.group_id)
      ) ||
      Boolean(
        f.properties.linked_node_id &&
          userInsideLinkedNodeIds.has(f.properties.linked_node_id)
      );

    if (inUserGroup) {
      f.properties.user_inside = true;
      if (!userInsideBuildingName && (f.properties.group_name || f.properties.short_name)) {
        userInsideBuildingName = f.properties.group_name || f.properties.short_name;
      }
    }

    const routeCrossed = Boolean(
      routePath &&
        routePath.length >= 2 &&
        routePassesThroughRing(routePath, ring)
    );

    const inOccludedGroup =
      isNavMode &&
      (occludedGroupIds.has(f.properties.id) ||
        Boolean(
          f.properties.parent_id && occludedGroupIds.has(f.properties.parent_id)
        ) ||
        Boolean(
          f.properties.group_id &&
            occludedBuildingGroupIds.has(f.properties.group_id)
        ) ||
        Boolean(
          f.properties.linked_node_id != null &&
            occludedLinkedNodeIds.has(f.properties.linked_node_id)
        ));

    if (forceTranslucent || inUserGroup || routeCrossed || inOccludedGroup) {
      f.properties.route_through = true;
      if (routeCrossed) {
        hasRouteThroughAnyBuilding = true;
      }
    }
  }

  // Generate GeoJSON point labels for MapLibre Symbol Layers:
  // - Ungrouped features: skip architectural wings & empty labels.
  // - Grouped features: emit ONLY 1 unified label per group at the group's footprint centroid!
  const labelFeatures: GeoJSONPointFeature<BuildingLabelProps>[] = [];
  const groupedBuckets = new Map<
    string,
    GeoJSONPolygonFeature<Building3DProps>[]
  >();

  for (const f of clonedFeatures) {
    const p = f.properties;
    if (p.group_id) {
      const bucket = groupedBuckets.get(p.group_id) || [];
      bucket.push(f);
      groupedBuckets.set(p.group_id, bucket);
      continue;
    }
    if (p.is_wing || !p.short_name?.trim()) continue;
    const isTarget = Boolean(p.is_target);
    const isSelected = Boolean(p.is_selected);
    const tier = classifyBuildingLabelTier({
      id: p.id,
      name: p.name,
      short_name: p.short_name,
      category: p.category,
      priority: p.priority,
      is_target: isTarget,
      is_selected: isSelected,
      is_blank: p.is_blank,
      linked_node_id: p.linked_node_id ?? null,
    });
    const sortKey = computeBuildingLabelSortKey(
      {
        is_target: isTarget,
        is_selected: isSelected,
        linked_node_id: p.linked_node_id ?? null,
      },
      tier
    );
    const displayLabel = formatMapBuildingLabel(p.name || p.short_name, {
      shortName: p.short_name,
      mode: "overview",
      isDisabled: Boolean(p.is_disabled),
      lang: "th",
    });
    labelFeatures.push({
      type: "Feature",
      properties: {
        id: p.id,
        name: p.name,
        short_name: p.is_disabled ? `${p.short_name} (ปิดใช้งาน)` : p.short_name,
        display_label: displayLabel,
        category: p.category,
        priority: tier,
        tier,
        height: p.height,
        is_target: isTarget,
        is_selected: isSelected,
        is_disabled: Boolean(p.is_disabled),
        linked_node_id: p.linked_node_id ?? null,
        sort_key: sortKey,
      },
      geometry: {
        type: "Point",
        coordinates: [p.center_lng, p.center_lat],
      },
    });
  }

  for (const [groupId, members] of groupedBuckets.entries()) {
    if (members.length === 0) continue;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let maxH = 0;
    let isTarget = false;
    let isDisabled = false;
    let linkedNodeId: number | null = null;
    let groupDisplayName = "";
    let category: Building3DProps["category"] = "support";

    for (const m of members) {
      const p = m.properties;
      const ring = m.geometry?.coordinates?.[0];
      if (ring && ring.length >= 3) {
        for (const pt of ring) {
          if (pt[1] < minLat) minLat = pt[1];
          if (pt[1] > maxLat) maxLat = pt[1];
          if (pt[0] < minLng) minLng = pt[0];
          if (pt[0] > maxLng) maxLng = pt[0];
        }
      } else {
        if (p.center_lat < minLat) minLat = p.center_lat;
        if (p.center_lat > maxLat) maxLat = p.center_lat;
        if (p.center_lng < minLng) minLng = p.center_lng;
        if (p.center_lng > maxLng) maxLng = p.center_lng;
      }
      if (p.height > maxH) maxH = p.height;
      if (p.is_target) isTarget = true;
      if (p.is_disabled) isDisabled = true;
      if (linkedNodeId == null && p.linked_node_id) {
        linkedNodeId = p.linked_node_id;
        const dbNode = dbNodeById.get(p.linked_node_id);
        if (dbNode?.name?.trim()) {
          groupDisplayName = dbNode.name.trim();
        }
      }
      if (!groupDisplayName && p.group_name?.trim()) {
        groupDisplayName = p.group_name.trim();
      }
      if (p.category && p.category !== "support") {
        category = p.category;
      }
    }

    if (!groupDisplayName) {
      const namedMember = members.find(
        (m) => m.properties.short_name?.trim() || m.properties.name?.trim()
      );
      groupDisplayName =
        namedMember?.properties.short_name?.trim() ||
        namedMember?.properties.name?.trim() ||
        "";
    }
    if (!groupDisplayName || !Number.isFinite(minLat) || !Number.isFinite(minLng)) {
      continue;
    }

    const cLat = Number(((minLat + maxLat) * 0.5).toFixed(6));
    const cLng = Number(((minLng + maxLng) * 0.5).toFixed(6));
    const isSelected = members.some((m) => Boolean(m.properties.is_selected));
    const groupTier = classifyBuildingLabelTier({
      id: groupId,
      name: groupDisplayName,
      short_name: groupDisplayName,
      category,
      is_target: isTarget,
      is_selected: isSelected,
      linked_node_id: linkedNodeId,
    });
    const groupSortKey = computeBuildingLabelSortKey(
      {
        is_target: isTarget,
        is_selected: isSelected,
        linked_node_id: linkedNodeId,
      },
      groupTier
    );
    const groupDisplayLabel = formatMapBuildingLabel(groupDisplayName, {
      mode: "overview",
      isDisabled,
      lang: "th",
    });
    labelFeatures.push({
      type: "Feature",
      properties: {
        id: groupId,
        name: groupDisplayName,
        short_name: isDisabled
          ? `${groupDisplayName} (ปิดใช้งาน)`
          : groupDisplayName,
        display_label: groupDisplayLabel,
        category,
        priority: groupTier,
        tier: groupTier,
        height: maxH,
        is_target: isTarget,
        is_selected: isSelected,
        is_disabled: isDisabled,
        linked_node_id: linkedNodeId,
        sort_key: groupSortKey,
      },
      geometry: {
        type: "Point",
        coordinates: [cLng, cLat],
      },
    });
  }

  return {
    features: clonedFeatures,
    labelFeatures,
    nodeByFeatureId,
    featureIdByNodeId,
    hasRouteThroughAnyBuilding,
    userInsideBuildingName,
  };
}

/**
 * Estimates a default 3D extrusion height (in meters) from a building's `floor_range`
 * (e.g. "1 - 10", "4 ชั้น") or `name` (e.g. "ตึก 8 ชั้น"). Falls back to `fallbackHeight`.
 */
export function inferHeightFromBuilding(
  node: Pick<MapNode, "name" | "floor_range">,
  fallbackHeight = 14
): number {
  const rangeStr = (node.floor_range || "").trim();
  if (rangeStr) {
    const nums = rangeStr.match(/\d+/g)?.map((n) => Number(n)).filter((n) => n > 0 && n <= 30);
    if (nums && nums.length > 0) {
      const maxFloor = Math.max(...nums);
      return Math.max(8, Math.min(48, maxFloor * 4));
    }
  }
  return inferHeightFromNodeName(node.name || "", fallbackHeight);
}

/**
 * Computes which database building IDs (`map_nodes.id`) are currently represented by a real
 * (non-synthetic) 3D building footprint — either via explicit `linked_node_id` or spatial binding.
 */
export function computePlaced3DBuildingNodeIds(
  dataset: SakonHospital3DDataset | null,
  overrides3D: Map3DOverridesPayload | null | undefined,
  dbBuildings: MapNode[]
): Set<number> {
  const placed = new Set<number>();
  if (!dataset) return placed;

  const effective = apply3DOverrides(dataset, overrides3D);
  const bound = bindMapNodesTo3DBuildings(effective, dbBuildings, null);

  for (const [nodeId, featureId] of bound.featureIdByNodeId.entries()) {
    if (!featureId.startsWith("db-node-")) {
      placed.add(nodeId);
    }
  }
  return placed;
}

export interface ElementAreaMetrics {
  widthM: number;
  depthM: number;
  areaSqM: number;
  boxCenterLat: number;
  boxCenterLng: number;
  angleDeg: number;
}

/**
 * Computes bounding width/depth (meters), Shoelace area (sq.m), and bounding box center
 * for any CustomMapElement (supports both arbitrary `polygon_ring` and rectangular elements).
 */
export function computeElementAreaMetrics(
  el: CustomMapElement
): ElementAreaMetrics {
  const mPerLat = 111320;
  const mPerLng = Math.max(1, 111320 * Math.cos((el.center_lat * Math.PI) / 180));

  if (el.polygon_ring && el.polygon_ring.length >= 3) {
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [lng, lat] of el.polygon_ring) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    const boxCenterLat = (minLat + maxLat) * 0.5;
    const boxCenterLng = (minLng + maxLng) * 0.5;
    const widthM = Math.max(2, (maxLng - minLng) * mPerLng);
    const depthM = Math.max(2, (maxLat - minLat) * mPerLat);

    // Shoelace formula in local metric plane
    let sum2 = 0;
    const n = el.polygon_ring.length;
    for (let i = 0; i < n; i++) {
      const [lng1, lat1] = el.polygon_ring[i];
      const [lng2, lat2] = el.polygon_ring[(i + 1) % n];
      const x1 = (lng1 - boxCenterLng) * mPerLng;
      const y1 = (lat1 - boxCenterLat) * mPerLat;
      const x2 = (lng2 - boxCenterLng) * mPerLng;
      const y2 = (lat2 - boxCenterLat) * mPerLat;
      sum2 += x1 * y2 - x2 * y1;
    }
    const areaSqM = Math.abs(sum2) * 0.5;

    return {
      widthM: Number(widthM.toFixed(1)),
      depthM: Number(depthM.toFixed(1)),
      areaSqM: Math.round(areaSqM),
      boxCenterLat: Number(boxCenterLat.toFixed(6)),
      boxCenterLng: Number(boxCenterLng.toFixed(6)),
      angleDeg: 0,
    };
  }

  if (el.kind === "tree") {
    const r = Math.max(1, el.radius_m ?? 3.5);
    return {
      widthM: Number((r * 2).toFixed(1)),
      depthM: Number((r * 2).toFixed(1)),
      areaSqM: Math.round(Math.PI * r * r),
      boxCenterLat: el.center_lat,
      boxCenterLng: el.center_lng,
      angleDeg: 0,
    };
  }

  const widthM = Math.max(2, el.width_m ?? 26);
  const depthM = Math.max(2, el.depth_m ?? 16);
  return {
    widthM: Number(widthM.toFixed(1)),
    depthM: Number(depthM.toFixed(1)),
    areaSqM: Math.round(widthM * depthM),
    boxCenterLat: el.center_lat,
    boxCenterLng: el.center_lng,
    angleDeg: el.angle_deg ?? -24,
  };
}

/**
 * Scales every vertex of an open `[lng, lat][]` polygon ring in local rotated metric coordinates
 * around `(anchorLat, anchorLng)` by `(scaleX, scaleY)`.
 */
export function scalePolygonRingAroundAnchor(
  ring: [number, number][],
  anchorLat: number,
  anchorLng: number,
  scaleX: number,
  scaleY: number,
  angleDeg = 0
): [number, number][] {
  const mPerLat = 111320;
  const mPerLng = Math.max(1, 111320 * Math.cos((anchorLat * Math.PI) / 180));
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  return ring.map(([lng, lat]) => {
    const dx = (lng - anchorLng) * mPerLng;
    const dy = (lat - anchorLat) * mPerLat;
    // Project onto local (u, v) frame
    const u = dx * cosA + dy * sinA;
    const v = -dx * sinA + dy * cosA;
    const su = u * scaleX;
    const sv = v * scaleY;
    // Rotate back to (east, north)
    const rx = su * cosA - sv * sinA;
    const ry = su * sinA + sv * cosA;
    return [
      Number((anchorLng + rx / mPerLng).toFixed(6)),
      Number((anchorLat + ry / mPerLat).toFixed(6)),
    ];
  });
}

/**
 * Rotates every vertex of an open `[lng, lat][]` polygon ring in local metric coordinates
 * around `(centerLat, centerLng)` by `deltaDeg` degrees (clockwise-positive matching building angle convention).
 */
export function rotatePolygonRingAroundCenter(
  ring: [number, number][],
  centerLat: number,
  centerLng: number,
  deltaDeg: number
): [number, number][] {
  const mPerLat = 111320;
  const mPerLng = Math.max(1, 111320 * Math.cos((centerLat * Math.PI) / 180));
  const rad = (deltaDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  return ring.map(([lng, lat]) => {
    const dx = (lng - centerLng) * mPerLng;
    const dy = (lat - centerLat) * mPerLat;
    const rx = dx * cosA - dy * sinA;
    const ry = dx * sinA + dy * cosA;
    return [
      Number((centerLng + rx / mPerLng).toFixed(6)),
      Number((centerLat + ry / mPerLat).toFixed(6)),
    ];
  });
}
