import {
  ROAD_TYPE_DEFAULT_WIDTH,
  approxRoadDistanceMeters,
  changeRoad,
  createConnectedRoad,
  findNearestRoadSegment,
  insertRoadBendPoint,
  mergeVisualRoads,
  roadFields,
  toggleRoad,
  validRoadLine,
  type CustomRoad,
  type RoadCollection,
  type RoadEdits,
  type RoadFeature,
  type RoadOverride,
  type RoadPoint,
  type RoadSnapTarget,
  type RoadType,
} from "./visualRoads";

/**
 * Spatial tolerance (in meters) used to treat two road vertices as the same
 * shared junction. Covers exact shared coordinates as well as legacy roads
 * placed slightly apart due to 6-decimal coordinate rounding.
 */
export const SHARED_JUNCTION_TOLERANCE_METERS = 0.35;

/**
 * Minimum length (in meters) for any road segment after a drag/snap-on-drop
 * operation so dragging a vertex onto an adjacent vertex of the same road
 * never collapses a road to 0 length or < 2 distinct points.
 */
export const MIN_ROAD_SEGMENT_LENGTH_METERS = 0.25;

export interface RoadVertexRef {
  roadId: string;
  vertexIndex: number;
  point: RoadPoint;
  isEndpoint: boolean;
  vertexCount: number;
}

export interface RoadVertexDisplayInfo {
  roadId: string;
  vertexIndex: number;
  point: RoadPoint;
  isEndpoint: boolean;
  vertexCount: number;
  isJunction: boolean;
  attachedRoadCount: number;
  incidentSegmentCount: number;
  refs: RoadVertexRef[];
}

export interface RoadDraftPoint {
  point: RoadPoint;
  snap?: RoadSnapTarget | null;
}

export interface ConnectRoadsWithJunctionsResult {
  edits: RoadEdits;
  road: CustomRoad | null;
  created: boolean;
  insertedJunctionRoadIds: string[];
  reason?: "invalid_line" | "too_short";
}

export interface CreateDrawnRoadWithJunctionsResult {
  edits: RoadEdits;
  road: CustomRoad | null;
  created: boolean;
  insertedJunctionRoadIds: string[];
  reason?: "invalid_line" | "too_short";
}

export interface MoveSharedJunctionResult {
  edits: RoadEdits;
  moved: boolean;
  movedRoadIds: string[];
  snappedToRoadId: string | null;
  finalPoint: RoadPoint;
  reason?: "no_vertices" | "collapse_prevented" | "invalid_point";
}

export interface DeleteRoadSegmentResult {
  edits: RoadEdits;
  deleted: boolean;
  splitCreatedRoadId: string | null;
  removedRoadId: string | null;
  reason?: "road_not_found" | "invalid_segment";
}

export interface DeleteRoadVertexResult {
  edits: RoadEdits;
  deleted: boolean;
  mode: "none" | "bend_removed" | "endpoint_trimmed" | "road_removed" | "junction_deleted";
  affectedRoadIds: string[];
  removedRoadIds: string[];
  createdRoadIds: string[];
}

export interface RoadDeletePreview {
  kind: "bend_vertex" | "endpoint" | "junction" | "segment";
  point: RoadPoint | null;
  segments: RoadPoint[][];
  roadId?: string;
  segmentIndex?: number;
  affectedRoadCount: number;
}

function roundRoadPoint(pt: RoadPoint): RoadPoint {
  return [Number(pt[0].toFixed(7)), Number(pt[1].toFixed(7))];
}

function isFiniteRoadPoint(pt: unknown): pt is RoadPoint {
  return (
    Array.isArray(pt) &&
    pt.length === 2 &&
    Number.isFinite(pt[0]) &&
    Math.abs(pt[0]) <= 180 &&
    Number.isFinite(pt[1]) &&
    Math.abs(pt[1]) <= 90
  );
}

/**
 * Finds every vertex across all visible road features (both base roads and
 * custom roads) that coincides with `point` within `toleranceMeters`.
 */
export function findRoadVerticesAtPoint(
  features: readonly RoadFeature[],
  point: RoadPoint,
  toleranceMeters = SHARED_JUNCTION_TOLERANCE_METERS
): RoadVertexRef[] {
  if (!isFiniteRoadPoint(point)) return [];
  const matches: RoadVertexRef[] = [];
  for (const feature of features) {
    const roadId = feature.properties?.id;
    const coords = feature.geometry?.coordinates as RoadPoint[] | undefined;
    if (!roadId || !coords || !validRoadLine(coords)) continue;
    const count = coords.length;
    for (let i = 0; i < count; i++) {
      const pt = coords[i];
      if (approxRoadDistanceMeters(pt, point) <= toleranceMeters) {
        matches.push({
          roadId,
          vertexIndex: i,
          point: [pt[0], pt[1]],
          isEndpoint: i === 0 || i === count - 1,
          vertexCount: count,
        });
      }
    }
  }
  return matches;
}

/**
 * Collects visible road vertices grouped into spatial junction clusters.
 * Coincident vertices from >= 2 roads (or closed loops) are deduplicated into
 * a single prominent junction marker (`isJunction: true`).
 */
export function collectRoadVerticesWithJunctionInfo(
  features: readonly RoadFeature[],
  toleranceMeters = SHARED_JUNCTION_TOLERANCE_METERS
): RoadVertexDisplayInfo[] {
  const allRefs: RoadVertexRef[] = [];
  for (const feature of features) {
    const roadId = feature.properties?.id;
    const coords = feature.geometry?.coordinates as RoadPoint[] | undefined;
    if (!roadId || !coords || !validRoadLine(coords)) continue;
    const count = coords.length;
    for (let i = 0; i < count; i++) {
      allRefs.push({
        roadId,
        vertexIndex: i,
        point: [coords[i][0], coords[i][1]],
        isEndpoint: i === 0 || i === count - 1,
        vertexCount: count,
      });
    }
  }

  const visited = new Uint8Array(allRefs.length);
  const result: RoadVertexDisplayInfo[] = [];

  for (let i = 0; i < allRefs.length; i++) {
    if (visited[i]) continue;
    visited[i] = 1;
    const seed = allRefs[i];
    const cluster: RoadVertexRef[] = [seed];
    for (let j = i + 1; j < allRefs.length; j++) {
      if (visited[j]) continue;
      if (approxRoadDistanceMeters(seed.point, allRefs[j].point) <= toleranceMeters) {
        visited[j] = 1;
        cluster.push(allRefs[j]);
      }
    }

    const distinctRoads = new Set(cluster.map((r) => r.roadId));
    const incidentSegmentCount = cluster.reduce(
      (sum, r) => sum + (r.isEndpoint ? 1 : 2),
      0
    );
    const isJunction = distinctRoads.size >= 2 || cluster.length >= 2;
    result.push({
      roadId: seed.roadId,
      vertexIndex: seed.vertexIndex,
      point: [seed.point[0], seed.point[1]],
      isEndpoint: cluster.some((r) => r.isEndpoint),
      vertexCount: seed.vertexCount,
      isJunction,
      attachedRoadCount: distinctRoads.size,
      incidentSegmentCount,
      refs: cluster,
    });
  }

  return result;
}

/**
 * Ensures `snap` attaches cleanly to an existing road in `edits`:
 * - For `kind === "vertex"`, resolves the exact latest `[lng, lat]` from the road.
 * - For `kind === "segment"`, recomputes insertion against the road's LATEST
 *   coordinates (safe even when the same road is touched multiple times in one
 *   operation). If within `toleranceMeters` of an existing vertex, snaps to that
 *   exact vertex; otherwise inserts the projected point into `coordinates[]`
 *   (creating/updating `road_overrides[id]` automatically for base roads without
 *   altering `road_type`, `width`, or `name`).
 */
export function attachPointToExistingRoad(
  edits: RoadEdits,
  base: RoadCollection,
  snap: RoadSnapTarget,
  toleranceMeters = SHARED_JUNCTION_TOLERANCE_METERS
): { edits: RoadEdits; point: RoadPoint; insertedRoadId: string | null } {
  const roads = roadFields(edits);
  if (snap.kind === "free") {
    return {
      edits: roads,
      point: roundRoadPoint(snap.point),
      insertedRoadId: null,
    };
  }

  if (roads.hidden_road_ids.includes(snap.roadId)) {
    return {
      edits: roads,
      point: roundRoadPoint(snap.point),
      insertedRoadId: null,
    };
  }

  const merged = mergeVisualRoads(base, roads);
  const feature = merged.features.find((f) => f.properties.id === snap.roadId);
  if (!feature) {
    return {
      edits: roads,
      point: roundRoadPoint(snap.point),
      insertedRoadId: null,
    };
  }

  const currentCoords = feature.geometry.coordinates as RoadPoint[];
  if (!validRoadLine(currentCoords)) {
    return {
      edits: roads,
      point: roundRoadPoint(snap.point),
      insertedRoadId: null,
    };
  }

  // Always check if an existing vertex on this road already sits within tolerance
  let nearestVertex: RoadPoint | null = null;
  let nearestVertexDist = Infinity;
  for (const pt of currentCoords) {
    const dist = approxRoadDistanceMeters(pt, snap.point);
    if (dist <= toleranceMeters && dist < nearestVertexDist) {
      nearestVertexDist = dist;
      nearestVertex = [pt[0], pt[1]];
    }
  }

  if (snap.kind === "vertex") {
    if (nearestVertex) {
      return { edits: roads, point: nearestVertex, insertedRoadId: null };
    }
    const fallback = currentCoords[snap.vertexIndex];
    return {
      edits: roads,
      point: fallback ? [fallback[0], fallback[1]] : roundRoadPoint(snap.point),
      insertedRoadId: null,
    };
  }

  // snap.kind === "segment"
  if (nearestVertex) {
    return { edits: roads, point: nearestVertex, insertedRoadId: null };
  }

  const inserted = insertRoadBendPoint(currentCoords, snap.point, {
    minVertexDistanceMeters: toleranceMeters,
  });
  if (!inserted.inserted) {
    // Re-check closest vertex in case projection landed within tolerance of an existing vertex
    let closestPt = inserted.point;
    let bestD = Infinity;
    for (const pt of currentCoords) {
      const d = approxRoadDistanceMeters(pt, inserted.point);
      if (d < bestD) {
        bestD = d;
        closestPt = [pt[0], pt[1]];
      }
    }
    return {
      edits: roads,
      point: bestD <= toleranceMeters * 1.5 ? closestPt : inserted.point,
      insertedRoadId: null,
    };
  }

  return {
    edits: changeRoad(roads, snap.roadId, { coordinates: inserted.coordinates }),
    point: inserted.point,
    insertedRoadId: snap.roadId,
  };
}

/**
 * Connects two snapped road targets (`sourceSnap` -> `targetSnap`) in a single
 * atomic `RoadEdits` transaction, automatically inserting shared T-junction
 * vertices whenever either end lands on the middle of an existing road segment.
 */
export function connectRoadsWithJunctions(
  data: RoadEdits,
  base: RoadCollection,
  sourceSnap: RoadSnapTarget,
  targetSnap: RoadSnapTarget,
  options: {
    id: string;
    road_type?: RoadType;
    width?: number;
    name?: string;
    minLengthMeters?: number;
    toleranceMeters?: number;
  }
): ConnectRoadsWithJunctionsResult {
  const initial = roadFields(data);
  const minLen = options.minLengthMeters ?? MIN_ROAD_SEGMENT_LENGTH_METERS;
  if (approxRoadDistanceMeters(sourceSnap.point, targetSnap.point) < minLen) {
    return {
      edits: initial,
      road: null,
      created: false,
      insertedJunctionRoadIds: [],
      reason: "too_short",
    };
  }

  const tol = options.toleranceMeters ?? SHARED_JUNCTION_TOLERANCE_METERS;
  const insertedJunctionRoadIds: string[] = [];

  const startAttached = attachPointToExistingRoad(initial, base, sourceSnap, tol);
  let working = startAttached.edits;
  if (startAttached.insertedRoadId) {
    insertedJunctionRoadIds.push(startAttached.insertedRoadId);
  }

  const endAttached = attachPointToExistingRoad(working, base, targetSnap, tol);
  working = endAttached.edits;
  if (endAttached.insertedRoadId) {
    insertedJunctionRoadIds.push(endAttached.insertedRoadId);
  }

  const res = createConnectedRoad(working, startAttached.point, endAttached.point, {
    id: options.id,
    road_type: options.road_type,
    width: options.width,
    name: options.name,
    minLengthMeters: minLen,
  });

  if (!res.created) {
    return {
      edits: initial,
      road: null,
      created: false,
      insertedJunctionRoadIds: [],
      reason: res.reason,
    };
  }

  return {
    edits: res.edits,
    road: res.road,
    created: true,
    insertedJunctionRoadIds,
  };
}

/**
 * Creates a new drawn polyline road in a single atomic `RoadEdits` transaction,
 * attaching any snapped points to existing road vertices or inserting real
 * T-junction vertices into touched existing road segments (both custom and base).
 */
export function createDrawnRoadWithJunctions(
  data: RoadEdits,
  base: RoadCollection,
  draftPoints: readonly RoadDraftPoint[],
  options: {
    id: string;
    road_type?: RoadType;
    width?: number;
    name?: string;
    minLengthMeters?: number;
    toleranceMeters?: number;
  }
): CreateDrawnRoadWithJunctionsResult {
  const initial = roadFields(data);
  if (!Array.isArray(draftPoints) || draftPoints.length < 2) {
    return {
      edits: initial,
      road: null,
      created: false,
      insertedJunctionRoadIds: [],
      reason: "invalid_line",
    };
  }

  const tol = options.toleranceMeters ?? SHARED_JUNCTION_TOLERANCE_METERS;
  const minLen = options.minLengthMeters ?? MIN_ROAD_SEGMENT_LENGTH_METERS;
  let working = initial;
  const insertedJunctionRoadIds: string[] = [];
  const resolvedCoords: RoadPoint[] = [];

  for (const entry of draftPoints) {
    if (!isFiniteRoadPoint(entry.point)) {
      return {
        edits: initial,
        road: null,
        created: false,
        insertedJunctionRoadIds: [],
        reason: "invalid_line",
      };
    }
    let pt: RoadPoint = roundRoadPoint(entry.point);
    if (entry.snap && entry.snap.kind !== "free") {
      const attached = attachPointToExistingRoad(working, base, entry.snap, tol);
      working = roadFields(attached.edits);
      pt = attached.point;
      if (attached.insertedRoadId) {
        insertedJunctionRoadIds.push(attached.insertedRoadId);
      }
    }
    const prev = resolvedCoords.at(-1);
    if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
      resolvedCoords.push(pt);
    }
  }

  if (!validRoadLine(resolvedCoords)) {
    return {
      edits: initial,
      road: null,
      created: false,
      insertedJunctionRoadIds: [],
      reason: "invalid_line",
    };
  }

  let totalLen = 0;
  for (let i = 1; i < resolvedCoords.length; i++) {
    totalLen += approxRoadDistanceMeters(resolvedCoords[i - 1], resolvedCoords[i]);
  }
  if (totalLen < minLen) {
    return {
      edits: initial,
      road: null,
      created: false,
      insertedJunctionRoadIds: [],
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
    name: options.name ?? "ถนนใหม่",
    width,
    road_type: roadType,
    coordinates: resolvedCoords,
  };

  return {
    edits: {
      ...working,
      custom_roads: [...working.custom_roads, road],
    },
    road,
    created: true,
    insertedJunctionRoadIds,
  };
}

/**
 * Resolves a magnetic snap target while dragging a shared junction, excluding:
 * - The vertices currently being dragged
 * - Immediate neighbor vertices on the same road (prevents collapsing a segment
 *   to 0 length or collapsing a 2-point road to < 2 distinct points)
 * - Segments directly incident to the dragged vertices
 */
export function resolveDragDropSnapTarget(
  features: readonly RoadFeature[],
  cursorPoint: RoadPoint,
  attachedRefs: readonly RoadVertexRef[],
  options?: {
    vertexSnapMeters?: number;
    segmentSnapMeters?: number;
  }
): RoadSnapTarget | null {
  if (!isFiniteRoadPoint(cursorPoint)) return null;

  const vertexSnapMeters = options?.vertexSnapMeters ?? 5;
  const segmentSnapMeters = options?.segmentSnapMeters ?? 3.5;

  const excludedVertices = new Set<string>();
  const excludedSegments = new Set<string>();
  for (const ref of attachedRefs) {
    excludedVertices.add(`${ref.roadId}:${ref.vertexIndex}`);
    if (ref.vertexIndex > 0) {
      excludedVertices.add(`${ref.roadId}:${ref.vertexIndex - 1}`);
      excludedSegments.add(`${ref.roadId}:${ref.vertexIndex - 1}`);
    }
    if (ref.vertexIndex < ref.vertexCount - 1) {
      excludedVertices.add(`${ref.roadId}:${ref.vertexIndex + 1}`);
      excludedSegments.add(`${ref.roadId}:${ref.vertexIndex}`);
    }
  }

  let bestVertex: Extract<RoadSnapTarget, { kind: "vertex" }> | null = null;
  for (const feature of features) {
    const roadId = feature.properties?.id;
    const coords = feature.geometry?.coordinates as RoadPoint[] | undefined;
    if (!roadId || !coords || !validRoadLine(coords)) continue;
    const count = coords.length;
    for (let i = 0; i < count; i++) {
      if (excludedVertices.has(`${roadId}:${i}`)) continue;
      const pt = coords[i];
      const dist = approxRoadDistanceMeters(cursorPoint, pt);
      if (dist > vertexSnapMeters) continue;
      if (!bestVertex || dist < bestVertex.distanceMeters) {
        bestVertex = {
          kind: "vertex",
          roadId,
          vertexIndex: i,
          point: [pt[0], pt[1]],
          isEndpoint: i === 0 || i === count - 1,
          vertexCount: count,
          distanceMeters: dist,
        };
      }
    }
  }
  if (bestVertex) return bestVertex;

  let bestSeg: Extract<RoadSnapTarget, { kind: "segment" }> | null = null;
  for (const feature of features) {
    const roadId = feature.properties?.id;
    const coords = feature.geometry?.coordinates as RoadPoint[] | undefined;
    if (!roadId || !coords || !validRoadLine(coords)) continue;
    for (let i = 0; i < coords.length - 1; i++) {
      if (excludedSegments.has(`${roadId}:${i}`)) continue;
      const match = findNearestRoadSegment([coords[i], coords[i + 1]], cursorPoint, {
        minVertexDistanceMeters: SHARED_JUNCTION_TOLERANCE_METERS,
      });
      if (!match || match.distanceMeters > segmentSnapMeters) continue;
      if (!bestSeg || match.distanceMeters < bestSeg.distanceMeters) {
        bestSeg = {
          kind: "segment",
          roadId,
          segmentIndex: i,
          insertIndex: i + 1,
          point: match.point,
          distanceMeters: match.distanceMeters,
          tooCloseToVertex: match.tooCloseToVertex,
        };
      }
    }
  }
  return bestSeg;
}

/**
 * Lightweight 60 FPS preview helper: updates the coordinates of every road in
 * `attachedRefs` to `nextPoint` while reusing untouched features by reference.
 */
export function applyLiveJunctionDragToFeatures(
  features: readonly RoadFeature[],
  attachedRefs: readonly RoadVertexRef[],
  nextPoint: RoadPoint
): RoadFeature[] {
  if (!attachedRefs.length || !isFiniteRoadPoint(nextPoint)) {
    return features.slice();
  }
  const indicesByRoad = new Map<string, number[]>();
  for (const ref of attachedRefs) {
    const list = indicesByRoad.get(ref.roadId);
    if (list) list.push(ref.vertexIndex);
    else indicesByRoad.set(ref.roadId, [ref.vertexIndex]);
  }

  return features.map((feature) => {
    const indices = indicesByRoad.get(feature.properties.id);
    if (!indices) return feature;
    const coords = (feature.geometry.coordinates as RoadPoint[]).map(
      ([lng, lat]) => [lng, lat] as RoadPoint
    );
    for (const idx of indices) {
      if (idx >= 0 && idx < coords.length) {
        coords[idx] = [nextPoint[0], nextPoint[1]];
      }
    }
    return {
      ...feature,
      geometry: {
        ...feature.geometry,
        coordinates: coords,
      },
    };
  });
}

/**
 * Commits a shared-junction drag across all attached roads (both `custom_roads`
 * and `base_roads` via `road_overrides`) in a single atomic `RoadEdits` update.
 *
 * - Guards against collapsing any attached road segment to < `minSegmentLengthMeters`
 *   or leaving < 2 distinct points.
 * - If `dropSnap` targets another road's segment, automatically inserts the shared
 *   T-junction vertex onto that target road in the same atomic transaction.
 */
export function moveSharedJunctionInEdits(
  data: RoadEdits,
  base: RoadCollection,
  attachedRefs: readonly RoadVertexRef[],
  nextPoint: RoadPoint,
  dropSnap?: RoadSnapTarget | null,
  options?: {
    minSegmentLengthMeters?: number;
    toleranceMeters?: number;
  }
): MoveSharedJunctionResult {
  const initial = roadFields(data);
  if (!isFiniteRoadPoint(nextPoint)) {
    return {
      edits: initial,
      moved: false,
      movedRoadIds: [],
      snappedToRoadId: null,
      finalPoint: nextPoint,
      reason: "invalid_point",
    };
  }
  if (!attachedRefs.length) {
    return {
      edits: initial,
      moved: false,
      movedRoadIds: [],
      snappedToRoadId: null,
      finalPoint: roundRoadPoint(nextPoint),
      reason: "no_vertices",
    };
  }

  const minSegLen = options?.minSegmentLengthMeters ?? MIN_ROAD_SEGMENT_LENGTH_METERS;
  const tol = options?.toleranceMeters ?? SHARED_JUNCTION_TOLERANCE_METERS;
  const finalPoint: RoadPoint =
    dropSnap && dropSnap.kind !== "free"
      ? [dropSnap.point[0], dropSnap.point[1]]
      : roundRoadPoint(nextPoint);

  const merged = mergeVisualRoads(base, initial);
  const featureById = new Map(merged.features.map((f) => [f.properties.id, f]));

  const indicesByRoad = new Map<string, number[]>();
  for (const ref of attachedRefs) {
    const list = indicesByRoad.get(ref.roadId);
    if (list) {
      if (!list.includes(ref.vertexIndex)) list.push(ref.vertexIndex);
    } else {
      indicesByRoad.set(ref.roadId, [ref.vertexIndex]);
    }
  }

  const pendingCoordUpdates = new Map<string, RoadPoint[]>();
  for (const [roadId, indices] of indicesByRoad.entries()) {
    const feature = featureById.get(roadId);
    if (!feature) continue;
    const coords = (feature.geometry.coordinates as RoadPoint[]).map(
      ([lng, lat]) => [lng, lat] as RoadPoint
    );
    const draggedSet = new Set(indices);
    for (const idx of indices) {
      if (idx < 0 || idx >= coords.length) continue;
      coords[idx] = [finalPoint[0], finalPoint[1]];
    }

    // Guard: prevent collapsing any incident segment to 0 length or < 2 distinct points
    if (!validRoadLine(coords)) {
      return {
        edits: initial,
        moved: false,
        movedRoadIds: [],
        snappedToRoadId: null,
        finalPoint,
        reason: "collapse_prevented",
      };
    }
    for (const idx of draggedSet) {
      if (idx > 0 && !draggedSet.has(idx - 1)) {
        if (approxRoadDistanceMeters(coords[idx - 1], coords[idx]) < minSegLen) {
          return {
            edits: initial,
            moved: false,
            movedRoadIds: [],
            snappedToRoadId: null,
            finalPoint,
            reason: "collapse_prevented",
          };
        }
      }
      if (idx < coords.length - 1 && !draggedSet.has(idx + 1)) {
        if (approxRoadDistanceMeters(coords[idx], coords[idx + 1]) < minSegLen) {
          return {
            edits: initial,
            moved: false,
            movedRoadIds: [],
            snappedToRoadId: null,
            finalPoint,
            reason: "collapse_prevented",
          };
        }
      }
    }

    pendingCoordUpdates.set(roadId, coords);
  }

  if (pendingCoordUpdates.size === 0) {
    return {
      edits: initial,
      moved: false,
      movedRoadIds: [],
      snappedToRoadId: null,
      finalPoint,
      reason: "no_vertices",
    };
  }

  let working: RoadEdits = initial;
  for (const [roadId, nextCoords] of pendingCoordUpdates.entries()) {
    working = changeRoad(working, roadId, { coordinates: nextCoords });
  }

  let snappedToRoadId: string | null = null;
  if (dropSnap && dropSnap.kind === "segment") {
    const attached = attachPointToExistingRoad(
      working,
      base,
      { ...dropSnap, point: finalPoint },
      tol
    );
    working = attached.edits;
    snappedToRoadId = dropSnap.roadId;
  } else if (dropSnap && dropSnap.kind === "vertex") {
    snappedToRoadId = dropSnap.roadId;
  }

  return {
    edits: working,
    moved: true,
    movedRoadIds: [...pendingCoordUpdates.keys()],
    snappedToRoadId,
    finalPoint,
  };
}

function buildSplitCustomRoad(
  feature: RoadFeature,
  existingOverride: RoadOverride | undefined,
  coordinates: RoadPoint[],
  newId: string
): CustomRoad {
  const p = feature.properties;
  const inferredType: RoadType =
    existingOverride?.road_type ??
    (p.road_type as RoadType | undefined) ??
    (p.scope === "major" ? "main" : "internal");
  const width =
    typeof p.width === "number" && Number.isFinite(p.width) && p.width > 0
      ? p.width
      : ROAD_TYPE_DEFAULT_WIDTH[inferredType];

  const road: CustomRoad = {
    id: newId,
    name: p.name ?? "",
    width,
    road_type: inferredType,
    coordinates: coordinates.map(([lng, lat]) => [lng, lat] as RoadPoint),
  };
  if (existingOverride?.color) road.color = existingOverride.color;
  if (existingOverride?.casing_color) road.casing_color = existingOverride.casing_color;
  return road;
}

/**
 * Deletes a single segment (`segmentIndex` -> `segmentIndex + 1`) from `roadId`:
 * - 2-point road (1 segment) -> deletes custom road or hides base road.
 * - First or last segment -> trims the road in place (keeps base road in `road_overrides`).
 * - Middle segment -> splits into 2 valid roads (left stays on `roadId`, right
 *   spawns a new `CustomRoad` inheriting visual style only).
 */
export function deleteRoadSegment(
  data: RoadEdits,
  base: RoadCollection,
  roadId: string,
  segmentIndex: number,
  makeId: () => string
): DeleteRoadSegmentResult {
  const initial = roadFields(data);
  if (initial.hidden_road_ids.includes(roadId)) {
    return {
      edits: initial,
      deleted: false,
      splitCreatedRoadId: null,
      removedRoadId: null,
      reason: "road_not_found",
    };
  }

  const merged = mergeVisualRoads(base, initial);
  const feature = merged.features.find((f) => f.properties.id === roadId);
  if (!feature) {
    return {
      edits: initial,
      deleted: false,
      splitCreatedRoadId: null,
      removedRoadId: null,
      reason: "road_not_found",
    };
  }

  const coords = feature.geometry.coordinates as RoadPoint[];
  if (!validRoadLine(coords) || segmentIndex < 0 || segmentIndex >= coords.length - 1) {
    return {
      edits: initial,
      deleted: false,
      splitCreatedRoadId: null,
      removedRoadId: null,
      reason: "invalid_segment",
    };
  }

  // Only 1 segment (2 points): delete/hide the whole road cleanly
  if (coords.length <= 2) {
    return {
      edits: toggleRoad(initial, roadId),
      deleted: true,
      splitCreatedRoadId: null,
      removedRoadId: roadId,
    };
  }

  const left = coords.slice(0, segmentIndex + 1);
  const right = coords.slice(segmentIndex + 1);
  const leftValid = left.length >= 2 && validRoadLine(left);
  const rightValid = right.length >= 2 && validRoadLine(right);

  if (!leftValid && !rightValid) {
    return {
      edits: toggleRoad(initial, roadId),
      deleted: true,
      splitCreatedRoadId: null,
      removedRoadId: roadId,
    };
  }

  if (leftValid && !rightValid) {
    return {
      edits: changeRoad(initial, roadId, { coordinates: left }),
      deleted: true,
      splitCreatedRoadId: null,
      removedRoadId: null,
    };
  }

  if (!leftValid && rightValid) {
    // Keep right side directly on roadId (for base roads this stays in road_overrides[roadId])
    return {
      edits: changeRoad(initial, roadId, { coordinates: right }),
      deleted: true,
      splitCreatedRoadId: null,
      removedRoadId: null,
    };
  }

  // Middle segment: split into 2 intact roads
  const existingOverride =
    initial.custom_roads.find((r) => r.id === roadId) ??
    initial.road_overrides[roadId];
  const newId = makeId();
  const rightRoad = buildSplitCustomRoad(feature, existingOverride, right, newId);
  const withLeft = roadFields(changeRoad(initial, roadId, { coordinates: left }));

  return {
    edits: {
      ...withLeft,
      custom_roads: [...withLeft.custom_roads, rightRoad],
    },
    deleted: true,
    splitCreatedRoadId: newId,
    removedRoadId: null,
  };
}

/**
 * Deletes a vertex or shared junction at `originPoint` in 1 atomic transaction:
 * - Single non-junction interior bend point (`vertexCount > 2`): removes that
 *   bend vertex and heals the road smoothly (`[A, B, C]` -> `[A, C]`).
 * - Single endpoint: deletes 2-point road cleanly, or trims endpoint if `> 2` points.
 * - Shared junction (`>= 2` attached vertices): Walkway-consistent deletion —
 *   removes the junction and every segment directly incident to it across all
 *   connected roads, keeping any surviving runs with `>= 2` valid points and
 *   cleanly deleting/hiding any road left with `< 2` points.
 */
export function deleteRoadVertexOrJunction(
  data: RoadEdits,
  base: RoadCollection,
  originPoint: RoadPoint,
  makeId: () => string,
  options?: { toleranceMeters?: number }
): DeleteRoadVertexResult {
  const initial = roadFields(data);
  const tol = options?.toleranceMeters ?? SHARED_JUNCTION_TOLERANCE_METERS;
  const merged = mergeVisualRoads(base, initial);
  const attachedRefs = findRoadVerticesAtPoint(merged.features, originPoint, tol);

  if (!attachedRefs.length) {
    return {
      edits: initial,
      deleted: false,
      mode: "none",
      affectedRoadIds: [],
      removedRoadIds: [],
      createdRoadIds: [],
    };
  }

  const featureById = new Map(merged.features.map((f) => [f.properties.id, f]));

  // Case A: Single interior bend point on a single road -> straighten smoothly
  if (
    attachedRefs.length === 1 &&
    !attachedRefs[0].isEndpoint &&
    attachedRefs[0].vertexCount > 2
  ) {
    const ref = attachedRefs[0];
    const feature = featureById.get(ref.roadId);
    if (!feature) {
      return {
        edits: initial,
        deleted: false,
        mode: "none",
        affectedRoadIds: [],
        removedRoadIds: [],
        createdRoadIds: [],
      };
    }
    const coords = feature.geometry.coordinates as RoadPoint[];
    const nextCoords = coords.filter((_, idx) => idx !== ref.vertexIndex);
    if (validRoadLine(nextCoords)) {
      return {
        edits: changeRoad(initial, ref.roadId, { coordinates: nextCoords }),
        deleted: true,
        mode: "bend_removed",
        affectedRoadIds: [ref.roadId],
        removedRoadIds: [],
        createdRoadIds: [],
      };
    }
    // Degenerate 3-point loop [A, B, A] -> removing B leaves [A, A], delete cleanly
    return {
      edits: toggleRoad(initial, ref.roadId),
      deleted: true,
      mode: "road_removed",
      affectedRoadIds: [ref.roadId],
      removedRoadIds: [ref.roadId],
      createdRoadIds: [],
    };
  }

  // Case B (single endpoint) & Case C (shared junction):
  // Remove all segments directly incident to the deleted vertex(es) on every affected road
  const removedIndicesByRoad = new Map<string, Set<number>>();
  for (const ref of attachedRefs) {
    let set = removedIndicesByRoad.get(ref.roadId);
    if (!set) {
      set = new Set<number>();
      removedIndicesByRoad.set(ref.roadId, set);
    }
    set.add(ref.vertexIndex);
  }

  let working = initial;
  const affectedRoadIds: string[] = [];
  const removedRoadIds: string[] = [];
  const createdRoadIds: string[] = [];

  for (const [roadId, removedSet] of removedIndicesByRoad.entries()) {
    const feature = featureById.get(roadId);
    if (!feature) continue;
    affectedRoadIds.push(roadId);
    const coords = feature.geometry.coordinates as RoadPoint[];

    // Collect contiguous runs of indices NOT in removedSet that form valid lines (>= 2 points)
    const runs: RoadPoint[][] = [];
    let currentRun: RoadPoint[] = [];
    for (let i = 0; i < coords.length; i++) {
      if (removedSet.has(i)) {
        if (currentRun.length >= 2 && validRoadLine(currentRun)) {
          runs.push(currentRun);
        }
        currentRun = [];
      } else {
        currentRun.push([coords[i][0], coords[i][1]]);
      }
    }
    if (currentRun.length >= 2 && validRoadLine(currentRun)) {
      runs.push(currentRun);
    }

    if (runs.length === 0) {
      // E.g. 2-point road [J, B] or 3-point road [A, J, B] -> cleanly delete/hide
      working = roadFields(toggleRoad(working, roadId));
      removedRoadIds.push(roadId);
    } else {
      // Keep first surviving run on roadId directly (no unnecessary hide+duplicate for base roads)
      const existingOverride =
        working.custom_roads.find((r) => r.id === roadId) ??
        working.road_overrides[roadId];
      working = roadFields(changeRoad(working, roadId, { coordinates: runs[0] }));

      for (let r = 1; r < runs.length; r++) {
        const newId = makeId();
        const extraRoad = buildSplitCustomRoad(
          feature,
          existingOverride,
          runs[r],
          newId
        );
        working = {
          ...working,
          custom_roads: [...working.custom_roads, extraRoad],
        };
        createdRoadIds.push(newId);
      }
    }
  }

  const mode =
    attachedRefs.length >= 2
      ? "junction_deleted"
      : removedRoadIds.length > 0
        ? "road_removed"
        : "endpoint_trimmed";

  return {
    edits: working,
    deleted: true,
    mode,
    affectedRoadIds,
    removedRoadIds,
    createdRoadIds,
  };
}

/**
 * Computes exact red highlight preview geometry for Delete Mode (`remove`):
 * - Hovering an interior bend point -> highlights only the vertex dot.
 * - Hovering an endpoint or shared junction -> highlights the dot AND every
 *   incident segment that will be removed on click.
 * - Hovering a road segment -> highlights ONLY that single segment.
 */
export function computeRoadDeletePreview(
  features: readonly RoadFeature[],
  hoverTarget:
    | { kind: "vertex"; point: RoadPoint }
    | { kind: "segment"; roadId: string; segmentIndex: number },
  toleranceMeters = SHARED_JUNCTION_TOLERANCE_METERS
): RoadDeletePreview | null {
  const featureById = new Map(features.map((f) => [f.properties.id, f]));

  if (hoverTarget.kind === "segment") {
    const feature = featureById.get(hoverTarget.roadId);
    if (!feature) return null;
    const coords = feature.geometry.coordinates as RoadPoint[];
    const idx = hoverTarget.segmentIndex;
    if (idx < 0 || idx >= coords.length - 1) return null;
    return {
      kind: "segment",
      point: null,
      segments: [[coords[idx], coords[idx + 1]]],
      roadId: hoverTarget.roadId,
      segmentIndex: idx,
      affectedRoadCount: 1,
    };
  }

  const attachedRefs = findRoadVerticesAtPoint(
    features,
    hoverTarget.point,
    toleranceMeters
  );
  if (!attachedRefs.length) return null;

  // Single non-junction interior bend point -> line stays connected, only highlight dot
  if (
    attachedRefs.length === 1 &&
    !attachedRefs[0].isEndpoint &&
    attachedRefs[0].vertexCount > 2
  ) {
    return {
      kind: "bend_vertex",
      point: attachedRefs[0].point,
      segments: [],
      roadId: attachedRefs[0].roadId,
      affectedRoadCount: 1,
    };
  }

  const segments: RoadPoint[][] = [];
  const distinctRoads = new Set<string>();
  for (const ref of attachedRefs) {
    distinctRoads.add(ref.roadId);
    const feature = featureById.get(ref.roadId);
    if (!feature) continue;
    const coords = feature.geometry.coordinates as RoadPoint[];
    if (ref.vertexIndex > 0) {
      segments.push([coords[ref.vertexIndex - 1], coords[ref.vertexIndex]]);
    }
    if (ref.vertexIndex < coords.length - 1) {
      segments.push([coords[ref.vertexIndex], coords[ref.vertexIndex + 1]]);
    }
  }

  return {
    kind: attachedRefs.length >= 2 ? "junction" : "endpoint",
    point: attachedRefs[0].point,
    segments,
    roadId: attachedRefs[0].roadId,
    affectedRoadCount: distinctRoads.size,
  };
}
