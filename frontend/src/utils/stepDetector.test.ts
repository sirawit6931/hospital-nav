import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STEP_IDLE_TIMEOUT_MS,
  STEP_LENGTH_DEFAULT_M,
  createStepDetectionEngine,
  requestMotionPermissionIfNeeded,
} from "./stepDetector";
import {
  PDR_MAX_UNVERIFIED_ADVANCE_M,
  PDR_TURN_BUFFER_M,
  createHospitalGpsFilter,
} from "./gpsFilter";
import { projectPointOntoPolyline } from "../lib/navigation";

const ORIGIN: [number, number] = [17.1633, 104.158];

function offsetLatLng(northM: number, eastM: number): [number, number] {
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos((ORIGIN[0] * Math.PI) / 180);
  return [ORIGIN[0] + northM / mPerDegLat, ORIGIN[1] + eastM / mPerDegLng];
}

/**
 * 120m L-shaped corridor with a 90 deg sharp turn at s = 60m.
 */
const L_ROUTE: [number, number][] = [
  offsetLatLng(0, 0),
  offsetLatLng(60, 0),
  offsetLatLng(60, 60),
];

/**
 * Generates a realistic half-sine footstep impact pulse centered at `centerMs`
 * with duration `widthMs` (default 140ms) and peak `amplitudeMps2`.
 */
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

describe("Progressive-Enhancement Step-Detection PDR Engine", () => {
  it("detects synthetic walking cadence after 2 rhythmic steps (linear acceleration & gravity-filtered)", () => {
    const walkingStates: boolean[] = [];
    const steps: number[] = [];

    const engine = createStepDetectionEngine({
      onWalkingStateChange: (w) => walkingStates.push(w),
      onStep: (ev) => {
        steps.push(ev.timestampMs);
        assert.equal(ev.stepLengthM, STEP_LENGTH_DEFAULT_M);
      },
    });

    // 5 rhythmic footsteps spaced 550ms apart (~1.8 Hz human walking cadence)
    const stepCenters = [600, 1150, 1700, 2250, 2800];
    for (let t = 0; t <= 3200; t += 20) {
      let az = 0;
      for (const c of stepCenters) {
        az += pulseAt(t, c, 2.8);
      }
      engine.processSample({ ax: 0, ay: 0, az, timestampMs: t });
    }

    // 1st step primes cadence, 2nd step confirms walking and emits step #1, steps 3-5 emit #2-#4
    assert.deepEqual(walkingStates, [true]);
    assert.equal(steps.length, 4, `Expected 4 confirmed steps after 5 pulses, got ${steps.length}`);
    assert.equal(engine.getSnapshot().isWalking, true);

    // Same cadence using gravity-filtered accelerationIncludingGravity fallback (gz = 9.81 + pulse)
    const gravSteps: number[] = [];
    const gravEngine = createStepDetectionEngine({
      onStep: (ev) => gravSteps.push(ev.timestampMs),
    });

    for (let t = 0; t <= 3200; t += 20) {
      let dynZ = 0;
      for (const c of stepCenters) {
        dynZ += pulseAt(t, c, 3.0);
      }
      gravEngine.processSample({
        ax: null,
        ay: null,
        az: null,
        gx: 0.1,
        gy: -0.2,
        gz: 9.81 + dynZ,
        timestampMs: t,
      });
    }

    assert.equal(
      gravSteps.length,
      4,
      `Expected 4 gravity-filtered steps, got ${gravSteps.length}`
    );
  });

  it("rejects single bumps, standing hand tremors, sub-refractory double spikes, and expired cadence gaps", () => {
    const walkingStates: boolean[] = [];
    let stepCount = 0;

    const engine = createStepDetectionEngine({
      onWalkingStateChange: (w) => walkingStates.push(w),
      onStep: () => {
        stepCount += 1;
      },
    });

    // 1. Single pocket bump at t = 400ms
    for (let t = 0; t <= 1200; t += 20) {
      const az = pulseAt(t, 400, 4.2);
      engine.processSample({ ax: 0, ay: 0, az, timestampMs: t });
    }
    assert.equal(stepCount, 0, "Single bump must not trigger a step");
    assert.equal(walkingStates.length, 0);

    // 2. Standing hand jitter (0.7 m/s^2 at 8 Hz) for 2 seconds -> ignored
    for (let t = 1220; t <= 3200; t += 20) {
      const tremor = 0.7 * Math.sin((t / 1000) * 2 * Math.PI * 8);
      engine.processSample({ ax: tremor, ay: tremor * 0.5, az: 0, timestampMs: t });
    }
    assert.equal(stepCount, 0, "Standing hand tremor must not trigger steps");

    // 3. Two sharp spikes spaced only 180ms apart (< 320ms refractory period)
    for (let t = 3220; t <= 4200; t += 20) {
      const az = pulseAt(t, 3500, 3.5, 100) + pulseAt(t, 3680, 3.5, 100);
      engine.processSample({ ax: 0, ay: 0, az, timestampMs: t });
    }
    assert.equal(stepCount, 0, "Sub-refractory double spike must not enter walking");

    // 4. Isolated bump 2000ms later (> 1400ms confirm window) -> still 0 steps
    for (let t = 4220; t <= 6200; t += 20) {
      const az = pulseAt(t, 5600, 3.2);
      engine.processSample({ ax: 0, ay: 0, az, timestampMs: t });
    }
    assert.equal(stepCount, 0, "Expired cadence gap must not confirm walking");
    assert.deepEqual(walkingStates, []);
  });

  it("automatically transitions walking -> stopped after 1200ms idle timeout", () => {
    const walkingStates: boolean[] = [];
    const engine = createStepDetectionEngine({
      onWalkingStateChange: (w) => walkingStates.push(w),
    });

    // Confirm walking with 3 steps at 500ms, 1050ms, 1600ms
    const stepCenters = [500, 1050, 1600];
    for (let t = 0; t <= 1900; t += 20) {
      let az = 0;
      for (const c of stepCenters) {
        az += pulseAt(t, c, 2.8);
      }
      engine.processSample({ ax: 0, ay: 0, az, timestampMs: t });
    }
    assert.equal(engine.getSnapshot().isWalking, true);
    assert.deepEqual(walkingStates, [true]);

    // Still walking at +900ms after last step (< 1200ms)
    engine.checkIdle(engine.getSnapshot().lastStepAtMs + 900);
    assert.equal(engine.getSnapshot().isWalking, true);

    // Transitions to stopped at >= 1200ms silence
    engine.checkIdle(engine.getSnapshot().lastStepAtMs + STEP_IDLE_TIMEOUT_MS + 50);
    assert.equal(engine.getSnapshot().isWalking, false);
    assert.deepEqual(walkingStates, [true, false]);
  });

  it("enforces 1D route lock, 15m unverified cap, sharp-turn cap (>= 35 deg), and soft GPS re-anchor", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_100_000_000;

    // Before locking ON_PATH_LOCKED -> applyPdrStep returns null (never moves marker off-route)
    assert.equal(filter.applyPdrStep(0.65, t), null);

    // Lock ON_PATH_LOCKED at s = 10m
    const pStart = offsetLatLng(10, 0);
    const r0 = filter.process(
      { lat: pStart[0], lng: pStart[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");
    const s0 = r0.lockedProgressS!;

    // Take 30 PDR steps (~19.5m requested) with NO GPS updates -> must cap at exactly 15m unverified advance
    let lastPdr = null;
    for (let i = 1; i <= 30; i++) {
      t += 550;
      lastPdr = filter.applyPdrStep(0.65, t);
    }
    assert.ok(lastPdr !== null);
    assert.ok(
      Math.abs(lastPdr.lockedProgressS - (s0 + PDR_MAX_UNVERIFIED_ADVANCE_M)) < 0.05,
      `Expected PDR cap at +${PDR_MAX_UNVERIFIED_ADVANCE_M}m, got +${(lastPdr.lockedProgressS - s0).toFixed(2)}m`
    );
    assert.equal(lastPdr.cappedByMaxDistance, true);

    // Verify 0m lateral offset on Admin route polyline
    const pdrProj = projectPointOntoPolyline(lastPdr.displayCoords, L_ROUTE);
    assert.ok(pdrProj.distanceFromRouteMeters < 0.05, "PDR must stay strictly on locked polyline");

    // Soft Re-Anchor on Good GPS Recovery:
    // Outdoor good GPS (8m) returns at s = 22m (3m behind PDR's 25m -> small forward overshoot)
    t += 1000;
    const pRecover = offsetLatLng(22, 0);
    const first = filter.process(
      { lat: pRecover[0], lng: pRecover[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(first.isHeld, true);
    assert.equal(first.confirmedProgressS, r0.confirmedProgressS);
    assert.ok(filter.getPdrDiagnostics().unverifiedAdvanceM > 14);
    t += 1000;
    const rRecover = filter.process(
      { lat: pRecover[0], lng: pRecover[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.ok(
      rRecover.lockedProgressS! >= lastPdr.lockedProgressS - 0.01,
      `Good GPS recovery must preserve monotonic hold without snapping backward (${rRecover.lockedProgressS} >= ${lastPdr.lockedProgressS})`
    );
    assert.equal(
      filter.getPdrDiagnostics().unverifiedAdvanceM,
      0,
      "Fresh good GPS must reset unverified PDR budget"
    );

    // Sharp-turn cap test: lock at s = 55m (5m before 90 deg turn at s = 60m)
    const filterTurn = createHospitalGpsFilter();
    let tTurn = 1_700_200_000_000;
    const pBeforeTurn = offsetLatLng(55, 0);
    filterTurn.process(
      { lat: pBeforeTurn[0], lng: pBeforeTurn[1], accuracy: 8, timestamp: tTurn },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    let turnPdr = null;
    for (let i = 1; i <= 15; i++) {
      tTurn += 550;
      turnPdr = filterTurn.applyPdrStep(0.65, tTurn);
    }
    assert.ok(turnPdr !== null);
    assert.ok(
      turnPdr.lockedProgressS <= 60 - PDR_TURN_BUFFER_M + 0.05,
      `PDR must stop before 90 deg turn (${turnPdr.lockedProgressS} <= ${60 - PDR_TURN_BUFFER_M})`
    );
    assert.equal(turnPdr.cappedByTurn, true);
  });

  it("never blocks normal GPS progress for wheelchair users or zero-step slow walkers", async () => {
    // 1. In Node (no window.DeviceMotionEvent), permission helper silently resolves "unsupported" without throwing
    const perm = await requestMotionPermissionIfNeeded();
    assert.equal(perm, "unsupported");

    // 2. Active step detector receiving smooth wheelchair floor rumble (< 0.4 m/s^2) -> 0 steps
    let detectedSteps = 0;
    const stepEngine = createStepDetectionEngine({
      onStep: () => {
        detectedSteps += 1;
      },
    });
    for (let t = 0; t <= 4000; t += 20) {
      const rumble = 0.25 * Math.sin((t / 1000) * 2 * Math.PI * 5);
      stepEngine.processSample({ ax: rumble, ay: rumble * 0.5, az: rumble, timestampMs: t });
    }
    assert.equal(detectedSteps, 0);
    assert.equal(stepEngine.getSnapshot().isWalking, false);

    // 3. GPS 4-layer filter continues advancing seamlessly along the locked route with 0 PDR steps
    const filter = createHospitalGpsFilter();
    let t = 1_700_300_000_000;
    const p0 = offsetLatLng(5, 0);
    const r0 = filter.process(
      { lat: p0[0], lng: p0[1], accuracy: 10, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");

    let lastRes = r0;
    for (let i = 1; i <= 6; i++) {
      t += 1500;
      const pt = offsetLatLng(5 + i * 2.0, 0);
      lastRes = filter.process(
        { lat: pt[0], lng: pt[1], accuracy: 12, timestamp: t },
        { activeRoutePath: L_ROUTE, isNavigating: true }
      );
    }

    assert.ok(
      lastRes.lockedProgressS! >= 14.5,
      `Wheelchair GPS progress must advance uninterrupted with 0 PDR steps, got s=${lastRes.lockedProgressS}`
    );
  });

  it("pauses 1D PDR forward advancement when live compass faces > 65 deg off the active route segment and resumes when aligned", () => {
    const filter = createHospitalGpsFilter();
    let t = 1_700_400_000_000;

    // Lock ON_PATH_LOCKED at s = 15m on Northbound segment (bearing = 0 deg)
    const pStart = offsetLatLng(15, 0);
    const r0 = filter.process(
      { lat: pStart[0], lng: pStart[1], accuracy: 8, timestamp: t },
      { activeRoutePath: L_ROUTE, isNavigating: true, compassHeadingDeg: 5 }
    );
    assert.equal(r0.routeLockState, "ON_PATH_LOCKED");

    // Aligned step (compass = 20 deg, diff = 20 deg <= 65 deg) -> advances normally
    t += 550;
    const stepAligned = filter.applyPdrStep(0.65, t, 20);
    assert.ok(stepAligned !== null);
    assert.equal(stepAligned.accepted, true);
    assert.equal(stepAligned.gatedByHeading, false);
    const sAfterAligned = stepAligned.lockedProgressS;
    assert.ok(sAfterAligned > 15.5);

    // User turns 90 deg East (diff = 90 deg > 65 deg) and walks down a side path:
    // Step 1 primes misaligned count, Step 2+ MUST pause 1D PDR forward advancement
    t += 550;
    const stepMis1 = filter.applyPdrStep(0.65, t, 90);
    assert.ok(stepMis1 !== null);
    const sAfterMis1 = stepMis1.lockedProgressS;

    t += 550;
    const stepMis2 = filter.applyPdrStep(0.65, t, 95);
    assert.ok(stepMis2 !== null);
    assert.equal(stepMis2.accepted, false, "2nd consecutive misaligned step (>65 deg) must be gated");
    assert.equal(stepMis2.gatedByHeading, true);
    assert.equal(stepMis2.lockedProgressS, sAfterMis1, "Gated PDR step must not advance lockedProgressS");
    assert.equal(filter.getPdrDiagnostics().gatedByHeading, true);

    // Walking 180 deg backward -> stays gated and does NOT push marker forward
    t += 550;
    const stepBackward = filter.applyPdrStep(0.65, t, 180);
    assert.ok(stepBackward !== null);
    assert.equal(stepBackward.accepted, false);
    assert.equal(stepBackward.gatedByHeading, true);
    assert.equal(stepBackward.lockedProgressS, sAfterMis1);

    // Turn back to face route (350 deg -> diff = 10 deg <= 65 deg) -> PDR resumes immediately
    t += 550;
    const stepResume = filter.applyPdrStep(0.65, t, 350);
    assert.ok(stepResume !== null);
    assert.equal(stepResume.accepted, true);
    assert.equal(stepResume.gatedByHeading, false);
    assert.ok(stepResume.lockedProgressS > sAfterMis1);
    assert.equal(filter.getPdrDiagnostics().gatedByHeading, false);
  });

  it("automatically falls back to accelerationIncludingGravity when ev.acceleration reports consecutive (0, 0, 0) vectors", () => {
    const steps: number[] = [];
    const engine = createStepDetectionEngine({
      onStep: (ev) => steps.push(ev.timestampMs),
    });

    // Simulate a no-gyro Android phone reporting finite (0, 0, 0) in ev.acceleration
    // while real footsteps appear in ev.accelerationIncludingGravity (gz = 9.81 + pulse)
    const stepCenters = [600, 1150, 1700, 2250, 2800];
    for (let t = 0; t <= 3200; t += 20) {
      let dynZ = 0;
      for (const c of stepCenters) {
        dynZ += pulseAt(t, c, 3.0);
      }
      engine.processSample({
        ax: 0,
        ay: 0,
        az: 0,
        gx: 0.05,
        gy: -0.1,
        gz: 9.81 + dynZ,
        timestampMs: t,
      });
    }

    assert.equal(
      steps.length,
      4,
      `Expected 4 steps after automatic fallback from all-zero linear acceleration, got ${steps.length}`
    );
    assert.equal(engine.getSnapshot().isWalking, true);
  });

  it("detects gentle chest-held vertical walking (~1.05 m/s^2 at 60 deg phone pitch) while rejecting strong lateral hand shake", () => {
    const verticalSteps: number[] = [];
    const engine = createStepDetectionEngine({
      onStep: (ev) => verticalSteps.push(ev.timestampMs),
    });

    // Phone held tilted at 60 deg pitch in front of chest:
    // Gravity unit vector in device frame: ĝ = (0, sin(60°)=0.866, cos(60°)=0.5), |g| = 9.81
    const gHatY = Math.sin((60 * Math.PI) / 180);
    const gHatZ = Math.cos((60 * Math.PI) / 180);
    const gxBase = 0;
    const gyBase = 9.81 * gHatY;
    const gzBase = 9.81 * gHatZ;

    // 1. First 2 seconds: strong 2.5 m/s^2 LATERAL hand-shake along device X axis (perpendicular to ĝ) -> MUST emit 0 steps!
    for (let t = 0; t <= 2000; t += 20) {
      const lateralShake = 2.5 * Math.sin((t / 1000) * 2 * Math.PI * 1.8);
      engine.processSample({
        ax: lateralShake,
        ay: 0,
        az: 0,
        gx: gxBase,
        gy: gyBase,
        gz: gzBase,
        timestampMs: t,
      });
    }
    assert.equal(
      verticalSteps.length,
      0,
      `Lateral shake perpendicular to gravity must emit 0 steps, got ${verticalSteps.length}`
    );

    // 2. Next 3.2 seconds: gentle chest-held walking along vertical ĝ (heel-strike peak ~1.05 m/s^2 filtered + flight trough -0.35 m/s^2)
    const stepCenters = [2600, 3150, 3700, 4250, 4800];
    for (let t = 2020; t <= 5200; t += 20) {
      let vertAcc = 0;
      for (const c of stepCenters) {
        vertAcc += pulseAt(t, c, 1.45, 160) - pulseAt(t, c + 220, 0.4, 180);
      }
      engine.processSample({
        ax: 0,
        ay: vertAcc * gHatY,
        az: vertAcc * gHatZ,
        gx: gxBase,
        gy: gyBase,
        gz: gzBase,
        timestampMs: t,
      });
    }

    assert.ok(
      verticalSteps.length >= 4,
      `Expected >= 4 confirmed chest-held vertical steps, got ${verticalSteps.length}`
    );
    assert.equal(engine.getSnapshot().isWalking, true);
  });
});
