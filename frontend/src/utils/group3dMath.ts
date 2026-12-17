import type {
  Building3DOverride,
  Custom3DPart,
  CustomMapElement,
  CustomMapElementKind,
  Map3DGroup,
  Map3DOverridesPayload,
} from "@/lib/hospital3d";
import { normalizeHexColor } from "./recentColors";

const METERS_PER_DEG_LAT = 111320;
const MIN_FOOTPRINT_M = 2;
const MAX_FOOTPRINT_M = 260;
const MIN_SCALE_FACTOR = 0.1;
const MAX_SCALE_FACTOR = 10;
const MAX_HEIGHT_M = 500;

export interface GroupGeometryMember {
  id: string;
  kind: "override" | "custom_part" | "element";
  elementKind?: CustomMapElementKind;
  center_lat: number;
  center_lng: number;
  width_m?: number;
  depth_m?: number;
  angle_deg?: number;
  radius_m?: number;
  height?: number;
  base_height?: number;
  polygon_ring?: [number, number][];
}

export interface GroupBoundsMetrics {
  centerLat: number;
  centerLng: number;
  widthM: number;
  depthM: number;
  angleDeg: number;
  minBaseHeight: number;
  maxHeight: number;
  totalHeight: number;
  center: [number, number];
  nw: [number, number];
  ne: [number, number];
  se: [number, number];
  sw: [number, number];
  n: [number, number];
  s: [number, number];
  e: [number, number];
  w: [number, number];
  rot: [number, number];
}

function round6(v: number): number {
  return Number(v.toFixed(6));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function round1(v: number): number {
  return Number(v.toFixed(1));
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function normalizeGroupAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (Object.is(a, -0)) a = 0;
  return round1(a);
}

function metersPerDegLngAt(lat: number): number {
  return Math.max(1, METERS_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
}

function rectCornersLngLat(
  lat: number,
  lng: number,
  widthM: number,
  depthM: number,
  angleDeg: number
): [number, number][] {
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const mPerLng = metersPerDegLngAt(lat);
  const hw = Math.max(MIN_FOOTPRINT_M, widthM) * 0.5;
  const hd = Math.max(MIN_FOOTPRINT_M, depthM) * 0.5;
  const corners: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return corners.map(([lx, ly]) => {
    const rx = lx * cosA - ly * sinA;
    const ry = lx * sinA + ly * cosA;
    return [round6(lng + rx / mPerLng), round6(lat + ry / METERS_PER_DEG_LAT)];
  });
}

function localOffsetToLngLat(
  cLat: number,
  cLng: number,
  u: number,
  v: number,
  angleDeg: number
): [number, number] {
  const mPerLng = metersPerDegLngAt(cLat);
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const east = u * cosA - v * sinA;
  const north = u * sinA + v * cosA;
  return [
    round6(cLng + east / mPerLng),
    round6(cLat + north / METERS_PER_DEG_LAT),
  ];
}

function openRingCentroid(ring: [number, number][]): {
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
    lng: round6(sumLng / ring.length),
    lat: round6(sumLat / ring.length),
  };
}

function defaultElementDims(kind?: CustomMapElementKind): {
  w: number;
  d: number;
} {
  if (kind === "walkway") return { w: 20, d: 4 };
  if (kind === "parking") return { w: 24, d: 14 };
  if (kind === "green") return { w: 20, d: 20 };
  if (kind === "water") return { w: 22, d: 16 };
  return { w: 24, d: 16 };
}

export function getMemberFootprintPoints(
  member: GroupGeometryMember
): [number, number][] {
  if (Array.isArray(member.polygon_ring) && member.polygon_ring.length >= 3) {
    return member.polygon_ring.map(([lng, lat]) => [lng, lat]);
  }
  if (!Number.isFinite(member.center_lat) || !Number.isFinite(member.center_lng)) {
    return [];
  }
  if (member.center_lat === 0 && member.center_lng === 0) {
    return [];
  }
  if (member.kind === "element" && member.elementKind === "label") {
    return [[member.center_lng, member.center_lat]];
  }
  if (member.kind === "element" && member.elementKind === "tree") {
    const r = Math.max(1, member.radius_m ?? 3.5);
    const mPerLng = metersPerDegLngAt(member.center_lat);
    const pts: [number, number][] = [];
    for (let i = 0; i < 8; i++) {
      const theta = (i / 8) * Math.PI * 2;
      pts.push([
        round6(member.center_lng + (Math.cos(theta) * r) / mPerLng),
        round6(member.center_lat + (Math.sin(theta) * r) / METERS_PER_DEG_LAT),
      ]);
    }
    return pts;
  }
  const fallback =
    member.kind === "element"
      ? defaultElementDims(member.elementKind)
      : { w: 24, d: 16 };
  const w =
    typeof member.width_m === "number" && member.width_m > 0
      ? member.width_m
      : fallback.w;
  const d =
    typeof member.depth_m === "number" && member.depth_m > 0
      ? member.depth_m
      : fallback.d;
  const angle =
    typeof member.angle_deg === "number" && Number.isFinite(member.angle_deg)
      ? member.angle_deg
      : -24;
  return rectCornersLngLat(member.center_lat, member.center_lng, w, d, angle);
}

export function extractGroupMembers(
  payload: Map3DOverridesPayload | null | undefined,
  groupId: string,
  options?: { includeHidden?: boolean }
): GroupGeometryMember[] {
  if (!payload || !groupId) return [];
  const members: GroupGeometryMember[] = [];
  const hiddenElements = new Set(payload.hidden_element_ids || []);

  for (const ov of Object.values(payload.overrides || {})) {
    if (ov.group_id !== groupId) continue;
    if (!options?.includeHidden && ov.hidden) continue;
    members.push({
      id: ov.id,
      kind: "override",
      center_lat: ov.center_lat,
      center_lng: ov.center_lng,
      width_m: ov.width_m,
      depth_m: ov.depth_m,
      angle_deg: ov.angle_deg,
      height: ov.height,
      base_height: ov.base_height,
      polygon_ring: ov.polygon_ring,
    });
  }

  for (const part of payload.custom_parts || []) {
    if (part.group_id !== groupId) continue;
    members.push({
      id: part.id,
      kind: "custom_part",
      center_lat: part.center_lat,
      center_lng: part.center_lng,
      width_m: part.width_m,
      depth_m: part.depth_m,
      angle_deg: part.angle_deg,
      height: part.height,
      base_height: part.base_height,
      polygon_ring: part.polygon_ring,
    });
  }

  for (const el of payload.custom_elements || []) {
    if (el.group_id !== groupId) continue;
    if (!options?.includeHidden && hiddenElements.has(el.id)) continue;
    members.push({
      id: el.id,
      kind: "element",
      elementKind: el.kind,
      center_lat: el.center_lat,
      center_lng: el.center_lng,
      width_m: el.width_m,
      depth_m: el.depth_m,
      angle_deg: el.angle_deg,
      radius_m: el.radius_m,
      height: el.height,
      base_height: el.base_height,
      polygon_ring: el.polygon_ring,
    });
  }

  return members;
}

/**
 * Pure state-transition helper for `Shift + Click` (canvas) and `Shift/Ctrl + Click` (Layers tab).
 * When starting from an empty multi-selection while a single item/group A is already selected,
 * seeds A first and then adds/toggles B so BOTH A and B end up in `multiSelectedIds`.
 */
export function toggleMultiSelection(
  prevIds: ReadonlySet<string>,
  targetId: string,
  activeSingleId?: string | null
): Set<string> {
  const next = new Set(prevIds);
  if (next.size === 0 && activeSingleId && activeSingleId !== targetId) {
    next.add(activeSingleId);
  }
  if (next.has(targetId)) {
    next.delete(targetId);
  } else {
    next.add(targetId);
  }
  return next;
}

export function extractMembersByIds(
  payload: Map3DOverridesPayload | null | undefined,
  ids: ReadonlySet<string>,
  baseBuildingFeatures?: Array<{
    properties: {
      id: string;
      center_lat: number;
      center_lng: number;
      width_m?: number;
      depth_m?: number;
      angle_deg?: number;
      height?: number;
      base_height?: number;
    };
    geometry?: { coordinates?: number[][][] };
  }>
): GroupGeometryMember[] {
  if (!payload || ids.size === 0) return [];

  // Expand any selected group IDs into their member IDs so multi-select bounding box covers flat-merge selections
  const expandedIds = new Set<string>(ids);
  const selectedGroupIds = new Set<string>();
  for (const g of payload.groups || []) {
    if (ids.has(g.id)) {
      selectedGroupIds.add(g.id);
    }
  }

  const members: GroupGeometryMember[] = [];
  const foundIds = new Set<string>();

  for (const ov of Object.values(payload.overrides || {})) {
    if (ov.hidden) continue;
    if (expandedIds.has(ov.id) || (ov.group_id && selectedGroupIds.has(ov.group_id))) {
      foundIds.add(ov.id);
      members.push({
        id: ov.id,
        kind: "override",
        center_lat: ov.center_lat,
        center_lng: ov.center_lng,
        width_m: ov.width_m,
        depth_m: ov.depth_m,
        angle_deg: ov.angle_deg,
        height: ov.height,
        base_height: ov.base_height,
        polygon_ring: ov.polygon_ring,
      });
    }
  }
  for (const part of payload.custom_parts || []) {
    if (expandedIds.has(part.id) || (part.group_id && selectedGroupIds.has(part.group_id))) {
      foundIds.add(part.id);
      members.push({
        id: part.id,
        kind: "custom_part",
        center_lat: part.center_lat,
        center_lng: part.center_lng,
        width_m: part.width_m,
        depth_m: part.depth_m,
        angle_deg: part.angle_deg,
        height: part.height,
        base_height: part.base_height,
        polygon_ring: part.polygon_ring,
      });
    }
  }
  const hiddenElements = new Set(payload.hidden_element_ids || []);
  for (const el of payload.custom_elements || []) {
    if (hiddenElements.has(el.id)) continue;
    if (expandedIds.has(el.id) || (el.group_id && selectedGroupIds.has(el.group_id))) {
      foundIds.add(el.id);
      members.push({
        id: el.id,
        kind: "element",
        elementKind: el.kind,
        center_lat: el.center_lat,
        center_lng: el.center_lng,
        width_m: el.width_m,
        depth_m: el.depth_m,
        angle_deg: el.angle_deg,
        radius_m: el.radius_m,
        height: el.height,
        base_height: el.base_height,
        polygon_ring: el.polygon_ring,
      });
    }
  }

  // Fallback for un-overridden base dataset buildings selected before grouping
  if (baseBuildingFeatures && baseBuildingFeatures.length > 0) {
    for (const feat of baseBuildingFeatures) {
      const id = feat?.properties?.id;
      if (!id || foundIds.has(id) || !expandedIds.has(id)) continue;
      if (payload.overrides?.[id]?.hidden) continue;
      const rawRing = feat.geometry?.coordinates?.[0];
      const polygonRing =
        Array.isArray(rawRing) && rawRing.length >= 4
          ? (rawRing
              .slice(0, -1)
              .map(([lng, lat]) => [lng, lat]) as [number, number][])
          : undefined;
      foundIds.add(id);
      members.push({
        id,
        kind: "override",
        center_lat: feat.properties.center_lat,
        center_lng: feat.properties.center_lng,
        width_m: feat.properties.width_m,
        depth_m: feat.properties.depth_m,
        angle_deg: feat.properties.angle_deg,
        height: feat.properties.height,
        base_height: feat.properties.base_height,
        ...(polygonRing ? { polygon_ring: polygonRing } : {}),
      });
    }
  }

  return members;
}

/**
 * Computes the Oriented Bounding Box (OBB), centroid, height range, and 8+2 handle coordinates
 * around a set of group members in meter-corrected local coordinates.
 */
export function computeGroupBounds(
  members: GroupGeometryMember[],
  preferredAngleDeg?: number
): GroupBoundsMetrics | null {
  if (!members || members.length === 0) return null;

  const allPts: [number, number][] = [];
  let minBase = Infinity;
  let maxH = -Infinity;
  let inferredAngle: number | null = null;

  for (const m of members) {
    const pts = getMemberFootprintPoints(m);
    for (const pt of pts) {
      allPts.push(pt);
    }
    if (
      inferredAngle === null &&
      typeof m.angle_deg === "number" &&
      Number.isFinite(m.angle_deg)
    ) {
      inferredAngle = m.angle_deg;
    }
    if (typeof m.base_height === "number" && Number.isFinite(m.base_height)) {
      if (m.base_height < minBase) minBase = m.base_height;
    }
    if (typeof m.height === "number" && Number.isFinite(m.height)) {
      if (m.height > maxH) maxH = m.height;
    }
  }

  if (allPts.length === 0) return null;

  const angleDeg =
    typeof preferredAngleDeg === "number" && Number.isFinite(preferredAngleDeg)
      ? normalizeGroupAngleDeg(preferredAngleDeg)
      : normalizeGroupAngleDeg(inferredAngle ?? -24);

  const ref = openRingCentroid(allPts);
  const mPerLng = metersPerDegLngAt(ref.lat);
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  for (const [lng, lat] of allPts) {
    const dx = (lng - ref.lng) * mPerLng;
    const dy = (lat - ref.lat) * METERS_PER_DEG_LAT;
    const u = dx * cosA + dy * sinA;
    const v = -dx * sinA + dy * cosA;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const widthM = round2(Math.max(MIN_FOOTPRINT_M, maxU - minU));
  const depthM = round2(Math.max(MIN_FOOTPRINT_M, maxV - minV));
  const midU = (minU + maxU) * 0.5;
  const midV = (minV + maxV) * 0.5;
  const [centerLng, centerLat] = localOffsetToLngLat(
    ref.lat,
    ref.lng,
    midU,
    midV,
    angleDeg
  );

  const hw = widthM * 0.5;
  const hd = depthM * 0.5;
  const rotStemM = Math.max(6.5, Math.min(14, hd * 0.35 + 4));

  const nw = localOffsetToLngLat(centerLat, centerLng, -hw, hd, angleDeg);
  const ne = localOffsetToLngLat(centerLat, centerLng, hw, hd, angleDeg);
  const se = localOffsetToLngLat(centerLat, centerLng, hw, -hd, angleDeg);
  const sw = localOffsetToLngLat(centerLat, centerLng, -hw, -hd, angleDeg);
  const n = localOffsetToLngLat(centerLat, centerLng, 0, hd, angleDeg);
  const s = localOffsetToLngLat(centerLat, centerLng, 0, -hd, angleDeg);
  const e = localOffsetToLngLat(centerLat, centerLng, hw, 0, angleDeg);
  const w = localOffsetToLngLat(centerLat, centerLng, -hw, 0, angleDeg);
  const rot = localOffsetToLngLat(
    centerLat,
    centerLng,
    0,
    hd + rotStemM,
    angleDeg
  );

  const safeMinBase = Number.isFinite(minBase) ? round2(Math.max(0, minBase)) : 0;
  const safeMaxH = Number.isFinite(maxH)
    ? round2(Math.max(safeMinBase, maxH))
    : 0;

  return {
    centerLat,
    centerLng,
    widthM,
    depthM,
    angleDeg,
    minBaseHeight: safeMinBase,
    maxHeight: safeMaxH,
    totalHeight: round2(Math.max(0, safeMaxH - safeMinBase)),
    center: [centerLng, centerLat],
    nw,
    ne,
    se,
    sw,
    n,
    s,
    e,
    w,
    rot,
  };
}

export function computeGroupCentroidFromPayload(
  payload: Map3DOverridesPayload | null | undefined,
  groupId: string
): { lat: number; lng: number } | null {
  if (!payload || !groupId) return null;
  const group = (payload.groups || []).find((g) => g.id === groupId);
  const members = extractGroupMembers(payload, groupId);
  const bounds = computeGroupBounds(members, group?.angle_deg);
  if (!bounds) return null;
  return { lat: bounds.centerLat, lng: bounds.centerLng };
}

/**
 * Removes any Map3DGroup that has 0 remaining members across overrides, custom_parts, and custom_elements.
 */
export function pruneEmptyGroups(
  payload: Map3DOverridesPayload
): Map3DOverridesPayload {
  const groups = payload.groups || [];
  if (groups.length === 0) return payload;

  const populatedIds = new Set<string>();
  for (const ov of Object.values(payload.overrides || {})) {
    if (ov.group_id && !ov.hidden) populatedIds.add(ov.group_id);
  }
  for (const part of payload.custom_parts || []) {
    if (part.group_id) populatedIds.add(part.group_id);
  }
  for (const el of payload.custom_elements || []) {
    if (el.group_id) populatedIds.add(el.group_id);
  }

  const nextGroups = groups.filter((g) => populatedIds.has(g.id));
  if (nextGroups.length === groups.length) return payload;
  return {
    ...payload,
    groups: nextGroups,
  };
}

/**
 * Translates every member of `groupId` by exact `(dLat, dLng)`.
 */
export function translateGroupPayload(
  payload: Map3DOverridesPayload,
  groupId: string,
  dLat: number,
  dLng: number
): Map3DOverridesPayload {
  if (!Number.isFinite(dLat) || !Number.isFinite(dLng)) return payload;
  if (Math.abs(dLat) < 1e-9 && Math.abs(dLng) < 1e-9) return payload;

  const shiftRing = (
    ring?: [number, number][]
  ): [number, number][] | undefined =>
    ring && ring.length >= 3
      ? ring.map(([lng, lat]) => [round6(lng + dLng), round6(lat + dLat)])
      : ring;

  let ovChanged = false;
  const nextOverrides: Record<string, Building3DOverride> = {
    ...(payload.overrides || {}),
  };
  for (const [k, ov] of Object.entries(nextOverrides)) {
    if (ov.group_id !== groupId) continue;
    ovChanged = true;
    nextOverrides[k] = {
      ...ov,
      center_lat: round6(ov.center_lat + dLat),
      center_lng: round6(ov.center_lng + dLng),
      ...(ov.polygon_ring ? { polygon_ring: shiftRing(ov.polygon_ring) } : {}),
    };
  }

  let partsChanged = false;
  const nextParts = (payload.custom_parts || []).map((part) => {
    if (part.group_id !== groupId) return part;
    partsChanged = true;
    return {
      ...part,
      center_lat: round6(part.center_lat + dLat),
      center_lng: round6(part.center_lng + dLng),
      ...(part.polygon_ring
        ? { polygon_ring: shiftRing(part.polygon_ring) }
        : {}),
    };
  });

  let elsChanged = false;
  const nextEls = (payload.custom_elements || []).map((el) => {
    if (el.group_id !== groupId) return el;
    elsChanged = true;
    return {
      ...el,
      center_lat: round6(el.center_lat + dLat),
      center_lng: round6(el.center_lng + dLng),
      ...(el.polygon_ring ? { polygon_ring: shiftRing(el.polygon_ring) } : {}),
    };
  });

  if (!ovChanged && !partsChanged && !elsChanged) return payload;
  return {
    ...payload,
    overrides: ovChanged ? nextOverrides : payload.overrides,
    custom_parts: partsChanged ? nextParts : payload.custom_parts,
    custom_elements: elsChanged ? nextEls : payload.custom_elements,
  };
}

function rotatePointMeterSpace(
  lat: number,
  lng: number,
  pivotLat: number,
  pivotLng: number,
  cosA: number,
  sinA: number,
  mPerLng: number
): [number, number] {
  const dx = (lng - pivotLng) * mPerLng;
  const dy = (lat - pivotLat) * METERS_PER_DEG_LAT;
  const rx = dx * cosA - dy * sinA;
  const ry = dx * sinA + dy * cosA;
  return [
    round6(pivotLng + rx / mPerLng),
    round6(pivotLat + ry / METERS_PER_DEG_LAT),
  ];
}

/**
 * Rotates every member of `groupId` around `(pivotLat, pivotLng)` by `deltaDeg` in meter-corrected space
 * (updating member centers, polygon vertices, member `angle_deg`, AND group `angle_deg`).
 */
export function rotateGroupPayload(
  payload: Map3DOverridesPayload,
  groupId: string,
  pivotLat: number,
  pivotLng: number,
  deltaDeg: number
): Map3DOverridesPayload {
  if (!Number.isFinite(deltaDeg) || Math.abs(deltaDeg) < 1e-6) return payload;
  const mPerLng = metersPerDegLngAt(pivotLat);
  const rad = (deltaDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  const rotateRing = (ring: [number, number][]): [number, number][] =>
    ring.map(([lng, lat]) =>
      rotatePointMeterSpace(lat, lng, pivotLat, pivotLng, cosA, sinA, mPerLng)
    );

  const nextOverrides: Record<string, Building3DOverride> = {
    ...(payload.overrides || {}),
  };
  for (const [k, ov] of Object.entries(nextOverrides)) {
    if (ov.group_id !== groupId) continue;
    const nextAngle = normalizeGroupAngleDeg((ov.angle_deg ?? -24) + deltaDeg);
    if (ov.polygon_ring && ov.polygon_ring.length >= 3) {
      const nextRing = rotateRing(ov.polygon_ring);
      const nextC = openRingCentroid(nextRing);
      nextOverrides[k] = {
        ...ov,
        center_lat: nextC.lat,
        center_lng: nextC.lng,
        angle_deg: nextAngle,
        polygon_ring: nextRing,
      };
    } else {
      const [nextLng, nextLat] = rotatePointMeterSpace(
        ov.center_lat,
        ov.center_lng,
        pivotLat,
        pivotLng,
        cosA,
        sinA,
        mPerLng
      );
      nextOverrides[k] = {
        ...ov,
        center_lat: nextLat,
        center_lng: nextLng,
        angle_deg: nextAngle,
      };
    }
  }

  const nextParts = (payload.custom_parts || []).map((part) => {
    if (part.group_id !== groupId) return part;
    const nextAngle = normalizeGroupAngleDeg((part.angle_deg ?? -24) + deltaDeg);
    if (part.polygon_ring && part.polygon_ring.length >= 3) {
      const nextRing = rotateRing(part.polygon_ring);
      const nextC = openRingCentroid(nextRing);
      return {
        ...part,
        center_lat: nextC.lat,
        center_lng: nextC.lng,
        angle_deg: nextAngle,
        polygon_ring: nextRing,
      };
    }
    const [nextLng, nextLat] = rotatePointMeterSpace(
      part.center_lat,
      part.center_lng,
      pivotLat,
      pivotLng,
      cosA,
      sinA,
      mPerLng
    );
    return {
      ...part,
      center_lat: nextLat,
      center_lng: nextLng,
      angle_deg: nextAngle,
    };
  });

  const nextEls = (payload.custom_elements || []).map((el) => {
    if (el.group_id !== groupId) return el;
    const nextAngle = normalizeGroupAngleDeg((el.angle_deg ?? -24) + deltaDeg);
    if (el.polygon_ring && el.polygon_ring.length >= 3) {
      const nextRing = rotateRing(el.polygon_ring);
      const nextC = openRingCentroid(nextRing);
      return {
        ...el,
        center_lat: nextC.lat,
        center_lng: nextC.lng,
        angle_deg: nextAngle,
        polygon_ring: nextRing,
      };
    }
    const [nextLng, nextLat] = rotatePointMeterSpace(
      el.center_lat,
      el.center_lng,
      pivotLat,
      pivotLng,
      cosA,
      sinA,
      mPerLng
    );
    return {
      ...el,
      center_lat: nextLat,
      center_lng: nextLng,
      angle_deg: nextAngle,
    };
  });

  const currentMembers = extractGroupMembers(payload, groupId);
  const prevGroup = (payload.groups || []).find((g) => g.id === groupId);
  const prevBounds = computeGroupBounds(currentMembers, prevGroup?.angle_deg);
  const baseAngle = prevGroup?.angle_deg ?? prevBounds?.angleDeg ?? -24;
  const nextGroupAngle = normalizeGroupAngleDeg(baseAngle + deltaDeg);

  const nextGroups = (payload.groups || []).map((g) =>
    g.id === groupId ? { ...g, angle_deg: nextGroupAngle } : g
  );

  return {
    ...payload,
    overrides: nextOverrides,
    custom_parts: nextParts,
    custom_elements: nextEls,
    groups: nextGroups,
  };
}

function scalePointAroundAnchor(
  lat: number,
  lng: number,
  anchorLat: number,
  anchorLng: number,
  scaleX: number,
  scaleY: number,
  cosA: number,
  sinA: number,
  mPerLng: number
): [number, number] {
  const dx = (lng - anchorLng) * mPerLng;
  const dy = (lat - anchorLat) * METERS_PER_DEG_LAT;
  const u = dx * cosA + dy * sinA;
  const v = -dx * sinA + dy * cosA;
  const su = u * scaleX;
  const sv = v * scaleY;
  const rx = su * cosA - sv * sinA;
  const ry = su * sinA + sv * cosA;
  return [
    round6(anchorLng + rx / mPerLng),
    round6(anchorLat + ry / METERS_PER_DEG_LAT),
  ];
}

/**
 * Scales every member of `groupId` around `(anchorLat, anchorLng)` along the group's `(u, v)` axes.
 * Safely clamps scaleX/scaleY strictly positive so footprints never collapse to zero or invert.
 */
export function scaleGroupPayload(
  payload: Map3DOverridesPayload,
  groupId: string,
  anchorLat: number,
  anchorLng: number,
  rawScaleX: number,
  rawScaleY: number,
  boxAngleDeg: number
): Map3DOverridesPayload {
  const members = extractGroupMembers(payload, groupId);
  const bounds = computeGroupBounds(members, boxAngleDeg);
  if (!bounds) return payload;

  const minSX = Math.max(
    MIN_SCALE_FACTOR,
    MIN_FOOTPRINT_M / Math.max(MIN_FOOTPRINT_M, bounds.widthM)
  );
  const maxSX = Math.min(
    MAX_SCALE_FACTOR,
    MAX_FOOTPRINT_M / Math.max(MIN_FOOTPRINT_M, bounds.widthM)
  );
  const minSY = Math.max(
    MIN_SCALE_FACTOR,
    MIN_FOOTPRINT_M / Math.max(MIN_FOOTPRINT_M, bounds.depthM)
  );
  const maxSY = Math.min(
    MAX_SCALE_FACTOR,
    MAX_FOOTPRINT_M / Math.max(MIN_FOOTPRINT_M, bounds.depthM)
  );

  const scaleX = clamp(
    Number.isFinite(rawScaleX) && rawScaleX > 0 ? rawScaleX : 1,
    minSX,
    Math.max(minSX, maxSX)
  );
  const scaleY = clamp(
    Number.isFinite(rawScaleY) && rawScaleY > 0 ? rawScaleY : 1,
    minSY,
    Math.max(minSY, maxSY)
  );

  if (Math.abs(scaleX - 1) < 1e-4 && Math.abs(scaleY - 1) < 1e-4) {
    return payload;
  }

  const mPerLng = metersPerDegLngAt(anchorLat);
  const rad = (boxAngleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const isUniform = Math.abs(scaleX - scaleY) < 1e-3;

  const scaleRing = (ring: [number, number][]): [number, number][] =>
    ring.map(([lng, lat]) =>
      scalePointAroundAnchor(
        lat,
        lng,
        anchorLat,
        anchorLng,
        scaleX,
        scaleY,
        cosA,
        sinA,
        mPerLng
      )
    );

  const scaleRectFields = (
    centerLat: number,
    centerLng: number,
    widthM: number,
    depthM: number,
    memberAngleDeg: number
  ): {
    center_lat: number;
    center_lng: number;
    width_m: number;
    depth_m: number;
    polygon_ring?: [number, number][];
  } => {
    const rel = (((memberAngleDeg - boxAngleDeg) % 180) + 180) % 180;
    const aligned0 = rel < 1.5 || rel > 178.5;
    const aligned90 = Math.abs(rel - 90) < 1.5;

    if (isUniform || aligned0 || aligned90) {
      const [nextLng, nextLat] = scalePointAroundAnchor(
        centerLat,
        centerLng,
        anchorLat,
        anchorLng,
        scaleX,
        scaleY,
        cosA,
        sinA,
        mPerLng
      );
      const sx = aligned90 ? scaleY : scaleX;
      const sy = aligned90 ? scaleX : scaleY;
      return {
        center_lat: nextLat,
        center_lng: nextLng,
        width_m: round1(clamp(widthM * sx, MIN_FOOTPRINT_M, MAX_FOOTPRINT_M)),
        depth_m: round1(clamp(depthM * sy, MIN_FOOTPRINT_M, MAX_FOOTPRINT_M)),
      };
    }

    // Oblique member under non-uniform stretch: scale corners into polygon_ring for exact visual fidelity
    const corners = rectCornersLngLat(
      centerLat,
      centerLng,
      widthM,
      depthM,
      memberAngleDeg
    );
    const scaledRing = scaleRing(corners);
    const nextC = openRingCentroid(scaledRing);
    const avgScale = Math.sqrt(scaleX * scaleY);
    return {
      center_lat: nextC.lat,
      center_lng: nextC.lng,
      width_m: round1(clamp(widthM * avgScale, MIN_FOOTPRINT_M, MAX_FOOTPRINT_M)),
      depth_m: round1(clamp(depthM * avgScale, MIN_FOOTPRINT_M, MAX_FOOTPRINT_M)),
      polygon_ring: scaledRing,
    };
  };

  const nextOverrides: Record<string, Building3DOverride> = {
    ...(payload.overrides || {}),
  };
  for (const [k, ov] of Object.entries(nextOverrides)) {
    if (ov.group_id !== groupId) continue;
    if (ov.polygon_ring && ov.polygon_ring.length >= 3) {
      const scaledRing = scaleRing(ov.polygon_ring);
      const nextC = openRingCentroid(scaledRing);
      nextOverrides[k] = {
        ...ov,
        center_lat: nextC.lat,
        center_lng: nextC.lng,
        width_m: round1(
          clamp((ov.width_m || 24) * scaleX, MIN_FOOTPRINT_M, MAX_FOOTPRINT_M)
        ),
        depth_m: round1(
          clamp((ov.depth_m || 16) * scaleY, MIN_FOOTPRINT_M, MAX_FOOTPRINT_M)
        ),
        polygon_ring: scaledRing,
      };
    } else {
      const scaled = scaleRectFields(
        ov.center_lat,
        ov.center_lng,
        ov.width_m || 24,
        ov.depth_m || 16,
        ov.angle_deg ?? -24
      );
      nextOverrides[k] = { ...ov, ...scaled };
    }
  }

  const nextParts = (payload.custom_parts || []).map((part) => {
    if (part.group_id !== groupId) return part;
    if (part.polygon_ring && part.polygon_ring.length >= 3) {
      const scaledRing = scaleRing(part.polygon_ring);
      const nextC = openRingCentroid(scaledRing);
      return {
        ...part,
        center_lat: nextC.lat,
        center_lng: nextC.lng,
        width_m: round1(
          clamp((part.width_m || 24) * scaleX, MIN_FOOTPRINT_M, MAX_FOOTPRINT_M)
        ),
        depth_m: round1(
          clamp((part.depth_m || 16) * scaleY, MIN_FOOTPRINT_M, MAX_FOOTPRINT_M)
        ),
        polygon_ring: scaledRing,
      };
    }
    const scaled = scaleRectFields(
      part.center_lat,
      part.center_lng,
      part.width_m || 24,
      part.depth_m || 16,
      part.angle_deg ?? -24
    );
    return { ...part, ...scaled };
  });

  const nextEls = (payload.custom_elements || []).map((el) => {
    if (el.group_id !== groupId) return el;
    if (el.polygon_ring && el.polygon_ring.length >= 3) {
      const scaledRing = scaleRing(el.polygon_ring);
      const nextC = openRingCentroid(scaledRing);
      return {
        ...el,
        center_lat: nextC.lat,
        center_lng: nextC.lng,
        polygon_ring: scaledRing,
      };
    }
    if (el.kind === "tree") {
      const [nextLng, nextLat] = scalePointAroundAnchor(
        el.center_lat,
        el.center_lng,
        anchorLat,
        anchorLng,
        scaleX,
        scaleY,
        cosA,
        sinA,
        mPerLng
      );
      const avgScale = Math.sqrt(scaleX * scaleY);
      return {
        ...el,
        center_lat: nextLat,
        center_lng: nextLng,
        radius_m: round1(clamp((el.radius_m ?? 3.5) * avgScale, 1, 100)),
      };
    }
    if (el.kind === "label") {
      const [nextLng, nextLat] = scalePointAroundAnchor(
        el.center_lat,
        el.center_lng,
        anchorLat,
        anchorLng,
        scaleX,
        scaleY,
        cosA,
        sinA,
        mPerLng
      );
      return { ...el, center_lat: nextLat, center_lng: nextLng };
    }
    const def = defaultElementDims(el.kind);
    const scaled = scaleRectFields(
      el.center_lat,
      el.center_lng,
      el.width_m ?? def.w,
      el.depth_m ?? def.d,
      el.angle_deg ?? -24
    );
    return { ...el, ...scaled };
  });

  return {
    ...payload,
    overrides: nextOverrides,
    custom_parts: nextParts,
    custom_elements: nextEls,
  };
}

/**
 * Shifts base elevation (`deltaBaseM`) and/or scales stacked tier heights (`heightScale`)
 * relative to the group's lowest base height, keeping stacked tiers flush without gaps or negative bases.
 */
export function adjustGroupVerticalPayload(
  payload: Map3DOverridesPayload,
  groupId: string,
  options: { deltaBaseM?: number; heightScale?: number }
): Map3DOverridesPayload {
  const members = extractGroupMembers(payload, groupId);
  if (members.length === 0) return payload;

  let minBase = Infinity;
  for (const m of members) {
    if (m.kind === "element" && m.elementKind !== "walkway" && m.elementKind !== "tree") {
      continue;
    }
    const b = Number.isFinite(m.base_height) ? m.base_height! : 0;
    if (b < minBase) minBase = b;
  }
  if (!Number.isFinite(minBase)) minBase = 0;

  const deltaBase =
    typeof options.deltaBaseM === "number" && Number.isFinite(options.deltaBaseM)
      ? Math.max(-minBase, options.deltaBaseM)
      : 0;
  const hScale =
    typeof options.heightScale === "number" && Number.isFinite(options.heightScale)
      ? clamp(options.heightScale, MIN_SCALE_FACTOR, MAX_SCALE_FACTOR)
      : 1;

  if (Math.abs(deltaBase) < 1e-4 && Math.abs(hScale - 1) < 1e-4) {
    return payload;
  }

  const transformVertical = (
    baseH: number,
    topH: number
  ): { base_height: number; height: number } => {
    const safeBase = Math.max(0, Number.isFinite(baseH) ? baseH : 0);
    const safeTop = Math.max(safeBase + 0.5, Number.isFinite(topH) ? topH : safeBase + 4);
    const scaledBase = minBase + (safeBase - minBase) * hScale + deltaBase;
    const scaledTop = minBase + (safeTop - minBase) * hScale + deltaBase;
    const nextBase = round2(clamp(scaledBase, 0, MAX_HEIGHT_M - 0.5));
    const nextTop = round2(clamp(scaledTop, nextBase + 0.5, MAX_HEIGHT_M));
    return { base_height: nextBase, height: nextTop };
  };

  const nextOverrides: Record<string, Building3DOverride> = {
    ...(payload.overrides || {}),
  };
  for (const [k, ov] of Object.entries(nextOverrides)) {
    if (ov.group_id !== groupId) continue;
    nextOverrides[k] = {
      ...ov,
      ...transformVertical(ov.base_height, ov.height),
    };
  }

  const nextParts = (payload.custom_parts || []).map((part) => {
    if (part.group_id !== groupId) return part;
    return {
      ...part,
      ...transformVertical(part.base_height, part.height),
    };
  });

  const nextEls = (payload.custom_elements || []).map((el) => {
    if (el.group_id !== groupId) return el;
    if (el.kind !== "walkway" && el.kind !== "tree") return el;
    const defBase = el.kind === "walkway" ? 3.5 : 1.5;
    const defTop = el.kind === "walkway" ? 6.5 : 6;
    return {
      ...el,
      ...transformVertical(el.base_height ?? defBase, el.height ?? defTop),
    };
  });

  return {
    ...payload,
    overrides: nextOverrides,
    custom_parts: nextParts,
    custom_elements: nextEls,
  };
}

/**
 * Creates a flat group from `memberIds` (Flat Merge: if any member already belongs to an existing group,
 * merges its siblings into the new flat group and prunes emptied old groups).
 * Inherits `linked_node_id` cleanly onto the Map3DGroup and clears child `linked_node_id`s.
 */
export function createFlatGroupInPayload(
  payload: Map3DOverridesPayload,
  memberIds: ReadonlySet<string>,
  options?: {
    id?: string;
    name?: string;
    linkedNodeId?: number | null;
  }
): { payload: Map3DOverridesPayload; group: Map3DGroup } | null {
  if (memberIds.size === 0) return null;

  const existingGroupsById = new Map<string, Map3DGroup>();
  for (const g of payload.groups || []) {
    existingGroupsById.set(g.id, g);
  }

  // Expand any selected existing group IDs or members' existing groups into one flat member set
  const involvedOldGroupIds = new Set<string>();
  const flatMemberIds = new Set<string>();

  for (const id of memberIds) {
    if (existingGroupsById.has(id)) {
      involvedOldGroupIds.add(id);
    } else {
      flatMemberIds.add(id);
    }
  }

  for (const ov of Object.values(payload.overrides || {})) {
    if (flatMemberIds.has(ov.id) && ov.group_id) {
      involvedOldGroupIds.add(ov.group_id);
    }
  }
  for (const part of payload.custom_parts || []) {
    if (flatMemberIds.has(part.id) && part.group_id) {
      involvedOldGroupIds.add(part.group_id);
    }
  }
  for (const el of payload.custom_elements || []) {
    if (flatMemberIds.has(el.id) && el.group_id) {
      involvedOldGroupIds.add(el.group_id);
    }
  }

  // Include all members of any involved old groups (Flat Merge)
  if (involvedOldGroupIds.size > 0) {
    for (const ov of Object.values(payload.overrides || {})) {
      if (!ov.hidden && ov.group_id && involvedOldGroupIds.has(ov.group_id)) {
        flatMemberIds.add(ov.id);
      }
    }
    for (const part of payload.custom_parts || []) {
      if (part.group_id && involvedOldGroupIds.has(part.group_id)) {
        flatMemberIds.add(part.id);
      }
    }
    for (const el of payload.custom_elements || []) {
      if (el.group_id && involvedOldGroupIds.has(el.group_id)) {
        flatMemberIds.add(el.id);
      }
    }
  }

  // Count how many actual items exist in payload
  let matchedCount = 0;
  let inheritedLinkedNodeId: number | null = options?.linkedNodeId ?? null;
  let inheritedName: string | null = options?.name?.trim() || null;
  let inheritedAngle: number | undefined = undefined;

  for (const oldGid of involvedOldGroupIds) {
    const oldG = existingGroupsById.get(oldGid);
    if (!oldG) continue;
    if (inheritedLinkedNodeId == null && oldG.linked_node_id) {
      inheritedLinkedNodeId = oldG.linked_node_id;
    }
    if (!inheritedName && oldG.name?.trim()) {
      inheritedName = oldG.name.trim();
    }
    if (inheritedAngle === undefined && typeof oldG.angle_deg === "number") {
      inheritedAngle = oldG.angle_deg;
    }
  }

  const nextOverrides: Record<string, Building3DOverride> = {
    ...(payload.overrides || {}),
  };
  for (const [k, ov] of Object.entries(nextOverrides)) {
    if (!flatMemberIds.has(ov.id) || ov.hidden) continue;
    matchedCount++;
    if (inheritedLinkedNodeId == null && ov.linked_node_id) {
      inheritedLinkedNodeId = ov.linked_node_id;
    }
    if (!inheritedName && (ov.name?.trim() || ov.short_name?.trim())) {
      inheritedName = (ov.name || ov.short_name || "").trim();
    }
    if (inheritedAngle === undefined && Number.isFinite(ov.angle_deg)) {
      inheritedAngle = ov.angle_deg;
    }
    nextOverrides[k] = {
      ...ov,
      group_id: undefined, // assigned below after groupId finalized
    };
  }

  for (const part of payload.custom_parts || []) {
    if (!flatMemberIds.has(part.id)) continue;
    matchedCount++;
    if (inheritedLinkedNodeId == null && part.linked_node_id) {
      inheritedLinkedNodeId = part.linked_node_id;
    }
    if (
      !inheritedName &&
      !part.is_blank &&
      (part.name?.trim() || part.short_name?.trim())
    ) {
      const candidate = (part.name || part.short_name || "").trim();
      if (candidate && candidate !== "บล็อกเปล่า" && candidate !== "ส่วนยื่นอาคาร 3D") {
        inheritedName = candidate;
      }
    }
    if (inheritedAngle === undefined && Number.isFinite(part.angle_deg)) {
      inheritedAngle = part.angle_deg;
    }
  }

  for (const el of payload.custom_elements || []) {
    if (!flatMemberIds.has(el.id)) continue;
    matchedCount++;
    if (!inheritedName && el.name?.trim()) {
      inheritedName = el.name.trim();
    }
    if (
      inheritedAngle === undefined &&
      typeof el.angle_deg === "number" &&
      Number.isFinite(el.angle_deg)
    ) {
      inheritedAngle = el.angle_deg;
    }
  }

  if (matchedCount < 2) return null;

  const groupId = options?.id || `group-3d-${Date.now()}`;
  const group: Map3DGroup = {
    id: groupId,
    name: inheritedName || `กลุ่ม 3D (${matchedCount} ชิ้น)`,
    ...(inheritedLinkedNodeId ? { linked_node_id: inheritedLinkedNodeId } : {}),
    angle_deg: normalizeGroupAngleDeg(inheritedAngle ?? -24),
  };

  for (const [k, ov] of Object.entries(nextOverrides)) {
    if (!flatMemberIds.has(ov.id) || ov.hidden) continue;
    nextOverrides[k] = {
      ...ov,
      group_id: groupId,
      linked_node_id: null,
    };
  }

  const nextParts = (payload.custom_parts || []).map((part) => {
    if (!flatMemberIds.has(part.id)) return part;
    return {
      ...part,
      group_id: groupId,
      linked_node_id: null,
    };
  });

  const nextEls = (payload.custom_elements || []).map((el) => {
    if (!flatMemberIds.has(el.id)) return el;
    return {
      ...el,
      group_id: groupId,
    };
  });

  const nextPayload = pruneEmptyGroups({
    ...payload,
    overrides: nextOverrides,
    custom_parts: nextParts,
    custom_elements: nextEls,
    groups: [
      ...(payload.groups || []).filter((g) => !involvedOldGroupIds.has(g.id)),
      group,
    ],
  });

  return { payload: nextPayload, group };
}

/**
 * Dissolves `groupId` back into independent items while preserving every member's current
 * transformed position/rotation/size and restoring the group's `linked_node_id` (if any)
 * to the primary (lowest base / largest footprint) building member.
 */
export function ungroupInPayload(
  payload: Map3DOverridesPayload,
  groupId: string
): { payload: Map3DOverridesPayload; memberIds: string[] } {
  const group = (payload.groups || []).find((g) => g.id === groupId);
  const memberIds: string[] = [];

  // Choose primary building candidate to restore linked_node_id so DB link is never lost
  let primaryRestoreKind: "override" | "custom_part" | null = null;
  let primaryRestoreId: string | null = null;
  let primaryScore = Infinity;

  const scoreMember = (
    baseH: number,
    w: number,
    d: number,
    isBlank?: boolean,
    isWing?: boolean
  ) => {
    const area = Math.max(1, (w || 10) * (d || 10));
    const penalty = (isBlank ? 1000 : 0) + (isWing ? 500 : 0);
    return penalty + (baseH || 0) * 10 - Math.min(400, area * 0.05);
  };

  if (group?.linked_node_id) {
    for (const ov of Object.values(payload.overrides || {})) {
      if (ov.group_id !== groupId || ov.hidden) continue;
      const sc = scoreMember(ov.base_height, ov.width_m, ov.depth_m, ov.is_blank, false);
      if (sc < primaryScore) {
        primaryScore = sc;
        primaryRestoreKind = "override";
        primaryRestoreId = ov.id;
      }
    }
    for (const part of payload.custom_parts || []) {
      if (part.group_id !== groupId) continue;
      const sc = scoreMember(
        part.base_height,
        part.width_m,
        part.depth_m,
        part.is_blank,
        part.is_wing
      );
      if (sc < primaryScore) {
        primaryScore = sc;
        primaryRestoreKind = "custom_part";
        primaryRestoreId = part.id;
      }
    }
  }

  const nextOverrides: Record<string, Building3DOverride> = {
    ...(payload.overrides || {}),
  };
  for (const [k, ov] of Object.entries(nextOverrides)) {
    if (ov.group_id !== groupId) continue;
    memberIds.push(ov.id);
    const nextOv: Building3DOverride = { ...ov };
    delete nextOv.group_id;
    if (
      group?.linked_node_id &&
      primaryRestoreKind === "override" &&
      primaryRestoreId === ov.id
    ) {
      nextOv.linked_node_id = group.linked_node_id;
    }
    nextOverrides[k] = nextOv;
  }

  const nextParts = (payload.custom_parts || []).map((part) => {
    if (part.group_id !== groupId) return part;
    memberIds.push(part.id);
    const nextPart: Custom3DPart = { ...part };
    delete nextPart.group_id;
    if (
      group?.linked_node_id &&
      primaryRestoreKind === "custom_part" &&
      primaryRestoreId === part.id
    ) {
      nextPart.linked_node_id = group.linked_node_id;
      nextPart.is_blank = false;
      nextPart.is_wing = false;
      if (group.name?.trim()) {
        nextPart.name = group.name.trim();
        nextPart.short_name = group.name.trim();
      }
    }
    return nextPart;
  });

  const nextEls = (payload.custom_elements || []).map((el) => {
    if (el.group_id !== groupId) return el;
    memberIds.push(el.id);
    const nextEl: CustomMapElement = { ...el };
    delete nextEl.group_id;
    return nextEl;
  });

  return {
    payload: {
      ...payload,
      overrides: nextOverrides,
      custom_parts: nextParts,
      custom_elements: nextEls,
      groups: (payload.groups || []).filter((g) => g.id !== groupId),
    },
    memberIds,
  };
}

/**
 * Clones a group and all of its members with fresh IDs and a slight spatial offset.
 * Clears `linked_node_id` on the cloned group so it does not collide with the original DB building.
 */
export function duplicateGroupInPayload(
  payload: Map3DOverridesPayload,
  groupId: string,
  options?: { nowMs?: number; offsetMeters?: number }
): { payload: Map3DOverridesPayload; newGroup: Map3DGroup } | null {
  const group = (payload.groups || []).find((g) => g.id === groupId);
  if (!group) return null;
  const members = extractGroupMembers(payload, groupId);
  const bounds = computeGroupBounds(members, group.angle_deg);
  if (!bounds) return null;

  const stamp = options?.nowMs ?? Date.now();
  const shiftM =
    options?.offsetMeters ??
    Math.min(20, Math.max(8, bounds.widthM * 0.35 + 4));
  const rad = (bounds.angleDeg * Math.PI) / 180;
  const dxM = Math.cos(rad) * shiftM;
  const dyM = Math.sin(rad) * shiftM;
  const mPerLng = metersPerDegLngAt(bounds.centerLat);
  const dLat = dyM / METERS_PER_DEG_LAT;
  const dLng = dxM / mPerLng;

  const newGroupId = `group-3d-${stamp}`;
  const newGroup: Map3DGroup = {
    id: newGroupId,
    name: `${group.name || "กลุ่ม 3D"} (คัดลอก)`,
    angle_deg: group.angle_deg ?? bounds.angleDeg,
    ...(group.notes ? { notes: group.notes } : {}),
  };

  const shiftRing = (
    ring?: [number, number][]
  ): [number, number][] | undefined =>
    ring && ring.length >= 3
      ? ring.map(([lng, lat]) => [round6(lng + dLng), round6(lat + dLat)])
      : undefined;

  let seq = 0;
  const clonedParts: Custom3DPart[] = [];
  const clonedEls: CustomMapElement[] = [];

  for (const ov of Object.values(payload.overrides || {})) {
    if (ov.group_id !== groupId || ov.hidden) continue;
    seq += 1;
    clonedParts.push({
      id: `custom-3d-${stamp}-${seq}`,
      name: ov.name || ov.short_name || "บล็อก 3D",
      short_name: ov.short_name || "",
      is_wing: false,
      is_blank: Boolean(ov.is_blank),
      center_lat: round6(ov.center_lat + dLat),
      center_lng: round6(ov.center_lng + dLng),
      width_m: ov.width_m,
      depth_m: ov.depth_m,
      angle_deg: ov.angle_deg,
      height: ov.height,
      base_height: ov.base_height,
      color: ov.color,
      opacity: ov.opacity,
      linked_node_id: null,
      ...(ov.polygon_ring ? { polygon_ring: shiftRing(ov.polygon_ring) } : {}),
      group_id: newGroupId,
    });
  }

  for (const part of payload.custom_parts || []) {
    if (part.group_id !== groupId) continue;
    seq += 1;
    clonedParts.push({
      ...part,
      id: `custom-3d-${stamp}-${seq}`,
      center_lat: round6(part.center_lat + dLat),
      center_lng: round6(part.center_lng + dLng),
      linked_node_id: null,
      ...(part.polygon_ring
        ? { polygon_ring: shiftRing(part.polygon_ring) }
        : {}),
      group_id: newGroupId,
    });
  }

  for (const el of payload.custom_elements || []) {
    if (el.group_id !== groupId) continue;
    seq += 1;
    clonedEls.push({
      ...el,
      id: `el-${el.kind}-${stamp}-${seq}`,
      is_base: undefined,
      center_lat: round6(el.center_lat + dLat),
      center_lng: round6(el.center_lng + dLng),
      ...(el.polygon_ring ? { polygon_ring: shiftRing(el.polygon_ring) } : {}),
      group_id: newGroupId,
    });
  }

  return {
    payload: {
      ...payload,
      custom_parts: [...(payload.custom_parts || []), ...clonedParts],
      custom_elements: [...(payload.custom_elements || []), ...clonedEls],
      groups: [...(payload.groups || []), newGroup],
    },
    newGroup,
  };
}

/**
 * Returns true if a `CustomMapElementKind` propagates its `color` field to the 3D map renderer.
 * Currently only `"tree"` renders a custom `color` on its GeoJSON feature.
 */
export function isColorableElementKind(
  kind?: CustomMapElementKind | null
): boolean {
  return kind === "tree";
}

/**
 * Returns true if a group member supports batch recoloring.
 */
export function isColorableGroupMember(
  member: Pick<GroupGeometryMember, "kind" | "elementKind">
): boolean {
  if (member.kind === "override" || member.kind === "custom_part") {
    return true;
  }
  return isColorableElementKind(member.elementKind);
}

/**
 * Pure immutable helper that applies a normalized `#RRGGBB` color ONLY to members
 * belonging to `groupId` whose IDs are in `targetMemberIds`.
 * - Ignores invalid hex strings safely (returns the same `payload` reference).
 * - Never mutates unchecked members, hidden members, non-colorable elements, or members of other groups.
 * - Compares existing colors case-insensitively via `normalizeHexColor` to avoid no-op mutations.
 */
export function applyColorToGroupMembers(
  payload: Map3DOverridesPayload,
  groupId: string,
  targetMemberIds: ReadonlySet<string>,
  color: string
): Map3DOverridesPayload {
  const normalizedColor = normalizeHexColor(color);
  if (!normalizedColor || !groupId || targetMemberIds.size === 0) {
    return payload;
  }

  const hiddenElements = new Set(payload.hidden_element_ids || []);

  let ovChanged = false;
  const nextOverrides: Record<string, Building3DOverride> = {
    ...(payload.overrides || {}),
  };
  for (const [k, ov] of Object.entries(nextOverrides)) {
    if (ov.group_id !== groupId || ov.hidden) continue;
    if (!targetMemberIds.has(ov.id)) continue;
    if (normalizeHexColor(ov.color) === normalizedColor) continue;
    ovChanged = true;
    nextOverrides[k] = {
      ...ov,
      color: normalizedColor,
    };
  }

  let partsChanged = false;
  const nextParts = (payload.custom_parts || []).map((part) => {
    if (part.group_id !== groupId) return part;
    if (!targetMemberIds.has(part.id)) return part;
    if (normalizeHexColor(part.color) === normalizedColor) return part;
    partsChanged = true;
    return {
      ...part,
      color: normalizedColor,
    };
  });

  let elsChanged = false;
  const nextEls = (payload.custom_elements || []).map((el) => {
    if (el.group_id !== groupId) return el;
    if (hiddenElements.has(el.id)) return el;
    if (!isColorableElementKind(el.kind)) return el;
    if (!targetMemberIds.has(el.id)) return el;
    if (normalizeHexColor(el.color) === normalizedColor) return el;
    elsChanged = true;
    return {
      ...el,
      color: normalizedColor,
    };
  });

  if (!ovChanged && !partsChanged && !elsChanged) {
    return payload;
  }

  return {
    ...payload,
    overrides: ovChanged ? nextOverrides : payload.overrides,
    custom_parts: partsChanged ? nextParts : payload.custom_parts,
    custom_elements: elsChanged ? nextEls : payload.custom_elements,
  };
}
