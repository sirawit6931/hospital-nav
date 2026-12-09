import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createHospitalGpsFilter,
  PROGRESS_MAX_WALK_SPEED_MPS,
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

  it("unlocks cleanly to OFF_PATH only after 3 consecutive confident (<= 15m) fixes 25m off-path", () => {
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

    // Fix 1 & 2 at 25m off-path with accuracy 12m -> MUST stay ON_PATH_LOCKED
    for (let i = 1; i <= 2; i++) {
      t += 1000;
      const r = filter.process(
        { lat: pOff25[0], lng: pOff25[1], accuracy: 12, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
      assert.equal(r.routeLockState, "ON_PATH_LOCKED", `Fix ${i} should remain ON_PATH_LOCKED`);
    }

    // Fix 3 at 25m off-path with accuracy 12m -> cleanly unlocks to OFF_PATH
    t += 1000;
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
});
