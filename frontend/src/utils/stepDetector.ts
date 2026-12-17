// =============================================================================
// Progressive-Enhancement Step-Detection PDR Engine (DeviceMotionEvent)
// =============================================================================
// Pure, testable step-detection utility designed for hospital indoor / covered-
// walkway navigation. Strictly assistive: never throws, never blocks GPS, and
// silently degrades to "unsupported" or "denied" when motion sensors are absent.

/** Default pedestrian stride length along a locked hospital corridor (meters). */
export const STEP_LENGTH_DEFAULT_M = 0.65;

/** Minimum refractory period between step peaks (ms) — blocks hand tremor double-counts. */
export const STEP_REFRACTORY_MS = 320;

/** Filtered vertical acceleration peak threshold (m/s^2) tuned for chest-held walking. */
export const STEP_PEAK_THRESHOLD_MPS2 = 0.95;

/** Minimum peak-to-valley amplitude (m/s^2) required to reject flat vibration and tremors. */
export const STEP_PEAK_TO_VALLEY_MIN_MPS2 = 1.1;

/** Consecutive rhythmic peaks required before entering active walking state. */
export const STEP_CONFIRM_COUNT = 2;

/** Maximum interval (ms) between consecutive candidate peaks to confirm rhythmic walking. */
export const STEP_CONFIRM_WINDOW_MS = 1400;

/** Silence duration (ms) with no detected step before automatically marking walking as stopped. */
export const STEP_IDLE_TIMEOUT_MS = 1200;

/** First-order low-pass time constant (s) for separating gravity from accelerationIncludingGravity. */
export const GRAVITY_LP_TAU_S = 0.25;

/** First-order low-pass time constant (s) for smoothing high-frequency hand jitter (~3.2 Hz cutoff). */
export const SIGNAL_LP_TAU_S = 0.05;

/** Consecutive all-zero linear acceleration samples before falling back to accelerationIncludingGravity. */
export const ZERO_LINEAR_FALLBACK_SAMPLES = 10;

export type StepDetectorStatus = "active" | "unsupported" | "denied" | "idle";

export type MotionPermissionResult = "granted" | "denied" | "unsupported";

export interface MotionSampleInput {
  /** Linear acceleration without gravity (m/s^2), preferred when available. */
  ax?: number | null;
  ay?: number | null;
  az?: number | null;
  /** Raw acceleration including gravity (m/s^2), used as fallback with gravity filter. */
  gx?: number | null;
  gy?: number | null;
  gz?: number | null;
  /** Monotonic or epoch timestamp in milliseconds. */
  timestampMs: number;
}

export interface StepEvent {
  stepCount: number;
  timestampMs: number;
  stepLengthM: number;
  peakMagnitude: number;
}

export interface StepDetectorCallbacks {
  onStep?: (event: StepEvent) => void;
  onWalkingStateChange?: (isWalking: boolean) => void;
  onStatusChange?: (status: StepDetectorStatus) => void;
}

export interface StepDetectionConfig {
  stepLengthM?: number;
  refractoryMs?: number;
  peakThresholdMps2?: number;
  peakToValleyMinMps2?: number;
  confirmCount?: number;
  confirmWindowMs?: number;
  idleTimeoutMs?: number;
  gravityLpTauS?: number;
  signalLpTauS?: number;
}

export interface StepDetectionSnapshot {
  isWalking: boolean;
  stepCount: number;
  lastStepAtMs: number;
  filteredMagnitude: number;
}

export interface StepDetectionEngine {
  processSample: (sample: MotionSampleInput) => boolean;
  checkIdle: (nowMs: number) => boolean;
  reset: () => void;
  getSnapshot: () => StepDetectionSnapshot;
}

export interface DeviceMotionStepDetector {
  start: () => StepDetectorStatus;
  stop: () => void;
  reset: () => void;
  getStatus: () => StepDetectorStatus;
  getSnapshot: () => StepDetectionSnapshot;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Pure, deterministic step-detection engine with low-pass / high-pass filtering
 * and human walking cadence guardrails. Zero DOM dependencies for unit testing.
 */
export function createStepDetectionEngine(
  callbacks: StepDetectorCallbacks = {},
  config: StepDetectionConfig = {}
): StepDetectionEngine {
  const stepLengthM = config.stepLengthM ?? STEP_LENGTH_DEFAULT_M;
  const refractoryMs = config.refractoryMs ?? STEP_REFRACTORY_MS;
  const peakThresholdMps2 = config.peakThresholdMps2 ?? STEP_PEAK_THRESHOLD_MPS2;
  const peakToValleyMinMps2 =
    config.peakToValleyMinMps2 ?? STEP_PEAK_TO_VALLEY_MIN_MPS2;
  const confirmCount = Math.max(1, config.confirmCount ?? STEP_CONFIRM_COUNT);
  const confirmWindowMs = config.confirmWindowMs ?? STEP_CONFIRM_WINDOW_MS;
  const idleTimeoutMs = config.idleTimeoutMs ?? STEP_IDLE_TIMEOUT_MS;
  const gravityLpTauS = config.gravityLpTauS ?? GRAVITY_LP_TAU_S;
  const signalLpTauS = config.signalLpTauS ?? SIGNAL_LP_TAU_S;

  let gravityInitialized = false;
  let gravX = 0;
  let gravY = 0;
  let gravZ = 0;

  let signalInitialized = false;
  let filteredMag = 0;
  let prevFilteredMag = 0;
  let prevPrevFilteredMag = 0;
  let valleySinceLastPeak = 0;

  let lastSampleAtMs = 0;
  let prevSampleAtMs = 0;

  let isWalking = false;
  let stepCount = 0;
  let consecutiveCadenceSteps = 0;
  let lastPeakCandidateAtMs = 0;
  let lastConfirmedStepAtMs = 0;
  let consecutiveZeroLinearSamples = 0;
  let hasEverSeenNonZeroLinear = false;
  let ignoreLinearAcceleration = false;

  const reset = () => {
    const wasWalking = isWalking;
    gravityInitialized = false;
    gravX = 0;
    gravY = 0;
    gravZ = 0;
    signalInitialized = false;
    filteredMag = 0;
    prevFilteredMag = 0;
    prevPrevFilteredMag = 0;
    valleySinceLastPeak = 0;
    lastSampleAtMs = 0;
    prevSampleAtMs = 0;
    isWalking = false;
    stepCount = 0;
    consecutiveCadenceSteps = 0;
    lastPeakCandidateAtMs = 0;
    lastConfirmedStepAtMs = 0;
    consecutiveZeroLinearSamples = 0;
    hasEverSeenNonZeroLinear = false;
    ignoreLinearAcceleration = false;
    if (wasWalking) {
      callbacks.onWalkingStateChange?.(false);
    }
  };

  const checkIdle = (nowMs: number): boolean => {
    if (!Number.isFinite(nowMs)) return isWalking;

    if (
      isWalking &&
      lastConfirmedStepAtMs > 0 &&
      nowMs - lastConfirmedStepAtMs >= idleTimeoutMs
    ) {
      isWalking = false;
      consecutiveCadenceSteps = 0;
      callbacks.onWalkingStateChange?.(false);
      return false;
    }

    if (
      !isWalking &&
      consecutiveCadenceSteps > 0 &&
      lastPeakCandidateAtMs > 0 &&
      nowMs - lastPeakCandidateAtMs > confirmWindowMs
    ) {
      consecutiveCadenceSteps = 0;
    }

    return isWalking;
  };

  const processSample = (sample: MotionSampleInput): boolean => {
    const nowMs = sample.timestampMs;
    if (!Number.isFinite(nowMs)) return false;

    const dtSec =
      lastSampleAtMs > 0
        ? Math.max(0.005, Math.min(0.25, (nowMs - lastSampleAtMs) / 1000))
        : 1 / 60;

    // 1. Extract linear acceleration (prefer sensor-fused acceleration; fallback to gravity-filtered)
    const hasLinear =
      isFiniteNum(sample.ax) && isFiniteNum(sample.ay) && isFiniteNum(sample.az);
    const hasGravity =
      isFiniteNum(sample.gx) && isFiniteNum(sample.gy) && isFiniteNum(sample.gz);

    let lx = 0;
    let ly = 0;
    let lz = 0;

    let useLinear = hasLinear && !ignoreLinearAcceleration;
    if (useLinear) {
      const ax = sample.ax as number;
      const ay = sample.ay as number;
      const az = sample.az as number;
      const isZeroVector =
        Math.abs(ax) < 1e-6 && Math.abs(ay) < 1e-6 && Math.abs(az) < 1e-6;
      if (isZeroVector) {
        if (!hasEverSeenNonZeroLinear) {
          consecutiveZeroLinearSamples += 1;
          if (
            consecutiveZeroLinearSamples >= ZERO_LINEAR_FALLBACK_SAMPLES &&
            hasGravity
          ) {
            ignoreLinearAcceleration = true;
            useLinear = false;
          }
        }
      } else {
        hasEverSeenNonZeroLinear = true;
        consecutiveZeroLinearSamples = 0;
      }
    }

    // Always keep low-pass gravity vector updated whenever accelerationIncludingGravity is present
    // so vertical-axis projection (a · ĝ) works even when using sensor-fused ev.acceleration.
    if (hasGravity) {
      const gx = sample.gx as number;
      const gy = sample.gy as number;
      const gz = sample.gz as number;
      if (!gravityInitialized) {
        gravX = gx;
        gravY = gy;
        gravZ = gz;
        gravityInitialized = true;
      } else {
        const alphaG = 1 - Math.exp(-dtSec / gravityLpTauS);
        gravX += (gx - gravX) * alphaG;
        gravY += (gy - gravY) * alphaG;
        gravZ += (gz - gravZ) * alphaG;
      }
    }

    if (useLinear) {
      lx = sample.ax as number;
      ly = sample.ay as number;
      lz = sample.az as number;
    } else if (hasGravity) {
      // High-pass: isolate dynamic body motion from estimated gravity vector
      lx = (sample.gx as number) - gravX;
      ly = (sample.gy as number) - gravY;
      lz = (sample.gz as number) - gravZ;
    } else {
      checkIdle(nowMs);
      return false;
    }

    // 2. Vertical-axis projection (a · ĝ) when gravity vector is known (rejects lateral hand sway);
    //    gracefully falls back to 3D magnitude when only linear (ax, ay, az) is supplied.
    const gravNorm = gravityInitialized ? Math.hypot(gravX, gravY, gravZ) : 0;
    const rawSignal =
      gravNorm > 3.0
        ? (lx * gravX + ly * gravY + lz * gravZ) / gravNorm
        : Math.hypot(lx, ly, lz);
    const alphaS = 1 - Math.exp(-dtSec / signalLpTauS);

    if (!signalInitialized) {
      filteredMag = rawSignal;
      prevFilteredMag = rawSignal;
      prevPrevFilteredMag = rawSignal;
      valleySinceLastPeak = Math.min(0, rawSignal);
      signalInitialized = true;
      prevSampleAtMs = nowMs;
      lastSampleAtMs = nowMs;
      return false;
    }

    prevPrevFilteredMag = prevFilteredMag;
    prevFilteredMag = filteredMag;
    filteredMag += (rawSignal - filteredMag) * alphaS;
    if (filteredMag < valleySinceLastPeak) {
      valleySinceLastPeak = filteredMag;
    }

    const peakTimeMs = prevSampleAtMs || nowMs;
    prevSampleAtMs = nowMs;
    lastSampleAtMs = nowMs;

    // 3. Evaluate idle timeout before checking new peak
    checkIdle(nowMs);

    // 4. Local peak detection with peak-to-valley amplitude, refractory period & rhythmic cadence
    // On the very first step from standstill (no prior step trough yet), require amplitude >= peakThresholdMps2;
    // on all subsequent steps, enforce full peak-to-valley >= peakToValleyMinMps2 (1.1 m/s^2).
    const peakToValley = prevFilteredMag - valleySinceLastPeak;
    const requiredAmplitude =
      !isWalking && consecutiveCadenceSteps === 0
        ? peakThresholdMps2
        : peakToValleyMinMps2;
    const isLocalPeak =
      prevFilteredMag >= peakThresholdMps2 &&
      peakToValley >= requiredAmplitude &&
      prevFilteredMag > prevPrevFilteredMag &&
      prevFilteredMag >= filteredMag;

    if (!isLocalPeak) {
      return false;
    }

    if (
      lastPeakCandidateAtMs > 0 &&
      peakTimeMs - lastPeakCandidateAtMs < refractoryMs
    ) {
      return false;
    }

    // Reset valley tracker safely to <= 0 so the next step's peak-to-valley check starts cleanly
    valleySinceLastPeak = Math.min(0, filteredMag);

    let emittedStep = false;

    if (!isWalking) {
      if (
        lastPeakCandidateAtMs > 0 &&
        peakTimeMs - lastPeakCandidateAtMs <= confirmWindowMs
      ) {
        consecutiveCadenceSteps += 1;
        lastPeakCandidateAtMs = peakTimeMs;
        if (consecutiveCadenceSteps >= confirmCount) {
          isWalking = true;
          lastConfirmedStepAtMs = peakTimeMs;
          stepCount += 1;
          emittedStep = true;
          callbacks.onWalkingStateChange?.(true);
          callbacks.onStep?.({
            stepCount,
            timestampMs: peakTimeMs,
            stepLengthM,
            peakMagnitude: prevFilteredMag,
          });
        }
      } else {
        // First candidate peak (or expired window): wait for rhythmic 2nd step
        consecutiveCadenceSteps = 1;
        lastPeakCandidateAtMs = peakTimeMs;
      }
    } else {
      lastPeakCandidateAtMs = peakTimeMs;
      lastConfirmedStepAtMs = peakTimeMs;
      stepCount += 1;
      emittedStep = true;
      callbacks.onStep?.({
        stepCount,
        timestampMs: peakTimeMs,
        stepLengthM,
        peakMagnitude: prevFilteredMag,
      });
    }

    return emittedStep;
  };

  const getSnapshot = (): StepDetectionSnapshot => ({
    isWalking,
    stepCount,
    lastStepAtMs: lastConfirmedStepAtMs,
    filteredMagnitude: filteredMag,
  });

  return {
    processSample,
    checkIdle,
    reset,
    getSnapshot,
  };
}

type DeviceMotionEventWithPermission = typeof DeviceMotionEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

/**
 * Safely checks support and requests iOS 13+ DeviceMotionEvent permission
 * inside a user gesture. Never throws and never blocks navigation on failure.
 */
export async function requestMotionPermissionIfNeeded(): Promise<MotionPermissionResult> {
  if (typeof window === "undefined" || typeof window.DeviceMotionEvent === "undefined") {
    return "unsupported";
  }
  const MotionCtor = window.DeviceMotionEvent as DeviceMotionEventWithPermission;
  if (typeof MotionCtor.requestPermission === "function") {
    try {
      const res = await MotionCtor.requestPermission();
      return res === "granted" ? "granted" : "denied";
    } catch {
      return "denied";
    }
  }
  return "granted";
}

/**
 * Browser DeviceMotionEvent wrapper around the pure step-detection engine.
 * Silently falls back to "unsupported" or "denied" when sensors are unavailable.
 */
export function createDeviceMotionStepDetector(
  options: StepDetectorCallbacks & {
    config?: StepDetectionConfig;
    permissionState?: MotionPermissionResult;
  } = {}
): DeviceMotionStepDetector {
  const engine = createStepDetectionEngine(
    {
      onStep: options.onStep,
      onWalkingStateChange: options.onWalkingStateChange,
    },
    options.config
  );

  let status: StepDetectorStatus = "idle";
  let listening = false;
  let idleTimerId: number | null = null;

  const setStatus = (next: StepDetectorStatus) => {
    if (status !== next) {
      status = next;
      options.onStatusChange?.(next);
    }
  };

  const handleDeviceMotion = (ev: DeviceMotionEvent) => {
    const acc = ev.acceleration;
    const accG = ev.accelerationIncludingGravity;
    const timestampMs = Date.now();

    engine.processSample({
      ax: acc?.x ?? null,
      ay: acc?.y ?? null,
      az: acc?.z ?? null,
      gx: accG?.x ?? null,
      gy: accG?.y ?? null,
      gz: accG?.z ?? null,
      timestampMs,
    });
  };

  const start = (): StepDetectorStatus => {
    if (
      typeof window === "undefined" ||
      typeof window.DeviceMotionEvent === "undefined"
    ) {
      setStatus("unsupported");
      return status;
    }

    if (options.permissionState === "denied") {
      setStatus("denied");
      return status;
    }

    if (options.permissionState === "unsupported") {
      setStatus("unsupported");
      return status;
    }

    if (listening) {
      setStatus("active");
      return status;
    }

    try {
      window.addEventListener("devicemotion", handleDeviceMotion, true);
      listening = true;
      idleTimerId = window.setInterval(() => {
        engine.checkIdle(Date.now());
      }, 250);
      setStatus("active");
    } catch {
      listening = false;
      setStatus("unsupported");
    }

    return status;
  };

  const stop = () => {
    if (listening && typeof window !== "undefined") {
      window.removeEventListener("devicemotion", handleDeviceMotion, true);
      listening = false;
    }
    if (idleTimerId !== null && typeof window !== "undefined") {
      window.clearInterval(idleTimerId);
      idleTimerId = null;
    }
    engine.reset();
    if (status === "active") {
      setStatus("idle");
    }
  };

  const reset = () => {
    engine.reset();
  };

  return {
    start,
    stop,
    reset,
    getStatus: () => status,
    getSnapshot: () => engine.getSnapshot(),
  };
}
