import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createHospitalGpsFilter,
  PROGRESS_MAX_WALK_SPEED_MPS,
  VELOCITY_LEAD_MAX_M,
  COVERED_WALKWAY_MAX_STEP_M,
} from "./gpsFilter";
import {
  buildActiveNavigationSteps,
  computePathAlignedHeading,
  computeRouteProgress,
  projectPointOntoPolyline,
} from "../lib/navigation";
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

    // 3. Accuracy > 45m with modest +10m delta -> heavily damped (alpha <= 0.12 -> <= 1.2m advance)
    t += 1000;
    const pModest = offsetLatLng(30, 8);
    const rModest = filter.process(
      { lat: pModest[0], lng: pModest[1], accuracy: 55, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    const deltaNoisy = rModest.lockedProgressS! - s0;
    assert.ok(deltaNoisy > 0 && deltaNoisy <= 1.25, `Expected <= 1.25m damped step, got ${deltaNoisy}`);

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

  it("allows conservative partial forward advance under covered walkways (35-55m accuracy, 1.5-7m ahead) without allowing wild jumps", () => {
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

    // Covered walkway poor-tier fix (accuracy 48m) projecting +4.0m ahead with 12m sideways drift
    // Should advance conservatively (~1.0m, <= COVERED_WALKWAY_MAX_STEP_M) instead of freezing
    t += 1500;
    const pCovered1 = offsetLatLng(prevS + 4.0, 12);
    const rCov1 = filter.process(
      { lat: pCovered1[0], lng: pCovered1[1], accuracy: 48, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(rCov1.routeLockState, "ON_PATH_LOCKED");
    const step1 = rCov1.lockedProgressS! - prevS;
    assert.ok(
      step1 >= 0.7 && step1 <= COVERED_WALKWAY_MAX_STEP_M + 0.05,
      `Expected conservative covered-walkway advance 0.7-${COVERED_WALKWAY_MAX_STEP_M}m, got ${step1.toFixed(3)}m`
    );
    prevS = rCov1.lockedProgressS!;

    // Second covered-walkway fix (accuracy 52m) projecting +2.0m ahead -> still advances slightly instead of freezing in 2.5m deadband
    t += 1500;
    const pCovered2 = offsetLatLng(prevS + 2.0, -10);
    const rCov2 = filter.process(
      { lat: pCovered2[0], lng: pCovered2[1], accuracy: 52, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    const step2 = rCov2.lockedProgressS! - prevS;
    assert.ok(step2 >= 0.35 && step2 <= 1.0, `Expected modest partial advance, got ${step2.toFixed(3)}m`);
    prevS = rCov2.lockedProgressS!;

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
});
