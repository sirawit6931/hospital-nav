import type { RouteResponse } from "./api";
import {
  DEFAULT_WALKING_SPEED_M_PER_MIN,
  calculateBearing,
  calculateDistanceMeters,
} from "./hospital";
import {
  findNearbyLandmark,
  formatLandmarkWithColor,
  type NavigationLandmark,
} from "./landmarks";
import {
  DEFAULT_LONG_SPEECH_CHUNK_CHARS,
  formatSpokenNavigationText,
  getNavigationSpeechSpeedProfile,
  pickBestSpeechVoice,
  splitSpeechTextIntoChunks,
  type NavigationSpeechSpeedProfile,
} from "./speechText";

export { DEFAULT_WALKING_SPEED_M_PER_MIN };

export type NavDirectionKind = "straight" | "left" | "right" | "uturn" | "arrive";

export interface NavigationStep {
  index: number;
  direction: NavDirectionKind;
  title: string;
  instruction: string;
  startDistanceM: number;
  turnDistanceM: number;
  segmentLengthM: number;
  bearingDeg: number;
  point: [number, number];
}

export interface ActiveNavigationProgress {
  liveGps?: boolean;
  snappedPoint: [number, number];
  passedPath: [number, number][];
  remainingPath: [number, number][];
  traveledDistanceM: number;
  totalDistanceM: number;
  remainingDistanceM: number;
  remainingMinutes: number;
  distanceFromPathM: number;
  currentSegmentBearingDeg: number;
  activeStepIndex: number;
  activeStep: NavigationStep;
  nextStep: NavigationStep | null;
  distanceToNextTurnM: number;
  hasArrived: boolean;
}

export type NavigationLang = "th" | "en";

/** GPS counts down to the end of the leg. Its instruction belongs to the next vertex. */
export function liveManeuver(progress: ActiveNavigationProgress, destination: string, lang: NavigationLang) {
  if (!progress.liveGps || progress.hasArrived) return null;
  const step = progress.nextStep;
  const approaching = !step || step.direction === "arrive";
  return {
    approaching,
    distanceM: Math.max(1, progress.distanceToNextTurnM),
    direction: approaching ? "straight" as const : step.direction,
    instruction: approaching
      ? (lang === "en" ? "Head toward " : "มุ่งหน้าสู่") + destination
      : step.instruction,
  };
}

/** Do not replay a pre-turn warning after a live fix falls back across the threshold. */
export function pendingTurnCue(
  distance: number, nowMax: number, preMin: number, preMax: number,
  saidNow: boolean, saidPre: boolean, liveGps: boolean
) {
  if (distance <= nowMax) return saidNow ? null : "turn_now";
  if (distance < preMin || distance > preMax || saidPre || (liveGps && saidNow)) return null;
  return "pre_turn";
}

export function classifyTurnAngle(
  prevBearing: number,
  nextBearing: number
): Exclude<NavDirectionKind, "arrive"> {
  const diff = ((nextBearing - prevBearing + 540) % 360) - 180;
  if (Math.abs(diff) > 155) return "uturn";
  if (diff >= 28) return "right";
  if (diff <= -28) return "left";
  return "straight";
}

export interface PolylineProjectionResult {
  point: [number, number];
  distanceFromRouteMeters: number;
  alongDistanceMeters: number;
  segmentIndex: number;
  t: number;
  totalLengthMeters: number;
  /** Signed side relative to the closest route segment direction (+1 = left, -1 = right, 0 = on segment). */
  crossTrackSide: -1 | 0 | 1;
}

export interface ContinuityProjectionOptions {
  /** Last known 1D progress along polyline (meters). */
  hintS?: number | null;
  /** Backward search window from hintS (meters, default 18). */
  searchWindowBackM?: number;
  /** Forward search window from hintS (meters, default 25). */
  searchWindowForwardM?: number;
  /** Optional verified heading (0-360° true North) to gently penalize opposite-direction parallel segments. */
  headingDeg?: number | null;
  /** Weight applied to |s - hintS| in combined continuity score (default 0.35). */
  alongTrackWeight?: number;
  /** When true (navigation start seeding), bias initial projection near s ≈ 0 so U-shaped routes lock at start. */
  biasNearStart?: boolean;
}

export interface RouteEdgeInterval {
  startS: number;
  endS: number;
  isCovered: boolean;
  isIndoorPassthrough: boolean;
  instruction?: string;
}

export function getRouteEnvironment(intervals: RouteEdgeInterval[], s: number | null) {
  let isCovered = false;
  let isIndoorPassthrough = false;
  if (s !== null) {
    for (const edge of intervals) {
      if (s >= edge.startS - 5 && s <= edge.endS + 5) {
        isCovered ||= edge.isCovered;
        isIndoorPassthrough ||= edge.isIndoorPassthrough;
      }
    }
  }
  return { isCovered, isIndoorPassthrough };
}

export const SUB_TURN_GROUP_WINDOW_M = 8;

export interface SampledPolylinePose {
  point: [number, number];
  bearingDeg: number;
  segmentIndex: number;
  t: number;
  totalLengthMeters: number;
}

export interface RouteProgressOptions {
  /** Authoritative 1D progress along polyline (meters from start) when ON_PATH_LOCKED. */
  lockedProgressS?: number | null;
  /** Raw perpendicular distance from GPS to route polyline (meters), for diagnostics/HUD. */
  rawDistanceFromPathM?: number | null;
  /** When true, latches UI progression at the final arrival step so GPS drift never reverts earlier steps. */
  forceArrived?: boolean;
  /** Present only for live GPS. Explicit false disables geometry-based arrival. */
  gpsArrived?: boolean;
}

export const HEADING_DEADBAND_DEG = 8;

export interface PathAlignedHeadingParams {
  currentBearingDeg: number;
  segmentBearingDeg: number;
  compassHeadingDeg: number | null;
  isStationary: boolean;
  dtSec: number;
  isTurning?: boolean;
  deadbandDeg?: number;
  dampingSpeed?: number;
}

export interface PathAlignedHeadingResult {
  bearingDeg: number;
  isTurning: boolean;
  settled: boolean;
}

/** Limit compass influence on straight legs. Never apply this to the location arrow. */
export function straightCameraTarget(route: number, compass: number | null, locked: boolean) {
  if (compass === null || !Number.isFinite(compass)) return { bearing: route, locked };
  const delta = shortestAngleDeltaDeg(route, compass);
  const routeOnly = locked ? Math.abs(delta) >= 15 : Math.abs(delta) > 25;
  return {
    bearing: routeOnly ? route : (route + delta * 0.15 + 360) % 360,
    locked: routeOnly,
  };
}

export function smoothCameraBearing(current: number, target: number, dt: number, damping: number) {
  const step = shortestAngleDeltaDeg(current, target) * (1 - Math.exp(-damping * dt));
  const limit = 90 * dt;
  return current + Math.max(-limit, Math.min(limit, step));
}

export function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

/**
 * Stabilizes the directional arrow bearing when ON_PATH_LOCKED:
 * - Aligns primarily with the current route segment tangent while walking
 * - Blends compass only gently (+/-35 deg max at 25% weight) when stationary
 * - Applies an 8 deg hysteresis deadband when settled to eliminate walkway jitter,
 *   while converging cleanly to the new corridor bearing on real turns.
 */
export function computePathAlignedHeading(
  params: PathAlignedHeadingParams
): PathAlignedHeadingResult {
  const {
    currentBearingDeg,
    segmentBearingDeg,
    compassHeadingDeg,
    isStationary,
    dtSec,
    isTurning = false,
    deadbandDeg = HEADING_DEADBAND_DEG,
    dampingSpeed = 3.2,
  } = params;

  const normCurrent = ((currentBearingDeg % 360) + 360) % 360;
  const normSegment = ((segmentBearingDeg % 360) + 360) % 360;

  let desiredBearing = normSegment;
  if (
    isStationary &&
    compassHeadingDeg !== null &&
    Number.isFinite(compassHeadingDeg)
  ) {
    const compassOffset = shortestAngleDeltaDeg(normSegment, compassHeadingDeg);
    if (Math.abs(compassOffset) > deadbandDeg) {
      const clampedBlend = Math.max(-35, Math.min(35, compassOffset * 0.25));
      desiredBearing = ((normSegment + clampedBlend) % 360 + 360) % 360;
    }
  }

  const err = shortestAngleDeltaDeg(normCurrent, desiredBearing);
  if (!isTurning && Math.abs(err) < deadbandDeg) {
    return {
      bearingDeg: normCurrent,
      isTurning: false,
      settled: true,
    };
  }

  const safeDt = Math.max(0.001, Math.min(0.1, dtSec));
  const alpha = 1 - Math.exp(-dampingSpeed * safeDt);
  const step = err * alpha;
  const remainingErr = err - step;

  if (Math.abs(remainingErr) < 0.5) {
    return {
      bearingDeg: desiredBearing,
      isTurning: false,
      settled: true,
    };
  }

  const nextBearing = ((normCurrent + step) % 360 + 360) % 360;
  return {
    bearingDeg: nextBearing,
    isTurning: true,
    settled: false,
  };
}

/**
 * Computes cumulative distance array along a polyline in meters.
 */
export function computeCumulativeDistances(
  polyline: [number, number][]
): number[] {
  if (!polyline || polyline.length === 0) return [];
  const cum: number[] = [0];
  let total = 0;
  for (let i = 0; i < polyline.length - 1; i++) {
    total += calculateDistanceMeters(
      polyline[i][0],
      polyline[i][1],
      polyline[i + 1][0],
      polyline[i + 1][1]
    );
    cum.push(total);
  }
  return cum;
}

/**
 * Projects a [lat, lng] coordinate onto the closest point along a polyline.
 */
export function projectPointOntoPolyline(
  point: [number, number],
  polyline: [number, number][],
  precomputedCum?: number[]
): PolylineProjectionResult {
  if (!polyline || polyline.length === 0) {
    return {
      point,
      distanceFromRouteMeters: 0,
      alongDistanceMeters: 0,
      segmentIndex: 0,
      t: 0,
      totalLengthMeters: 0,
      crossTrackSide: 0,
    };
  }

  const cum =
    precomputedCum && precomputedCum.length === polyline.length
      ? precomputedCum
      : computeCumulativeDistances(polyline);
  const totalLengthMeters = cum[cum.length - 1] || 0;

  if (polyline.length === 1) {
    return {
      point: polyline[0],
      distanceFromRouteMeters: calculateDistanceMeters(
        point[0],
        point[1],
        polyline[0][0],
        polyline[0][1]
      ),
      alongDistanceMeters: 0,
      segmentIndex: 0,
      t: 0,
      totalLengthMeters: 0,
      crossTrackSide: 0,
    };
  }

  let bestDistM = Infinity;
  let bestSegIdx = 0;
  let bestT = 0;
  let bestProjected: [number, number] = polyline[0];
  let bestCrossTrackSide: -1 | 0 | 1 = 0;

  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const cosLat = Math.cos(((a[0] + b[0]) * 0.5 * Math.PI) / 180);
    const mLat = 111320;
    const mLng = 111320 * cosLat;
    const bx = (b[1] - a[1]) * mLng;
    const by = (b[0] - a[0]) * mLat;
    const px = (point[1] - a[1]) * mLng;
    const py = (point[0] - a[0]) * mLat;
    const lenSq = bx * bx + by * by;
    const t =
      lenSq <= 1e-9 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
    const proj: [number, number] = [
      a[0] + t * (b[0] - a[0]),
      a[1] + t * (b[1] - a[1]),
    ];
    const d = calculateDistanceMeters(point[0], point[1], proj[0], proj[1]);
    if (d < bestDistM) {
      bestDistM = d;
      bestSegIdx = i;
      bestT = t;
      bestProjected = proj;
      const cross = bx * py - by * px;
      bestCrossTrackSide = Math.abs(cross) < 1e-3 ? 0 : cross > 0 ? 1 : -1;
    }
  }

  const segLen = cum[bestSegIdx + 1] - cum[bestSegIdx];
  const alongDistanceMeters = Math.max(
    0,
    Math.min(totalLengthMeters, cum[bestSegIdx] + bestT * segLen)
  );

  return {
    point: bestProjected,
    distanceFromRouteMeters: bestDistM,
    alongDistanceMeters,
    segmentIndex: bestSegIdx,
    t: bestT,
    totalLengthMeters,
    crossTrackSide: bestCrossTrackSide,
  };
}

/**
 * Continuity-aware polyline projection: restricts segment candidates to a local along-track
 * window `[hintS - back, hintS + forward]` and ranks candidates by combined cost
 * `score = crossTrackDist + 0.35 * |s - hintS| + headingPenalty`, while ALWAYS returning the
 * true perpendicular `distanceFromRouteMeters` (never the penalized score).
 * Falls back to global `projectPointOntoPolyline` if no hintS is supplied or no segment falls in window.
 */
export function projectPointOntoPolylineWithContinuity(
  point: [number, number],
  polyline: [number, number][],
  precomputedCum?: number[],
  options?: ContinuityProjectionOptions
): PolylineProjectionResult {
  if (!polyline || polyline.length <= 1) {
    return projectPointOntoPolyline(point, polyline, precomputedCum);
  }

  const biasNearStart = Boolean(options?.biasNearStart);
  const hasHint =
    biasNearStart ||
    (typeof options?.hintS === "number" && Number.isFinite(options.hintS));
  if (!hasHint) {
    return projectPointOntoPolyline(point, polyline, precomputedCum);
  }

  const cum =
    precomputedCum && precomputedCum.length === polyline.length
      ? precomputedCum
      : computeCumulativeDistances(polyline);
  const totalLengthMeters = cum[cum.length - 1] || 0;

  const hintS = biasNearStart
    ? 0
    : Math.max(0, Math.min(totalLengthMeters, options!.hintS as number));
  const backM = Math.max(0, options?.searchWindowBackM ?? (biasNearStart ? 0 : 18));
  const forwardM = Math.max(
    5,
    options?.searchWindowForwardM ?? (biasNearStart ? 35 : 25)
  );
  const alongWeight = options?.alongTrackWeight ?? 0.35;
  const headingDeg =
    typeof options?.headingDeg === "number" && Number.isFinite(options.headingDeg)
      ? ((options.headingDeg % 360) + 360) % 360
      : null;

  const windowMinS = Math.max(0, hintS - backM);
  const windowMaxS = Math.min(totalLengthMeters, hintS + forwardM);

  let bestScore = Infinity;
  let bestDistM = Infinity;
  let bestSegIdx = -1;
  let bestT = 0;
  let bestProjected: [number, number] = polyline[0];
  let bestCrossTrackSide: -1 | 0 | 1 = 0;
  let bestAlongS = hintS;

  for (let i = 0; i < polyline.length - 1; i++) {
    const segStartS = cum[i];
    const segEndS = cum[i + 1];
    // Skip segments completely outside the continuity window
    if (segEndS < windowMinS || segStartS > windowMaxS) {
      continue;
    }

    const a = polyline[i];
    const b = polyline[i + 1];
    const cosLat = Math.cos(((a[0] + b[0]) * 0.5 * Math.PI) / 180);
    const mLat = 111320;
    const mLng = 111320 * cosLat;
    const bx = (b[1] - a[1]) * mLng;
    const by = (b[0] - a[0]) * mLat;
    const px = (point[1] - a[1]) * mLng;
    const py = (point[0] - a[0]) * mLat;
    const lenSq = bx * bx + by * by;
    const t =
      lenSq <= 1e-9 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
    const proj: [number, number] = [
      a[0] + t * (b[0] - a[0]),
      a[1] + t * (b[1] - a[1]),
    ];
    const d = calculateDistanceMeters(point[0], point[1], proj[0], proj[1]);
    const segLen = segEndS - segStartS;
    const alongS = Math.max(0, Math.min(totalLengthMeters, segStartS + t * segLen));

    let headingPenalty = 0;
    if (headingDeg !== null && segLen >= 1.0) {
      const segBearing = calculateBearing(a[0], a[1], b[0], b[1]);
      const angleDiff = Math.abs(shortestAngleDeltaDeg(segBearing, headingDeg));
      if (angleDiff > 110) {
        headingPenalty = 6 + ((angleDiff - 110) / 70) * 8; // 6..14m gentle opposite-leg penalty
      }
    }

    const score = d + alongWeight * Math.abs(alongS - hintS) + headingPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestDistM = d; // True perpendicular cross-track distance (NOT penalized score!)
      bestSegIdx = i;
      bestT = t;
      bestProjected = proj;
      bestAlongS = alongS;
      const cross = bx * py - by * px;
      bestCrossTrackSide = Math.abs(cross) < 1e-3 ? 0 : cross > 0 ? 1 : -1;
    }
  }

  if (bestSegIdx < 0) {
    return projectPointOntoPolyline(point, polyline, cum);
  }

  return {
    point: bestProjected,
    distanceFromRouteMeters: bestDistM,
    alongDistanceMeters: bestAlongS,
    segmentIndex: bestSegIdx,
    t: bestT,
    totalLengthMeters,
    crossTrackSide: bestCrossTrackSide,
  };
}

/**
 * Extracts `[startS, endS, isCovered, isIndoorPassthrough]` intervals along `route.path`
 * from `route.route_edges` and `route.route_nodes` (handling optional leading `snapped_start`).
 */
export function extractRouteEdgeIntervals(
  route: RouteResponse | null
): RouteEdgeInterval[] {
  const path = route?.path ?? [];
  const edges = route?.route_edges ?? [];
  if (path.length < 2 || edges.length === 0) return [];

  const cum = computeCumulativeDistances(path);
  const nodeCount = route?.route_nodes?.length ?? 0;
  const offset =
    nodeCount > 0 && path.length >= nodeCount ? path.length - nodeCount : 0;

  const intervals: RouteEdgeInterval[] = [];
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    const startIdx = Math.min(cum.length - 1, i + offset);
    const endIdx = Math.min(cum.length - 1, i + 1 + offset);
    if (endIdx <= startIdx) continue;
    intervals.push({
      startS: cum[startIdx],
      endS: cum[endIdx],
      isCovered: Boolean(edge.is_covered),
      isIndoorPassthrough: Boolean(edge.is_indoor_passthrough),
      instruction: edge.instruction?.trim() || undefined,
    });
  }

  // If a leading snapped_start segment exists and matches the first edge, extend coverage to s = 0
  if (offset === 1 && intervals.length > 0 && cum.length >= 2) {
    const firstEdge = edges[0];
    if (
      route?.snapped_start?.edge_id === firstEdge.id ||
      firstEdge.is_covered ||
      firstEdge.is_indoor_passthrough
    ) {
      intervals.unshift({
        startS: 0,
        endS: cum[1],
        isCovered: Boolean(firstEdge.is_covered),
        isIndoorPassthrough: Boolean(firstEdge.is_indoor_passthrough),
      });
    }
  }

  return intervals;
}

/**
 * Samples exact [lat, lng] and segment tangent bearing at 1D distance `distanceM` along `polyline`.
 */
export function samplePointAndBearingAtDistance(
  polyline: [number, number][],
  cum: number[],
  distanceM: number
): SampledPolylinePose {
  if (!polyline || polyline.length === 0) {
    return {
      point: [0, 0],
      bearingDeg: 0,
      segmentIndex: 0,
      t: 0,
      totalLengthMeters: 0,
    };
  }
  const totalLengthMeters = cum[cum.length - 1] || 0;
  if (polyline.length === 1) {
    return {
      point: polyline[0],
      bearingDeg: 0,
      segmentIndex: 0,
      t: 0,
      totalLengthMeters: 0,
    };
  }

  const clampedDist = Math.max(0, Math.min(totalLengthMeters, distanceM));
  let segIdx = polyline.length - 2;
  let frac = 1;

  if (clampedDist <= 0) {
    segIdx = 0;
    frac = 0;
  } else if (clampedDist < totalLengthMeters) {
    for (let i = 0; i < cum.length - 1; i++) {
      const segStart = cum[i];
      const segEnd = cum[i + 1];
      if (clampedDist <= segEnd) {
        segIdx = i;
        const span = segEnd - segStart;
        frac = span > 1e-6 ? (clampedDist - segStart) / span : 0;
        break;
      }
    }
  }

  const a = polyline[segIdx];
  const b = polyline[segIdx + 1];
  const point: [number, number] = [
    a[0] + (b[0] - a[0]) * frac,
    a[1] + (b[1] - a[1]) * frac,
  ];

  // Smooth look-ahead into next segment when approaching a corner vertex
  const lookAheadIdx =
    frac > 0.92 && segIdx < polyline.length - 2 ? segIdx + 1 : segIdx;
  const bearingDeg = calculateBearing(
    polyline[lookAheadIdx][0],
    polyline[lookAheadIdx][1],
    polyline[lookAheadIdx + 1][0],
    polyline[lookAheadIdx + 1][1]
  );

  return {
    point,
    bearingDeg,
    segmentIndex: segIdx,
    t: frac,
    totalLengthMeters,
  };
}

/**
 * Convenience helper returning the interpolated [lat, lng] at exact 1D distance `distanceM`.
 */
export function samplePointAtDistance(
  polyline: [number, number][],
  distanceM: number,
  precomputedCum?: number[]
): [number, number] {
  if (!polyline || polyline.length === 0) return [0, 0];
  if (polyline.length === 1 || distanceM <= 0) return polyline[0];
  const cum =
    precomputedCum && precomputedCum.length === polyline.length
      ? precomputedCum
      : computeCumulativeDistances(polyline);
  return samplePointAndBearingAtDistance(polyline, cum, distanceM).point;
}

/**
 * Builds structured turn-by-turn navigation steps with exact distance triggers along the route polyline.
 */
export function buildActiveNavigationSteps(
  route: RouteResponse | null,
  lang: NavigationLang = "th",
  targetNameOverride?: string,
  landmarks?: NavigationLandmark[]
): NavigationStep[] {
  const pts = route?.path ?? [];
  const isEn = lang === "en";
  const targetName =
    targetNameOverride ||
    route?.target_building?.name ||
    (isEn ? "your destination" : "อาคารปลายทาง");

  if (pts.length === 0) return [];
  if (pts.length === 1) {
    return [
      {
        index: 0,
        direction: "arrive",
        title: isEn ? `Arrived at ${targetName}` : `ถึงจุดหมาย ${targetName}`,
        instruction: isEn
          ? `You are at ${targetName}`
          : `คุณอยู่บริเวณ ${targetName} แล้ว`,
        startDistanceM: 0,
        turnDistanceM: 0,
        segmentLengthM: 0,
        bearingDeg: 0,
        point: pts[0],
      },
    ];
  }

  const cum = computeCumulativeDistances(pts);
  const totalLen = cum[cum.length - 1] || 0;

  // Identify maneuver indices where a significant left/right turn occurs
  interface ManeuverPoint {
    ptIndex: number;
    direction: NavDirectionKind;
    bearingAfter: number;
    distAtPoint: number;
  }

  const firstBearing = calculateBearing(
    pts[0][0],
    pts[0][1],
    pts[1][0],
    pts[1][1]
  );

  const maneuvers: ManeuverPoint[] = [
    {
      ptIndex: 0,
      direction: "straight",
      bearingAfter: firstBearing,
      distAtPoint: 0,
    },
  ];

  let prevBearing = firstBearing;
  let curveRefBearing = firstBearing;
  let curveStartIdx = 0;
  let curveStartDistM = 0;
  let curveSign = 0; // +1 right, -1 left, 0 none

  for (let i = 1; i < pts.length - 1; i++) {
    const segLen = calculateDistanceMeters(
      pts[i][0],
      pts[i][1],
      pts[i + 1][0],
      pts[i + 1][1]
    );
    if (segLen < 1.5) continue;
    const nextBearing = calculateBearing(
      pts[i][0],
      pts[i][1],
      pts[i + 1][0],
      pts[i + 1][1]
    );
    const immediateTurn = classifyTurnAngle(prevBearing, nextBearing);
    if (immediateTurn !== "straight") {
      maneuvers.push({
        ptIndex: i,
        direction: immediateTurn,
        bearingAfter: nextBearing,
        distAtPoint: cum[i],
      });
      prevBearing = nextBearing;
      curveRefBearing = nextBearing;
      curveStartIdx = i;
      curveStartDistM = cum[i];
      curveSign = 0;
      continue;
    }

    // Accumulate closely spaced same-direction sub-turns within SUB_TURN_GROUP_WINDOW_M (8m)
    // so multi-vertex smooth curves (e.g., three consecutive 20° vertices) are detected as a turn.
    const stepDelta = shortestAngleDeltaDeg(prevBearing, nextBearing);
    const stepSign = Math.abs(stepDelta) >= 6 ? (stepDelta > 0 ? 1 : -1) : 0;

    if (stepSign !== 0) {
      if (
        curveSign === 0 ||
        curveSign !== stepSign ||
        cum[i] - curveStartDistM > SUB_TURN_GROUP_WINDOW_M
      ) {
        curveRefBearing = prevBearing;
        curveStartIdx = i;
        curveStartDistM = cum[i];
        curveSign = stepSign;
      }

      const cumulativeTurn = classifyTurnAngle(curveRefBearing, nextBearing);
      if (cumulativeTurn !== "straight") {
        const apexIdx = Math.round((curveStartIdx + i) / 2);
        maneuvers.push({
          ptIndex: apexIdx,
          direction: cumulativeTurn,
          bearingAfter: nextBearing,
          distAtPoint: cum[apexIdx],
        });
        curveRefBearing = nextBearing;
        curveStartIdx = i;
        curveStartDistM = cum[i];
        curveSign = 0;
      }
    } else if (cum[i] - curveStartDistM > SUB_TURN_GROUP_WINDOW_M) {
      curveRefBearing = nextBearing;
      curveStartIdx = i;
      curveStartDistM = cum[i];
      curveSign = 0;
    }

    prevBearing = nextBearing;
  }

  // Extract concise contextual cues from route_edges / route_nodes (covered, indoor passthrough, elevator/stairs)
  const edgeIntervals = extractRouteEdgeIntervals(route);
  const routeNodes = route?.route_nodes ?? [];
  const nodeOffset =
    routeNodes.length > 0 && pts.length >= routeNodes.length
      ? pts.length - routeNodes.length
      : 0;

  const findStepContextCue = (startDistM: number, endDistM: number): string | null => {
    // 1. Check for elevator / stairs transition node inside this step span
    for (let nIdx = 0; nIdx < routeNodes.length; nIdx++) {
      const node = routeNodes[nIdx];
      const ptIdx = nIdx + nodeOffset;
      if (ptIdx < 0 || ptIdx >= cum.length) continue;
      const d = cum[ptIdx];
      if (d < startDistM - 1 || d > endDistM + 1) continue;
      if (node.node_type === "elevator") {
        const fl = node.floor?.trim();
        return isEn
          ? fl
            ? `via elevator (${fl})`
            : "via elevator"
          : fl
            ? `ใช้ลิฟต์ (${fl})`
            : "ใช้ลิฟต์";
      }
      if (node.node_type === "stairs") {
        const fl = node.floor?.trim();
        return isEn
          ? fl
            ? `via stairs (${fl})`
            : "via stairs"
          : fl
            ? `ใช้บันได (${fl})`
            : "ใช้บันได";
      }
    }

    // 2. Check if this step enters an indoor passthrough or covered walkway interval
    let hasIndoor = false;
    let hasCovered = false;
    for (const iv of edgeIntervals) {
      if (iv.endS <= startDistM + 1 || iv.startS >= endDistM - 1) continue;
      if (iv.isIndoorPassthrough) hasIndoor = true;
      else if (iv.isCovered) hasCovered = true;
    }
    if (hasIndoor) {
      return isEn ? "through indoor corridor" : "ผ่านทางเดินใต้อาคาร";
    }
    if (hasCovered) {
      return isEn ? "along covered walkway" : "ตามทางเดินมีหลังคา";
    }
    return null;
  };

  const steps: NavigationStep[] = [];
  let lastLandmarkId: string | null = null;
  for (let m = 0; m < maneuvers.length; m++) {
    const curr = maneuvers[m];
    const nextDist =
      m < maneuvers.length - 1 ? maneuvers[m + 1].distAtPoint : totalLen;
    const segLen = Math.max(0, nextDist - curr.distAtPoint);
    let title: string;
    let instruction: string;
    if (isEn) {
      title = "Continue straight";
      instruction = "Continue straight along the walkway";
      if (curr.direction === "left") {
        title = "Turn left";
        instruction = "Turn left";
      } else if (curr.direction === "right") {
        title = "Turn right";
        instruction = "Turn right";
      } else if (curr.direction === "uturn") {
        title = "Make a U-turn";
        instruction = "Make a U-turn";
      } else if (m === 0) {
        title = "Head straight ahead";
        instruction = "Walk straight ahead along the walkway";
      }
    } else {
      title = "เดินตรงไปตามทางเดิน";
      instruction = "เดินตรงไปตามทางเดิน";
      if (curr.direction === "left") {
        title = "เลี้ยวซ้าย";
        instruction = "เลี้ยวซ้าย";
      } else if (curr.direction === "right") {
        title = "เลี้ยวขวา";
        instruction = "เลี้ยวขวา";
      } else if (curr.direction === "uturn") {
        title = "กลับหลังหัน";
        instruction = "กลับหลังหัน";
      } else if (m === 0) {
        title = "เดินตรงไปข้างหน้า";
        instruction = "เดินตรงไปตามทางเดิน";
      }
    }

    // Append nearby building landmark (name + wall color) at turn points without repeating the previous landmark
    if (
      landmarks &&
      landmarks.length > 0 &&
      (curr.direction === "left" ||
        curr.direction === "right" ||
        curr.direction === "uturn")
    ) {
      const lm = findNearbyLandmark(
        pts[curr.ptIndex],
        landmarks,
        lastLandmarkId,
        40
      );
      if (lm) {
        lastLandmarkId = lm.id;
        const phrase = formatLandmarkWithColor(lm, isEn ? "en" : "th");
        instruction = isEn
          ? `${instruction} near ${phrase}`
          : `${instruction} ใกล้${phrase}`;
      }
    }

    // Append concise contextual cue (elevator/stairs/covered/indoor) without cluttering
    const contextCue = findStepContextCue(curr.distAtPoint, nextDist);
    if (contextCue && !instruction.toLowerCase().includes(contextCue.toLowerCase())) {
      instruction = isEn
        ? `${instruction} (${contextCue})`
        : `${instruction} (${contextCue})`;
    }

    steps.push({
      index: steps.length,
      direction: curr.direction,
      title,
      instruction,
      startDistanceM: curr.distAtPoint,
      turnDistanceM: nextDist,
      segmentLengthM: segLen,
      bearingDeg: curr.bearingAfter,
      point: pts[curr.ptIndex],
    });
  }

  // Final arrival step
  steps.push({
    index: steps.length,
    direction: "arrive",
    title: isEn ? `Arrived at ${targetName}` : `ถึงจุดหมาย ${targetName}`,
    instruction: isEn
      ? `You have arrived at ${targetName}`
      : `ถึงบริเวณ ${targetName} แล้ว`,
    startDistanceM: totalLen,
    turnDistanceM: totalLen,
    segmentLengthM: 0,
    bearingDeg: prevBearing,
    point: pts[pts.length - 1],
  });

  return steps;
}

/**
 * Projects the user's current coordinates onto the active route polyline, splits the path into
 * passed (faded gray) vs remaining (bright sky-blue), and computes live turn-by-turn progression.
 */
export function computeRouteProgress(
  point: [number, number],
  polyline: [number, number][],
  steps: NavigationStep[],
  arrivalThresholdM = 5,
  options?: RouteProgressOptions
): ActiveNavigationProgress | null {
  if (!polyline || polyline.length === 0 || steps.length === 0) return null;

  const cum = computeCumulativeDistances(polyline);
  const totalDistanceM = cum[cum.length - 1] || 0;
  // A one-point path may contain only the arrival instruction. Keep it neutral until verified.
  if (options?.gpsArrived === false && steps.length === 1 && steps[0].direction === "arrive") {
    steps = [{ ...steps[0], direction: "straight", instruction: "" }];
  }
  const forceArrived = options?.gpsArrived ?? Boolean(options?.forceArrived);

  if (polyline.length === 1) {
    const dist = calculateDistanceMeters(
      point[0],
      point[1],
      polyline[0][0],
      polyline[0][1]
    );
    const arrived = options?.gpsArrived ?? (forceArrived || dist <= arrivalThresholdM);
    return {
      liveGps: options?.gpsArrived !== undefined,
      snappedPoint: polyline[0],
      passedPath: [polyline[0]],
      remainingPath: [polyline[0]],
      traveledDistanceM: 0,
      totalDistanceM: 0,
      remainingDistanceM: arrived ? 0 : dist,
      remainingMinutes: 1,
      distanceFromPathM: dist,
      currentSegmentBearingDeg: 0,
      activeStepIndex: 0,
      activeStep: steps[0],
      nextStep: null,
      distanceToNextTurnM: arrived ? 0 : Math.round(dist),
      hasArrived: arrived,
    };
  }

  let bestDistM: number;
  let bestSegIdx: number;
  let bestProjected: [number, number];
  let traveledDistanceM: number;
  let currentSegmentBearingDeg: number;
  let hasArrived: boolean;

  if (forceArrived) {
    bestSegIdx = polyline.length - 2;
    bestProjected = polyline[polyline.length - 1];
    traveledDistanceM = totalDistanceM;
    bestDistM = 0;
    currentSegmentBearingDeg = calculateBearing(
      polyline[bestSegIdx][0],
      polyline[bestSegIdx][1],
      polyline[bestSegIdx + 1][0],
      polyline[bestSegIdx + 1][1]
    );
    hasArrived = true;
  } else if (
    typeof options?.lockedProgressS === "number" &&
    Number.isFinite(options.lockedProgressS)
  ) {
    traveledDistanceM = Math.max(
      0,
      Math.min(totalDistanceM, options.lockedProgressS)
    );
    const sampled = samplePointAndBearingAtDistance(
      polyline,
      cum,
      traveledDistanceM
    );
    bestProjected = sampled.point;
    bestSegIdx = sampled.segmentIndex;
    currentSegmentBearingDeg = sampled.bearingDeg;
    bestDistM =
      typeof options.rawDistanceFromPathM === "number" &&
      Number.isFinite(options.rawDistanceFromPathM)
        ? options.rawDistanceFromPathM
        : 0;
    const remainingM = Math.max(0, totalDistanceM - traveledDistanceM);
    hasArrived = options.gpsArrived ?? (remainingM <= arrivalThresholdM);
  } else {
    const proj = projectPointOntoPolyline(point, polyline, cum);
    bestDistM = proj.distanceFromRouteMeters;
    bestSegIdx = proj.segmentIndex;
    bestProjected = proj.point;
    traveledDistanceM = proj.alongDistanceMeters;

    const lookAheadIdx =
      proj.t > 0.92 && bestSegIdx < polyline.length - 2
        ? bestSegIdx + 1
        : bestSegIdx;
    currentSegmentBearingDeg = calculateBearing(
      polyline[lookAheadIdx][0],
      polyline[lookAheadIdx][1],
      polyline[lookAheadIdx + 1][0],
      polyline[lookAheadIdx + 1][1]
    );

    const directDistToEnd = calculateDistanceMeters(
      point[0],
      point[1],
      polyline[polyline.length - 1][0],
      polyline[polyline.length - 1][1]
    );
    const remainingM = Math.max(0, totalDistanceM - traveledDistanceM);
    hasArrived = options?.gpsArrived ??
      (directDistToEnd <= arrivalThresholdM || remainingM <= arrivalThresholdM);
  }

  const remainingDistanceM = Math.max(0, totalDistanceM - traveledDistanceM);

  const passedPath: [number, number][] = [
    ...polyline.slice(0, bestSegIdx + 1),
    bestProjected,
  ];
  const remainingPath: [number, number][] = [
    bestProjected,
    ...polyline.slice(bestSegIdx + 1),
  ];

  // Determine active step index based on traveled distance
  // Keep the current turn available for the last GPS fix and its turn-now cue.
  const advanceMarginM = options?.gpsArrived === undefined ? 2 : 0;
  let activeStepIndex = steps.length - 1;
  if (!hasArrived) {
    for (let s = 0; s < steps.length - 1; s++) {
      if (traveledDistanceM < steps[s].turnDistanceM - advanceMarginM) {
        activeStepIndex = s;
        break;
      }
    }
  }

  if (options?.gpsArrived === false && steps[activeStepIndex].direction === "arrive") {
    activeStepIndex = Math.max(0, activeStepIndex - 1);
  }
  const activeStep = steps[activeStepIndex];
  const nextStep =
    activeStepIndex < steps.length - 1 ? steps[activeStepIndex + 1] : null;
  const distanceToNextTurnM = hasArrived
    ? 0
    : Math.max(0, Math.round(activeStep.turnDistanceM - traveledDistanceM));

  return {
    liveGps: options?.gpsArrived !== undefined,
    snappedPoint: bestProjected,
    passedPath,
    remainingPath,
    traveledDistanceM,
    totalDistanceM,
    remainingDistanceM,
    remainingMinutes: Math.max(
      1,
      Math.ceil(remainingDistanceM / DEFAULT_WALKING_SPEED_M_PER_MIN)
    ),
    distanceFromPathM: bestDistM,
    currentSegmentBearingDeg,
    activeStepIndex,
    activeStep,
    nextStep,
    distanceToNextTurnM,
    hasArrived,
  };
}

/**
 * Hybrid Neural TTS (`/api/tts`) + Upgraded Web Speech API Fallback.
 * - Normalizes spoken text via `formatSpokenNavigationText`
 * - Uses a singleton HTMLAudioElement unlocked once inside user tap gestures (iOS Safari / LINE safe)
 * - Caches MP3 ObjectURLs in a bounded client LRU map and revokes evicted URLs cleanly
 * - Includes a lightweight circuit-breaker cooldown (2 consecutive failures -> 2.5 min Web Speech fallback)
 * - Falls back immediately to ranked Web Speech API voices (`pickBestSpeechVoice`, rate 0.93) when offline/error/autoplay-blocked
 */

export interface SpeakNavigationOptions {
  enabled?: boolean;
  lang?: NavigationLang;
  tourSpeed?: number;
}

export type LongSpeechPlaybackState = "idle" | "loading" | "playing";

export interface SpeakLongNavigationOptions {
  lang?: NavigationLang;
  maxChunkChars?: number;
  onStateChange?: (state: LongSpeechPlaybackState) => void;
}

interface AudioElementWithPitchControl extends HTMLAudioElement {
  webkitPreservesPitch?: boolean;
  mozPreservesPitch?: boolean;
}

const TTS_API_PATH = "/api/tts";
const TTS_FETCH_TIMEOUT_MS = 2500;
const TTS_LONG_FETCH_TIMEOUT_MS = 4000;
const TTS_PREFETCH_TIMEOUT_MS = 3000;
const TTS_PREFETCH_CONCURRENCY = 2;
const MAX_CLIENT_AUDIO_CACHE = 60;
const TTS_FAILURE_THRESHOLD = 2;
const TTS_COOLDOWN_MS = 150_000; // 2.5 minutes

// 46-byte silent mono PCM WAV used once inside a user gesture to unlock HTMLAudioElement on iOS Safari / LINE
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

let cachedSpeechVoices: SpeechSynthesisVoice[] = [];
let voicesListenerAttached = false;
let speechUnlocked = false;
let isAudioElementUnlocked = false;
let sharedNavAudio: HTMLAudioElement | null = null;
let pendingSpeechTimerId: number | null = null;
let speechGenerationId = 0;
let activeTtsAbortController: AbortController | null = null;
let activeSpeechTourSpeed = 1;
let currentAudioPlaybackRateOverride: number | null = null;
let activeLongSpeechState: LongSpeechPlaybackState = "idle";
let activeLongSpeechCallback: ((state: LongSpeechPlaybackState) => void) | null = null;
const longSpeechStateListeners = new Set<(state: LongSpeechPlaybackState) => void>();
let activeLongCleanup: (() => void) | null = null;
let activeLongUtterance: SpeechSynthesisUtterance | null = null;

function emitLongSpeechState(
  nextState: LongSpeechPlaybackState,
  callbackOverride?: ((state: LongSpeechPlaybackState) => void) | null
): void {
  activeLongSpeechState = nextState;
  const cb =
    callbackOverride !== undefined ? callbackOverride : activeLongSpeechCallback;
  if (cb) {
    try {
      cb(nextState);
    } catch {
      // Ignore listener errors
    }
  }
  for (const listener of longSpeechStateListeners) {
    try {
      listener(nextState);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function cleanupActiveLongSpeech(): void {
  if (activeLongCleanup) {
    const cleanup = activeLongCleanup;
    activeLongCleanup = null;
    try {
      cleanup();
    } catch {
      // Ignore cleanup errors
    }
  }
  activeLongUtterance = null;
  const prevCb = activeLongSpeechCallback;
  activeLongSpeechCallback = null;
  if (activeLongSpeechState !== "idle" || prevCb !== null) {
    emitLongSpeechState("idle", prevCb);
  }
}

/**
 * Subscribes to global long-text read-aloud playback state ("idle" | "loading" | "playing").
 */
export function subscribeLongSpeechState(
  listener: (state: LongSpeechPlaybackState) => void
): () => void {
  longSpeechStateListeners.add(listener);
  try {
    listener(activeLongSpeechState);
  } catch {
    // Ignore subscriber errors
  }
  return () => {
    longSpeechStateListeners.delete(listener);
  };
}

function applyPlaybackRateToAudio(audio: HTMLAudioElement, rate: number): void {
  const safeRate =
    Number.isFinite(rate) && rate >= 0.5 && rate <= 2.0 ? rate : 1.0;
  try {
    const pitchAudio = audio as AudioElementWithPitchControl;
    pitchAudio.preservesPitch = true;
    pitchAudio.webkitPreservesPitch = true;
    pitchAudio.mozPreservesPitch = true;
    audio.defaultPlaybackRate = safeRate;
    audio.playbackRate = safeRate;
  } catch {
    // Ignore browser media rate restrictions
  }
}

/**
 * Returns the active 3-tier speech speed profile synced with the current 3D Guided Tour / navigation speed.
 */
export function getActiveNavigationSpeechSpeedProfile(): NavigationSpeechSpeedProfile {
  return getNavigationSpeechSpeedProfile(activeSpeechTourSpeed);
}

/**
 * Synchronizes speech playback speed in real time (1x / 2x / 3x):
 * - Immediately updates the active singleton HTMLAudioElement's playbackRate & preservesPitch
 *   so mid-sentence audio speeds up/slows down smoothly without cutting off or re-fetching `/api/tts`.
 * - Updates the active Web Speech API fallback rate for upcoming utterances.
 */
export function setNavigationSpeechPlaybackSpeed(
  tourSpeed: number
): NavigationSpeechSpeedProfile {
  activeSpeechTourSpeed =
    Number.isFinite(tourSpeed) && tourSpeed > 0 ? tourSpeed : 1;
  const profile = getNavigationSpeechSpeedProfile(activeSpeechTourSpeed);
  if (
    sharedNavAudio &&
    sharedNavAudio.src !== SILENT_WAV_DATA_URI &&
    currentAudioPlaybackRateOverride === null
  ) {
    applyPlaybackRateToAudio(sharedNavAudio, profile.audioPlaybackRate);
  }
  return profile;
}

// Client-side Circuit Breaker state
let ttsConsecutiveFailures = 0;
let ttsCooldownUntilMs = 0;

// Client-side LRU ObjectURL cache (`${lang}:${normalizedText}` -> `blob:...`)
const clientAudioUrlCache = new Map<string, string>();
const inFlightPrefetchKeys = new Set<string>();

function isTtsInCooldown(): boolean {
  return Date.now() < ttsCooldownUntilMs;
}

function recordTtsSuccess(): void {
  ttsConsecutiveFailures = 0;
  ttsCooldownUntilMs = 0;
}

function recordTtsFailure(): void {
  ttsConsecutiveFailures += 1;
  if (ttsConsecutiveFailures >= TTS_FAILURE_THRESHOLD) {
    ttsCooldownUntilMs = Date.now() + TTS_COOLDOWN_MS;
  }
}

function getCachedAudioUrl(key: string): string | null {
  const hit = clientAudioUrlCache.get(key);
  if (!hit) return null;
  // Promote to MRU
  clientAudioUrlCache.delete(key);
  clientAudioUrlCache.set(key, hit);
  return hit;
}

function setCachedAudioUrl(key: string, objectUrl: string): void {
  const existing = clientAudioUrlCache.get(key);
  if (existing && existing !== objectUrl) {
    if (!sharedNavAudio || sharedNavAudio.src !== existing) {
      try {
        URL.revokeObjectURL(existing);
      } catch {
        // Ignore revoke errors
      }
    }
    clientAudioUrlCache.delete(key);
  }

  while (clientAudioUrlCache.size >= MAX_CLIENT_AUDIO_CACHE) {
    const oldestKey = clientAudioUrlCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evictedUrl = clientAudioUrlCache.get(oldestKey);
    clientAudioUrlCache.delete(oldestKey);
    if (evictedUrl && (!sharedNavAudio || sharedNavAudio.src !== evictedUrl)) {
      try {
        URL.revokeObjectURL(evictedUrl);
      } catch {
        // Ignore revoke errors
      }
    }
  }

  clientAudioUrlCache.set(key, objectUrl);
}

function getSharedAudioElement(): HTMLAudioElement | null {
  if (typeof window === "undefined" || typeof Audio === "undefined") {
    return null;
  }
  if (!sharedNavAudio) {
    const audio = new Audio();
    audio.preload = "auto";
    // Inline playback flag for iOS Safari / WKWebView
    audio.setAttribute("playsinline", "true");
    // Re-apply playbackRate on loadedmetadata & playing so iOS Safari never silently resets speed to 1.0
    const syncRateOnMediaEvent = () => {
      if (audio.src === SILENT_WAV_DATA_URI) return;
      const rate =
        currentAudioPlaybackRateOverride ??
        getActiveNavigationSpeechSpeedProfile().audioPlaybackRate;
      applyPlaybackRateToAudio(audio, rate);
    };
    audio.addEventListener("loadedmetadata", syncRateOnMediaEvent);
    audio.addEventListener("playing", syncRateOnMediaEvent);
    sharedNavAudio = audio;
  }
  return sharedNavAudio;
}

function stopSharedAudioElement(): void {
  if (!sharedNavAudio) return;
  try {
    if (!sharedNavAudio.paused) {
      sharedNavAudio.pause();
    }
    if (sharedNavAudio.readyState > 0) {
      sharedNavAudio.currentTime = 0;
    }
  } catch {
    // Ignore media state errors
  }
}

function refreshCachedVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return [];
  }
  try {
    const synth = window.speechSynthesis;
    if (!voicesListenerAttached) {
      voicesListenerAttached = true;
      const onVoicesChanged = () => {
        try {
          const list = synth.getVoices();
          if (list.length > 0) {
            cachedSpeechVoices = list;
          }
        } catch {
          // Ignore browser voice enumeration errors
        }
      };
      if (typeof synth.addEventListener === "function") {
        synth.addEventListener("voiceschanged", onVoicesChanged);
      } else {
        synth.onvoiceschanged = onVoicesChanged;
      }
    }
    const current = synth.getVoices();
    if (current.length > 0) {
      cachedSpeechVoices = current;
    }
    return cachedSpeechVoices;
  } catch {
    return cachedSpeechVoices;
  }
}

/**
 * Unlocks BOTH the singleton HTMLAudioElement (for Neural TTS MP3 playback) and Web Speech API
 * inside a direct user tap/click gesture (required by iOS Safari & LINE In-App Browser).
 * Safe to call repeatedly: never overwrites `audio.src` once unlocked or while playing.
 */
export function unlockNavigationAudio(): void {
  if (typeof window === "undefined") return;

  // 1. Always warm up Web Speech voices & attach `voiceschanged` early for instant fallback
  if ("speechSynthesis" in window) {
    try {
      const synth = window.speechSynthesis;
      refreshCachedVoices();
      if (typeof synth.resume === "function") {
        synth.resume();
      }
      if (!speechUnlocked) {
        speechUnlocked = true;
        const warmup = new SpeechSynthesisUtterance("");
        warmup.volume = 0;
        warmup.rate = 0.93;
        synth.speak(warmup);
      }
    } catch {
      // Gracefully ignore browser speech restrictions
    }
  }

  // 2. Unlock singleton <audio> once without interrupting active playback
  if (!isAudioElementUnlocked) {
    const audio = getSharedAudioElement();
    if (audio && audio.paused && !audio.src) {
      try {
        audio.muted = true;
        audio.src = SILENT_WAV_DATA_URI;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === "function") {
          playPromise
            .then(() => {
              isAudioElementUnlocked = true;
              // Only pause/reset if no real TTS clip has replaced the silent URI
              if (audio.src === SILENT_WAV_DATA_URI) {
                try {
                  audio.pause();
                  audio.currentTime = 0;
                } catch {
                  // Ignore pause race
                }
              }
              audio.muted = false;
            })
            .catch(() => {
              audio.muted = false;
            });
        } else {
          isAudioElementUnlocked = true;
          audio.muted = false;
        }
      } catch {
        audio.muted = false;
      }
    }
  }
}

export function unlockSpeechSynthesis(): void {
  unlockNavigationAudio();
}

export function unlockThaiNavigationSpeech(): void {
  unlockNavigationAudio();
}

function speakViaWebSpeechFallback(
  normalizedText: string,
  lang: NavigationLang,
  gen: number,
  webSpeechRate?: number
): void {
  if (
    gen !== speechGenerationId ||
    typeof window === "undefined" ||
    !("speechSynthesis" in window)
  ) {
    return;
  }

  try {
    const synth = window.speechSynthesis;
    if (typeof synth.resume === "function") {
      synth.resume();
    }

    if (pendingSpeechTimerId !== null) {
      window.clearTimeout(pendingSpeechTimerId);
      pendingSpeechTimerId = null;
    }

    const utterance = new SpeechSynthesisUtterance(normalizedText);
    const speechLang = lang === "en" ? "en-US" : "th-TH";
    const resolvedRate =
      typeof webSpeechRate === "number" && Number.isFinite(webSpeechRate)
        ? webSpeechRate
        : getActiveNavigationSpeechSpeedProfile().webSpeechRate;
    utterance.lang = speechLang;
    utterance.rate = resolvedRate;
    utterance.pitch = 1.0;

    const voices = refreshCachedVoices();
    const bestVoice = pickBestSpeechVoice(voices, lang);
    if (bestVoice) {
      utterance.voice = bestVoice;
    }

    if (synth.speaking || synth.pending) {
      synth.cancel();
      pendingSpeechTimerId = window.setTimeout(() => {
        pendingSpeechTimerId = null;
        if (gen !== speechGenerationId) return;
        try {
          if (typeof synth.resume === "function") {
            synth.resume();
          }
          synth.speak(utterance);
        } catch {
          // Ignore browser speech errors gracefully
        }
      }, 60);
    } else {
      synth.speak(utterance);
    }
  } catch {
    // Ignore browser speech errors gracefully
  }
}

async function fetchTtsBlobUrl(
  normalizedText: string,
  lang: NavigationLang,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<{ url: string | null; abortedByCaller: boolean }> {
  const controller = new AbortController();
  let timedOut = false;
  let abortedByCaller = false;

  const onExternalAbort = () => {
    abortedByCaller = true;
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      return { url: null, abortedByCaller: true };
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetch(TTS_API_PATH, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: normalizedText, lang }),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok) {
      return { url: null, abortedByCaller: false };
    }

    const blob = await res.blob();
    if (!blob || blob.size === 0) {
      return { url: null, abortedByCaller: false };
    }

    const objectUrl = URL.createObjectURL(blob);
    return { url: objectUrl, abortedByCaller: false };
  } catch {
    return { url: null, abortedByCaller: abortedByCaller && !timedOut };
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

function playCachedUrlWithFallback(
  objectUrl: string,
  normalizedText: string,
  lang: NavigationLang,
  gen: number,
  speedOverride?: number
): void {
  if (gen !== speechGenerationId) return;

  const profile =
    typeof speedOverride === "number"
      ? getNavigationSpeechSpeedProfile(speedOverride)
      : getActiveNavigationSpeechSpeedProfile();

  const audio = getSharedAudioElement();
  if (!audio) {
    speakViaWebSpeechFallback(normalizedText, lang, gen, profile.webSpeechRate);
    return;
  }

  try {
    audio.muted = false;
    applyPlaybackRateToAudio(audio, profile.audioPlaybackRate);
    audio.src = objectUrl;
    audio.currentTime = 0;
    // Apply again immediately after changing `src` because Safari/WebKit can reset playbackRate on src load
    applyPlaybackRateToAudio(audio, profile.audioPlaybackRate);
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => {
          isAudioElementUnlocked = true;
          const latestProfile =
            typeof speedOverride === "number"
              ? getNavigationSpeechSpeedProfile(speedOverride)
              : getActiveNavigationSpeechSpeedProfile();
          applyPlaybackRateToAudio(audio, latestProfile.audioPlaybackRate);
        })
        .catch(() => {
          // If still the latest request (e.g., autoplay blocked), fall back immediately to Web Speech API
          if (gen === speechGenerationId) {
            const latestProfile =
              typeof speedOverride === "number"
                ? getNavigationSpeechSpeedProfile(speedOverride)
                : getActiveNavigationSpeechSpeedProfile();
            speakViaWebSpeechFallback(
              normalizedText,
              lang,
              gen,
              latestProfile.webSpeechRate
            );
          }
        });
    } else {
      isAudioElementUnlocked = true;
    }
  } catch {
    if (gen === speechGenerationId) {
      speakViaWebSpeechFallback(
        normalizedText,
        lang,
        gen,
        profile.webSpeechRate
      );
    }
  }
}

/**
 * Speaks a turn-by-turn navigation instruction using Hybrid Neural TTS (`/api/tts`)
 * with automatic instant fallback to upgraded Web Speech API (`pickBestSpeechVoice`).
 */
export function speakNavigationInstruction(
  text: string,
  options?: SpeakNavigationOptions
): void {
  const enabled = options?.enabled ?? true;
  const lang: NavigationLang = options?.lang ?? "th";
  const speedOverride = options?.tourSpeed;
  if (!enabled || typeof window === "undefined") {
    return;
  }

  const normalized = formatSpokenNavigationText(text, lang);
  if (!normalized) return;

  const speedProfile =
    typeof speedOverride === "number"
      ? getNavigationSpeechSpeedProfile(speedOverride)
      : getActiveNavigationSpeechSpeedProfile();

  // Ensure voices are warmed up for immediate fallback if needed
  refreshCachedVoices();

  // Cancel any prior speech or in-flight TTS fetch cleanly
  const gen = ++speechGenerationId;
  currentAudioPlaybackRateOverride = null;
  cleanupActiveLongSpeech();
  if (activeTtsAbortController) {
    activeTtsAbortController.abort();
    activeTtsAbortController = null;
  }
  if (pendingSpeechTimerId !== null) {
    window.clearTimeout(pendingSpeechTimerId);
    pendingSpeechTimerId = null;
  }
  stopSharedAudioElement();
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }

  const cacheKey = `${lang}:${normalized}`;
  const cachedUrl = getCachedAudioUrl(cacheKey);
  if (cachedUrl) {
    playCachedUrlWithFallback(cachedUrl, normalized, lang, gen, speedOverride);
    return;
  }

  const isOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;
  if (isOffline || isTtsInCooldown()) {
    speakViaWebSpeechFallback(
      normalized,
      lang,
      gen,
      speedProfile.webSpeechRate
    );
    return;
  }

  const reqAbort = new AbortController();
  activeTtsAbortController = reqAbort;

  void fetchTtsBlobUrl(
    normalized,
    lang,
    TTS_FETCH_TIMEOUT_MS,
    reqAbort.signal
  ).then(({ url, abortedByCaller }) => {
    if (activeTtsAbortController === reqAbort) {
      activeTtsAbortController = null;
    }

    if (abortedByCaller) {
      return;
    }

    if (url) {
      recordTtsSuccess();
      setCachedAudioUrl(cacheKey, url);
      if (gen === speechGenerationId) {
        playCachedUrlWithFallback(url, normalized, lang, gen, speedOverride);
      }
      return;
    }

    recordTtsFailure();
    if (gen === speechGenerationId) {
      const latestProfile =
        typeof speedOverride === "number"
          ? getNavigationSpeechSpeedProfile(speedOverride)
          : getActiveNavigationSpeechSpeedProfile();
      speakViaWebSpeechFallback(
        normalized,
        lang,
        gen,
        latestProfile.webSpeechRate
      );
    }
  });
}

/**
 * Quietly prefetches upcoming navigation phrases into the client ObjectURL LRU cache
 * so turn announcements play with near-zero latency.
 * Respects `navigator.onLine`, active circuit-breaker cooldown, and concurrency limit (2).
 */
export function prefetchNavigationSpeech(
  texts: readonly string[],
  lang: NavigationLang = "th"
): void {
  if (
    typeof window === "undefined" ||
    !texts ||
    texts.length === 0 ||
    isTtsInCooldown() ||
    (typeof navigator !== "undefined" && navigator.onLine === false)
  ) {
    return;
  }

  const queue: { normalized: string; cacheKey: string }[] = [];
  const seen = new Set<string>();

  for (const raw of texts) {
    const normalized = formatSpokenNavigationText(raw, lang);
    if (!normalized) continue;
    const cacheKey = `${lang}:${normalized}`;
    if (
      seen.has(cacheKey) ||
      clientAudioUrlCache.has(cacheKey) ||
      inFlightPrefetchKeys.has(cacheKey)
    ) {
      continue;
    }
    seen.add(cacheKey);
    queue.push({ normalized, cacheKey });
  }

  if (queue.length === 0) return;

  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      if (
        isTtsInCooldown() ||
        (typeof navigator !== "undefined" && navigator.onLine === false)
      ) {
        return;
      }
      const item = queue[cursor++];
      inFlightPrefetchKeys.add(item.cacheKey);
      try {
        const { url, abortedByCaller } = await fetchTtsBlobUrl(
          item.normalized,
          lang,
          TTS_PREFETCH_TIMEOUT_MS
        );
        if (abortedByCaller) continue;
        if (url) {
          recordTtsSuccess();
          setCachedAudioUrl(item.cacheKey, url);
        } else {
          recordTtsFailure();
        }
      } finally {
        inFlightPrefetchKeys.delete(item.cacheKey);
      }
    }
  };

  const workers = Math.min(TTS_PREFETCH_CONCURRENCY, queue.length);
  for (let i = 0; i < workers; i++) {
    void worker();
  }
}

function playAudioUrlAsync(
  objectUrl: string,
  gen: number,
  playbackRate: number
): Promise<boolean> {
  if (gen !== speechGenerationId) return Promise.resolve(false);
  const audio = getSharedAudioElement();
  if (!audio) return Promise.resolve(false);

  return new Promise<boolean>((resolve) => {
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      if (activeLongCleanup === cancelWait) {
        activeLongCleanup = null;
      }
      resolve(ok);
    };

    const onEnded = () => finish(true);
    const onError = () => finish(false);
    const cancelWait = () => finish(false);

    activeLongCleanup = cancelWait;
    audio.addEventListener("ended", onEnded, { once: true });
    audio.addEventListener("error", onError, { once: true });

    try {
      audio.muted = false;
      applyPlaybackRateToAudio(audio, playbackRate);
      audio.src = objectUrl;
      audio.currentTime = 0;
      applyPlaybackRateToAudio(audio, playbackRate);
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            isAudioElementUnlocked = true;
            if (gen === speechGenerationId) {
              applyPlaybackRateToAudio(audio, playbackRate);
            }
          })
          .catch(() => {
            finish(false);
          });
      } else {
        isAudioElementUnlocked = true;
      }
    } catch {
      finish(false);
    }
  });
}

function playChunkViaWebSpeechAsync(
  chunkText: string,
  lang: NavigationLang,
  gen: number,
  webSpeechRate: number
): Promise<void> {
  if (
    gen !== speechGenerationId ||
    typeof window === "undefined" ||
    !("speechSynthesis" in window)
  ) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    let settled = false;
    let watchdogId: number | null = null;
    let startDelayId: number | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (watchdogId !== null) {
        window.clearTimeout(watchdogId);
        watchdogId = null;
      }
      if (startDelayId !== null) {
        window.clearTimeout(startDelayId);
        startDelayId = null;
      }
      if (activeLongCleanup === cancelWait) {
        activeLongCleanup = null;
      }
      if (activeLongUtterance === utterance) {
        activeLongUtterance = null;
      }
      resolve();
    };

    const cancelWait = () => finish();

    const utterance = new SpeechSynthesisUtterance(chunkText);
    utterance.lang = lang === "en" ? "en-US" : "th-TH";
    utterance.rate = webSpeechRate;
    utterance.pitch = 1.0;

    const voices = refreshCachedVoices();
    const bestVoice = pickBestSpeechVoice(voices, lang);
    if (bestVoice) {
      utterance.voice = bestVoice;
    }

    utterance.onend = finish;
    utterance.onerror = finish;
    activeLongUtterance = utterance;
    activeLongCleanup = cancelWait;

    const watchdogMs = Math.max(15000, chunkText.length * 250);
    watchdogId = window.setTimeout(finish, watchdogMs);

    try {
      const synth = window.speechSynthesis;
      if (typeof synth.resume === "function") {
        synth.resume();
      }
      if (synth.speaking || synth.pending) {
        synth.cancel();
        startDelayId = window.setTimeout(() => {
          startDelayId = null;
          if (settled || gen !== speechGenerationId) {
            finish();
            return;
          }
          try {
            if (typeof synth.resume === "function") {
              synth.resume();
            }
            synth.speak(utterance);
          } catch {
            finish();
          }
        }, 60);
      } else {
        synth.speak(utterance);
      }
    } catch {
      finish();
    }
  });
}

/**
 * Reads long indoor guides or arrival summaries aloud sequentially in chunks (<= 185 chars each)
 * through the exact same Hybrid Neural TTS (`/api/tts` + client LRU cache + Web Speech fallback).
 * Always forces clear normal playback speed (1.0x), even immediately after a 2x/3x 3D Guided Tour,
 * and prefetches `chunk[i + 1]` while `chunk[i]` is playing for seamless transitions.
 */
export function speakLongNavigationText(
  text: string,
  options?: SpeakLongNavigationOptions
): void {
  if (typeof window === "undefined") {
    options?.onStateChange?.("idle");
    return;
  }

  const lang: NavigationLang = options?.lang ?? "th";
  const maxChunkChars =
    options?.maxChunkChars ?? DEFAULT_LONG_SPEECH_CHUNK_CHARS;
  const chunks = splitSpeechTextIntoChunks(text, maxChunkChars, lang);

  // Cancel any ongoing turn speech or prior read-aloud cleanly
  const gen = ++speechGenerationId;
  cleanupActiveLongSpeech();
  if (activeTtsAbortController) {
    activeTtsAbortController.abort();
    activeTtsAbortController = null;
  }
  if (pendingSpeechTimerId !== null) {
    window.clearTimeout(pendingSpeechTimerId);
    pendingSpeechTimerId = null;
  }
  stopSharedAudioElement();
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }

  if (chunks.length === 0) {
    currentAudioPlaybackRateOverride = null;
    emitLongSpeechState("idle", options?.onStateChange ?? null);
    return;
  }

  refreshCachedVoices();
  activeLongSpeechCallback = options?.onStateChange ?? null;
  // Force crystal-clear 1.0x speed for accessible indoor guide playback
  currentAudioPlaybackRateOverride = 1.0;

  void (async () => {
    try {
      for (let i = 0; i < chunks.length; i++) {
        if (gen !== speechGenerationId) return;

        const chunk = chunks[i];
        const cacheKey = `${lang}:${chunk}`;
        let objectUrl = getCachedAudioUrl(cacheKey);

        const isOffline =
          typeof navigator !== "undefined" && navigator.onLine === false;

        if (!objectUrl && !isOffline && !isTtsInCooldown()) {
          emitLongSpeechState("loading");
          const reqAbort = new AbortController();
          activeTtsAbortController = reqAbort;
          const { url, abortedByCaller } = await fetchTtsBlobUrl(
            chunk,
            lang,
            TTS_LONG_FETCH_TIMEOUT_MS,
            reqAbort.signal
          );
          if (activeTtsAbortController === reqAbort) {
            activeTtsAbortController = null;
          }
          if (abortedByCaller || gen !== speechGenerationId) return;
          if (url) {
            recordTtsSuccess();
            setCachedAudioUrl(cacheKey, url);
            objectUrl = url;
          } else {
            recordTtsFailure();
          }
        }

        if (gen !== speechGenerationId) return;

        // Prefetch the next chunk while the current chunk is playing
        if (i + 1 < chunks.length) {
          prefetchNavigationSpeech([chunks[i + 1]], lang);
        }

        emitLongSpeechState("playing");

        if (objectUrl) {
          const playedOk = await playAudioUrlAsync(objectUrl, gen, 1.0);
          if (gen !== speechGenerationId) return;
          if (!playedOk) {
            await playChunkViaWebSpeechAsync(chunk, lang, gen, 0.95);
          }
        } else {
          await playChunkViaWebSpeechAsync(chunk, lang, gen, 0.95);
        }
      }
    } finally {
      if (gen === speechGenerationId) {
        currentAudioPlaybackRateOverride = null;
        cleanupActiveLongSpeech();
      }
    }
  })();
}

/**
 * Speaks a Thai turn-by-turn instruction using Hybrid Neural TTS + Web Speech fallback.
 */
export function speakThaiNavigation(text: string, enabled: boolean): void {
  speakNavigationInstruction(text, { enabled, lang: "th" });
}

/**
 * Speaks a turn-by-turn instruction in the selected language (`th` or `en`).
 */
export function speakNavigation(
  text: string,
  enabled: boolean,
  lang: NavigationLang = "th"
): void {
  speakNavigationInstruction(text, { enabled, lang });
}

export function stopThaiNavigationSpeech(): void {
  if (typeof window === "undefined") return;
  speechGenerationId += 1;
  currentAudioPlaybackRateOverride = null;
  cleanupActiveLongSpeech();
  if (activeTtsAbortController) {
    activeTtsAbortController.abort();
    activeTtsAbortController = null;
  }
  if (pendingSpeechTimerId !== null) {
    window.clearTimeout(pendingSpeechTimerId);
    pendingSpeechTimerId = null;
  }
  stopSharedAudioElement();
  if (!("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
