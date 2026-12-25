import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ARRIVAL_DISTANCE_M,
  ARRIVAL_LOCKED_REMAINING_M,
  COVERED_WALKWAY_MAX_STEP_M,
  MAX_GPS_READING_AGE_MS,
  PROGRESS_MAX_WALK_SPEED_MPS,
  REROUTE_MAX_ACCURACY_M,
  VELOCITY_LEAD_MAX_M,
  createHospitalGpsFilter,
  getOffPathRerouteThresholdM,
} from "./gpsFilter";
import {
  buildActiveNavigationSteps,
  classifyTurnAngle,
  computePathAlignedHeading,
  computeRouteProgress,
  projectPointOntoPolyline,
  projectPointOntoPolylineWithContinuity,
} from "../lib/navigation";
import {
  navigationCameraBearing,
  computeAndroidTiltCompensatedHeading,
  extractCompassHeadingFromOrientation,
} from "../lib/hospital";
import type { RouteResponse } from "../lib/api";

const ORIGIN: [number, number] = [17.1633, 104.158];

/** Converts exact (northMeters, eastMeters) offsets from ORIGIN into [lat, lng]. */
function offsetLatLng(northM: number, eastM: number): [number, number] {
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos((ORIGIN[0] * Math.PI) / 180);
  return [ORIGIN[0] + northM / mPerDegLat, ORIGIN[1] + eastM / mPerDegLng];
}

/**
 * 120m L-shaped Admin corridor:
 * - Segment 0: (0,0) -> (60m North, 0)
 * - Segment 1: (60m North, 0) -> (60m North, 60m East)
 */
const L_ROUTE: [number, number][] = [
  offsetLatLng(0, 0),
  offsetLatLng(60, 0),
  offsetLatLng(60, 60),
];

function buildMockRouteResponse(path: [number, number][]): RouteResponse {
  return {
    path,
    total_distance_m: 120,
    estimated_walk_min: 2,
    start_node: {
      id: 1,
      name: "Start",
      lat: path[0][0],
      lng: path[0][1],
      floor: "",
      node_type: "path",
      is_building: false,
      keywords: "",
      indoor_guide: "",
      image_url: "",
      building_node_id: null,
    },
    target_building: {
      id: 2,
      name: "Target Building",
      lat: path[path.length - 1][0],
      lng: path[path.length - 1][1],
      floor: "",
      node_type: "building",
      is_building: true,
      keywords: "",
      indoor_guide: "",
      image_url: "",
      building_node_id: null,
    },
    route_nodes: [],
    route_edges: [],
  };
}

describe("Hospital Pedestrian GPS Map-Matching & Anti-Jitter Pipeline", () => {
  it("stays ON_PATH_LOCKED with 0m lateral offset during noisy 40m accuracy drifting 30m sideways into a building", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_000_000_000;

    // Initial good fix on the Admin corridor at s = 10m
    const startPt = offsetLatLng(10, 0);
    const r0 = filter.process(
      { lat: startPt[0], lng: startPt[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    assert.equal(r0.isSnappedToRoute, true);
    assert.ok(r0.lockedProgressS !== null && Math.abs(r0.lockedProgressS - 10) < 0.5);

    // Sequence of noisy fixes (accuracy = 40m) drifting 30m sideways east into an adjacent building
    for (let i = 1; i <= 6; i++) {
      t += 1500;
      const noisyPt = offsetLatLng(10 + i * 3, 30);
      const res = filter.process(
        { lat: noisyPt[0], lng: noisyPt[1], accuracy: 40, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(
        res.routeLockState,
        "ON_PATH_LOCKED",
        `Fix ${i} should stay ON_PATH_LOCKED`
      );
      assert.equal(res.isSnappedToRoute, true);
      assert.equal(res.shouldReroute, false);

      // Verify displayCoords has ~0m lateral offset from the Admin polyline
      const displayProj = projectPointOntoPolyline(res.displayCoords, L_ROUTE);
      assert.ok(
        displayProj.distanceFromRouteMeters < 0.05,
        `Expected 0m lateral offset on Admin path, got ${displayProj.distanceFromRouteMeters.toFixed(3)}m`
      );
    }
  });

  it("enforces heavy damping, >18m jump rejection at accuracy >45m, 2.5m deadband, and walking-speed clamp", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_000_100_000;

    // Lock on at s = 20m
    const p0 = offsetLatLng(20, 0);
    const r0 = filter.process(
      { lat: p0[0], lng: p0[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    const s0 = r0.lockedProgressS!;

    // 1. Stationary deadband: +1.8m (< 2.5m) should be ignored
    t += 1000;
    const pDeadband = offsetLatLng(21.8, 0);
    const rDead = filter.process(
      { lat: pDeadband[0], lng: pDeadband[1], accuracy: 12, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rDead.lockedProgressS, s0);
    assert.equal(rDead.isStationary, true);

    // 2. Accuracy > 45m with single-reading jump > 18m (+25m) -> rejected
    t += 1000;
    const pOutlier = offsetLatLng(45, 10);
    const rOutlier = filter.process(
      { lat: pOutlier[0], lng: pOutlier[1], accuracy: 60, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rOutlier.routeLockState, "ON_PATH_LOCKED");
    assert.equal(rOutlier.lockedProgressS, s0);

    // 3. Even a smaller drift must wait for consistent samples.
    t += 1000;
    const pModest = offsetLatLng(30, 8);
    const rModest = filter.process(
      { lat: pModest[0], lng: pModest[1], accuracy: 55, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    const deltaNoisy = rModest.lockedProgressS! - s0;
    assert.equal(deltaNoisy, 0);

    // 4. Walking-speed forward clamp: +25m jump in 1s at medium accuracy cannot teleport > 2.8m
    t += 1000;
    const sBeforeClamp = rModest.lockedProgressS!;
    const pFast = offsetLatLng(sBeforeClamp + 25, 0);
    const rClamp = filter.process(
      { lat: pFast[0], lng: pFast[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    const stepClamped = rClamp.lockedProgressS! - sBeforeClamp;
    assert.ok(
      stepClamped <= PROGRESS_MAX_WALK_SPEED_MPS + 0.05,
      `Expected walking-speed clamp <= ${PROGRESS_MAX_WALK_SPEED_MPS}m/s, got ${stepClamped}`
    );
  });

  it("prevents noisy reading 20m behind user from pulling s or turn step backward, requiring 3 reliable fixes", () => {
    const filter = createHospitalGpsFilter();
    const steps = buildActiveNavigationSteps(buildMockRouteResponse(L_ROUTE), "th");
    let t = 1_700_000_200_000;

    // Lock on around s = 75m (past the 60m right turn -> step index 1)
    const pTurned = offsetLatLng(60, 15);
    const r0 = filter.process(
      { lat: pTurned[0], lng: pTurned[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    const lockedS = r0.lockedProgressS!;
    assert.ok(lockedS >= 74 && lockedS <= 76);

    const progBefore = computeRouteProgress(
      r0.displayCoords,
      L_ROUTE,
      steps,
      15,
      { lockedProgressS: lockedS }
    );
    assert.ok(progBefore);
    assert.equal(progBefore.activeStepIndex, 1);

    // Noisy reading (accuracy = 35m) 20m behind (at s = 55m, before the turn)
    t += 1000;
    const pBehind = offsetLatLng(55, 0);
    const rNoisyBehind = filter.process(
      { lat: pBehind[0], lng: pBehind[1], accuracy: 35, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rNoisyBehind.lockedProgressS, lockedS);

    const progAfterNoisy = computeRouteProgress(
      rNoisyBehind.displayCoords,
      L_ROUTE,
      steps,
      15,
      { lockedProgressS: rNoisyBehind.lockedProgressS }
    );
    assert.ok(progAfterNoisy);
    assert.equal(progAfterNoisy.activeStepIndex, 1);
    assert.equal(progAfterNoisy.remainingDistanceM, progBefore.remainingDistanceM);

    // Even 2 confident fixes (accuracy = 15m) 20m behind still hold s
    for (let i = 1; i <= 2; i++) {
      t += 1000;
      const rConf = filter.process(
        { lat: pBehind[0], lng: pBehind[1], accuracy: 15, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(rConf.lockedProgressS, lockedS, `Confident backward fix ${i} must still hold s`);
    }

    // 3rd consecutive confident fix <= 20m confirms genuine backward walk
    t += 1000;
    const rThird = filter.process(
      { lat: pBehind[0], lng: pBehind[1], accuracy: 15, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.ok(
      rThird.lockedProgressS! < lockedS,
      `Expected s to decrease after 3 confident backward fixes (${rThird.lockedProgressS} < ${lockedS})`
    );
  });

  it("unlocks cleanly to OFF_PATH only after 3 consecutive confident (<= 15m) fixes 25m off-path sustained >= 3.0s", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_000_300_000;

    // Lock on at s = 20m
    const pOn = offsetLatLng(20, 0);
    const r0 = filter.process(
      { lat: pOn[0], lng: pOn[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");

    const pOff25 = offsetLatLng(20, 25);

    // Fix 1 & 2 at 25m off-path with accuracy 12m (0s and 1.5s elapsed) -> MUST stay ON_PATH_LOCKED
    for (let i = 1; i <= 2; i++) {
      t += 1500;
      const r = filter.process(
        { lat: pOff25[0], lng: pOff25[1], accuracy: 12, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(r.routeLockState, "ON_PATH_LOCKED", `Fix ${i} should remain ON_PATH_LOCKED`);
    }

    // Fix 3 at 25m off-path with accuracy 12m (3.0s sustained elapsed) -> cleanly unlocks to OFF_PATH
    t += 1500;
    const r3 = filter.process(
      { lat: pOff25[0], lng: pOff25[1], accuracy: 12, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r3.routeLockState, "OFF_PATH");
    assert.equal(r3.isSnappedToRoute, false);
    assert.equal(r3.lockedProgressS, null);
  });

  it("honors open-parking-lot start exception (accuracy <= 12m & > 14m off-path starts OFF_PATH until <= 12m)", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_000_400_000;

    // Start 18m off-path with crisp 8m outdoor GPS -> OFF_PATH
    const pLot = offsetLatLng(10, 18);
    const r0 = filter.process(
      { lat: pLot[0], lng: pLot[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "OFF_PATH");

    // Walk to 13m off-path (still > 12m rejoin threshold) -> still OFF_PATH
    t += 2000;
    const p13 = offsetLatLng(10, 13);
    const r1 = filter.process(
      { lat: p13[0], lng: p13[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r1.routeLockState, "OFF_PATH");

    // Walk within 11m (<= 12m) -> locks ON_PATH_LOCKED
    t += 2000;
    const p11 = offsetLatLng(10, 11);
    const r2 = filter.process(
      { lat: p11[0], lng: p11[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r2.routeLockState, "ON_PATH_LOCKED");
  });

  it("keeps Mock GPS mode completely un-snapped", () => {
    const filter = createHospitalGpsFilter();
    const ptNearPath = offsetLatLng(15, 3); // 3m off-path
    const res = filter.process(
      { lat: ptNearPath[0], lng: ptNearPath[1], accuracy: 5, timestamp: 1_700_000_500_000 },
      { activeRoutePath: L_ROUTE, isNavigating: true, isMockGps: true }
    );
    assert.equal(res.routeLockState, "OFF_PATH");
    assert.equal(res.isSnappedToRoute, false);
    assert.equal(res.lockedProgressS, null);
    assert.deepEqual(res.displayCoords, ptNearPath);
  });

  it("stabilizes path-aligned heading with 8 deg deadband and converges smoothly on turns", () => {
    // 5 deg jitter around segment bearing 0 deg -> deadband holds steady
    const jitter = computePathAlignedHeading({
      currentBearingDeg: 0,
      segmentBearingDeg: 5,
      compassHeadingDeg: 25,
      isStationary: false,
      dtSec: 1 / 60,
    });
    assert.equal(jitter.bearingDeg, 0);
    assert.equal(jitter.settled, true);

    // 90 deg right turn -> smoothly turns and converges to 90 deg
    let bearing = 0;
    let isTurning = false;
    for (let frame = 0; frame < 180; frame++) {
      const step = computePathAlignedHeading({
        currentBearingDeg: bearing,
        segmentBearingDeg: 90,
        compassHeadingDeg: 180,
        isStationary: false,
        dtSec: 1 / 60,
        isTurning,
      });
      bearing = step.bearingDeg;
      isTurning = step.isTurning;
    }
    assert.ok(Math.abs(bearing - 90) < 0.6, `Expected bearing to converge to 90 deg, got ${bearing}`);
  });

  it("responds rapidly forward for good and medium fixes within 0.4-2.2 m/s while blocking backward jitter", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_000_600_000;

    // Lock on at s = 10m
    const p0 = offsetLatLng(10, 0);
    const r0 = filter.process(
      { lat: p0[0], lng: p0[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    const s0 = r0.lockedProgressS!;

    // Medium accuracy (30m) walking forward +3.0m over 2s (1.5 m/s) -> forward-fast alpha ~0.44 (>= 1.2m step)
    t += 2000;
    const pMed = offsetLatLng(13, 6); // 6m sideways drift must stay 0m lateral on polyline
    const rMed = filter.process(
      { lat: pMed[0], lng: pMed[1], accuracy: 30, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rMed.routeLockState, "ON_PATH_LOCKED");
    const medStep = rMed.lockedProgressS! - s0;
    assert.ok(
      medStep >= 1.2 && medStep <= 1.6,
      `Expected medium forward-fast step ~1.3m, got ${medStep.toFixed(3)}m`
    );
    const medProj = projectPointOntoPolyline(rMed.displayCoords, L_ROUTE);
    assert.ok(medProj.distanceFromRouteMeters < 0.05, "Must maintain 0m lateral offset");

    // Good accuracy (10m) walking forward +3.0m over 2s (1.5 m/s) -> forward-fast alpha ~0.70
    t += 2000;
    const prevS = rMed.lockedProgressS!;
    const pGood = offsetLatLng(prevS + 3.0, 0);
    const rGood = filter.process(
      { lat: pGood[0], lng: pGood[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    const goodStep = rGood.lockedProgressS! - prevS;
    assert.ok(
      goodStep >= 1.9,
      `Expected good forward-fast step >= 1.9m, got ${goodStep.toFixed(3)}m`
    );

    // Sudden backward jitter (-6m) with medium accuracy -> must NOT move backward
    t += 1000;
    const sBeforeJitter = rGood.lockedProgressS!;
    const pBackJitter = offsetLatLng(sBeforeJitter - 6, 4);
    const rBack = filter.process(
      { lat: pBackJitter[0], lng: pBackJitter[1], accuracy: 25, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rBack.lockedProgressS, sBeforeJitter, "Backward jitter must remain strictly blocked");
  });

  it("requires three coherent weak samples and limits their influence to display progress", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_000_700_000;

    // Lock on at s = 15m
    const p0 = offsetLatLng(15, 0);
    const r0 = filter.process(
      { lat: p0[0], lng: p0[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    let prevS = r0.lockedProgressS!;

    for (let i = 0; i < 3; i++) {
      t += 1500;
      const [lat, lng] = offsetLatLng(17 + i, 4);
      const res = filter.process(
        { lat, lng, accuracy: i === 2 ? 65 : 48, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(res.confirmedProgressS, r0.confirmedProgressS);
      assert.equal(res.hasArrived, false);
      const advance = res.displayProgressS! - prevS;
      if (i < 2) assert.equal(advance, 0);
      else assert.ok(advance > 0 && advance <= COVERED_WALKWAY_MAX_STEP_M);
      prevS = res.displayProgressS!;
    }

    // Wild outlier (+22m) at 52m accuracy -> still rejected completely
    t += 1000;
    const pWild = offsetLatLng(prevS + 22, 15);
    const rWild = filter.process(
      { lat: pWild[0], lng: pWild[1], accuracy: 52, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rWild.lockedProgressS, prevS, "Wild >18m poor-tier jump must still be rejected");

    // Backward poor-tier fix (-5m at 48m accuracy) -> still blocked
    t += 1000;
    const pBackPoor = offsetLatLng(prevS - 5, 8);
    const rBackPoor = filter.process(
      { lat: pBackPoor[0], lng: pBackPoor[1], accuracy: 48, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rBackPoor.lockedProgressS, prevS, "Backward poor-tier fix must not pull progress backward");
  });

  it("applies bounded velocity lead (<= 1.2m) during steady walking, clamps to route end, and never snaps backward on stop", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_000_800_000;

    // Lock on at s = 10m
    const p0 = offsetLatLng(10, 0);
    const r0 = filter.process(
      { lat: p0[0], lng: p0[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");

    // Walk steadily forward at 1.4 m/s for 5 seconds (1s updates)
    let lastRes = r0;
    for (let i = 1; i <= 5; i++) {
      t += 1000;
      const pt = offsetLatLng(10 + i * 1.4, 0);
      lastRes = filter.process(
        { lat: pt[0], lng: pt[1], accuracy: 8, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
    }

    assert.ok(
      lastRes.estimatedSpeedMps >= 0.5,
      `Expected estimatedSpeedMps >= 0.5, got ${lastRes.estimatedSpeedMps.toFixed(3)}`
    );
    // With bounded velocity lead, lockedProgressS should stay close to or slightly ahead of raw projectedS (by at most VELOCITY_LEAD_MAX_M)
    const leadDelta = lastRes.lockedProgressS! - lastRes.projectedS!;
    assert.ok(
      leadDelta > 0 && leadDelta <= VELOCITY_LEAD_MAX_M + 0.05,
      `Expected positive bounded lead <= ${VELOCITY_LEAD_MAX_M}m, got ${leadDelta.toFixed(3)}m`
    );

    // Stop walking (same position for 2 readings) -> must NOT snap backward
    const sAtStop = lastRes.lockedProgressS!;
    for (let i = 1; i <= 2; i++) {
      t += 1000;
      const pStop = offsetLatLng(17, 0);
      const rStop = filter.process(
        { lat: pStop[0], lng: pStop[1], accuracy: 8, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.ok(
        rStop.lockedProgressS! >= sAtStop,
        `Stopping must not snap backward (${rStop.lockedProgressS} < ${sAtStop})`
      );
    }

    // Clamp to route end: walking near s = 119.5m on 120m route must never exceed totalRouteLengthM
    const filterEnd = createHospitalGpsFilter();
    let tEnd = 1_700_000_900_000;
    const pStartEnd = offsetLatLng(60, 54); // s = 114m
    filterEnd.process(
      { lat: pStartEnd[0], lng: pStartEnd[1], accuracy: 8, timestamp: tEnd },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    let endRes = r0;
    for (let i = 1; i <= 4; i++) {
      tEnd += 1000;
      const pNearEnd = offsetLatLng(60, Math.min(60, 54 + i * 1.6));
      endRes = filterEnd.process(
        { lat: pNearEnd[0], lng: pNearEnd[1], accuracy: 8, timestamp: tEnd },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
    }
    assert.ok(
      endRes.lockedProgressS! <= endRes.totalRouteLengthM + 1e-6,
      `Locked progress must clamp to route end (${endRes.lockedProgressS} <= ${endRes.totalRouteLengthM})`
    );
  });

  it("unlocks on sustained good GPS (>13m for >=3.0s, >=3 readings) while rejecting single spikes and triggering Auto-Reroute with 8s cooldown", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_001_000_000;

    // Lock ON_PATH_LOCKED at s = 15m
    const pOn = offsetLatLng(15, 0);
    const r0 = filter.process(
      { lat: pOn[0], lng: pOn[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");

    // Single noisy spike 16m east -> stays ON_PATH_LOCKED
    t += 1000;
    const pSpike = offsetLatLng(15, 16);
    const rSpike = filter.process(
      { lat: pSpike[0], lng: pSpike[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rSpike.routeLockState, "ON_PATH_LOCKED");

    // Immediately back on path -> resets streak
    t += 1000;
    const rBackOn = filter.process(
      { lat: pOn[0], lng: pOn[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rBackOn.routeLockState, "ON_PATH_LOCKED");

    // Now walk intentionally 14.5m east (> 13m threshold) with good 10m GPS
    const pOff14 = offsetLatLng(18, 14.5);
    t += 1000; // elapsed 0s (reading #1)
    assert.equal(
      filter.process(
        { lat: pOff14[0], lng: pOff14[1], accuracy: 10, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      ).routeLockState,
      "ON_PATH_LOCKED"
    );
    t += 1000; // elapsed 1.0s (reading #2)
    assert.equal(
      filter.process(
        { lat: pOff14[0], lng: pOff14[1], accuracy: 10, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      ).routeLockState,
      "ON_PATH_LOCKED"
    );
    t += 1000; // elapsed 2.0s (reading #3, still < 3.0s) -> must still hold
    assert.equal(
      filter.process(
        { lat: pOff14[0], lng: pOff14[1], accuracy: 10, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      ).routeLockState,
      "ON_PATH_LOCKED"
    );
    t += 1000; // elapsed 3.0s (reading #4) -> unlocks cleanly to OFF_PATH!
    const rUnlock = filter.process(
      { lat: pOff14[0], lng: pOff14[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rUnlock.routeLockState, "OFF_PATH");
    assert.equal(rUnlock.isSnappedToRoute, false);
    assert.equal(rUnlock.shouldReroute, false, "14.5m at 3.0s waits until >=4.5s or >16m for Auto-Reroute");

    // Continue walking off-route to 4.5s elapsed -> triggers Auto-Reroute
    t += 1500;
    const rReroute = filter.process(
      { lat: pOff14[0], lng: pOff14[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rReroute.routeLockState, "OFF_PATH");
    assert.equal(rReroute.shouldReroute, true, "Sustained >=4.5s OFF_PATH must trigger Auto-Reroute");

    // Immediate next reading within 8s cooldown -> must NOT spam Auto-Reroute
    t += 2000;
    const pOff18 = offsetLatLng(20, 18);
    const rCooldown = filter.process(
      { lat: pOff18[0], lng: pOff18[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rCooldown.shouldReroute, false, "8s cooldown must prevent Auto-Reroute spam");
  });

  it("unlocks on sustained moderate GPS (15-30m acc, >max(18, 0.75*acc) for >=4.5s same side) and rejects oscillating left-right jitter", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_001_200_000;

    // Lock ON_PATH_LOCKED at s = 20m
    const pOn = offsetLatLng(20, 0);
    filter.process(
      { lat: pOn[0], lng: pOn[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );

    // Oscillating moderate GPS (accuracy = 24m -> threshold = max(18, 18) = 18m) bouncing East (+22m) & West (-22m)
    for (let i = 0; i < 6; i++) {
      t += 1500;
      const sideSign = i % 2 === 0 ? 1 : -1;
      const pOsc = offsetLatLng(20, sideSign * 22);
      const rOsc = filter.process(
        { lat: pOsc[0], lng: pOsc[1], accuracy: 24, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(
        rOsc.routeLockState,
        "ON_PATH_LOCKED",
        `Oscillating side-flip #${i + 1} must NOT unlock`
      );
    }

    // Now sustained moderate GPS (accuracy = 28m -> threshold = max(18, 21) = 21m) on SAME side (+23m East)
    const pModEast = offsetLatLng(22, 23);
    // Reading 1 (t+1.5s, elapsed 0s), Reading 2 (elapsed 1.5s), Reading 3 (elapsed 3.0s) -> still ON_PATH_LOCKED (< 4.5s)
    for (let i = 1; i <= 3; i++) {
      t += 1500;
      const r = filter.process(
        { lat: pModEast[0], lng: pModEast[1], accuracy: 28, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(
        r.routeLockState,
        "ON_PATH_LOCKED",
        `Moderate same-side fix #${i} (< 4.5s) must remain locked`
      );
    }

    // Reading 4 (elapsed 4.5s) -> cleanly unlocks to OFF_PATH!
    t += 1500;
    const rModUnlock = filter.process(
      { lat: pModEast[0], lng: pModEast[1], accuracy: 28, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rModUnlock.routeLockState, "OFF_PATH");
    assert.equal(rModUnlock.isSnappedToRoute, false);
  });

  it("re-locks cleanly to ON_PATH_LOCKED when returning within <= 9m for 2 consecutive readings, and resets cleanly on notifyRouteChanged", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_001_400_000;

    // Lock on at s = 20m
    const pOn = offsetLatLng(20, 0);
    filter.process(
      { lat: pOn[0], lng: pOn[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );

    // Unlock to OFF_PATH (16m East for 3.0s)
    const pOff = offsetLatLng(20, 16);
    for (let i = 0; i < 3; i++) {
      t += 1500;
      filter.process(
        { lat: pOff[0], lng: pOff[1], accuracy: 10, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
    }
    assert.equal(filter.getRouteLockState(), "OFF_PATH");

    // Walk to 10m off-route (> 9m relock threshold) -> stays OFF_PATH
    t += 1500;
    const p10 = offsetLatLng(22, 10);
    assert.equal(
      filter.process(
        { lat: p10[0], lng: p10[1], accuracy: 10, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      ).routeLockState,
      "OFF_PATH"
    );

    // 1st reading within <= 9m (7m) -> still OFF_PATH (needs 2 consecutive readings)
    t += 1500;
    const p7 = offsetLatLng(24, 7);
    assert.equal(
      filter.process(
        { lat: p7[0], lng: p7[1], accuracy: 10, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      ).routeLockState,
      "OFF_PATH"
    );

    // 2nd consecutive reading within <= 9m (6m) -> cleanly re-locks ON_PATH_LOCKED!
    t += 1500;
    const p6 = offsetLatLng(26, 6);
    const rRelock = filter.process(
      { lat: p6[0], lng: p6[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rRelock.routeLockState, "ON_PATH_LOCKED");
    assert.equal(rRelock.isSnappedToRoute, true);

    // Verify notifyRouteChanged cleanly resets unlockedFromPath so a rerouted path locks immediately on first reading
    filter.notifyRouteChanged();
    t += 1500;
    const rNewRoute = filter.process(
      { lat: p10[0], lng: p10[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rNewRoute.routeLockState, "ON_PATH_LOCKED");
  });

  it("does NOT trigger arrival at 14m, 10m, or on a single 6m sample, and blocks back-of-building wall false arrivals", () => {
    const filter = createHospitalGpsFilter();
    const destPin = L_ROUTE[L_ROUTE.length - 1]; // (60m North, 60m East) -> total route length 120m
    let t = 1_700_002_000_000;

    // 14m before destination (s = 106m -> east = 46m)
    const p14 = offsetLatLng(60, 46);
    const r14 = filter.process(
      { lat: p14[0], lng: p14[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    assert.equal(r14.routeLockState, "ON_PATH_LOCKED");
    assert.equal(r14.hasArrived, false, "Must NOT trigger arrival at 14m");

    // Walk forward to 10m before destination (s = 110m -> east = 50m) -> still > 8m remaining
    t += 3000;
    const p10 = offsetLatLng(60, 50);
    const r10 = filter.process(
      { lat: p10[0], lng: p10[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    assert.equal(r10.hasArrived, false, "Must NOT trigger arrival at 10m");

    // 1st sample at 6m before destination (<= 8m remaining & <= 12m euclidean) -> must wait for 2nd confirming sample
    t += 3000;
    const p6 = offsetLatLng(60, 54);
    const r6First = filter.process(
      { lat: p6[0], lng: p6[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    assert.equal(
      r6First.hasArrived,
      false,
      "1st confirming sample at 6m must NOT latch arrival yet (needs 2 consecutive samples)"
    );
    assert.equal(filter.isArrived(), false);

    // Back-of-building wall guard: U-shaped route where s = 10m is only 3m Euclidean from destination pin,
    // while remainingAlongRouteM is ~90m (> 15m guard) -> MUST NOT trigger arrival even after multiple fixes!
    const uRoute: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(50, 0),
      offsetLatLng(50, 3),
      offsetLatLng(10, 3),
    ];
    const uDestPin = uRoute[uRoute.length - 1];
    const uFilter = createHospitalGpsFilter();
    let tU = 1_700_002_050_000;
    const pBackWall = offsetLatLng(10, 0); // 3m from uDestPin, but remainingAlongRouteM ~ 83m
    for (let i = 0; i < 4; i++) {
      tU += 1500;
      const rBackWall = uFilter.process(
        { lat: pBackWall[0], lng: pBackWall[1], accuracy: 8, timestamp: tU },
        { activeRoutePath: uRoute, isNavigating: true, destinationCoords: uDestPin }
      );
      assert.equal(
        rBackWall.hasArrived,
        false,
        `Back-of-building wall pass #${i + 1} (remaining > 15m) must NEVER trigger arrival`
      );
    }
    assert.equal(uFilter.isArrived(), false);
  });

  it("does NOT trigger arrival while OFF_PATH on a noisy 35m accuracy GPS spike near the red pin", () => {
    const filter = createHospitalGpsFilter();
    // Place red destination pin 32m off the route (> ROUTE_LOCK_NOISY_MAX_M = 28m) so user stays genuinely OFF_PATH
    const destPin = offsetLatLng(60, 92);
    let t = 1_700_002_100_000;

    // Start OFF_PATH 18m away from destPin (50m off the route) with crisp 8m outdoor GPS
    const pStartOff = offsetLatLng(60, 110);
    const r0 = filter.process(
      { lat: pStartOff[0], lng: pStartOff[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    assert.equal(r0.routeLockState, "OFF_PATH");
    assert.equal(r0.hasArrived, false);

    // Noisy 35m accuracy spike landing 2m from the red destination pin -> MUST NOT trigger arrival
    for (let i = 1; i <= 4; i++) {
      t += 2000;
      const pNoisyClose = offsetLatLng(60, 94); // 2m from destPin, 34m from route
      const rNoisy = filter.process(
        { lat: pNoisyClose[0], lng: pNoisyClose[1], accuracy: 35, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
      );
      assert.equal(rNoisy.routeLockState, "OFF_PATH");
      assert.equal(
        rNoisy.hasArrived,
        false,
        `Noisy 35m accuracy spike #${i} while OFF_PATH must NOT trigger premature arrival`
      );
    }
    assert.equal(filter.isArrived(), false);
  });

  it("latches accurate arrivals on and off the route but rejects weak canopy fixes", () => {
    // Part A: ON_PATH_LOCKED arrival after 2 consecutive confirming samples + latch against 18m drift
    const filterLocked = createHospitalGpsFilter();
    const destPin = L_ROUTE[L_ROUTE.length - 1];
    const steps = buildActiveNavigationSteps(buildMockRouteResponse(L_ROUTE), "th");
    let t = 1_700_002_200_000;

    // 1st fix at 3.5m before destination (s = 116.5m) -> confirming (#1), not yet latched
    const pNear = offsetLatLng(60, 56.5);
    const rFirst = filterLocked.process(
      { lat: pNear[0], lng: pNear[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    assert.equal(rFirst.routeLockState, "ON_PATH_LOCKED");
    assert.equal(rFirst.hasArrived, false, "1st sample must wait for 2nd confirming sample");

    // 2nd consecutive fix at 3.5m -> latches arrival cleanly
    t += 1500;
    const rArrived = filterLocked.process(
      { lat: pNear[0], lng: pNear[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    assert.equal(rArrived.routeLockState, "ON_PATH_LOCKED");
    assert.equal(rArrived.hasArrived, true, "2nd consecutive sample <= 8m/12m must latch arrival");
    assert.ok(
      rArrived.distanceToDestinationMeters !== null &&
        rArrived.distanceToDestinationMeters <= ARRIVAL_LOCKED_REMAINING_M,
      `Expected arrival distance <= ${ARRIVAL_LOCKED_REMAINING_M}m, got ${rArrived.distanceToDestinationMeters}`
    );

    // Subsequent GPS drift 18m away (good & noisy fixes) must NEVER revert hasArrived or trigger reroute
    const pDrift = offsetLatLng(60, 42); // 18m back along corridor
    for (let i = 1; i <= 5; i++) {
      t += 1500;
      const rDrift = filterLocked.process(
        { lat: pDrift[0], lng: pDrift[1], accuracy: i % 2 === 0 ? 10 : 35, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
      );
      assert.equal(rDrift.hasArrived, true, `Drift fix #${i} must keep hasArrived latched true`);
      assert.equal(rDrift.shouldReroute, false, "Must never Auto-Reroute after arrival is latched");
    }

    // Also verify computeRouteProgress with forceArrived: true keeps UI on final arrival step
    const latchedProgress = computeRouteProgress(pDrift, L_ROUTE, steps, ARRIVAL_DISTANCE_M, {
      forceArrived: true,
    });
    assert.ok(latchedProgress);
    assert.equal(latchedProgress.hasArrived, true);
    assert.equal(latchedProgress.activeStepIndex, steps.length - 1);
    assert.equal(latchedProgress.distanceToNextTurnM, 0);

    // Resetting via notifyRouteChanged cleanly clears the arrival latch
    filterLocked.notifyRouteChanged();
    assert.equal(filterLocked.isArrived(), false);

    // Part B: a repeated poor-quality position must not establish arrival.
    const filterCanopy = createHospitalGpsFilter();
    let tCanopy = 1_700_002_250_000;
    const pCanopyStart = offsetLatLng(60, 55); // s = 115m -> 5m remaining
    filterCanopy.process(
      { lat: pCanopyStart[0], lng: pCanopyStart[1], accuracy: 50, timestamp: tCanopy },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    assert.equal(filterCanopy.isArrived(), false, "Weak fix cannot confirm arrival");
    tCanopy += 1500;
    const rCanopy2 = filterCanopy.process(
      { lat: pCanopyStart[0], lng: pCanopyStart[1], accuracy: 50, timestamp: tCanopy },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    assert.equal(rCanopy2.hasArrived, false, "Repeated 50m fixes cannot establish arrival");

    // Part C: High-accuracy OFF_PATH arrival (accuracy <= 15m & distance <= 5m) requires 2 samples + latches against 20m drift
    const filterOff = createHospitalGpsFilter();
    const offDestPin = offsetLatLng(60, 82);
    let tOff = 1_700_002_300_000;

    // 1st fix OFF_PATH 4m from offDestPin with good 10m GPS -> waits for 2nd sample
    const pOffArr = offsetLatLng(60, 86);
    const rOff1 = filterOff.process(
      { lat: pOffArr[0], lng: pOffArr[1], accuracy: 10, timestamp: tOff },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: offDestPin }
    );
    assert.equal(rOff1.routeLockState, "OFF_PATH");
    assert.equal(rOff1.hasArrived, false, "1st OFF_PATH sample must wait for 2nd confirming sample");

    tOff += 1500;
    const rOffArr = filterOff.process(
      { lat: pOffArr[0], lng: pOffArr[1], accuracy: 10, timestamp: tOff },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: offDestPin }
    );
    assert.equal(rOffArr.routeLockState, "OFF_PATH");
    assert.equal(rOffArr.hasArrived, true, "2nd high-accuracy OFF_PATH <= 5m sample must latch arrival");
    assert.ok(
      rOffArr.distanceToDestinationMeters !== null &&
        rOffArr.distanceToDestinationMeters <= ARRIVAL_DISTANCE_M
    );

    // Drift 20m away from destination -> remains latched true and never reroutes
    tOff += 4000;
    const pOffDrift = offsetLatLng(60, 102);
    const rOffDrift = filterOff.process(
      { lat: pOffDrift[0], lng: pOffDrift[1], accuracy: 10, timestamp: tOff },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: offDestPin }
    );
    assert.equal(rOffDrift.hasArrived, true, "OFF_PATH arrival must remain latched after 20m drift");
    assert.equal(rOffDrift.shouldReroute, false);

    // Part D: Unverified PDR-only steps into <= 5m must NEVER trigger arrival on their own
    const filterPdrOnly = createHospitalGpsFilter();
    let tPdr = 1_700_002_350_000;
    const p10Before = offsetLatLng(60, 50); // s = 110m (10m before destination)
    filterPdrOnly.process(
      { lat: p10Before[0], lng: p10Before[1], accuracy: 10, timestamp: tPdr },
      { activeRoutePath: L_ROUTE, isNavigating: true, destinationCoords: destPin }
    );
    for (let i = 0; i < 15; i++) {
      tPdr += 550;
      const pdrStep = filterPdrOnly.applyPdrStep(0.65, tPdr);
      assert.ok(pdrStep !== null);
      assert.equal(
        pdrStep.hasArrived,
        false,
        "Unverified PDR-only steps must never trigger arrival modal without GPS confirmation"
      );
    }
    assert.equal(filterPdrOnly.isArrived(), false);
  });

  it("rejects stale (> 8000ms during active nav) and out-of-order GPS timestamps without corrupting locked state", () => {
    const filter = createHospitalGpsFilter();
    let wallNow = 1_700_003_000_000;

    // Valid initial lock at s = 20m
    const p20 = offsetLatLng(20, 0);
    const r0 = filter.process(
      { lat: p20[0], lng: p20[1], accuracy: 8, timestamp: wallNow - 500 },
      { activeRoutePath: L_ROUTE, isNavigating: true, nowMs: wallNow }
    );
    assert.equal(r0.accepted, true);
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    const lockedS = r0.lockedProgressS!;

    // Stale reading (12s old > MAX_GPS_READING_AGE_MS = 8000ms) -> rejected as stale_timestamp
    wallNow += 2000;
    const pStale = offsetLatLng(50, 25);
    const rStale = filter.process(
      { lat: pStale[0], lng: pStale[1], accuracy: 8, timestamp: wallNow - (MAX_GPS_READING_AGE_MS + 4000) },
      { activeRoutePath: L_ROUTE, isNavigating: true, nowMs: wallNow }
    );
    assert.equal(rStale.accepted, false);
    assert.equal(rStale.reason, "stale_timestamp");
    assert.equal(rStale.routeLockState, "ON_PATH_LOCKED");
    assert.equal(rStale.lockedProgressS, lockedS);

    // Out-of-order / duplicate timestamp (<= lastAcceptedTimestamp) -> rejected
    const rOutOfOrder = filter.process(
      { lat: offsetLatLng(35, 0)[0], lng: offsetLatLng(35, 0)[1], accuracy: 8, timestamp: r0.timestamp - 100 },
      { activeRoutePath: L_ROUTE, isNavigating: true, nowMs: wallNow }
    );
    assert.equal(rOutOfOrder.accepted, false);
    assert.equal(rOutOfOrder.reason, "stale_timestamp");
    assert.equal(rOutOfOrder.lockedProgressS, lockedS);

    // Mock GPS mode is NEVER blocked by stale timestamps
    const rMock = filter.process(
      { lat: pStale[0], lng: pStale[1], accuracy: 5, timestamp: wallNow - 60_000 },
      { activeRoutePath: L_ROUTE, isNavigating: true, isMockGps: true, nowMs: wallNow }
    );
    assert.equal(rMock.accepted, true);
    assert.equal(rMock.reason, "mock_bypass");
  });

  it("enforces accuracy-scaled OFF_PATH reroute thresholds (<=15m: 14m, 15-25m: max(18,0.85*acc), >25m: suppressed)", () => {
    assert.equal(getOffPathRerouteThresholdM(10), 14);
    assert.equal(getOffPathRerouteThresholdM(15), 14);
    assert.equal(getOffPathRerouteThresholdM(20), 18); // max(18, 17) = 18
    assert.ok(Math.abs(getOffPathRerouteThresholdM(24) - 20.4) < 1e-6);
    assert.equal(getOffPathRerouteThresholdM(26), Infinity);
    assert.equal(REROUTE_MAX_ACCURACY_M, 25);

    // 1. Accuracy 28m (> 25m) while genuinely OFF_PATH 24m away -> MUST NOT trigger Auto-Reroute
    const fSuppressed = createHospitalGpsFilter();
    let t = 1_700_004_000_000;
    const pStartOff = offsetLatLng(20, 24);
    fSuppressed.process(
      { lat: pStartOff[0], lng: pStartOff[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    for (let i = 0; i < 5; i++) {
      t += 1500;
      const r = fSuppressed.process(
        { lat: pStartOff[0], lng: pStartOff[1], accuracy: 28, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(r.shouldReroute, false, `accuracy=28m (>25m) must suppress auto-reroute (#${i + 1})`);
    }

    // 2. Accuracy 24m (threshold = 20.4m): 17m off-path -> MUST NOT reroute; 22m off-path sustained >= 4.5s -> triggers reroute
    const fModerate = createHospitalGpsFilter();
    let tM = 1_700_004_100_000;
    const p17 = offsetLatLng(20, 17);
    fModerate.process(
      { lat: p17[0], lng: p17[1], accuracy: 8, timestamp: tM },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    for (let i = 0; i < 4; i++) {
      tM += 1600;
      const r = fModerate.process(
        { lat: p17[0], lng: p17[1], accuracy: 24, timestamp: tM },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(r.shouldReroute, false, "17m off-path at 24m accuracy (< 20.4m threshold) must NOT reroute");
    }

    const p23 = offsetLatLng(20, 23);
    let triggered = false;
    for (let i = 0; i < 5; i++) {
      tM += 1600;
      const r = fModerate.process(
        { lat: p23[0], lng: p23[1], accuracy: 24, timestamp: tM },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      if (r.shouldReroute) triggered = true;
    }
    assert.equal(triggered, true, "23m off-path at 24m accuracy (> 20.4m threshold) sustained >= 4.5s must reroute");
  });

  it("restricts PDR budget reset to accuracy <= 20m (proportional decay 20-30m, no reset > 30m) and adapts 2D EMA + anti-teleport", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_005_000_000;
    const p10 = offsetLatLng(10, 0);
    filter.process(
      { lat: p10[0], lng: p10[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );

    // Advance 6 PDR steps (~3.9m unverified)
    for (let i = 0; i < 6; i++) {
      t += 550;
      filter.applyPdrStep(0.65, t);
    }
    const beforeNoisy = filter.getPdrDiagnostics().unverifiedAdvanceM;
    assert.ok(beforeNoisy > 3.5);

    // Noisy 35m fix -> MUST NOT reset unverified PDR advance
    t += 1500;
    filter.process(
      { lat: offsetLatLng(14, 0)[0], lng: offsetLatLng(14, 0)[1], accuracy: 35, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(
      filter.getPdrDiagnostics().unverifiedAdvanceM,
      beforeNoisy,
      "35m fix must NOT reset PDR unverified budget"
    );

    // Moderate 25m fix -> proportional partial decay (not zeroed)
    t += 1500;
    filter.process(
      { lat: offsetLatLng(18, 0)[0], lng: offsetLatLng(18, 0)[1], accuracy: 25, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    const afterDecay = filter.getPdrDiagnostics().unverifiedAdvanceM;
    assert.ok(
      afterDecay > 0 && afterDecay < beforeNoisy,
      `Expected proportional decay at 25m accuracy, got ${afterDecay} (was ${beforeNoisy})`
    );

    // Trusted 18m fix (<= 20m) -> full reset to 0
    t += 1500;
    filter.process(
      { lat: offsetLatLng(22, 0)[0], lng: offsetLatLng(22, 0)[1], accuracy: 18, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(filter.getPdrDiagnostics().unverifiedAdvanceM, 0);

    // Anti-teleport: 32m jump in 2s (16 m/s > 4.5 m/s) at good accuracy 10m -> rejected as teleport
    const fTp = createHospitalGpsFilter();
    let tTp = 1_700_005_100_000;
    const pOrigin = offsetLatLng(0, 0);
    fTp.process({ lat: pOrigin[0], lng: pOrigin[1], accuracy: 10, timestamp: tTp });
    tTp += 2000;
    const pJump32 = offsetLatLng(32, 0);
    const rTp = fTp.process({ lat: pJump32[0], lng: pJump32[1], accuracy: 10, timestamp: tTp });
    assert.equal(rTp.reason, "anti_teleport_ignored");

    // Re-acquisition jitter under max(10, acc * 0.9): 30m jump at 35m accuracy (31.5m allowance) -> NOT falsely rejected
    tTp += 2000;
    const pReacq = offsetLatLng(30, 0);
    const rReacq = fTp.process({ lat: pReacq[0], lng: pReacq[1], accuracy: 35, timestamp: tTp });
    assert.equal(rReacq.reason, "accepted");
  });

  it("unifies turn angle classification (28-155 deg left/right, >155 deg U-turn) and gates iOS webkitCompassAccuracy", () => {
    assert.equal(classifyTurnAngle(0, 20), "straight");
    assert.equal(classifyTurnAngle(0, 28), "right");
    assert.equal(classifyTurnAngle(0, 90), "right");
    assert.equal(classifyTurnAngle(0, 155), "right");
    assert.equal(classifyTurnAngle(0, 156), "uturn");
    assert.equal(classifyTurnAngle(0, 180), "uturn");
    assert.equal(classifyTurnAngle(0, 204), "uturn"); // -156 deg
    assert.equal(classifyTurnAngle(0, 205), "left");  // -155 deg
    assert.equal(classifyTurnAngle(0, 332), "left");  // -28 deg
    assert.equal(classifyTurnAngle(0, 340), "straight");

    // Verify buildActiveNavigationSteps produces a Thai/English U-turn step on a 180 deg hairpin
    const hairpin: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(40, 0),
      offsetLatLng(10, 0),
    ];
    const thSteps = buildActiveNavigationSteps(buildMockRouteResponse(hairpin), "th");
    assert.ok(thSteps.some((s) => s.direction === "uturn" && s.title === "กลับหลังหัน"));
    const enSteps = buildActiveNavigationSteps(buildMockRouteResponse(hairpin), "en");
    assert.ok(enSteps.some((s) => s.direction === "uturn" && s.title === "Make a U-turn"));

    // iOS webkitCompassAccuracy gate: reject < 0 or > 35, accept 0..35
    const makeWebkitEvent = (heading: number, accuracy?: number) =>
      ({
        webkitCompassHeading: heading,
        webkitCompassAccuracy: accuracy,
        alpha: null,
        absolute: false,
      }) as unknown as DeviceOrientationEvent;

    assert.equal(extractCompassHeadingFromOrientation(makeWebkitEvent(90, -1)), null);
    assert.equal(extractCompassHeadingFromOrientation(makeWebkitEvent(90, 42)), null);
    const valid = extractCompassHeadingFromOrientation(makeWebkitEvent(120, 15));
    assert.ok(valid !== null && valid.source === "webkit" && valid.headingDeg === 120);
  });

  it("prevents parallel-corridor / U-turn multipath jumps via continuity projection and biases seedNavigationStart near s ≈ 0", () => {
    // Parallel U-shaped corridor around an 8-floor building (12m apart):
    // Leg 0: (0,0) -> (60m N, 0) [s = 0..60m, Northbound]
    // Leg 1: (60m N, 0) -> (60m N, 12m E) [s = 60..72m]
    // Leg 2: (60m N, 12m E) -> (0, 12m E) [s = 72..132m, Southbound]
    const uCorridor: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(60, 0),
      offsetLatLng(60, 12),
      offsetLatLng(0, 12),
    ];

    // 1. seedNavigationStart at (2m N, 5m E) — closer to start leg (5m) than end leg (7m),
    //    and even at (2m N, 7m E) closer to destination leg (5m vs 7m) should still lock near s ≈ 0!
    const fSeed = createHospitalGpsFilter();
    const seeded = fSeed.seedNavigationStart(offsetLatLng(2, 7), 12, uCorridor, 1_700_006_000_000);
    assert.equal(seeded.routeLockState, "ON_PATH_LOCKED");
    assert.ok(
      seeded.lockedProgressS !== null && seeded.lockedProgressS < 10,
      `seedNavigationStart on U-corridor must lock near s ≈ 0, got s=${seeded.lockedProgressS}`
    );

    // 2. While walking Northbound at s = 20m, a multipath spike lands right on the opposite leg (20m N, 11m E, only 1m from Leg 2 at s=112m!)
    const fCont = createHospitalGpsFilter();
    let t = 1_700_006_100_000;
    const r0 = fCont.process(
      { lat: offsetLatLng(20, 0)[0], lng: offsetLatLng(20, 0)[1], accuracy: 8, timestamp: t },
      { activeRoutePath: uCorridor, isNavigating: true, compassHeadingDeg: 0 }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    assert.ok(r0.lockedProgressS !== null && Math.abs(r0.lockedProgressS - 20) < 0.5);

    // Continuity projection must stay on Leg 0 (s ≈ 20m) and report TRUE perpendicular distance (~11m), NOT penalized score!
    const contProj = projectPointOntoPolylineWithContinuity(
      offsetLatLng(20, 11),
      uCorridor,
      undefined,
      { hintS: 20, searchWindowBackM: 18, searchWindowForwardM: 25, headingDeg: 0 }
    );
    assert.ok(contProj.alongDistanceMeters < 45, `Must stay on Leg 0, got s=${contProj.alongDistanceMeters}`);
    assert.ok(
      Math.abs(contProj.distanceFromRouteMeters - 11) < 0.5,
      `Must return true cross-track distance ~11m (not penalized score), got ${contProj.distanceFromRouteMeters}`
    );

    // Process the multipath spike through gpsFilter -> s must NOT jump toward s=112m
    t += 1500;
    const rSpike = fCont.process(
      { lat: offsetLatLng(20, 11)[0], lng: offsetLatLng(20, 11)[1], accuracy: 22, timestamp: t },
      { activeRoutePath: uCorridor, isNavigating: true, compassHeadingDeg: 0 }
    );
    assert.equal(rSpike.routeLockState, "ON_PATH_LOCKED");
    assert.ok(
      rSpike.lockedProgressS !== null && rSpike.lockedProgressS < 25,
      `Multipath spike on parallel leg must NOT jump s to opposite leg (got s=${rSpike.lockedProgressS})`
    );
  });

  it("releases QR anchor via releaseQrAnchorWithBlend without resetting ON_PATH_LOCKED or accumulated PDR progress", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_007_000_000;

    // Seed at QR starting point (s = 0m)
    filter.reset(L_ROUTE[0]);
    const seeded = filter.seedNavigationStart(L_ROUTE[0], 5, L_ROUTE, t);
    assert.equal(seeded.routeLockState, "ON_PATH_LOCKED");
    assert.equal(seeded.lockedProgressS, 0);

    // Patient walks 10 steps (~6.5m) with PDR while QR anchor is still holding
    for (let i = 0; i < 10; i++) {
      t += 550;
      filter.applyPdrStep(0.65, t, 0);
    }

    // Now live GPS arrives 14m north (accuracy 12m) -> releaseQrAnchorWithBlend must preserve ON_PATH_LOCKED & s >= 6.5m
    t += 1000;
    const pLive = offsetLatLng(14, 2);
    const res = filter.releaseQrAnchorWithBlend(
      { lat: pLive[0], lng: pLive[1], accuracy: 12, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, nowMs: t }
    );
    assert.equal(res.accepted, true);
    assert.equal(res.routeLockState, "ON_PATH_LOCKED");
    assert.equal(res.isSnappedToRoute, true);
    assert.ok(
      res.lockedProgressS !== null && res.lockedProgressS >= 6.4 && res.lockedProgressS <= 14.5,
      `Soft-handoff must preserve PDR progress (~6.5m) and blend smoothly forward, got s=${res.lockedProgressS}`
    );
  });

  it("suppresses noisy off-route unlock and Auto-Reroute inside covered/indoor-passthrough route intervals", () => {
    const filter = createHospitalGpsFilter();
    const intervals = [
      { startS: 10, endS: 50, isCovered: true, isIndoorPassthrough: true },
    ];
    let t = 1_700_008_000_000;

    // Lock inside the indoor passthrough interval at s = 20m
    const r0 = filter.process(
      { lat: offsetLatLng(20, 0)[0], lng: offsetLatLng(20, 0)[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, routeIntervals: intervals }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");

    // 5 consecutive 22m sideways GPS reflections (accuracy 14m) while inside indoor passthrough -> MUST stay locked & NOT reroute
    const pReflected = offsetLatLng(24, 22);
    for (let i = 0; i < 5; i++) {
      t += 1500;
      const r = filter.process(
        { lat: pReflected[0], lng: pReflected[1], accuracy: 14, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true, routeIntervals: intervals }
      );
      assert.equal(r.routeLockState, "ON_PATH_LOCKED", `Indoor passthrough fix #${i + 1} must stay locked`);
      assert.equal(r.shouldReroute, false, `Indoor passthrough fix #${i + 1} must suppress reroute`);
    }
  });

  it("computes Android 3D tilt-compensated compass accurately at 45-60 deg pitch, avoids 180 deg flip at beta = -20 deg, guards gimbal lock, and leaves iOS webkit untouched", () => {
    // 1. Android upright 60 deg pitch, facing East (alpha = 270, gamma = 0) -> 90 deg
    const east60 = computeAndroidTiltCompensatedHeading(270, 60, 0, 0);
    assert.ok(east60 !== null && Math.abs(east60 - 90) < 0.5, `Expected ~90 deg, got ${east60}`);

    // 2. Android upright 45 deg pitch, facing South (alpha = 180, gamma = 0) -> 180 deg
    const south45 = computeAndroidTiltCompensatedHeading(180, 45, 0, 0);
    assert.ok(south45 !== null && Math.abs(south45 - 180) < 0.5, `Expected ~180 deg, got ${south45}`);

    // 3. Tilting top of phone slightly downward (beta = -20 deg, gamma = 0, facing East alpha = 270) -> MUST stay ~90 deg (NOT flip 180 deg to 270!)
    const downNeg20 = computeAndroidTiltCompensatedHeading(270, -20, 0, 0);
    assert.ok(
      downNeg20 !== null && Math.abs(downNeg20 - 90) < 0.5,
      `beta = -20 deg must NOT flip 180 deg; expected ~90 deg, got ${downNeg20}`
    );

    // 4. Gimbal lock guard: |beta| >= 85 deg -> returns null so caller holds last valid heading
    assert.equal(computeAndroidTiltCompensatedHeading(270, 86, 5, 0), null);
    assert.equal(computeAndroidTiltCompensatedHeading(270, -88, 0, 0), null);

    // 5. iOS webkitCompassHeading is NOT altered by 3D matrix even when beta = 88 deg
    const iosEv = {
      webkitCompassHeading: 135,
      webkitCompassAccuracy: 12,
      alpha: 10,
      beta: 88,
      gamma: 40,
      absolute: false,
    } as unknown as DeviceOrientationEvent;
    const iosExtracted = extractCompassHeadingFromOrientation(iosEv, false);
    assert.ok(iosExtracted !== null && iosExtracted.source === "webkit" && iosExtracted.headingDeg === 135);
  });

  it("accumulates closely spaced sub-turns within 8m into a single turn maneuver", () => {
    // 3 consecutive 20 deg right bends spaced 3m apart (total 60 deg right turn within 6m <= 8m)
    const stepFrom = (origin: [number, number], bearingDeg: number, distM: number): [number, number] => {
      const rad = (bearingDeg * Math.PI) / 180;
      const dNorth = distM * Math.cos(rad);
      const dEast = distM * Math.sin(rad);
      const mPerDegLat = 111320;
      const mPerDegLng = 111320 * Math.cos((origin[0] * Math.PI) / 180);
      return [origin[0] + dNorth / mPerDegLat, origin[1] + dEast / mPerDegLng];
    };

    const p0 = ORIGIN;
    const p1 = stepFrom(p0, 0, 20);  // 20m North (0 deg)
    const p2 = stepFrom(p1, 20, 3);  // +20 deg (3m)
    const p3 = stepFrom(p2, 40, 3);  // +20 deg (3m -> cumulative 40 deg >= 28 deg!)
    const p4 = stepFrom(p3, 60, 20); // +20 deg (20m straight along 60 deg)

    const steps = buildActiveNavigationSteps(buildMockRouteResponse([p0, p1, p2, p3, p4]), "th");
    const rightTurns = steps.filter((s) => s.direction === "right");
    assert.equal(
      rightTurns.length,
      1,
      `Expected 3 consecutive 20 deg sub-turns within 8m to group into 1 right turn, got ${rightTurns.length}`
    );
  });
});

describe("Live GPS arrival and indoor safeguards", () => {
  const path = [offsetLatLng(0, 0), offsetLatLng(100, 0)];
  function trace(destinationCoords = path[1]) {
    const filter = createHospitalGpsFilter();
    let time = 1_800_000_000_000;
    const fix = (north: number, east = 0, accuracy = 8, gap = 1000) => {
      time += gap;
      const [lat, lng] = offsetLatLng(north, east);
      return filter.process({ lat, lng, accuracy, timestamp: time }, {
        isNavigating: true, activeRoutePath: path, destinationCoords, nowMs: time,
      });
    };
    return { fix, filter };
  }

  it("measures from incoming GPS to the entrance even with a building center 45m away", () => {
    const { fix } = trace(offsetLatLng(145, 0));
    assert.equal(fix(95).hasArrived, false);
    assert.equal(fix(95).hasArrived, true);
    assert.equal(fix(30, 40, 100).hasArrived, true);
  });

  it("rejects raw lateral errors despite a near-end snap and a much closer EMA", () => {
    for (const error of [11, 30, 40, 50]) {
      const { fix } = trace();
      assert.equal(fix(97).hasArrived, false);
      const spike = fix(99, error);
      assert.equal(spike.routeLockState, "ON_PATH_LOCKED");
      assert.equal(spike.shouldReroute, false);
      assert.equal(spike.hasArrived, false);
      assert.equal(fix(97).hasArrived, false);
      assert.equal(fix(97).hasArrived, true);
    }
    const { fix } = trace();
    fix(93);
    // Just under 10 m sideways but more than 12 m from the doorway.
    assert.equal(fix(92, 9.9).hasArrived, false);
    assert.equal(fix(93).hasArrived, false);
  });

  it("accepts 40m at the entrance but never confirms on 40.1–65m or on one recovery fix", () => {
    const { fix } = trace();
    fix(97);
    assert.equal(fix(97, 0, 40).hasArrived, true);
    const weak = trace();
    weak.fix(97);
    for (const a of [40.1, 50, 50, 65, 65]) {
      assert.equal(weak.fix(97, 0, a).hasArrived, false);
    }
    assert.equal(weak.fix(97).isHeld, true);
    assert.equal(weak.fix(97).hasArrived, false);
    assert.equal(weak.fix(97).hasArrived, true);
  });

  it("hard holds before EMA, cold start, QR handoff and re-lock, including 65.1m", () => {
    for (const accuracy of [65.1, 80, 100, 120, 160]) {
      const cold = trace();
      assert.equal(cold.fix(98, 0, accuracy).accepted, false);
      assert.equal(cold.filter.getLastCoords(), null);
      const { fix, filter } = trace();
      const start = fix(15);
      for (const s of [18, 20, 21, 22, 80, 99]) {
        const r = fix(s, 0, accuracy);
        assert.equal(r.isHeld, true);
        assert.equal(r.displayProgressS, start.displayProgressS);
        assert.equal(r.confirmedProgressS, start.confirmedProgressS);
        assert.equal(r.shouldReroute || r.hasArrived, false);
        assert.deepEqual(filter.getLastCoords(), start.rawCoords);
      }
      const [lat, lng] = path[1];
      const qr = filter.releaseQrAnchorWithBlend(
        { lat, lng, accuracy, timestamp: start.timestamp + 8000 },
        { activeRoutePath: path, isNavigating: true }
      );
      assert.equal(qr.displayProgressS, start.displayProgressS);
      assert.deepEqual(filter.getLastCoords(), start.rawCoords);
    }
  });

  it("does not pull a weak GPS fix across a parallel corridor or re-lock after a single fix", () => {
    const { fix } = trace();
    for (const accuracy of [35, 40, 40, 30]) {
      assert.equal(fix(25, 22, accuracy).routeLockState, "OFF_PATH");
    }
    assert.equal(fix(25, 5, 35).routeLockState, "OFF_PATH");
    assert.equal(fix(26, 4, 35).routeLockState, "ON_PATH_LOCKED");
    const weak = trace();
    for (let i = 0; i < 5; i++) {
      assert.equal(weak.fix(25, 2, 41).routeLockState, "OFF_PATH");
    }
  });

  it("ignores steps in manual mode and preserves the verified location until recovery", () => {
    const { fix, filter } = trace();
    const start = fix(30);
    filter.setManualMode(true);
    assert.equal(filter.applyPdrStep(0.65, start.timestamp + 500), null);
    assert.equal(fix(95).confirmedProgressS, start.confirmedProgressS);
    filter.setManualMode(false);
    assert.equal(fix(70).isHeld, true);
    assert.equal(fix(34).isHeld, true);
    assert.equal(fix(35).recovering, false);
    assert.ok(filter.applyPdrStep(0.65, start.timestamp + 4500)?.accepted);
  });

  it("keeps live GPS false at the final step while simulations and tours still arrive by distance", () => {
    const steps = buildActiveNavigationSteps(buildMockRouteResponse(path), "th");
    for (const lockedProgressS of [null, 100]) {
      const live = computeRouteProgress(path[1], path, steps, 5, { lockedProgressS, gpsArrived: false });
      assert.equal(live?.hasArrived, false);
      assert.notEqual(live?.activeStep.direction, "arrive");
      assert.equal(computeRouteProgress(path[1], path, steps, 5, { lockedProgressS })?.hasArrived, true);
    }
    assert.equal(computeRouteProgress(path[0], path, steps, 5, { gpsArrived: true })?.hasArrived, true);
    const single = [path[1]];
    const singleSteps = buildActiveNavigationSteps(buildMockRouteResponse(single), "th");
    const pending = computeRouteProgress(path[1], single, singleSteps, 5, { gpsArrived: false });
    assert.equal(pending?.hasArrived, false);
    assert.notEqual(pending?.activeStep.direction, "arrive");
    assert.equal(computeRouteProgress(path[1], single, singleSteps)?.hasArrived, true);
  });

  it("does not let PDR or a coasting arrow confirm the remaining distance", () => {
    const { fix, filter } = trace();
    const start = fix(90);
    for (let i = 1; i <= 18; i++) {
      const step = filter.applyPdrStep(0.65, start.timestamp + i * 500);
      assert.equal(step?.hasArrived, false);
    }
    const weak = fix(99, 0, 80, 9500);
    assert.ok(weak.displayProgressS! > 99);
    assert.equal(weak.confirmedProgressS, start.confirmedProgressS);
    assert.equal(filter.isArrived(), false);
  });

  it("keeps the camera on route at rest or during magnetic spikes and blends across north", () => {
    assert.equal(navigationCameraBearing(30, 173, false, true, false), 30);
    assert.equal(navigationCameraBearing(30, 173, false, false, true), 30);
    assert.equal(navigationCameraBearing(30, 173, false, false, false), 173);
    assert.ok(navigationCameraBearing(355, 5, true, false, false) > 355);
    assert.ok(navigationCameraBearing(30, 120, true, false, false) <= 42);
  });
});
