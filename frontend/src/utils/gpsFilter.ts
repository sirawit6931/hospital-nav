import { calculateDistanceMeters } from "@/lib/hospital";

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

/** Maximum GPS accuracy allowed to evaluate Auto-Reroute (never reroute on noisy signals). */
export const REROUTE_MAX_ACCURACY_M = 20;

/** Distance off the active route polyline required before Auto-Reroute hysteresis starts. */
export const REROUTE_DISTANCE_M = 22;

/** Number of consecutive valid off-route readings needed to confirm Auto-Reroute. */
export const REROUTE_CONFIRM_COUNT = 3;

/** Alternative continuous duration (ms) of valid off-route readings to confirm Auto-Reroute. */
export const REROUTE_CONFIRM_DURATION_MS = 4000;

/** Minimum cooldown (ms) between consecutive Auto-Reroutes. */
export const REROUTE_COOLDOWN_MS = 8000;

/** Anti-teleport maximum plausible pedestrian speed (m/s). */
export const MAX_WALKING_SPEED_MPS = 9;

/** Sudden jump distance (meters) above which the anti-teleport speed gate applies. */
export const TELEPORT_DISTANCE_M = 25;

/** Consecutive readings in the new area required to accept a large jump (e.g., screen-lock walk). */
export const TELEPORT_CONFIRM_COUNT = 3;

/** Route-lock projection threshold during good outdoor GPS signal (meters). */
export const ROUTE_LOCK_GOOD_M = 15;

/** Route-lock projection threshold during medium/covered-walkway GPS signal (meters). */
export const ROUTE_LOCK_MEDIUM_M = 20;

/** Suppress small backward jitter along the active route polyline (meters). */
export const BACKWARD_JITTER_SUPPRESS_M = 4.5;

/** Sustained weak signal duration before surfacing the calm indoor hint pill (ms). */
export const WEAK_SIGNAL_PERSIST_MS = 5000;

/** Stale GPS silence threshold during real navigation before degrading to weak signal (ms). */
export const STALE_GPS_TIMEOUT_MS = 11000;

/** Minimum verified outdoor walk distance (meters) before releasing a scanned QR anchor. */
export const QR_ANCHOR_RELEASE_MOVE_M = 12;

export type GpsSignalTier = "good" | "medium" | "weak";

export type GpsFilterStatusReason =
  | "accepted"
  | "cold_start_temporary"
  | "cold_start_rejected"
  | "weak_held"
  | "anti_teleport_ignored"
  | "invalid_coords";

export interface GpsReadingInput {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp?: number;
}

export interface GpsFilterProcessOptions {
  activeRoutePath?: [number, number][] | null;
  isNavigating?: boolean;
}

export interface GpsFilterResult {
  accepted: boolean;
  reason: GpsFilterStatusReason;
  tier: GpsSignalTier;
  accuracy: number;
  /** Filtered/smoothed coordinate prior to route-lock projection (or held coord when weak/rejected). */
  rawCoords: [number, number];
  /** Final coordinate for map display (projected onto active route when within lock corridor). */
  displayCoords: [number, number];
  isHeld: boolean;
  isTeleportRejected: boolean;
  isColdStartTemporary: boolean;
  isSnappedToRoute: boolean;
  closestPointOnRoute: [number, number] | null;
  distanceFromRouteMeters: number;
  shouldReroute: boolean;
  jumpMeters: number;
  timestamp: number;
}

export interface HospitalGpsFilter {
  process: (
    reading: GpsReadingInput,
    options?: GpsFilterProcessOptions
  ) => GpsFilterResult;
  /** Resets EMA, anti-teleport, route-lock progress, and hysteresis state. */
  reset: (seedCoord?: [number, number] | null) => void;
  /** Clears route-specific projection & reroute hysteresis when a new route is loaded. */
  notifyRouteChanged: () => void;
  /** Records an external reroute trigger so cooldown remains consistent. */
  markRerouteTriggered: (timestamp?: number) => void;
  /** Returns the current held/smoothed coordinate, if any. */
  getLastCoords: () => [number, number] | null;
}

export function classifyGpsTier(accuracyMeters: number): GpsSignalTier {
  if (accuracyMeters <= GOOD_ACCURACY_M) return "good";
  if (accuracyMeters <= MEDIUM_ACCURACY_M) return "medium";
  return "weak";
}

interface PolylineProjection {
  point: [number, number];
  distanceFromRouteMeters: number;
  alongDistanceMeters: number;
}

function projectPointOntoPolyline(
  point: [number, number],
  polyline: [number, number][]
): PolylineProjection {
  if (polyline.length === 0) {
    return {
      point,
      distanceFromRouteMeters: 0,
      alongDistanceMeters: 0,
    };
  }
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
    };
  }

  const refLatRad = (point[0] * Math.PI) / 180;
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos(refLatRad);

  const px = point[1] * mPerDegLng;
  const py = point[0] * mPerDegLat;

  let bestDist = Infinity;
  let bestPoint: [number, number] = polyline[0];
  let bestAlongM = 0;
  let cumDistM = 0;

  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const segLenM = calculateDistanceMeters(a[0], a[1], b[0], b[1]);

    const ax = a[1] * mPerDegLng;
    const ay = a[0] * mPerDegLat;
    const bx = b[1] * mPerDegLng;
    const by = b[0] * mPerDegLat;

    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;

    let t = 0;
    if (abLenSq > 1e-9) {
      t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
      t = Math.max(0, Math.min(1, t));
    }

    const projLat = a[0] + (b[0] - a[0]) * t;
    const projLng = a[1] + (b[1] - a[1]) * t;
    const dist = calculateDistanceMeters(point[0], point[1], projLat, projLng);

    if (dist < bestDist) {
      bestDist = dist;
      bestPoint = [projLat, projLng];
      bestAlongM = cumDistM + segLenM * t;
    }

    cumDistM += segLenM;
  }

  return {
    point: bestPoint,
    distanceFromRouteMeters: bestDist,
    alongDistanceMeters: bestAlongM,
  };
}

function samplePointAtDistance(
  polyline: [number, number][],
  targetAlongM: number
): [number, number] {
  if (polyline.length === 0) return [0, 0];
  if (polyline.length === 1 || targetAlongM <= 0) return polyline[0];

  let cumM = 0;
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const segLenM = calculateDistanceMeters(a[0], a[1], b[0], b[1]);
    if (cumM + segLenM >= targetAlongM) {
      const frac = segLenM > 1e-6 ? (targetAlongM - cumM) / segLenM : 0;
      return [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
    }
    cumM += segLenM;
  }

  return polyline[polyline.length - 1];
}

function computeDynamicEmaAlpha(
  tier: GpsSignalTier,
  accuracy: number,
  jumpMeters: number
): number {
  if (tier === "good") {
    // 0.75 at <= 5m down to 0.60 at 15m; gently damp standing-still micro-jitter
    const clampedAcc = Math.max(5, Math.min(GOOD_ACCURACY_M, accuracy));
    const ratio = (clampedAcc - 5) / (GOOD_ACCURACY_M - 5);
    const baseAlpha = 0.75 - ratio * 0.15;
    if (jumpMeters < 1.2 && accuracy > 8) {
      return Math.min(baseAlpha, 0.35);
    }
    return baseAlpha;
  }

  if (tier === "medium") {
    // 0.35 at 15m down to 0.20 at 40m for smooth indoor/covered-walkway gliding
    const clampedAcc = Math.max(GOOD_ACCURACY_M, Math.min(MEDIUM_ACCURACY_M, accuracy));
    const ratio =
      (clampedAcc - GOOD_ACCURACY_M) / (MEDIUM_ACCURACY_M - GOOD_ACCURACY_M);
    return 0.35 - ratio * 0.15;
  }

  return 0;
}

export function createHospitalGpsFilter(): HospitalGpsFilter {
  let hasFix = false;
  let isColdStartTemp = false;
  let smoothedCoords: [number, number] | null = null;
  let lastAcceptedTimestamp = 0;

  // Anti-teleport confirmation state
  let teleportCandidateCoords: [number, number] | null = null;
  let teleportCandidateCount = 0;

  // Route-lock anti-backward-jitter state
  let lastRouteAlongM: number | null = null;

  // Auto-reroute hysteresis state
  let offRouteCount = 0;
  let offRouteSinceMs: number | null = null;
  let lastRerouteAtMs = 0;

  const clearRerouteHysteresis = () => {
    offRouteCount = 0;
    offRouteSinceMs = null;
  };

  const evaluateRouteProjection = (
    coord: [number, number],
    tier: GpsSignalTier,
    routePath?: [number, number][] | null,
    isNavigating = false
  ): {
    displayCoords: [number, number];
    isSnappedToRoute: boolean;
    closestPointOnRoute: [number, number] | null;
    distanceFromRouteMeters: number;
  } => {
    if (!routePath || routePath.length < 2) {
      return {
        displayCoords: coord,
        isSnappedToRoute: false,
        closestPointOnRoute: null,
        distanceFromRouteMeters: 0,
      };
    }

    const proj = projectPointOntoPolyline(coord, routePath);
    const lockRadius = isNavigating
      ? tier === "good"
        ? ROUTE_LOCK_GOOD_M
        : ROUTE_LOCK_MEDIUM_M
      : 10;

    if (proj.distanceFromRouteMeters <= lockRadius) {
      let lockedPoint = proj.point;

      if (isNavigating && lastRouteAlongM !== null) {
        const backwardDelta = lastRouteAlongM - proj.alongDistanceMeters;
        if (backwardDelta > 0 && backwardDelta <= BACKWARD_JITTER_SUPPRESS_M) {
          // Gently resist small backward GPS jitter while walking forward along the corridor
          lockedPoint = samplePointAtDistance(routePath, lastRouteAlongM);
        } else {
          lastRouteAlongM = proj.alongDistanceMeters;
        }
      } else if (isNavigating) {
        lastRouteAlongM = proj.alongDistanceMeters;
      }

      return {
        displayCoords: lockedPoint,
        isSnappedToRoute: true,
        closestPointOnRoute: proj.point,
        distanceFromRouteMeters: proj.distanceFromRouteMeters,
      };
    }

    if (isNavigating) {
      lastRouteAlongM = proj.alongDistanceMeters;
    }

    return {
      displayCoords: coord,
      isSnappedToRoute: false,
      closestPointOnRoute: proj.point,
      distanceFromRouteMeters: proj.distanceFromRouteMeters,
    };
  };

  const reset = (seedCoord?: [number, number] | null) => {
    teleportCandidateCoords = null;
    teleportCandidateCount = 0;
    lastRouteAlongM = null;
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
    lastRouteAlongM = null;
    clearRerouteHysteresis();
  };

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

  const process = (
    reading: GpsReadingInput,
    options?: GpsFilterProcessOptions
  ): GpsFilterResult => {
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
        : 25;
    const tier = classifyGpsTier(accuracy);
    const routePath = options?.activeRoutePath ?? null;
    const isNavigating = Boolean(options?.isNavigating);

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
        isSnappedToRoute: false,
        closestPointOnRoute: null,
        distanceFromRouteMeters: 0,
        shouldReroute: false,
        jumpMeters: 0,
        timestamp: now,
      };
    }

    const incomingCoord: [number, number] = [rawLat, rawLng];

    // 1. First-Fix Cold Start (patient opens app under a roof with no prior fix)
    if (!hasFix || !smoothedCoords) {
      if (accuracy <= MEDIUM_ACCURACY_M) {
        hasFix = true;
        isColdStartTemp = false;
        smoothedCoords = incomingCoord;
        lastAcceptedTimestamp = now;
        const proj = evaluateRouteProjection(
          smoothedCoords,
          tier,
          routePath,
          isNavigating
        );
        return {
          accepted: true,
          reason: "accepted",
          tier,
          accuracy,
          rawCoords: smoothedCoords,
          displayCoords: proj.displayCoords,
          isHeld: false,
          isTeleportRejected: false,
          isColdStartTemporary: false,
          isSnappedToRoute: proj.isSnappedToRoute,
          closestPointOnRoute: proj.closestPointOnRoute,
          distanceFromRouteMeters: proj.distanceFromRouteMeters,
          shouldReroute: false,
          jumpMeters: 999,
          timestamp: now,
        };
      }

      if (accuracy <= COLD_START_MAX_ACCURACY_M) {
        hasFix = true;
        isColdStartTemp = true;
        smoothedCoords = incomingCoord;
        lastAcceptedTimestamp = now;
        const proj = evaluateRouteProjection(
          smoothedCoords,
          "weak",
          routePath,
          isNavigating
        );
        return {
          accepted: true,
          reason: "cold_start_temporary",
          tier: "weak",
          accuracy,
          rawCoords: smoothedCoords,
          displayCoords: proj.displayCoords,
          isHeld: false,
          isTeleportRejected: false,
          isColdStartTemporary: true,
          isSnappedToRoute: proj.isSnappedToRoute,
          closestPointOnRoute: proj.closestPointOnRoute,
          distanceFromRouteMeters: proj.distanceFromRouteMeters,
          shouldReroute: false,
          jumpMeters: 999,
          timestamp: now,
        };
      }

      // Coarse cold-start outlier (> 120m, e.g. desktop IP geolocation): reject until a usable fix arrives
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
        closestPointOnRoute: null,
        distanceFromRouteMeters: 0,
        shouldReroute: false,
        jumpMeters: 0,
        timestamp: now,
      };
    }

    // 2. Weak Signal Hold (> 40m): preserve last trusted position and never trigger reroute
    if (tier === "weak") {
      clearRerouteHysteresis();
      const proj = evaluateRouteProjection(
        smoothedCoords,
        "weak",
        routePath,
        isNavigating
      );
      return {
        accepted: true,
        reason: "weak_held",
        tier: "weak",
        accuracy,
        rawCoords: smoothedCoords,
        displayCoords: proj.displayCoords,
        isHeld: true,
        isTeleportRejected: false,
        isColdStartTemporary: isColdStartTemp,
        isSnappedToRoute: proj.isSnappedToRoute,
        closestPointOnRoute: proj.closestPointOnRoute,
        distanceFromRouteMeters: proj.distanceFromRouteMeters,
        shouldReroute: false,
        jumpMeters: 0,
        timestamp: now,
      };
    }

    // 3. Anti-Teleport Sanity Check (bypassed when upgrading from a cold-start/reset seed)
    const rawJumpMeters = calculateDistanceMeters(
      smoothedCoords[0],
      smoothedCoords[1],
      rawLat,
      rawLng
    );

    let confirmedTeleportJump = false;
    if (!isColdStartTemp && lastAcceptedTimestamp > 0) {
      const dtSec = Math.max(0.25, (now - lastAcceptedTimestamp) / 1000);
      const impliedSpeedMps = rawJumpMeters / dtSec;

      if (
        rawJumpMeters > TELEPORT_DISTANCE_M &&
        impliedSpeedMps > MAX_WALKING_SPEED_MPS
      ) {
        if (teleportCandidateCoords) {
          const distToCandidate = calculateDistanceMeters(
            teleportCandidateCoords[0],
            teleportCandidateCoords[1],
            rawLat,
            rawLng
          );
          if (distToCandidate <= TELEPORT_DISTANCE_M) {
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
          // Reject transient GPS spike; hold last trusted position
          const proj = evaluateRouteProjection(
            smoothedCoords,
            tier,
            routePath,
            isNavigating
          );
          return {
            accepted: true,
            reason: "anti_teleport_ignored",
            tier,
            accuracy,
            rawCoords: smoothedCoords,
            displayCoords: proj.displayCoords,
            isHeld: true,
            isTeleportRejected: true,
            isColdStartTemporary: false,
            isSnappedToRoute: proj.isSnappedToRoute,
            closestPointOnRoute: proj.closestPointOnRoute,
            distanceFromRouteMeters: proj.distanceFromRouteMeters,
            shouldReroute: false,
            jumpMeters: 0,
            timestamp: now,
          };
        }

        // New area confirmed across consecutive readings (e.g., phone screen was locked)
        confirmedTeleportJump = true;
      }
    }

    teleportCandidateCoords = null;
    teleportCandidateCount = 0;

    // 4. Accuracy-Weighted EMA Smoothing
    const prevSmoothed = smoothedCoords;
    if (isColdStartTemp || confirmedTeleportJump || lastAcceptedTimestamp === 0) {
      smoothedCoords = incomingCoord;
      isColdStartTemp = false;
    } else {
      const alpha = computeDynamicEmaAlpha(tier, accuracy, rawJumpMeters);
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

    // 5. Route-Lock / Projection Support
    const proj = evaluateRouteProjection(
      smoothedCoords,
      tier,
      routePath,
      isNavigating
    );

    // 6. Hysteresis Auto-Reroute Guard (strictly requires accuracy <= 20m & sustained off-route)
    let shouldReroute = false;
    if (
      isNavigating &&
      routePath &&
      routePath.length >= 2 &&
      accuracy <= REROUTE_MAX_ACCURACY_M &&
      proj.distanceFromRouteMeters > REROUTE_DISTANCE_M
    ) {
      offRouteCount += 1;
      if (offRouteSinceMs === null) {
        offRouteSinceMs = now;
      }
      const offRouteElapsedMs = now - offRouteSinceMs;
      const sustainedOffRoute =
        offRouteCount >= REROUTE_CONFIRM_COUNT ||
        offRouteElapsedMs >= REROUTE_CONFIRM_DURATION_MS;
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
      displayCoords: proj.displayCoords,
      isHeld: false,
      isTeleportRejected: false,
      isColdStartTemporary: false,
      isSnappedToRoute: proj.isSnappedToRoute,
      closestPointOnRoute: proj.closestPointOnRoute,
      distanceFromRouteMeters: proj.distanceFromRouteMeters,
      shouldReroute,
      jumpMeters: smoothedJumpMeters,
      timestamp: now,
    };
  };

  return {
    process,
    reset,
    notifyRouteChanged,
    markRerouteTriggered,
    getLastCoords,
  };
}
