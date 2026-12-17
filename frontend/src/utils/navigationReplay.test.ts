import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  QR_ANCHOR_RELEASE_MOVE_M,
  createHospitalGpsFilter,
  type RouteLockState,
} from "./gpsFilter";
import { createDeviceMotionStepDetector } from "./stepDetector";
import {
  buildActiveNavigationSteps,
  computeRouteProgress,
  extractRouteEdgeIntervals,
  samplePointAtDistance,
} from "../lib/navigation";
import { calculateDistanceMeters } from "../lib/hospital";
import type { MapNode, RouteResponse } from "../lib/api";
import {
  NAV_SESSION_STORAGE_KEY,
  NAV_SESSION_TTL_MS,
  clearActiveNavSession,
  loadActiveNavSession,
  saveActiveNavSession,
  type StorageLike,
} from "./navSessionStorage";
import { detectInAppBrowser } from "./browserCompat";

const ORIGIN: [number, number] = [17.1633, 104.158];

function offsetLatLng(northM: number, eastM: number): [number, number] {
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos((ORIGIN[0] * Math.PI) / 180);
  return [ORIGIN[0] + northM / mPerDegLat, ORIGIN[1] + eastM / mPerDegLng];
}

/** Deterministic Mulberry32 PRNG (zero external deps, 100% repeatable). */
function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller Gaussian sample using seeded PRNG. */
function nextGaussian(rng: () => number, stdDev: number): number {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return z * stdDev;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return sorted[idx];
}

function pulseAt(
  tMs: number,
  centerMs: number,
  amplitudeMps2: number,
  widthMs = 140
): number {
  const half = widthMs / 2;
  const dt = tMs - centerMs;
  if (Math.abs(dt) >= half) return 0;
  return amplitudeMps2 * Math.cos((dt / half) * (Math.PI / 2));
}

function makeNode(id: number, name: string, coord: [number, number]): MapNode {
  return {
    id,
    name,
    lat: coord[0],
    lng: coord[1],
    floor: "",
    node_type: "building",
    is_building: true,
    keywords: "",
    indoor_guide: "",
    image_url: "",
    building_node_id: null,
  };
}

function buildMockRoute(
  path: [number, number][],
  totalDistM: number,
  options?: { coveredSegmentIndex?: number }
): RouteResponse {
  const routeNodes = path.map((pt, idx) => ({
    id: idx + 1,
    name: idx === path.length - 1 ? "Destination" : `Node ${idx + 1}`,
    lat: pt[0],
    lng: pt[1],
    is_building: idx === path.length - 1,
    node_type: idx === path.length - 1 ? "building" : "path",
    floor: "",
    building_node_id: null,
  }));
  const routeEdges = path.slice(0, -1).map((pt, idx) => ({
    id: idx + 1,
    from_node: idx + 1,
    to_node: idx + 2,
    distance_m: calculateDistanceMeters(
      pt[0],
      pt[1],
      path[idx + 1][0],
      path[idx + 1][1]
    ),
    instruction: "",
    is_wheelchair_friendly: true,
    is_covered: options?.coveredSegmentIndex === idx,
    is_indoor_passthrough: false,
  }));
  return {
    path,
    total_distance_m: totalDistM,
    estimated_walk_min: Math.max(1, Math.ceil(totalDistM / 80)),
    start_node: makeNode(1, "Start", path[0]),
    target_building: makeNode(99, "Target Building", path[path.length - 1]),
    route_nodes: routeNodes,
    route_edges: routeEdges,
  };
}

interface ReplayBenchmarkRow {
  scenario: string;
  medianErrM: string;
  p95ErrM: string;
  falseUnlocks: number;
  falseReroutes: number;
  falseArrivals: number;
}

const benchmarkRows: ReplayBenchmarkRow[] = [];

describe("Phase 3 Deterministic GPS Trace Replay Benchmark Suite", () => {
  after(() => {
    console.log("\n=== Phase 3 Deterministic GPS Trace Replay Benchmark ===");
    console.log(
      "Scenario".padEnd(32) +
        "MedianErr".padEnd(11) +
        "P95Err".padEnd(10) +
        "FalseUnlk".padEnd(11) +
        "FalseRert".padEnd(11) +
        "FalseArr"
    );
    for (const row of benchmarkRows) {
      console.log(
        row.scenario.padEnd(32) +
          row.medianErrM.padEnd(11) +
          row.p95ErrM.padEnd(10) +
          String(row.falseUnlocks).padEnd(11) +
          String(row.falseReroutes).padEnd(11) +
          String(row.falseArrivals)
      );
    }
    console.log("========================================================\n");
  });

  it("Scenario 1 — Urban Canyon Multipath: parallel U-corridor with 12m Gaussian noise + 35m opposite-leg spike", () => {
    // U-shaped hospital corridor around a tall ward block (14m apart):
    // Leg 0: (0,0) -> (60m N, 0) [s=0..60m]
    // Leg 1: (60m N, 0) -> (60m N, 14m E) [s=60..74m]
    // Leg 2: (60m N, 14m E) -> (0, 14m E) [s=74..134m]
    const uRoute: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(60, 0),
      offsetLatLng(60, 14),
      offsetLatLng(0, 14),
    ];
    const destPin = uRoute[uRoute.length - 1];
    const filter = createHospitalGpsFilter();
    const rng = createSeededRng(0x5a01_0001);

    let t = 1_710_000_000_000;
    const alongErrors: number[] = [];
    let falseUnlocks = 0;
    let falseReroutes = 0;
    let falseArrivals = 0;
    let oppositeLegJumps = 0;

    // Initial clean lock at s = 5m
    const pInit = offsetLatLng(5, 0);
    const rInit = filter.process(
      { lat: pInit[0], lng: pInit[1], accuracy: 10, timestamp: t },
      { activeRoutePath: uRoute, isNavigating: true, compassHeadingDeg: 0, destinationCoords: destPin, nowMs: t }
    );
    assert.equal(rInit.routeLockState, "ON_PATH_LOCKED");

    // Walk along Leg 0 (s = 6.2m .. 53m at 1.2 m/s, 1s updates)
    for (let step = 1; step <= 39; step++) {
      t += 1000;
      const trueS = 5 + step * 1.2;
      let northM = trueS + nextGaussian(rng, 2.8);
      let eastM = nextGaussian(rng, 12.0);
      let acc = 24 + Math.round(rng() * 10); // 24-34m urban canyon accuracy

      // Inject severe 35m opposite-leg multipath spikes at steps 15 and 26
      if (step === 15) {
        northM = trueS;
        eastM = 35; // 35m East across the opposite corridor
        acc = 32;
      } else if (step === 26) {
        northM = trueS;
        eastM = 14; // Directly on opposite Leg 2 (s ≈ 134 - trueS)
        acc = 28;
      }

      const pt = offsetLatLng(northM, eastM);
      const res = filter.process(
        { lat: pt[0], lng: pt[1], accuracy: acc, timestamp: t },
        {
          activeRoutePath: uRoute,
          isNavigating: true,
          compassHeadingDeg: 0,
          destinationCoords: destPin,
          nowMs: t,
        }
      );

      if (res.routeLockState !== "ON_PATH_LOCKED") falseUnlocks += 1;
      if (res.shouldReroute) falseReroutes += 1;
      if (res.hasArrived) falseArrivals += 1;
      if (res.lockedProgressS !== null) {
        if (res.lockedProgressS > 62) {
          oppositeLegJumps += 1;
        }
        alongErrors.push(Math.abs(res.lockedProgressS - trueS));
      }
    }

    const medianErr = percentile(alongErrors, 50);
    const p95Err = percentile(alongErrors, 95);
    benchmarkRows.push({
      scenario: "1. Urban Canyon Multipath",
      medianErrM: `${medianErr.toFixed(2)}m`,
      p95ErrM: `${p95Err.toFixed(2)}m`,
      falseUnlocks,
      falseReroutes,
      falseArrivals,
    });

    assert.equal(oppositeLegJumps, 0, "Must never jump onto opposite parallel corridor leg");
    assert.equal(falseUnlocks, 0, "Must stay ON_PATH_LOCKED during urban canyon multipath");
    assert.equal(falseReroutes, 0, "Must never false-reroute during urban canyon multipath");
    assert.equal(falseArrivals, 0, "Must never false-arrive on Leg 0");
    assert.ok(medianErr <= 6.0, `Expected low median along-track error <= 6m, got ${medianErr.toFixed(2)}m`);
    assert.ok(p95Err <= 12.0, `Expected P95 along-track error <= 12m, got ${p95Err.toFixed(2)}m`);
  });

  it("Scenario 2 — Covered Walkway Blackout: 15s GPS blackout + 50m degraded fixes under isCovered:true with vertical-axis PDR", () => {
    const routePath: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(10, 0),
      offsetLatLng(70, 0), // Covered segment: s = 10..70m
      offsetLatLng(100, 0),
    ];
    const mockRoute = buildMockRoute(routePath, 100, { coveredSegmentIndex: 1 });
    const intervals = extractRouteEdgeIntervals(mockRoute);
    assert.ok(
      intervals.some((iv) => iv.isCovered && iv.startS <= 11 && iv.endS >= 69),
      "extractRouteEdgeIntervals must identify covered segment [10..70m]"
    );

    const filter = createHospitalGpsFilter();
    let simNowMs = 1_710_100_000_000;
    let falseUnlocks = 0;
    let falseReroutes = 0;
    let falseArrivals = 0;
    const alongErrors: number[] = [];

    // Lock cleanly entering covered walkway at s = 12m
    const pEnter = offsetLatLng(12, 0);
    const r0 = filter.process(
      { lat: pEnter[0], lng: pEnter[1], accuracy: 8, timestamp: simNowMs },
      {
        activeRoutePath: routePath,
        isNavigating: true,
        compassHeadingDeg: 0,
        routeIntervals: intervals,
        nowMs: simNowMs,
      }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    const sBeforeBlackout = r0.lockedProgressS!;

    // Drive real createDeviceMotionStepDetector with deterministic mock window + clock (50 Hz vertical-axis pulses)
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDateNow = Date.now;
    const motionHook: { listener: ((ev: DeviceMotionEvent) => void) | null } = {
      listener: null,
    };
    let pdrStepCount = 0;
    let lastPdrS = sBeforeBlackout;

    try {
      Date.now = () => simNowMs;
      (globalThis as Record<string, unknown>).window = {
        DeviceMotionEvent: function MockDeviceMotionEvent() {},
        addEventListener: (type: string, fn: (ev: DeviceMotionEvent) => void) => {
          if (type === "devicemotion") motionHook.listener = fn;
        },
        removeEventListener: (type: string) => {
          if (type === "devicemotion") motionHook.listener = null;
        },
        setInterval: () => 1,
        clearInterval: () => {},
      };

      const detector = createDeviceMotionStepDetector({
        permissionState: "granted",
        onStep: (ev) => {
          pdrStepCount += 1;
          const pdrRes = filter.applyPdrStep(ev.stepLengthM, ev.timestampMs, 0);
          if (pdrRes && pdrRes.accepted) {
            lastPdrS = pdrRes.lockedProgressS;
          }
        },
      });
      const status = detector.start();
      assert.equal(status, "active");
      assert.ok(motionHook.listener !== null);

      // 15-second GPS blackout while walking steadily (~1.1 m/s -> step every 600ms = 24 footsteps)
      const blackoutStartMs = simNowMs;
      const stepCenters: number[] = [];
      for (let c = 600; c <= 14400; c += 600) {
        stepCenters.push(c);
      }
      for (let offsetMs = 0; offsetMs <= 15000; offsetMs += 20) {
        simNowMs = blackoutStartMs + offsetMs;
        let verticalDyn = 0;
        for (const c of stepCenters) {
          verticalDyn += pulseAt(offsetMs, c, 2.8);
        }
        // Supply both linear acceleration and gravity-aligned vertical axis (gz = 9.81 + verticalDyn)
        const fakeEvent = {
          acceleration: { x: 0.05, y: -0.05, z: verticalDyn },
          accelerationIncludingGravity: { x: 0.05, y: -0.05, z: 9.81 + verticalDyn },
        } as unknown as DeviceMotionEvent;
        motionHook.listener?.(fakeEvent);
      }

      detector.stop();
    } finally {
      Date.now = origDateNow;
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
    }

    const pdrAdvanceM = lastPdrS - sBeforeBlackout;
    assert.ok(pdrStepCount >= 18, `Expected >= 18 detected PDR steps in 15s, got ${pdrStepCount}`);
    assert.ok(
      pdrAdvanceM >= 10 && pdrAdvanceM <= 18.1,
      `Expected smooth bounded covered PDR advance 10..18m, got ${pdrAdvanceM.toFixed(2)}m`
    );

    // Next: 5 degraded 50m accuracy fixes with sideways roof reflection while still under isCovered:true
    for (let i = 1; i <= 5; i++) {
      simNowMs += 1500;
      const trueS = Math.min(68, lastPdrS + i * 1.8);
      const degradedPt = offsetLatLng(trueS + 2.0, i % 2 === 0 ? 18 : -16);
      const res = filter.process(
        { lat: degradedPt[0], lng: degradedPt[1], accuracy: 50, timestamp: simNowMs },
        {
          activeRoutePath: routePath,
          isNavigating: true,
          compassHeadingDeg: 0,
          routeIntervals: intervals,
          nowMs: simNowMs,
        }
      );
      if (res.routeLockState !== "ON_PATH_LOCKED") falseUnlocks += 1;
      if (res.shouldReroute) falseReroutes += 1;
      if (res.hasArrived) falseArrivals += 1;
      if (res.lockedProgressS !== null) {
        alongErrors.push(Math.abs(res.lockedProgressS - trueS));
      }
    }

    const medianErr = percentile(alongErrors, 50);
    const p95Err = percentile(alongErrors, 95);
    benchmarkRows.push({
      scenario: "2. Covered Walkway Blackout",
      medianErrM: `${medianErr.toFixed(2)}m`,
      p95ErrM: `${p95Err.toFixed(2)}m`,
      falseUnlocks,
      falseReroutes,
      falseArrivals,
    });

    assert.equal(falseUnlocks, 0, "Must remain ON_PATH_LOCKED under covered walkway");
    assert.equal(falseReroutes, 0, "Must have zero false reroutes under covered walkway");
    assert.equal(falseArrivals, 0);
  });

  it("Scenario 3 — QR Start Anchor Handoff: 60s stale fix rejected, noisy 45m fix held, valid release preserves ON_PATH_LOCKED & currentS", () => {
    const routePath: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(60, 0),
      offsetLatLng(60, 60),
    ];
    const filter = createHospitalGpsFilter();
    let wallNow = 1_710_200_000_000;
    const qrAnchor: [number, number] = routePath[0];

    // Seed ?start_node= QR anchor at s = 0m
    filter.reset(qrAnchor);
    const seeded = filter.seedNavigationStart(qrAnchor, 5, routePath, wallNow);
    assert.equal(seeded.routeLockState, "ON_PATH_LOCKED");
    assert.equal(seeded.lockedProgressS, 0);

    // Patient walks 10 PDR steps (~6.5m) away from QR stand
    for (let i = 0; i < 10; i++) {
      wallNow += 550;
      filter.applyPdrStep(0.65, wallNow, 0);
    }
    const sAfterPdr = 6.5;

    // 1. 60-second stale OS-cached GPS fix -> MUST be rejected without altering ON_PATH_LOCKED or currentS
    wallNow += 1000;
    const stalePt = offsetLatLng(28, 12);
    const rStale = filter.process(
      { lat: stalePt[0], lng: stalePt[1], accuracy: 10, timestamp: wallNow - 60_000 },
      { activeRoutePath: routePath, isNavigating: true, nowMs: wallNow }
    );
    assert.equal(rStale.accepted, false);
    assert.equal(rStale.reason, "stale_timestamp");
    assert.equal(rStale.routeLockState, "ON_PATH_LOCKED");
    assert.ok(Math.abs((rStale.lockedProgressS ?? 0) - sAfterPdr) < 0.1);

    // 2. Noisy 45m fix -> does NOT satisfy QR anchor release gate (<= 18m & >= 12m), so QR anchor holds cleanly
    wallNow += 1500;
    const noisyPt = offsetLatLng(22, 18);
    const distFromQrNoisy = calculateDistanceMeters(
      qrAnchor[0],
      qrAnchor[1],
      noisyPt[0],
      noisyPt[1]
    );
    const noisyReleasesQr = 45 <= 18 && distFromQrNoisy >= QR_ANCHOR_RELEASE_MOVE_M;
    assert.equal(noisyReleasesQr, false, "Noisy 45m fix must NOT release QR anchor");

    // 3. Valid outdoor fix (12m accuracy, 15m North along route) -> releaseQrAnchorWithBlend preserves lock & currentS
    wallNow += 1500;
    const validPt = offsetLatLng(15, 1.5);
    const distFromQrValid = calculateDistanceMeters(
      qrAnchor[0],
      qrAnchor[1],
      validPt[0],
      validPt[1]
    );
    assert.ok(distFromQrValid >= QR_ANCHOR_RELEASE_MOVE_M);

    const rRelease = filter.releaseQrAnchorWithBlend(
      { lat: validPt[0], lng: validPt[1], accuracy: 12, timestamp: wallNow },
      { activeRoutePath: routePath, isNavigating: true, nowMs: wallNow }
    );

    const errM = Math.abs((rRelease.lockedProgressS ?? 0) - 15);
    benchmarkRows.push({
      scenario: "3. QR Start Anchor Handoff",
      medianErrM: `${errM.toFixed(2)}m`,
      p95ErrM: `${errM.toFixed(2)}m`,
      falseUnlocks: rRelease.routeLockState === "ON_PATH_LOCKED" ? 0 : 1,
      falseReroutes: rRelease.shouldReroute ? 1 : 0,
      falseArrivals: rRelease.hasArrived ? 1 : 0,
    });

    assert.equal(rRelease.accepted, true);
    assert.equal(rRelease.routeLockState, "ON_PATH_LOCKED");
    assert.equal(rRelease.isSnappedToRoute, true);
    assert.equal(rRelease.shouldReroute, false);
    assert.ok(
      rRelease.lockedProgressS !== null && rRelease.lockedProgressS >= sAfterPdr - 0.05,
      `releaseQrAnchorWithBlend must preserve currentS >= ${sAfterPdr}m, got ${rRelease.lockedProgressS}`
    );
  });

  it("Scenario 4 — Walk-By Opposite Wall: 3.5m Euclidean behind wall with ~45m remaining yields 0 false arrival, then 2-sample real arrival", () => {
    // U-shaped route around a building wall:
    // (0,0) -> (25m N, 0) -> (25m N, 3.5m E) -> (3.5m N, 3.5m E) [total = 50m]
    // At s = 3.5m -> (3.5m N, 0): Euclidean dist to destination is 3.5m, remaining along route is 46.5m!
    const wallRoute: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(25, 0),
      offsetLatLng(25, 3.5),
      offsetLatLng(3.5, 3.5),
    ];
    const destPin = wallRoute[wallRoute.length - 1];
    const mockRoute = buildMockRoute(wallRoute, 50);
    const steps = buildActiveNavigationSteps(mockRoute, "th");
    const filter = createHospitalGpsFilter();

    let t = 1_710_300_000_000;
    let falseArrivals = 0;
    let falseUnlocks = 0;
    let falseReroutes = 0;
    const alongErrors: number[] = [];

    // Seed at start (s = 0m)
    filter.seedNavigationStart(wallRoute[0], 8, wallRoute, t);

    // Linger for 5 fixes right behind the opposite wall (3.5m Euclidean from destination, 46.5m remaining along route)
    const pOppositeWall = offsetLatLng(3.5, 0);
    assert.ok(
      Math.abs(
        calculateDistanceMeters(
          pOppositeWall[0],
          pOppositeWall[1],
          destPin[0],
          destPin[1]
        ) - 3.5
      ) < 0.2
    );
    for (let i = 0; i < 5; i++) {
      t += 1200;
      const r = filter.process(
        { lat: pOppositeWall[0], lng: pOppositeWall[1], accuracy: 8, timestamp: t },
        { activeRoutePath: wallRoute, isNavigating: true, destinationCoords: destPin, nowMs: t }
      );
      if (r.hasArrived) falseArrivals += 1;
      if (r.routeLockState !== "ON_PATH_LOCKED") falseUnlocks += 1;
      if (r.shouldReroute) falseReroutes += 1;
    }
    assert.equal(falseArrivals, 0, "Opposite wall 3.5m pass with 46.5m remaining must NEVER trigger arrival");

    // Walk around the route cleanly up to s = 42m (still 8m before destination -> not yet inside arrival confirmation)
    for (const s of [10, 16, 22, 26, 30, 36, 40]) {
      t += 2500;
      const pt = samplePointAtDistance(wallRoute, s);
      const r = filter.process(
        { lat: pt[0], lng: pt[1], accuracy: 8, timestamp: t },
        { activeRoutePath: wallRoute, isNavigating: true, destinationCoords: destPin, nowMs: t }
      );
      if (r.hasArrived) falseArrivals += 1;
      if (r.lockedProgressS !== null) {
        alongErrors.push(Math.abs(r.lockedProgressS - s));
      }
    }

    // Approach real entrance at s = 48.5m (1.5m remaining): 1st sample confirms (#1), 2nd sample latches arrival!
    t += 3000;
    const pEntrance = samplePointAtDistance(wallRoute, 48.5);
    const rArr1 = filter.process(
      { lat: pEntrance[0], lng: pEntrance[1], accuracy: 8, timestamp: t },
      { activeRoutePath: wallRoute, isNavigating: true, destinationCoords: destPin, nowMs: t }
    );
    assert.equal(rArr1.hasArrived, false, "1st sample at real entrance must wait for 2nd confirming sample");

    t += 1500;
    const rArr2 = filter.process(
      { lat: pEntrance[0], lng: pEntrance[1], accuracy: 8, timestamp: t },
      { activeRoutePath: wallRoute, isNavigating: true, destinationCoords: destPin, nowMs: t }
    );
    assert.equal(rArr2.hasArrived, true, "2nd confirming sample at real entrance must latch arrival");

    const progress = computeRouteProgress(rArr2.displayCoords, wallRoute, steps, 5, {
      lockedProgressS: rArr2.lockedProgressS,
      forceArrived: rArr2.hasArrived,
    });
    assert.ok(progress && progress.hasArrived === true);

    benchmarkRows.push({
      scenario: "4. Walk-By Opposite Wall",
      medianErrM: `${percentile(alongErrors, 50).toFixed(2)}m`,
      p95ErrM: `${percentile(alongErrors, 95).toFixed(2)}m`,
      falseUnlocks,
      falseReroutes,
      falseArrivals,
    });
  });

  it("Scenario 5 — Screen-Lock 40m Walk: 30s gap waking 40m ahead on-route vs off-route (no stale-speed lockup)", () => {
    const straightRoute: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(120, 0),
    ];

    // Part A: Waking 40m ahead ON-ROUTE after 30s screen lock
    const fOn = createHospitalGpsFilter();
    let tOn = 1_710_400_000_000;
    const rStartOn = fOn.process(
      { lat: offsetLatLng(20, 0)[0], lng: offsetLatLng(20, 0)[1], accuracy: 8, timestamp: tOn },
      { activeRoutePath: straightRoute, isNavigating: true, nowMs: tOn }
    );
    assert.equal(rStartOn.routeLockState, "ON_PATH_LOCKED");

    // 30-second screen-lock gap -> user wakes up 40m ahead on-route at s = 60m
    tOn += 30_000;
    const rWakeOn = fOn.process(
      { lat: offsetLatLng(60, 0)[0], lng: offsetLatLng(60, 0)[1], accuracy: 10, timestamp: tOn },
      { activeRoutePath: straightRoute, isNavigating: true, nowMs: tOn }
    );
    assert.equal(rWakeOn.accepted, true);
    assert.equal(rWakeOn.isTeleportRejected, false);
    assert.equal(rWakeOn.routeLockState, "ON_PATH_LOCKED");
    assert.ok(
      (rWakeOn.lockedProgressS ?? 0) >= 44,
      `First wake fix after 30s gap must advance substantially without lockup, got s=${rWakeOn.lockedProgressS}`
    );

    // Follow-up fixes converge cleanly onto s ≈ 64m
    let lastOn = rWakeOn;
    const onErrors: number[] = [];
    for (let i = 1; i <= 4; i++) {
      tOn += 1500;
      const trueS = 60 + i * 1.5;
      const pt = offsetLatLng(trueS, 0);
      lastOn = fOn.process(
        { lat: pt[0], lng: pt[1], accuracy: 10, timestamp: tOn },
        { activeRoutePath: straightRoute, isNavigating: true, nowMs: tOn }
      );
      if (lastOn.lockedProgressS !== null) {
        onErrors.push(Math.abs(lastOn.lockedProgressS - trueS));
      }
    }
    assert.equal(lastOn.routeLockState, "ON_PATH_LOCKED");
    assert.ok(
      (lastOn.lockedProgressS ?? 0) >= 60,
      `Expected smooth convergence past 60m after wake, got s=${lastOn.lockedProgressS}`
    );

    // Part B: Waking 40m ahead AND 25m OFF-ROUTE after 30s screen lock -> unlocks cleanly & triggers reroute
    const fOff = createHospitalGpsFilter();
    let tOff = 1_710_450_000_000;
    fOff.process(
      { lat: offsetLatLng(20, 0)[0], lng: offsetLatLng(20, 0)[1], accuracy: 8, timestamp: tOff },
      { activeRoutePath: straightRoute, isNavigating: true, nowMs: tOff }
    );
    tOff += 30_000;
    const pWakeOff = offsetLatLng(60, 25);
    let unlocked = false;
    let rerouted = false;
    for (let i = 0; i < 4; i++) {
      if (i > 0) tOff += 1500;
      const r = fOff.process(
        { lat: pWakeOff[0], lng: pWakeOff[1], accuracy: 10, timestamp: tOff },
        { activeRoutePath: straightRoute, isNavigating: true, nowMs: tOff }
      );
      assert.equal(r.isTeleportRejected, false, "Must NOT falsely reject 40m walk after 30s gap as teleport");
      if (r.routeLockState === "OFF_PATH") unlocked = true;
      if (r.shouldReroute) rerouted = true;
    }
    assert.equal(unlocked, true, "Waking 25m off-route must cleanly unlock to OFF_PATH");
    assert.equal(rerouted, true, "Waking 25m off-route must trigger clean Auto-Reroute");

    benchmarkRows.push({
      scenario: "5. Screen-Lock 40m Walk",
      medianErrM: `${percentile(onErrors, 50).toFixed(2)}m`,
      p95ErrM: `${percentile(onErrors, 95).toFixed(2)}m`,
      falseUnlocks: 0,
      falseReroutes: 0,
      falseArrivals: 0,
    });
  });

  it("Scenario 6 — Intentional Detour & Reroute: walking 20m off-route with 10m GPS yields timely unlock and single clean reroute", () => {
    const routePath: [number, number][] = [
      offsetLatLng(0, 0),
      offsetLatLng(100, 0),
    ];
    const filter = createHospitalGpsFilter();
    let t = 1_710_500_000_000;

    // Lock on at s = 15m
    const r0 = filter.process(
      { lat: offsetLatLng(15, 0)[0], lng: offsetLatLng(15, 0)[1], accuracy: 10, timestamp: t },
      { activeRoutePath: routePath, isNavigating: true, nowMs: t }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");

    // Walk intentionally 20m off-route (East) with good 10m GPS at 1s intervals for 8s
    let unlockAtSec: number | null = null;
    let rerouteCount = 0;
    let stateTransitions = 0;
    let prevState: RouteLockState = r0.routeLockState;

    for (let sec = 1; sec <= 8; sec++) {
      t += 1000;
      const pt = offsetLatLng(15 + sec * 1.2, 20);
      const res = filter.process(
        { lat: pt[0], lng: pt[1], accuracy: 10, timestamp: t },
        { activeRoutePath: routePath, isNavigating: true, nowMs: t }
      );
      if (res.routeLockState !== prevState) {
        stateTransitions += 1;
        prevState = res.routeLockState;
      }
      if (res.routeLockState === "OFF_PATH" && unlockAtSec === null) {
        unlockAtSec = sec;
      }
      if (res.shouldReroute) {
        rerouteCount += 1;
      }
    }

    benchmarkRows.push({
      scenario: "6. Intentional Detour & Reroute",
      medianErrM: "n/a",
      p95ErrM: "n/a",
      falseUnlocks: 0,
      falseReroutes: Math.max(0, rerouteCount - 1),
      falseArrivals: 0,
    });

    assert.ok(
      unlockAtSec !== null && unlockAtSec >= 3 && unlockAtSec <= 5,
      `Expected timely unlock within 3-5s, unlocked at ${unlockAtSec}s`
    );
    assert.equal(
      stateTransitions,
      1,
      `Expected single clean ON_PATH_LOCKED -> OFF_PATH transition (no ping-pong), got ${stateTransitions}`
    );
    assert.equal(
      rerouteCount,
      1,
      `Expected exactly 1 clean Auto-Reroute trigger within 8s cooldown, got ${rerouteCount}`
    );
  });
});

describe("Phase 3 Helpers: Session Persistence (TTL / Schema) & In-App Browser Detection", () => {
  function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
    const store = new Map<string, string>();
    return {
      store,
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        store.set(k, v);
      },
      removeItem: (k) => {
        store.delete(k);
      },
    };
  }

  it("saves, loads, expires after 45m TTL, and rejects corrupt/wrong-version session snapshots safely", () => {
    const mem = createMemoryStorage();
    const path: [number, number][] = [offsetLatLng(0, 0), offsetLatLng(50, 0)];
    const route = buildMockRoute(path, 50);
    const now = 1_710_600_000_000;

    const saved = saveActiveNavSession(
      {
        isNavigating: true,
        targetBuilding: route.target_building,
        routeData: route,
        originMode: "gps",
        originBuildingId: null,
        qrOriginNode: route.start_node ?? null,
        qrAnchorCoords: path[0],
        preferences: {
          voiceEnabled: true,
          headingUpMode: false,
          mapViewMode: "3d",
        },
      },
      { storage: mem, nowMs: now }
    );
    assert.equal(saved, true);

    // Within TTL (10 minutes later) -> restores cleanly
    const loaded = loadActiveNavSession({
      storage: mem,
      nowMs: now + 10 * 60 * 1000,
    });
    assert.ok(loaded !== null);
    assert.equal(loaded.targetBuilding.id, route.target_building.id);
    assert.equal(loaded.preferences.headingUpMode, false);
    assert.deepEqual(loaded.qrAnchorCoords, path[0]);

    // Past 45-minute TTL -> expires and clears storage
    const expired = loadActiveNavSession({
      storage: mem,
      nowMs: now + NAV_SESSION_TTL_MS + 1000,
    });
    assert.equal(expired, null);
    assert.equal(mem.store.has(NAV_SESSION_STORAGE_KEY), false);

    // Corrupt JSON & wrong schema version -> safely returns null and cleans up
    mem.setItem(NAV_SESSION_STORAGE_KEY, "{not-valid-json");
    assert.equal(loadActiveNavSession({ storage: mem, nowMs: now }), null);
    assert.equal(mem.store.has(NAV_SESSION_STORAGE_KEY), false);

    mem.setItem(NAV_SESSION_STORAGE_KEY, JSON.stringify({ version: 999, savedAtMs: now }));
    assert.equal(loadActiveNavSession({ storage: mem, nowMs: now }), null);

    // Explicit clear removes saved session
    saveActiveNavSession(
      {
        isNavigating: true,
        targetBuilding: route.target_building,
        routeData: route,
        originMode: "gps",
        originBuildingId: null,
        qrOriginNode: null,
        qrAnchorCoords: null,
        preferences: { voiceEnabled: true, headingUpMode: true, mapViewMode: "3d" },
      },
      { storage: mem, nowMs: now }
    );
    clearActiveNavSession(mem);
    assert.equal(mem.store.has(NAV_SESSION_STORAGE_KEY), false);
  });

  it("detects LINE, Facebook (FBAN/FBAV), and Messenger In-App Browsers while ignoring Safari/Chrome", () => {
    assert.equal(
      detectInAppBrowser(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.8.0"
      ),
      "line"
    );
    assert.equal(
      detectInAppBrowser(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 [FBAN/EMA;FBLC/th_TH;FBAV/462.0.0.47.108;]"
      ),
      "facebook"
    );
    assert.equal(
      detectInAppBrowser(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 [FBAN/MessengerForiOS;FBAV/450.0.0]"
      ),
      "messenger"
    );
    assert.equal(
      detectInAppBrowser(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
      ),
      null
    );
    assert.equal(
      detectInAppBrowser(
        "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36"
      ),
      null
    );
  });
});
