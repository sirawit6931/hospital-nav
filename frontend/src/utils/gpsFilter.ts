import { calculateBearing, calculateDistanceMeters } from "../lib/hospital";
import {
  computeCumulativeDistances,
  getRouteEnvironment,
  projectPointOntoPolyline,
  projectPointOntoPolylineWithContinuity,
  samplePointAndBearingAtDistance,
  shortestAngleDeltaDeg,
  type RouteEdgeInterval,
} from "../lib/navigation";

// =============================================================================
// Configurable Field-Tuning Thresholds (Adaptive 3-Tier Hospital GPS Engine)
// =============================================================================

/** Outdoor / clear-sky accuracy threshold (meters). */
export const GOOD_ACCURACY_M = 15;

/** Covered walkway / semi-indoor accuracy threshold (meters). */
export const MEDIUM_ACCURACY_M = 40;

/**
 * Cold-start tolerance (meters): when opening the app for the very first time
 * under a building roof (no prior fix yet), accept an initial reading up to this
 * accuracy as a temporary position so indoor mobile devices still lock quickly
 * while rejecting coarse desktop IP geolocation (typically 500m - 10km).
 */
export const COLD_START_MAX_ACCURACY_M = 120;

/**
 * Sakon Nakhon Hospital geographic bounding box matching Public3DMap maxBounds.
 * Readings outside this box are flagged as `out_of_bounds` rather than faked inside campus.
 */
export const HOSPITAL_BOUNDS = {
  minLat: 17.1555,
  maxLat: 17.1710,
  minLng: 104.1490,
  maxLng: 104.1670,
} as const;

export function isWithinHospitalBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= HOSPITAL_BOUNDS.minLat &&
    lat <= HOSPITAL_BOUNDS.maxLat &&
    lng >= HOSPITAL_BOUNDS.minLng &&
    lng <= HOSPITAL_BOUNDS.maxLng
  );
}

/** Show gentle manual-start helper chip if starting navigation above this accuracy. */
export const START_GUARD_ACCURACY_M = 25;

export type StartGuard = { startS: number | null } | null;

export function beginStartGuard(accuracy: number | null, startS: number | null): StartGuard {
  return accuracy !== null && Number.isFinite(accuracy) && accuracy > START_GUARD_ACCURACY_M
    ? { startS } : null;
}

// A dismissed guard cannot be rearmed by a new GPS fix or a route reseed.
function updateStartGuard(
  guard: StartGuard,
  event: { accuracy: number; confirmedS?: number | null } | "reroute"
): StartGuard {
  if (!guard || event === "reroute" || event.accuracy <= 20) return null;
  if (event.confirmedS == null) return guard;
  if (guard.startS === null) return { startS: event.confirmedS };
  return event.confirmedS - guard.startS > 15 ? null : guard;
}

export function gpsNotice(
  state: { weak: boolean; guard: StartGuard },
  event: { weak: boolean } | { start: StartGuard } | { accuracy: number; confirmedS?: number | null } | "reroute"
) {
  if (event !== "reroute" && "weak" in event) {
    if (state.weak === event.weak) return state;
    return { weak: event.weak, guard: event.weak ? null : state.guard };
  }
  const guard = event !== "reroute" && "start" in event
    ? (state.weak ? null : event.start)
    : updateStartGuard(state.guard, event);
  return guard === state.guard ? state : { ...state, guard };
}

/** Maximum GPS accuracy allowed to evaluate Auto-Reroute (never reroute on noisy >25m signals). */
export const REROUTE_MAX_ACCURACY_M = 25;

/** Good-GPS (<= 15m) OFF_PATH cross-track distance threshold for Auto-Reroute (meters). */
export const REROUTE_GOOD_DIST_M = 14;

/** Moderate-GPS (15-25m) minimum OFF_PATH distance threshold: Math.max(18, accuracy * 0.85). */
export const REROUTE_MODERATE_MIN_DIST_M = 18;
export const REROUTE_MODERATE_ACC_FACTOR = 0.85;

/** Distance off the active route polyline required for immediate Auto-Reroute once OFF_PATH. */
export const REROUTE_DISTANCE_M = 16;

/** Number of consecutive valid off-route readings needed to confirm Auto-Reroute. */
export const REROUTE_CONFIRM_COUNT = 3;

/** Sustained continuous duration (ms) of valid OFF_PATH readings to confirm Auto-Reroute. */
export const REROUTE_CONFIRM_DURATION_MS = 4500;

/** Minimum cooldown (ms) between consecutive Auto-Reroutes. */
export const REROUTE_COOLDOWN_MS = 8000;

/** Anti-teleport maximum plausible pedestrian speed during normal tracking (m/s). */
export const MAX_WALKING_SPEED_MPS = 4.5;

/** Relaxed pedestrian speed ceiling after screen wake or signal gap > 6s (m/s). */
export const MAX_WAKE_WALKING_SPEED_MPS = 6.0;

/** Gap duration (s) above which the relaxed wake speed ceiling applies. */
export const WAKE_SPEED_GAP_SEC = 6;

/** Maximum age (ms) of a GPS reading accepted during active navigation before rejecting as stale. */
export const MAX_GPS_READING_AGE_MS = 8000;

/** Sudden jump distance (meters) above which the anti-teleport speed gate applies. */
export const TELEPORT_DISTANCE_M = 25;

/** Consecutive readings in the new area required to accept a large jump (e.g., screen-lock walk). */
export const TELEPORT_CONFIRM_COUNT = 3;

/** Route-lock projection threshold during good outdoor GPS signal (meters). */
export const ROUTE_LOCK_GOOD_M = 14;

/** Route-lock projection threshold during medium/covered-walkway GPS signal (meters). */
export const ROUTE_LOCK_MEDIUM_M = 28;

/** Suppress small backward jitter along the active route polyline (meters). */
export const BACKWARD_JITTER_SUPPRESS_M = 4.5;

/** Sustained weak signal duration before surfacing the calm indoor hint pill (ms). */
export const WEAK_SIGNAL_PERSIST_MS = 5000;

/** Stale GPS silence threshold during real navigation before degrading to weak signal (ms). */
export const STALE_GPS_TIMEOUT_MS = 11000;

/** Minimum verified outdoor walk distance (meters) before releasing a scanned QR anchor. */
export const QR_ANCHOR_RELEASE_MOVE_M = 12;

// =============================================================================
// Layer 1 & 2: Hysteresis Route-Lock & 1D Monotonic Polyline Progress Constants
// =============================================================================

/** Lock-On radius when GPS is accurate (meters). */
export const ROUTE_LOCK_ON_DIST_M = 14;

/** Open-parking-lot start exception: confident accuracy threshold (meters). */
export const ROUTE_LOCK_START_OFFPATH_ACC_M = 12;

/** Distance to path required to lock on after starting genuinely off-path (meters). */
export const ROUTE_LOCK_START_REJOIN_M = 12;

/** Accuracy above which noisy-corridor lock-on radius applies (meters). */
export const ROUTE_LOCK_NOISY_ACC_M = 20;

/** Maximum noisy-corridor lock-on radius: Math.min(28, accuracy * 0.7) (meters). */
export const ROUTE_LOCK_NOISY_MAX_M = 28;

/** Good GPS accuracy ceiling for fast sustained unlock (meters). */
export const ROUTE_UNLOCK_GOOD_ACC_M = 15;

/** Cross-track distance threshold for good GPS unlock (meters). */
export const ROUTE_UNLOCK_GOOD_DIST_M = 13;

/** Sustained duration (ms) required for good GPS unlock. */
export const ROUTE_UNLOCK_GOOD_DURATION_MS = 3000;

/** Minimum readings required for good GPS unlock. */
export const ROUTE_UNLOCK_GOOD_MIN_READINGS = 3;

/** Moderate GPS accuracy ceiling for sustained same-side unlock (meters). */
export const ROUTE_UNLOCK_MODERATE_MAX_ACC_M = 30;

/** Minimum cross-track distance threshold for moderate GPS unlock: Math.max(18, accuracy * 0.75). */
export const ROUTE_UNLOCK_MODERATE_MIN_DIST_M = 18;

/** Accuracy multiplier for moderate GPS unlock threshold. */
export const ROUTE_UNLOCK_MODERATE_ACC_FACTOR = 0.75;

/** Sustained duration (ms) required for moderate GPS same-side unlock. */
export const ROUTE_UNLOCK_MODERATE_DURATION_MS = 4500;

/** Minimum readings required for moderate GPS unlock. */
export const ROUTE_UNLOCK_MODERATE_MIN_READINGS = 3;

/** Distance to route required to re-lock cleanly after unlocking to OFF_PATH (meters). */
export const ROUTE_RELOCK_DIST_M = 9;

/** Consecutive readings within ROUTE_RELOCK_DIST_M required to re-lock to ON_PATH_LOCKED. */
export const ROUTE_RELOCK_CONFIRM_COUNT = 2;

/** Legacy alias kept for anti-teleport threshold compatibility. */
export const ROUTE_UNLOCK_MAX_ACC_M = 18;
export const ROUTE_UNLOCK_DIST_M = ROUTE_UNLOCK_GOOD_DIST_M;
export const ROUTE_UNLOCK_CONFIRM_COUNT = ROUTE_UNLOCK_GOOD_MIN_READINGS;

/** Accuracy threshold above which heavy 1D damping & jump rejection activate (meters). */
export const PROGRESS_NOISY_ACC_M = 45;

/** Maximum 1D EMA alpha when accuracy > 45m. */
export const PROGRESS_NOISY_MAX_ALPHA = 0.12;

/** Stationary deadband along the route polyline when standing still (meters). */
export const PROGRESS_STATIONARY_DEADBAND_M = 2.5;

/** Smaller forward deadband while already walking steadily along the route (meters). */
export const PROGRESS_MOVING_DEADBAND_M = 0.9;

/** Realistic pedestrian forward speed window for forward-fast 1D smoothing (m/s). */
export const FORWARD_WALK_MIN_SPEED_MPS = 0.4;
export const FORWARD_WALK_MAX_SPEED_MPS = 2.2;

/** Upper limit for weak GPS assisted display motion. */
export const COVERED_INTERVAL_MAX_ACC_M = 65;
export const COVERED_WALKWAY_MIN_DELTA_M = 1.5;
export const COVERED_WALKWAY_MAX_DELTA_M = 7.0;
export const COVERED_WALKWAY_ALPHA = 0.25;
export const COVERED_WALKWAY_MAX_STEP_M = 1.6;

/** Continuity-aware map-matching local search window bounds (meters). */
export const CONTINUITY_SEARCH_BACK_M = 18;
export const CONTINUITY_SEARCH_FORWARD_MIN_M = 25;
export const CONTINUITY_SEARCH_FORWARD_MAX_M = 60;
export const CONTINUITY_SEARCH_SPEED_FACTOR = 3.5;

/** Bounded velocity lead compensation while walking steadily forward. */
export const VELOCITY_LEAD_MIN_SPEED_MPS = 0.5;
export const VELOCITY_LEAD_TIME_S = 0.7;
export const VELOCITY_LEAD_MAX_M = 1.2;

/** Maximum forward progression speed when ON_PATH_LOCKED (m/s). */
export const PROGRESS_MAX_WALK_SPEED_MPS = 2.8;

/** Maximum accuracy allowed to confirm genuine backward walking (meters). */
export const PROGRESS_BACKWARD_MAX_ACC_M = 20;

/** Minimum backward delta required per fix to count toward backward confirmation (meters). */
export const PROGRESS_BACKWARD_MIN_DELTA_M = 12;

/** Consecutive reliable backward fixes required before allowing s to decrease. */
export const PROGRESS_BACKWARD_CONFIRM_COUNT = 3;

// =============================================================================
// Assisted 1D PDR (Pedestrian Dead Reckoning) Fusion Guardrails
// =============================================================================

/** Default 1D route advance per confirmed PDR step (meters). */
export const PDR_STEP_LENGTH_M = 0.65;

/** Hard cap on unverified cumulative PDR advance without a fresh plausible GPS update (meters). */
export const PDR_MAX_UNVERIFIED_ADVANCE_M = 15.0;

/** Slightly expanded PDR unverified budget when route metadata confirms covered/indoor passthrough (meters). */
export const PDR_MAX_UNVERIFIED_ADVANCE_COVERED_M = 18.0;

/** Sharp turn angle threshold (deg) that PDR must never step past blindly. */
export const PDR_TURN_ANGLE_DEG = 35;

/** Safety stop buffer before an upcoming sharp turn (meters). */
export const PDR_TURN_BUFFER_M = 1.5;

/** Soft re-anchor blend factor when good outdoor GPS returns after PDR steps. */
export const PDR_REANCHOR_ALPHA = 0.35;

/** Compass-vs-route angular mismatch (deg) above which 1D PDR pauses forward advancement. */
export const PDR_HEADING_GATE_ANGLE_DEG = 65;

/** Consecutive misaligned steps required before pausing 1D PDR forward advancement. */
export const PDR_HEADING_GATE_CONSECUTIVE_STEPS = 2;

/** Accuracy ceiling (meters) required to fully reset unverified PDR distance budget. */
export const PDR_RESET_TRUSTED_ACC_M = 20;

/** Accuracy ceiling (meters) for proportional PDR budget decay (no reset above this). */
export const PDR_DECAY_MAX_ACC_M = 30;

// =============================================================================
// Strict Arrival Detection & Latching Constants
// =============================================================================

/** Strict OFF_PATH arrival radius (meters) measured to the red destination pin. */
export const ARRIVAL_DISTANCE_M = 5;

/** Normal GPS (<= 40m) locked arrival thresholds: requires BOTH route progress and proximity. */
export const ARRIVAL_LOCKED_REMAINING_M = 8;
export const ARRIVAL_LOCKED_EUCLIDEAN_M = 12;
export const ARRIVAL_MAX_CROSS_TRACK_M = 10;

/** Consecutive confirming GPS samples required before latching arrival. */
export const ARRIVAL_CONFIRM_COUNT = 2;

/** Maximum GPS accuracy (meters) allowed to confirm arrival while OFF_PATH. */
export const ARRIVAL_OFF_PATH_MAX_ACC_M = GOOD_ACCURACY_M;

export type GpsSignalTier = "good" | "medium" | "weak";

export type RouteLockState = "OFF_PATH" | "ON_PATH_LOCKED";

export type GpsFilterStatusReason =
  | "accepted"
  | "cold_start_temporary"
  | "cold_start_rejected"
  | "recovering"
  | "weak_held"
  | "stale_timestamp"
  | "anti_teleport_ignored"
  | "invalid_coords"
  | "mock_bypass";

export interface GpsReadingInput {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp?: number;
}

export interface GpsFilterProcessOptions {
  activeRoutePath?: [number, number][] | null;
  isNavigating?: boolean;
  /** When true, bypasses all snapping so Mock GPS markers stay at exact clicked coordinates. */
  isMockGps?: boolean;
  /** Optional wall-clock reference (epoch ms) for deterministic stale-timestamp rejection. */
  nowMs?: number;
  /** Optional nearby Admin walkway edge polylines for non-navigating OFF_PATH gentle snapping. */
  nearbyWalkwaySegments?: [number, number][][] | null;
  /** Optional live smoothed compass heading (0-360 deg true North) for heading-gated 1D PDR. */
  compassHeadingDeg?: number | null;
  /** Optional exact red destination pin coordinates [lat, lng] (defaults to final route vertex). */
  destinationCoords?: [number, number] | null;
  /** Optional route edge metadata intervals (covered walkways / indoor passthrough segments). */
  routeIntervals?: RouteEdgeInterval[] | null;
}

export interface GpsFilterResult extends GpsSampleResult {
  /** Verified only by GPS, never by extrapolation, coasting or step detection. */
  confirmedProgressS: number | null;
  displayProgressS: number | null;
  recovering: boolean;
}

interface GpsSampleResult {
  accepted: boolean;
  reason: GpsFilterStatusReason;
  tier: GpsSignalTier;
  accuracy: number;
  /** Filtered/smoothed coordinate prior to route-lock projection (or held coord when weak/rejected). */
  rawCoords: [number, number];
  /** Final coordinate for map display (strictly on Admin polyline when ON_PATH_LOCKED). */
  displayCoords: [number, number];
  isHeld: boolean;
  isTeleportRejected: boolean;
  isColdStartTemporary: boolean;
  isSnappedToRoute: boolean;
  routeLockState: RouteLockState;
  /** Display target including step estimates and velocity lead (meters) when ON_PATH_LOCKED; null when OFF_PATH. */
  lockedProgressS: number | null;
  /** Raw projected 1D distance along route polyline (meters) for diagnostics. */
  projectedS: number | null;
  /** Total length of active route polyline in meters (0 if no route). */
  totalRouteLengthM: number;
  /** Tangent bearing (deg) of the active route segment at lockedProgressS, if locked. */
  segmentBearingDeg: number | null;
  /** True when stationary deadband or hold suppressed movement on this reading. */
  isStationary: boolean;
  /** Filtered forward walking speed along the route polyline (m/s), 0 when stationary or OFF_PATH. */
  estimatedSpeedMps: number;
  closestPointOnRoute: [number, number] | null;
  distanceFromRouteMeters: number;
  shouldReroute: boolean;
  /** True when 1D PDR is currently paused because user is facing > 65 deg off the active route segment. */
  pdrGatedByHeading: boolean;
  /** Latched arrival flag for the active navigation session (never reverts to false on GPS drift). */
  hasArrived: boolean;
  /** Distance (meters) to the red destination pin (capped to <= ARRIVAL_DISTANCE_M once latched). */
  distanceToDestinationMeters: number | null;
  jumpMeters: number;
  timestamp: number;
}

export interface PdrStepResult {
  accepted: boolean;
  sheltered: boolean;
  lockedProgressS: number;
  displayCoords: [number, number];
  segmentBearingDeg: number;
  estimatedSpeedMps: number;
  pdrUnverifiedAdvanceM: number;
  pdrOffsetM: number;
  cappedByTurn: boolean;
  cappedByMaxDistance: boolean;
  gatedByHeading: boolean;
  hasArrived: boolean;
  distanceToDestinationMeters: number | null;
}

export interface HospitalGpsFilter {
  process: (
    reading: GpsReadingInput,
    options?: GpsFilterProcessOptions
  ) => GpsFilterResult;
  /** Advances 1D progress along the locked route polyline by one confirmed PDR step (strictly assistive). */
  applyPdrStep: (
    stepLengthM?: number,
    timestamp?: number,
    compassHeadingDeg?: number | null
  ) => PdrStepResult | null;
  /** Returns current PDR unverified advance, offset, and heading-gate diagnostics for ?debugGps=1. */
  getPdrDiagnostics: () => {
    unverifiedAdvanceM: number;
    offsetM: number;
    gatedByHeading: boolean;
  };
  /** Resets EMA, anti-teleport, route-lock progress, and hysteresis state. */
  reset: (seedCoord?: [number, number] | null) => void;
  /** Smoothly releases a QR starting-point anchor without wiping ON_PATH_LOCKED, currentS, or PDR progress. */
  releaseQrAnchorWithBlend: (
    reading: GpsReadingInput,
    options?: GpsFilterProcessOptions
  ) => GpsFilterResult;
  /** Clears route-specific lock, progress s, & reroute hysteresis when a new route is loaded. */
  notifyRouteChanged: () => void;
  /** Clears reroute & unlock counters during stale GPS roof silence WITHOUT losing ON_PATH_LOCKED or s. */
  markSignalStale: () => void;
  setManualMode: (active: boolean) => void;
  canRetryReroute: (nowMs: number) => boolean;
  /** Seeds initial route-lock evaluation immediately upon starting navigation. */
  seedNavigationStart: (
    coord: [number, number],
    accuracy: number,
    routePath: [number, number][] | null,
    timestamp?: number
  ) => {
    routeLockState: RouteLockState;
    lockedProgressS: number | null;
    displayCoords: [number, number];
    distanceFromRouteMeters: number;
    segmentBearingDeg: number | null;
  };
  /** Records an external reroute trigger so cooldown remains consistent. */
  markRerouteTriggered: (timestamp?: number) => void;
  /** Returns the current held/smoothed coordinate, if any. */
  getLastCoords: () => [number, number] | null;
  /** Returns the current route-lock state. */
  getRouteLockState: () => RouteLockState;
  /** Returns whether arrival has been latched for the current navigation session. */
  isArrived: () => boolean;
  /** Explicitly clears the arrival latch (also cleared on reset / notifyRouteChanged). */
  clearArrival: () => void;
}

export function classifyGpsTier(accuracyMeters: number): GpsSignalTier {
  if (accuracyMeters <= GOOD_ACCURACY_M) return "good";
  if (accuracyMeters <= MEDIUM_ACCURACY_M) return "medium";
  return "weak";
}

/**
 * Computes accuracy-scaled OFF_PATH cross-track distance threshold (meters) for Auto-Reroute:
 * - accuracy <= 15m: > 14m
 * - 15m < accuracy <= 25m: > Math.max(18, accuracy * 0.85)
 * - accuracy > 25m: Infinity (auto-reroute suppressed)
 */
export function getOffPathRerouteThresholdM(accuracyMeters: number): number {
  if (!Number.isFinite(accuracyMeters) || accuracyMeters > REROUTE_MAX_ACCURACY_M) {
    return Infinity;
  }
  if (accuracyMeters <= GOOD_ACCURACY_M) {
    return REROUTE_GOOD_DIST_M;
  }
  return Math.max(
    REROUTE_MODERATE_MIN_DIST_M,
    accuracyMeters * REROUTE_MODERATE_ACC_FACTOR
  );
}

function computeDynamicEmaAlpha(
  tier: GpsSignalTier,
  accuracy: number,
  jumpMeters: number,
  dtSec = 1.0
): number {
  const safeDt =
    typeof dtSec === "number" && Number.isFinite(dtSec)
      ? Math.max(0.1, Math.min(10, dtSec))
      : 1.0;

  if (tier === "good") {
    const clampedAcc = Math.max(5, Math.min(GOOD_ACCURACY_M, accuracy));
    const ratio = (clampedAcc - 5) / (GOOD_ACCURACY_M - 5);
    let tauSec = 0.72 + ratio * 0.37; // ~0.72s (5m) -> ~1.09s (15m)
    if (jumpMeters < 1.2 && accuracy > 8) {
      tauSec = Math.max(tauSec, 2.3);
    }
    return 1 - Math.exp(-safeDt / tauSec);
  }

  if (tier === "medium") {
    const clampedAcc = Math.max(GOOD_ACCURACY_M, Math.min(MEDIUM_ACCURACY_M, accuracy));
    const ratio =
      (clampedAcc - GOOD_ACCURACY_M) / (MEDIUM_ACCURACY_M - GOOD_ACCURACY_M);
    const tauSec = 2.32 + ratio * 2.16; // ~2.32s (15m) -> ~4.48s (40m)
    return 1 - Math.exp(-safeDt / tauSec);
  }

  return 0;
}

/**
 * Computes conservative 1D progress smoothing alpha when ON_PATH_LOCKED
 * (used for backward confirmation, noisy >45m fixes, or non-walking spikes):
 * - accuracy <= 15m: 0.75 -> 0.55
 * - 15m < accuracy <= 45m: 0.45 -> 0.15
 * - accuracy > 45m: heavily damped <= 0.12 (0.12 down to 0.06)
 */
function compute1DProgressAlpha(accuracy: number): number {
  if (accuracy <= GOOD_ACCURACY_M) {
    const clamped = Math.max(5, Math.min(GOOD_ACCURACY_M, accuracy));
    const ratio = (clamped - 5) / (GOOD_ACCURACY_M - 5);
    return 0.75 - ratio * 0.2;
  }
  if (accuracy <= PROGRESS_NOISY_ACC_M) {
    const ratio =
      (accuracy - GOOD_ACCURACY_M) / (PROGRESS_NOISY_ACC_M - GOOD_ACCURACY_M);
    return 0.45 - ratio * 0.3;
  }
  const noisyRatio = Math.min(1, (accuracy - PROGRESS_NOISY_ACC_M) / 40);
  return Math.min(PROGRESS_NOISY_MAX_ALPHA, 0.12 - noisyRatio * 0.06);
}

/**
 * Asymmetric forward-fast 1D smoothing alpha when ON_PATH_LOCKED and a new fix
 * projects cleanly forward within realistic walking speed (0.4-2.2 m/s):
 * - good (accuracy <= 15m): 0.75 -> 0.65
 * - medium (15m < accuracy <= 40m): 0.50 -> 0.40
 */
function computeForwardFast1DAlpha(accuracy: number): number {
  if (accuracy <= GOOD_ACCURACY_M) {
    const clamped = Math.max(5, Math.min(GOOD_ACCURACY_M, accuracy));
    const ratio = (clamped - 5) / (GOOD_ACCURACY_M - 5);
    return 0.75 - ratio * 0.1;
  }
  if (accuracy <= MEDIUM_ACCURACY_M) {
    const ratio =
      (accuracy - GOOD_ACCURACY_M) / (MEDIUM_ACCURACY_M - GOOD_ACCURACY_M);
    return 0.5 - ratio * 0.1;
  }
  return compute1DProgressAlpha(accuracy);
}

export function createHospitalGpsFilter(): HospitalGpsFilter {
  let hasFix = false;
  let isColdStartTemp = false;
  let smoothedCoords: [number, number] | null = null;
  let lastAcceptedTimestamp = 0;

  // Anti-teleport confirmation state
  let teleportCandidateCoords: [number, number] | null = null;
  let teleportCandidateCount = 0;

  // Layer 1 & 2: Hysteresis Route-Lock & 1D Monotonic Progress state
  let routeLockState: RouteLockState = "OFF_PATH";
  // Keep measured progress separate from all display-only estimates.
  let baseS: number | null = null;
  let manualMode = false;
  let recovering = false;
  let lastFixWallMs = 0;
  let lastFixTime = 0;
  let lastOffRouteEvidenceMs = 0;
  let recoveryCount = 0;
  let recoveryPoint: [number, number] | null = null;
  let recoveryNeedsThree = false;
  let weakCount = 0;
  let weakS = 0;
  let weakTime = 0;
  let weakPoint: [number, number] | null = null;
  let verifiedExit = false;
  let recoveringExit = false;
  let currentS: number | null = null;
  let estimatedSpeedMps = 0;
  let steadyForwardCount = 0;
  let cornerFix: { s: number; time: number; intervals: number } | null = null;
  let lastProgressTimestampMs = 0;
  let unlockStreakCount = 0;
  let unlockSinceMs: number | null = null;
  let unlockOffSide: -1 | 0 | 1 = 0;
  let unlockHadModerate = false;
  let unlockedFromPath = false;
  let relockConfirmCount = 0;
  let relockCandidateS: number | null = null;
  let backwardConfidentCount = 0;
  let hasEvaluatedRouteStart = false;
  let startedOffPathConfident = false;

  // Cached cumulative distances & sharp turn positions for the active route polyline reference
  let cachedRouteRef: [number, number][] | null = null;
  let cachedRouteCum: number[] = [];
  let cachedTurnDistancesM: number[] = [];
  let cachedRouteIntervals: RouteEdgeInterval[] = [];

  const getActiveIntervalFlags = (s: number | null) =>
    getRouteEnvironment(cachedRouteIntervals, s);


  // Assisted 1D PDR fusion state (strictly assistive; 0 when no PDR steps applied)
  let pdrUnverifiedAdvanceM = 0;
  let pdrOffsetM = 0;
  let lastPdrStepAtMs = 0;
  let pdrMisalignedSteps = 0;
  let pdrGatedByHeading = false;
  let lastKnownCompassHeadingDeg: number | null = null;

  // Auto-reroute hysteresis state
  let offRouteCount = 0;
  let offRouteSinceMs: number | null = null;
  let lastRerouteAtMs = 0;

  // Latched arrival state (requires route progress + proximity + 2 confirming samples; never reverts on drift)
  let arrivedLatched = false;
  let arrivedDistanceM: number | null = null;
  let arrivalConfirmCount = 0;
  let cachedDestinationCoords: [number, number] | null = null;

  const resolveDestinationPin = (
    routePath: [number, number][] | null,
    explicitDest?: [number, number] | null
  ): [number, number] | null => {
    if (
      explicitDest &&
      Number.isFinite(explicitDest[0]) &&
      Number.isFinite(explicitDest[1])
    ) {
      cachedDestinationCoords = [explicitDest[0], explicitDest[1]];
      return cachedDestinationCoords;
    }
    if (cachedDestinationCoords) {
      return cachedDestinationCoords;
    }
    if (routePath && routePath.length > 0) {
      return routePath[routePath.length - 1];
    }
    return null;
  };

  // The last route vertex is the entrance. An explicit building pin may be its centroid.
  const evaluateLockedArrival = (
    incoming: [number, number],
    path: [number, number][],
    crossTrackM: number,
    accuracy: number,
    eligible = true
  ) => {
    const entrance = path[path.length - 1];
    const directM = calculateDistanceMeters(incoming[0], incoming[1], entrance[0], entrance[1]);
    const remainingM = Math.max(0, getRouteCum(path)[path.length - 1] - (baseS ?? 0));
    if (!arrivedLatched) {
      const qualifies = eligible && !recovering && !manualMode &&
        accuracy <= MEDIUM_ACCURACY_M && crossTrackM <= ARRIVAL_MAX_CROSS_TRACK_M &&
        remainingM <= ARRIVAL_LOCKED_REMAINING_M && directM <= ARRIVAL_LOCKED_EUCLIDEAN_M;
      arrivalConfirmCount = qualifies ? arrivalConfirmCount + 1 : 0;
      if (arrivalConfirmCount >= ARRIVAL_CONFIRM_COUNT) {
        arrivedLatched = true;
        arrivedDistanceM = directM;
        clearRerouteHysteresis();
        clearUnlockStreak();
      }
    }
    return {
      hasArrived: arrivedLatched,
      distanceToDestinationMeters: arrivedDistanceM ?? Math.max(remainingM, directM),
    };
  };

  const evaluateOffPathArrival = (
    isNavigating: boolean,
    coord: [number, number],
    accuracy: number,
    destPin: [number, number] | null,
    eligibleForTrigger: boolean,
    immediateConfirm = false
  ): { hasArrived: boolean; distanceToDestinationMeters: number | null } => {
    if (!destPin) {
      return {
        hasArrived: isNavigating ? arrivedLatched : false,
        distanceToDestinationMeters: isNavigating ? arrivedDistanceM : null,
      };
    }
    const distM = calculateDistanceMeters(
      coord[0],
      coord[1],
      destPin[0],
      destPin[1]
    );
    if (!isNavigating) {
      return { hasArrived: false, distanceToDestinationMeters: distM };
    }
    if (arrivedLatched) {
      return {
        hasArrived: true,
        distanceToDestinationMeters:
          arrivedDistanceM !== null
            ? arrivedDistanceM
            : Math.min(ARRIVAL_DISTANCE_M, distM),
      };
    }
    if (
      eligibleForTrigger &&
      distM <= ARRIVAL_DISTANCE_M &&
      accuracy <= ARRIVAL_OFF_PATH_MAX_ACC_M
    ) {
      arrivalConfirmCount = immediateConfirm
        ? ARRIVAL_CONFIRM_COUNT
        : arrivalConfirmCount + 1;
      if (arrivalConfirmCount >= ARRIVAL_CONFIRM_COUNT) {
        arrivedLatched = true;
        arrivedDistanceM = Math.min(ARRIVAL_DISTANCE_M, Math.max(0, distM));
        clearRerouteHysteresis();
        return {
          hasArrived: true,
          distanceToDestinationMeters: arrivedDistanceM,
        };
      }
      return { hasArrived: false, distanceToDestinationMeters: distM };
    }
    if (eligibleForTrigger) {
      arrivalConfirmCount = 0;
    }
    return { hasArrived: false, distanceToDestinationMeters: distM };
  };

  const getRouteCum = (routePath: [number, number][]): number[] => {
    if (cachedRouteRef === routePath && cachedRouteCum.length === routePath.length) {
      return cachedRouteCum;
    }
    cornerFix = null;
    cachedRouteRef = routePath;
    cachedRouteCum = computeCumulativeDistances(routePath);
    const turns: number[] = [];
    let prevBearing: number | null = null;
    for (let i = 0; i < routePath.length - 1; i++) {
      const segLen = cachedRouteCum[i + 1] - cachedRouteCum[i];
      if (segLen < 1.5) continue;
      const bearing = calculateBearing(
        routePath[i][0],
        routePath[i][1],
        routePath[i + 1][0],
        routePath[i + 1][1]
      );
      if (prevBearing !== null) {
        const turnDiff = Math.abs(((bearing - prevBearing + 540) % 360) - 180);
        if (turnDiff >= PDR_TURN_ANGLE_DEG) {
          turns.push(cachedRouteCum[i]);
        }
      }
      prevBearing = bearing;
    }
    cachedTurnDistancesM = turns;
    return cachedRouteCum;
  };

  const clearRerouteHysteresis = () => {
    offRouteCount = 0;
    offRouteSinceMs = null;
  };

  const clearUnlockStreak = () => {
    unlockStreakCount = 0;
    unlockSinceMs = null;
    unlockOffSide = 0;
    unlockHadModerate = false;
  };

  const clearRouteLockState = () => {
    cornerFix = null;
    routeLockState = "OFF_PATH";
    baseS = null;
    currentS = null;
    recovering = false;
    recoveryPoint = weakPoint = null;
    recoveryCount = weakCount = 0;
    recoveryNeedsThree = verifiedExit = recoveringExit = false;
    lastFixWallMs = lastFixTime = lastOffRouteEvidenceMs = 0;
    estimatedSpeedMps = 0;
    steadyForwardCount = 0;
    lastProgressTimestampMs = 0;
    clearUnlockStreak();
    unlockedFromPath = false;
    relockConfirmCount = 0;
    relockCandidateS = null;
    backwardConfidentCount = 0;
    hasEvaluatedRouteStart = false;
    startedOffPathConfident = false;
    pdrUnverifiedAdvanceM = 0;
    pdrOffsetM = 0;
    lastPdrStepAtMs = 0;
    pdrMisalignedSteps = 0;
    pdrGatedByHeading = false;
    arrivedLatched = false;
    arrivedDistanceM = null;
    arrivalConfirmCount = 0;
    cachedDestinationCoords = null;
  };

  const reset = (seedCoord?: [number, number] | null) => {
    manualMode = false;
    teleportCandidateCoords = null;
    teleportCandidateCount = 0;
    clearRouteLockState();
    clearRerouteHysteresis();
    lastAcceptedTimestamp = 0;

    if (
      seedCoord &&
      Number.isFinite(seedCoord[0]) &&
      Number.isFinite(seedCoord[1])
    ) {
      hasFix = true;
      isColdStartTemp = true;
      smoothedCoords = [seedCoord[0], seedCoord[1]];
    } else {
      hasFix = false;
      isColdStartTemp = false;
      smoothedCoords = null;
    }
  };

  const notifyRouteChanged = () => {
    clearRouteLockState();
    clearRerouteHysteresis();
    cachedRouteRef = null;
    cachedRouteCum = [];
    cachedTurnDistancesM = [];
    cachedRouteIntervals = [];
  };

  const markSignalStale = () => {
    recovering = true;
    recoveryPoint = weakPoint = null;
    recoveryCount = weakCount = 0;
    recoveryNeedsThree = recoveringExit = verifiedExit = false;
    relockCandidateS = null;
    lastOffRouteEvidenceMs = 0;
    teleportCandidateCoords = null;
    teleportCandidateCount = 0;
    clearRerouteHysteresis();
    clearUnlockStreak();
    relockConfirmCount = 0;
    backwardConfidentCount = 0;
    arrivalConfirmCount = 0;
    estimatedSpeedMps = 0;
    steadyForwardCount = 0;
  };

  const setManualMode = (active: boolean) => {
    manualMode = active;
    markSignalStale();
  };

  const canRetryReroute = (nowMs: number) =>
    !manualMode && !recovering && !arrivedLatched && routeLockState === "OFF_PATH" &&
    lastOffRouteEvidenceMs > 0 && nowMs - lastOffRouteEvidenceMs < MAX_GPS_READING_AGE_MS;

  const markRerouteTriggered = (timestamp?: number) => {
    lastRerouteAtMs =
      typeof timestamp === "number" && Number.isFinite(timestamp)
        ? timestamp
        : Date.now();
    clearRerouteHysteresis();
  };

  const getLastCoords = (): [number, number] | null => {
    return smoothedCoords ? [smoothedCoords[0], smoothedCoords[1]] : null;
  };

  const getRouteLockState = (): RouteLockState => routeLockState;

  const isArrived = (): boolean => arrivedLatched;

  const clearArrival = () => {
    arrivedLatched = false;
    arrivedDistanceM = null;
    arrivalConfirmCount = 0;
  };

  const getPdrDiagnostics = () => ({
    unverifiedAdvanceM: pdrUnverifiedAdvanceM,
    offsetM: pdrOffsetM,
    gatedByHeading: pdrGatedByHeading,
  });

  const applyPdrStep = (
    stepLengthM = PDR_STEP_LENGTH_M,
    timestamp?: number,
    compassHeadingDeg?: number | null
  ): PdrStepResult | null => {
    if (
      manualMode || arrivedLatched ||
      routeLockState !== "ON_PATH_LOCKED" ||
      currentS === null ||
      !cachedRouteRef ||
      cachedRouteRef.length < 2
    ) {
      return null;
    }

    if (compassHeadingDeg !== undefined) {
      lastKnownCompassHeadingDeg =
        typeof compassHeadingDeg === "number" && Number.isFinite(compassHeadingDeg)
          ? ((compassHeadingDeg % 360) + 360) % 360
          : null;
    }

    const now =
      typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0
        ? timestamp
        : Date.now();
    const cum = getRouteCum(cachedRouteRef);
    const totalLen = cum[cum.length - 1] || 0;

    // Heading-Gated 1D PDR: if live compass shows user facing > 65 deg away from
    // active route segment for consecutive steps, pause 1D PDR forward advancement.
    const activeFlags = getActiveIntervalFlags(currentS);
    const sheltered = activeFlags.isCovered || activeFlags.isIndoorPassthrough;
    const currentPose = samplePointAndBearingAtDistance(
      cachedRouteRef,
      cum,
      currentS
    );
    const effectiveCompass =
      compassHeadingDeg !== undefined
        ? lastKnownCompassHeadingDeg
        : lastKnownCompassHeadingDeg;
    if (effectiveCompass !== null && Number.isFinite(effectiveCompass)) {
      const headingDiffDeg = Math.abs(
        shortestAngleDeltaDeg(currentPose.bearingDeg, effectiveCompass)
      );
      if (headingDiffDeg > PDR_HEADING_GATE_ANGLE_DEG) {
        pdrMisalignedSteps += 1;
        if (pdrMisalignedSteps >= PDR_HEADING_GATE_CONSECUTIVE_STEPS) {
          pdrGatedByHeading = true;
          estimatedSpeedMps = 0;
          return {
            accepted: false,
            sheltered,
            lockedProgressS: currentS,
            displayCoords: currentPose.point,
            segmentBearingDeg: currentPose.bearingDeg,
            estimatedSpeedMps: 0,
            pdrUnverifiedAdvanceM,
            pdrOffsetM,
            cappedByTurn: false,
            cappedByMaxDistance: false,
            gatedByHeading: true,
            hasArrived: arrivedLatched,
            distanceToDestinationMeters: arrivedDistanceM,
          };
        }
      } else {
        pdrMisalignedSteps = 0;
        pdrGatedByHeading = false;
      }
    } else {
      pdrMisalignedSteps = 0;
      pdrGatedByHeading = false;
    }

    // Never advance past the next sharp turn (>= 35 deg) or route destination
    let nextTurnCapS = totalLen;
    let hasUpcomingTurn = false;
    for (let i = 0; i < cachedTurnDistancesM.length; i++) {
      if (cachedTurnDistancesM[i] > currentS + 0.25) {
        nextTurnCapS = Math.max(
          currentS,
          cachedTurnDistancesM[i] - PDR_TURN_BUFFER_M
        );
        hasUpcomingTurn = true;
        break;
      }
    }

    const effectivePdrBudgetM = sheltered
        ? PDR_MAX_UNVERIFIED_ADVANCE_COVERED_M
        : PDR_MAX_UNVERIFIED_ADVANCE_M;

    const remainingBudgetM = Math.max(
      0,
      effectivePdrBudgetM - pdrUnverifiedAdvanceM
    );
    const requestedStep = Math.max(
      0,
      Math.min(1.2, Number.isFinite(stepLengthM) ? stepLengthM : PDR_STEP_LENGTH_M)
    );
    const maxAllowedS = Math.min(
      totalLen,
      nextTurnCapS,
      currentS + remainingBudgetM
    );
    const effectiveStep = Math.max(
      0,
      Math.min(requestedStep, maxAllowedS - currentS)
    );

    const cappedByMaxDistance =
      remainingBudgetM <= 0.001 ||
      (currentS + remainingBudgetM <= Math.min(totalLen, nextTurnCapS) &&
        effectiveStep < requestedStep - 1e-4);
    const cappedByTurn =
      hasUpcomingTurn &&
      nextTurnCapS < Math.min(totalLen, currentS + remainingBudgetM) &&
      effectiveStep < requestedStep - 1e-4;

    if (effectiveStep > 0.001) {
      currentS = Math.min(totalLen, currentS + effectiveStep);
      pdrUnverifiedAdvanceM += effectiveStep;
      if (baseS === null) {
        baseS = Math.max(0, currentS - effectiveStep);
      }
      pdrOffsetM = Math.max(0, currentS - baseS);

      const dtSec =
        lastPdrStepAtMs > 0
          ? Math.max(0.32, Math.min(1.5, (now - lastPdrStepAtMs) / 1000))
          : 0.6;
      const instantSpeed = Math.max(
        0.5,
        Math.min(1.8, effectiveStep / dtSec)
      );
      estimatedSpeedMps =
        estimatedSpeedMps === 0
          ? instantSpeed
          : estimatedSpeedMps * 0.6 + instantSpeed * 0.4;
      lastPdrStepAtMs = now;
    }

    const pose = samplePointAndBearingAtDistance(cachedRouteRef, cum, currentS);
    return {
      accepted: effectiveStep > 0.001,
      sheltered,
      lockedProgressS: currentS,
      displayCoords: pose.point,
      segmentBearingDeg: pose.bearingDeg,
      estimatedSpeedMps,
      pdrUnverifiedAdvanceM,
      pdrOffsetM,
      cappedByTurn,
      cappedByMaxDistance,
      gatedByHeading: false,
      hasArrived: arrivedLatched,
      distanceToDestinationMeters: arrivedDistanceM,
    };
  };

  const shouldLockOnFromOffPath = (
    distToRouteM: number,
    accuracy: number
  ): boolean => {
    if (accuracy > REROUTE_MAX_ACCURACY_M) return false;
    const noisyCorridorM =
      accuracy > ROUTE_LOCK_NOISY_ACC_M
        ? Math.min(ROUTE_LOCK_NOISY_MAX_M, accuracy * 0.7)
        : 0;
    if (startedOffPathConfident) {
      return (
        distToRouteM <= ROUTE_LOCK_START_REJOIN_M ||
        (noisyCorridorM > 0 && distToRouteM <= noisyCorridorM)
      );
    }
    return (
      distToRouteM <= ROUTE_LOCK_ON_DIST_M ||
      (noisyCorridorM > 0 && distToRouteM <= noisyCorridorM)
    );
  };

  const seedNavigationStart = (
    coord: [number, number],
    accuracy: number,
    routePath: [number, number][] | null,
    timestamp?: number
  ) => {
    const now =
      typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0
        ? timestamp
        : Date.now();
    clearRouteLockState();
    clearRerouteHysteresis();

    if (!routePath || routePath.length < 2) {
      return {
        routeLockState: "OFF_PATH" as RouteLockState,
        lockedProgressS: null,
        displayCoords: coord,
        distanceFromRouteMeters: 0,
        segmentBearingDeg: null,
      };
    }

    const cum = getRouteCum(routePath);
    // Bias initial projection near s ≈ 0 so U-shaped routes never falsely lock near the destination end;
    // fall back to global projection if user is genuinely starting mid-route on a later segment.
    const nearStartProj = projectPointOntoPolylineWithContinuity(
      coord,
      routePath,
      cum,
      { biasNearStart: true, searchWindowForwardM: 35 }
    );
    const globalProj = projectPointOntoPolyline(coord, routePath, cum);
    const proj =
      nearStartProj.distanceFromRouteMeters <= ROUTE_LOCK_ON_DIST_M ||
      nearStartProj.distanceFromRouteMeters <= globalProj.distanceFromRouteMeters + 6
        ? nearStartProj
        : globalProj;
    hasEvaluatedRouteStart = true;

    // Navigation start exception: confident open-sky fix > 14m from route starts OFF_PATH
    if (
      accuracy <= ROUTE_LOCK_START_OFFPATH_ACC_M &&
      proj.distanceFromRouteMeters > ROUTE_LOCK_ON_DIST_M
    ) {
      startedOffPathConfident = true;
      return {
        routeLockState: "OFF_PATH" as RouteLockState,
        lockedProgressS: null,
        displayCoords: coord,
        distanceFromRouteMeters: proj.distanceFromRouteMeters,
        segmentBearingDeg: null,
      };
    }

    if (shouldLockOnFromOffPath(proj.distanceFromRouteMeters, accuracy)) {
      routeLockState = "ON_PATH_LOCKED";
      baseS = Math.max(
        0,
        Math.min(proj.totalLengthMeters, proj.alongDistanceMeters)
      );
      currentS = baseS;
      estimatedSpeedMps = 0;
      steadyForwardCount = 0;
      lastProgressTimestampMs = now;
      const pose = samplePointAndBearingAtDistance(routePath, cum, currentS);
      return {
        routeLockState: "ON_PATH_LOCKED" as RouteLockState,
        lockedProgressS: currentS,
        displayCoords: pose.point,
        distanceFromRouteMeters: proj.distanceFromRouteMeters,
        segmentBearingDeg: pose.bearingDeg,
      };
    }

    return {
      routeLockState: "OFF_PATH" as RouteLockState,
      lockedProgressS: null,
      displayCoords: coord,
      distanceFromRouteMeters: proj.distanceFromRouteMeters,
      segmentBearingDeg: null,
    };
  };

  const projectOntoOptionalWalkways = (
    coord: [number, number],
    segments?: [number, number][][] | null
  ): {
    point: [number, number];
    snapped: boolean;
    distanceM: number;
  } => {
    if (!segments || segments.length === 0) {
      return { point: coord, snapped: false, distanceM: 0 };
    }
    let bestDist = Infinity;
    let bestPoint: [number, number] = coord;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!seg || seg.length < 2) continue;
      const proj = projectPointOntoPolyline(coord, seg);
      if (proj.distanceFromRouteMeters < bestDist) {
        bestDist = proj.distanceFromRouteMeters;
        bestPoint = proj.point;
      }
    }
    if (bestDist <= 10) {
      return { point: bestPoint, snapped: true, distanceM: bestDist };
    }
    return { point: coord, snapped: false, distanceM: Number.isFinite(bestDist) ? bestDist : 0 };
  };

  // A weak sequence may move the arrow a short distance, never measured progress.
  const trackWeakMotion = (
    point: [number, number], path: [number, number][], now: number, displayOnly: boolean
  ) => {
    if (baseS === null || currentS === null || arrivedLatched) return false;
    const proj = projectPointOntoPolylineWithContinuity(point, path, getRouteCum(path), {
      hintS: baseS, searchWindowForwardM: 15, searchWindowBackM: 10,
    });
    const s = proj.alongDistanceMeters;
    const dt = (now - weakTime) / 1000;
    const continuous = weakPoint && dt > 0 && dt <= 5 && s > weakS &&
      s - weakS <= PROGRESS_MAX_WALK_SPEED_MPS * dt &&
      calculateDistanceMeters(...weakPoint, ...point) <= 3 + PROGRESS_MAX_WALK_SPEED_MPS * dt;
    weakCount = proj.distanceFromRouteMeters > ROUTE_LOCK_ON_DIST_M ||
      s < baseS || s > baseS + COVERED_WALKWAY_MAX_DELTA_M ? 0 : continuous ? weakCount + 1 : 1;
    weakTime = now;
    weakS = s;
    weakPoint = point;
    if (weakCount < 3 || s - baseS < COVERED_WALKWAY_MIN_DELTA_M) return false;
    if (!displayOnly) return true;
    const measured = baseS;
    const turn = cachedTurnDistancesM.find(t => t > measured);
    const limit = turn === undefined ? s : Math.min(s, turn - PDR_TURN_BUFFER_M);
    const step = Math.min((limit - currentS) * COVERED_WALKWAY_ALPHA,
      COVERED_WALKWAY_MAX_STEP_M, PROGRESS_MAX_WALK_SPEED_MPS * dt);
    if (step <= 0) return false;
    currentS += step;
    return true;
  };

  const processReading = (
    reading: GpsReadingInput,
    options?: GpsFilterProcessOptions,
    qrHandoff = false
  ): GpsSampleResult => {
    const now =
      typeof reading.timestamp === "number" &&
      Number.isFinite(reading.timestamp) &&
      reading.timestamp > 0
        ? reading.timestamp
        : Date.now();
    const rawLat = reading.lat;
    const rawLng = reading.lng;
    const accuracy =
      typeof reading.accuracy === "number" &&
      Number.isFinite(reading.accuracy) &&
      reading.accuracy >= 0
        ? reading.accuracy
        : options?.isNavigating ? Infinity : 25;
    const tier = classifyGpsTier(accuracy);
    const routePath = options?.activeRoutePath ?? null;
    const hasRoute = Boolean(routePath && routePath.length >= 2);
    const isNavigating = Boolean(options?.isNavigating);
    const isMockGps = Boolean(options?.isMockGps);
    const destPin = resolveDestinationPin(routePath, options?.destinationCoords);
    if (options?.routeIntervals !== undefined) {
      cachedRouteIntervals = Array.isArray(options.routeIntervals)
        ? options.routeIntervals
        : [];
    }
    if (options?.compassHeadingDeg !== undefined) {
      lastKnownCompassHeadingDeg =
        typeof options.compassHeadingDeg === "number" &&
        Number.isFinite(options.compassHeadingDeg)
          ? ((options.compassHeadingDeg % 360) + 360) % 360
          : null;
    }

    if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) {
      const fallback = smoothedCoords ?? [0, 0];
      return {
        accepted: false,
        reason: "invalid_coords",
        tier: "weak",
        accuracy,
        rawCoords: fallback,
        displayCoords: fallback,
        isHeld: true,
        isTeleportRejected: false,
        isColdStartTemporary: isColdStartTemp,
        isSnappedToRoute: routeLockState === "ON_PATH_LOCKED",
        routeLockState,
        lockedProgressS: currentS,
        projectedS: currentS,
        totalRouteLengthM:
          hasRoute && routePath ? getRouteCum(routePath)[routePath.length - 1] || 0 : 0,
        segmentBearingDeg: null,
        isStationary: true,
        estimatedSpeedMps: 0,
        closestPointOnRoute: null,
        distanceFromRouteMeters: 0,
        shouldReroute: false,
        pdrGatedByHeading,
        hasArrived: isNavigating ? arrivedLatched : false,
        distanceToDestinationMeters: isNavigating ? arrivedDistanceM : null,
        jumpMeters: 0,
        timestamp: now,
      };
    }

    const incomingCoord: [number, number] = [rawLat, rawLng];

    // 0. Mock GPS mode: NEVER snap (keep exact clicked coordinate for off-path testing)
    if (isMockGps) {
      let closestPt: [number, number] | null = null;
      let distFromRoute = 0;
      let projS: number | null = null;
      let totalLen = 0;
      if (hasRoute && routePath) {
        const cum = getRouteCum(routePath);
        const proj = projectPointOntoPolyline(incomingCoord, routePath, cum);
        closestPt = proj.point;
        distFromRoute = proj.distanceFromRouteMeters;
        projS = proj.alongDistanceMeters;
        totalLen = proj.totalLengthMeters;
      }
      const mockArrival = evaluateOffPathArrival(
        isNavigating,
        incomingCoord,
        0,
        destPin,
        true,
        true
      );
      return {
        accepted: true,
        reason: "mock_bypass",
        tier: "good",
        accuracy,
        rawCoords: incomingCoord,
        displayCoords: incomingCoord,
        isHeld: false,
        isTeleportRejected: false,
        isColdStartTemporary: false,
        isSnappedToRoute: false,
        routeLockState: "OFF_PATH",
        lockedProgressS: null,
        projectedS: projS,
        totalRouteLengthM: totalLen,
        segmentBearingDeg: null,
        isStationary: false,
        estimatedSpeedMps: 0,
        closestPointOnRoute: closestPt,
        distanceFromRouteMeters: distFromRoute,
        shouldReroute: false,
        pdrGatedByHeading: false,
        hasArrived: mockArrival.hasArrived,
        distanceToDestinationMeters: mockArrival.distanceToDestinationMeters,
        jumpMeters: 0,
        timestamp: now,
      };
    }

    // 0.5. Stale / Out-of-Order Timestamp Gate (never blocks Mock GPS above)
    const isOutOfOrderTimestamp =
      now <= Math.max(lastAcceptedTimestamp, isNavigating ? lastFixTime : 0);
    const isStaleDuringNav =
      isNavigating &&
      typeof options?.nowMs === "number" &&
      Number.isFinite(options.nowMs) &&
      options.nowMs - now > MAX_GPS_READING_AGE_MS;

    const stale = isOutOfOrderTimestamp || isStaleDuringNav;
    const wall = options?.nowMs ?? now;
    let hold = manualMode;
    let weakAdvance = false;
    let justRecovered = false;
    if (isNavigating && !stale && !manualMode) {
      const gap = lastFixWallMs > 0 && wall - lastFixWallMs >= STALE_GPS_TIMEOUT_MS;
      if (gap) markSignalStale();
      lastFixWallMs = wall;
      lastFixTime = now;
      const indoor = getActiveIntervalFlags(baseS).isIndoorPassthrough;
      let outside = false;
      if (indoor && hasRoute && routePath && baseS !== null && accuracy <= GOOD_ACCURACY_M) {
        // Test the adjacent exit even when the last measured position is still indoors.
        const projected = projectPointOntoPolylineWithContinuity(incomingCoord, routePath,
          getRouteCum(routePath), { hintS: baseS, searchWindowForwardM: 60, searchWindowBackM: 18 });
        const delta = projected.alongDistanceMeters - baseS;
        outside = delta >= -18 && delta <= 60 &&
          !getActiveIntervalFlags(projected.alongDistanceMeters).isIndoorPassthrough;
      }
      if (!outside) verifiedExit = false;
      if (outside && !verifiedExit && !recovering) markSignalStale();

      if (accuracy > MEDIUM_ACCURACY_M) {
        if (!recovering || accuracy > COVERED_INTERVAL_MAX_ACC_M) markSignalStale();
        recoveryCount = 0;
        recoveryPoint = null;
        recoveryNeedsThree = false;
        hold = true;
        if (accuracy <= COVERED_INTERVAL_MAX_ACC_M && hasRoute && routePath) {
          weakAdvance = trackWeakMotion(incomingCoord, routePath, now, true);
        }
      } else if (recovering) {
        const consistent = recoveryPoint && recoveringExit === outside &&
          calculateDistanceMeters(...recoveryPoint, ...incomingCoord) <= Math.min(12, Math.max(6, accuracy));
        recoveryCount = consistent ? recoveryCount + 1 : 1;
        recoveryNeedsThree = (Boolean(consistent) && recoveryNeedsThree) || accuracy > GOOD_ACCURACY_M;
        recoveringExit = outside;
        recoveryPoint = incomingCoord;
        hold = recoveryCount < (recoveryNeedsThree ? 3 : 2);
        if (!hold) {
          recovering = false;
          justRecovered = true;
          verifiedExit = outside;
          weakCount = 0;
          weakPoint = null;
          clearRerouteHysteresis();
          clearUnlockStreak();
        }
      }
      if (accuracy < MEDIUM_ACCURACY_M) weakCount = 0;
    }

    if (stale || hold) {
      const heldRaw = smoothedCoords ?? incomingCoord;
      let heldDisplay: [number, number] = heldRaw;
      let heldBearing: number | null = null;
      let heldTotalLen = 0;
      let heldClosest: [number, number] | null = null;
      if (hasRoute && routePath) {
        const cum = getRouteCum(routePath);
        heldTotalLen = cum[cum.length - 1] || 0;
        if (routeLockState === "ON_PATH_LOCKED" && currentS !== null) {
          const pose = samplePointAndBearingAtDistance(routePath, cum, currentS);
          heldDisplay = pose.point;
          heldBearing = pose.bearingDeg;
          heldClosest = pose.point;
        }
      }
      const heldDistToDest =
        arrivedLatched && arrivedDistanceM !== null
          ? arrivedDistanceM
          : destPin
            ? calculateDistanceMeters(
                heldDisplay[0],
                heldDisplay[1],
                destPin[0],
                destPin[1]
              )
            : null;
      return {
        accepted: !stale && !manualMode && hasFix,
        reason: stale ? "stale_timestamp" : tier === "weak" ? "weak_held" : "recovering",
        tier,
        accuracy,
        rawCoords: heldRaw,
        displayCoords: heldDisplay,
        isHeld: !weakAdvance,
        isTeleportRejected: false,
        isColdStartTemporary: isColdStartTemp,
        isSnappedToRoute: routeLockState === "ON_PATH_LOCKED",
        routeLockState,
        lockedProgressS: currentS,
        projectedS: currentS,
        totalRouteLengthM: heldTotalLen,
        segmentBearingDeg: heldBearing,
        isStationary: true,
        estimatedSpeedMps: 0,
        closestPointOnRoute: heldClosest,
        distanceFromRouteMeters: 0,
        shouldReroute: false,
        pdrGatedByHeading,
        hasArrived: isNavigating ? arrivedLatched : false,
        distanceToDestinationMeters: heldDistToDest,
        jumpMeters: 0,
        timestamp: now,
      };
    }

    if (qrHandoff && isNavigating && hasRoute && routePath &&
        routeLockState === "ON_PATH_LOCKED" && currentS !== null && !arrivedLatched) {
      return blendQrFix(incomingCoord, routePath, currentS, accuracy, now);
    }

    // 1. First-Fix Cold Start (patient opens app under a roof with no prior fix)
    if (!hasFix || !smoothedCoords) {
      if (accuracy > COLD_START_MAX_ACCURACY_M) {
        return {
          accepted: false,
          reason: "cold_start_rejected",
          tier: "weak",
          accuracy,
          rawCoords: incomingCoord,
          displayCoords: incomingCoord,
          isHeld: true,
          isTeleportRejected: false,
          isColdStartTemporary: false,
          isSnappedToRoute: false,
          routeLockState: "OFF_PATH",
          lockedProgressS: null,
          projectedS: null,
          totalRouteLengthM: 0,
          segmentBearingDeg: null,
          isStationary: true,
          estimatedSpeedMps: 0,
          closestPointOnRoute: null,
          distanceFromRouteMeters: 0,
          shouldReroute: false,
          pdrGatedByHeading: false,
          hasArrived: false,
          distanceToDestinationMeters: null,
          jumpMeters: 0,
          timestamp: now,
        };
      }

      hasFix = true;
      isColdStartTemp = accuracy > MEDIUM_ACCURACY_M;
      smoothedCoords = incomingCoord;
      lastAcceptedTimestamp = now;

      if (isNavigating && hasRoute && routePath) {
        const seeded = seedNavigationStart(incomingCoord, accuracy, routePath, now);
        lastFixTime = now;
        lastFixWallMs = wall;
        if (accuracy > REROUTE_MAX_ACCURACY_M &&
            seeded.distanceFromRouteMeters <= ROUTE_RELOCK_DIST_M) {
          relockConfirmCount = 1;
          relockCandidateS = projectPointOntoPolyline(incomingCoord, routePath, getRouteCum(routePath)).alongDistanceMeters;
        }
        const cum = getRouteCum(routePath);
        const totalLen = cum[cum.length - 1] || 0;
        const proj = projectPointOntoPolyline(incomingCoord, routePath, cum);
        const coldDestPin = resolveDestinationPin(routePath, options?.destinationCoords);
        const firstArrival =
          seeded.routeLockState === "ON_PATH_LOCKED" && seeded.lockedProgressS !== null
            ? evaluateLockedArrival(incomingCoord, routePath, proj.distanceFromRouteMeters, accuracy)
            : evaluateOffPathArrival(
                true,
                smoothedCoords,
                accuracy,
                coldDestPin,
                !isColdStartTemp
              );
        return {
          accepted: true,
          reason: isColdStartTemp ? "cold_start_temporary" : "accepted",
          tier,
          accuracy,
          rawCoords: smoothedCoords,
          displayCoords: seeded.displayCoords,
          isHeld: false,
          isTeleportRejected: false,
          isColdStartTemporary: isColdStartTemp,
          isSnappedToRoute: seeded.routeLockState === "ON_PATH_LOCKED",
          routeLockState: seeded.routeLockState,
          lockedProgressS: seeded.lockedProgressS,
          projectedS: proj.alongDistanceMeters,
          totalRouteLengthM: totalLen,
          segmentBearingDeg: seeded.segmentBearingDeg,
          isStationary: false,
          estimatedSpeedMps: 0,
          closestPointOnRoute: proj.point,
          distanceFromRouteMeters: proj.distanceFromRouteMeters,
          shouldReroute: false,
          pdrGatedByHeading,
          hasArrived: firstArrival.hasArrived,
          distanceToDestinationMeters: firstArrival.distanceToDestinationMeters,
          jumpMeters: 999,
          timestamp: now,
        };
      }

      const walkwaySnap = projectOntoOptionalWalkways(
        smoothedCoords,
        options?.nearbyWalkwaySegments
      );
      return {
        accepted: true,
        reason: isColdStartTemp ? "cold_start_temporary" : "accepted",
        tier,
        accuracy,
        rawCoords: smoothedCoords,
        displayCoords: walkwaySnap.point,
        isHeld: false,
        isTeleportRejected: false,
        isColdStartTemporary: isColdStartTemp,
        isSnappedToRoute: walkwaySnap.snapped,
        routeLockState: "OFF_PATH",
        lockedProgressS: null,
        projectedS: null,
        totalRouteLengthM: 0,
        segmentBearingDeg: null,
        isStationary: false,
        estimatedSpeedMps: 0,
        closestPointOnRoute: walkwaySnap.snapped ? walkwaySnap.point : null,
        distanceFromRouteMeters: walkwaySnap.distanceM,
        shouldReroute: false,
        pdrGatedByHeading: false,
        hasArrived: false,
        distanceToDestinationMeters: null,
        jumpMeters: 999,
        timestamp: now,
      };
    }

    // 2. Active Navigation Map-Matching Pipeline (Layers 1 & 2)
    if (isNavigating && hasRoute && routePath) {
      const cum = getRouteCum(routePath);
      const totalLen = cum[cum.length - 1] || 0;

      // Continuity-aware projection when ON_PATH_LOCKED (prevents jumping across parallel corridors / U-turns);
      // global projection when genuinely OFF_PATH.
      const projDtSec =
        lastProgressTimestampMs > 0
          ? Math.max(0.25, Math.min(20, (now - lastProgressTimestampMs) / 1000))
          : 1.0;
      const forwardWindowM = Math.min(
        CONTINUITY_SEARCH_FORWARD_MAX_M,
        Math.max(
          CONTINUITY_SEARCH_FORWARD_MIN_M,
          CONTINUITY_SEARCH_SPEED_FACTOR * projDtSec
        )
      );
      const rawProj =
        routeLockState === "ON_PATH_LOCKED" && currentS !== null
          ? projectPointOntoPolylineWithContinuity(incomingCoord, routePath, cum, {
              hintS: baseS ?? currentS,
              searchWindowBackM: CONTINUITY_SEARCH_BACK_M,
              searchWindowForwardM: forwardWindowM,
              headingDeg: lastKnownCompassHeadingDeg,
            })
          : projectPointOntoPolyline(incomingCoord, routePath, cum);

      // 2A. Currently ON_PATH_LOCKED
      if (routeLockState === "ON_PATH_LOCKED") {
        const activeIntervalFlags = getActiveIntervalFlags(baseS);
        const covered = activeIntervalFlags.isCovered && !verifiedExit;
        const suppressUnlockForRoof =
          (activeIntervalFlags.isIndoorPassthrough && !verifiedExit) ||
          (covered && accuracy > GOOD_ACCURACY_M);
        // Once arrival is latched for this session, hold locked at destination and never unlock/reroute/regress
        if (arrivedLatched) {
          clearUnlockStreak();
          clearRerouteHysteresis();
          const lockedS = currentS ?? totalLen;
          const pose = samplePointAndBearingAtDistance(routePath, cum, lockedS);
          const latchedEval = evaluateLockedArrival(
            incomingCoord, routePath, rawProj.distanceFromRouteMeters, accuracy
          );
          return {
            accepted: true,
            reason: "accepted",
            tier,
            accuracy,
            rawCoords: smoothedCoords,
            displayCoords: pose.point,
            isHeld: true,
            isTeleportRejected: false,
            isColdStartTemporary: isColdStartTemp,
            isSnappedToRoute: true,
            routeLockState: "ON_PATH_LOCKED",
            lockedProgressS: lockedS,
            projectedS: rawProj.alongDistanceMeters,
            totalRouteLengthM: totalLen,
            segmentBearingDeg: pose.bearingDeg,
            isStationary: true,
            estimatedSpeedMps: 0,
            closestPointOnRoute: rawProj.point,
            distanceFromRouteMeters: rawProj.distanceFromRouteMeters,
            shouldReroute: false,
            pdrGatedByHeading,
            hasArrived: latchedEval.hasArrived,
            distanceToDestinationMeters: latchedEval.distanceToDestinationMeters,
            jumpMeters: 0,
            timestamp: now,
          };
        }

        // Sustained Consistent-Divergence Off-Route Unlock:
        // - Good GPS (<= 15m): crossTrackDist > 13m sustained >= 3.0s (at least 3 readings) on same side
        // - Moderate GPS (15-30m): crossTrackDist > Math.max(18, accuracy * 0.75) sustained >= 4.5s on same side
        // - Noisy GPS (> 30m, e.g., covered walkway roof): NEVER unlock
        const isGoodTier = accuracy <= ROUTE_UNLOCK_GOOD_ACC_M;
        const isModerateTier =
          accuracy > ROUTE_UNLOCK_GOOD_ACC_M &&
          accuracy <= ROUTE_UNLOCK_MODERATE_MAX_ACC_M;
        const unlockDistThresholdM = isGoodTier
          ? ROUTE_UNLOCK_GOOD_DIST_M
          : Math.max(
              ROUTE_UNLOCK_MODERATE_MIN_DIST_M,
              accuracy * ROUTE_UNLOCK_MODERATE_ACC_FACTOR
            );

        if (
          !suppressUnlockForRoof &&
          (isGoodTier || isModerateTier) &&
          rawProj.distanceFromRouteMeters > (covered ? 20 : unlockDistThresholdM)
        ) {
          const currentSide = rawProj.crossTrackSide;
          if (
            unlockOffSide !== 0 &&
            currentSide !== 0 &&
            unlockOffSide !== currentSide
          ) {
            // Side flipped across the route (oscillating jitter) -> restart streak on new side
            unlockStreakCount = 1;
            unlockSinceMs = now;
            unlockOffSide = currentSide;
            unlockHadModerate = isModerateTier;
          } else {
            if (unlockStreakCount === 0) {
              unlockSinceMs = now;
              unlockHadModerate = isModerateTier;
            } else if (isModerateTier) {
              unlockHadModerate = true;
            }
            if (currentSide !== 0) {
              unlockOffSide = currentSide;
            }
            unlockStreakCount += 1;
          }

          const requiredMinReadings = covered ? 4 : unlockHadModerate
            ? ROUTE_UNLOCK_MODERATE_MIN_READINGS
            : ROUTE_UNLOCK_GOOD_MIN_READINGS;
          const requiredDurationMs = covered ? 6000 : unlockHadModerate
            ? ROUTE_UNLOCK_MODERATE_DURATION_MS
            : ROUTE_UNLOCK_GOOD_DURATION_MS;
          const unlockElapsedMs =
            unlockSinceMs !== null ? Math.max(0, now - unlockSinceMs) : 0;

          if (
            unlockStreakCount >= requiredMinReadings &&
            unlockElapsedMs >= requiredDurationMs
          ) {
            // Transition ON_PATH_LOCKED -> OFF_PATH
            const persistedSinceMs = unlockSinceMs ?? now;
            const persistedCount = unlockStreakCount;
            arrivalConfirmCount = 0;
            routeLockState = "OFF_PATH";
            clearUnlockStreak();
            unlockedFromPath = true;
            relockConfirmCount = 0;
            backwardConfidentCount = 0;
            baseS = null;
            currentS = null;
            estimatedSpeedMps = 0;
            steadyForwardCount = 0;
            lastProgressTimestampMs = 0;
            startedOffPathConfident = false;
            pdrUnverifiedAdvanceM = 0;
            pdrOffsetM = 0;
            pdrMisalignedSteps = 0;
            pdrGatedByHeading = false;

            const prevSmoothed = smoothedCoords;
            smoothedCoords = incomingCoord;
            isColdStartTemp = false;
            lastAcceptedTimestamp = now;
            teleportCandidateCoords = null;
            teleportCandidateCount = 0;

            const unlockRerouteThreshM = getOffPathRerouteThresholdM(accuracy);
            const qualifiesForImmediateReroute =
              accuracy <= REROUTE_MAX_ACCURACY_M &&
              rawProj.distanceFromRouteMeters > unlockRerouteThreshM &&
              (rawProj.distanceFromRouteMeters > REROUTE_DISTANCE_M ||
                unlockElapsedMs >= REROUTE_CONFIRM_DURATION_MS);
            const cooldownElapsed = now - lastRerouteAtMs >= REROUTE_COOLDOWN_MS;
            const shouldReroute = qualifiesForImmediateReroute && cooldownElapsed;
            if (shouldReroute) {
              lastRerouteAtMs = now;
              clearRerouteHysteresis();
            } else if (
              accuracy <= REROUTE_MAX_ACCURACY_M &&
              rawProj.distanceFromRouteMeters > unlockRerouteThreshM
            ) {
              // Carry forward off-route timer into OFF_PATH so Auto-Reroute fires once >= 4.5s or > 16m
              offRouteSinceMs = persistedSinceMs;
              offRouteCount = persistedCount;
            } else {
              clearRerouteHysteresis();
            }

            const jumpM = calculateDistanceMeters(
              prevSmoothed[0],
              prevSmoothed[1],
              smoothedCoords[0],
              smoothedCoords[1]
            );
            const unlockArrival = evaluateOffPathArrival(
              true,
              smoothedCoords,
              accuracy,
              destPin,
              true
            );

            return {
              accepted: true,
              reason: "accepted",
              tier,
              accuracy,
              rawCoords: smoothedCoords,
              displayCoords: smoothedCoords,
              isHeld: false,
              isTeleportRejected: false,
              isColdStartTemporary: false,
              isSnappedToRoute: false,
              routeLockState: "OFF_PATH",
              lockedProgressS: null,
              projectedS: rawProj.alongDistanceMeters,
              totalRouteLengthM: totalLen,
              segmentBearingDeg: null,
              isStationary: false,
              estimatedSpeedMps: 0,
              closestPointOnRoute: rawProj.point,
              distanceFromRouteMeters: rawProj.distanceFromRouteMeters,
              shouldReroute: unlockArrival.hasArrived ? false : shouldReroute,
              pdrGatedByHeading: false,
              hasArrived: unlockArrival.hasArrived,
              distanceToDestinationMeters: unlockArrival.distanceToDestinationMeters,
              jumpMeters: jumpM,
              timestamp: now,
            };
          }

          // Off-route divergence still confirming: remain anchored ON_PATH_LOCKED
          const lockedS = currentS ?? rawProj.alongDistanceMeters;
          const pose = samplePointAndBearingAtDistance(routePath, cum, lockedS);
          const pendingUnlockArrival = evaluateLockedArrival(
            incomingCoord, routePath, rawProj.distanceFromRouteMeters, accuracy, false
          );
          return {
            accepted: true,
            reason: "accepted",
            tier,
            accuracy,
            rawCoords: smoothedCoords,
            displayCoords: pose.point,
            isHeld: true,
            isTeleportRejected: false,
            isColdStartTemporary: false,
            isSnappedToRoute: true,
            routeLockState: "ON_PATH_LOCKED",
            lockedProgressS: lockedS,
            projectedS: rawProj.alongDistanceMeters,
            totalRouteLengthM: totalLen,
            segmentBearingDeg: pose.bearingDeg,
            isStationary: true,
            estimatedSpeedMps: 0,
            closestPointOnRoute: rawProj.point,
            distanceFromRouteMeters: rawProj.distanceFromRouteMeters,
            shouldReroute: false,
            pdrGatedByHeading,
            hasArrived: pendingUnlockArrival.hasArrived,
            distanceToDestinationMeters: pendingUnlockArrival.distanceToDestinationMeters,
            jumpMeters: 0,
            timestamp: now,
          };
        }

        // Otherwise: remain ON_PATH_LOCKED (including noisy sideways drift into buildings)
        clearUnlockStreak();
        clearRerouteHysteresis();

        const prevBaseS = baseS ?? currentS ?? rawProj.alongDistanceMeters;
        const prevOutputS = currentS ?? prevBaseS;
        const projectedS = rawProj.alongDistanceMeters;
        const deltaS = projectedS - prevBaseS;
        const dtSec =
          lastProgressTimestampMs > 0
            ? Math.max(0.25, Math.min(10, (now - lastProgressTimestampMs) / 1000))
            : 1.0;
        const maxForward = PROGRESS_MAX_WALK_SPEED_MPS * dtSec;
        const impliedForwardSpeed = deltaS > 0 ? deltaS / dtSec : 0;

        // Compare fresh projections, not the accumulated lag behind the EMA.
        const nearCorner = accuracy > GOOD_ACCURACY_M && accuracy <= 30 &&
          !justRecovered && pdrOffsetM <= 0.01 &&
          rawProj.distanceFromRouteMeters <= ROUTE_LOCK_ON_DIST_M &&
          cachedTurnDistancesM.some(turn => projectedS >= turn - 10 && projectedS <= turn + 3);
        const elapsed = cornerFix ? (now - cornerFix.time) / 1000 : 0;
        const speed = cornerFix && elapsed >= 0.25 && elapsed <= 2
          ? (projectedS - cornerFix.s) / elapsed : 0;
        const intervals = speed >= FORWARD_WALK_MIN_SPEED_MPS && speed <= FORWARD_WALK_MAX_SPEED_MPS
          ? (cornerFix?.intervals ?? 0) + 1 : 0;
        cornerFix = nearCorner ? { s: projectedS, time: now, intervals } : null;

        // At the 40 m boundary still require coherent motion before changing baseS.
        const borderline = accuracy === MEDIUM_ACCURACY_M;
        const borderlineMoving = borderline && trackWeakMotion(incomingCoord, routePath, now, false);

        const effectiveDeadbandM =
          estimatedSpeedMps >= FORWARD_WALK_MIN_SPEED_MPS && deltaS > 0
            ? PROGRESS_MOVING_DEADBAND_M
            : PROGRESS_STATIONARY_DEADBAND_M;

        let nextBaseS = prevBaseS;
        let nextS = prevOutputS;
        let isStationary = false;
        let isHeld = false;

        // 0) Soft Re-Anchor on Good GPS Recovery after Covered-Walkway PDR Steps
        // Preserves monotonic hold for small forward overshoots so the arrow never snaps backward,
        // while smoothly reconciling baseS back toward true outdoor GPS.
        if ((borderline && !borderlineMoving && Math.abs(deltaS) >= effectiveDeadbandM) ||
            (rawProj.distanceFromRouteMeters > ROUTE_LOCK_ON_DIST_M &&
             (suppressUnlockForRoof || accuracy > REROUTE_MAX_ACCURACY_M || covered))) {
          isHeld = isStationary = true;
          estimatedSpeedMps = 0;
          steadyForwardCount = backwardConfidentCount = 0;
          lastProgressTimestampMs = now;
        } else if (
          pdrOffsetM > 0.01 && deltaS >= -PROGRESS_BACKWARD_MIN_DELTA_M &&
          accuracy <= GOOD_ACCURACY_M &&
          prevOutputS - projectedS <= PDR_MAX_UNVERIFIED_ADVANCE_M
        ) {
          pdrUnverifiedAdvanceM = 0;
          backwardConfidentCount = 0;
          if (projectedS >= prevOutputS - 0.5) {
            const catchupDelta = projectedS - prevBaseS;
            const alpha = computeForwardFast1DAlpha(accuracy);
            const catchupStep = Math.min(
              Math.max(0, catchupDelta * alpha),
              pdrOffsetM + maxForward
            );
            nextBaseS = Math.min(totalLen, prevBaseS + catchupStep);
            nextS = Math.min(totalLen, Math.max(prevOutputS, nextBaseS));
            pdrOffsetM = Math.max(0, nextS - nextBaseS);
            isStationary = nextS - prevOutputS < 0.05;
          } else {
            // True good GPS is slightly behind PDR-advanced currentS: hold currentS monotonically
            // and gently re-anchor baseS toward projectedS so continued walking reconnects cleanly.
            nextBaseS = Math.max(
              0,
              Math.min(
                prevOutputS,
                prevBaseS + (projectedS - prevBaseS) * PDR_REANCHOR_ALPHA
              )
            );
            nextS = prevOutputS;
            pdrOffsetM = Math.max(0, nextS - nextBaseS);
            isStationary = true;
          }
          lastProgressTimestampMs = now;
        }
        // 3) Stationary Deadband (|deltaS| < 2.5m when still, or < 0.9m while walking forward)
        else if (Math.abs(deltaS) < effectiveDeadbandM) {
          backwardConfidentCount = 0;
          steadyForwardCount = 0;
          estimatedSpeedMps *= 0.35;
          if (estimatedSpeedMps < 0.15) estimatedSpeedMps = 0;
          lastProgressTimestampMs = now;
          isStationary = true;
          // Hold prevOutputS so stopping never snaps backward due to lead decay
          nextS = prevOutputS;
        }
        // 4) Anti-Backward Hysteresis (deltaS < 0) - strictly preserved
        else if (deltaS < 0) {
          if (
            accuracy <= PROGRESS_BACKWARD_MAX_ACC_M &&
            projectedS < prevBaseS - PROGRESS_BACKWARD_MIN_DELTA_M
          ) {
            backwardConfidentCount += 1;
            if (backwardConfidentCount >= PROGRESS_BACKWARD_CONFIRM_COUNT) {
              const alpha = compute1DProgressAlpha(accuracy);
              const maxBackward = PROGRESS_MAX_WALK_SPEED_MPS * dtSec;
              const step = Math.min(Math.abs(deltaS) * alpha, maxBackward);
              nextBaseS = Math.max(0, prevBaseS - step);
              nextS = nextBaseS;
              backwardConfidentCount = 0;
              steadyForwardCount = 0;
              estimatedSpeedMps = 0;
              lastProgressTimestampMs = now;
              isStationary = step < 0.05;
            } else {
              steadyForwardCount = 0;
              estimatedSpeedMps *= 0.35;
              if (estimatedSpeedMps < 0.15) estimatedSpeedMps = 0;
              isStationary = true;
              isHeld = true;
            }
          } else {
            backwardConfidentCount = 0;
            steadyForwardCount = 0;
            estimatedSpeedMps *= 0.35;
            if (estimatedSpeedMps < 0.15) estimatedSpeedMps = 0;
            isStationary = true;
            isHeld = true;
          }
        }
        // 5) Asymmetric Forward-Fast Smoothing + Walking-Speed Clamp + Bounded Velocity Lead
        else {
          backwardConfidentCount = 0;
          const isRealisticWalkForward =
            accuracy <= MEDIUM_ACCURACY_M &&
            impliedForwardSpeed >= FORWARD_WALK_MIN_SPEED_MPS &&
            impliedForwardSpeed <= FORWARD_WALK_MAX_SPEED_MPS;
          // Reacquisition already required a cluster of fresh fixes. Use the top
          // good-fix gain once, still bounded by elapsed walking time.
          const alpha = justRecovered && accuracy <= GOOD_ACCURACY_M
            ? 0.75
            : isRealisticWalkForward
              ? computeForwardFast1DAlpha(accuracy)
              : compute1DProgressAlpha(accuracy);
          const cornerGain = cornerFix && cornerFix.intervals >= 2 ? 0.04 : 0;
          const step = Math.min(deltaS * (alpha + cornerGain), maxForward);
          nextBaseS = Math.min(totalLen, prevBaseS + step);
          lastProgressTimestampMs = now;
          isStationary = step < 0.05;

          if (accuracy <= MEDIUM_ACCURACY_M && step >= 0.25) {
            const instantSpeed = Math.min(FORWARD_WALK_MAX_SPEED_MPS, step / dtSec);
            estimatedSpeedMps =
              estimatedSpeedMps === 0
                ? instantSpeed
                : estimatedSpeedMps * 0.55 + instantSpeed * 0.45;
            if (isRealisticWalkForward) {
              steadyForwardCount += 1;
            } else {
              steadyForwardCount = 0;
            }
          } else {
            steadyForwardCount = 0;
          }

          const leadM =
            accuracy <= MEDIUM_ACCURACY_M &&
            steadyForwardCount >= 2 &&
            estimatedSpeedMps >= VELOCITY_LEAD_MIN_SPEED_MPS
              ? Math.min(VELOCITY_LEAD_MAX_M, estimatedSpeedMps * VELOCITY_LEAD_TIME_S)
              : 0;
          const targetWithLead = Math.min(totalLen, nextBaseS + leadM);
          nextS = Math.min(
            totalLen,
            Math.max(prevOutputS, Math.min(targetWithLead, prevOutputS + maxForward))
          );
        }

        baseS = nextBaseS;
        currentS = nextS;
        if (!isHeld && accuracy <= PDR_RESET_TRUSTED_ACC_M) {
          pdrUnverifiedAdvanceM = 0;
          pdrOffsetM = Math.max(0, currentS - baseS);
        } else if (!isHeld && accuracy <= PDR_DECAY_MAX_ACC_M) {
          const decayRatio =
            (PDR_DECAY_MAX_ACC_M - accuracy) /
            (PDR_DECAY_MAX_ACC_M - PDR_RESET_TRUSTED_ACC_M);
          pdrUnverifiedAdvanceM = Math.max(
            0,
            pdrUnverifiedAdvanceM * (1 - 0.5 * decayRatio)
          );
          pdrOffsetM = Math.max(0, currentS - baseS);
        }
        const pose = samplePointAndBearingAtDistance(routePath, cum, currentS);

        // Keep smoothedCoords gently updated when signal is good/medium (for non-locked transitions)
        if (!isHeld && accuracy <= MEDIUM_ACCURACY_M) {
          const prevSmoothed = smoothedCoords;
          const rawJump = calculateDistanceMeters(
            prevSmoothed[0],
            prevSmoothed[1],
            rawLat,
            rawLng
          );
          const emaDtSec =
            lastAcceptedTimestamp > 0 ? (now - lastAcceptedTimestamp) / 1000 : 1.0;
          const emaAlpha = computeDynamicEmaAlpha(tier, accuracy, rawJump, emaDtSec);
          smoothedCoords = [
            prevSmoothed[0] + (rawLat - prevSmoothed[0]) * emaAlpha,
            prevSmoothed[1] + (rawLng - prevSmoothed[1]) * emaAlpha,
          ];
          isColdStartTemp = false;
        }
        lastAcceptedTimestamp = now;

        const lockedArrival = evaluateLockedArrival(
          incomingCoord, routePath, rawProj.distanceFromRouteMeters, accuracy, !isHeld
        );

        return {
          accepted: true,
          reason: tier === "weak" && isHeld ? "weak_held" : "accepted",
          tier,
          accuracy,
          rawCoords: smoothedCoords,
          displayCoords: pose.point,
          isHeld,
          isTeleportRejected: false,
          isColdStartTemporary: isColdStartTemp,
          isSnappedToRoute: true,
          routeLockState: "ON_PATH_LOCKED",
          lockedProgressS: currentS,
          projectedS,
          totalRouteLengthM: totalLen,
          segmentBearingDeg: pose.bearingDeg,
          isStationary,
          estimatedSpeedMps,
          closestPointOnRoute: rawProj.point,
          distanceFromRouteMeters: rawProj.distanceFromRouteMeters,
          shouldReroute: false,
          pdrGatedByHeading,
          hasArrived: lockedArrival.hasArrived,
          distanceToDestinationMeters: lockedArrival.distanceToDestinationMeters,
          jumpMeters: Math.abs(currentS - prevOutputS),
          timestamp: now,
        };
      }

      // 2B. Currently OFF_PATH while navigating: evaluate Lock-On / Re-Lock
      if (!hasEvaluatedRouteStart) {
        hasEvaluatedRouteStart = true;
        if (
          accuracy <= ROUTE_LOCK_START_OFFPATH_ACC_M &&
          rawProj.distanceFromRouteMeters > ROUTE_LOCK_ON_DIST_M
        ) {
          startedOffPathConfident = true;
        }
      }

      let canLockOn = false;
      if (unlockedFromPath || accuracy > REROUTE_MAX_ACCURACY_M || relockConfirmCount > 0) {
        // After an intentional off-route unlock, require <= 9m for 2 consecutive readings to re-lock cleanly
        if (rawProj.distanceFromRouteMeters <= ROUTE_RELOCK_DIST_M) {
          if (relockCandidateS !== null && Math.abs(rawProj.alongDistanceMeters - relockCandidateS) > 9) {
            relockConfirmCount = 0;
          }
          relockCandidateS = rawProj.alongDistanceMeters;
          relockConfirmCount += 1;
          if (relockConfirmCount >= ROUTE_RELOCK_CONFIRM_COUNT) {
            canLockOn = true;
          }
        } else {
          relockConfirmCount = 0;
          relockCandidateS = null;
        }
      } else {
        canLockOn = shouldLockOnFromOffPath(rawProj.distanceFromRouteMeters, accuracy);
      }

      if (canLockOn) {
        arrivalConfirmCount = 0;
        routeLockState = "ON_PATH_LOCKED";
        startedOffPathConfident = false;
        unlockedFromPath = false;
        relockConfirmCount = 0;
        relockCandidateS = null;
        clearUnlockStreak();
        backwardConfidentCount = 0;
        clearRerouteHysteresis();

        baseS = Math.max(
          0,
          Math.min(totalLen, rawProj.alongDistanceMeters)
        );
        currentS = baseS;
        estimatedSpeedMps = 0;
        steadyForwardCount = 0;
        lastProgressTimestampMs = now;
        const pose = samplePointAndBearingAtDistance(routePath, cum, currentS);

        if (accuracy <= MEDIUM_ACCURACY_M) {
          smoothedCoords = incomingCoord;
          isColdStartTemp = false;
        }
        lastAcceptedTimestamp = now;

        const relockArrival = evaluateLockedArrival(
          incomingCoord,
          routePath,
          rawProj.distanceFromRouteMeters,
          accuracy
        );

        return {
          accepted: true,
          reason: "accepted",
          tier,
          accuracy,
          rawCoords: smoothedCoords,
          displayCoords: pose.point,
          isHeld: false,
          isTeleportRejected: false,
          isColdStartTemporary: isColdStartTemp,
          isSnappedToRoute: true,
          routeLockState: "ON_PATH_LOCKED",
          lockedProgressS: currentS,
          projectedS: rawProj.alongDistanceMeters,
          totalRouteLengthM: totalLen,
          segmentBearingDeg: pose.bearingDeg,
          isStationary: false,
          estimatedSpeedMps: 0,
          closestPointOnRoute: rawProj.point,
          distanceFromRouteMeters: rawProj.distanceFromRouteMeters,
          shouldReroute: false,
          pdrGatedByHeading,
          hasArrived: relockArrival.hasArrived,
          distanceToDestinationMeters: relockArrival.distanceToDestinationMeters,
          jumpMeters: 0,
          timestamp: now,
        };
      }
      // Fall through to standard 2D OFF_PATH handling + Auto-Reroute hysteresis below
    }

    // 3. Weak Signal Hold (> 40m) when OFF_PATH or not navigating
    if (tier === "weak") {
      clearRerouteHysteresis();
      let closestPt: [number, number] | null = null;
      let distFromRoute = 0;
      let projS: number | null = null;
      let totalLen = 0;
      if (hasRoute && routePath) {
        const cum = getRouteCum(routePath);
        const proj = projectPointOntoPolyline(smoothedCoords, routePath, cum);
        closestPt = proj.point;
        distFromRoute = proj.distanceFromRouteMeters;
        projS = proj.alongDistanceMeters;
        totalLen = proj.totalLengthMeters;
      }
      const weakArrival = evaluateOffPathArrival(
        isNavigating,
        smoothedCoords,
        accuracy,
        destPin,
        false
      );
      return {
        accepted: true,
        reason: "weak_held",
        tier: "weak",
        accuracy,
        rawCoords: smoothedCoords,
        displayCoords: smoothedCoords,
        isHeld: true,
        isTeleportRejected: false,
        isColdStartTemporary: isColdStartTemp,
        isSnappedToRoute: false,
        routeLockState: "OFF_PATH",
        lockedProgressS: null,
        projectedS: projS,
        totalRouteLengthM: totalLen,
        segmentBearingDeg: null,
        isStationary: true,
        estimatedSpeedMps: 0,
        closestPointOnRoute: closestPt,
        distanceFromRouteMeters: distFromRoute,
        shouldReroute: false,
        pdrGatedByHeading: false,
        hasArrived: weakArrival.hasArrived,
        distanceToDestinationMeters: weakArrival.distanceToDestinationMeters,
        jumpMeters: 0,
        timestamp: now,
      };
    }

    // 4. Anti-Teleport Sanity Check (OFF_PATH or non-navigating)
    const rawJumpMeters = calculateDistanceMeters(
      smoothedCoords[0],
      smoothedCoords[1],
      rawLat,
      rawLng
    );

    const minReacquireJitterM = Math.max(10, accuracy * 0.9);
    const effectiveTeleportDistM = Math.max(
      TELEPORT_DISTANCE_M,
      minReacquireJitterM
    );

    let confirmedTeleportJump = false;
    const rawDtSec =
      lastAcceptedTimestamp > 0 ? (now - lastAcceptedTimestamp) / 1000 : 1.0;
    if (!isColdStartTemp && lastAcceptedTimestamp > 0) {
      const dtSec = Math.max(0.25, rawDtSec);
      const impliedSpeedMps = rawJumpMeters / dtSec;
      const effectiveMaxSpeedMps =
        dtSec > WAKE_SPEED_GAP_SEC
          ? MAX_WAKE_WALKING_SPEED_MPS
          : MAX_WALKING_SPEED_MPS;

      if (
        rawJumpMeters > effectiveTeleportDistM &&
        impliedSpeedMps > effectiveMaxSpeedMps
      ) {
        if (teleportCandidateCoords) {
          const distToCandidate = calculateDistanceMeters(
            teleportCandidateCoords[0],
            teleportCandidateCoords[1],
            rawLat,
            rawLng
          );
          if (distToCandidate <= effectiveTeleportDistM) {
            teleportCandidateCount += 1;
            teleportCandidateCoords = [
              (teleportCandidateCoords[0] + rawLat) / 2,
              (teleportCandidateCoords[1] + rawLng) / 2,
            ];
          } else {
            teleportCandidateCoords = incomingCoord;
            teleportCandidateCount = 1;
          }
        } else {
          teleportCandidateCoords = incomingCoord;
          teleportCandidateCount = 1;
        }

        if (teleportCandidateCount < TELEPORT_CONFIRM_COUNT) {
          let closestPt: [number, number] | null = null;
          let distFromRoute = 0;
          let projS: number | null = null;
          let totalLen = 0;
          if (hasRoute && routePath) {
            const cum = getRouteCum(routePath);
            const proj = projectPointOntoPolyline(smoothedCoords, routePath, cum);
            closestPt = proj.point;
            distFromRoute = proj.distanceFromRouteMeters;
            projS = proj.alongDistanceMeters;
            totalLen = proj.totalLengthMeters;
          }
          const teleportArrival = evaluateOffPathArrival(
            isNavigating,
            smoothedCoords,
            accuracy,
            destPin,
            false
          );
          return {
            accepted: true,
            reason: "anti_teleport_ignored",
            tier,
            accuracy,
            rawCoords: smoothedCoords,
            displayCoords: smoothedCoords,
            isHeld: true,
            isTeleportRejected: true,
            isColdStartTemporary: false,
            isSnappedToRoute: false,
            routeLockState: "OFF_PATH",
            lockedProgressS: null,
            projectedS: projS,
            totalRouteLengthM: totalLen,
            segmentBearingDeg: null,
            isStationary: true,
            estimatedSpeedMps: 0,
            closestPointOnRoute: closestPt,
            distanceFromRouteMeters: distFromRoute,
            shouldReroute: false,
            pdrGatedByHeading: false,
            hasArrived: teleportArrival.hasArrived,
            distanceToDestinationMeters: teleportArrival.distanceToDestinationMeters,
            jumpMeters: 0,
            timestamp: now,
          };
        }

        confirmedTeleportJump = true;
      }
    }

    teleportCandidateCoords = null;
    teleportCandidateCount = 0;

    // 5. Accuracy-Weighted dt-Aware 2D EMA Smoothing (OFF_PATH or non-navigating)
    const prevSmoothed = smoothedCoords;
    if (isColdStartTemp || confirmedTeleportJump || lastAcceptedTimestamp === 0) {
      smoothedCoords = incomingCoord;
      isColdStartTemp = false;
    } else {
      const alpha = computeDynamicEmaAlpha(tier, accuracy, rawJumpMeters, rawDtSec);
      smoothedCoords = [
        prevSmoothed[0] + (rawLat - prevSmoothed[0]) * alpha,
        prevSmoothed[1] + (rawLng - prevSmoothed[1]) * alpha,
      ];
    }
    lastAcceptedTimestamp = now;

    const smoothedJumpMeters = calculateDistanceMeters(
      prevSmoothed[0],
      prevSmoothed[1],
      smoothedCoords[0],
      smoothedCoords[1]
    );

    let closestPointOnRoute: [number, number] | null = null;
    let distanceFromRouteMeters = 0;
    let projectedS: number | null = null;
    let totalRouteLengthM = 0;
    let displayCoords: [number, number] = smoothedCoords;
    let isSnappedToRoute = false;

    if (hasRoute && routePath) {
      const cum = getRouteCum(routePath);
      const proj = projectPointOntoPolyline(smoothedCoords, routePath, cum);
      closestPointOnRoute = proj.point;
      distanceFromRouteMeters = proj.distanceFromRouteMeters;
      projectedS = proj.alongDistanceMeters;
      totalRouteLengthM = proj.totalLengthMeters;
    } else if (!isNavigating && options?.nearbyWalkwaySegments) {
      const walkwaySnap = projectOntoOptionalWalkways(
        smoothedCoords,
        options.nearbyWalkwaySegments
      );
      displayCoords = walkwaySnap.point;
      isSnappedToRoute = walkwaySnap.snapped;
      closestPointOnRoute = walkwaySnap.snapped ? walkwaySnap.point : null;
      distanceFromRouteMeters = walkwaySnap.distanceM;
    }

    // 6. Strict OFF_PATH Arrival Check (<= 5m to red pin AND accuracy <= 15m; latched once triggered)
    const offPathArrival = evaluateOffPathArrival(
      isNavigating,
      incomingCoord,
      accuracy,
      destPin,
      true
    );

    // 7. Hysteresis Auto-Reroute Guard (accuracy-scaled OFF_PATH threshold, suppressed > 25m, 8s cooldown)
    let shouldReroute = false;
    const offPathRerouteThresholdM = getOffPathRerouteThresholdM(accuracy);
    if (
      !offPathArrival.hasArrived &&
      isNavigating &&
      hasRoute &&
      routePath &&
      accuracy <= REROUTE_MAX_ACCURACY_M &&
      distanceFromRouteMeters > offPathRerouteThresholdM
    ) {
      offRouteCount += 1;
      if (offRouteSinceMs === null) {
        offRouteSinceMs = now;
      }
      const offRouteElapsedMs = now - offRouteSinceMs;
      const sustainedOffRoute = !justRecovered && (
        offRouteElapsedMs >= REROUTE_CONFIRM_DURATION_MS ||
        (distanceFromRouteMeters > REROUTE_DISTANCE_M &&
          (unlockedFromPath || offRouteCount >= REROUTE_CONFIRM_COUNT)));
      const cooldownElapsed = now - lastRerouteAtMs >= REROUTE_COOLDOWN_MS;

      if (sustainedOffRoute && cooldownElapsed) {
        shouldReroute = true;
        lastRerouteAtMs = now;
        clearRerouteHysteresis();
      }
    } else {
      clearRerouteHysteresis();
    }

    return {
      accepted: true,
      reason: "accepted",
      tier,
      accuracy,
      rawCoords: smoothedCoords,
      displayCoords,
      isHeld: false,
      isTeleportRejected: false,
      isColdStartTemporary: false,
      isSnappedToRoute,
      routeLockState: "OFF_PATH",
      lockedProgressS: null,
      projectedS,
      totalRouteLengthM,
      segmentBearingDeg: null,
      isStationary: smoothedJumpMeters < 0.5,
      estimatedSpeedMps: 0,
      closestPointOnRoute,
      distanceFromRouteMeters,
      shouldReroute,
      pdrGatedByHeading: false,
      hasArrived: offPathArrival.hasArrived,
      distanceToDestinationMeters: offPathArrival.distanceToDestinationMeters,
      jumpMeters: smoothedJumpMeters,
      timestamp: now,
    };
  };

  const blendQrFix = (
    [rawLat, rawLng]: [number, number],
    routePath: [number, number][],
    prevOutputS: number,
    accuracy: number,
    now: number
  ): GpsSampleResult => {
    const tier = classifyGpsTier(accuracy);
    isColdStartTemp = false;
    teleportCandidateCoords = null;
    teleportCandidateCount = 0;
    clearUnlockStreak();
    clearRerouteHysteresis();
    const cum = getRouteCum(routePath);
    const totalLen = cum[cum.length - 1] || 0;
    const prevBaseS = baseS ?? prevOutputS;

    // Use the verified GPS anchor for matching, even if PDR has advanced the arrow.
    const proj = projectPointOntoPolylineWithContinuity(
      [rawLat, rawLng],
      routePath,
      cum,
      {
        hintS: prevBaseS,
        searchWindowBackM: CONTINUITY_SEARCH_BACK_M,
        searchWindowForwardM: Math.max(CONTINUITY_SEARCH_FORWARD_MIN_M, 35),
        headingDeg: lastKnownCompassHeadingDeg,
      }
    );

    const blendAlpha = accuracy <= 18 ? 0.55 : 0.35;
    let nextBaseS = prevBaseS;
    let nextS = prevOutputS;
    if (proj.alongDistanceMeters > prevBaseS) {
      const forwardDelta = proj.alongDistanceMeters - prevBaseS;
      const step = Math.min(forwardDelta * blendAlpha, 12);
      nextBaseS = Math.min(totalLen, prevBaseS + step);
      nextS = Math.min(totalLen, Math.max(prevOutputS, nextBaseS));
    } else if (accuracy <= 18 && prevOutputS - proj.alongDistanceMeters <= 15) {
      // Reconcile baseS gently toward trustworthy GPS while holding currentS monotonically
      nextBaseS = Math.max(
        0,
        Math.min(
          prevOutputS,
          prevBaseS + (proj.alongDistanceMeters - prevBaseS) * PDR_REANCHOR_ALPHA
        )
      );
      nextS = prevOutputS;
    }

    baseS = nextBaseS;
    currentS = nextS;
    if (accuracy <= PDR_RESET_TRUSTED_ACC_M) {
      pdrUnverifiedAdvanceM = 0;
    }
    pdrOffsetM = Math.max(0, currentS - baseS);
    hasFix = true;
    lastAcceptedTimestamp = now;
    lastProgressTimestampMs = now;

    const pose = samplePointAndBearingAtDistance(routePath, cum, currentS);
    const anchorBase = smoothedCoords ?? pose.point;
    smoothedCoords = [
      anchorBase[0] + (rawLat - anchorBase[0]) * blendAlpha,
      anchorBase[1] + (rawLng - anchorBase[1]) * blendAlpha,
    ];

    const arrivalEval = evaluateLockedArrival(
      [rawLat, rawLng], routePath, proj.distanceFromRouteMeters, accuracy
    );

    return {
      accepted: true,
      reason: "accepted",
      tier,
      accuracy,
      rawCoords: smoothedCoords,
      displayCoords: pose.point,
      isHeld: false,
      isTeleportRejected: false,
      isColdStartTemporary: false,
      isSnappedToRoute: true,
      routeLockState: "ON_PATH_LOCKED",
      lockedProgressS: currentS,
      projectedS: proj.alongDistanceMeters,
      totalRouteLengthM: totalLen,
      segmentBearingDeg: pose.bearingDeg,
      isStationary: Math.abs(currentS - prevOutputS) < 0.05,
      estimatedSpeedMps,
      closestPointOnRoute: proj.point,
      distanceFromRouteMeters: proj.distanceFromRouteMeters,
      shouldReroute: false,
      pdrGatedByHeading,
      hasArrived: arrivalEval.hasArrived,
      distanceToDestinationMeters: arrivalEval.distanceToDestinationMeters,
      jumpMeters: Math.abs(currentS - prevOutputS),
      timestamp: now,
    };
  };

  const process = (
    reading: GpsReadingInput,
    options?: GpsFilterProcessOptions,
    qrHandoff = false
  ): GpsFilterResult => {
    const result = processReading(reading, options, qrHandoff);
    if (!result.accepted || recovering || result.routeLockState !== "ON_PATH_LOCKED") cornerFix = null;
    const locked = result.routeLockState === "ON_PATH_LOCKED";
    if (options?.isNavigating && !options.isMockGps) {
      lastOffRouteEvidenceMs = !locked && result.accepted && !result.isHeld &&
        result.distanceFromRouteMeters > getOffPathRerouteThresholdM(result.accuracy)
        ? options.nowMs ?? result.timestamp : 0;
      if (!result.accepted || result.isHeld) arrivalConfirmCount = 0;
    }
    return { ...result, confirmedProgressS: locked ? baseS : null,
      displayProgressS: result.lockedProgressS, recovering };
  };

  return {
    process,
    applyPdrStep,
    getPdrDiagnostics,
    reset,
    releaseQrAnchorWithBlend: (reading, options) => process(reading, options, true),
    notifyRouteChanged,
    markSignalStale,
    setManualMode,
    canRetryReroute,
    seedNavigationStart,
    markRerouteTriggered,
    getLastCoords,
    getRouteLockState,
    isArrived,
    clearArrival,
  };
}
