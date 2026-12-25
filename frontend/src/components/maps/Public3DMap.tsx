"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import dynamic from "next/dynamic";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import * as maplibregl from "maplibre-gl";
import { mergeVisualRoads, visualRoadLayers, visualRoadLayerIds } from "@/lib/visualRoads";
import {
  Box,
  Building2,
  Compass,
  Eye,
  Globe,
  Info,
  Layers,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  Navigation,
  Orbit,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  X,
} from "lucide-react";
import {
  DEFAULT_MAP_LEGEND_ITEMS,
  type Category,
  type Department,
  type MapLegendItem,
  type MapNode,
  type PublicWalkwayEdge,
  type RouteResponse,
} from "@/lib/api";
import {
  build3DWalkingPersonMarkerHTML,
  buildTeardropPinMarkerHTML,
  calculateBearing,
  calculateDistanceMeters,
  createGeoJsonCircle,
  getTeardropPinMetrics,
  navigationCameraBearing,
  smoothPathWithFillets,
} from "@/lib/hospital";
import { buildPublicWalkwayFeatures, publicWalkwayPaint } from "@/utils/publicWalkways";
import { mergeBuildingFootprints } from "@/lib/building2dMerge";
import {
  BUILDING_OPACITY_BUCKETS,
  apply3DOverrides,
  bindMapNodesTo3DBuildings,
  type Building3DProps,
  type GeoJSONPolygonFeature,
  type Map3DOverridesPayload,
  type MapViewMode,
  type SakonHospital3DDataset,
} from "@/lib/hospital3d";
import {
  classifyBuildingLabelTier,
  computeBuildingLabelSortKey,
  formatMapBuildingLabel,
} from "@/lib/mapLabels";
import {
  computeCumulativeDistances,
  computePathAlignedHeading,
  straightCameraTarget,
  smoothCameraBearing,
  samplePointAndBearingAtDistance,
  type ActiveNavigationProgress,
} from "@/lib/navigation";
import ActiveNavigationOverlay from "@/components/ActiveNavigationOverlay";
import LanguageToggle from "@/components/LanguageToggle";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  type GpsSignalTier,
  type RouteLockState,
} from "@/utils/gpsFilter";
import {
  formatDistance,
  formatFloorCount,
  getBuildingName,
  getCategoryName,
  translateMultiline,
  translatePlaceName,
} from "@/lib/hospitalTranslations";

const Fallback2DNavigationMap = dynamic(
  () => import("./PublicNavigationMap"),
  { ssr: false }
);

function isWebGL2Available(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export interface LiveLockedRoutePose {
  routeLockState: RouteLockState;
  targetS: number | null;
  rawCoords: [number, number];
  displayCoords: [number, number];
  compassHeadingDeg: number | null;
  fallbackHeadingDeg?: number | null;
  sheltered?: boolean;
  closestPointOnRoute?: [number, number] | null;
  offPathDistanceM?: number;
  isStationary: boolean;
  estimatedSpeedMps?: number;
  followCamera?: boolean;
  accuracyMeters?: number | null;
  signalTier?: GpsSignalTier;
}

export interface Public3DMapLiveController {
  updateLivePose: (
    coords: [number, number],
    headingDeg: number,
    options?: {
      followCamera?: boolean;
      useJumpTo?: boolean;
      dtSec?: number;
      cameraBearing?: number;
      turnLeanDeg?: number;
      accuracyMeters?: number | null;
      signalTier?: GpsSignalTier;
      headingOnly?: boolean;
    }
  ) => void;
  updateLockedRouteTarget: (pose: LiveLockedRoutePose) => void;
  updateCompassHeading: (headingDeg: number, unstable?: boolean) => void;
  notifyPdrWalkingState: (state: {
    isWalking: boolean;
    hasConfirmedPdr: boolean;
  }) => void;
  setNextExitCenter: (coords: [number, number] | null) => void;
  focusOnStepPoint: (coords: [number, number], bearingDeg: number) => void;
  resetLiveGlide: () => void;
}

interface Public3DMapProps {
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
  buildings: MapNode[];
  walkwayEdges?: PublicWalkwayEdge[];
  categories?: Category[];
  mapLegendItems?: MapLegendItem[] | null;
  previewVersionId?: number | null;
  liveControllerRef?: MutableRefObject<Public3DMapLiveController | null>;
  displayOriginCoords: [number, number];
  rawOriginCoords: [number, number];
  userHeadingDeg: number;
  gpsStatus: "idle" | "locating" | "ready" | "fallback";
  showUserMarker?: boolean;
  gpsAccuracyMeters: number | null;
  gpsSignalTier?: GpsSignalTier;
  showWeakSignalPill?: boolean;
  showLowAccuracyStartGuard?: boolean;
  onDismissLowAccuracyStartGuard?: () => void;
  onChooseManualOrigin?: () => void;
  followUser: boolean;
  headingUpMode: boolean;
  locateTrigger: number;
  isSnappedToPath: boolean;
  routeLockState?: RouteLockState;
  closestPointOnPath?: [number, number] | null;
  offPathDistanceM?: number;
  onLiveDisplaySChange?: (displayS: number) => void;
  isAutoRerouting: boolean;
  autoRerouteError?: string | null;
  isOffline?: boolean;
  gpsUnavailableReason?: "permission_denied" | "unavailable" | null;
  isManualStepMode?: boolean;
  onEnableManualStepMode?: () => void;
  onExitManualStepMode?: () => void;
  onManualPrevStep?: () => void;
  onManualNextStep?: () => void;
  distanceToTargetMeters: number | null;
  focusedNode: MapNode | null;
  qrStartNode?: MapNode | null;
  qrFocusTrigger?: number;
  isAnnouncementBannerVisible?: boolean;
  mobileBottomSheetPeekPx?: number;
  mobileSheetDetent?: "peek" | "half" | "full";
  highlightedBuildingIds?: number[] | null;
  targetBuilding: MapNode | null;
  selectedTargetDepartment?: Department | null;
  onOpenArrivalGuide?: () => void;
  routeData: RouteResponse | null;
  isNavigating: boolean;
  isGuidedTourMode?: boolean;
  tourSpeed?: 1 | 2 | 3;
  totalStepsCount?: number;
  isPreviewingRoute?: boolean;
  onPreviewFinished?: () => void;
  navProgress: ActiveNavigationProgress | null;
  nearbyHint?: string | null;
  onChangeTourSpeed?: (speed: 1 | 2 | 3) => void;
  onTourPrevStep?: () => void;
  onTourNextStep?: () => void;
  onTourReplay?: () => void;
  onSwitchToRealNavigation?: () => void;
  voiceEnabled: boolean;
  isSimulatingWalk: boolean;
  recenterTrigger: number;
  openLegendTrigger?: number;
  mockGpsEnabled: boolean;
  isMockWalking: boolean;
  mockWalkProgress: number;
  hasLeftPanelOpen?: boolean;
  onSelectBuilding: (building: MapNode) => void;
  onLocateMe: () => void;
  onChangeFollowUser: (follow: boolean) => void;
  onToggleHeadingUp: () => void;
  onToggleVoice: () => void;
  onToggleSimulateWalk: () => void;
  onEndNavigation: () => void;
  onRecenterNavigation: () => void;
  onToggleMockGps: () => void;
  onMockMapClick: (lat: number, lng: number) => void;
  onToggleMockWalk: () => void;
  onChangeMockProgress: (progressPercent: number) => void;
  onResetMockWalk: () => void;
}

export type NavCameraView = "top" | "third_person";

const DEFAULT_3D_CENTER: [number, number] = [104.1581, 17.1633]; // [lng, lat]
const DEFAULT_3D_ZOOM = 15.5;
const DEFAULT_3D_PITCH = 50;
const QR_START_FOCUS_ZOOM = 18.5;
const CHASE_CAM_ZOOM_DESKTOP = 20.0;
const CHASE_CAM_ZOOM_MOBILE = 19.8;
const CHASE_ZOOM_MIN = 17.5;
const CHASE_ZOOM_MAX = 21.8;
const CHASE_LOOKAHEAD_METERS = 4;
const TOP_CAM_ZOOM_DESKTOP = 18.0;
const TOP_CAM_ZOOM_MOBILE = 17.8;
const TOP_ZOOM_MIN = 16.2;
const TOP_ZOOM_MAX = 19.8;
const TOP_CAM_PITCH_3D = 12;
const TOP_LOOKAHEAD_METERS = 2;
const CHASE_POS_DAMPING_SPEED = 9.0;
const CHASE_BEARING_DAMPING_SPEED = 4.2;
const CAMERA_COMPASS_DEADBAND_DEG = 2.8;
const CAMERA_COMPASS_SETTLE_DEG = 0.4;
const CAMERA_COMPASS_DAMPING_SPEED = 4.6;
const CHASE_PITCH_DAMPING_SPEED = 5.0;
const CHASE_ZOOM_DAMPING_SPEED = 7.0;
const LIVE_GLIDE_CATCHUP_RATE = 9.0; // ~0.33s to 95% convergence (snappier catch-up)
const COAST_MIN_SPEED_MPS = 0.45;
const COAST_TRIGGER_SILENCE_MS = 900;
const COAST_MAX_DURATION_S = 2.2;
const COAST_MAX_DISTANCE_M = 2.0;
const COAST_DECEL_TAU_S = 2.2;
const COAST_INITIAL_SPEED_CAP_MPS = 1.6;
const COAST_TURN_ANGLE_DEG = 35;
const COAST_TURN_BUFFER_M = 1.5;
const AVATAR_WORLD_SCALE_REF_ZOOM = 20.4;
const XRAY_CAMERA_PROXIMITY_M = 12;
const XRAY_LOOKAHEAD_M = 10;
const XRAY_THROTTLE_MS = 85;
const CUBIC_EASE_OUT = (t: number) => 1 - Math.pow(1 - t, 3);
const CUBIC_EASE_IN_OUT = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const DEFAULT_3D_BEARING = -18;

function getDefaultChaseZoom(): number {
  const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
  return isDesktop ? CHASE_CAM_ZOOM_DESKTOP : CHASE_CAM_ZOOM_MOBILE;
}

function clampChaseZoom(zoom: number): number {
  return Math.min(CHASE_ZOOM_MAX, Math.max(CHASE_ZOOM_MIN, zoom));
}

function getDefaultTopZoom(): number {
  const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
  return isDesktop ? TOP_CAM_ZOOM_DESKTOP : TOP_CAM_ZOOM_MOBILE;
}

function clampTopZoom(zoom: number): number {
  return Math.min(TOP_ZOOM_MAX, Math.max(TOP_ZOOM_MIN, zoom));
}

/**
 * Cinematic zoom-linked pitch curve for 3rd-person chase camera:
 * - At default street-level zoom (~19.8–20.0), pitch sits cleanly around ~58°–59°
 * - Zooming out (~18.0) raises smoothly toward a comfortable overview angle (47°)
 */
function getChasePitchForZoom(zoom: number): number {
  const t = Math.min(1, Math.max(0, (zoom - 18.0) / (21.0 - 18.0)));
  return 47 + (65 - 47) * t;
}

/**
 * Shared third-person chase-camera configuration so the 3D walking character
 * stays horizontally dead-center (50%) and slightly below vertical center (~60-65%),
 * maximizing visibility of upcoming turns and building entrances ahead.
 */
function getChaseCameraConfig(overrideZoom?: number): {
  zoom: number;
  pitch: number;
  padding: maplibregl.PaddingOptions;
} {
  const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
  const zoom = clampChaseZoom(
    typeof overrideZoom === "number" && Number.isFinite(overrideZoom)
      ? overrideZoom
      : getDefaultChaseZoom()
  );
  return {
    zoom,
    pitch: getChasePitchForZoom(zoom),
    padding: isDesktop
      ? { top: 170, bottom: 0, left: 0, right: 0 }
      : { top: 130, bottom: 70, left: 0, right: 0 },
  };
}

/**
 * Unified active navigation camera preset for both Top-Down Overview ("top")
 * and 3rd-Person Chase View ("third_person").
 */
function getActiveNavCameraConfig(
  view: NavCameraView,
  overrideZoom?: number,
  mapViewMode: MapViewMode = "3d"
): {
  zoom: number;
  pitch: number;
  padding: maplibregl.PaddingOptions;
  lookAheadMeters: number;
} {
  if (view === "top") {
    const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
    const zoom = clampTopZoom(
      typeof overrideZoom === "number" && Number.isFinite(overrideZoom)
        ? overrideZoom
        : getDefaultTopZoom()
    );
    return {
      zoom,
      pitch: mapViewMode === "3d" ? TOP_CAM_PITCH_3D : 0,
      padding: isDesktop
        ? { top: 110, bottom: 80, left: 0, right: 0 }
        : { top: 110, bottom: 95, left: 0, right: 0 },
      lookAheadMeters: TOP_LOOKAHEAD_METERS,
    };
  }
  const chase = getChaseCameraConfig(overrideZoom);
  return {
    ...chase,
    lookAheadMeters: CHASE_LOOKAHEAD_METERS,
  };
}

/**
 * Offsets a [lat, lng] coordinate forward along `bearingDeg` by `distanceM` meters
 * so the chase camera smoothly anticipates upcoming turns ahead of the character.
 */
function offsetCoordsAlongBearing(
  coords: [number, number],
  bearingDeg: number,
  distanceM: number
): [number, number] {
  if (!Number.isFinite(distanceM) || distanceM === 0) return coords;
  const rad = (bearingDeg * Math.PI) / 180;
  const latRad = (coords[0] * Math.PI) / 180;
  const metersPerDegLat = 111320;
  const metersPerDegLng = Math.max(1e-6, 111320 * Math.cos(latRad));
  const dLat = (distanceM * Math.cos(rad)) / metersPerDegLat;
  const dLng = (distanceM * Math.sin(rad)) / metersPerDegLng;
  return [coords[0] + dLat, coords[1] + dLng];
}

interface XRayBuildingPoly {
  key: string;
  ring: [number, number][];
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
}

function pointInRing2D(
  lng: number,
  lat: number,
  ring: [number, number][]
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distPointToSegmentMeters(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  metersPerDegLng: number
): number {
  const abx = (bx - ax) * metersPerDegLng;
  const aby = (by - ay) * 111320;
  const apx = (px - ax) * metersPerDegLng;
  const apy = (py - ay) * 111320;
  const abLenSq = abx * abx + aby * aby;
  const t =
    abLenSq > 1e-9
      ? Math.max(0, Math.min(1, (apx * abx + apy * aby) / abLenSq))
      : 0;
  const cx = abx * t;
  const cy = aby * t;
  return Math.hypot(apx - cx, apy - cy);
}

function segmentsIntersect2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(ax, ay, bx, by, cx, cy);
  const d2 = ccw(ax, ay, bx, by, dx, dy);
  const d3 = ccw(cx, cy, dx, dy, ax, ay);
  const d4 = ccw(cx, cy, dx, dy, bx, by);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  const onSeg = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    Math.min(px, rx) - 1e-12 <= qx &&
    qx <= Math.max(px, rx) + 1e-12 &&
    Math.min(py, ry) - 1e-12 <= qy &&
    qy <= Math.max(py, ry) + 1e-12;
  if (Math.abs(d1) < 1e-14 && onSeg(ax, ay, cx, cy, bx, by)) return true;
  if (Math.abs(d2) < 1e-14 && onSeg(ax, ay, dx, dy, bx, by)) return true;
  if (Math.abs(d3) < 1e-14 && onSeg(cx, cy, ax, ay, dx, dy)) return true;
  if (Math.abs(d4) < 1e-14 && onSeg(cx, cy, bx, by, dx, dy)) return true;
  return false;
}

function segmentIntersectsRing2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  ring: [number, number][]
): boolean {
  for (let i = 0; i < ring.length - 1; i++) {
    const p1 = ring[i];
    const p2 = ring[i + 1];
    if (segmentsIntersect2D(ax, ay, bx, by, p1[0], p1[1], p2[0], p2[1])) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the MapLibre 3D camera's ground-projected [lng, lat] using FreeCameraOptions,
 * with a geometric fallback derived from center, bearing, pitch, and zoom.
 */
function getCameraGroundLngLat(map: maplibregl.Map): [number, number] {
  try {
    const mapWithFreeCam = map as unknown as {
      getFreeCameraOptions?: () => {
        position?: { toLngLat?: () => { lng: number; lat: number } };
      };
    };
    const pos = mapWithFreeCam.getFreeCameraOptions?.()?.position?.toLngLat?.();
    if (pos && Number.isFinite(pos.lng) && Number.isFinite(pos.lat)) {
      return [pos.lng, pos.lat];
    }
  } catch {
    // Fall back to exact MapLibre perspective projection below
  }
  const center = map.getCenter();
  const bearing = map.getBearing();
  const pitchRad = (Math.max(1, map.getPitch()) * Math.PI) / 180;
  const zoom = map.getZoom();
  const canvasHeight = map.getCanvas()?.clientHeight || 720;
  const worldSize = 512 * Math.pow(2, zoom);
  const metersPerPixel =
    (40075016.686 * Math.cos((center.lat * Math.PI) / 180)) / worldSize;
  const cameraToCenterM = 1.5 * canvasHeight * metersPerPixel;
  const groundDistM = Math.min(220, Math.max(8, cameraToCenterM * Math.sin(pitchRad)));
  const behind = offsetCoordsAlongBearing(
    [center.lat, center.lng],
    bearing + 180,
    groundDistM
  );
  return [behind[1], behind[0]];
}

/**
 * Exact 2D geometric X-Ray occlusion test: marks any 3D building polygon whose footprint
 * (a) contains or is within 12m of the camera ground position,
 * (b) intersects the camera -> character or camera -> look-ahead line-of-sight ray, or
 * (c) contains the character coordinate.
 */
function computeOccludingBuildingKeys(
  map: maplibregl.Map,
  polys: XRayBuildingPoly[],
  targetLatLng: [number, number],
  headingDeg: number
): string[] {
  if (polys.length === 0 || map.getPitch() <= 15) return [];

  const cam = getCameraGroundLngLat(map);
  const charLng = targetLatLng[1];
  const charLat = targetLatLng[0];
  const lookAheadLatLng = offsetCoordsAlongBearing(
    targetLatLng,
    headingDeg,
    XRAY_LOOKAHEAD_M
  );
  const lookLng = lookAheadLatLng[1];
  const lookLat = lookAheadLatLng[0];

  const metersPerDegLng = Math.max(
    1e-6,
    111320 * Math.cos((charLat * Math.PI) / 180)
  );
  const latPadDeg = XRAY_CAMERA_PROXIMITY_M / 111320;
  const lngPadDeg = XRAY_CAMERA_PROXIMITY_M / metersPerDegLng;

  const queryMinLng = Math.min(cam[0], charLng, lookLng) - lngPadDeg;
  const queryMaxLng = Math.max(cam[0], charLng, lookLng) + lngPadDeg;
  const queryMinLat = Math.min(cam[1], charLat, lookLat) - latPadDeg;
  const queryMaxLat = Math.max(cam[1], charLat, lookLat) + latPadDeg;

  const occluding: string[] = [];

  for (let i = 0; i < polys.length; i++) {
    const poly = polys[i];
    if (
      poly.maxLng < queryMinLng ||
      poly.minLng > queryMaxLng ||
      poly.maxLat < queryMinLat ||
      poly.minLat > queryMaxLat
    ) {
      continue;
    }

    const ring = poly.ring;
    if (ring.length < 4) continue;

    // (a) Camera inside building or within 12m of its walls
    let hit = false;
    if (
      cam[0] >= poly.minLng - lngPadDeg &&
      cam[0] <= poly.maxLng + lngPadDeg &&
      cam[1] >= poly.minLat - latPadDeg &&
      cam[1] <= poly.maxLat + latPadDeg
    ) {
      if (pointInRing2D(cam[0], cam[1], ring)) {
        hit = true;
      } else {
        for (let e = 0; e < ring.length - 1; e++) {
          if (
            distPointToSegmentMeters(
              cam[0],
              cam[1],
              ring[e][0],
              ring[e][1],
              ring[e + 1][0],
              ring[e + 1][1],
              metersPerDegLng
            ) <= XRAY_CAMERA_PROXIMITY_M
          ) {
            hit = true;
            break;
          }
        }
      }
    }

    // (b) 2D line-of-sight raycast: camera -> character OR camera -> 10m look-ahead
    if (!hit) {
      if (
        segmentIntersectsRing2D(cam[0], cam[1], charLng, charLat, ring) ||
        segmentIntersectsRing2D(cam[0], cam[1], lookLng, lookLat, ring)
      ) {
        hit = true;
      }
    }

    // (c) Character inside/under building footprint
    if (
      !hit &&
      charLng >= poly.minLng &&
      charLng <= poly.maxLng &&
      charLat >= poly.minLat &&
      charLat <= poly.maxLat &&
      pointInRing2D(charLng, charLat, ring)
    ) {
      hit = true;
    }

    if (hit) {
      occluding.push(poly.key);
    }
  }

  return occluding;
}

/** Interpolates a [lat, lng] coordinate along a polyline at exact distance `distM` meters. */
function samplePointAtDistance(
  path: [number, number][],
  cum: number[],
  distM: number
): [number, number] {
  if (path.length === 0) return [17.1633, 104.1581];
  if (path.length === 1 || distM <= 0) return path[0];
  const total = cum[cum.length - 1] || 0;
  if (distM >= total) return path[path.length - 1];

  for (let i = 0; i < cum.length - 1; i++) {
    const segStart = cum[i];
    const segEnd = cum[i + 1];
    if (distM <= segEnd) {
      const span = segEnd - segStart;
      const frac = span > 1e-6 ? (distM - segStart) / span : 0;
      return [
        path[i][0] + (path[i + 1][0] - path[i][0]) * frac,
        path[i][1] + (path[i + 1][1] - path[i][1]) * frac,
      ];
    }
  }
  return path[path.length - 1];
}

const WORLD_OUTER_RING: [number, number][] = [
  [-180, -85],
  [180, -85],
  [180, 85],
  [-180, 85],
  [-180, -85],
];

const PUBLIC_OPACITY_BUCKET_LAYER_IDS = BUILDING_OPACITY_BUCKETS.map(
  (b) => `buildings-3d-op-${b}`
);

const CAMPUS_SURFACE_LAYERS = [
  "campus-ground",
  "greens-fill",
  "greens-outline",
  "water-fill",
  "water-outline",
  "parking-fill",
  "parking-outline",
  ...visualRoadLayerIds,
];

const STREET_ONLY_LAYERS = [
  "street-walkways",
  "street-walkways-outline",
  "street-trees",
  "street-buildings",
  "street-outline",
];

const VECTOR_3D_ONLY_LAYERS = [
  "buildings-shadow",
  "trees-3d",
  "walkways-3d",
  "buildings-3d",
  ...PUBLIC_OPACITY_BUCKET_LAYER_IDS,
  "buildings-3d-translucent",
];

// Verified free CORS-enabled Thai PBF glyphs (Noto Sans Regular / Bold with Thai 0E00-0E7F)
const MAPLIBRE_THAI_GLYPHS_URL =
  "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const USER_LOCATION_SOURCE_ID = "userLocation";
const USER_LOCATION_CONE_LAYER_ID = "user-location-cone";
const USER_LOCATION_CHEVRON_LAYER_ID = "user-location-chevron";
const USER_CONE_LIVE_IMG = "user-heading-cone-live";
const USER_CONE_MOCK_IMG = "user-heading-cone-mock";
const USER_CHEVRON_LIVE_IMG = "user-chevron-live";
const USER_CHEVRON_MOCK_IMG = "user-chevron-mock";
const USER_HEADING_DEADBAND_DEG = 2.0;
const USER_HEADING_SMOOTH_SPEED = 11.0;

function normalizeAngleDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function shortestAngleDiffDeg(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function createUserHeadingConeImageData(isMock: boolean): ImageData | null {
  if (typeof document === "undefined") return null;
  const size = 160; // 80x80 CSS px at pixelRatio: 2
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const cx = size / 2;
  const cy = size / 2;
  const coneRadius = 74;
  const [r, g, b] = isMock ? [245, 158, 11] : [20, 184, 166];

  ctx.clearRect(0, 0, size, size);

  // Soft forward vision beam cone pointing North (up = -PI/2)
  const startAngle = (-90 - 36) * (Math.PI / 180);
  const endAngle = (-90 + 36) * (Math.PI / 180);
  const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, coneRadius);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.64)`);
  grad.addColorStop(0.65, `rgba(${r}, ${g}, ${b}, 0.26)`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, coneRadius, startAngle, endAngle);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle ground anchor glow around user position
  const haloGrad = ctx.createRadialGradient(cx, cy, 6, cx, cy, 30);
  haloGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.28)`);
  haloGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.beginPath();
  ctx.arc(cx, cy, 30, 0, Math.PI * 2);
  ctx.fillStyle = haloGrad;
  ctx.fill();

  return ctx.getImageData(0, 0, size, size);
}

function createUserChevronImageData(isMock: boolean): ImageData | null {
  if (typeof document === "undefined") return null;
  const size = 112; // 56x56 CSS px at pixelRatio: 2
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const cx = size / 2;
  const cy = size / 2;
  const mainColor = isMock ? "#D97706" : "#0F766E";
  const [r, g, b] = isMock ? [245, 158, 11] : [20, 184, 166];

  ctx.clearRect(0, 0, size, size);

  // Ground contrast puck ring so chevron stays crisp and readable even at steep 3D pitch
  ctx.beginPath();
  ctx.arc(cx, cy, 30, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.22)`;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
  ctx.stroke();

  // Pre-baked centered ambient shadow (symmetric across all 360° map-plane rotations)
  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.36)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  // Crisp directional navigation chevron pointing North (0 deg), centered on (cx, cy)
  ctx.beginPath();
  ctx.moveTo(cx, 18);
  ctx.lineTo(80, 76);
  ctx.lineTo(cx, 63);
  ctx.lineTo(32, 76);
  ctx.closePath();

  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.fillStyle = mainColor;
  ctx.fill();
  ctx.restore();

  // Crisp white center anchor dot locked to exact [lng, lat]
  ctx.beginPath();
  ctx.arc(cx, cy, 4.8, 0, Math.PI * 2);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();

  return ctx.getImageData(0, 0, size, size);
}

function registerUserLocationImages(map: maplibregl.Map): void {
  const entries: Array<{ id: string; build: () => ImageData | null }> = [
    { id: USER_CONE_LIVE_IMG, build: () => createUserHeadingConeImageData(false) },
    { id: USER_CONE_MOCK_IMG, build: () => createUserHeadingConeImageData(true) },
    { id: USER_CHEVRON_LIVE_IMG, build: () => createUserChevronImageData(false) },
    { id: USER_CHEVRON_MOCK_IMG, build: () => createUserChevronImageData(true) },
  ];
  for (const entry of entries) {
    if (map.hasImage(entry.id)) continue;
    const img = entry.build();
    if (!img) continue;
    try {
      map.addImage(entry.id, img, { pixelRatio: 2 });
    } catch {
      // Ignore if image was concurrently added or style not ready yet
    }
  }
}

function registerRouteArrowImage(map: maplibregl.Map): void {
  if (typeof document === "undefined" || map.hasImage("route-arrow")) return;
  const size = 28;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, size, size);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(15, 23, 42, 0.28)";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(8, 6);
  ctx.lineTo(20, 14);
  ctx.lineTo(8, 22);
  ctx.stroke();
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 3.6;
  ctx.beginPath();
  ctx.moveTo(8, 6);
  ctx.lineTo(20, 14);
  ctx.lineTo(8, 22);
  ctx.stroke();
  const imageData = ctx.getImageData(0, 0, size, size);
  try {
    map.addImage("route-arrow", imageData, { pixelRatio: 2 });
  } catch {
    // Ignore if image was concurrently added or style not ready yet
  }
}

const CATEGORY_LABEL_TH: Record<string, string> = {
  er: "อุบัติเหตุฉุกเฉิน / ผู้ป่วยนอก",
  opd: "ผู้ป่วยนอก (OPD)",
  specialty: "ศูนย์เฉพาะทาง / หอผู้ป่วยใน",
  diagnostic: "ตรวจวินิจฉัย / รังสี / MRI / กายภาพ",
  maternal_child: "ตึกร่มเย็น / เด็ก / สูติ-นรีเวช",
  support: "อาคารบริการและสนับสนุน",
};

const CATEGORY_LABEL_EN: Record<string, string> = {
  er: "Emergency / Outpatient",
  opd: "Outpatient (OPD)",
  specialty: "Specialty Center / Inpatient Wards",
  diagnostic: "Diagnostics / Radiology / MRI / Rehab",
  maternal_child: "Romyen Building / Pediatrics / OB-GYN",
  support: "Service & Support Building",
};

const INDOOR_NODE_TYPE_LABEL: Record<string, string> = {
  building_entrance: "ทางเข้าอาคาร",
  indoor_walkway: "ทางเดิน",
  elevator: "ลิฟต์",
  stairs: "บันได",
  building: "จุดหมาย",
};

const INDOOR_NODE_TYPE_LABEL_EN: Record<string, string> = {
  building_entrance: "Entrance",
  indoor_walkway: "Walkway",
  elevator: "Elevator",
  stairs: "Stairs",
  building: "Destination",
};

const BUILDING_INTERACTIVE_LAYERS = [
  "buildings-3d",
  ...PUBLIC_OPACITY_BUCKET_LAYER_IDS,
  "buildings-3d-translucent",
  "buildings-2d-fill",
  "street-buildings",
];

let cachedDataset: SakonHospital3DDataset | null = null;
let cachedDatasetPromise: Promise<SakonHospital3DDataset> | null = null;

function loadSakonHospital3DDataset(): Promise<SakonHospital3DDataset> {
  if (cachedDataset) return Promise.resolve(cachedDataset);
  if (!cachedDatasetPromise) {
    cachedDatasetPromise = fetch("/data/sakon-hospital-3d.json")
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Map data request failed: ${res.status}`);
        }
        return res.json() as Promise<SakonHospital3DDataset>;
      })
      .then((data) => {
        cachedDataset = data;
        return data;
      })
      .catch((error: unknown) => {
        cachedDatasetPromise = null;
        throw error;
      });
  }
  return cachedDatasetPromise;
}

function Public3DMap({
  mapViewMode,
  onChangeMapViewMode,
  buildings,
  walkwayEdges = [],
  categories = [],
  mapLegendItems = null,
  previewVersionId = null,
  liveControllerRef,
  displayOriginCoords,
  rawOriginCoords,
  userHeadingDeg,
  gpsStatus,
  showUserMarker = true,
  gpsAccuracyMeters,
  gpsSignalTier = "good",
  showWeakSignalPill = false,
  showLowAccuracyStartGuard = false,
  onDismissLowAccuracyStartGuard,
  onChooseManualOrigin,
  followUser,
  headingUpMode,
  locateTrigger,
  isSnappedToPath,
  routeLockState = "OFF_PATH",
  closestPointOnPath = null,
  offPathDistanceM = 0,
  onLiveDisplaySChange,
  isAutoRerouting,
  autoRerouteError = null,
  isOffline = false,
  gpsUnavailableReason = null,
  isManualStepMode = false,
  onEnableManualStepMode,
  onExitManualStepMode,
  onManualPrevStep,
  onManualNextStep,
  distanceToTargetMeters,
  focusedNode,
  qrStartNode = null,
  qrFocusTrigger = 0,
  isAnnouncementBannerVisible = false,
  mobileBottomSheetPeekPx = 88,
  mobileSheetDetent = "peek",
  highlightedBuildingIds = null,
  targetBuilding,
  selectedTargetDepartment = null,
  onOpenArrivalGuide,
  routeData,
  isNavigating,
  isGuidedTourMode = false,
  tourSpeed = 1,
  totalStepsCount = 0,
  isPreviewingRoute = false,
  onPreviewFinished,
  navProgress,
  nearbyHint = null,
  onChangeTourSpeed,
  onTourPrevStep,
  onTourNextStep,
  onTourReplay,
  onSwitchToRealNavigation,
  voiceEnabled,
  isSimulatingWalk,
  recenterTrigger,
  openLegendTrigger = 0,
  mockGpsEnabled,
  isMockWalking,
  mockWalkProgress,
  hasLeftPanelOpen = false,
  onSelectBuilding,
  onLocateMe,
  onChangeFollowUser,
  onToggleHeadingUp,
  onToggleVoice,
  onToggleSimulateWalk,
  onEndNavigation,
  onRecenterNavigation,
  onToggleMockGps,
  onMockMapClick,
  onToggleMockWalk,
  onChangeMockProgress,
  onResetMockWalk,
}: Public3DMapProps) {
  const { lang, t, translationVersion } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const rawGhostMarkerRef = useRef<maplibregl.Marker | null>(null);
  const targetMarkerRef = useRef<maplibregl.Marker | null>(null);
  const focusedMarkerRef = useRef<maplibregl.Marker | null>(null);
  const nextTurnMarkerRef = useRef<maplibregl.Marker | null>(null);
  const nextTurnCacheKeyRef = useRef<string>("");
  const lastGhostKeyRef = useRef<string>("__init__");
  const xrayPolygonsRef = useRef<XRayBuildingPoly[]>([]);
  const displayOriginCoordsRef = useRef<[number, number]>(displayOriginCoords);
  const userHeadingDegRef = useRef<number>(userHeadingDeg);
  const justFinishedPreviewRef = useRef<boolean>(false);
  const focusedQrStartNodeIdRef = useRef<number | null>(null);
  const userInteractedSinceQrFocusRef = useRef<boolean>(false);
  const prevAnnouncementVisibleForQrRef = useRef<boolean | null>(null);

  const [dataset, setDataset] = useState<SakonHospital3DDataset | null>(
    cachedDataset
  );
  const [datasetError, setDatasetError] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [webglContextLost, setWebglContextLost] = useState(false);
  const [webglLostTooLong, setWebglLostTooLong] = useState(false);
  const [webglRestoreTick, setWebglRestoreTick] = useState(0);
  const webglLostTimerRef = useRef<number | null>(null);
  const ensureLiveGlideRunningRef = useRef<(() => void) | null>(null);
  const ensureCompassCameraRunningRef = useRef<
    ((targetBearingDeg: number) => void) | null
  >(null);
  const wasLiveGlideActiveBeforeLossRef = useRef<boolean>(false);
  const wasCompassLoopActiveBeforeLossRef = useRef<boolean>(false);
  const [overrides3D, setOverrides3D] = useState<Map3DOverridesPayload | null>(
    null
  );
  const [mapReady, setMapReady] = useState(false);
  const [orbitMode, setOrbitMode] = useState(false);
  const [isRotated, setIsRotated] = useState(false);
  const [forceTranslucent, setForceTranslucent] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [navCameraView, setNavCameraView] = useState<NavCameraView>("top");

  const hasActiveRoute = Boolean(
    routeData && Array.isArray(routeData.path) && routeData.path.length >= 2
  );

  const visibleLegendItems = useMemo(() => {
    const source =
      mapLegendItems == null ? DEFAULT_MAP_LEGEND_ITEMS : mapLegendItems;
    return [...source]
      .filter((item) => item.is_visible)
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  }, [mapLegendItems]);

  const hasLegendContent = visibleLegendItems.length > 0 || hasActiveRoute;

  useEffect(() => {
    if (!hasLegendContent) {
      setLegendOpen(false);
    }
  }, [hasLegendContent]);

  useEffect(() => {
    if (openLegendTrigger > 0 && hasLegendContent) {
      setLegendOpen(true);
      setControlsOpen(false);
    }
  }, [openLegendTrigger, hasLegendContent]);
  const [indoorBuildingId, setIndoorBuildingId] = useState<number | null>(null);
  const [indoorFloor, setIndoorFloor] = useState<string | null>(null);
  const [selectedCampusInfo, setSelectedCampusInfo] =
    useState<Building3DProps | null>(null);

  const indoorBuildingRoutes = useMemo(() => {
    const groups = new Map<number, NonNullable<RouteResponse["route_nodes"]>>();
    for (const node of routeData?.route_nodes ?? []) {
      if (!node.building_node_id) continue;
      const group = groups.get(node.building_node_id) ?? [];
      group.push(node);
      groups.set(node.building_node_id, group);
    }
    return Array.from(groups.entries())
      .filter(([, groupNodes]) =>
        // Only activate the indoor floor-picker when the route traverses actual indoor nodes
        // or specifies a floor — never for a standalone outdoor Orange building_entrance arrival dot.
        groupNodes.some(
          (n) =>
            n.node_type === "indoor_walkway" ||
            n.node_type === "elevator" ||
            n.node_type === "stairs" ||
            n.floor.trim() !== ""
        )
      )
      .map(([buildingId, nodes]) => ({
        buildingId,
        nodes,
        building: buildings.find((building) => building.id === buildingId),
        floors: Array.from(new Set(nodes.map((node) => node.floor.trim()))),
      }));
  }, [routeData?.route_nodes, buildings]);

  const selectedIndoorBuildingId = indoorBuildingRoutes.some(
    (route) => route.buildingId === indoorBuildingId
  )
    ? indoorBuildingId
    : null;
  const activeIndoorRoute = indoorBuildingRoutes.find(
    (route) => route.buildingId === selectedIndoorBuildingId
  );
  const activeIndoorFloor =
    activeIndoorRoute?.floors.find((floor) => floor === indoorFloor) ??
    activeIndoorRoute?.floors[0] ??
    null;
  const activeIndoorPath = useMemo(
    () =>
      activeIndoorRoute?.nodes
        .filter((node) => node.floor.trim() === activeIndoorFloor)
        .map((node) => [node.lat, node.lng] as [number, number]) ?? [],
    [activeIndoorRoute, activeIndoorFloor]
  );

  const controlsPopoverRef = useRef<HTMLDivElement | null>(null);
  const legendPopoverRef = useRef<HTMLDivElement | null>(null);

  // Close floating popovers when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        controlsPopoverRef.current &&
        !controlsPopoverRef.current.contains(target)
      ) {
        setControlsOpen(false);
      }
      if (
        legendPopoverRef.current &&
        !legendPopoverRef.current.contains(target)
      ) {
        setLegendOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, []);

  // Refs for stable event callbacks without recreating WebGL context
  const mockGpsRef = useRef(mockGpsEnabled);
  const onMockMapClickRef = useRef(onMockMapClick);
  const onSelectBuildingRef = useRef(onSelectBuilding);
  const onChangeFollowUserRef = useRef(onChangeFollowUser);
  const onPreviewFinishedRef = useRef(onPreviewFinished);
  const isNavigatingRef = useRef(isNavigating);
  const isGuidedTourModeRef = useRef(isGuidedTourMode);
  const isPreviewingRouteRef = useRef(isPreviewingRoute);
  const followUserRef = useRef(followUser);
  const headingUpModeRef = useRef(headingUpMode);
  const isSimulatingWalkRef = useRef(isSimulatingWalk);
  const navCameraViewRef = useRef<NavCameraView>(navCameraView);
  const chaseZoomRef = useRef<number>(getDefaultChaseZoom());
  const topZoomRef = useRef<number>(getDefaultTopZoom());
  const avatarGroundMarkerRef = useRef<maplibregl.Marker | null>(null);
  const activeOpacityBucketsRef = useRef<Set<number>>(new Set());
  const forceTranslucentRef = useRef(forceTranslucent);
  const mapViewModeRef = useRef(mapViewMode);
  const hoverSourceRef = useRef("buildings");
  const hoveredIdRef = useRef<string | number | null>(null);
  const hoveredIdsRef = useRef<(string | number)[]>([]);
  const groupFeatureIdsRef = useRef<Map<string, (string | number)[]>>(new Map());
  const lastHoverMoveAtRef = useRef<number>(0);
  const lastNavCameraAtRef = useRef<number>(0);
  const lastRotateStateAtRef = useRef<number>(0);
  const lastGhostPointRef = useRef<[number, number] | null>(null);
  const lastGhostCheckAtRef = useRef<number>(0);
  const hasTranslucentBuildingsRef = useRef<boolean>(false);
  const accHasDataRef = useRef<boolean>(false);
  const tetherHasDataRef = useRef<boolean>(false);
  const connectorHasDataRef = useRef<boolean>(false);
  const compassIconRef = useRef<SVGSVGElement | null>(null);
  const nodeByFeatureIdRef = useRef<Map<string, MapNode>>(new Map());

  useEffect(() => {
    onPreviewFinishedRef.current = onPreviewFinished;
  }, [onPreviewFinished]);

  useEffect(() => {
    isPreviewingRouteRef.current = isPreviewingRoute;
  }, [isPreviewingRoute]);

  useEffect(() => {
    isGuidedTourModeRef.current = isGuidedTourMode;
  }, [isGuidedTourMode]);

  useEffect(() => {
    followUserRef.current = followUser;
  }, [followUser]);

  useEffect(() => {
    headingUpModeRef.current = headingUpMode;
  }, [headingUpMode]);

  useEffect(() => {
    isSimulatingWalkRef.current = isSimulatingWalk;
  }, [isSimulatingWalk]);

  useEffect(() => {
    navCameraViewRef.current = navCameraView;
  }, [navCameraView]);

  useEffect(() => {
    mapViewModeRef.current = mapViewMode;
  }, [mapViewMode]);

  /**
   * Scales the 3D walking character strictly in world proportion to map zoom
   * via direct DOM transform on `.walking-person-scale-root` (zero React setState).
   */
  const updateCharacterWorldScale = useCallback(
    (zoom: number, turnLeanDeg?: number) => {
      const markerEl = userMarkerRef.current?.getElement();
      if (!markerEl || markerEl.dataset.markerKind !== "avatar3d") return;
      const scale = Math.min(
        1.45,
        Math.max(0.22, Math.pow(2, zoom - AVATAR_WORLD_SCALE_REF_ZOOM))
      );
      const scaleRoot = markerEl.querySelector<HTMLElement>(
        ".walking-person-scale-root"
      );
      if (scaleRoot) {
        scaleRoot.style.transform = `scale(${scale.toFixed(4)})`;
      }
      if (typeof turnLeanDeg === "number" && Number.isFinite(turnLeanDeg)) {
        const leanRoot = markerEl.querySelector<HTMLElement>(
          ".walking-person-lean-root"
        );
        if (leanRoot) {
          const clampedLean = Math.max(-10, Math.min(10, turnLeanDeg));
          leanRoot.style.transform = `rotate(${clampedLean.toFixed(2)}deg)`;
        }
      }
    },
    []
  );

  const updateCharacterWorldScaleRef = useRef(updateCharacterWorldScale);
  useEffect(() => {
    updateCharacterWorldScaleRef.current = updateCharacterWorldScale;
  }, [updateCharacterWorldScale]);

  // Lightweight GPU-composited ground halo marker under 3D walking avatar (zero 60fps GeoJSON setData churn)
  const syncAvatarGroundHalo = useCallback(
    (map: maplibregl.Map, coords: [number, number] | null) => {
      if (coords) {
        if (!avatarGroundMarkerRef.current) {
          const haloEl = document.createElement("div");
          haloEl.className = "pointer-events-none";
          haloEl.innerHTML =
            '<div style="width:28px;height:28px;border-radius:9999px;background:radial-gradient(circle, rgba(20,184,166,0.34) 0%, rgba(15,118,110,0.14) 60%, rgba(15,118,110,0) 100%);border:1.5px solid rgba(255,255,255,0.85);will-change:transform,opacity;"></div>';
          avatarGroundMarkerRef.current = new maplibregl.Marker({
            element: haloEl,
            anchor: "center",
            pitchAlignment: "map",
            rotationAlignment: "map",
          })
            .setLngLat([coords[1], coords[0]])
            .addTo(map);
        } else {
          avatarGroundMarkerRef.current.setLngLat([coords[1], coords[0]]);
        }
      } else if (avatarGroundMarkerRef.current) {
        avatarGroundMarkerRef.current.remove();
        avatarGroundMarkerRef.current = null;
      }
    },
    []
  );

  useEffect(() => {
    displayOriginCoordsRef.current = displayOriginCoords;
  }, [displayOriginCoords]);

  useEffect(() => {
    userHeadingDegRef.current = userHeadingDeg;
  }, [userHeadingDeg]);

  useEffect(() => {
    forceTranslucentRef.current = forceTranslucent;
    lastGhostCheckAtRef.current = 0;
  }, [forceTranslucent]);

  const applyGhost = useCallback(
    (
      point: [number, number] | null,
      headingDeg?: number,
      forceImmediate = false
    ) => {
      const map = mapRef.current;
      if (
        !map ||
        !map.getLayer("buildings-3d") ||
        !map.getLayer("buildings-3d-translucent")
      ) {
        return;
      }

      if (forceTranslucentRef.current) {
        if (lastGhostKeyRef.current === "__ALL__") return;
        lastGhostKeyRef.current = "__ALL__";
        hasTranslucentBuildingsRef.current = true;
        if (mapViewModeRef.current === "3d") {
          map.setLayoutProperty(
            "buildings-3d-translucent",
            "visibility",
            "visible"
          );
        }
        map.setFilter("buildings-3d", ["==", ["get", "__xrayKey"], "__none__"]);
        for (const bucket of activeOpacityBucketsRef.current) {
          const layerId = `buildings-3d-op-${bucket}`;
          if (map.getLayer(layerId)) {
            map.setFilter(layerId, ["==", ["get", "__xrayKey"], "__none__"]);
          }
        }
        map.setFilter("buildings-3d-translucent", [
          "!=",
          ["get", "__xrayKey"],
          "__none__",
        ]);
        return;
      }

      if (point !== null && !forceImmediate) {
        const now = performance.now();
        if (now - lastGhostCheckAtRef.current < XRAY_THROTTLE_MS) {
          return;
        }
        lastGhostCheckAtRef.current = now;
      } else {
        lastGhostCheckAtRef.current = performance.now();
      }

      const resolvedHeading =
        typeof headingDeg === "number" && Number.isFinite(headingDeg)
          ? headingDeg
          : latestLivePoseRef.current?.headingDeg ?? userHeadingDegRef.current;

      const ids = point
        ? computeOccludingBuildingKeys(
          map,
          xrayPolygonsRef.current,
          point,
          resolvedHeading
        )
        : [];
      const key = ids.join("|");
      if (lastGhostKeyRef.current === key) return;
      lastGhostKeyRef.current = key;

      if (ids.length === 0) {
        hasTranslucentBuildingsRef.current = false;
        map.setLayoutProperty("buildings-3d-translucent", "visibility", "none");
        map.setFilter("buildings-3d", [
          "all",
          ["!=", ["get", "__xrayKey"], "__none__"],
          ["==", ["coalesce", ["get", "opacity_bucket"], 10], 10],
        ]);
        for (const bucket of activeOpacityBucketsRef.current) {
          const layerId = `buildings-3d-op-${bucket}`;
          if (map.getLayer(layerId)) {
            map.setFilter(layerId, [
              "all",
              ["!=", ["get", "__xrayKey"], "__none__"],
              ["==", ["get", "opacity_bucket"], bucket],
            ]);
          }
        }
        map.setFilter("buildings-3d-translucent", [
          "==",
          ["get", "__xrayKey"],
          "__none__",
        ]);
      } else {
        hasTranslucentBuildingsRef.current = true;
        if (mapViewModeRef.current === "3d") {
          map.setLayoutProperty(
            "buildings-3d-translucent",
            "visibility",
            "visible"
          );
        }
        map.setFilter("buildings-3d", [
          "all",
          ["!", ["in", ["get", "__xrayKey"], ["literal", ids]]],
          ["==", ["coalesce", ["get", "opacity_bucket"], 10], 10],
        ]);
        for (const bucket of activeOpacityBucketsRef.current) {
          const layerId = `buildings-3d-op-${bucket}`;
          if (map.getLayer(layerId)) {
            map.setFilter(layerId, [
              "all",
              ["!", ["in", ["get", "__xrayKey"], ["literal", ids]]],
              ["==", ["get", "opacity_bucket"], bucket],
            ]);
          }
        }
        map.setFilter("buildings-3d-translucent", [
          "in",
          ["get", "__xrayKey"],
          ["literal", ids],
        ]);
      }
    },
    []
  );

  const latestLivePoseRef = useRef<{
    coords: [number, number];
    headingDeg: number;
  } | null>(null);
  const exitCenterCoordsRef = useRef<[number, number] | null>(null);
  const recenterEasingUntilRef = useRef<number>(0);
  const lastChaseFrameAtRef = useRef<number>(0);
  const isSimulatingWalkLocalRef = useRef<boolean>(isSimulatingWalk);
  const isMockWalkingLocalRef = useRef<boolean>(isMockWalking);
  const gpsStatusLocalRef = useRef(gpsStatus);
  const gpsSignalTierLocalRef = useRef<GpsSignalTier>(gpsSignalTier);
  const routeLockStateRef = useRef<RouteLockState>(routeLockState);
  const onLiveDisplaySChangeRef = useRef(onLiveDisplaySChange);

  useEffect(() => {
    routeLockStateRef.current = routeLockState;
  }, [routeLockState]);

  useEffect(() => {
    onLiveDisplaySChangeRef.current = onLiveDisplaySChange;
  }, [onLiveDisplaySChange]);

  // Precomputed active route polyline + cumulative distances for zero-allocation 60 FPS 1D glide
  const activeRouteGeom = useMemo(() => {
    const path = routeData?.path ?? null;
    if (!path || path.length < 2) {
      return {
        path: null as [number, number][] | null,
        cum: [] as number[],
        turnDistancesM: [] as number[],
      };
    }
    const cum = computeCumulativeDistances(path);
    const turnDistancesM: number[] = [];
    let prevBearing: number | null = null;
    for (let i = 0; i < path.length - 1; i++) {
      const segLen = cum[i + 1] - cum[i];
      if (segLen < 1.5) continue;
      const bearing = calculateBearing(
        path[i][0],
        path[i][1],
        path[i + 1][0],
        path[i + 1][1]
      );
      if (prevBearing !== null) {
        const turnDiff = Math.abs(((bearing - prevBearing + 540) % 360) - 180);
        if (turnDiff >= COAST_TURN_ANGLE_DEG) {
          turnDistancesM.push(cum[i]);
        }
      }
      prevBearing = bearing;
    }
    return { path, cum, turnDistancesM };
  }, [routeData?.path]);

  const routePathRef = useRef<[number, number][] | null>(activeRouteGeom.path);
  const routeCumRef = useRef<number[]>(activeRouteGeom.cum);
  const routeTurnDistancesRef = useRef<number[]>(activeRouteGeom.turnDistancesM);

  const liveGlideRef = useRef<{
    active: boolean;
    rafId: number;
    targetS: number;
    displayS: number;
    initialized: boolean;
    currentBearingDeg: number;
    bearingInitialized: boolean;
    isTurning: boolean;
    cameraCompassRotating: boolean;
    routeOnly: boolean;
    sheltered: boolean;
    compassUnstable: boolean;
    compassHeadingDeg: number | null;
    fallbackHeadingDeg: number | null;
    isStationary: boolean;
    estimatedSpeedMps: number;
    followCamera: boolean;
    accuracyMeters: number | null;
    signalTier: GpsSignalTier;
    lastFrameAt: number;
    lastTargetUpdateAt: number;
    lastProgressAdvanceAt: number;
    coastingActive: boolean;
    coastStartAt: number;
    coastAnchorS: number;
    coastedDistanceM: number;
    coastInitialSpeedMps: number;
    coastMaxS: number;
    pdrHasConfirmedWalking: boolean;
    pdrIsWalking: boolean;
    lastUiReportAt: number;
    lastReportedDisplayS: number;
    lastHaloS: number;
    lastHaloAcc: number | null;
  }>({
    active: false,
    rafId: 0,
    targetS: 0,
    displayS: 0,
    initialized: false,
    currentBearingDeg: 0,
    bearingInitialized: false,
    isTurning: false,
    cameraCompassRotating: false,
    routeOnly: false,
    sheltered: false,
    compassUnstable: false,
    compassHeadingDeg: null,
    fallbackHeadingDeg: null,
    isStationary: false,
    estimatedSpeedMps: 0,
    followCamera: false,
    accuracyMeters: null,
    signalTier: "good",
    lastFrameAt: 0,
    lastTargetUpdateAt: 0,
    lastProgressAdvanceAt: 0,
    coastingActive: false,
    coastStartAt: 0,
    coastAnchorS: 0,
    coastedDistanceM: 0,
    coastInitialSpeedMps: 0,
    coastMaxS: 0,
    pdrHasConfirmedWalking: false,
    pdrIsWalking: false,
    lastUiReportAt: 0,
    lastReportedDisplayS: -999,
    lastHaloS: -999,
    lastHaloAcc: null,
  });

  const stopLiveGlideLoop = useCallback((resetState = false) => {
    const g = liveGlideRef.current;
    if (g.rafId) {
      window.cancelAnimationFrame(g.rafId);
      g.rafId = 0;
    }
    g.lastFrameAt = 0;
    if (resetState) {
      g.active = false;
      g.initialized = false;
      g.bearingInitialized = false;
      g.isTurning = false;
      g.cameraCompassRotating = false;
      g.routeOnly = false;
      g.sheltered = false;
      g.compassUnstable = false;
      g.estimatedSpeedMps = 0;
      g.lastProgressAdvanceAt = 0;
      g.coastingActive = false;
      g.coastStartAt = 0;
      g.coastAnchorS = 0;
      g.coastedDistanceM = 0;
      g.coastInitialSpeedMps = 0;
      g.coastMaxS = 0;
      g.pdrHasConfirmedWalking = false;
      g.pdrIsWalking = false;
      g.lastReportedDisplayS = -999;
      g.lastHaloS = -999;
    }
  }, []);

  useEffect(() => {
    routePathRef.current = activeRouteGeom.path;
    routeCumRef.current = activeRouteGeom.cum;
    routeTurnDistancesRef.current = activeRouteGeom.turnDistancesM;
    stopLiveGlideLoop(true);
  }, [activeRouteGeom, stopLiveGlideLoop]);

  useEffect(() => {
    if (!isNavigating || isGuidedTourMode || isSimulatingWalk || mockGpsEnabled) {
      stopLiveGlideLoop(true);
    }
  }, [isNavigating, isGuidedTourMode, isSimulatingWalk, mockGpsEnabled, stopLiveGlideLoop]);

  const compassCameraRef = useRef<{
    rafId: number;
    targetBearingDeg: number;
    isRotating: boolean;
    lastFrameAt: number;
  }>({
    rafId: 0,
    targetBearingDeg: 0,
    isRotating: false,
    lastFrameAt: 0,
  });

  const stopCompassCameraLoop = useCallback(() => {
    const c = compassCameraRef.current;
    if (c.rafId) {
      window.cancelAnimationFrame(c.rafId);
      c.rafId = 0;
    }
    c.isRotating = false;
    c.lastFrameAt = 0;
  }, []);

  const stopCompassCameraLoopRef = useRef(stopCompassCameraLoop);
  useEffect(() => {
    stopCompassCameraLoopRef.current = stopCompassCameraLoop;
  }, [stopCompassCameraLoop]);

  const stopLiveGlideLoopRef = useRef(stopLiveGlideLoop);
  useEffect(() => {
    stopLiveGlideLoopRef.current = stopLiveGlideLoop;
  }, [stopLiveGlideLoop]);

  const ensureCompassCameraRunning = useCallback(
    (targetBearingDeg: number) => {
      if (!Number.isFinite(targetBearingDeg)) return;
      const map = mapRef.current;
      const c = compassCameraRef.current;
      c.targetBearingDeg = normalizeAngleDeg(targetBearingDeg);

      if (
        !map ||
        !followUserRef.current ||
        !headingUpModeRef.current ||
        isPreviewingRouteRef.current ||
        isGuidedTourModeRef.current ||
        isSimulatingWalkLocalRef.current ||
        liveGlideRef.current.active
      ) {
        stopCompassCameraLoop();
        return;
      }

      const initialErr = Math.abs(
        shortestAngleDiffDeg(map.getBearing(), c.targetBearingDeg)
      );
      if (!c.isRotating && initialErr < CAMERA_COMPASS_DEADBAND_DEG) {
        return;
      }
      c.isRotating = true;
      if (c.rafId) return;

      const tick = (now: number) => {
        const state = compassCameraRef.current;
        state.rafId = 0;
        const m = mapRef.current;
        if (
          !m ||
          !followUserRef.current ||
          !headingUpModeRef.current ||
          isPreviewingRouteRef.current ||
          isGuidedTourModeRef.current ||
          isSimulatingWalkLocalRef.current ||
          liveGlideRef.current.active
        ) {
          state.isRotating = false;
          state.lastFrameAt = 0;
          return;
        }

        if (now < recenterEasingUntilRef.current) {
          state.lastFrameAt = now;
          state.rafId = window.requestAnimationFrame(tick);
          return;
        }

        const dt =
          state.lastFrameAt > 0
            ? Math.min(0.1, Math.max(0.001, (now - state.lastFrameAt) / 1000))
            : 1 / 60;
        state.lastFrameAt = now;

        const curBearing = m.getBearing();
        const diff = shortestAngleDiffDeg(curBearing, state.targetBearingDeg);
        if (Math.abs(diff) < CAMERA_COMPASS_SETTLE_DEG) {
          m.jumpTo({ bearing: state.targetBearingDeg });
          state.isRotating = false;
          state.lastFrameAt = 0;
          return;
        }

        const alpha = 1 - Math.exp(-CAMERA_COMPASS_DAMPING_SPEED * dt);
        m.jumpTo({ bearing: curBearing + diff * alpha });
        state.rafId = window.requestAnimationFrame(tick);
      };

      c.lastFrameAt = performance.now();
      c.rafId = window.requestAnimationFrame(tick);
    },
    [stopCompassCameraLoop]
  );

  useEffect(() => {
    ensureCompassCameraRunningRef.current = ensureCompassCameraRunning;
    return () => {
      ensureCompassCameraRunningRef.current = null;
    };
  }, [ensureCompassCameraRunning]);

  useEffect(() => {
    return () => {
      stopLiveGlideLoop(true);
      stopCompassCameraLoop();
    };
  }, [stopLiveGlideLoop, stopCompassCameraLoop]);

  useEffect(() => {
    isSimulatingWalkLocalRef.current = isSimulatingWalk;
  }, [isSimulatingWalk]);

  useEffect(() => {
    isMockWalkingLocalRef.current = isMockWalking;
  }, [isMockWalking]);

  useEffect(() => {
    gpsStatusLocalRef.current = gpsStatus;
  }, [gpsStatus]);

  useEffect(() => {
    gpsSignalTierLocalRef.current = gpsSignalTier;
  }, [gpsSignalTier]);

  const userLocationRenderRef = useRef<{
    visible: boolean;
    coords: [number, number] | null;
    smoothedHeadingDeg: number;
    headingInitialized: boolean;
    isMock: boolean;
    opacity: number;
    lastHeadingUpdateAt: number;
    lastPushedLat: number;
    lastPushedLng: number;
    lastPushedHeading: number;
    lastPushedIsMock: boolean;
    lastPushedOpacity: number;
  }>({
    visible: false,
    coords: null,
    smoothedHeadingDeg: 0,
    headingInitialized: false,
    isMock: false,
    opacity: 1,
    lastHeadingUpdateAt: 0,
    lastPushedLat: Number.NaN,
    lastPushedLng: Number.NaN,
    lastPushedHeading: Number.NaN,
    lastPushedIsMock: false,
    lastPushedOpacity: 1,
  });

  const hideUserLocationLayer = useCallback((map: maplibregl.Map) => {
    const state = userLocationRenderRef.current;
    if (!state.visible) return;
    state.visible = false;
    state.lastPushedLat = Number.NaN;
    state.lastPushedLng = Number.NaN;
    state.lastPushedHeading = Number.NaN;
    const src = map.getSource(USER_LOCATION_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    if (src) {
      src.setData(EMPTY_FC);
    }
  }, []);

  const syncUserLocationLayer = useCallback(
    (
      map: maplibregl.Map,
      coords: [number, number],
      rawHeadingDeg: number,
      options?: {
        isMock?: boolean;
        opacity?: number;
        dtSec?: number;
        deadbandDeg?: number;
        snapHeading?: boolean;
      }
    ): number => {
      const src = map.getSource(USER_LOCATION_SOURCE_ID) as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!src) return normalizeAngleDeg(rawHeadingDeg);

      registerUserLocationImages(map);

      const state = userLocationRenderRef.current;
      const now = performance.now();
      const targetHeading = Number.isFinite(rawHeadingDeg)
        ? normalizeAngleDeg(rawHeadingDeg)
        : state.smoothedHeadingDeg;
      const deadband =
        typeof options?.deadbandDeg === "number"
          ? options.deadbandDeg
          : USER_HEADING_DEADBAND_DEG;

      if (!state.headingInitialized || options?.snapHeading) {
        state.smoothedHeadingDeg = targetHeading;
        state.headingInitialized = true;
        state.lastHeadingUpdateAt = now;
      } else {
        const diff = shortestAngleDiffDeg(state.smoothedHeadingDeg, targetHeading);
        if (Math.abs(diff) >= deadband) {
          const dt =
            typeof options?.dtSec === "number" && Number.isFinite(options.dtSec)
              ? Math.min(0.15, Math.max(0.008, options.dtSec))
              : state.lastHeadingUpdateAt > 0
                ? Math.min(0.15, Math.max(0.016, (now - state.lastHeadingUpdateAt) / 1000))
                : 1 / 60;
          const alpha = 1 - Math.exp(-USER_HEADING_SMOOTH_SPEED * dt);
          state.smoothedHeadingDeg = normalizeAngleDeg(
            state.smoothedHeadingDeg + diff * alpha
          );
          state.lastHeadingUpdateAt = now;
        }
      }

      const isMock = options?.isMock ?? state.isMock;
      const opacity = options?.opacity ?? state.opacity;
      const lat = coords[0];
      const lng = coords[1];

      state.coords = coords;
      state.isMock = isMock;
      state.opacity = opacity;

      const headingDelta = Number.isFinite(state.lastPushedHeading)
        ? Math.abs(shortestAngleDiffDeg(state.lastPushedHeading, state.smoothedHeadingDeg))
        : 999;
      const needsPush =
        !state.visible ||
        Math.abs(lat - state.lastPushedLat) > 1e-7 ||
        Math.abs(lng - state.lastPushedLng) > 1e-7 ||
        headingDelta >= 0.25 ||
        isMock !== state.lastPushedIsMock ||
        opacity !== state.lastPushedOpacity;

      state.visible = true;
      if (needsPush) {
        state.lastPushedLat = lat;
        state.lastPushedLng = lng;
        state.lastPushedHeading = state.smoothedHeadingDeg;
        state.lastPushedIsMock = isMock;
        state.lastPushedOpacity = opacity;
        src.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {
                heading: state.smoothedHeadingDeg,
                isMock,
                opacity,
              },
              geometry: {
                type: "Point",
                coordinates: [lng, lat],
              },
            },
          ],
        });
      }

      return state.smoothedHeadingDeg;
    },
    []
  );

  const syncUserAccuracyHalo = useCallback(
    (
      map: maplibregl.Map,
      coords: [number, number],
      accuracyMeters: number | null,
      hideHalo: boolean
    ) => {
      const accSrc = map.getSource("userAccuracy") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!accSrc) return;

      if (!hideHalo && accuracyMeters !== null && Number.isFinite(accuracyMeters)) {
        // Clamp visual radius to 38m max so indoor GPS noise never blankets the map
        const clampedRadius = Math.max(3, Math.min(38, accuracyMeters));
        accHasDataRef.current = true;
        accSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Polygon",
                coordinates: [
                  createGeoJsonCircle(coords[0], coords[1], clampedRadius),
                ],
              },
            },
          ],
        });
      } else if (accHasDataRef.current) {
        accHasDataRef.current = false;
        accSrc.setData(EMPTY_FC);
      }
    },
    []
  );

  useEffect(() => {
    liveGlideRef.current.followCamera = followUser;
    if (!followUser || !headingUpMode) {
      stopCompassCameraLoop();
    }
    if (!followUser || !isNavigating) {
      recenterEasingUntilRef.current = 0;
      lastChaseFrameAtRef.current = 0;
    }
  }, [followUser, headingUpMode, isNavigating, stopCompassCameraLoop]);

  const applyGhostRef = useRef(applyGhost);
  useEffect(() => {
    applyGhostRef.current = applyGhost;
  }, [applyGhost]);

  useEffect(() => {
    isNavigatingRef.current = isNavigating;
    // Clear any lingering hover highlight immediately when entering Active Navigation or Preview
    if (
      (isNavigating || isPreviewingRoute) &&
      (hoveredIdRef.current !== null || hoveredIdsRef.current.length > 0) &&
      mapRef.current
    ) {
      for (const hid of hoveredIdsRef.current) {
        mapRef.current.setFeatureState(
          { source: hoverSourceRef.current, id: hid },
          { hover: false }
        );
      }
      if (hoveredIdRef.current !== null) {
        mapRef.current.setFeatureState(
          { source: hoverSourceRef.current, id: hoveredIdRef.current },
          { hover: false }
        );
      }
      hoveredIdRef.current = null;
      hoveredIdsRef.current = [];
      mapRef.current.getCanvas().style.cursor = "";
    }
    // De-emphasize unrelated background building labels during active navigation/simulation
    const map = mapRef.current;
    if (map) {
      const labelLayers = [
        "labels-buildings-primary",
        "labels-buildings-secondary",
      ];
      const activeDim = isNavigating || isPreviewingRoute;
      for (const layerId of labelLayers) {
        if (map.getLayer(layerId)) {
          try {
            map.setPaintProperty(
              layerId,
              "text-opacity",
              activeDim
                ? [
                    "case",
                    [
                      "any",
                      ["boolean", ["get", "is_target"], false],
                      ["boolean", ["get", "is_selected"], false],
                    ],
                    1,
                    0.55,
                  ]
                : 1
            );
          } catch {
            // ignore if style not yet ready
          }
        }
      }
    }
  }, [isNavigating, isPreviewingRoute]);

  // Imperative 60fps pose & camera controller (bypasses React state completely during Active Navigation / Simulation)
  useEffect(() => {
    if (!liveControllerRef) return;

    const ensureLiveGlideRunning = () => {
      const g = liveGlideRef.current;
      if (g.rafId || !g.active) return;

      const tick = (now: number) => {
        const state = liveGlideRef.current;
        state.rafId = 0;
        const map = mapRef.current;
        const path = routePathRef.current;
        const cum = routeCumRef.current;
        if (
          !state.active ||
          !map ||
          !path ||
          path.length < 2 ||
          cum.length !== path.length ||
          !isNavigatingRef.current ||
          isGuidedTourModeRef.current ||
          isSimulatingWalkLocalRef.current ||
          mockGpsRef.current
        ) {
          state.active = false;
          state.lastFrameAt = 0;
          return;
        }

        const dt =
          state.lastFrameAt > 0
            ? Math.min(0.1, Math.max(0.001, (now - state.lastFrameAt) / 1000))
            : 1 / 60;
        state.lastFrameAt = now;

        const totalLen = cum[cum.length - 1] || 0;
        const silenceMs =
          state.lastProgressAdvanceAt > 0
            ? now - state.lastProgressAdvanceAt
            : 0;

        // 1. Snappier catch-up glide + Bounded Dead-Reckoning Coasting under covered walkways
        const pdrConfirmedPaused =
          state.pdrHasConfirmedWalking && !state.pdrIsWalking;
        const canTriggerCoast =
          !pdrConfirmedPaused &&
          !state.isStationary &&
          state.estimatedSpeedMps >= COAST_MIN_SPEED_MPS &&
          state.lastProgressAdvanceAt > 0 &&
          silenceMs > COAST_TRIGGER_SILENCE_MS &&
          state.displayS < totalLen - 0.5;

        if (!state.coastingActive && canTriggerCoast) {
          const anchorS = Math.max(state.targetS, state.displayS);
          let nextTurnCapS = totalLen;
          const turnDistances = routeTurnDistancesRef.current;
          for (let i = 0; i < turnDistances.length; i++) {
            if (turnDistances[i] > anchorS + 0.5) {
              nextTurnCapS = Math.max(
                anchorS,
                turnDistances[i] - COAST_TURN_BUFFER_M
              );
              break;
            }
          }
          const maxCoastS = Math.min(
            totalLen,
            anchorS + COAST_MAX_DISTANCE_M,
            nextTurnCapS
          );
          if (maxCoastS > state.displayS + 0.05) {
            state.coastingActive = true;
            state.coastStartAt = now;
            state.coastAnchorS = anchorS;
            state.coastedDistanceM = 0;
            state.coastInitialSpeedMps = Math.min(
              COAST_INITIAL_SPEED_CAP_MPS,
              state.estimatedSpeedMps
            );
            state.coastMaxS = maxCoastS;
          } else {
            state.estimatedSpeedMps = 0;
          }
        }

        if (state.coastingActive) {
          const coastElapsedS = (now - state.coastStartAt) / 1000;
          const remainingDistM = Math.min(
            COAST_MAX_DISTANCE_M - state.coastedDistanceM,
            state.coastMaxS - state.displayS
          );
          if (coastElapsedS < COAST_MAX_DURATION_S && remainingDistM > 0.01) {
            const coastSpeed =
              state.coastInitialSpeedMps *
              Math.exp(-coastElapsedS / COAST_DECEL_TAU_S);
            const coastStep = Math.min(coastSpeed * dt, remainingDistM);
            if (coastStep > 0.0005) {
              state.displayS = Math.min(totalLen, state.displayS + coastStep);
              state.coastedDistanceM += coastStep;
            } else {
              state.coastingActive = false;
              state.estimatedSpeedMps = 0;
            }
          } else {
            state.coastingActive = false;
            state.estimatedSpeedMps = 0;
          }
        } else {
          const sDiff = state.targetS - state.displayS;
          if (Math.abs(sDiff) < 0.02) {
            state.displayS = state.targetS;
          } else {
            const sAlpha = 1 - Math.exp(-LIVE_GLIDE_CATCHUP_RATE * dt);
            state.displayS += sDiff * sAlpha;
          }
        }

        const remainingTargetDiff = state.targetS - state.displayS;

        // 2. Sample exact [lat, lng] & tangent bearing on the Admin route polyline (zero lateral wobble)
        const sampled = samplePointAndBearingAtDistance(path, cum, state.displayS);
        const pt = sampled.point;

        // 3. Decoupled Bearings:
        //    - cameraBearingDeg: gently aligned to the active route segment so 3rd-Person view keeps path ahead
        //    - arrowHeadingDeg: ALWAYS driven by live smoothed compass when active (never overridden by route bearing);
        //      falls back to GPS course heading or route bearing ONLY when live compass is unavailable/denied.
        let cameraHeadingSettled = true;
        if (!state.bearingInitialized) {
          state.currentBearingDeg = sampled.bearingDeg;
          state.bearingInitialized = true;
          state.isTurning = false;
        } else {
          const headingRes = computePathAlignedHeading({
            currentBearingDeg: state.currentBearingDeg,
            segmentBearingDeg: sampled.bearingDeg,
            compassHeadingDeg: null,
            isStationary:
              state.isStationary &&
              !state.coastingActive &&
              Math.abs(remainingTargetDiff) < 0.15,
            dtSec: dt,
            isTurning: state.isTurning,
          });
          state.currentBearingDeg = headingRes.bearingDeg;
          state.isTurning = headingRes.isTurning;
          cameraHeadingSettled = headingRes.settled;
        }

        const cameraBearingDeg = state.currentBearingDeg;
        const hasLiveCompass =
          state.compassHeadingDeg !== null &&
          Number.isFinite(state.compassHeadingDeg);
        const targetArrowHeadingDeg = hasLiveCompass
          ? (state.compassHeadingDeg as number)
          : state.fallbackHeadingDeg !== null &&
              Number.isFinite(state.fallbackHeadingDeg)
            ? state.fallbackHeadingDeg
            : cameraBearingDeg;

        // 4. Move & rotate WebGL user chevron + heading cone smoothly (zero DOM marker churn)
        if (userMarkerRef.current) {
          userMarkerRef.current.remove();
          userMarkerRef.current = null;
        }
        const renderedArrowHeading = syncUserLocationLayer(
          map,
          pt,
          targetArrowHeadingDeg,
          {
            isMock: false,
            opacity: state.signalTier === "weak" ? 0.7 : 1,
            dtSec: dt,
            deadbandDeg: hasLiveCompass ? USER_HEADING_DEADBAND_DEG : 0.5,
          }
        );

        const arrowHeadingSettled =
          !hasLiveCompass ||
          Math.abs(
            shortestAngleDiffDeg(
              renderedArrowHeading,
              state.compassHeadingDeg as number
            )
          ) < USER_HEADING_DEADBAND_DEG;
        const headingSettled = cameraHeadingSettled && arrowHeadingSettled;

        latestLivePoseRef.current = { coords: pt, headingDeg: renderedArrowHeading };
        displayOriginCoordsRef.current = pt;
        userHeadingDegRef.current = renderedArrowHeading;

        // 5. Throttle accuracy halo GeoJSON upload (only when moved >= 0.75m or accuracy changed)
        if (
          Math.abs(state.displayS - state.lastHaloS) >= 0.75 ||
          state.accuracyMeters !== state.lastHaloAcc
        ) {
          state.lastHaloS = state.displayS;
          state.lastHaloAcc = state.accuracyMeters;
          const hideHalo = gpsStatusLocalRef.current !== "ready";
          syncUserAccuracyHalo(map, pt, state.accuracyMeters, hideHalo);
        }

        // 6. Geometric X-Ray occlusion (internally throttled to 85ms)
        if (!isPreviewingRouteRef.current) {
          applyGhostRef.current(pt, cameraBearingDeg);
        }

        // 7. Critically-damped 60 FPS navigation camera follow (Heading-Up by default in both Top-Down & 3rd-Person)
        let cameraCompassSettled = true;
        if (
          state.followCamera &&
          followUserRef.current &&
          !isPreviewingRouteRef.current &&
          now >= recenterEasingUntilRef.current
        ) {
          const activeView = navCameraViewRef.current;
          const activeZoom =
            activeView === "top"
              ? clampTopZoom(topZoomRef.current)
              : clampChaseZoom(chaseZoomRef.current);
          const navCam = getActiveNavCameraConfig(
            activeView,
            activeZoom,
            mapViewModeRef.current
          );

          const isHeadingUpActive = headingUpModeRef.current;
          // Check both sides of the current leg to catch bends made of small turns.
          const straight = isHeadingUpActive && !state.isTurning &&
            !routeTurnDistancesRef.current.some(s => Math.abs(s - state.displayS) < 4) &&
            Math.abs(shortestAngleDiffDeg(
              samplePointAndBearingAtDistance(path, cum, state.displayS - 5).bearingDeg,
              samplePointAndBearingAtDistance(path, cum, state.displayS + 5).bearingDeg
            )) < 15;
          const unreliable = state.compassUnstable || state.signalTier === "weak";
          const compass = hasLiveCompass ? state.compassHeadingDeg : state.fallbackHeadingDeg;
          let desiredCameraBearing = 0;
          if (straight) {
            const target = straightCameraTarget(
              cameraBearingDeg, unreliable || state.isStationary ? null : compass, state.routeOnly
            );
            state.routeOnly = target.locked;
            desiredCameraBearing = target.bearing;
          } else {
            state.routeOnly = false;
            if (isHeadingUpActive) {
              desiredCameraBearing = navigationCameraBearing(
                cameraBearingDeg, compass, state.sheltered, state.isStationary, unreliable
              );
            }
          }

          const curBearing = map.getBearing();
          const bearingDiff = shortestAngleDiffDeg(curBearing, desiredCameraBearing);
          let smoothBearing = curBearing;

          if (isHeadingUpActive && hasLiveCompass) {
            // A biased target must not leave the camera outside the route deadband.
            if (
              !state.cameraCompassRotating &&
              Math.abs(bearingDiff) < (straight ? 5 : CAMERA_COMPASS_DEADBAND_DEG) &&
              (!straight || Math.abs(shortestAngleDiffDeg(curBearing, cameraBearingDeg)) <= 5)
            ) {
              smoothBearing = curBearing;
              cameraCompassSettled = true;
            } else if (Math.abs(bearingDiff) < CAMERA_COMPASS_SETTLE_DEG) {
              smoothBearing = desiredCameraBearing;
              state.cameraCompassRotating = false;
              cameraCompassSettled = true;
            } else {
              state.cameraCompassRotating = true;
              smoothBearing = smoothCameraBearing(
                curBearing, desiredCameraBearing, dt, CAMERA_COMPASS_DAMPING_SPEED
              );
              cameraCompassSettled = false;
            }
          } else {
            state.cameraCompassRotating = false;
            if (Math.abs(bearingDiff) < CAMERA_COMPASS_SETTLE_DEG) {
              smoothBearing = desiredCameraBearing;
              cameraCompassSettled = true;
            } else {
              smoothBearing = smoothCameraBearing(curBearing, desiredCameraBearing, dt, CHASE_BEARING_DAMPING_SPEED);
              cameraCompassSettled = false;
            }
          }

          const lookAheadBearing = isHeadingUpActive
            ? smoothBearing
            : cameraBearingDeg;
          const lookAhead = offsetCoordsAlongBearing(
            pt,
            lookAheadBearing,
            navCam.lookAheadMeters
          );
          const curCenter = map.getCenter();
          const posAlpha = 1 - Math.exp(-CHASE_POS_DAMPING_SPEED * dt);
          const nextLng = curCenter.lng + (lookAhead[1] - curCenter.lng) * posAlpha;
          const nextLat = curCenter.lat + (lookAhead[0] - curCenter.lat) * posAlpha;

          const pitchAlpha = 1 - Math.exp(-CHASE_PITCH_DAMPING_SPEED * dt);
          const zoomAlpha = 1 - Math.exp(-CHASE_ZOOM_DAMPING_SPEED * dt);
          const curZoom = map.getZoom();
          const curPitch = map.getPitch();
          const smoothZoom = curZoom + (navCam.zoom - curZoom) * zoomAlpha;
          const smoothPitch = curPitch + (navCam.pitch - curPitch) * pitchAlpha;

          map.jumpTo({
            center: [nextLng, nextLat],
            bearing: smoothBearing,
            pitch: smoothPitch,
            zoom: smoothZoom,
            padding: navCam.padding,
          });
        }

        // 8. Throttled displayS sync to React HUD (remaining distance & turn step banner)
        const sSettled =
          !state.coastingActive && Math.abs(state.targetS - state.displayS) < 0.02;
        if (
          (sSettled && Math.abs(state.displayS - state.lastReportedDisplayS) >= 0.05) ||
          (now - state.lastUiReportAt >= 250 &&
            Math.abs(state.displayS - state.lastReportedDisplayS) >= 0.8)
        ) {
          state.lastUiReportAt = now;
          state.lastReportedDisplayS = state.displayS;
          onLiveDisplaySChangeRef.current?.(state.displayS);
        }

        // 9. Auto-sleep rAF when position, heading, coasting, and camera have settled (zero idle drain)
        const coastPending =
          !pdrConfirmedPaused &&
          !state.isStationary &&
          state.estimatedSpeedMps >= COAST_MIN_SPEED_MPS &&
          state.lastProgressAdvanceAt > 0 &&
          silenceMs <= COAST_TRIGGER_SILENCE_MS + 100 &&
          state.displayS < totalLen - 0.5;
        const cameraSettled =
          now - state.lastTargetUpdateAt > 650 &&
          !state.coastingActive &&
          cameraCompassSettled;
        if (
          !sSettled ||
          !headingSettled ||
          !cameraSettled ||
          state.coastingActive ||
          coastPending
        ) {
          state.rafId = window.requestAnimationFrame(tick);
        } else {
          state.lastFrameAt = 0;
        }
      };

      g.lastFrameAt = performance.now();
      g.rafId = window.requestAnimationFrame(tick);
    };

    ensureLiveGlideRunningRef.current = ensureLiveGlideRunning;

    liveControllerRef.current = {
      updateLivePose: (coords, headingDeg, options) => {
        const map = mapRef.current;
        if (!map) return;

        // Lightweight compass-only imperative path during normal browsing (never creates hidden marker, zero React re-render)
        if (options?.headingOnly) {
          userHeadingDegRef.current = headingDeg;
          let effectiveHeading = headingDeg;
          if (!isGuidedTourModeRef.current) {
            const renderState = userLocationRenderRef.current;
            if (renderState.visible && renderState.coords) {
              effectiveHeading = syncUserLocationLayer(
                map,
                renderState.coords,
                headingDeg,
                {
                  isMock: mockGpsRef.current,
                  opacity: renderState.opacity,
                }
              );
            }
          }
          if (
            followUserRef.current &&
            headingUpModeRef.current &&
            !isPreviewingRouteRef.current
          ) {
            ensureCompassCameraRunning(effectiveHeading);
          }
          return;
        }

        latestLivePoseRef.current = { coords, headingDeg };

        if (isGuidedTourModeRef.current) {
          hideUserLocationLayer(map);
          if (!userMarkerRef.current) {
            const el = document.createElement("div");
            el.className = "pointer-events-none";
            el.dataset.markerKind = "avatar3d";
            el.dataset.mode = "tour-walk";
            el.innerHTML = build3DWalkingPersonMarkerHTML(false);
            userMarkerRef.current = new maplibregl.Marker({
              element: el,
              anchor: "bottom",
              rotationAlignment: "viewport",
              pitchAlignment: "viewport",
            })
              .setLngLat([coords[1], coords[0]])
              .addTo(map);
            updateCharacterWorldScaleRef.current(
              map.getZoom(),
              options?.turnLeanDeg
            );
          } else {
            userMarkerRef.current.setLngLat([coords[1], coords[0]]);
            updateCharacterWorldScaleRef.current(
              map.getZoom(),
              options?.turnLeanDeg
            );
          }
          syncAvatarGroundHalo(map, coords);
          syncUserAccuracyHalo(map, coords, null, true);
        } else {
          if (userMarkerRef.current) {
            userMarkerRef.current.remove();
            userMarkerRef.current = null;
          }
          const effectiveTier = options?.signalTier ?? gpsSignalTierLocalRef.current;
          const markerOpacity =
            !mockGpsRef.current &&
            !isSimulatingWalkLocalRef.current &&
            effectiveTier === "weak"
              ? 0.7
              : 1;
          syncUserLocationLayer(map, coords, headingDeg, {
            isMock: mockGpsRef.current,
            opacity: markerOpacity,
            dtSec: options?.dtSec,
          });

          if (options?.accuracyMeters !== undefined) {
            const hideHalo =
              isSimulatingWalkLocalRef.current ||
              isMockWalkingLocalRef.current ||
              mockGpsRef.current ||
              gpsStatusLocalRef.current !== "ready";
            syncUserAccuracyHalo(map, coords, options.accuracyMeters, hideHalo);
          }
        }

        if (isNavigatingRef.current && !isPreviewingRouteRef.current) {
          applyGhostRef.current(coords, options?.cameraBearing ?? headingDeg);
        }

        if (options?.followCamera && !isPreviewingRouteRef.current) {
          const activeView = navCameraViewRef.current;
          const activeZoom =
            activeView === "top"
              ? clampTopZoom(topZoomRef.current)
              : clampChaseZoom(chaseZoomRef.current);
          const navCam = getActiveNavCameraConfig(
            activeView,
            activeZoom,
            mapViewModeRef.current
          );
          const isSimOrTour =
            isGuidedTourModeRef.current || isSimulatingWalkLocalRef.current;
          const desiredBearing =
            !isSimOrTour && !headingUpModeRef.current
              ? 0
              : typeof options.cameraBearing === "number" &&
                  Number.isFinite(options.cameraBearing)
                ? options.cameraBearing
                : headingDeg;
          const lookAhead = offsetCoordsAlongBearing(
            coords,
            desiredBearing,
            navCam.lookAheadMeters
          );
          const now = performance.now();
          if (options.useJumpTo) {
            // Let an active entry or recenter easeTo finish smoothly before resuming rAF jumpTo follow
            if (now >= recenterEasingUntilRef.current) {
              const rawDt =
                typeof options.dtSec === "number" && Number.isFinite(options.dtSec)
                  ? options.dtSec
                  : lastChaseFrameAtRef.current > 0
                    ? (now - lastChaseFrameAtRef.current) / 1000
                    : 1 / 60;
              const dt = Math.min(0.1, Math.max(0.001, rawDt));
              lastChaseFrameAtRef.current = now;

              // Critically-damped, frame-rate-independent navigation camera (zero React setState in loop)
              const curCenter = map.getCenter();
              const posAlpha = 1 - Math.exp(-CHASE_POS_DAMPING_SPEED * dt);
              const nextLng =
                curCenter.lng + (lookAhead[1] - curCenter.lng) * posAlpha;
              const nextLat =
                curCenter.lat + (lookAhead[0] - curCenter.lat) * posAlpha;

              const curBearing = map.getBearing();
              const bearingDiff = ((desiredBearing - curBearing + 540) % 360) - 180;
              const bearingAlpha = 1 - Math.exp(-CHASE_BEARING_DAMPING_SPEED * dt);
              const smoothBearing = curBearing + bearingDiff * bearingAlpha;

              const pitchAlpha = 1 - Math.exp(-CHASE_PITCH_DAMPING_SPEED * dt);
              const zoomAlpha = 1 - Math.exp(-CHASE_ZOOM_DAMPING_SPEED * dt);
              const curZoom = map.getZoom();
              const curPitch = map.getPitch();
              const smoothZoom = curZoom + (navCam.zoom - curZoom) * zoomAlpha;
              const smoothPitch = curPitch + (navCam.pitch - curPitch) * pitchAlpha;

              map.jumpTo({
                center: [nextLng, nextLat],
                bearing: smoothBearing,
                pitch: smoothPitch,
                zoom: smoothZoom,
                padding: navCam.padding,
              });
              updateCharacterWorldScaleRef.current(
                smoothZoom,
                options.turnLeanDeg
              );
            } else {
              lastChaseFrameAtRef.current = now;
              updateCharacterWorldScaleRef.current(
                map.getZoom(),
                options.turnLeanDeg
              );
            }
          } else if (
            now >= recenterEasingUntilRef.current &&
            now - lastNavCameraAtRef.current >= 280
          ) {
            lastNavCameraAtRef.current = now;
            map.easeTo({
              center: [lookAhead[1], lookAhead[0]],
              bearing: desiredBearing,
              pitch: navCam.pitch,
              zoom: navCam.zoom,
              padding: navCam.padding,
              duration: 280,
              essential: true,
            });
          }
        }
      },
      updateLockedRouteTarget: (pose) => {
        const map = mapRef.current;
        if (!map) return;

        const isLocked =
          pose.routeLockState === "ON_PATH_LOCKED" &&
          typeof pose.targetS === "number" &&
          Number.isFinite(pose.targetS) &&
          Boolean(routePathRef.current && routePathRef.current.length >= 2) &&
          !mockGpsRef.current &&
          !isGuidedTourModeRef.current &&
          !isSimulatingWalkLocalRef.current;

        if (!isLocked) {
          stopLiveGlideLoop(true);
          const resolvedHeading =
            pose.compassHeadingDeg ??
            pose.fallbackHeadingDeg ??
            userHeadingDegRef.current;
          liveControllerRef.current?.updateLivePose(
            pose.displayCoords,
            resolvedHeading,
            {
              followCamera: pose.followCamera,
              useJumpTo: false,
              accuracyMeters: pose.accuracyMeters,
              signalTier: pose.signalTier,
            }
          );

          // Immediately render subtle dashed connector from real GPS to nearest route point while OFF_PATH
          const connectorSrc = map.getSource("connector") as
            | maplibregl.GeoJSONSource
            | undefined;
          if (connectorSrc) {
            if (
              pose.closestPointOnRoute &&
              (pose.offPathDistanceM ?? 0) >= 6
            ) {
              connectorHasDataRef.current = true;
              connectorSrc.setData({
                type: "FeatureCollection",
                features: [
                  {
                    type: "Feature",
                    properties: {},
                    geometry: {
                      type: "LineString",
                      coordinates: [
                        [pose.displayCoords[1], pose.displayCoords[0]],
                        [
                          pose.closestPointOnRoute[1],
                          pose.closestPointOnRoute[0],
                        ],
                      ],
                    },
                  },
                  {
                    type: "Feature",
                    properties: {},
                    geometry: {
                      type: "Point",
                      coordinates: [
                        pose.closestPointOnRoute[1],
                        pose.closestPointOnRoute[0],
                      ],
                    },
                  },
                ],
              });
            } else if (connectorHasDataRef.current) {
              connectorHasDataRef.current = false;
              connectorSrc.setData(EMPTY_FC);
            }
          }
          return;
        }

        // Immediately hide off-path dashed connector when locked
        const connectorSrc = map.getSource("connector") as
          | maplibregl.GeoJSONSource
          | undefined;
        if (connectorSrc && connectorHasDataRef.current) {
          connectorHasDataRef.current = false;
          connectorSrc.setData(EMPTY_FC);
        }

        const g = liveGlideRef.current;
        const nowPerf = performance.now();
        const targetS = pose.targetS as number;
        const prevTargetS = g.targetS;
        const wasInitialized = g.initialized;

        g.active = true;
        stopCompassCameraLoop();
        g.coastingActive = false;
        g.coastedDistanceM = 0;

        // The GPS filter owns reverse-walking hysteresis, including after PDR.
        g.targetS = targetS;
        if (!wasInitialized) {
          g.displayS = targetS;
          g.initialized = true;
          g.lastReportedDisplayS = targetS;
          g.lastProgressAdvanceAt = nowPerf;
          onLiveDisplaySChangeRef.current?.(targetS);
        }

        if (
          typeof pose.estimatedSpeedMps === "number" &&
          Number.isFinite(pose.estimatedSpeedMps)
        ) {
          g.estimatedSpeedMps = Math.max(0, pose.estimatedSpeedMps);
        } else if (
          wasInitialized &&
          targetS > prevTargetS + 0.15 &&
          g.lastProgressAdvanceAt > 0
        ) {
          const dtSec = Math.max(0.25, (nowPerf - g.lastProgressAdvanceAt) / 1000);
          g.estimatedSpeedMps = Math.min(2.2, (targetS - prevTargetS) / dtSec);
        } else if (pose.isStationary) {
          g.estimatedSpeedMps = 0;
        }

        if (pose.isStationary) {
          g.estimatedSpeedMps = 0;
        } else if (
          !wasInitialized ||
          targetS > prevTargetS + 0.15 ||
          g.estimatedSpeedMps >= COAST_MIN_SPEED_MPS
        ) {
          g.lastProgressAdvanceAt = nowPerf;
        }

        g.compassHeadingDeg = pose.compassHeadingDeg;
        if (pose.sheltered !== undefined) g.sheltered = pose.sheltered;
        g.fallbackHeadingDeg = pose.fallbackHeadingDeg ?? null;
        g.isStationary = pose.isStationary;
        g.followCamera = Boolean(pose.followCamera);
        g.accuracyMeters = pose.accuracyMeters ?? null;
        g.signalTier = pose.signalTier ?? gpsSignalTierLocalRef.current;
        g.lastTargetUpdateAt = nowPerf;

        ensureLiveGlideRunning();
      },
      updateCompassHeading: (headingDeg, unstable) => {
        if (!Number.isFinite(headingDeg)) return;
        const g = liveGlideRef.current;
        g.compassHeadingDeg = headingDeg;
        if (unstable !== undefined) g.compassUnstable = unstable;
        userHeadingDegRef.current = headingDeg;

        if (g.active) {
          g.lastTargetUpdateAt = performance.now();
          ensureLiveGlideRunning();
          return;
        }

        // Also rotate user-location-chevron & user-location-cone immediately even when
        // liveGlideRef.current.active === false (e.g. Locate Me before navigation or OFF_PATH)
        const map = mapRef.current;
        if (!map || isGuidedTourModeRef.current) return;
        const renderState = userLocationRenderRef.current;
        if (renderState.visible && renderState.coords) {
          syncUserLocationLayer(
            map,
            renderState.coords,
            headingDeg,
            {
              isMock: mockGpsRef.current,
              opacity: renderState.opacity,
              deadbandDeg: USER_HEADING_DEADBAND_DEG,
            }
          );
        }
        if (
          followUserRef.current &&
          headingUpModeRef.current &&
          !isPreviewingRouteRef.current &&
          !isSimulatingWalkLocalRef.current
        ) {
          ensureCompassCameraRunning(headingDeg);
        }
      },
      notifyPdrWalkingState: ({ isWalking, hasConfirmedPdr }) => {
        const g = liveGlideRef.current;
        g.pdrHasConfirmedWalking = hasConfirmedPdr;
        g.pdrIsWalking = isWalking;
        if (hasConfirmedPdr && !isWalking) {
          // User confirmed stopped stepping (> 1.2s idle): halt dead-reckoning coasting immediately
          g.coastingActive = false;
          g.coastedDistanceM = 0;
          g.estimatedSpeedMps = 0;
          // Keep the latest filter target, even when it is behind the arrow.
        }
      },
      setNextExitCenter: (coords) => {
        exitCenterCoordsRef.current = coords ? [coords[0], coords[1]] : null;
      },
      focusOnStepPoint: (coords, bearingDeg) => {
        const map = mapRef.current;
        if (!map) return;
        stopLiveGlideLoop(false);
        stopCompassCameraLoop();
        const safeBearing = Number.isFinite(bearingDeg) ? bearingDeg : 0;
        const isDesktop =
          typeof window !== "undefined" && window.innerWidth >= 768;
        map.stop();
        map.easeTo({
          center: [coords[1], coords[0]],
          zoom: 19.2,
          pitch: mapViewModeRef.current === "3d" ? 45 : 0,
          bearing: safeBearing,
          padding: isDesktop
            ? { top: 130, bottom: 130, left: 0, right: 0 }
            : { top: 120, bottom: 145, left: 0, right: 0 },
          duration: 550,
          easing: CUBIC_EASE_OUT,
          essential: true,
        });
        applyGhostRef.current(coords, safeBearing, true);
      },
      resetLiveGlide: () => {
        stopLiveGlideLoop(true);
        stopCompassCameraLoop();
      },
    };
    return () => {
      ensureLiveGlideRunningRef.current = null;
      stopLiveGlideLoop(true);
      stopCompassCameraLoop();
      liveControllerRef.current = null;
    };
  }, [
    liveControllerRef,
    syncAvatarGroundHalo,
    syncUserAccuracyHalo,
    syncUserLocationLayer,
    hideUserLocationLayer,
    stopLiveGlideLoop,
    stopCompassCameraLoop,
    ensureCompassCameraRunning,
  ]);

  useEffect(() => {
    mockGpsRef.current = mockGpsEnabled;
  }, [mockGpsEnabled]);

  useEffect(() => {
    onMockMapClickRef.current = onMockMapClick;
  }, [onMockMapClick]);

  useEffect(() => {
    onSelectBuildingRef.current = onSelectBuilding;
  }, [onSelectBuilding]);

  useEffect(() => {
    onChangeFollowUserRef.current = onChangeFollowUser;
  }, [onChangeFollowUser]);

  // Load curated Sakon Nakhon Hospital 3D GeoJSON + any saved Admin 3D overrides
  useEffect(() => {
    let cancelled = false;

    loadSakonHospital3DDataset()
      .then((data) => {
        if (!cancelled) {
          setDatasetError(false);
          setDataset(data);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error("Failed to load the hospital 3D map data.", error);
          setDatasetError(true);
        }
      });

    setOverrides3D(null);
    const overridesUrl = previewVersionId
      ? `/api/map-3d-overrides?preview_version_id=${previewVersionId}`
      : "/api/map-3d-overrides";

    fetch(overridesUrl, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((ov: Map3DOverridesPayload | null) => {
        if (!cancelled && ov) setOverrides3D(ov);
      })
      .catch(() => {
        // Optional overrides
      });

    return () => {
      cancelled = true;
    };
  }, [previewVersionId]);

  // Apply Admin 3D model overrides (buildings + custom campus elements)
  const effectiveDataset = useMemo(() => {
    if (!dataset) return null;
    return apply3DOverrides(dataset, overrides3D);
  }, [dataset, overrides3D]);

  // Geometry is independent of GPS, routing, selection and the current language.
  const streetFootprints = useMemo(() => {
    if (!effectiveDataset) return [];
    const paths = [
      ...effectiveDataset.roads.features.map(f => f.geometry.coordinates),
      ...(effectiveDataset.covered_walkway_lines?.features ?? []).map(f => f.geometry.coordinates),
    ].map(line => line.map(([lng, lat]): [number, number] => [lat, lng]));
    // Keep the original paths as barriers to footprint merging, independent of drawing.
    for (const edge of walkwayEdges) {
      if (Array.isArray(edge?.from) && Array.isArray(edge.to) &&
          [...edge.from, ...edge.to].every(Number.isFinite)) {
        paths.push([edge.from, edge.to]);
      }
    }
    return mergeBuildingFootprints(effectiveDataset.buildings.features, paths);
  }, [effectiveDataset, walkwayEdges]);

  const useStreetShapes = mapViewMode === "street";
  const walkwayNetworkGeoJson = useMemo(() => {
    if (!effectiveDataset) return EMPTY_FC;
    const footprints = useStreetShapes
      ? streetFootprints.flatMap(f => f.outline)
      : effectiveDataset.buildings.features.map(f => f.geometry.coordinates);
    return buildPublicWalkwayFeatures(
      walkwayEdges, footprints, effectiveDataset.walkways.features.map(f => f.geometry.coordinates),
      effectiveDataset.covered_walkway_lines?.features
    );
  }, [effectiveDataset, streetFootprints, useStreetShapes, walkwayEdges]);
  const walkwayNetworkGeoJsonRef = useRef(walkwayNetworkGeoJson);
  walkwayNetworkGeoJsonRef.current = walkwayNetworkGeoJson;

  // Bind PostgreSQL map_nodes to 3D buildings and attach guaranteed __xrayKey + polygon bounds
  const boundBuildings = useMemo(() => {
    if (!effectiveDataset) return null;
    const raw = bindMapNodesTo3DBuildings(
      effectiveDataset,
      buildings,
      targetBuilding?.id ?? null,
      null,
      false,
      null,
      null,
      { isNavigating: false, corridorBufferM: 0 }
    );
    const xrayPolygons: XRayBuildingPoly[] = [];
    const featureIdsByGroupId = new Map<string, (string | number)[]>();
    const featuresWithXray = raw.features.map((feat, idx) => {
      const props = feat.properties as Building3DProps & Record<string, unknown>;
      const groupId =
        typeof props.group_id === "string" && props.group_id.trim().length > 0
          ? props.group_id
          : null;
      const fid = (feat as unknown as { id?: string | number }).id ?? idx;
      if (groupId) {
        const list = featureIdsByGroupId.get(groupId) || [];
        list.push(fid);
        featureIdsByGroupId.set(groupId, list);
      }
      const xrayKey = String(
        groupId ??
        props.id ??
        props.building_id ??
        fid
      );
      const ring = feat.geometry?.coordinates?.[0];
      if (Array.isArray(ring) && ring.length >= 4) {
        let minLng = Infinity;
        let maxLng = -Infinity;
        let minLat = Infinity;
        let maxLat = -Infinity;
        for (let i = 0; i < ring.length; i++) {
          const lng = ring[i][0];
          const lat = ring[i][1];
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
        xrayPolygons.push({
          key: xrayKey,
          ring: ring as [number, number][],
          minLng,
          maxLng,
          minLat,
          maxLat,
        });
      }
      return {
        ...feat,
        properties: {
          ...feat.properties,
          __xrayKey: xrayKey,
        },
      };
    });
    return {
      ...raw,
      features: featuresWithXray,
      xrayPolygons,
      featureIdsByGroupId,
    };
  }, [effectiveDataset, buildings, targetBuilding?.id]);

  useEffect(() => {
    if (boundBuildings) {
      nodeByFeatureIdRef.current = boundBuildings.nodeByFeatureId;
      xrayPolygonsRef.current = boundBuildings.xrayPolygons;
      groupFeatureIdsRef.current = boundBuildings.featureIdsByGroupId;
      // Reset cached X-Ray key so newly bound polygons re-evaluate cleanly
      lastGhostKeyRef.current = "__init__";
    }
  }, [boundBuildings]);

  // Initialize MapLibre GL JS WebGL 3D Map once dataset is loaded
  useEffect(() => {
    if (!containerRef.current || !dataset || mapRef.current) return;

    // Point MapLibre GL JS worker to /public/maplibre-gl-csp-worker.js for Next.js Turbopack compatibility
    maplibregl.setWorkerUrl("/maplibre-gl-csp-worker.js");

    // Build inverse campus mask polygon (world outer ring with Sakon Nakhon Hospital campus hole)
    const campusRing = dataset.campus?.features?.[0]?.geometry?.coordinates?.[0];
    const campusInverseMaskFC: GeoJSON.FeatureCollection =
      campusRing && campusRing.length >= 4
        ? {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Polygon",
                coordinates: [WORLD_OUTER_RING, campusRing],
              },
            },
          ],
        }
        : EMPTY_FC;

    // Keep crisp Retina rendering on iOS/Android (note: iOS Safari caps hardwareConcurrency to 4 for privacy)
    const adaptivePixelRatio =
      typeof window !== "undefined"
        ? Math.min(window.devicePixelRatio || 1, 1.75)
        : 1;

    if (!isWebGL2Available()) {
      setWebglUnavailable(true);
      return;
    }

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
      container: containerRef.current,
      center: dataset.meta.center || DEFAULT_3D_CENTER,
      zoom: DEFAULT_3D_ZOOM,
      pitch: mapViewMode === "3d" ? DEFAULT_3D_PITCH : 0,
      bearing: 0,
      minZoom: 15.5,
      maxZoom: 22,
      maxPitch: 75,
      dragRotate: true,
      pitchWithRotate: true,
      touchPitch: true,
      pixelRatio: adaptivePixelRatio,
      fadeDuration: 0,
      maxBounds: [
        [104.1490, 17.1555],
        [104.1670, 17.1710],
      ],
      attributionControl: false,
      style: {
        version: 8,
        glyphs: MAPLIBRE_THAI_GLYPHS_URL,
        light: {
          anchor: "viewport",
          color: "#fff8f0",
          intensity: 0.45,
          position: [1.5, 190, 45],
        },
        sources: {
          satelliteTiles: {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            maxzoom: 17,
          },
          streetTiles: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            maxzoom: 18,
          },
          campusMask: {
            type: "geojson",
            data: campusInverseMaskFC,
          },
          campus: {
            type: "geojson",
            data: dataset.campus as unknown as GeoJSON.FeatureCollection,
          },
          water: {
            type: "geojson",
            data: dataset.water as unknown as GeoJSON.FeatureCollection,
          },
          greens: {
            type: "geojson",
            data: dataset.greens as unknown as GeoJSON.FeatureCollection,
          },
          parking: {
            type: "geojson",
            data: dataset.parking as unknown as GeoJSON.FeatureCollection,
          },
          roads: {
            type: "geojson",
            data: mergeVisualRoads(dataset.roads) as GeoJSON.FeatureCollection,
          },
          walkwayNetwork: {
            type: "geojson",
            data: walkwayNetworkGeoJsonRef.current,
          },
          walkways: {
            type: "geojson",
            data: dataset.walkways as unknown as GeoJSON.FeatureCollection,
          },
          coveredWalkwayLines: {
            type: "geojson",
            data: (dataset.covered_walkway_lines ||
              EMPTY_FC) as unknown as GeoJSON.FeatureCollection,
          },
          trees: {
            type: "geojson",
            data: (dataset.trees ||
              EMPTY_FC) as unknown as GeoJSON.FeatureCollection,
          },
          buildings: {
            type: "geojson",
            data: dataset.buildings as unknown as GeoJSON.FeatureCollection,
          },
          streetBuildings: {
            type: "geojson",
            data: EMPTY_FC,
            promoteId: "footprint",
            tolerance: 0,
          },
          buildingLabels: {
            type: "geojson",
            data: dataset.labels as unknown as GeoJSON.FeatureCollection,
          },
          entrances: {
            type: "geojson",
            data: dataset.entrances as unknown as GeoJSON.FeatureCollection,
          },
          route: { type: "geojson", data: EMPTY_FC },
          routePassed: { type: "geojson", data: EMPTY_FC },
          connector: { type: "geojson", data: EMPTY_FC },
          tether: { type: "geojson", data: EMPTY_FC },
          userAccuracy: { type: "geojson", data: EMPTY_FC },
          [USER_LOCATION_SOURCE_ID]: { type: "geojson", data: EMPTY_FC },
        },
        layers: [
          // Soft Apple-Maps-style background canvas
          {
            id: "bg-canvas",
            type: "background",
            paint: { "background-color": "#E6EDF4" },
          },
          // High-Res Satellite Raster Layer (Esri World Imagery with smooth MapLibre overzoom past z17)
          {
            id: "raster-satellite",
            type: "raster",
            source: "satelliteTiles",
            layout: { visibility: "none" },
            paint: { "raster-fade-duration": 200 },
          },
          // 2D Road Raster Layer (OSM Standard Street Map with smooth MapLibre overzoom past z18)
          {
            id: "raster-street",
            type: "raster",
            source: "streetTiles",
            layout: { visibility: "none" },
            paint: { "raster-fade-duration": 200 },
          },
          // Inverse Campus Mask for Satellite & 2D Road modes (hides external tiles outside hospital perimeter)
          {
            id: "campus-inverse-mask",
            type: "fill",
            source: "campusMask",
            layout: { visibility: "none" },
            paint: {
              "fill-color": "#E6EDF4",
              "fill-opacity": 1,
            },
          },
          // Hospital Campus Ground (OSM way/494975554)
          {
            id: "campus-ground",
            type: "fill",
            source: "campus",
            paint: {
              "fill-color": "#F8FAFC",
              "fill-opacity": 1,
            },
          },
          {
            id: "campus-outline",
            type: "line",
            source: "campus",
            paint: {
              "line-color": "#94A3B8",
              "line-width": 2.2,
              "line-dasharray": [3, 1.5],
            },
          },
          // Manicured hospital lawns & green zones
          {
            id: "greens-fill",
            type: "fill",
            source: "greens",
            paint: {
              "fill-color": "#C6F6D5",
              "fill-opacity": 0.85,
            },
          },
          {
            id: "greens-outline",
            type: "line",
            source: "greens",
            paint: {
              "line-color": "#86EFAC",
              "line-width": 1.2,
            },
          },
          // Hospital Pond (OSM way/494975546)
          {
            id: "water-fill",
            type: "fill",
            source: "water",
            paint: {
              "fill-color": "#BAE6FD",
              "fill-opacity": 0.95,
            },
          },
          {
            id: "water-outline",
            type: "line",
            source: "water",
            paint: {
              "line-color": "#38BDF8",
              "line-width": 1.8,
            },
          },
          // Parking Zones
          {
            id: "parking-fill",
            type: "fill",
            source: "parking",
            paint: {
              "fill-color": "#DCE5EF",
              "fill-opacity": 0.95,
            },
          },
          {
            id: "parking-outline",
            type: "line",
            source: "parking",
            paint: {
              "line-color": "#94A3B8",
              "line-width": 1.3,
              "line-dasharray": [2, 2],
            },
          },
          ...visualRoadLayers,
          // Admin-created Ground-Level Walkway / Hospital Road Network (subtle light-gray footpaths below 3D buildings & active route)
          {
            id: "walkway-network-casing",
            type: "line",
            source: "walkwayNetwork",
            filter: ["==", ["get", "segment_kind"], "outdoor"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: publicWalkwayPaint(mapViewMode, hasActiveRoute, "casing"),
          },
          {
            id: "walkway-network-fill",
            type: "line",
            source: "walkwayNetwork",
            filter: ["==", ["get", "segment_kind"], "outdoor"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: publicWalkwayPaint(mapViewMode, hasActiveRoute, "outdoor"),
          },
          // Covered Walkway Network (ทางเชื่อมอาคารมีหลังคา — warm amber-orange & sky glow)
          {
            id: "covered-walkway-casing",
            type: "line",
            source: "coveredWalkwayLines",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 9,
              "line-opacity": 0.9,
            },
          },
          {
            id: "covered-walkway-line",
            type: "line",
            source: "coveredWalkwayLines",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FB923C",
              "line-width": 5,
              "line-opacity": 0.85,
              "line-dasharray": [2.2, 1.2],
            },
          },
          // Flat roofs and canopies reuse the actual Studio polygons in world units.
          {
            id: "street-walkways",
            type: "fill",
            source: "walkways",
            layout: { visibility: "none" },
            paint: { "fill-color": ["coalesce", ["get", "color"], "#FDBA74"] },
          },
          {
            id: "street-walkways-outline",
            type: "line",
            source: "walkways",
            layout: { visibility: "none" },
            paint: { "line-color": "#FB923C", "line-width": 0.8 },
          },
          {
            id: "street-trees",
            type: "fill",
            source: "trees",
            layout: { visibility: "none" },
            paint: { "fill-color": ["coalesce", ["get", "color"], "#4D9A3D"] },
          },
          // Subtle ground shadows underneath 3D buildings
          {
            id: "buildings-shadow",
            type: "fill",
            source: "buildings",
            paint: {
              "fill-color": "#0F172A",
              "fill-opacity": 0.14,
              "fill-translate": [5, 6],
            },
          },
          {
            id: "street-buildings",
            type: "fill",
            source: "streetBuildings",
            filter: ["==", ["get", "surface"], "fill"],
            layout: { visibility: "none" },
            paint: {
              "fill-antialias": false,
              "fill-color": [
                "case",
                ["boolean", ["get", "is_target"], false], "#BE123C",
                ["any", ["boolean", ["feature-state", "hover"], false],
                  ["boolean", ["get", "is_selected"], false]], "#14B8A6",
                ["get", "color"],
              ],
            },
          },
          {
            id: "street-outline",
            type: "line",
            source: "streetBuildings",
            filter: ["==", ["get", "surface"], "outline"],
            layout: { visibility: "none", "line-join": "round" },
            paint: { "line-color": "#334155", "line-width": 1.5, "line-opacity": 0.85 },
          },
          // Satellite keeps the original translucent, per-block footprints.
          {
            id: "buildings-2d-fill",
            type: "fill",
            source: "buildings",
            layout: { visibility: "none" },
            paint: {
              "fill-color": [
                "case",
                ["boolean", ["get", "is_target"], false],
                "#BE123C",
                ["boolean", ["feature-state", "hover"], false],
                "#14B8A6",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ],
              "fill-opacity": 0.65,
            },
          },
          // Crisp architectural footprint outline (isometric wall-map style)
          {
            id: "buildings-outline",
            type: "line",
            source: "buildings",
            paint: {
              "line-color": "#475569",
              "line-width": 1.1,
              "line-opacity": 0.55,
            },
          },
          // Stylized 3D Trees (matching isometric wall map greenery)
          {
            id: "trees-3d",
            type: "fill-extrusion",
            source: "trees",
            paint: {
              "fill-extrusion-color": ["coalesce", ["get", "color"], "#4D9A3D"],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 6],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 2],
              "fill-extrusion-opacity": 1,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // Real-Time GPS Accuracy Halo Ring (positioned beneath route lines and 3D buildings)
          {
            id: "user-accuracy-fill",
            type: "fill",
            source: "userAccuracy",
            paint: {
              "fill-color": "#0EA5E9",
              "fill-opacity": 0.13,
            },
          },
          {
            id: "user-accuracy-outline",
            type: "line",
            source: "userAccuracy",
            paint: {
              "line-color": "#0284C7",
              "line-width": 1.25,
              "line-opacity": 0.36,
            },
          },
          // Solid 3D Buildings (Opaque 1.0 avoids offscreen FBO compositing; dynamically filtered via applyGhost)
          {
            id: "buildings-3d",
            type: "fill-extrusion",
            source: "buildings",
            filter: [
              "all",
              ["!=", ["get", "__xrayKey"], "__none__"],
              ["==", ["coalesce", ["get", "opacity_bucket"], 10], 10],
            ],
            paint: {
              "fill-extrusion-color": [
                "case",
                ["boolean", ["get", "is_target"], false],
                "#BE123C",
                ["boolean", ["feature-state", "hover"], false],
                "#14B8A6",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 12],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 0],
              "fill-extrusion-opacity": 1,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // Covered 3D Walkways Canopy (placed above solid buildings & below translucent layers)
          {
            id: "walkways-3d",
            type: "fill-extrusion",
            source: "walkways",
            paint: {
              "fill-extrusion-color": ["coalesce", ["get", "color"], "#FDBA74"],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 4.0],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 2.6],
              "fill-extrusion-opacity": 0.48,
            },
          },
          // Per-Block Opacity Bucket Layers (10% - 90% stepped layers; default hidden until features populate a bucket)
          ...BUILDING_OPACITY_BUCKETS.map((bucket) => ({
            id: `buildings-3d-op-${bucket}`,
            type: "fill-extrusion" as const,
            source: "buildings",
            layout: { visibility: "none" as const },
            filter: [
              "all",
              ["!=", ["get", "__xrayKey"], "__none__"],
              ["==", ["get", "opacity_bucket"], bucket],
            ] as maplibregl.FilterSpecification,
            paint: {
              "fill-extrusion-color": [
                "case",
                ["boolean", ["get", "is_target"], false],
                "#BE123C",
                ["boolean", ["feature-state", "hover"], false],
                "#14B8A6",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ] as maplibregl.ExpressionSpecification,
              "fill-extrusion-height": [
                "coalesce",
                ["get", "height"],
                12,
              ] as maplibregl.ExpressionSpecification,
              "fill-extrusion-base": [
                "coalesce",
                ["get", "base_height"],
                0,
              ] as maplibregl.ExpressionSpecification,
              "fill-extrusion-opacity": bucket / 10,
              "fill-extrusion-vertical-gradient": true,
            },
          })),
          // Translucent 3D Buildings (clean glass 0.18 opacity when occluding camera-to-character ray)
          {
            id: "buildings-3d-translucent",
            type: "fill-extrusion",
            source: "buildings",
            layout: { visibility: "none" },
            filter: ["==", ["get", "__xrayKey"], "__none__"],
            paint: {
              "fill-extrusion-color": [
                "case",
                ["boolean", ["get", "is_target"], false],
                "#BE123C",
                ["boolean", ["feature-state", "hover"], false],
                "#14B8A6",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 12],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 0],
              "fill-extrusion-opacity": 0.18,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // Indoor paths overlay roofs, while navigation and labels stay on top.
          {
            id: "walkway-network-indoor-fill",
            type: "line",
            source: "walkwayNetwork",
            filter: ["==", ["get", "segment_kind"], "indoor"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: publicWalkwayPaint(mapViewMode, hasActiveRoute, "indoor"),
          },
          // Already-walked Navigation Segment (Faded Slate Gray during Active Navigation)
          {
            id: "route-passed-casing",
            type: "line",
            source: "routePassed",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 9.5,
              "line-opacity": 0.78,
            },
          },
          {
            id: "route-passed-line",
            type: "line",
            source: "routePassed",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#94A3B8",
              "line-width": 5.5,
              "line-opacity": 0.85,
            },
          },
          // Active Navigation Walking Route — Dual-Layer Cinematic GPS Ribbon (soft outer glow + crisp core)
          {
            id: "route-glow",
            type: "line",
            source: "route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#38BDF8",
              "line-width": 20,
              "line-blur": 8,
              "line-opacity": 0.36,
            },
          },
          {
            id: "route-casing",
            type: "line",
            source: "route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 11.5,
              "line-opacity": 0.96,
            },
          },
          {
            id: "route-line",
            type: "line",
            source: "route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#0EA5E9",
              "line-width": 6.5,
              "line-opacity": 1,
            },
          },
          {
            id: "route-arrows",
            type: "symbol",
            source: "route",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: {
              "symbol-placement": "line",
              "symbol-spacing": 46,
              "icon-image": "route-arrow",
              "icon-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                0.55,
                18,
                0.85,
                20,
                1.05,
              ],
              "icon-rotation-alignment": "map",
              "icon-pitch-alignment": "map",
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            },
            paint: {
              "icon-opacity": 0.96,
            },
          },
          {
            id: "route-indoor-point",
            type: "circle",
            source: "route",
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": 8,
              "circle-color": "#0EA5E9",
              "circle-stroke-width": 3,
              "circle-stroke-color": "#FFFFFF",
            },
          },
          // Mock GPS Snap-to-Path Tether Line
          {
            id: "mock-tether",
            type: "line",
            source: "tether",
            paint: {
              "line-color": "#F59E0B",
              "line-width": 2.5,
              "line-dasharray": [2, 2],
            },
          },
          // X-Ray Route Overlay (renders above 3D buildings so walking path stays readable even behind building corners)
          {
            id: "route-xray-line",
            type: "line",
            source: "route",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#38BDF8",
              "line-width": 3.5,
              "line-opacity": 0.72,
              "line-dasharray": [2.2, 1.8],
            },
          },
          // Off-Path Dashed Connector (guides user from actual GPS position to the closest snapped point on custom walkway)
          {
            id: "offpath-connector-casing",
            type: "line",
            source: "connector",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 7.5,
              "line-opacity": 0.9,
            },
          },
          {
            id: "offpath-connector-line",
            type: "line",
            source: "connector",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#0F766E",
              "line-width": 4,
              "line-opacity": 0.95,
              "line-dasharray": [1.8, 1.8],
            },
          },
          {
            id: "offpath-connector-entry",
            type: "circle",
            source: "connector",
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": 6,
              "circle-color": "#0EA5E9",
              "circle-stroke-width": 2.5,
              "circle-stroke-color": "#FFFFFF",
            },
          },
          // === MAPLIBRE SYMBOL LAYERS (High-Contrast Thai Labels, 2-Tier Hierarchy & Correct Collision Order) ===
          // NOTE: MapLibre places symbol layers in REVERSE array order (later layers win collisions).
          // Order: Entrances/Parking (lowest) -> Tier 2 Secondary -> Tier 1 Primary (highest).
          {
            id: "labels-entrances-parking",
            type: "symbol",
            source: "entrances",
            minzoom: 16.9,
            layout: {
              "text-field": ["get", "name"],
              "text-font": ["Noto Sans Bold"],
              "text-size": 11.5,
              "text-line-height": 1.28,
              "text-max-width": 12,
              "text-anchor": "center",
              "text-allow-overlap": false,
              "text-padding": 5,
              "symbol-sort-key": 50,
            },
            paint: {
              "text-color": [
                "match",
                ["get", "kind"],
                "parking",
                "#1D4ED8",
                "water",
                "#0369A1",
                "#0F766E",
              ],
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2.2,
              "text-halo-blur": 0.5,
            },
          },
          // Tier 2: Secondary & Support Buildings (never hides Tier 1 labels)
          {
            id: "labels-buildings-secondary",
            type: "symbol",
            source: "buildingLabels",
            minzoom: 16.0,
            filter: [
              "!=",
              ["coalesce", ["get", "tier"], ["get", "priority"], 2],
              1,
            ],
            layout: {
              "text-field": [
                "coalesce",
                ["get", "display_label"],
                ["get", "short_name"],
                ["get", "name"],
              ],
              "text-font": ["Noto Sans Bold"],
              "text-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                16.5,
                12.5,
                17.5,
                14,
                19,
                15.5,
              ],
              "text-line-height": 1.28,
              "text-max-width": 14,
              "text-anchor": "center",
              "text-allow-overlap": false,
              "text-ignore-placement": false,
              "text-padding": 6,
              "symbol-sort-key": ["coalesce", ["get", "sort_key"], 25],
            },
            paint: {
              "text-color": "#0F172A",
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2.2,
              "text-halo-blur": 0.5,
            },
          },
          // Tier 1: Primary Landmark & Clinical Buildings (top placement priority; always wins collisions)
          {
            id: "labels-buildings-primary",
            type: "symbol",
            source: "buildingLabels",
            minzoom: 15,
            filter: [
              "==",
              ["coalesce", ["get", "tier"], ["get", "priority"], 2],
              1,
            ],
            layout: {
              "text-field": [
                "coalesce",
                ["get", "display_label"],
                ["get", "short_name"],
                ["get", "name"],
              ],
              "text-font": ["Noto Sans Bold"],
              "text-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                16.5,
                [
                  "case",
                  [
                    "any",
                    ["==", ["get", "is_target"], true],
                    ["==", ["get", "is_selected"], true],
                  ],
                  15.5,
                  14,
                ],
                17.5,
                [
                  "case",
                  [
                    "any",
                    ["==", ["get", "is_target"], true],
                    ["==", ["get", "is_selected"], true],
                  ],
                  17.5,
                  16,
                ],
                19,
                [
                  "case",
                  [
                    "any",
                    ["==", ["get", "is_target"], true],
                    ["==", ["get", "is_selected"], true],
                  ],
                  19.5,
                  18,
                ],
              ],
              "text-line-height": 1.28,
              "text-max-width": 14,
              "text-anchor": "center",
              "text-allow-overlap": false,
              "text-ignore-placement": false,
              "text-padding": 8,
              "symbol-sort-key": ["coalesce", ["get", "sort_key"], 10],
            },
            paint: {
              "text-color": "#0F172A",
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2.2,
              "text-halo-blur": 0.5,
            },
          },
          // === TOP-MOST WEBGL USER LOCATION LAYERS (Above all buildings, routes, and labels; zero DOM flicker) ===
          {
            id: USER_LOCATION_CONE_LAYER_ID,
            type: "symbol",
            source: USER_LOCATION_SOURCE_ID,
            layout: {
              "icon-image": [
                "case",
                ["boolean", ["get", "isMock"], false],
                USER_CONE_MOCK_IMG,
                USER_CONE_LIVE_IMG,
              ],
              "icon-size": 1,
              "icon-anchor": "center",
              "icon-rotate": ["coalesce", ["get", "heading"], 0],
              "icon-rotation-alignment": "map",
              "icon-pitch-alignment": "map",
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "icon-keep-upright": false,
              "icon-padding": 0,
              "symbol-z-order": "source",
            },
            paint: {
              "icon-opacity": ["coalesce", ["get", "opacity"], 1],
              "icon-opacity-transition": { duration: 0, delay: 0 },
              "icon-translate-transition": { duration: 0, delay: 0 },
            },
          },
          {
            id: USER_LOCATION_CHEVRON_LAYER_ID,
            type: "symbol",
            source: USER_LOCATION_SOURCE_ID,
            layout: {
              "icon-image": [
                "case",
                ["boolean", ["get", "isMock"], false],
                USER_CHEVRON_MOCK_IMG,
                USER_CHEVRON_LIVE_IMG,
              ],
              "icon-size": 1.04,
              "icon-anchor": "center",
              "icon-rotate": ["coalesce", ["get", "heading"], 0],
              "icon-rotation-alignment": "map",
              "icon-pitch-alignment": "map",
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "icon-keep-upright": false,
              "icon-padding": 0,
              "symbol-z-order": "source",
            },
            paint: {
              "icon-opacity": ["coalesce", ["get", "opacity"], 1],
              "icon-opacity-transition": { duration: 0, delay: 0 },
              "icon-translate-transition": { duration: 0, delay: 0 },
            },
          },
        ],
      },
    });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "bottom-right"
    );

    map.on("style.load", () => {
      registerUserLocationImages(map);
    });

    map.on("styleimagemissing", (e) => {
      if (
        e.id === USER_CONE_LIVE_IMG ||
        e.id === USER_CONE_MOCK_IMG ||
        e.id === USER_CHEVRON_LIVE_IMG ||
        e.id === USER_CHEVRON_MOCK_IMG
      ) {
        registerUserLocationImages(map);
        return;
      }
      if (e.id !== "route-arrow" || map.hasImage("route-arrow")) return;
      registerRouteArrowImage(map);
    });

    map.on("load", () => {
      registerUserLocationImages(map);
      // Configure warm directional sunlight & soft atmospheric horizon sky/fog (safe fallback if unsupported)
      try {
        (
          map as unknown as {
            setLight?: (opts: Record<string, unknown>) => void;
          }
        ).setLight?.({
          anchor: "viewport",
          color: "#fff8f0",
          intensity: 0.45,
          position: [1.5, 190, 45],
        });
      } catch {
        // Fallback to style.light
      }
      try {
        (
          map as unknown as {
            setSky?: (opts: Record<string, unknown>) => void;
          }
        ).setSky?.({
          "sky-color": "#BAE6FD",
          "sky-horizon-blend": 0.48,
          "horizon-color": "#F0F9FF",
          "horizon-fog-blend": 0.6,
          "fog-color": "#E2E8F0",
          "fog-ground-blend": 0.72,
        });
      } catch {
        // Ignore if MapLibre build does not support setSky
      }
      setMapReady(true);
    });

    // Keep 3D character world-scaled on every zoom frame & keep pinch-zoom synced with active nav zoom ref
    map.on("zoom", (e) => {
      const z = map.getZoom();
      updateCharacterWorldScaleRef.current(z);
      if (
        e.originalEvent &&
        isNavigatingRef.current &&
        followUserRef.current &&
        !isPreviewingRouteRef.current
      ) {
        if (navCameraViewRef.current === "top") {
          topZoomRef.current = clampTopZoom(z);
        } else {
          chaseZoomRef.current = clampChaseZoom(z);
        }
      }
    });

    // Re-evaluate geometric camera-to-character X-Ray during any camera movement (throttled ~85ms, zero setState)
    map.on("move", () => {
      if (!isNavigatingRef.current || isPreviewingRouteRef.current) return;
      const pose = latestLivePoseRef.current;
      const targetCoords = pose?.coords ?? displayOriginCoordsRef.current;
      const targetHeading = pose?.headingDeg ?? userHeadingDegRef.current;
      applyGhostRef.current(targetCoords, targetHeading);
    });

    map.on("rotate", () => {
      const b = ((Math.round(map.getBearing()) % 360) + 360) % 360;
      if (compassIconRef.current) {
        compassIconRef.current.style.transform = `rotate(${-b}deg)`;
      }
      // Avoid 60fps React re-renders during Active Navigation or Route Preview rotation
      if (isNavigatingRef.current || isPreviewingRouteRef.current) return;
      const now = performance.now();
      if (now - lastRotateStateAtRef.current >= 120) {
        lastRotateStateAtRef.current = now;
        setIsRotated(Math.abs(b) > 2 && Math.abs(b - 360) > 2);
      }
    });

    map.on("rotateend", () => {
      if (isNavigatingRef.current || isPreviewingRouteRef.current) return;
      const b = ((Math.round(map.getBearing()) % 360) + 360) % 360;
      setIsRotated(Math.abs(b) > 2 && Math.abs(b - 360) > 2);
    });

    // Unlock follow-cam & halt compass camera rAF immediately on intentional pan/drag away
    map.on("dragstart", (e) => {
      const orig = e.originalEvent as
        | (MouseEvent & { touches?: TouchList })
        | undefined;
      if (!orig) return;
      userInteractedSinceQrFocusRef.current = true;
      if (
        orig.button === 2 ||
        (typeof orig.buttons === "number" && (orig.buttons & 2) !== 0) ||
        orig.ctrlKey ||
        (orig.touches && orig.touches.length >= 2)
      ) {
        return;
      }
      followUserRef.current = false;
      stopCompassCameraLoopRef.current();
      liveGlideRef.current.followCamera = false;
      onChangeFollowUserRef.current(false);
    });

    // Unlock follow-cam & halt compass camera rAF immediately when user manually rotates the map
    map.on("rotatestart", (e) => {
      if (!e.originalEvent) return;
      userInteractedSinceQrFocusRef.current = true;
      followUserRef.current = false;
      stopCompassCameraLoopRef.current();
      liveGlideRef.current.followCamera = false;
      onChangeFollowUserRef.current(false);
    });

    // Track manual zoom/pitch gestures so QR landing re-centering never hijacks user camera control
    map.on("zoomstart", (e) => {
      if (e.originalEvent) {
        userInteractedSinceQrFocusRef.current = true;
      }
    });

    map.on("pitchstart", (e) => {
      if (e.originalEvent) {
        userInteractedSinceQrFocusRef.current = true;
      }
    });

    // Locked zoom control: mouse wheel & +/- buttons adjust active perspective zoom without unlocking follow-cam
    const applyLockedChaseZoomDelta = (deltaZoom: number) => {
      const activeView = navCameraViewRef.current;
      let nextZoom: number;
      if (activeView === "top") {
        nextZoom = clampTopZoom(topZoomRef.current + deltaZoom);
        topZoomRef.current = nextZoom;
      } else {
        nextZoom = clampChaseZoom(chaseZoomRef.current + deltaZoom);
        chaseZoomRef.current = nextZoom;
      }
      if (!isSimulatingWalkRef.current) {
        const pose = latestLivePoseRef.current;
        const targetCoords = pose?.coords ?? displayOriginCoordsRef.current;
        const targetHeading = pose?.headingDeg ?? userHeadingDegRef.current;
        const navCam = getActiveNavCameraConfig(
          activeView,
          nextZoom,
          mapViewModeRef.current
        );
        const lookAhead = offsetCoordsAlongBearing(
          targetCoords,
          targetHeading,
          navCam.lookAheadMeters
        );
        map.easeTo({
          center: [lookAhead[1], lookAhead[0]],
          zoom: navCam.zoom,
          pitch: navCam.pitch,
          padding: navCam.padding,
          duration: 220,
          essential: true,
        });
      }
    };

    const chaseWheelCanvasEl = map.getCanvas();
    const handleLockedWheel = (ev: WheelEvent) => {
      if (
        !isNavigatingRef.current ||
        !followUserRef.current ||
        isPreviewingRouteRef.current
      ) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      const mag = Math.min(0.65, Math.max(0.2, Math.abs(ev.deltaY) / 300));
      applyLockedChaseZoomDelta(ev.deltaY < 0 ? mag : -mag);
    };
    chaseWheelCanvasEl.addEventListener("wheel", handleLockedWheel, {
      passive: false,
      capture: true,
    });

    const chaseZoomContainerEl = containerRef.current;
    const handleLockedZoomButtonClick = (ev: MouseEvent) => {
      if (
        !isNavigatingRef.current ||
        !followUserRef.current ||
        isPreviewingRouteRef.current
      ) {
        return;
      }
      const target = ev.target as HTMLElement | null;
      const zoomInBtn = target?.closest(".maplibregl-ctrl-zoom-in");
      const zoomOutBtn = target?.closest(".maplibregl-ctrl-zoom-out");
      if (!zoomInBtn && !zoomOutBtn) return;
      ev.preventDefault();
      ev.stopPropagation();
      applyLockedChaseZoomDelta(zoomInBtn ? 0.65 : -0.65);
    };
    chaseZoomContainerEl.addEventListener(
      "click",
      handleLockedZoomButtonClick,
      true
    );

    // Single throttled hover handler across active building layers only (desktop fine-pointer devices only)
    const activeHoverLayers = () => {
      if (mapViewModeRef.current === "street") return ["street-buildings"];
      if (mapViewModeRef.current === "satellite") return ["buildings-2d-fill"];
      const activeBucketLayers = Array.from(
        activeOpacityBucketsRef.current,
        (b) => `buildings-3d-op-${b}`
      );
      return hasTranslucentBuildingsRef.current
        ? ["buildings-3d", ...activeBucketLayers, "buildings-3d-translucent"]
        : ["buildings-3d", ...activeBucketLayers];
    };

    const hasFinePointer =
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function" ||
      window.matchMedia("(pointer: fine)").matches;

    if (hasFinePointer) {
      map.on("mousemove", (e) => {
        if (
          isNavigatingRef.current ||
          isPreviewingRouteRef.current ||
          map.isMoving()
        ) {
          return;
        }
        const now = performance.now();
        if (now - lastHoverMoveAtRef.current < 80) return;
        lastHoverMoveAtRef.current = now;

        const hits = map.queryRenderedFeatures(e.point, {
          layers: activeHoverLayers(),
        });
        const clearHovered = () => {
          for (const hid of hoveredIdsRef.current) {
            map.setFeatureState(
              { source: hoverSourceRef.current, id: hid },
              { hover: false }
            );
          }
          hoveredIdsRef.current = [];
          if (hoveredIdRef.current !== null) {
            map.setFeatureState(
              { source: hoverSourceRef.current, id: hoveredIdRef.current },
              { hover: false }
            );
            hoveredIdRef.current = null;
          }
        };

        const feat = hits[0];
        if (!feat || feat.id === undefined) {
          map.getCanvas().style.cursor = mockGpsRef.current ? "crosshair" : "";
          clearHovered();
          return;
        }

        map.getCanvas().style.cursor = mockGpsRef.current
          ? "crosshair"
          : "pointer";
        const featGroupId =
          typeof feat.properties?.group_id === "string" &&
          feat.properties.group_id.trim().length > 0
            ? feat.properties.group_id
            : null;
        const nextHoverIds = feat.source === "buildings" && featGroupId
          ? groupFeatureIdsRef.current.get(featGroupId) || [feat.id]
          : [feat.id];
        if (
          hoverSourceRef.current === feat.source &&
          hoveredIdRef.current === feat.id &&
          hoveredIdsRef.current.length === nextHoverIds.length
        ) {
          return;
        }
        clearHovered();
        hoverSourceRef.current = feat.source;
        hoveredIdRef.current = feat.id;
        hoveredIdsRef.current = nextHoverIds;
        for (const hid of nextHoverIds) {
          map.setFeatureState(
            { source: hoverSourceRef.current, id: hid },
            { hover: true }
          );
        }
      });
    }

    const handleCanvasMouseLeave = () => {
      if (isNavigatingRef.current) return;
      map.getCanvas().style.cursor = mockGpsRef.current ? "crosshair" : "";
      for (const hid of hoveredIdsRef.current) {
        map.setFeatureState(
          { source: hoverSourceRef.current, id: hid },
          { hover: false }
        );
      }
      hoveredIdsRef.current = [];
      if (hoveredIdRef.current !== null) {
        map.setFeatureState(
          { source: hoverSourceRef.current, id: hoveredIdRef.current },
          { hover: false }
        );
        hoveredIdRef.current = null;
      }
    };
    const canvasEl = map.getCanvas();
    canvasEl.addEventListener("mouseleave", handleCanvasMouseLeave);

    const clearWebglLostTimer = () => {
      if (webglLostTimerRef.current !== null) {
        window.clearTimeout(webglLostTimerRef.current);
        webglLostTimerRef.current = null;
      }
    };

    const handleWebglContextLost = (ev: Event) => {
      ev.preventDefault();
      wasLiveGlideActiveBeforeLossRef.current = liveGlideRef.current.active;
      wasCompassLoopActiveBeforeLossRef.current =
        compassCameraRef.current.isRotating;
      stopLiveGlideLoopRef.current(false);
      stopCompassCameraLoopRef.current();
      setWebglContextLost(true);
      setWebglLostTooLong(false);
      clearWebglLostTimer();
      webglLostTimerRef.current = window.setTimeout(() => {
        webglLostTimerRef.current = null;
        setWebglLostTooLong(true);
      }, 6000);
    };

    const handleWebglContextRestored = () => {
      clearWebglLostTimer();
      setWebglContextLost(false);
      setWebglLostTooLong(false);

      // Re-register GPU canvas textures & reset diff caches so active route, markers, and camera re-sync cleanly
      registerUserLocationImages(map);
      registerRouteArrowImage(map);
      lastRouteSyncRef.current = {
        routeRef: null,
        isNav: false,
        traveledM: -999,
        hasArrived: false,
      };
      lastGhostKeyRef.current = "__init__";
      nextTurnCacheKeyRef.current = "";
      userLocationRenderRef.current.visible = false;
      userLocationRenderRef.current.lastPushedLat = Number.NaN;
      userLocationRenderRef.current.lastPushedLng = Number.NaN;
      userLocationRenderRef.current.lastPushedHeading = Number.NaN;
      accHasDataRef.current = false;
      tetherHasDataRef.current = false;
      connectorHasDataRef.current = false;

      try {
        map.resize();
        map.jumpTo({
          center: map.getCenter(),
          zoom: map.getZoom(),
          bearing: map.getBearing(),
          pitch: map.getPitch(),
        });
        map.triggerRepaint();
      } catch {
        // Ignore transient MapLibre state errors during GPU restore
      }

      setWebglRestoreTick((n) => n + 1);

      const shouldResumeGlide =
        wasLiveGlideActiveBeforeLossRef.current &&
        isNavigatingRef.current &&
        liveGlideRef.current.active;
      const shouldResumeCompass =
        wasCompassLoopActiveBeforeLossRef.current &&
        followUserRef.current &&
        headingUpModeRef.current;
      wasLiveGlideActiveBeforeLossRef.current = false;
      wasCompassLoopActiveBeforeLossRef.current = false;

      if (shouldResumeGlide) {
        ensureLiveGlideRunningRef.current?.();
      } else if (shouldResumeCompass) {
        ensureCompassCameraRunningRef.current?.(
          compassCameraRef.current.targetBearingDeg
        );
      }
    };

    canvasEl.addEventListener("webglcontextlost", handleWebglContextLost);
    canvasEl.addEventListener("webglcontextrestored", handleWebglContextRestored);

    // Click handlers across solid, translucent 3D, and 2D building layers
    for (const layerId of BUILDING_INTERACTIVE_LAYERS) {
      map.on("click", layerId, (e) => {
        if (mockGpsRef.current) {
          onMockMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
          return;
        }
        const feat = e.features?.[0];
        if (!feat) return;
        const props = feat.properties as unknown as Building3DProps;
        const linkedNode =
          nodeByFeatureIdRef.current.get(props.id) ||
          (props.parent_id
            ? nodeByFeatureIdRef.current.get(props.parent_id)
            : undefined);
        if (linkedNode) {
          setSelectedCampusInfo(null);
          onSelectBuildingRef.current(linkedNode);
        } else if (props.group_name?.trim()) {
          setSelectedCampusInfo({
            ...props,
            name: props.group_name.trim(),
            short_name: props.group_name.trim(),
          });
        } else if (props.is_blank && !props.short_name?.trim()) {
          setSelectedCampusInfo(null);
        } else {
          setSelectedCampusInfo(props);
        }
      });
    }

    // Click on open ground (for Mock GPS positioning or dismissing info card)
    map.on("click", (e) => {
      const hits = map.queryRenderedFeatures(e.point, {
        layers: BUILDING_INTERACTIVE_LAYERS,
      });
      if (hits.length > 0) return;

      if (mockGpsRef.current) {
        onMockMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
      } else {
        setSelectedCampusInfo(null);
      }
    });

    mapRef.current = map;

    let resizeRafId: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeRafId !== null) return;
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        map.resize();
      });
    });
    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      chaseWheelCanvasEl.removeEventListener("wheel", handleLockedWheel, true);
      chaseZoomContainerEl.removeEventListener(
        "click",
        handleLockedZoomButtonClick,
        true
      );
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
      }
      clearWebglLostTimer();
      canvasEl.removeEventListener("mouseleave", handleCanvasMouseLeave);
      canvasEl.removeEventListener("webglcontextlost", handleWebglContextLost);
      canvasEl.removeEventListener(
        "webglcontextrestored",
        handleWebglContextRestored
      );
      resizeObserver.disconnect();
      userMarkerRef.current?.remove();
      rawGhostMarkerRef.current?.remove();
      avatarGroundMarkerRef.current?.remove();
      avatarGroundMarkerRef.current = null;
      activeOpacityBucketsRef.current = new Set();
      targetMarkerRef.current?.remove();
      focusedMarkerRef.current?.remove();
      nextTurnMarkerRef.current?.remove();
      nextTurnMarkerRef.current = null;
      nextTurnCacheKeyRef.current = "";
      lastGhostKeyRef.current = "__init__";
      lastGhostPointRef.current = null;
      hasTranslucentBuildingsRef.current = false;
      accHasDataRef.current = false;
      tetherHasDataRef.current = false;
      connectorHasDataRef.current = false;
      userLocationRenderRef.current = {
        visible: false,
        coords: null,
        smoothedHeadingDeg: 0,
        headingInitialized: false,
        isMock: false,
        opacity: 1,
        lastHeadingUpdateAt: 0,
        lastPushedLat: Number.NaN,
        lastPushedLng: Number.NaN,
        lastPushedHeading: Number.NaN,
        lastPushedIsMock: false,
        lastPushedOpacity: 1,
      };
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [dataset]);

  // Update cursor dynamically when Mock GPS toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.getCanvas().style.cursor = mockGpsEnabled ? "crosshair" : "";
  }, [mockGpsEnabled, mapReady]);

  // Instant Layer & Pitch Switch across 3D / Satellite / 2D Road on the SAME MapLibre instance
  // Preserves center, zoom, bearing, route, GPS marker, focused building, and campus bounds!
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const is3D = mapViewMode === "3d";
    const isSat = mapViewMode === "satellite";
    const isStreet = mapViewMode === "street";

    const setVis = (layerId: string, visible: boolean) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(
          layerId,
          "visibility",
          visible ? "visible" : "none"
        );
      }
    };

    // 1. Toggle raster base layers & inverse campus mask
    setVis("raster-satellite", isSat);
    setVis("raster-street", isStreet);
    setVis("campus-inverse-mask", isSat || isStreet);

    for (const layer of CAMPUS_SURFACE_LAYERS) setVis(layer, !isSat);
    for (const layer of STREET_ONLY_LAYERS) setVis(layer, isStreet);
    setVis("buildings-outline", !isStreet);
    // Offer all Studio labels at the campus overview, keeping collision detection.
    map.setLayerZoomRange("labels-entrances-parking", isStreet ? DEFAULT_3D_ZOOM : 16.9, 24);

    // Never carry a street hover into another mode or back on return.
    if (hoverSourceRef.current !== (isStreet ? "streetBuildings" : "buildings")) {
      for (const id of hoveredIdsRef.current) {
        map.setFeatureState({ source: hoverSourceRef.current, id }, { hover: false });
      }
      hoveredIdsRef.current = [];
      hoveredIdRef.current = null;
      map.getCanvas().style.cursor = "";
    }

    // Only 3D uses extrusion, shadows and opacity buckets.
    for (const id of VECTOR_3D_ONLY_LAYERS) {
      if (id === "buildings-3d-translucent") {
        setVis(id, is3D && hasTranslucentBuildingsRef.current);
      } else if (id.startsWith("buildings-3d-op-")) {
        const bucketNum = Number(id.slice("buildings-3d-op-".length));
        setVis(id, is3D && activeOpacityBucketsRef.current.has(bucketNum));
      } else {
        setVis(id, is3D);
      }
    }
    setVis("buildings-2d-fill", isSat);

    // 3. Tune 2D footprint & outline styling per mode
    if (map.getLayer("buildings-2d-fill")) {
      map.setPaintProperty("buildings-2d-fill", "fill-opacity", isSat ? 0.22 : 0.65);
    }
    if (map.getLayer("buildings-outline")) {
      map.setPaintProperty(
        "buildings-outline",
        "line-color",
        isSat ? "#FFFFFF" : isStreet ? "#334155" : "#475569"
      );
      map.setPaintProperty(
        "buildings-outline",
        "line-width",
        isSat ? 1.8 : isStreet ? 1.5 : 1.1
      );
      map.setPaintProperty(
        "buildings-outline",
        "line-opacity",
        isSat ? 0.92 : isStreet ? 0.85 : 0.55
      );
    }
    if (map.getLayer("campus-outline")) {
      map.setPaintProperty(
        "campus-outline",
        "line-color",
        isSat ? "#14B8A6" : isStreet ? "#0F766E" : "#94A3B8"
      );
      map.setPaintProperty(
        "campus-outline",
        "line-width",
        is3D ? 2.2 : 2.6
      );
    }

    // 3b. Keep uniform crisp #0F172A text across 3D, Satellite, and Street modes with stronger white halo on Satellite imagery
    for (const labelLayerId of [
      "labels-buildings-primary",
      "labels-buildings-secondary",
    ]) {
      if (map.getLayer(labelLayerId)) {
        map.setPaintProperty(labelLayerId, "text-color", "#0F172A");
        map.setPaintProperty(labelLayerId, "text-halo-color", "#FFFFFF");
        map.setPaintProperty(labelLayerId, "text-halo-width", isSat ? 2.5 : 2.2);
        map.setPaintProperty(labelLayerId, "text-halo-blur", 0.5);
      }
    }

    // 4. Smoothly animate pitch ONLY (preserving current center, zoom, and bearing)
    if (!isNavigating) {
      const targetPitch = is3D ? DEFAULT_3D_PITCH : 0;
      if (Math.abs(map.getPitch() - targetPitch) > 0.5) {
        map.easeTo({
          pitch: targetPitch,
          duration: 500,
          easing: CUBIC_EASE_OUT,
          essential: true,
        });
      }
    }
  }, [mapViewMode, mapReady, isNavigating, webglRestoreTick]);

  const buildingById = useMemo(() => {
    const map = new Map<number, MapNode>();
    for (const b of buildings) {
      map.set(b.id, b);
    }
    return map;
  }, [buildings]);

  // A shared promoted ID lets all visible roof colours respond to one hover.
  // Keep the original Studio ID in properties for the existing click handler.
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !boundBuildings || mapViewMode !== "street") return;
    const source = map.getSource("streetBuildings") as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    const byId = new Map(boundBuildings.features.map(f => [f.properties.id, f.properties]));
    const features: GeoJSON.Feature<GeoJSON.MultiPolygon>[] = [];
    for (const { memberIds, outline, fills } of streetFootprints) {
      const members = memberIds.flatMap(id => byId.get(id) ?? []);
      const main = members.find(p => boundBuildings.nodeByFeatureId.has(p.id))
        ?? members.find(p => !p.is_blank && !p.is_wing) ?? members[0];
      if (!main) continue;
      const props = {
        ...main,
        footprint: memberIds[0],
        is_target: members.some(p => p.is_target),
        is_selected: focusedNode?.id != null && members.some(p =>
          boundBuildings.nodeByFeatureId.get(p.id)?.id === focusedNode.id),
      };
      features.push({
        type: "Feature",
        properties: { footprint: props.footprint, surface: "outline" },
        geometry: { type: "MultiPolygon", coordinates: outline },
      });
      for (const { color, coordinates } of fills) {
        features.push({
          type: "Feature",
          properties: { ...props, surface: "fill", color: main.is_disabled ? "#CBD5E1" : color },
          geometry: { type: "MultiPolygon", coordinates },
        });
      }
    }
    source.setData({ type: "FeatureCollection", features });
  }, [streetFootprints, boundBuildings, focusedNode?.id, mapReady, mapViewMode, webglRestoreTick]);

  // Sync bound 3D buildings & MapLibre Symbol Layer labels whenever DB buildings / route / target / lang changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !boundBuildings) return;

    const bldgSrc = map.getSource("buildings") as
      | maplibregl.GeoJSONSource
      | undefined;
    bldgSrc?.setData({
      type: "FeatureCollection",
      features: boundBuildings.features,
    } as unknown as GeoJSON.FeatureCollection);

    // Dynamically enable ONLY non-empty opacity bucket layers (1..9) to avoid unused WebGL offscreen FBO passes
    const nextActiveBuckets = new Set<number>();
    for (const feat of boundBuildings.features) {
      const b = feat.properties?.opacity_bucket;
      if (typeof b === "number" && b >= 1 && b <= 9) {
        nextActiveBuckets.add(b);
      }
    }
    const prevActiveBuckets = activeOpacityBucketsRef.current;
    activeOpacityBucketsRef.current = nextActiveBuckets;
    const is3DNow = mapViewModeRef.current === "3d";
    let bucketsChanged = nextActiveBuckets.size !== prevActiveBuckets.size;
    for (const bucket of BUILDING_OPACITY_BUCKETS) {
      const layerId = `buildings-3d-op-${bucket}`;
      const hasFeatures = nextActiveBuckets.has(bucket);
      if (hasFeatures !== prevActiveBuckets.has(bucket)) {
        bucketsChanged = true;
      }
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(
          layerId,
          "visibility",
          is3DNow && hasFeatures ? "visible" : "none"
        );
        if (hasFeatures && !prevActiveBuckets.has(bucket)) {
          map.setFilter(layerId, [
            "all",
            ["!=", ["get", "__xrayKey"], "__none__"],
            ["==", ["get", "opacity_bucket"], bucket],
          ]);
        }
      }
    }
    if (bucketsChanged) {
      lastGhostKeyRef.current = "__init__";
    }

    const labelSrc = map.getSource("buildingLabels") as
      | maplibregl.GeoJSONSource
      | undefined;
    const focusedNodeId = focusedNode?.id ?? null;
    const localizedLabelFeatures = boundBuildings.labelFeatures.map((feat) => {
      const p = feat.properties;
      const isSelected = Boolean(
        focusedNodeId != null && p.linked_node_id === focusedNodeId
      );
      const effectiveTier =
        isSelected || p.is_target
          ? 1
          : p.tier ??
            classifyBuildingLabelTier({
              id: p.id,
              name: p.name,
              short_name: p.short_name,
              category: p.category,
              priority: p.priority,
              is_target: p.is_target,
              is_selected: isSelected,
              linked_node_id: p.linked_node_id,
            });
      const effectiveSortKey = computeBuildingLabelSortKey(
        {
          is_target: p.is_target,
          is_selected: isSelected,
          linked_node_id: p.linked_node_id,
        },
        effectiveTier
      );

      if (lang === "en") {
        const linkedNode =
          boundBuildings.nodeByFeatureId.get(p.id) ||
          (p.linked_node_id ? buildingById.get(p.linked_node_id) : undefined);
        const rawNameEn = linkedNode
          ? (linkedNode as unknown as Record<string, unknown>).name_en
          : null;
        const nodeNameEn =
          typeof rawNameEn === "string" && rawNameEn.trim().length > 0
            ? rawNameEn.trim()
            : null;
        const baseEn =
          nodeNameEn || translatePlaceName(p.short_name || p.name, "en");
        const baseFullEn =
          nodeNameEn || translatePlaceName(p.name || p.short_name, "en");
        const closedSuffix = p.is_disabled ? " (Temporarily Closed)" : "";
        const fullNameEn = baseFullEn.includes("Closed")
          ? baseFullEn
          : `${baseFullEn.replace(/\s*\(ปิดใช้งาน\)\s*$/, "")}${closedSuffix}`;
        const shortNameEn = baseEn.includes("Closed")
          ? baseEn
          : `${baseEn.replace(/\s*\(ปิดใช้งาน\)\s*$/, "")}${closedSuffix}`;
        const displayLabelEn = formatMapBuildingLabel(fullNameEn, {
          shortName: shortNameEn,
          mode: "overview",
          isDisabled: Boolean(p.is_disabled),
          lang: "en",
        });
        return {
          ...feat,
          properties: {
            ...p,
            tier: effectiveTier,
            priority: effectiveTier,
            sort_key: effectiveSortKey,
            is_selected: isSelected,
            short_name: shortNameEn,
            name: fullNameEn,
            display_label: displayLabelEn,
          },
        };
      }
      // Thai mode: keeps full official name untouched, formats concise 2-line display_label for the map canvas
      const shortNameTh = translatePlaceName(p.short_name || p.name, "th");
      const fullNameTh = translatePlaceName(p.name || p.short_name, "th");
      const displayLabelTh = formatMapBuildingLabel(fullNameTh, {
        shortName: shortNameTh,
        mode: "overview",
        isDisabled: Boolean(p.is_disabled),
        lang: "th",
      });
      return {
        ...feat,
        properties: {
          ...p,
          tier: effectiveTier,
          priority: effectiveTier,
          sort_key: effectiveSortKey,
          is_selected: isSelected,
          short_name: shortNameTh,
          name: fullNameTh,
          display_label: displayLabelTh,
        },
      };
    });

    labelSrc?.setData({
      type: "FeatureCollection",
      features: localizedLabelFeatures,
    } as unknown as GeoJSON.FeatureCollection);
  }, [boundBuildings, buildingById, focusedNode?.id, lang, mapReady, translationVersion, webglRestoreTick]);

  // Geometric Auto X-Ray during Active Navigation / 3D Simulation via map.setFilter (zero setData churn)
  useEffect(() => {
    if (!mapReady || !boundBuildings) return;
    if (isPreviewingRoute) {
      // During 3D preview flight, the rAF loop drives applyGhost(camPoint) directly; only override if manual X-Ray toggles
      if (forceTranslucent) {
        applyGhost(null, undefined, true);
      }
      return;
    }
    if (isNavigating) {
      const pose = latestLivePoseRef.current;
      applyGhost(
        pose?.coords ?? displayOriginCoords,
        pose?.headingDeg ?? userHeadingDeg,
        true
      );
    } else {
      applyGhost(null, undefined, true);
    }
  }, [
    applyGhost,
    boundBuildings,
    displayOriginCoords,
    userHeadingDeg,
    forceTranslucent,
    isNavigating,
    isPreviewingRoute,
    isSimulatingWalk,
    mapReady,
  ]);

  // Sync static campus environment layers ONLY when dataset overrides or language changes (never on route/GPS moves)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !effectiveDataset) return;

    const syncSource = (id: string, data: unknown) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src && data) src.setData(data as GeoJSON.FeatureCollection);
    };
    syncSource("roads", effectiveDataset.roads);
    syncSource("parking", effectiveDataset.parking);
    syncSource("greens", effectiveDataset.greens);
    syncSource("water", effectiveDataset.water);
    syncSource("walkways", effectiveDataset.walkways);
    syncSource("coveredWalkwayLines", effectiveDataset.covered_walkway_lines || EMPTY_FC);
    syncSource("trees", effectiveDataset.trees || EMPTY_FC);

    const localizedEntrances = effectiveDataset.entrances?.features
      ? {
        ...effectiveDataset.entrances,
        features: effectiveDataset.entrances.features.map((feat) => ({
          ...feat,
          properties: {
            ...feat.properties,
            name: translatePlaceName(feat.properties?.name, lang),
          },
        })),
      }
      : effectiveDataset.entrances;
    syncSource("entrances", localizedEntrances);
  }, [effectiveDataset, lang, mapReady, translationVersion, webglRestoreTick]);

  // Apply the latest mode and route independently of camera and geometry changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const syncPaint = () => {
      for (const [id, part] of [
        ["walkway-network-casing", "casing"],
        ["walkway-network-fill", "outdoor"],
        ["walkway-network-indoor-fill", "indoor"],
      ] as const) {
        if (!map.getLayer(id)) continue;
        const paint = publicWalkwayPaint(mapViewMode, hasActiveRoute, part);
        map.setLayoutProperty(id, "visibility", "visible");
        for (const name of ["line-color", "line-width", "line-opacity"] as const) {
          map.setPaintProperty(id, name, paint[name]);
        }
      }
    };
    syncPaint();
    map.on("style.load", syncPaint);
    return () => { map.off("style.load", syncPaint); };
  }, [mapViewMode, hasActiveRoute, mapReady, webglRestoreTick]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const syncNetwork = () => {
      const src = map.getSource("walkwayNetwork") as maplibregl.GeoJSONSource | undefined;
      src?.setData(walkwayNetworkGeoJson);
    };
    syncNetwork();
    map.on("style.load", syncNetwork);
    return () => { map.off("style.load", syncNetwork); };
  }, [walkwayNetworkGeoJson, mapReady, webglRestoreTick]);

  // 1. Sync Active Route Polyline Data (throttled during Active Navigation so route setData doesn't spam GPU)
  const lastRouteSyncRef = useRef<{
    routeRef: RouteResponse | null;
    isNav: boolean;
    traveledM: number;
    hasArrived: boolean;
  }>({ routeRef: null, isNav: false, traveledM: -999, hasArrived: false });
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const routeSrc = map.getSource("route") as
      | maplibregl.GeoJSONSource
      | undefined;
    const passedSrc = map.getSource("routePassed") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!routeSrc) return;

    const path = routeData?.path ?? null;
    if (path && path.length >= 2) {
      if (selectedIndoorBuildingId !== null) {
        const coords = activeIndoorPath.map(([lat, lng]) => [lng, lat]);
        routeSrc.setData(
          coords.length >= 2
            ? {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: { floor: activeIndoorFloor ?? "" },
                  geometry: { type: "LineString", coordinates: coords },
                },
              ],
            }
            : coords.length === 1
              ? {
                type: "FeatureCollection",
                features: [
                  {
                    type: "Feature",
                    properties: { floor: activeIndoorFloor ?? "" },
                    geometry: { type: "Point", coordinates: coords[0] },
                  },
                ],
              }
              : EMPTY_FC
        );
        passedSrc?.setData(EMPTY_FC);
      } else if (isNavigating && navProgress) {
        const prev = lastRouteSyncRef.current;
        const sameRoute = prev.routeRef === routeData && prev.isNav === true;
        if (
          sameRoute &&
          prev.hasArrived === navProgress.hasArrived &&
          Math.abs(navProgress.traveledDistanceM - prev.traveledM) < 5
        ) {
          return;
        }
        lastRouteSyncRef.current = {
          routeRef: routeData,
          isNav: true,
          traveledM: navProgress.traveledDistanceM,
          hasArrived: navProgress.hasArrived,
        };
        const remCoords = smoothPathWithFillets(
          navProgress.remainingPath,
          3.0,
          6
        ).map(([lat, lng]) => [lng, lat]);
        const passCoords = smoothPathWithFillets(
          navProgress.passedPath,
          3.0,
          6
        ).map(([lat, lng]) => [lng, lat]);
        routeSrc.setData(
          remCoords.length >= 2
            ? {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: remCoords },
                },
              ],
            }
            : EMPTY_FC
        );
        passedSrc?.setData(
          passCoords.length >= 2
            ? {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: passCoords },
                },
              ],
            }
            : EMPTY_FC
        );
      } else {
        lastRouteSyncRef.current = {
          routeRef: routeData,
          isNav: false,
          traveledM: -999,
          hasArrived: false,
        };
        passedSrc?.setData(EMPTY_FC);
        const lngLatCoords = smoothPathWithFillets(path, 3.0, 6).map(
          ([lat, lng]) => [lng, lat]
        );
        routeSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: lngLatCoords,
              },
            },
          ],
        });
      }
    } else {
      lastRouteSyncRef.current = {
        routeRef: null,
        isNav: false,
        traveledM: -999,
        hasArrived: false,
      };
      routeSrc.setData(EMPTY_FC);
      passedSrc?.setData(EMPTY_FC);
    }
  }, [
    routeData,
    isNavigating,
    navProgress,
    mapReady,
    selectedIndoorBuildingId,
    activeIndoorPath,
    activeIndoorFloor,
    webglRestoreTick,
  ]);

  // 2. Single-Shot Smooth Camera Fit when a new Route arrives (never re-runs on GPS jitter, tilt changes, or during 3D preview)
  const prevFittedRouteKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !mapReady ||
      isNavigating ||
      isPreviewingRoute ||
      mockGpsEnabled ||
      selectedIndoorBuildingId !== null
    ) {
      return;
    }

    const path = routeData?.path ?? null;
    if (!path || path.length < 2) {
      prevFittedRouteKeyRef.current = null;
      return;
    }

    const routeKey = `${routeData?.target_building?.id ?? "none"}-${routeData?.start_node?.id ?? "gps"
      }-${Math.round(routeData?.total_distance_m ?? 0)}-${selectedIndoorBuildingId ?? "campus"}`;
    if (prevFittedRouteKeyRef.current === routeKey) return;
    prevFittedRouteKeyRef.current = routeKey;

    if (activeIndoorPath.length === 1) {
      const [lat, lng] = activeIndoorPath[0];
      map.stop();
      map.easeTo({
        center: [lng, lat],
        zoom: 18.5,
        pitch: Math.min(map.getPitch(), 35),
        duration: 550,
        essential: true,
      });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const [lat, lng] of path) {
      bounds.extend([lng, lat]);
    }

    const isWide = typeof window !== "undefined" && window.innerWidth >= 768;
    const dynamicPadding = {
      top: isWide ? 84 : 124,
      bottom: isWide ? 72 : 240,
      left: isWide && hasLeftPanelOpen ? 420 : 48,
      right: isWide ? 84 : 56,
    };

    map.stop();
    map.fitBounds(bounds, {
      padding: dynamicPadding,
      maxZoom: 18.5,
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      duration: 650,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
  }, [routeData, mapReady, isNavigating, isPreviewingRoute, mockGpsEnabled, hasLeftPanelOpen, selectedIndoorBuildingId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || selectedIndoorBuildingId === null || activeIndoorPath.length === 0) {
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const [lat, lng] of activeIndoorPath) {
      bounds.extend([lng, lat]);
    }
    map.stop();
    map.fitBounds(bounds, {
      padding: { top: 170, bottom: 100, left: 80, right: 80 },
      maxZoom: 19,
      pitch: Math.min(map.getPitch(), 35),
      bearing: map.getBearing(),
      duration: 550,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
  }, [selectedIndoorBuildingId, activeIndoorFloor, activeIndoorPath, mapReady]);

  // Sync Target Destination Pulsing Pin (reuse existing Marker instance to prevent flicker).
  // When a route is active for this building, anchor the pin cleanly at the Orange arrival
  // point (arrival_lat/lng or last point of routeData.path) while the 3D building block stays highlighted.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!targetBuilding) {
      targetMarkerRef.current?.remove();
      targetMarkerRef.current = null;
      return;
    }

    let pinLat = targetBuilding.lat;
    let pinLng = targetBuilding.lng;
    const isRouteForTarget =
      routeData &&
      (routeData.target_building_id ?? routeData.target_building?.id) ===
        targetBuilding.id;
    if (isRouteForTarget) {
      if (
        typeof routeData.arrival_lat === "number" &&
        typeof routeData.arrival_lng === "number" &&
        Number.isFinite(routeData.arrival_lat) &&
        Number.isFinite(routeData.arrival_lng)
      ) {
        pinLat = routeData.arrival_lat;
        pinLng = routeData.arrival_lng;
      } else if (routeData.path && routeData.path.length > 0) {
        const lastPt = routeData.path[routeData.path.length - 1];
        pinLat = lastPt[0];
        pinLng = lastPt[1];
      }
    }

    if (
      targetMarkerRef.current &&
      targetMarkerRef.current.getElement().dataset.markerVersion ===
        "teardrop-v1"
    ) {
      targetMarkerRef.current.setLngLat([pinLng, pinLat]);
      return;
    }
    targetMarkerRef.current?.remove();
    targetMarkerRef.current = null;

    const targetPinWidth = 38;
    const { ovalOffsetFromBottom } = getTeardropPinMetrics(targetPinWidth);
    const el = document.createElement("div");
    el.className = "pointer-events-none";
    el.dataset.markerVersion = "teardrop-v1";
    el.innerHTML = buildTeardropPinMarkerHTML({
      color: "#BE123C",
      width: targetPinWidth,
      halo: "static",
    });

    targetMarkerRef.current = new maplibregl.Marker({
      element: el,
      anchor: "bottom",
      offset: [0, ovalOffsetFromBottom],
    })
      .setLngLat([pinLng, pinLat])
      .addTo(map);
  }, [
    targetBuilding,
    routeData,
    mapReady,
    webglRestoreTick,
  ]);

  // Sync Focused / QR Starting-Point Dimensional Marker with Subtle Ripple Waves
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const pinNode = focusedNode ?? qrStartNode;
    if (!pinNode || targetBuilding?.id === pinNode.id) {
      focusedMarkerRef.current?.remove();
      focusedMarkerRef.current = null;
      return;
    }

    if (
      focusedMarkerRef.current &&
      focusedMarkerRef.current.getElement().dataset.markerVersion ===
        "teardrop-v1"
    ) {
      focusedMarkerRef.current.setLngLat([pinNode.lng, pinNode.lat]);
      return;
    }
    focusedMarkerRef.current?.remove();
    focusedMarkerRef.current = null;

    const focusedPinWidth = 36;
    const { ovalOffsetFromBottom } = getTeardropPinMetrics(focusedPinWidth);
    const el = document.createElement("div");
    el.className = "pointer-events-none";
    el.dataset.markerVersion = "teardrop-v1";
    el.innerHTML = buildTeardropPinMarkerHTML({
      color: "#0F766E",
      gradientColors: ["#14B8A6", "#0F766E"],
      width: focusedPinWidth,
      ripple: true,
      bob: true,
    });

    focusedMarkerRef.current = new maplibregl.Marker({
      element: el,
      anchor: "bottom",
      offset: [0, ovalOffsetFromBottom],
    })
      .setLngLat([pinNode.lng, pinNode.lat])
      .addTo(map);

    return () => {
      // Keep marker alive during lng/lat updates; only remove when unmounting map
    };
  }, [focusedNode, qrStartNode, targetBuilding?.id, mapReady, webglRestoreTick]);

  // Sync User Marker: Upright 3D Walking Avatar during Guided 3D Tour vs Top-Most WebGL Directional Chevron during Normal Navigation
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!showUserMarker && !isGuidedTourMode && !mockGpsEnabled) {
      hideUserLocationLayer(map);
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      syncAvatarGroundHalo(map, null);
      syncUserAccuracyHalo(map, displayOriginCoords, null, true);
      return;
    }

    if (isGuidedTourMode) {
      hideUserLocationLayer(map);

      if (!userMarkerRef.current) {
        const el = document.createElement("div");
        el.className = "pointer-events-none";
        el.dataset.markerKind = "avatar3d";
        userMarkerRef.current = new maplibregl.Marker({
          element: el,
          anchor: "bottom",
          rotationAlignment: "viewport",
          pitchAlignment: "viewport",
        })
          .setLngLat([displayOriginCoords[1], displayOriginCoords[0]])
          .addTo(map);
      }

      const modeTag = isSimulatingWalk ? "tour-walk" : "tour-pause";
      const markerEl = userMarkerRef.current.getElement();
      if (markerEl.dataset.mode !== modeTag) {
        markerEl.dataset.mode = modeTag;
        markerEl.innerHTML = build3DWalkingPersonMarkerHTML(!isSimulatingWalk);
      }

      if (!liveGlideRef.current.active) {
        userMarkerRef.current.setLngLat([
          displayOriginCoords[1],
          displayOriginCoords[0],
        ]);
      }
      markerEl.style.opacity = "1";
      updateCharacterWorldScale(map.getZoom());
      syncAvatarGroundHalo(map, displayOriginCoords);
    } else {
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      syncAvatarGroundHalo(map, null);
      if (!liveGlideRef.current.active) {
        const markerOpacity =
          !mockGpsEnabled && !isSimulatingWalk && gpsSignalTier === "weak"
            ? 0.7
            : 1;
        syncUserLocationLayer(map, displayOriginCoords, userHeadingDeg, {
          isMock: mockGpsEnabled,
          opacity: markerOpacity,
        });
      }
    }

    // Update real-time GPS accuracy halo around user (clamped <= 38m; auto-hidden in Simulation/Tour/Mock).
    // Skip redundant React uploads while the 60fps liveGlide rAF loop is already maintaining the halo.
    if (!liveGlideRef.current.active) {
      const hideAccuracyHalo =
        isGuidedTourMode ||
        isSimulatingWalk ||
        isMockWalking ||
        mockGpsEnabled ||
        gpsStatus !== "ready";
      syncUserAccuracyHalo(
        map,
        displayOriginCoords,
        gpsAccuracyMeters,
        hideAccuracyHalo
      );
    }

    const tetherSrc = map.getSource("tether") as
      | maplibregl.GeoJSONSource
      | undefined;
    const connectorSrc = map.getSource("connector") as
      | maplibregl.GeoJSONSource
      | undefined;

    if (mockGpsEnabled && isSnappedToPath) {
      if (!rawGhostMarkerRef.current) {
        const ghostEl = document.createElement("div");
        ghostEl.className = "pointer-events-none";
        ghostEl.innerHTML = `<span style="display:block;width:12px;height:12px;border-radius:9999px;background:rgba(245,158,11,0.58);border:2px solid #FFFFFF;"></span>`;
        rawGhostMarkerRef.current = new maplibregl.Marker({
          element: ghostEl,
          anchor: "center",
          pitchAlignment: "map",
          rotationAlignment: "map",
        })
          .setLngLat([rawOriginCoords[1], rawOriginCoords[0]])
          .addTo(map);
      } else {
        rawGhostMarkerRef.current.setLngLat([
          rawOriginCoords[1],
          rawOriginCoords[0],
        ]);
      }

      if (tetherSrc) {
        tetherHasDataRef.current = true;
        tetherSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: [
                  [rawOriginCoords[1], rawOriginCoords[0]],
                  [displayOriginCoords[1], displayOriginCoords[0]],
                ],
              },
            },
          ],
        });
      }
    } else {
      rawGhostMarkerRef.current?.remove();
      rawGhostMarkerRef.current = null;
      if (tetherSrc && tetherHasDataRef.current) {
        tetherHasDataRef.current = false;
        tetherSrc.setData(EMPTY_FC);
      }
    }

    // Off-Path Dashed Connector: hide completely when ON_PATH_LOCKED; show only in genuine OFF_PATH state (>= 6m).
    const isRouteLocked = routeLockState === "ON_PATH_LOCKED";
    if (
      connectorSrc &&
      routeData &&
      !isRouteLocked &&
      !isGuidedTourMode &&
      !isSimulatingWalk &&
      !isMockWalking &&
      selectedIndoorBuildingId === null
    ) {
      const liveTargetPoint =
        offPathDistanceM >= 6 && closestPointOnPath
          ? closestPointOnPath
          : routeData.connector_path && routeData.connector_path.length >= 2 && offPathDistanceM >= 6
            ? routeData.connector_path[1]
            : null;

      if (liveTargetPoint) {
        connectorHasDataRef.current = true;
        connectorSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: [
                  [rawOriginCoords[1], rawOriginCoords[0]],
                  [liveTargetPoint[1], liveTargetPoint[0]],
                ],
              },
            },
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Point",
                coordinates: [liveTargetPoint[1], liveTargetPoint[0]],
              },
            },
          ],
        });
      } else if (connectorHasDataRef.current) {
        connectorHasDataRef.current = false;
        connectorSrc.setData(EMPTY_FC);
      }
    } else if (connectorSrc && connectorHasDataRef.current) {
      connectorHasDataRef.current = false;
      connectorSrc.setData(EMPTY_FC);
    }
  }, [
    displayOriginCoords,
    rawOriginCoords,
    userHeadingDeg,
    gpsStatus,
    showUserMarker,
    gpsAccuracyMeters,
    gpsSignalTier,
    isSnappedToPath,
    routeLockState,
    closestPointOnPath,
    offPathDistanceM,
    routeData,
    isSimulatingWalk,
    isGuidedTourMode,
    isMockWalking,
    selectedIndoorBuildingId,
    mockGpsEnabled,
    mapReady,
    webglRestoreTick,
    syncUserAccuracyHalo,
    syncUserLocationLayer,
    hideUserLocationLayer,
  ]);

  // Immediately pan to user's live GPS location when "ตำแหน่งฉัน" is tapped (only when marker is active)
  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !mapReady ||
      isPreviewingRoute ||
      locateTrigger <= 0 ||
      (!showUserMarker && !isGuidedTourMode && !mockGpsEnabled)
    ) {
      return;
    }
    map.stop();
    map.easeTo({
      center: [displayOriginCoords[1], displayOriginCoords[0]],
      zoom: Math.min(Math.max(map.getZoom(), 18.0), 18.5),
      pitch: map.getPitch(),
      bearing: headingUpMode ? userHeadingDeg : map.getBearing(),
      duration: 650,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
    // Only trigger on explicit locate button taps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locateTrigger, mapReady, showUserMarker]);

  // 3D Route Preview Flight (1.1s overview fitBounds -> 4-10s rAF jumpTo flyover -> 1.1s destination hold -> begin active navigation)
  const handleSkipPreview = useCallback(() => {
    if (!isPreviewingRouteRef.current) return;
    isPreviewingRouteRef.current = false;
    const map = mapRef.current;
    map?.stop();
    applyGhostRef.current(null);
    justFinishedPreviewRef.current = true;
    onPreviewFinishedRef.current?.();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!isPreviewingRoute || !map || !mapReady) return;

    const path = routeData?.path ?? null;
    if (!path || path.length < 2) {
      onPreviewFinishedRef.current?.();
      return;
    }

    // Honor OS prefers-reduced-motion: skip flyover and jump straight to navigation
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      onPreviewFinishedRef.current?.();
      return;
    }

    let cancelled = false;
    let finished = false;
    let rafId: number | null = null;
    let startFlightTimer: number | null = null;
    let endHoldTimer: number | null = null;

    const canvasContainer = map.getCanvasContainer();

    const clearScheduled = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (startFlightTimer !== null) {
        window.clearTimeout(startFlightTimer);
        startFlightTimer = null;
      }
      if (endHoldTimer !== null) {
        window.clearTimeout(endHoldTimer);
        endHoldTimer = null;
      }
    };

    const finishPreview = () => {
      if (finished || cancelled) return;
      finished = true;
      isPreviewingRouteRef.current = false;
      clearScheduled();
      canvasContainer.removeEventListener("pointerdown", handlePointerSkip);
      map.stop();
      applyGhostRef.current(null);
      justFinishedPreviewRef.current = true;
      onPreviewFinishedRef.current?.();
    };

    const handlePointerSkip = () => {
      finishPreview();
    };

    canvasContainer.addEventListener("pointerdown", handlePointerSkip, {
      passive: true,
    });

    // Step 1: Overview fitBounds of entire route at pitch 50 facing start -> destination (~1.1s)
    const startPt = path[0];
    const endPt = path[path.length - 1];
    const overviewBearing = calculateBearing(
      startPt[0],
      startPt[1],
      endPt[0],
      endPt[1]
    );
    const bounds = new maplibregl.LngLatBounds();
    for (const [lat, lng] of path) {
      bounds.extend([lng, lat]);
    }

    map.stop();
    map.fitBounds(bounds, {
      padding: { top: 96, bottom: 112, left: 48, right: 48 },
      pitch: 50,
      bearing: overviewBearing,
      maxZoom: 18.2,
      duration: 1100,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });

    // Step 2: Smooth 60fps flyover along route using rAF + map.jumpTo (no stacked easeTo)
    const cum = computeCumulativeDistances(path);
    const totalDist = cum[cum.length - 1] || 0;
    const flightDurationMs = Math.max(
      4000,
      Math.min(10000, (totalDist / 40) * 1000)
    );

    startFlightTimer = window.setTimeout(() => {
      if (cancelled || finished) return;
      const flightStart = performance.now();
      let currentBearing = overviewBearing;

      const tick = (now: number) => {
        if (cancelled || finished) return;
        const rawT = Math.min(1, (now - flightStart) / flightDurationMs);
        const easedT = CUBIC_EASE_IN_OUT(rawT);
        const curDist = easedT * totalDist;
        const curPt = samplePointAtDistance(path, cum, curDist);
        const aheadPt = samplePointAtDistance(
          path,
          cum,
          Math.min(totalDist, curDist + 30)
        );

        if (curDist < totalDist - 1) {
          const targetBearing = calculateBearing(
            curPt[0],
            curPt[1],
            aheadPt[0],
            aheadPt[1]
          );
          const diff = ((targetBearing - currentBearing + 540) % 360) - 180;
          currentBearing = currentBearing + diff * 0.08;
        }

        map.jumpTo({
          center: [curPt[1], curPt[0]],
          zoom: 18.6,
          pitch: 62,
          bearing: currentBearing,
          padding: { top: 80, bottom: 80, left: 20, right: 20 },
        });
        applyGhostRef.current(curPt);

        if (rawT < 1) {
          rafId = requestAnimationFrame(tick);
        } else {
          // Step 3: Hold on destination for 1.1s, then hand off to Active Navigation
          endHoldTimer = window.setTimeout(() => {
            finishPreview();
          }, 1100);
        }
      };

      rafId = requestAnimationFrame(tick);
    }, 1100);

    return () => {
      cancelled = true;
      clearScheduled();
      canvasContainer.removeEventListener("pointerdown", handlePointerSkip);
      if (!finished) {
        map.stop();
        applyGhostRef.current(null);
      }
    };
  }, [isPreviewingRoute, mapReady, routeData]);

  // Next-Turn Floating MapLibre Marker (Hidden during Guided 3D Tour/Simulation to avoid duplicating the top turn card)
  useEffect(() => {
    const map = mapRef.current;
    const nextStep = navProgress?.nextStep ?? null;
    const shouldShow =
      mapReady &&
      Boolean(map) &&
      isNavigating &&
      !isGuidedTourMode &&
      !isSimulatingWalk &&
      !isPreviewingRoute &&
      Boolean(navProgress) &&
      !navProgress?.hasArrived &&
      Boolean(nextStep) &&
      (nextStep?.direction === "left" ||
        nextStep?.direction === "right" ||
        nextStep?.direction === "uturn");

    if (!shouldShow || !map || !navProgress || !nextStep) {
      nextTurnMarkerRef.current?.remove();
      nextTurnMarkerRef.current = null;
      nextTurnCacheKeyRef.current = "";
      return;
    }

    const roundedM = Math.max(
      5,
      Math.round(navProgress.distanceToNextTurnM / 5) * 5
    );
    const arrowSvg =
      nextStep.direction === "left"
        ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>'
        : nextStep.direction === "right"
          ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>'
          : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>';
    const labelText = lang === "en" ? `In ${roundedM} m` : `อีก ${roundedM} ม.`;
    const [lat, lng] = nextStep.point;
    const cacheKey = `${lat.toFixed(6)},${lng.toFixed(6)}|${nextStep.direction}|${labelText}`;

    const html = `
      <div style="pointer-events:none;display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:9999px;background:#0F172A;color:#FFFFFF;font-size:12px;font-weight:700;line-height:1.2;border:2px solid #FFFFFF;box-shadow:0 4px 12px rgba(15,23,42,0.35);white-space:nowrap;">
        <span style="display:inline-flex;align-items:center;">${arrowSvg}</span>
        <span>${labelText}</span>
      </div>
    `;

    if (!nextTurnMarkerRef.current) {
      const el = document.createElement("div");
      el.className = "pointer-events-none";
      el.innerHTML = html;
      nextTurnMarkerRef.current = new maplibregl.Marker({
        element: el,
        anchor: "bottom",
        offset: [0, -8],
      })
        .setLngLat([lng, lat])
        .addTo(map);
      nextTurnCacheKeyRef.current = cacheKey;
    } else if (nextTurnCacheKeyRef.current !== cacheKey) {
      nextTurnMarkerRef.current.getElement().innerHTML = html;
      nextTurnMarkerRef.current.setLngLat([lng, lat]);
      nextTurnCacheKeyRef.current = cacheKey;
    }
  }, [isNavigating, isGuidedTourMode, isSimulatingWalk, isPreviewingRoute, lang, mapReady, navProgress, webglRestoreTick]);

  // Ensure next-turn marker is always removed on component unmount
  useEffect(() => {
    return () => {
      nextTurnMarkerRef.current?.remove();
      nextTurnMarkerRef.current = null;
      nextTurnCacheKeyRef.current = "";
    };
  }, []);

  // Active Navigation / 3D Simulation Camera Session Lifecycle & Mode-Specific Defaults:
  // - Live Navigation -> defaults to "top" (Top-Down Overview)
  // - 3D Walk Simulation / Guided Tour -> defaults to "third_person" (3rd-Person Chase View)
  // - Switching between Simulation and Live Navigation resets cleanly to that mode's default perspective
  const isSimulatingSession = isGuidedTourMode || isSimulatingWalk;
  const prevNavSessionModeRef = useRef<"none" | "live" | "sim">("none");
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const nextMode: "none" | "live" | "sim" = !isNavigating
      ? "none"
      : isSimulatingSession
        ? "sim"
        : "live";
    const prevMode = prevNavSessionModeRef.current;
    if (nextMode === prevMode) return;
    prevNavSessionModeRef.current = nextMode;

    if (nextMode === "live" || nextMode === "sim") {
      const defaultView: NavCameraView =
        nextMode === "sim" ? "third_person" : "top";
      navCameraViewRef.current = defaultView;
      setNavCameraView(defaultView);

      const livePose = latestLivePoseRef.current;
      const startCoords = livePose?.coords ?? displayOriginCoords;
      const resolvedHeading =
        (nextMode === "live" && routeLockStateRef.current === "ON_PATH_LOCKED"
          ? navProgress?.currentSegmentBearingDeg : null) ??
        liveGlideRef.current.compassHeadingDeg ??
        livePose?.headingDeg ??
        (nextMode === "sim"
          ? navProgress?.currentSegmentBearingDeg ?? userHeadingDeg
          : userHeadingDeg);
      const navBearing =
        nextMode === "sim" || headingUpModeRef.current ? resolvedHeading : 0;
      const enterDuration = justFinishedPreviewRef.current ? 1200 : 550;
      justFinishedPreviewRef.current = false;

      chaseZoomRef.current = getDefaultChaseZoom();
      topZoomRef.current = getDefaultTopZoom();
      const navCam = getActiveNavCameraConfig(
        defaultView,
        defaultView === "top" ? topZoomRef.current : chaseZoomRef.current,
        mapViewModeRef.current
      );
      const lookAhead = offsetCoordsAlongBearing(
        startCoords,
        navBearing,
        navCam.lookAheadMeters
      );
      recenterEasingUntilRef.current = performance.now() + enterDuration + 10;
      lastChaseFrameAtRef.current = 0;
      map.stop();
      map.easeTo({
        center: [lookAhead[1], lookAhead[0]],
        zoom: navCam.zoom,
        pitch: navCam.pitch,
        bearing: navBearing,
        padding: navCam.padding,
        duration: enterDuration,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
    } else {
      justFinishedPreviewRef.current = false;
      latestLivePoseRef.current = null;
      recenterEasingUntilRef.current = 0;
      lastChaseFrameAtRef.current = 0;
      navCameraViewRef.current = "top";
      setNavCameraView("top");
      chaseZoomRef.current = getDefaultChaseZoom();
      topZoomRef.current = getDefaultTopZoom();
      syncAvatarGroundHalo(map, null);
      stopCompassCameraLoop();
      const exitCenter = exitCenterCoordsRef.current;
      exitCenterCoordsRef.current = null;
      map.easeTo({
        ...(exitCenter ? { center: [exitCenter[1], exitCenter[0]] as [number, number] } : {}),
        zoom: exitCenter ? 17.8 : 17.5,
        pitch: mapViewMode === "3d" ? DEFAULT_3D_PITCH : 0,
        bearing: 0,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        duration: 650,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNavigating, isSimulatingSession, mapReady]);

  // Smoothly switch between Top-Down Overview ("top") and 3rd-Person Chase ("third_person") during navigation/simulation
  const handleChangeNavCameraView = useCallback(
    (nextView: NavCameraView) => {
      navCameraViewRef.current = nextView;
      setNavCameraView(nextView);
      onChangeFollowUserRef.current(true);
      liveGlideRef.current.followCamera = true;

      const map = mapRef.current;
      if (!map || !mapReady || !isNavigatingRef.current || isPreviewingRouteRef.current) {
        return;
      }

      const livePose = latestLivePoseRef.current;
      const targetCoords = livePose?.coords ?? displayOriginCoordsRef.current;
      const resolvedHeading =
        (!isSimulatingWalkRef.current && routeLockStateRef.current === "ON_PATH_LOCKED"
          ? navProgress?.currentSegmentBearingDeg : null) ??
        liveGlideRef.current.compassHeadingDeg ??
        livePose?.headingDeg ??
        (isSimulatingWalkRef.current
          ? navProgress?.currentSegmentBearingDeg ?? userHeadingDegRef.current
          : userHeadingDegRef.current);
      const targetBearing =
        isSimulatingWalkRef.current || headingUpModeRef.current
          ? resolvedHeading
          : 0;

      const targetZoom =
        nextView === "top"
          ? clampTopZoom(topZoomRef.current)
          : clampChaseZoom(chaseZoomRef.current);
      const navCam = getActiveNavCameraConfig(
        nextView,
        targetZoom,
        mapViewModeRef.current
      );
      const lookAhead = offsetCoordsAlongBearing(
        targetCoords,
        targetBearing,
        navCam.lookAheadMeters
      );

      recenterEasingUntilRef.current = performance.now() + 560;
      lastChaseFrameAtRef.current = 0;
      map.stop();
      map.easeTo({
        center: [lookAhead[1], lookAhead[0]],
        zoom: navCam.zoom,
        pitch: navCam.pitch,
        bearing: targetBearing,
        padding: navCam.padding,
        duration: 550,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
      applyGhostRef.current(targetCoords, targetBearing, true);
    },
    [mapReady, navProgress?.currentSegmentBearingDeg]
  );

  // Recenter button tap during Active Navigation (resumes Heading-Up tracking in whichever navCameraView is currently active)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !isNavigating || isPreviewingRoute || recenterTrigger <= 0) return;
    liveGlideRef.current.followCamera = true;
    const livePose = latestLivePoseRef.current;
    const targetCoords = livePose?.coords ?? displayOriginCoords;
    const targetBearing =
      (!isSimulatingWalk && routeLockStateRef.current === "ON_PATH_LOCKED"
        ? navProgress?.currentSegmentBearingDeg : null) ??
      liveGlideRef.current.compassHeadingDeg ??
      livePose?.headingDeg ??
      (isSimulatingWalk
        ? navProgress?.currentSegmentBearingDeg ?? userHeadingDeg
        : userHeadingDeg);
    const activeView = navCameraViewRef.current;
    if (activeView === "top") {
      topZoomRef.current = getDefaultTopZoom();
    } else {
      chaseZoomRef.current = getDefaultChaseZoom();
    }
    const navCam = getActiveNavCameraConfig(
      activeView,
      activeView === "top" ? topZoomRef.current : chaseZoomRef.current,
      mapViewModeRef.current
    );
    const lookAhead = offsetCoordsAlongBearing(
      targetCoords,
      targetBearing,
      navCam.lookAheadMeters
    );
    recenterEasingUntilRef.current = performance.now() + 560;
    lastChaseFrameAtRef.current = 0;
    map.stop();
    map.easeTo({
      center: [lookAhead[1], lookAhead[0]],
      zoom: navCam.zoom,
      pitch: navCam.pitch,
      bearing: isSimulatingWalk || headingUpModeRef.current ? targetBearing : 0,
      padding: navCam.padding,
      duration: 550,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recenterTrigger, mapReady]);

  // Smooth real-time camera follow while walking (simulation uses rAF jumpTo via liveControllerRef to avoid overlapping easeTo)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !followUser || !followUserRef.current || isPreviewingRoute) return;
    if (isNavigating) {
      // During walk simulation or locked live 60 FPS glide, rAF drives the camera via jumpTo without collision
      if (isSimulatingWalk || liveGlideRef.current.active) return;
      const now = performance.now();
      if (
        now < recenterEasingUntilRef.current ||
        now - lastNavCameraAtRef.current < 280
      ) {
        return;
      }
      lastNavCameraAtRef.current = now;
      const activeView = navCameraViewRef.current;
      const navCam = getActiveNavCameraConfig(
        activeView,
        activeView === "top" ? topZoomRef.current : chaseZoomRef.current,
        mapViewModeRef.current
      );
      const targetNavBearing = headingUpModeRef.current
        ? (routeLockState === "ON_PATH_LOCKED" ? navProgress?.currentSegmentBearingDeg ?? userHeadingDeg : liveGlideRef.current.compassHeadingDeg ?? userHeadingDeg)
        : 0;
      const lookAhead = offsetCoordsAlongBearing(
        displayOriginCoords,
        headingUpModeRef.current ? targetNavBearing : userHeadingDeg,
        navCam.lookAheadMeters
      );
      map.easeTo({
        center: [lookAhead[1], lookAhead[0]],
        bearing: targetNavBearing,
        pitch: navCam.pitch,
        zoom: navCam.zoom,
        padding: navCam.padding,
        duration: 280,
        essential: true,
      });
      return;
    }
    map.jumpTo({
      center: [displayOriginCoords[1], displayOriginCoords[0]],
    });
  }, [
    displayOriginCoords,
    routeLockState,
    navProgress?.currentSegmentBearingDeg,
    followUser,
    isNavigating,
    isPreviewingRoute,
    isSimulatingWalk,
    userHeadingDeg,
    mapReady,
  ]);

  // Respond smoothly when user toggles Heading-Up <-> North-Up via the right-side compass button
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || isPreviewingRoute || isGuidedTourMode || isSimulatingWalk) return;
    if (headingUpMode && followUser) {
      const targetHeading =
        liveGlideRef.current.compassHeadingDeg ?? userHeadingDegRef.current;
      if (liveGlideRef.current.active) {
        liveGlideRef.current.lastTargetUpdateAt = performance.now();
        liveControllerRef?.current?.updateCompassHeading(targetHeading);
      } else {
        ensureCompassCameraRunning(targetHeading);
      }
      return;
    }
    if (!headingUpMode && followUser && Math.abs(map.getBearing()) > 1) {
      stopCompassCameraLoop();
      map.easeTo({
        bearing: 0,
        duration: 420,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
    }
  }, [
    headingUpMode,
    followUser,
    isPreviewingRoute,
    isGuidedTourMode,
    isSimulatingWalk,
    mapReady,
    liveControllerRef,
    ensureCompassCameraRunning,
    stopCompassCameraLoop,
  ]);

  // Dynamic visual-center viewport padding for QR Starting-Point focus (mobile + desktop)
  const computeVisualCenterPadding = useCallback(
    (map: maplibregl.Map): maplibregl.PaddingOptions => {
      const canvas = map.getCanvas();
      const vw =
        typeof window !== "undefined" ? window.innerWidth : canvas?.clientWidth || 1024;
      const vh =
        typeof window !== "undefined" ? window.innerHeight : canvas?.clientHeight || 800;
      const canvasW = canvas?.clientWidth || vw;
      const canvasH = canvas?.clientHeight || vh;

      let top = 96;
      let bottom = 56;
      let left = 48;
      let right = 72;

      if (vw < 640) {
        // Mobile: measure actual top overlay stack (search bar + quick chips + announcement banner)
        let measuredTop = 0;
        if (typeof document !== "undefined") {
          const topEl = document.querySelector<HTMLElement>(
            '[data-top-overlay-stack="true"]'
          );
          if (topEl) {
            const rect = topEl.getBoundingClientRect();
            if (rect.bottom > 0 && rect.height > 0) {
              measuredTop = Math.round(rect.bottom);
            }
          }
        }
        const fallbackTop = 116 + (isAnnouncementBannerVisible ? 148 : 0);
        top = (measuredTop > 0 ? measuredTop : fallbackTop) + 16;

        // Mobile: measure actual visible bottom sheet height
        let measuredBottom = 0;
        if (typeof document !== "undefined") {
          const sheetEl = document.querySelector<HTMLElement>(
            '[data-mobile-bottom-sheet="true"]'
          );
          if (sheetEl) {
            const rect = sheetEl.getBoundingClientRect();
            const visibleH = Math.round(vh - rect.top);
            if (visibleH > 0 && visibleH < vh) {
              measuredBottom = visibleH;
            }
          }
        }
        const fallbackBottom =
          mobileSheetDetent === "half"
            ? Math.round(vh * 0.48)
            : mobileBottomSheetPeekPx;
        bottom = (measuredBottom > 0 ? measuredBottom : fallbackBottom) + 12;

        // Slight right padding so pin sits visually centered clear of the right-side map control stack
        left = 16;
        right = 56;
      } else if (hasLeftPanelOpen && vw >= 768) {
        // Desktop with open left side card (380px + 16px offset)
        top = 92;
        bottom = 56;
        left = 404;
        right = 76;
      } else {
        // Desktop / Tablet without left side panel
        if (vw < 1024 && isAnnouncementBannerVisible) {
          let measuredTop = 0;
          if (typeof document !== "undefined") {
            const topEl = document.querySelector<HTMLElement>(
              '[data-top-overlay-stack="true"]'
            );
            if (topEl) {
              const rect = topEl.getBoundingClientRect();
              if (rect.bottom > 0 && rect.height > 0) {
                measuredTop = Math.round(rect.bottom);
              }
            }
          }
          top = (measuredTop > 0 ? measuredTop : 180) + 16;
          bottom = 64;
          left = 48;
          right = 76;
        } else {
          top = 108;
          bottom = 64;
          left = 64;
          right = 76;
        }
      }

      // Clamp total vertical/horizontal padding so MapLibre always retains a healthy open map window
      const maxVertical = Math.max(120, Math.round(canvasH * 0.78));
      if (top + bottom > maxVertical) {
        const scale = maxVertical / (top + bottom);
        top = Math.round(top * scale);
        bottom = Math.round(bottom * scale);
      }
      const maxHorizontal = Math.max(80, Math.round(canvasW * 0.75));
      if (left + right > maxHorizontal) {
        const scale = maxHorizontal / (left + right);
        left = Math.round(left * scale);
        right = Math.round(right * scale);
      }

      return { top, bottom, left, right };
    },
    [
      isAnnouncementBannerVisible,
      mobileBottomSheetPeekPx,
      mobileSheetDetent,
      hasLeftPanelOpen,
    ]
  );

  const focusCameraOnQrStartNode = useCallback(
    (node: MapNode, options?: { duration?: number }) => {
      const map = mapRef.current;
      if (!map || !mapReady || isPreviewingRouteRef.current || isNavigating) return;
      const padding = computeVisualCenterPadding(map);
      const targetPitch = mapViewModeRef.current === "3d" ? DEFAULT_3D_PITCH : 0;
      map.stop();
      map.easeTo({
        center: [node.lng, node.lat],
        zoom: QR_START_FOCUS_ZOOM,
        pitch: targetPitch,
        bearing: map.getBearing(),
        padding,
        duration: options?.duration ?? 700,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
    },
    [mapReady, isNavigating, computeVisualCenterPadding]
  );

  // 1. Reliable QR Starting-Point initial camera focus (runs once per start_node ID when both mapReady & qrStartNode resolve)
  useEffect(() => {
    if (!qrStartNode) {
      focusedQrStartNodeIdRef.current = null;
      return;
    }
    if (!mapReady || isNavigating || isPreviewingRouteRef.current) return;
    if (focusedQrStartNodeIdRef.current === qrStartNode.id) return;

    focusedQrStartNodeIdRef.current = qrStartNode.id;
    userInteractedSinceQrFocusRef.current = false;
    prevAnnouncementVisibleForQrRef.current = isAnnouncementBannerVisible;

    const rafId = window.requestAnimationFrame(() => {
      focusCameraOnQrStartNode(qrStartNode, { duration: 700 });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    qrStartNode,
    mapReady,
    isNavigating,
    isAnnouncementBannerVisible,
    focusCameraOnQrStartNode,
  ]);

  // 2. Gracefully re-center QR Starting-Point if AnnouncementBanner loads or is dismissed before user manually moves the map
  useEffect(() => {
    if (
      !qrStartNode ||
      !mapReady ||
      isNavigating ||
      targetBuilding ||
      hasLeftPanelOpen
    ) {
      prevAnnouncementVisibleForQrRef.current = isAnnouncementBannerVisible;
      return;
    }
    if (focusedQrStartNodeIdRef.current !== qrStartNode.id) return;
    if (prevAnnouncementVisibleForQrRef.current === isAnnouncementBannerVisible) {
      return;
    }
    prevAnnouncementVisibleForQrRef.current = isAnnouncementBannerVisible;

    if (userInteractedSinceQrFocusRef.current) return;

    const rafId = window.requestAnimationFrame(() => {
      focusCameraOnQrStartNode(qrStartNode, { duration: 480 });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    isAnnouncementBannerVisible,
    qrStartNode,
    mapReady,
    isNavigating,
    targetBuilding,
    hasLeftPanelOpen,
    focusCameraOnQrStartNode,
  ]);

  // 3. Explicit "focus start point" action reusing the exact same padded visual-center helper
  useEffect(() => {
    if (!qrStartNode || !mapReady || qrFocusTrigger <= 0) return;
    userInteractedSinceQrFocusRef.current = false;
    const rafId = window.requestAnimationFrame(() => {
      focusCameraOnQrStartNode(qrStartNode, { duration: 600 });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [qrFocusTrigger, qrStartNode, mapReady, focusCameraOnQrStartNode]);

  // Smooth single-move camera focus when inspecting a building (centers cleanly above mobile Bottom Sheet & right of desktop card)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusedNode || isPreviewingRouteRef.current) return;
    if (targetBuilding?.id === focusedNode.id) return;
    if (qrStartNode && focusedNode.id === qrStartNode.id) return;
    map.stop();
    const isDesktop =
      typeof window !== "undefined" && window.innerWidth >= 768;
    const padding = isDesktop
      ? { top: 72, bottom: 48, left: 400, right: 64 }
      : {
        top: 124,
        bottom: Math.round((typeof window !== "undefined" ? window.innerHeight : 800) * 0.48),
        left: 24,
        right: 24,
      };
    map.easeTo({
      center: [focusedNode.lng, focusedNode.lat],
      zoom: Math.min(Math.max(map.getZoom(), 17.8), 18.4),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      padding,
      duration: 650,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
  }, [focusedNode, qrStartNode, targetBuilding?.id, mapReady, webglRestoreTick]);

  // Smoothly frame camera around buildings bound to an active Quick Menu / category chip (without spawning pin markers)
  const highlightedIdsKey =
    highlightedBuildingIds && highlightedBuildingIds.length > 0
      ? highlightedBuildingIds.join(",")
      : "";

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !highlightedIdsKey || isNavigating) return;

    const idSet = new Set(
      highlightedIdsKey
        .split(",")
        .map((s) => Number(s))
        .filter((n) => Number.isFinite(n) && n > 0)
    );
    const matched = buildings.filter((b) => idSet.has(b.id));
    if (matched.length === 0) return;

    // Frame camera cleanly around 1 or multiple matched buildings
    map.stop();
    const isDesktop =
      typeof window !== "undefined" && window.innerWidth >= 768;
    const padding = isDesktop
      ? { top: 88, bottom: 56, left: 410, right: 72 }
      : {
        top: 132,
        bottom: Math.round(
          (typeof window !== "undefined" ? window.innerHeight : 800) * 0.48
        ),
        left: 36,
        right: 36,
      };

    if (matched.length === 1) {
      const only = matched[0];
      map.easeTo({
        center: [only.lng, only.lat],
        zoom: Math.min(Math.max(map.getZoom(), 17.6), 18.2),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
        padding,
        duration: 700,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      for (const b of matched) {
        bounds.extend([b.lng, b.lat]);
      }
      map.fitBounds(bounds, {
        padding,
        maxZoom: 17.6,
        duration: 750,
        essential: true,
      });
    }
  }, [
    highlightedIdsKey,
    buildings,
    isNavigating,
    mapReady,
  ]);

  // Desktop 360° Orbit Mode (Left-click drag when orbitMode is ON, or Middle-click / Shift+Left drag anytime) + Q/E keys
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || isNavigating) return;
    const canvas = map.getCanvas();

    if (orbitMode) {
      map.dragPan.disable();
      canvas.style.cursor = "grab";
    } else {
      map.dragPan.enable();
      canvas.style.cursor = mockGpsEnabled ? "crosshair" : "";
    }

    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      const isLeftOrbit = orbitMode && e.button === 0;
      const isMiddleOrShift = e.button === 1 || (e.button === 0 && e.shiftKey);
      if (!isLeftOrbit && !isMiddleOrShift) return;

      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      map.stop();
      map.dragPan.disable();
      canvas.style.cursor = "grabbing";
      e.preventDefault();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const nextBearing = map.getBearing() + dx * 0.45;
      const nextPitch = Math.max(0, Math.min(75, map.getPitch() - dy * 0.35));
      map.jumpTo({ bearing: nextBearing, pitch: nextPitch });
    };

    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      if (!orbitMode) {
        map.dragPan.enable();
        canvas.style.cursor = mockGpsEnabled ? "crosshair" : "";
      } else {
        canvas.style.cursor = "grab";
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "q" || e.key === "Q") {
        map.stop();
        map.easeTo({ bearing: map.getBearing() - 30, duration: 280, essential: true });
      } else if (e.key === "e" || e.key === "E") {
        map.stop();
        map.easeTo({ bearing: map.getBearing() + 30, duration: 280, essential: true });
      }
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      map.dragPan.enable();
    };
  }, [orbitMode, isNavigating, mockGpsEnabled, mapReady]);

  const handleStepRotate = useCallback((deltaDeg: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.stop();
    map.easeTo({
      bearing: map.getBearing() + deltaDeg,
      duration: 320,
      essential: true,
    });
  }, []);

  const handleToggleQuick3D = useCallback(() => {
    onChangeMapViewMode(mapViewMode === "3d" ? "street" : "3d");
  }, [mapViewMode, onChangeMapViewMode]);

  const handleCompassAction = useCallback(() => {
    const map = mapRef.current;
    // During active navigation, toggle cleanly between Heading-Up and North-Up
    if (isNavigatingRef.current) {
      onToggleHeadingUp?.();
      return;
    }
    // Outside navigation: if map is manually rotated away from North and not in heading-up mode, reset bearing to 0° first
    if (map && !headingUpMode && Math.abs(map.getBearing()) > 2) {
      map.easeTo({
        bearing: 0,
        duration: 420,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
      return;
    }
    // Otherwise toggle Heading-Up mode cleanly in ANY mapViewMode (3D / Satellite / 2D Road)
    onToggleHeadingUp?.();
  }, [headingUpMode, onToggleHeadingUp]);

  const handleResetCampusView = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    map.stop();
    map.easeTo({
      center: dataset?.meta.center || DEFAULT_3D_CENTER,
      zoom: DEFAULT_3D_ZOOM,
      pitch: mapViewMode === "3d" ? DEFAULT_3D_PITCH : 0,
      bearing: 0,
      duration: 650,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
  }, [dataset, mapViewMode]);

  const hasRoutePath = Boolean(routeData?.path && routeData.path.length >= 2);

  if (webglUnavailable) {
    return (
      <div className="relative w-full h-full bg-[#E6EDF4]">
        <Fallback2DNavigationMap
          mapViewMode={mapViewMode === "3d" ? "street" : mapViewMode}
          onChangeMapViewMode={onChangeMapViewMode}
          buildings={buildings}
          walkwayEdges={walkwayEdges}
          categories={categories}
          displayOriginCoords={displayOriginCoords}
          rawOriginCoords={rawOriginCoords}
          userHeadingDeg={userHeadingDeg}
          gpsStatus={gpsStatus}
          gpsAccuracyMeters={gpsAccuracyMeters}
          followUser={followUser}
          headingUpMode={headingUpMode}
          locateTrigger={locateTrigger}
          isSnappedToPath={isSnappedToPath}
          isAutoRerouting={isAutoRerouting}
          autoRerouteError={autoRerouteError}
          distanceToTargetMeters={distanceToTargetMeters}
          focusedNode={focusedNode}
          targetBuilding={targetBuilding}
          selectedTargetDepartment={selectedTargetDepartment}
          onOpenArrivalGuide={onOpenArrivalGuide}
          routeData={routeData}
          isNavigating={isNavigating}
          navProgress={navProgress}
          voiceEnabled={voiceEnabled}
          isSimulatingWalk={isSimulatingWalk}
          recenterTrigger={recenterTrigger}
          mockGpsEnabled={mockGpsEnabled}
          isMockWalking={isMockWalking}
          mockWalkProgress={mockWalkProgress}
          hasLeftPanelOpen={hasLeftPanelOpen}
          onSelectBuilding={onSelectBuilding}
          onLocateMe={onLocateMe}
          onChangeFollowUser={onChangeFollowUser}
          onToggleHeadingUp={onToggleHeadingUp}
          onToggleVoice={onToggleVoice}
          onToggleSimulateWalk={onToggleSimulateWalk}
          onEndNavigation={onEndNavigation}
          onRecenterNavigation={onRecenterNavigation}
          onToggleMockGps={onToggleMockGps}
          onMockMapClick={onMockMapClick}
          onToggleMockWalk={onToggleMockWalk}
          onChangeMockProgress={onChangeMockProgress}
          onResetMockWalk={onResetMockWalk}
        />
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-[#E6EDF4]">
      <div ref={containerRef} className="public-map-controls w-full h-full" />

      {!mapReady && (
        <div className="absolute inset-0 z-10 bg-[#E6EDF4] flex flex-col items-center justify-center gap-2 text-slate-600">
          {datasetError ? (
            <>
              <span className="text-sm font-semibold">
                {t(
                  "โหลดข้อมูลแผนที่ 3D ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่",
                  "Failed to load 3D map data. Please check your connection and try again."
                )}
              </span>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-lg bg-[#F7F8F5] px-3 py-1.5 text-sm font-semibold text-[#0F766E] shadow-sm"
              >
                {t("ลองใหม่", "Retry")}
              </button>
            </>
          ) : (
            <>
              <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
              <span className="text-sm font-semibold">
                {t(
                  "กำลังสร้างแผนที่ 3D โรงพยาบาลสกลนคร...",
                  "Loading Sakon Nakhon Hospital 3D Map..."
                )}
              </span>
            </>
          )}
        </div>
      )}

      {indoorBuildingRoutes.length > 0 && (
        <div className="absolute top-3 left-3 z-[420] max-w-[min(360px,calc(100%-5.5rem))]">
          {activeIndoorRoute ? (
            <div className="rounded-2xl bg-[#F7F8F5]/95 border border-violet-200 shadow-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wide font-bold text-violet-700">
                    {t("เส้นทางย่อยภายในอาคาร", "Indoor Route")}
                  </p>
                  <p className="text-xs font-bold text-slate-800 truncate">
                    {activeIndoorRoute.building
                      ? getBuildingName(activeIndoorRoute.building, lang)
                      : t(
                          `อาคาร #${activeIndoorRoute.buildingId}`,
                          `Building #${activeIndoorRoute.buildingId}`
                        )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIndoorBuildingId(null);
                    setIndoorFloor(null);
                  }}
                  className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center touch-manipulation cursor-pointer"
                  aria-label={t("ออกจากมุมมองภายในอาคาร", "Exit indoor view")}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeIndoorRoute.floors.map((floor) => (
                  <button
                    key={floor || "unknown"}
                    type="button"
                    onClick={() => setIndoorFloor(floor)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors touch-manipulation cursor-pointer ${floor === activeIndoorFloor
                      ? "bg-violet-700 border-violet-700 text-white"
                      : "bg-[#F7F8F5] border-[#D4DBD6] text-slate-700 hover:bg-violet-50"
                      }`}
                  >
                    {floor
                      ? translatePlaceName(floor, lang)
                      : t("ชั้นไม่ระบุ", "Unspecified Floor")}
                  </button>
                ))}
              </div>
              <p className="text-[10px] leading-relaxed text-slate-600">
                {activeIndoorRoute.nodes
                  .filter((node) => node.floor.trim() === activeIndoorFloor)
                  .map((node) =>
                    node.name
                      ? translatePlaceName(node.name, lang)
                      : (lang === "en"
                          ? INDOOR_NODE_TYPE_LABEL_EN[node.node_type]
                          : INDOOR_NODE_TYPE_LABEL[node.node_type]) ||
                        t("จุดนำทาง", "Waypoint")
                  )
                  .join(" → ")}
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#F7F8F5]/95 border border-[#D4DBD6] shadow-lg p-2 space-y-1.5">
              {indoorBuildingRoutes.map((route) => (
                <button
                  key={route.buildingId}
                  type="button"
                  onClick={() => {
                    setIndoorFloor(route.floors[0] ?? "");
                    setIndoorBuildingId(route.buildingId);
                  }}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-900 text-xs font-bold flex items-center gap-2 text-left touch-manipulation cursor-pointer"
                >
                  <Building2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {t(
                      `เข้าอาคาร ${route.building ? getBuildingName(route.building, "th") : `#${route.buildingId}`}`,
                      `Enter ${route.building ? getBuildingName(route.building, "en") : `Building #${route.buildingId}`}`
                    )}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3D Route Preview Floating Status & Skip Button */}
      {isPreviewingRoute && (
        <>
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[450] pointer-events-none px-3">
            <div className="rounded-full bg-[#0F172A]/92 text-white px-4 py-2 shadow-lg border border-white/15 text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap">
              <Navigation className="w-4 h-4 text-sky-400 shrink-0" />
              <span>
                {t("กำลังดูตัวอย่างเส้นทาง 3D...", "Previewing 3D route...")}
              </span>
            </div>
          </div>
          <div className="absolute bottom-7 left-1/2 -translate-x-1/2 z-[450]">
            <button
              type="button"
              onClick={handleSkipPreview}
              aria-label={t("ข้ามพรีวิวเส้นทางและเริ่มนำทาง", "Skip route preview and start navigation")}
              className="min-h-[44px] px-6 rounded-full bg-[#0F172A]/95 hover:bg-slate-800 active:scale-95 text-white text-sm font-bold shadow-[0_10px_28px_rgba(15,23,42,0.38)] border border-white/20 flex items-center gap-2 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
            >
              <span>{t("ข้ามพรีวิว", "Skip preview")}</span>
            </button>
          </div>
        </>
      )}

      {/* Non-blocking WebGL Context Recovery Notice (e.g. after mobile phone lock/unlock GPU reclamation) */}
      {webglContextLost && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[560] pointer-events-none px-4 max-w-[calc(100vw-2rem)]">
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto rounded-2xl bg-slate-900/94 md:bg-slate-900/88 md:backdrop-blur-md text-white border border-white/15 shadow-xl px-4 py-3 flex flex-col items-center gap-2 text-center"
          >
            <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold">
              <RefreshCw className="w-4 h-4 animate-spin text-teal-300 shrink-0" />
              <span>
                {t(
                  "กำลังกู้คืนการแสดงผลแผนที่ 3D...",
                  "Restoring 3D map display..."
                )}
              </span>
            </div>
            {webglLostTooLong && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-[34px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                <span>{t("รีเฟรชแผนที่", "Refresh map")}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Google-Maps-Style Active Turn-by-Turn Navigation HUD */}
      {isNavigating && navProgress && targetBuilding && (
        <ActiveNavigationOverlay
          targetName={getBuildingName(
            routeData?.target_building || targetBuilding,
            lang
          )}
          selectedTargetDepartment={selectedTargetDepartment}
          onOpenArrivalGuide={onOpenArrivalGuide}
          navProgress={navProgress}
          nearbyHint={nearbyHint}
          isGuidedTourMode={isGuidedTourMode}
          tourSpeed={tourSpeed}
          totalStepsCount={totalStepsCount}
          offPathDistanceM={offPathDistanceM}
          isRouteLocked={routeLockState === "ON_PATH_LOCKED"}
          isAutoRerouting={isAutoRerouting}
          autoRerouteError={autoRerouteError}
          isOffline={isOffline}
          gpsUnavailableReason={gpsUnavailableReason}
          isManualStepMode={isManualStepMode}
          onEnableManualStepMode={onEnableManualStepMode}
          onExitManualStepMode={onExitManualStepMode}
          onManualPrevStep={onManualPrevStep}
          onManualNextStep={onManualNextStep}
          showWeakSignalPill={showWeakSignalPill}
          showLowAccuracyStartGuard={showLowAccuracyStartGuard}
          gpsAccuracyMeters={gpsAccuracyMeters}
          onDismissLowAccuracyStartGuard={onDismissLowAccuracyStartGuard}
          onChooseManualOrigin={onChooseManualOrigin}
          followUser={followUser}
          voiceEnabled={voiceEnabled}
          isSimulatingWalk={isSimulatingWalk}
          onRecenter={onRecenterNavigation}
          onToggleVoice={onToggleVoice}
          onToggleSimulateWalk={onToggleSimulateWalk}
          onChangeTourSpeed={onChangeTourSpeed}
          onTourPrevStep={onTourPrevStep}
          onTourNextStep={onTourNextStep}
          onTourReplay={onTourReplay}
          onSwitchToRealNavigation={onSwitchToRealNavigation}
          onEndNavigation={onEndNavigation}
        />
      )}

      {/* Auto-Rerouting Status Pill (only shown when actively recalculating outside navigation HUD) */}
      {!isNavigating && isAutoRerouting && (
        <div className="absolute top-[116px] md:top-16 left-1/2 -translate-x-1/2 z-[400] pointer-events-none">
          <div className="pointer-events-auto rounded-full bg-[#0F172A]/92 text-white px-3.5 py-1.5 shadow-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
            <span>
              {t("กำลังคำนวณเส้นทางใหม่...", "Recalculating route...")}
            </span>
          </div>
        </div>
      )}

      {/* Top-Right Language Toggle + Navigation Camera View Toggle + Apple Maps Style Frosted Glass Control Stack */}
      <div
        ref={controlsPopoverRef}
        className={`pointer-events-none absolute right-3 md:right-3.5 z-[410] flex flex-col items-end gap-2.5 ${isNavigating ? "top-40 sm:top-36" : "top-[120px] md:top-3.5"
          }`}
      >
        {!isNavigating && (
          <LanguageToggle isDarkBackground={mapViewMode === "satellite"} />
        )}

        {/* Navigation Camera Perspective Toggle (Top-Down Overview vs. 3rd-Person Chase View) */}
        {isNavigating && !isPreviewingRoute && (
          <div
            role="group"
            aria-label={t("มุมมองกล้องนำทาง", "Navigation camera perspective")}
            className="pointer-events-auto rounded-2xl border-[1.5px] border-[#B2BFB8] bg-[#F7F8F5]/95 shadow-[0_4px_18px_rgba(15,23,42,0.14)] p-1 flex flex-col gap-1"
          >
            <button
              type="button"
              onClick={() => handleChangeNavCameraView("top")}
              aria-pressed={navCameraView === "top"}
              title={t("มุมมองด้านบน (ภาพรวมเส้นทาง)", "Top-down overview")}
              aria-label={t("สลับเป็นมุมมองด้านบน", "Switch to top-down overview")}
              className={`min-h-[34px] px-2.5 py-1.5 rounded-xl text-[13px] font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] ${navCameraView === "top"
                ? "bg-[#0F766E] text-white shadow-xs"
                : "text-[#2D3B37] hover:bg-slate-100/80"
                }`}
            >
              <MapIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{t("มุมบน", "Top")}</span>
            </button>
            <button
              type="button"
              onClick={() => handleChangeNavCameraView("third_person")}
              aria-pressed={navCameraView === "third_person"}
              title={t("มุมมองบุคคลที่ 3 (ตามหลัง)", "3rd-person chase view")}
              aria-label={t("สลับเป็นมุมมองบุคคลที่ 3", "Switch to 3rd-person view")}
              className={`min-h-[34px] px-2.5 py-1.5 rounded-xl text-[13px] font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] ${navCameraView === "third_person"
                ? "bg-[#0F766E] text-white shadow-xs"
                : "text-[#2D3B37] hover:bg-slate-100/80"
                }`}
            >
              <Navigation className="w-3.5 h-3.5 shrink-0" />
              <span>{t("บุคคลที่ 3", "3rd")}</span>
            </button>
          </div>
        )}

        <div
          className="pointer-events-auto relative rounded-2xl bg-[#F7F8F5]/95 backdrop-blur-md border-[1.5px] border-[#B2BFB8] shadow-sm divide-y divide-[#C3CEC8]"
        >
          {/* 1) One-tap 3D / 2D Quick Mode Toggle (instant layer switch, zero reload) */}
          <button
            type="button"
            onClick={handleToggleQuick3D}
            title={
              mapViewMode === "3d"
                ? t("สลับเป็นแผนที่ 2D", "Switch to 2D Map")
                : t("สลับเป็นแผนที่ 3D", "Switch to 3D Map")
            }
            aria-label={
              mapViewMode === "3d"
                ? t("สลับเป็นแผนที่ 2D", "Switch to 2D Map")
                : t("สลับเป็นแผนที่ 3D", "Switch to 3D Map")
            }
            className="w-10 h-10 rounded-t-2xl text-sm font-bold tracking-tight flex items-center justify-center transition-colors cursor-pointer touch-manipulation bg-[#E2EFEA] text-[#0B534D] hover:bg-[#D2E7DF]"
          >
            {mapViewMode === "3d" ? "2D" : "3D"}
          </button>

          {/* 2) Layers & Display Settings Popover Trigger */}
          <button
            type="button"
            onClick={() => setControlsOpen((prev) => !prev)}
            title={t("ชั้นข้อมูลและการแสดงผล", "Layers & Display Settings")}
            aria-label={t(
              "ชั้นข้อมูลและการแสดงผล",
              "Layers & Display Settings"
            )}
            aria-expanded={controlsOpen}
            className={`w-10 h-10 flex items-center justify-center transition-colors cursor-pointer touch-manipulation ${controlsOpen || mockGpsEnabled
              ? "bg-teal-50 text-[#0F766E]"
              : "text-[#2D3B37] hover:bg-slate-100/80"
              }`}
          >
            <Layers className="w-[18px] h-[18px]" />
          </button>

          {/* 3) Locate Me */}
          <button
            type="button"
            onClick={onLocateMe}
            title={
              followUser && gpsAccuracyMeters !== null && gpsStatus === "ready"
                ? `${t("ตำแหน่งฉัน", "My Location")} (±${formatDistance(
                  gpsAccuracyMeters,
                  lang
                )})`
                : t("ตำแหน่งฉัน", "My Location")
            }
            aria-label={t("ตำแหน่งฉัน", "My Location")}
            className={`w-10 h-10 flex items-center justify-center transition-colors cursor-pointer touch-manipulation ${followUser
              ? "bg-teal-50 text-[#0F766E]"
              : "text-[#2D3B37] hover:bg-slate-100/80"
              }`}
          >
            <LocateFixed className="w-[18px] h-[18px]" />
          </button>

          {/* 4) Unified Compass / Heading-Up Control (works in 3D, Satellite, and 2D without switching mode) */}
          <button
            type="button"
            onClick={handleCompassAction}
            title={
              headingUpMode && followUser
                ? t("ปิดโหมดหมุนตามทิศ", "Disable Heading-Up Mode")
                : isRotated
                  ? t("รีเซ็ตทิศเหนือ", "Reset North")
                  : t("หมุนแผนที่ตามทิศ", "Enable Heading-Up Mode")
            }
            aria-label={t(
              "เข็มทิศ / หมุนแผนที่ตามทิศ",
              "Compass / Heading-Up Mode"
            )}
            className={`w-10 h-10 rounded-b-2xl flex items-center justify-center transition-colors cursor-pointer touch-manipulation ${headingUpMode && followUser
              ? "bg-teal-50 text-[#0F766E]"
              : "text-[#2D3B37] hover:bg-slate-100/80"
              }`}
          >
            <Compass
              ref={compassIconRef}
              className="w-[18px] h-[18px] transition-transform duration-150"
            />
          </button>

          {controlsOpen && (
            <div
              className="absolute top-0 md:top-[56px] right-12 z-20 w-[276px] rounded-2xl border-[1.5px] border-[#B2BFB8] shadow-[0_12px_32px_rgba(15,23,42,0.16)] p-3 space-y-3 bg-[#F7F8F5]/95"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-bold text-[#1A2421] truncate">
                  {t("รูปแบบแผนที่", "Map Style")}
                </span>
                <button
                  type="button"
                  onClick={() => setControlsOpen(false)}
                  aria-label={t("ปิดแผงควบคุม", "Close controls")}
                  className="w-6 h-6 rounded-lg hover:bg-slate-100 text-[#52635D] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Map Mode Switcher */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100/90">
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("3d");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] px-1.5 rounded-lg text-[13px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${mapViewMode === "3d"
                    ? "bg-[#0F766E] text-white shadow-xs"
                    : "text-[#2D3B37] hover:bg-[#E7ECE8]"
                    }`}
                >
                  <Box className="w-3.5 h-3.5 shrink-0" />
                  <span>3D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("satellite");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] px-1.5 rounded-lg text-[13px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${mapViewMode === "satellite"
                    ? "bg-[#0F766E] text-white shadow-xs"
                    : "text-[#2D3B37] hover:bg-[#E7ECE8]"
                    }`}
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("ดาวเทียม", "Satellite")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("street");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] px-1.5 rounded-lg text-[13px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${mapViewMode === "street"
                    ? "bg-[#0F766E] text-white shadow-xs"
                    : "text-[#2D3B37] hover:bg-[#E7ECE8]"
                    }`}
                >
                  <MapIcon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("แผนที่ 2D", "2D Map")}</span>
                </button>
              </div>

              {/* 3D Display Controls */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setForceTranslucent((prev) => !prev)}
                  className={`min-h-[36px] min-w-0 px-2.5 rounded-xl border text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${forceTranslucent
                    ? "bg-[#0F766E] border-[#0F766E] text-white"
                    : "bg-[#F7F8F5] border-[#A9B7B0] text-[#2D3B37] hover:bg-slate-50"
                    }`}
                >
                  <Eye className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("โปร่งแสง", "Translucent")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleResetCampusView();
                    setControlsOpen(false);
                  }}
                  className="min-h-[36px] min-w-0 px-2.5 rounded-xl border border-[#A9B7B0] bg-[#F7F8F5] hover:bg-slate-50 text-[13px] font-semibold text-[#2D3B37] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("รีเซ็ตมุม", "Reset View")}</span>
                </button>

                {hasLegendContent && (
                  <button
                    type="button"
                    onClick={() => {
                      setLegendOpen((prev) => !prev);
                      setControlsOpen(false);
                    }}
                    className="min-h-[36px] min-w-0 px-2.5 rounded-xl border border-[#A9B7B0] bg-[#F7F8F5] hover:bg-slate-50 text-[13px] font-semibold text-[#2D3B37] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {t("คำอธิบายสี", "Color Legend")}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onToggleMockGps();
                    setControlsOpen(false);
                  }}
                  className={`min-h-[36px] min-w-0 px-2.5 rounded-xl border text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${mockGpsEnabled
                    ? "bg-amber-500 border-amber-600 text-white"
                    : "bg-[#F7F8F5] border-[#A9B7B0] text-[#2D3B37] hover:bg-amber-50"
                    }`}
                >
                  <Navigation className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {mockGpsEnabled
                      ? t("ปิดจำลอง", "Stop Mock")
                      : t("จำลอง GPS", "Mock GPS")}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Campus Building Info Card (when clicking a 3D building not yet linked in DB) */}
      {selectedCampusInfo && !mockGpsEnabled && (
        <div className="absolute bottom-28 md:bottom-16 left-4 z-[430] max-w-sm w-full rounded-2xl bg-[#F7F8F5]/95 border-[1.5px] border-[#B2BFB8] shadow-xl p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0 shadow-xs"
                style={{ backgroundColor: selectedCampusInfo.color }}
              >
                <Building2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-heading text-sm font-bold text-[#0F172A] leading-snug">
                  {translatePlaceName(selectedCampusInfo.name, lang)}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {(lang === "en"
                    ? CATEGORY_LABEL_EN[selectedCampusInfo.category]
                    : CATEGORY_LABEL_TH[selectedCampusInfo.category]) ||
                    t(
                      "อาคารภายใน รพ.สกลนคร",
                      "Sakon Nakhon Hospital Building"
                    )}{" "}
                  • {formatFloorCount(selectedCampusInfo.levels, lang)} (~
                  {formatDistance(selectedCampusInfo.height, lang)})
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCampusInfo(null)}
              aria-label={t("ปิดข้อมูลอาคาร", "Close building info")}
              className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {selectedCampusInfo.indoor_guide ? (
            <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line max-h-40 overflow-y-auto bg-slate-50 rounded-xl p-2.5 border border-slate-100">
              {translateMultiline(selectedCampusInfo.indoor_guide, lang)}
            </p>
          ) : (
            <p className="text-xs text-slate-600 leading-relaxed flex items-start gap-1.5">
              <Navigation className="w-3.5 h-3.5 text-[#0F766E] shrink-0 mt-0.5" />
              <span>
                {t(
                  "สามารถเชื่อมจุดอาคารนี้เข้ากับระบบนำทางได้ที่หน้า Admin Map Editor",
                  "This building can be linked to the navigation system in the Admin Map Editor."
                )}
              </span>
            </p>
          )}
        </div>
      )}

      {/* Floating Mock GPS Simulator Bar */}
      {mockGpsEnabled && (
        <div className="absolute bottom-28 md:bottom-16 left-3 right-3 md:left-4 md:right-4 z-[420] flex justify-center pointer-events-none">
          <div className="pointer-events-auto max-w-lg w-full rounded-2xl bg-[#F7F8F5]/95 border border-amber-300 shadow-xl px-4 py-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-800 min-w-0">
                <Compass className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {t(
                    "โหมดจำลองพิกัด 3D (คลิกบนพื้นที่แผนที่เพื่อวางจุดยืน หรือจำลองการเดิน)",
                    "3D Mock GPS Mode (click the map to set position or simulate walking)"
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={onToggleMockGps}
                aria-label={t("ปิดโหมดจำลองพิกัด", "Close Mock GPS mode")}
                className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {hasRoutePath ? (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onToggleMockWalk}
                  className="min-h-[40px] px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
                >
                  {isMockWalking ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>{t("หยุดเดิน", "Pause")}</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>{t("เดินตามเส้นทาง", "Walk Route")}</span>
                    </>
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(mockWalkProgress)}
                  onChange={(e) => onChangeMockProgress(Number(e.target.value))}
                  aria-label={t(
                    "เลื่อนตำแหน่งจำลองตามเส้นทาง",
                    "Scrub mock walk position along route"
                  )}
                  className="flex-1 accent-[#0F766E] cursor-pointer"
                />

                <span className="text-xs font-bold text-slate-700 w-9 text-right tabular-nums">
                  {Math.round(mockWalkProgress)}%
                </span>

                <button
                  type="button"
                  onClick={onResetMockWalk}
                  title={t("รีเซ็ตไปจุดเริ่มต้นเส้นทาง", "Reset to route start")}
                  aria-label={t(
                    "รีเซ็ตไปจุดเริ่มต้นเส้นทาง",
                    "Reset to route start"
                  )}
                  className="min-h-[40px] min-w-[40px] rounded-xl border border-[#A9B7B0] hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                {t(
                  "เลือกอาคารปลายทางก่อน เพื่อใช้งานปุ่มจำลองเดินตามเส้นทาง (หรือคลิกบนแผนที่ 3D เพื่อกำหนดจุดยืนจำลองได้เลย)",
                  "Select a destination building first to simulate walking along the route (or click the 3D map to set a mock position)."
                )}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Bottom-Right Collapsible Legend & Desktop 360° Orbit Bar (neatly clears left floating card & mobile bottom sheet) */}
      {!isNavigating && hasLegendContent && (
        <div
          ref={legendPopoverRef}
          className="absolute bottom-32 md:bottom-4 right-3 md:right-16 z-[400] flex flex-col items-end"
        >
          {legendOpen && (
            <div className="mb-2 w-64 rounded-2xl bg-[#F7F8F5]/95 border-[1.5px] border-[#B2BFB8] shadow-[0_12px_32px_rgba(15,23,42,0.16)] p-3 space-y-2 text-[13px] font-semibold text-[#2D3B37]">
              <div className="flex items-center justify-between pb-1 border-b border-slate-100 gap-2">
                <span className="text-[#1A2421] font-bold truncate">
                  {t("คำอธิบายสีแผนที่", "Map Color Legend")}
                </span>
                <button
                  type="button"
                  onClick={() => setLegendOpen(false)}
                  aria-label={t("ปิดคำอธิบายสี", "Close color legend")}
                  className="w-6 h-6 rounded-lg hover:bg-slate-100 text-[#52635D] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {visibleLegendItems.map((item) => {
                  const displayLabel =
                    lang === "en" && item.label_en?.trim()
                      ? item.label_en.trim()
                      : item.label_th;
                  return (
                    <span
                      key={`legend-3d-${item.id}-${item.sort_order}`}
                      className="flex items-center gap-2 min-w-0"
                    >
                      <span
                        className="w-3 h-3 rounded-xs inline-block shrink-0 border border-black/10"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate">{displayLabel}</span>
                    </span>
                  );
                })}
                {hasActiveRoute && (
                  <span
                    className={`flex items-center gap-2 min-w-0 ${
                      visibleLegendItems.length > 0
                        ? "pt-1 border-t border-slate-100"
                        : ""
                    }`}
                  >
                    <span className="w-4 h-1.5 rounded-full bg-[#0EA5E9] inline-block shrink-0" />
                    <span className="truncate">
                      {t("เส้นทางนำทาง", "Navigation Route")}
                    </span>
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="hidden md:flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLegendOpen((prev) => !prev)}
              title={t("คำอธิบายสี", "Color Legend")}
              aria-expanded={legendOpen}
              className={`h-9 px-3 rounded-xl border-[1.5px] shadow-[0_4px_14px_rgba(15,23,42,0.10)] text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${legendOpen
                ? "bg-[#0F766E] border-[#0F766E] text-white"
                : "bg-[#F7F8F5]/95 border-[#B2BFB8] text-[#2D3B37] hover:bg-[#E7ECE8]"
                }`}
            >
              <Info className="w-3.5 h-3.5 shrink-0" />
              <span>{t("คำอธิบายสี", "Color Legend")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default memo(Public3DMap);
