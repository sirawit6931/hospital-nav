"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  Copy,
  ExternalLink,
  Headphones,
  Loader2,
  LocateFixed,
  Navigation,
  QrCode,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  api,
  extractApiError,
  fetchPublicWalkways,
  type Announcement,
  type Category,
  type Department,
  type MapLegendItem,
  type MapNode,
  type PublicWalkwayEdge,
  type QuickMenuButton,
  type RouteResponse,
  type ServicePoint,
} from "@/lib/api";
import {
  FILTER_CHIPS,
  HOSPITAL_CENTER,
  calculateBearing,
  calculateDistanceMeters,
  classifyBuilding,
  extractCompassHeadingFromOrientation,
  type CompassHeadingSource,
  interpolateAlongPolyline,
  smoothPathWithFillets,
  snapToPolyline,
  type FilterCategoryId,
  type FilterChipOption,
} from "@/lib/hospital";
import type { MapViewMode } from "@/lib/hospital3d";
import {
  getOrCreateAnalyticsSessionId,
  parseQrStartNodeId,
  recordQrScanOnce,
  shouldRecordPageView,
  shouldTrackAnalyticsContext,
  trackAnalyticsEvent,
  trackSearchSelect,
} from "@/lib/analytics";
import {
  buildActiveNavigationSteps,
  computeRouteProgress,
  extractRouteEdgeIntervals,
  getRouteEnvironment,
  prefetchNavigationSpeech,
  samplePointAtDistance,
  pendingTurnCue,
  setNavigationSpeechPlaybackSpeed,
  speakNavigation,
  stopThaiNavigationSpeech,
  unlockSpeechSynthesis,
  type NavigationStep,
  type RouteEdgeInterval,
} from "@/lib/navigation";
import {
  formatTourSpeechByVerbosity,
  getNavigationSpeechSpeedProfile,
  type SpeechVerbosity,
} from "@/lib/speechText";
import { buildUnifiedCategoryIndex } from "@/utils/adminHelpers";
import { getQuickMenuIcon } from "@/lib/quickMenuIcons";
import {
  doesDepartmentBelongToBuilding,
  findMatchingDepartment,
  resolveNextTargetDepartment,
} from "@/lib/departmentGrouping";
import { rankBuildingsByQuery } from "@/lib/search";
import {
  loadNavigationLandmarks,
  nearbyHintText,
  type NavigationLandmark,
} from "@/lib/landmarks";
import { LanguageProvider, useLanguage } from "@/contexts/LanguageContext";
import {
  formatDistance,
  formatMinutes,
  getBuildingName,
  getCategoryName,
  needsDynamicTranslation,
  translateCategoryLabel,
  translateText,
} from "@/lib/hospitalTranslations";
import AnnouncementBanner from "@/components/AnnouncementBanner";
import AnnouncementDetailModal from "@/components/AnnouncementDetailModal";
import BuildingCard from "@/components/BuildingCard";
import BuildingDetailView from "@/components/BuildingDetailView";
import RoutePanel from "@/components/RoutePanel";
import ServiceDirectory from "@/components/ServiceDirectory";
import ArrivalModal from "@/components/ArrivalModal";
import BuildingCategoryRail from "@/components/BuildingCategoryRail";
import FloatingSearchOverlay, {
  type QuickPoiChip,
} from "@/components/FloatingSearchOverlay";
import HospitalMenuDrawer from "@/components/HospitalMenuDrawer";
import FeedbackModal from "@/components/FeedbackModal";
import MobileBottomSheet, {
  type SheetDetent,
} from "@/components/MobileBottomSheet";
import type { Public3DMapLiveController } from "@/components/maps/Public3DMap";
import {
  ARRIVAL_DISTANCE_M,
  COLD_START_MAX_ACCURACY_M,
  GOOD_ACCURACY_M,
  MAX_GPS_READING_AGE_MS,
  MEDIUM_ACCURACY_M,
  QR_ANCHOR_RELEASE_MOVE_M,
  REROUTE_COOLDOWN_MS,
  REROUTE_DISTANCE_M,
  STALE_GPS_TIMEOUT_MS,
  beginStartGuard,
  gpsNotice,
  WEAK_SIGNAL_PERSIST_MS,
  createHospitalGpsFilter,
  isWithinHospitalBounds,
  type GpsFilterStatusReason,
  type GpsSignalTier,
  type HospitalGpsFilter,
  type RouteLockState,
} from "@/utils/gpsFilter";
import {
  createDeviceMotionStepDetector,
  type MotionPermissionResult,
  type StepDetectorStatus,
} from "@/utils/stepDetector";
import {
  clearActiveNavSession,
  loadActiveNavSession,
  saveActiveNavSession,
} from "@/utils/navSessionStorage";
import {
  IN_APP_BROWSER_DISMISSED_KEY,
  copyUrlToClipboard,
  detectInAppBrowser,
  getInAppBrowserLabel,
  type InAppBrowserKind,
} from "@/utils/browserCompat";

function MapLoadingFallback() {
  const { t } = useLanguage();
  return (
    <div className="w-full h-full bg-[#E6EDF4] flex flex-col items-center justify-center gap-2 text-slate-600">
      <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
      <span className="text-sm font-medium">
        {t(
          "กำลังโหลดแผนที่โรงพยาบาลสกลนคร...",
          "Loading Sakon Nakhon Hospital map..."
        )}
      </span>
    </div>
  );
}

const Public3DMap = dynamic(
  () => import("@/components/maps/Public3DMap"),
  {
    ssr: false,
    loading: () => <MapLoadingFallback />,
  }
);

type PanelView = "none" | "buildings" | "detail" | "route" | "services";

const SNAP_THRESHOLD_METERS = 10;
const REROUTE_OFF_PATH_METERS = REROUTE_DISTANCE_M;
const REROUTE_MIN_MOVE_METERS = 8;
const ARRIVAL_THRESHOLD_METERS = ARRIVAL_DISTANCE_M;

const DESKTOP_MEDIA_QUERY = "(min-width: 768px)";

function subscribeDesktopViewport(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", callback);
    return () => mql.removeEventListener("change", callback);
  }
  mql.addListener(callback);
  return () => mql.removeListener(callback);
}

function getDesktopViewportSnapshot(): boolean | null {
  if (typeof window === "undefined") return null;
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function getDesktopViewportServerSnapshot(): boolean | null {
  return null;
}

export default function HomePage() {
  return (
    <LanguageProvider>
      <Suspense fallback={<MapLoadingFallback />}>
        <HomePageContent />
      </Suspense>
    </LanguageProvider>
  );
}

function HomePageContent() {
  const { lang, t, translationVersion, requestTranslations } = useLanguage();
  const isDesktopViewport = useSyncExternalStore(
    subscribeDesktopViewport,
    getDesktopViewportSnapshot,
    getDesktopViewportServerSnapshot
  );
  const langRef = useRef(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);
  const [panelView, setPanelView] = useState<PanelView>("none");
  const [detailBuilding, setDetailBuilding] = useState<MapNode | null>(null);
  const [activeChipId, setActiveChipId] = useState<string | null>(null);
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>("3d");
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterCategoryId>("all");

  const [buildings, setBuildings] = useState<MapNode[]>([]);
  const [allBuildings, setAllBuildings] = useState<MapNode[]>([]);
  const [walkwayEdges, setWalkwayEdges] = useState<PublicWalkwayEdge[]>([]);
  const [isLoadingBuildings, setIsLoadingBuildings] = useState(true);
  const [buildingsError, setBuildingsError] = useState<string | null>(null);

  // Live API-driven public metadata (categories, service points, announcements, QR start_node)
  const [categories, setCategories] = useState<Category[]>([]);
  const [servicePoints, setServicePoints] = useState<ServicePoint[]>([]);
  const [isLoadingServices, setIsLoadingServices] = useState(true);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [quickMenus, setQuickMenus] = useState<QuickMenuButton[]>([]);
  const [quickMenusLoaded, setQuickMenusLoaded] = useState(false);
  const [mapLegendItems, setMapLegendItems] = useState<MapLegendItem[] | null>(
    null
  );
  const [activeQuickMenu, setActiveQuickMenu] =
    useState<QuickMenuButton | null>(null);
  const [qrOriginNode, setQrOriginNode] = useState<MapNode | null>(null);
  const [closedQrOriginNotice, setClosedQrOriginNotice] = useState<MapNode | null>(null);
  const [qrBannerDismissed, setQrBannerDismissed] = useState(false);
  const [qrFocusTrigger, setQrFocusTrigger] = useState(0);
  const [isAnnouncementBannerVisible, setIsAnnouncementBannerVisible] = useState(false);
  const searchParams = useSearchParams();
  const previewParam = searchParams.get("preview_version_id");
  const previewVersionId = useMemo<number | null>(() => {
    if (!previewParam) return null;
    const parsed = Number(previewParam);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }, [previewParam]);
  const hasQrStartNodeRef = useRef<boolean>(false);
  const previewVersionIdRef = useRef<number | null>(previewVersionId);
  const prevPreviewVersionIdRef = useRef<number | null>(previewVersionId);
  const buildingsRequestSeqRef = useRef<number>(0);
  const buildingsAbortControllerRef = useRef<AbortController | null>(null);
  const walkwaysRequestSeqRef = useRef<number>(0);
  const restoredRouteRef = useRef<RouteResponse | null>(null);

  const [gpsStatus, setGpsStatus] = useState<
    "idle" | "locating" | "ready" | "fallback"
  >("idle");
  const [hasRealGpsFix, setHasRealGpsFix] = useState<boolean>(false);
  const [isOutsideHospital, setIsOutsideHospital] = useState<boolean>(false);
  const [gpsStatusNotice, setGpsStatusNotice] = useState<{
    kind: "outside_hospital" | "low_accuracy_ip" | "permission_denied" | "unavailable";
    message: string;
  } | null>(null);
  const [debugGpsEnabled, setDebugGpsEnabled] = useState<boolean>(false);
  const debugGpsEnabledRef = useRef<boolean>(false);
  const [debugFpsEnabled, setDebugFpsEnabled] = useState<boolean>(false);
  const [debugFpsStats, setDebugFpsStats] = useState<{
    fps: number;
    avgFrameMs: number;
  }>({ fps: 0, avgFrameMs: 0 });
  const [debugNowMs, setDebugNowMs] = useState<number>(() => Date.now());
  const [gpsDebugInfo, setGpsDebugInfo] = useState<{
    rawCoords: [number, number] | null;
    rawAccuracy: number | null;
    rawTimestamp: number | null;
    filteredCoords: [number, number] | null;
    tier: GpsSignalTier;
    snapped: boolean;
    lockState: RouteLockState;
    progressS: number | null;
    offPathM: number;
    reason:
    | GpsFilterStatusReason
    | "fallback_hospital_center"
    | "out_of_bounds"
    | "permission_denied"
    | "unavailable"
    | "qr_anchor_locked"
    | "mock_active";
  }>({
    rawCoords: null,
    rawAccuracy: null,
    rawTimestamp: null,
    filteredCoords: null,
    tier: "weak",
    snapped: false,
    lockState: "OFF_PATH",
    progressS: null,
    offPathM: 0,
    reason: "fallback_hospital_center",
  });
  const [routeLockState, setRouteLockState] = useState<RouteLockState>("OFF_PATH");
  const routeLockStateRef = useRef<RouteLockState>("OFF_PATH");
  const [confirmedProgressS, setConfirmedProgressS] = useState<number | null>(null);
  const [displayProgressS, setDisplayProgressS] = useState<number | null>(null);
  const seedProgress = useCallback((s: number | null) => {
    setConfirmedProgressS(s);
    setDisplayProgressS(s);
  }, []);
  const [liveOffPathDistanceM, setLiveOffPathDistanceM] = useState<number>(0);
  const liveOffPathDistanceMRef = useRef<number>(0);
  const lastValidGpsTimestampRef = useRef<number>(0);
  const rerouteFailStreakRef = useRef<number>(0);
  const rerouteBlockedUntilRef = useRef<number>(0);
  const [userGpsCoords, setUserGpsCoords] =
    useState<[number, number]>(HOSPITAL_CENTER);
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [gpsSignalTier, setGpsSignalTier] = useState<GpsSignalTier>("good");
  const [{ weak: showWeakSignalPill, guard: startGuard }, notifyGps] = useReducer(
    gpsNotice, { weak: false, guard: null }
  );
  const [userHeadingDeg, setUserHeadingDeg] = useState<number>(0);
  const [followUser, setFollowUser] = useState<boolean>(false);
  const [headingUpMode, setHeadingUpMode] = useState<boolean>(false);
  const headingUpModeRef = useRef<boolean>(false);
  useEffect(() => {
    headingUpModeRef.current = headingUpMode;
  }, [headingUpMode]);
  const [locateTrigger, setLocateTrigger] = useState<number>(0);
  const [compassPermissionVersion, setCompassPermissionVersion] = useState<number>(0);
  const [compassPermissionState, setCompassPermissionState] = useState<
    "prompt" | "granted" | "denied" | "unsupported"
  >("prompt");
  const [compassDebugInfo, setCompassDebugInfo] = useState<{
    source: CompassHeadingSource | "none";
    rawDeg: number | null;
    smoothDeg: number | null;
  }>({
    source: "none",
    rawDeg: null,
    smoothDeg: null,
  });
  const [pdrPermissionState, setPdrPermissionState] = useState<
    MotionPermissionResult | undefined
  >(undefined);
  const pdrHasConfirmedWalkingRef = useRef<boolean>(false);
  const [pdrDebugInfo, setPdrDebugInfo] = useState<{
    status: StepDetectorStatus;
    isWalking: boolean;
    stepCount: number;
    unverifiedAdvanceM: number;
    offsetM: number;
    gatedByHeading: boolean;
  }>({
    status: "idle",
    isWalking: false,
    stepCount: 0,
    unverifiedAdvanceM: 0,
    offsetM: 0,
    gatedByHeading: false,
  });
  const hasAbsoluteCompassRef = useRef<boolean>(false);
  const receivedAbsoluteCompassRef = useRef<boolean>(false);
  const compassUnstableUntilRef = useRef(0);
  const previousCompassRef = useRef<number | null>(null);
  const lastCompassAtRef = useRef<number>(0);
  const lastCompassEventPerfRef = useRef<number>(0);
  const lastCompassDebugCommitAtRef = useRef<number>(0);
  const outdoorCourseSinceRef = useRef<number | null>(null);
  const hasInitialGpsFixRef = useRef<boolean>(false);
  const gpsFilterRef = useRef<HospitalGpsFilter | null>(null);
  if (!gpsFilterRef.current) {
    gpsFilterRef.current = createHospitalGpsFilter();
  }
  const gpsSignalTierRef = useRef<GpsSignalTier>("good");
  const lastGpsAccuracyRef = useRef<number | null>(null);
  const weakSignalSinceRef = useRef<number | null>(null);
  const lastWatchPositionAtRef = useRef<number>(0);
  const navStartedAtRef = useRef<number>(0);
  const navResumedAtRef = useRef<number>(0);
  const lastWatchRestartAtRef = useRef<number>(0);
  const [gpsWatchRestartSeq, setGpsWatchRestartSeq] = useState<number>(0);
  const wakeLockSentinelRef = useRef<WakeLockSentinel | null>(null);
  const wakeLockRequestingRef = useRef<boolean>(false);

  // Phase 3: Offline state, In-App Browser hint (SSR-safe defaults), and GPS-denied Manual Step Mode
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const isOfflineRef = useRef<boolean>(false);
  const pendingOfflineRerouteRef = useRef<{
    targetId: number;
    queuedAtMs: number;
  } | null>(null);
  const onlineRetryTimerRef = useRef<number | null>(null);
  const [inAppBrowser, setInAppBrowser] = useState<InAppBrowserKind | null>(null);
  const [inAppBannerDismissed, setInAppBannerDismissed] = useState<boolean>(false);
  const [inAppLinkCopied, setInAppLinkCopied] = useState<boolean>(false);
  const inAppCopyTimerRef = useRef<number | null>(null);
  const [gpsUnavailableReason, setGpsUnavailableReason] = useState<
    "permission_denied" | "unavailable" | null
  >(null);
  const [isManualStepMode, setIsManualStepMode] = useState<boolean>(false);
  const isManualStepModeRef = useRef<boolean>(false);
  const [manualStepIndex, setManualStepIndex] = useState<number>(0);

  const qrAnchorCoordsRef = useRef<[number, number] | null>(null);
  const qrAnchorMediumConfirmCountRef = useRef<number>(0);
  const skipNextOriginRouteFetchRef = useRef<boolean>(false);
  const isAutoReroutingRef = useRef<boolean>(false);
  const autoRerouteErrorTimerRef = useRef<number | null>(null);
  const prevMovementCoordsRef = useRef<[number, number]>(HOSPITAL_CENTER);

  const [originMode, setOriginMode] = useState<"gps" | "building">("gps");
  const [originBuildingId, setOriginBuildingId] = useState<number | null>(null);
  const [targetBuilding, setTargetBuilding] = useState<MapNode | null>(null);
  const [selectedTargetDepartment, setSelectedTargetDepartment] =
    useState<Department | null>(null);
  const [focusedNode, setFocusedNode] = useState<MapNode | null>(null);

  const [routeData, setRouteData] = useState<RouteResponse | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [isAutoRerouting, setIsAutoRerouting] = useState(false);
  const [autoRerouteError, setAutoRerouteError] = useState<string | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  // Mock GPS & Walk Simulator state
  const [mockGpsEnabled, setMockGpsEnabled] = useState(false);
  const [isMockWalking, setIsMockWalking] = useState(false);
  const [mockWalkProgress, setMockWalkProgress] = useState(0);
  const mockWalkProgressRef = useRef<number>(0);
  useEffect(() => {
    mockWalkProgressRef.current = mockWalkProgress;
  }, [mockWalkProgress]);

  // Active Turn-by-Turn Navigation Mode (Google Maps style) + Separate Guided 3D Tour Mode
  const [isNavigating, setIsNavigating] = useState(false);
  const [isGuidedTourMode, setIsGuidedTourMode] = useState(false);
  const [tourSpeed, setTourSpeed] = useState<1 | 2 | 3>(1);
  const [isPreviewingRoute, setIsPreviewingRoute] = useState(false);
  const [landmarks, setLandmarks] = useState<NavigationLandmark[]>([]);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const voiceEnabledRef = useRef<boolean>(true);
  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);
  const [isSimulatingWalk, setIsSimulatingWalk] = useState(false);
  const [recenterTrigger, setRecenterTrigger] = useState(0);
  const simDistanceRef = useRef<number>(0);
  const spokenKeysRef = useRef<Set<string>>(new Set());
  const isGuidedTourModeRef = useRef<boolean>(false);
  const tourSpeedRef = useRef<1 | 2 | 3>(1);
  const preTourCoordsRef = useRef<[number, number] | null>(null);

  useEffect(() => {
    isGuidedTourModeRef.current = isGuidedTourMode;
  }, [isGuidedTourMode]);

  useEffect(() => {
    tourSpeedRef.current = tourSpeed;
  }, [tourSpeed]);

  const mapBuildings = useMemo(
    () => (allBuildings.length > 0 ? allBuildings : buildings),
    [allBuildings, buildings]
  );

  useEffect(() => {
    let active = true;
    loadNavigationLandmarks({
      previewVersionId,
      buildings: mapBuildings,
    }).then((list) => {
      if (active) setLandmarks(list);
    });
    return () => {
      active = false;
    };
  }, [previewVersionId, mapBuildings]);

  const effectiveIsPreviewingRoute =
    isPreviewingRoute &&
    Boolean(routeData?.path && routeData.path.length >= 2);

  // Imperative 60fps MapLibre pose controller & live refs (eliminates React re-render storm during navigation)
  const mapControllerRef = useRef<Public3DMapLiveController | null>(null);
  const isNavigatingRef = useRef<boolean>(false);
  const isSimulatingWalkRef = useRef<boolean>(false);
  const followUserRef = useRef<boolean>(false);
  const liveCoordsRef = useRef<[number, number]>(HOSPITAL_CENTER);
  const liveHeadingRef = useRef<number>(0);
  const lastNavGpsCommitAtRef = useRef<number>(0);
  const lastCompassStateAtRef = useRef<number>(0);
  const activeRoutePathRef = useRef<[number, number][] | null>(null);
  const routeEdgeIntervalsRef = useRef<RouteEdgeInterval[]>([]);
  const nearbyWalkwaySegments = useMemo<[number, number][][]>(
    () => walkwayEdges.map((edge) => [edge.from, edge.to]),
    [walkwayEdges]
  );
  const nearbyWalkwaySegmentsRef = useRef<[number, number][][]>(nearbyWalkwaySegments);
  useEffect(() => {
    nearbyWalkwaySegmentsRef.current = nearbyWalkwaySegments;
  }, [nearbyWalkwaySegments]);
  const targetBuildingRef = useRef<MapNode | null>(null);
  const originModeRef = useRef<"gps" | "building">("gps");
  const originBuildingIdRef = useRef<number | null>(null);
  const mockGpsEnabledRef = useRef<boolean>(false);
  const isMockWalkingRef = useRef<boolean>(false);
  const mapViewModeRef = useRef<MapViewMode>("3d");
  const qrScanTrackedKeysRef = useRef<Set<string>>(new Set());
  const initialQrSearchHandledRef = useRef<boolean>(false);

  const trackResolvedQrScan = useCallback((resolvedNodeId: number) => {
    if (!Number.isInteger(resolvedNodeId) || resolvedNodeId <= 0) return;
    const sessionId = getOrCreateAnalyticsSessionId();
    const dedupKey = `${sessionId || "anon"}:${resolvedNodeId}`;
    if (qrScanTrackedKeysRef.current.has(dedupKey)) return;
    qrScanTrackedKeysRef.current.add(dedupKey);
    recordQrScanOnce(resolvedNodeId, {
      mapViewMode: mapViewModeRef.current,
      isMockGps: mockGpsEnabledRef.current,
    });
  }, []);

  useEffect(() => {
    isNavigatingRef.current = isNavigating;
  }, [isNavigating]);

  useEffect(() => {
    isSimulatingWalkRef.current = isSimulatingWalk;
  }, [isSimulatingWalk]);

  useEffect(() => {
    followUserRef.current = followUser;
  }, [followUser]);

  useEffect(() => {
    targetBuildingRef.current = targetBuilding;
  }, [targetBuilding]);

  useEffect(() => {
    originModeRef.current = originMode;
  }, [originMode]);

  useEffect(() => {
    originBuildingIdRef.current = originBuildingId;
  }, [originBuildingId]);

  useEffect(() => {
    mockGpsEnabledRef.current = mockGpsEnabled;
  }, [mockGpsEnabled]);

  useEffect(() => {
    mapViewModeRef.current = mapViewMode;
  }, [mapViewMode]);

  useEffect(() => {
    isMockWalkingRef.current = isMockWalking;
  }, [isMockWalking]);

  useEffect(() => {
    isManualStepModeRef.current = isManualStepMode;
  }, [isManualStepMode]);

  useEffect(() => {
    isOfflineRef.current = isOffline;
  }, [isOffline]);

  useEffect(() => {
    activeRoutePathRef.current = routeData?.path ?? null;
    routeEdgeIntervalsRef.current = extractRouteEdgeIntervals(routeData);

    // Preserve restored active navigation lock state across React 19 StrictMode double-effects
    // until a genuinely new route reference replaces it or navigation ends.
    if (routeData && restoredRouteRef.current === routeData) {
      return;
    }
    restoredRouteRef.current = null;

    gpsFilterRef.current?.notifyRouteChanged();
    mapControllerRef.current?.resetLiveGlide();

    if (
      isNavigatingRef.current &&
      !mockGpsEnabledRef.current &&
      !isGuidedTourModeRef.current &&
      !isSimulatingWalkRef.current &&
      routeData?.path &&
      routeData.path.length >= 2 &&
      hasInitialGpsFixRef.current &&
      gpsFilterRef.current
    ) {
      const seeded = gpsFilterRef.current.seedNavigationStart(
        liveCoordsRef.current,
        lastGpsAccuracyRef.current ?? 15,
        routeData.path
      );
      routeLockStateRef.current = seeded.routeLockState;
      setRouteLockState(seeded.routeLockState);
      seedProgress(seeded.lockedProgressS);
      const seededOffPath =
        seeded.routeLockState === "OFF_PATH"
          ? Math.max(0, Math.round(seeded.distanceFromRouteMeters))
          : 0;
      liveOffPathDistanceMRef.current = seededOffPath;
      setLiveOffPathDistanceM(seededOffPath);
      if (
        seeded.routeLockState === "ON_PATH_LOCKED" &&
        seeded.lockedProgressS !== null
      ) {
        const hasFreshCompass =
          hasAbsoluteCompassRef.current &&
          Date.now() - lastCompassAtRef.current < 4000;
        const environment = getRouteEnvironment(routeEdgeIntervalsRef.current, seeded.lockedProgressS);
        mapControllerRef.current?.updateLockedRouteTarget({
          routeLockState: "ON_PATH_LOCKED",
          targetS: seeded.lockedProgressS,
          sheltered: environment.isCovered || environment.isIndoorPassthrough,
          rawCoords: liveCoordsRef.current,
          displayCoords: seeded.displayCoords,
          compassHeadingDeg: hasFreshCompass ? liveHeadingRef.current : null,
          isStationary: true,
          estimatedSpeedMps: 0,
          followCamera: followUserRef.current,
          accuracyMeters: lastGpsAccuracyRef.current,
          signalTier: gpsSignalTierRef.current,
        });
      }
      return;
    }

    routeLockStateRef.current = "OFF_PATH";
    setRouteLockState("OFF_PATH");
    seedProgress(null);
    liveOffPathDistanceMRef.current = 0;
    setLiveOffPathDistanceM(0);
  }, [routeData, seedProgress]);

  const handleLiveDisplaySChange = useCallback((displayS: number) => {
    setDisplayProgressS(displayS);
  }, []);

  // Arrival Detection Modal state (latched per navigation session so GPS drift never reverts UI)
  const [showArrivalModal, setShowArrivalModal] = useState(false);
  const [hasArrivedCurrentTarget, setHasArrivedCurrentTarget] = useState(false);
  const [arrivedDistanceMeters, setArrivedDistanceMeters] = useState<number | null>(null);
  const hasArrivedRef = useRef<boolean>(false);
  const dismissedArrivalKeyRef = useRef<string | null>(null);

  const latchArrival = useCallback((exactDistM: number | null) => {
    const cappedDist =
      typeof exactDistM === "number" && Number.isFinite(exactDistM)
        ? Math.min(ARRIVAL_THRESHOLD_METERS, Math.max(0, exactDistM))
        : 0;
    if (!hasArrivedRef.current) {
      hasArrivedRef.current = true;
      setHasArrivedCurrentTarget(true);
      setArrivedDistanceMeters(cappedDist);
    }
    pendingOfflineRerouteRef.current = null;
    if (onlineRetryTimerRef.current !== null) {
      window.clearTimeout(onlineRetryTimerRef.current);
      onlineRetryTimerRef.current = null;
    }
    clearActiveNavSession();
    setIsMockWalking(false);
    setIsSimulatingWalk(false);
    const targetId = targetBuildingRef.current?.id;
    if (
      targetId !== undefined &&
      dismissedArrivalKeyRef.current !== `${targetId}`
    ) {
      setShowArrivalModal(true);
    }
  }, []);

  // Auto-reroute cooldown & AbortController to cancel stale /api/route requests on rapid building switches
  const lastRerouteAtRef = useRef<number>(0);
  const lastRerouteOriginRef = useRef<[number, number] | null>(null);
  const routeAbortControllerRef = useRef<AbortController | null>(null);

  // Mobile 3-detent iOS-style Bottom Sheet state ("peek" | "half" | "full")
  const [sheetDetent, setSheetDetent] = useState<SheetDetent>("peek");
  const [menuDrawerOpen, setMenuDrawerOpen] = useState(false);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [announcementsReopenSignal, setAnnouncementsReopenSignal] = useState(0);
  const [activeAnnouncementModalId, setActiveAnnouncementModalId] = useState<
    number | null
  >(null);
  const [openLegendTrigger, setOpenLegendTrigger] = useState(0);

  // Close menu drawer & announcement modal automatically when entering active navigation or 3D walk simulation
  useEffect(() => {
    if (isNavigating || isSimulatingWalk) {
      setMenuDrawerOpen(false);
      setActiveAnnouncementModalId(null);
    }
  }, [isNavigating, isSimulatingWalk]);

  const activeAnnouncements = useMemo(() => {
    const now = Date.now();
    return announcements.filter((a) => {
      if (!a.is_active) return false;
      if (a.starts_at) {
        const startMs = Date.parse(a.starts_at);
        if (!Number.isNaN(startMs) && startMs > now) return false;
      }
      if (!a.expires_at) return true;
      const expMs = Date.parse(a.expires_at);
      return Number.isNaN(expMs) || expMs > now;
    });
  }, [announcements]);

  const activeAnnouncementsCount = activeAnnouncements.length;

  const originBuilding = useMemo(() => {
    if (originBuildingId === null) return null;
    const fromBuildings = allBuildings.find((b) => b.id === originBuildingId);
    if (fromBuildings) return fromBuildings;
    if (qrOriginNode && qrOriginNode.id === originBuildingId) {
      return qrOriginNode;
    }
    return null;
  }, [allBuildings, originBuildingId, qrOriginNode]);

  // Raw current origin coordinates before snapping to the active route polyline
  const rawOriginCoords: [number, number] = useMemo(() => {
    if (originMode === "building" && originBuilding) {
      return [originBuilding.lat, originBuilding.lng];
    }
    return userGpsCoords;
  }, [originMode, originBuilding, userGpsCoords]);

  // 1. Snap to Path calculation:
  // - Mock GPS: NEVER snap displayOriginCoords (preserve exact clicked coordinate for off-path testing),
  //   while still computing closestPointOnPath & distanceFromPathMeters for the dashed connector & mock reroute.
  // - Live GPS Active Navigation: authoritative Hysteresis Route-Lock state machine controls snapping & 1D progress s.
  // - Non-navigating browsing: gentle 10m preview snap when a route is loaded.
  const isLiveGpsNavigation =
    isNavigating &&
    !mockGpsEnabled &&
    !isGuidedTourMode &&
    !isSimulatingWalk &&
    originMode === "gps";
  const isLiveLockedNav =
    isLiveGpsNavigation &&
    routeLockState === "ON_PATH_LOCKED" &&
    confirmedProgressS !== null &&
    Boolean(routeData?.path && routeData.path.length >= 2);

  const snapResult = useMemo(() => {
    if (!routeData || !routeData.path || routeData.path.length === 0) {
      return {
        snappedCoords: rawOriginCoords,
        closestPointOnPath: rawOriginCoords,
        distanceFromPathMeters: 0,
        isSnapped: false,
        isOffRoute: false,
      };
    }
    if (mockGpsEnabled) {
      const proj = snapToPolyline(rawOriginCoords, routeData.path, 0);
      return {
        ...proj,
        snappedCoords: rawOriginCoords,
        isSnapped: false,
      };
    }
    if (isNavigating && !isGuidedTourMode && !isSimulatingWalk && originMode === "gps") {
      if (isLiveLockedNav && displayProgressS !== null) {
        const lockedPt = samplePointAtDistance(routeData.path, displayProgressS);
        return {
          snappedCoords: lockedPt,
          closestPointOnPath: lockedPt,
          distanceFromPathMeters: liveOffPathDistanceM,
          isSnapped: true,
          isOffRoute: false,
        };
      }
      // Genuine OFF_PATH during live navigation: keep raw coordinate un-snapped so dashed connector guides user onto path
      const proj = snapToPolyline(rawOriginCoords, routeData.path, 0);
      return {
        ...proj,
        snappedCoords: rawOriginCoords,
        isSnapped: false,
      };
    }
    return snapToPolyline(rawOriginCoords, routeData.path, SNAP_THRESHOLD_METERS);
  }, [
    rawOriginCoords,
    routeData,
    mockGpsEnabled,
    isNavigating,
    isGuidedTourMode,
    isSimulatingWalk,
    originMode,
    isLiveLockedNav,
    displayProgressS,
    liveOffPathDistanceM,
  ]);

  const displayOriginCoords = snapResult.snappedCoords;

  // Active Turn-by-Turn Steps & Live Progression (passed vs remaining path, distance to next turn, ETA)
  const navSteps = useMemo(
    () =>
      buildActiveNavigationSteps(
        routeData,
        lang,
        routeData?.target_building
          ? getBuildingName(routeData.target_building, lang)
          : undefined,
        landmarks
      ),
    // translationVersion triggers recalculation as soon as /api/translate fills dynamic cache
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [routeData, lang, landmarks, translationVersion]
  );

  const navStepsRef = useRef(navSteps);
  useEffect(() => {
    navStepsRef.current = navSteps;
  }, [navSteps]);

  const navProgress = useMemo(() => {
    if (!routeData?.path || routeData.path.length === 0 || navSteps.length === 0) {
      return null;
    }
    if (isManualStepMode) {
      const safeIdx = Math.max(0, Math.min(navSteps.length - 1, manualStepIndex));
      const selectedStep = navSteps[safeIdx];
      const baseProg = computeRouteProgress(
        selectedStep.point,
        routeData.path,
        navSteps,
        ARRIVAL_THRESHOLD_METERS,
        {
          lockedProgressS: selectedStep.startDistanceM,
          rawDistanceFromPathM: 0,
          forceArrived: false,
        }
      );
      if (!baseProg) return null;
      return {
        ...baseProg,
        activeStepIndex: safeIdx,
        activeStep: selectedStep,
        nextStep: safeIdx < navSteps.length - 1 ? navSteps[safeIdx + 1] : null,
        distanceToNextTurnM: Math.max(0, Math.round(selectedStep.segmentLengthM)),
        hasArrived: false,
      };
    }
    if (isLiveLockedNav && confirmedProgressS !== null) {
      return computeRouteProgress(
        rawOriginCoords,
        routeData.path,
        navSteps,
        ARRIVAL_THRESHOLD_METERS,
        {
          lockedProgressS: confirmedProgressS,
          rawDistanceFromPathM: liveOffPathDistanceM,
          gpsArrived: hasArrivedCurrentTarget,
        }
      );
    }
    return computeRouteProgress(
      rawOriginCoords,
      routeData.path,
      navSteps,
      ARRIVAL_THRESHOLD_METERS,
      {
        gpsArrived: isLiveGpsNavigation ? hasArrivedCurrentTarget : undefined,
        forceArrived: hasArrivedCurrentTarget,
      }
    );
  }, [
    rawOriginCoords,
    isLiveGpsNavigation,
    routeData,
    navSteps,
    isManualStepMode,
    manualStepIndex,
    isLiveLockedNav,
    confirmedProgressS,
    liveOffPathDistanceM,
    hasArrivedCurrentTarget,
  ]);

  const effectiveNearbyHeading =
    navProgress?.currentSegmentBearingDeg ?? userHeadingDeg;

  const nearbyHint = useMemo(() => {
    if (!isNavigating || landmarks.length === 0) return null;
    return nearbyHintText(
      displayOriginCoords,
      effectiveNearbyHeading,
      landmarks,
      lang,
      70
    );
  }, [
    isNavigating,
    displayOriginCoords,
    effectiveNearbyHeading,
    landmarks,
    lang,
  ]);

  // 2. Exact red destination pin coordinates (identical to Public3DMap target pin marker)
  const destinationPinCoords: [number, number] | null = useMemo(() => {
    if (!targetBuilding) return null;
    let destLat = targetBuilding.lat;
    let destLng = targetBuilding.lng;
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
        destLat = routeData.arrival_lat;
        destLng = routeData.arrival_lng;
      } else if (routeData.path && routeData.path.length > 0) {
        const lastPt = routeData.path[routeData.path.length - 1];
        destLat = lastPt[0];
        destLng = lastPt[1];
      }
    }
    return [destLat, destLng];
  }, [targetBuilding, routeData]);

  const destinationPinCoordsRef = useRef<[number, number] | null>(destinationPinCoords);
  useEffect(() => {
    destinationPinCoordsRef.current = destinationPinCoords;
  }, [destinationPinCoords]);

  // Real-time distance to the red destination pin
  const distanceToTargetMeters = useMemo(() => {
    if (!destinationPinCoords) return null;
    return calculateDistanceMeters(
      displayOriginCoords[0],
      displayOriginCoords[1],
      destinationPinCoords[0],
      destinationPinCoords[1]
    );
  }, [displayOriginCoords, destinationPinCoords]);

  const effectiveOriginLabel = useMemo(() => {
    if (mockGpsEnabled) {
      return t("พิกัดจำลอง (Mock GPS)", "Simulated Location (Mock GPS)");
    }
    if (originMode === "building" && originBuilding) {
      return getBuildingName(originBuilding, lang);
    }
    return gpsStatus === "ready"
      ? t("ตำแหน่งปัจจุบัน (GPS)", "Current Location (GPS)")
      : t("จุดเริ่มต้น รพ.สกลนคร", "Sakon Nakhon Hospital Entrance");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mockGpsEnabled, originMode, originBuilding, gpsStatus, lang, t, translationVersion]);

  const fetchBuildings = useCallback(
    async (queryText: string, versionOverride?: number | null) => {
      const reqSeq = ++buildingsRequestSeqRef.current;
      buildingsAbortControllerRef.current?.abort();
      const controller = new AbortController();
      buildingsAbortControllerRef.current = controller;

      setIsLoadingBuildings(true);
      setBuildingsError(null);
      try {
        const params: Record<string, string | number> = {};
        if (queryText) params.q = queryText;
        const effectivePreviewId =
          versionOverride !== undefined
            ? versionOverride
            : previewVersionIdRef.current;
        if (effectivePreviewId) {
          params.preview_version_id = effectivePreviewId;
        }
        const res = await api.get<MapNode[]>("/api/buildings", {
          params: Object.keys(params).length > 0 ? params : undefined,
          signal: controller.signal,
        });
        if (
          controller.signal.aborted ||
          reqSeq !== buildingsRequestSeqRef.current
        ) {
          return;
        }
        const list = Array.isArray(res.data) ? res.data : [];
        setBuildings(list);
        if (!queryText) {
          setAllBuildings(list);
        }
      } catch (err: unknown) {
        const maybeErr = err as { code?: string; name?: string };
        if (
          controller.signal.aborted ||
          reqSeq !== buildingsRequestSeqRef.current ||
          maybeErr?.code === "ERR_CANCELED" ||
          maybeErr?.name === "CanceledError" ||
          maybeErr?.name === "AbortError"
        ) {
          return;
        }
        setBuildingsError(
          extractApiError(
            err,
            langRef.current === "en"
              ? "Unable to load buildings at this time"
              : "ไม่สามารถดึงรายชื่ออาคารได้ในขณะนี้"
          )
        );
      } finally {
        if (reqSeq === buildingsRequestSeqRef.current) {
          if (buildingsAbortControllerRef.current === controller) {
            buildingsAbortControllerRef.current = null;
          }
          setIsLoadingBuildings(false);
        }
      }
    },
    []
  );

  const loadWalkways = useCallback((versionId: number | null) => {
    const reqSeq = ++walkwaysRequestSeqRef.current;
    void fetchPublicWalkways(versionId).then((edges) => {
      if (reqSeq === walkwaysRequestSeqRef.current) {
        setWalkwayEdges(edges);
      }
    });
  }, []);

  const fetchPublicMetadata = useCallback(async () => {
    setIsLoadingServices(true);
    setServicesError(null);
    const [catResult, spResult, annResult, qmResult, legendResult] =
      await Promise.allSettled([
        api.get<Category[]>("/api/categories"),
        api.get<ServicePoint[]>("/api/service-points"),
        api.get<Announcement[]>("/api/announcements"),
        api.get<QuickMenuButton[]>("/api/quick-menus"),
        api.get<MapLegendItem[]>("/api/map-legend"),
      ]);

    if (catResult.status === "fulfilled" && Array.isArray(catResult.value.data)) {
      setCategories(catResult.value.data);
    }

    if (spResult.status === "fulfilled" && Array.isArray(spResult.value.data)) {
      setServicePoints(spResult.value.data);
    } else if (spResult.status === "rejected") {
      setServicesError(
        extractApiError(
          spResult.reason,
          langRef.current === "en"
            ? "Unable to load service points at this time"
            : "ไม่สามารถโหลดข้อมูลจุดบริการได้ในขณะนี้"
        )
      );
    }
    setIsLoadingServices(false);

    if (annResult.status === "fulfilled" && Array.isArray(annResult.value.data)) {
      setAnnouncements(annResult.value.data);
    }

    if (qmResult.status === "fulfilled" && Array.isArray(qmResult.value.data)) {
      setQuickMenus(qmResult.value.data);
      setQuickMenusLoaded(true);
    }

    if (
      legendResult.status === "fulfilled" &&
      Array.isArray(legendResult.value.data)
    ) {
      setMapLegendItems(legendResult.value.data);
    }
  }, []);

  const fetchRouteRef = useRef<
    | ((
      origin: [number, number],
      target: MapNode,
      options?: { isAutoReroute?: boolean; startNodeId?: number | null }
    ) => Promise<void>)
    | null
  >(null);

  // Keep debug overlay timestamp age ticking every 1s ONLY when ?debugGps=1 is active
  useEffect(() => {
    if (!debugGpsEnabled) return;
    const timer = window.setInterval(() => setDebugNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [debugGpsEnabled]);

  // Lightweight rAF FPS / Frame-Time counter ONLY when ?debugFps=1 is active (commits ~2x/sec to avoid self-overhead)
  useEffect(() => {
    if (!debugFpsEnabled) return;
    let rafId = 0;
    let frameCount = 0;
    let windowStart = performance.now();

    const tick = (now: number) => {
      frameCount += 1;
      const elapsed = now - windowStart;
      if (elapsed >= 500) {
        const fps = Math.round((frameCount * 1000) / elapsed);
        const avgFrameMs = Number((elapsed / frameCount).toFixed(1));
        setDebugFpsStats({ fps, avgFrameMs });
        frameCount = 0;
        windowStart = now;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [debugFpsEnabled]);

  const applyLiveGpsPosition = useCallback(
    (pos: GeolocationPosition, fromLocateTap = false): boolean => {
      // Do not let live GPS teleport the 3D avatar during Guided 3D Tour or Walk Simulation
      if (isGuidedTourModeRef.current || isSimulatingWalkRef.current || isManualStepModeRef.current) {
        return false;
      }

      const nowWallMs = Date.now();
      const rawLat = pos.coords.latitude;
      const rawLng = pos.coords.longitude;
      const accuracy =
        Number.isFinite(pos.coords.accuracy) && pos.coords.accuracy >= 0
          ? pos.coords.accuracy
          : isNavigatingRef.current ? Infinity : 25;
      const roundedAccuracy = Math.round(accuracy);
      const readingTimestamp =
        typeof pos.timestamp === "number" && pos.timestamp > 0
          ? pos.timestamp
          : nowWallMs;

      // Reject stale (> 8s during active navigation or while QR anchor is active) or out-of-order
      // OS-cached GPS fixes so they never corrupt dtSec or prematurely release a scanned QR anchor.
      // Never blocks Mock GPS or Walk Simulation.
      if (!mockGpsEnabledRef.current) {
        const isOutOfOrder =
          lastValidGpsTimestampRef.current > 0 &&
          readingTimestamp <= lastValidGpsTimestampRef.current;
        const isStaleCached =
          (isNavigatingRef.current || Boolean(qrAnchorCoordsRef.current)) &&
          nowWallMs - readingTimestamp > MAX_GPS_READING_AGE_MS;
        if (isOutOfOrder || isStaleCached) {
          if (debugGpsEnabledRef.current) {
            setGpsDebugInfo((prev) => ({
              ...prev,
              rawCoords: [rawLat, rawLng],
              rawAccuracy: roundedAccuracy,
              rawTimestamp: readingTimestamp,
              reason: "stale_timestamp",
            }));
          }
          return false;
        }
      }

      lastWatchPositionAtRef.current = nowWallMs;
      if (accuracy <= 20) notifyGps({ accuracy });

      if (lastGpsAccuracyRef.current !== accuracy) {
        lastGpsAccuracyRef.current = accuracy;
        setGpsAccuracyMeters(roundedAccuracy);
      }

      // Check whether device coordinates fall outside Sakon Nakhon Hospital campus bounds
      if (!isWithinHospitalBounds(rawLat, rawLng)) {
        if (isNavigatingRef.current) gpsFilterRef.current?.markSignalStale();
        setIsOutsideHospital(true);
        setHasRealGpsFix(false);
        setGpsStatus("fallback");
        if (fromLocateTap || !hasInitialGpsFixRef.current) {
          setGpsStatusNotice({
            kind: "outside_hospital",
            message:
              langRef.current === "en"
                ? `Your location (${roundedAccuracy}m) is outside Sakon Nakhon Hospital · Pick a starting building or preview the 3D map`
                : `ตำแหน่งของคุณอยู่นอกเขต รพ.สกลนคร (±${roundedAccuracy} ม.) · เลือกจุดเริ่มต้นบนแผนที่ได้`,
          });
        }
        if (debugGpsEnabledRef.current) {
          setGpsDebugInfo({
            rawCoords: [rawLat, rawLng],
            rawAccuracy: roundedAccuracy,
            rawTimestamp: readingTimestamp,
            filteredCoords: null,
            tier: accuracy <= GOOD_ACCURACY_M ? "good" : accuracy <= 40 ? "medium" : "weak",
            snapped: false,
            lockState: "OFF_PATH",
            progressS: null,
            offPathM: 0,
            reason: "out_of_bounds",
          });
        }
        return false;
      }

      setIsOutsideHospital(false);

      const filter = gpsFilterRef.current;
      if (!filter) return false;

      const hasFreshCompassForFilter =
        hasAbsoluteCompassRef.current &&
        nowWallMs >= compassUnstableUntilRef.current &&
        nowWallMs - lastCompassAtRef.current < 4000;
      const filterProcessOptions = {
        activeRoutePath: activeRoutePathRef.current,
        isNavigating: isNavigatingRef.current,
        isMockGps: mockGpsEnabledRef.current,
        nowMs: nowWallMs,
        compassHeadingDeg: hasFreshCompassForFilter
          ? liveHeadingRef.current
          : null,
        destinationCoords: destinationPinCoordsRef.current,
        routeIntervals: routeEdgeIntervalsRef.current,
        nearbyWalkwaySegments: nearbyWalkwaySegmentsRef.current,
      };
      const readingInput = {
        lat: rawLat,
        lng: rawLng,
        accuracy,
        timestamp: readingTimestamp,
      };

      // QR-code fixed starting point protection with Soft-Handoff:
      // - Outside navigation: hold until trustworthy outdoor GPS (<= 18m) confirms walking >= 12m away.
      // - During active navigation under covered walkways: also allow release on 2 consecutive
      //   medium-tier fixes (<= 35m) clearly past max(12m, accuracy * 0.85).
      // - On release: call releaseQrAnchorWithBlend() ONCE (preserving ON_PATH_LOCKED, currentS & PDR)
      //   instead of destructive reset(null) or double-calling filter.process().
      let result: ReturnType<HospitalGpsFilter["process"]>;
      const activeQrAnchor = qrAnchorCoordsRef.current;
      if (activeQrAnchor && !fromLocateTap) {
        if (isNavigatingRef.current && accuracy > MEDIUM_ACCURACY_M) filter.markSignalStale();
        const distFromQr = calculateDistanceMeters(
          activeQrAnchor[0],
          activeQrAnchor[1],
          rawLat,
          rawLng
        );
        const goodRelease =
          accuracy <= 18 && distFromQr >= QR_ANCHOR_RELEASE_MOVE_M;
        const coveredWalkwayCandidate =
          isNavigatingRef.current &&
          accuracy <= 35 &&
          distFromQr >= Math.max(QR_ANCHOR_RELEASE_MOVE_M, accuracy * 0.85);

        let shouldReleaseQrAnchor = goodRelease;
        if (!shouldReleaseQrAnchor) {
          if (coveredWalkwayCandidate) {
            qrAnchorMediumConfirmCountRef.current += 1;
            if (qrAnchorMediumConfirmCountRef.current >= 2) {
              shouldReleaseQrAnchor = true;
            }
          } else {
            qrAnchorMediumConfirmCountRef.current = 0;
          }
        }

        if (!shouldReleaseQrAnchor) {
          lastValidGpsTimestampRef.current = readingTimestamp;
          const anchorTier: GpsSignalTier =
            accuracy <= GOOD_ACCURACY_M
              ? "good"
              : accuracy <= 40
                ? "medium"
                : "weak";
          if (gpsSignalTierRef.current !== anchorTier) {
            gpsSignalTierRef.current = anchorTier;
            setGpsSignalTier(anchorTier);
          }
          if (anchorTier === "weak") {
            if (weakSignalSinceRef.current === null) {
              weakSignalSinceRef.current = nowWallMs;
            } else if (nowWallMs - weakSignalSinceRef.current >= WEAK_SIGNAL_PERSIST_MS) {
              notifyGps({ weak: true });
            }
          } else {
            weakSignalSinceRef.current = null;
            notifyGps({ weak: false });
          }
          if (debugGpsEnabledRef.current) {
            setGpsDebugInfo({
              rawCoords: [rawLat, rawLng],
              rawAccuracy: roundedAccuracy,
              rawTimestamp: readingTimestamp,
              filteredCoords: activeQrAnchor,
              tier: anchorTier,
              snapped: false,
              lockState: routeLockStateRef.current,
              progressS: null,
              offPathM: 0,
              reason: "qr_anchor_locked",
            });
          }
          return true;
        }

        // Confirmed walking away from QR anchor -> smooth soft-handoff (single evaluation for this fix)
        qrAnchorMediumConfirmCountRef.current = 0;
        qrAnchorCoordsRef.current = null;
        result = filter.releaseQrAnchorWithBlend(readingInput, filterProcessOptions);
      } else {
        result = filter.process(readingInput, filterProcessOptions);
      }

      if (gpsSignalTierRef.current !== result.tier) {
        gpsSignalTierRef.current = result.tier;
        setGpsSignalTier(result.tier);
      }

      if (result.tier === "weak" || result.recovering) {
        if (weakSignalSinceRef.current === null) {
          weakSignalSinceRef.current = nowWallMs;
        } else if (nowWallMs - weakSignalSinceRef.current >= WEAK_SIGNAL_PERSIST_MS) {
          notifyGps({ weak: true });
        }
      } else {
        weakSignalSinceRef.current = null;
        notifyGps({ weak: false });
      }

      if (debugGpsEnabledRef.current) {
        const pdrDiag = filter.getPdrDiagnostics();
        setGpsDebugInfo({
          rawCoords: [rawLat, rawLng],
          rawAccuracy: roundedAccuracy,
          rawTimestamp: readingTimestamp,
          filteredCoords: result.accepted ? result.displayCoords : null,
          tier: result.tier,
          snapped: result.isSnappedToRoute,
          lockState: result.routeLockState,
          progressS: result.lockedProgressS,
          offPathM: result.distanceFromRouteMeters,
          reason: result.reason,
        });
        setPdrDebugInfo((prev) => ({
          ...prev,
          unverifiedAdvanceM: pdrDiag.unverifiedAdvanceM,
          offsetM: pdrDiag.offsetM,
          gatedByHeading: pdrDiag.gatedByHeading,
        }));
      }

      if (!result.accepted) {
        if (!hasInitialGpsFixRef.current && result.reason !== "stale_timestamp") {
          setGpsStatus("fallback");
          setHasRealGpsFix(false);
          if (fromLocateTap || accuracy > COLD_START_MAX_ACCURACY_M) {
            setGpsStatusNotice({
              kind: "low_accuracy_ip",
              message:
                langRef.current === "en"
                  ? `Low GPS accuracy (±${roundedAccuracy}m) · Move outdoors or choose a starting building`
                  : `สัญญาณพิกัดคลาดเคลื่อนสูง (±${roundedAccuracy} ม.) · ลองออกที่โล่งหรือเลือกจุดเริ่มต้นเอง`,
            });
          }
        }
        return false;
      }

      lastValidGpsTimestampRef.current = readingTimestamp;

      if (!hasInitialGpsFixRef.current) {
        hasInitialGpsFixRef.current = true;
        prevMovementCoordsRef.current = result.rawCoords;
      }
      setHasRealGpsFix(true);
      setGpsStatus("ready");
      setGpsStatusNotice(null);
      setGpsUnavailableReason(null);

      const nextRawCoords = result.rawCoords;
      const nextDisplayCoords = result.displayCoords;
      liveCoordsRef.current = nextRawCoords;

      // Outdoor GPS Course-Over-Ground Complementary Fusion & Fallback:
      // - When walking steadily outdoors (accuracy <= 15m, speed >= 0.8 m/s sustained >= 2s),
      //   blend GPS course with compass heading to counter magnetic interference near steel/elevators.
      // - When no live absolute compass exists, use GPS course directly at speed >= 0.5 m/s.
      const hasFreshCompass =
        hasAbsoluteCompassRef.current &&
        nowWallMs - lastCompassAtRef.current < 4000;
      const speed = typeof pos.coords.speed === "number" ? pos.coords.speed : 0;
      const hasValidGpsCourse =
        typeof pos.coords.heading === "number" &&
        !Number.isNaN(pos.coords.heading) &&
        pos.coords.heading >= 0;

      let nextHeading = liveHeadingRef.current;
      let headingChanged = false;

      const isSteadyOutdoorCourse =
        !result.isHeld &&
        hasValidGpsCourse &&
        accuracy <= GOOD_ACCURACY_M &&
        speed >= 0.8;

      if (isSteadyOutdoorCourse) {
        if (outdoorCourseSinceRef.current === null) {
          outdoorCourseSinceRef.current = nowWallMs;
        }
      } else {
        outdoorCourseSinceRef.current = null;
      }

      if (
        isSteadyOutdoorCourse &&
        outdoorCourseSinceRef.current !== null &&
        nowWallMs - outdoorCourseSinceRef.current >= 2000
      ) {
        const gpsHeading = ((pos.coords.heading as number) % 360 + 360) % 360;
        const diff = ((gpsHeading - nextHeading + 540) % 360) - 180;
        const blendWeight = hasFreshCompass ? 0.35 : 0.55;
        nextHeading = ((nextHeading + diff * blendWeight) % 360 + 360) % 360;
        liveHeadingRef.current = nextHeading;
        headingChanged = true;
        if (isNavigatingRef.current) {
          mapControllerRef.current?.updateCompassHeading(nextHeading);
        }
      } else if (
        !result.isHeld &&
        !hasFreshCompass &&
        hasValidGpsCourse &&
        (speed >= 0.5 || pos.coords.speed === null)
      ) {
        const gpsHeading = ((pos.coords.heading as number) % 360 + 360) % 360;
        const diff = ((gpsHeading - nextHeading + 540) % 360) - 180;
        nextHeading = ((nextHeading + diff * 0.45) % 360 + 360) % 360;
        liveHeadingRef.current = nextHeading;
        headingChanged = true;
      }

      // Hysteresis Auto-Reroute Guard (strictly requires accuracy <= 25m, sustained off-route, backoff elapsed, and not yet arrived)
      if (
        result.shouldReroute &&
        nowWallMs >= rerouteBlockedUntilRef.current &&
        !result.hasArrived &&
        !hasArrivedRef.current &&
        !isAutoReroutingRef.current &&
        isNavigatingRef.current &&
        originModeRef.current === "gps" &&
        !mockGpsEnabledRef.current &&
        !isMockWalkingRef.current &&
        !isSimulatingWalkRef.current &&
        targetBuildingRef.current
      ) {
        const target = targetBuildingRef.current;
        const destPin = destinationPinCoordsRef.current;
        const distToTarget = destPin
          ? calculateDistanceMeters(
              nextDisplayCoords[0],
              nextDisplayCoords[1],
              destPin[0],
              destPin[1]
            )
          : calculateDistanceMeters(
              nextDisplayCoords[0],
              nextDisplayCoords[1],
              target.lat,
              target.lng
            );
        if (distToTarget > ARRIVAL_THRESHOLD_METERS) {
          if (isOfflineRef.current || (typeof navigator !== "undefined" && navigator.onLine === false)) {
            notifyGps("reroute");
            pendingOfflineRerouteRef.current = {
              targetId: target.id,
              queuedAtMs: nowWallMs,
            };
            rerouteBlockedUntilRef.current = nowWallMs + REROUTE_COOLDOWN_MS;
            gpsFilterRef.current?.markRerouteTriggered(nowWallMs);
            setAutoRerouteError(
              langRef.current === "en"
                ? "Offline — keeping current route, will recalculate when back online"
                : "ไม่มีสัญญาณอินเทอร์เน็ต · ใช้เส้นทางเดิมต่อและจะปรับเส้นทางเมื่อกลับมาออนไลน์"
            );
            if (autoRerouteErrorTimerRef.current !== null) {
              window.clearTimeout(autoRerouteErrorTimerRef.current);
            }
            autoRerouteErrorTimerRef.current = window.setTimeout(() => {
              setAutoRerouteError(null);
              autoRerouteErrorTimerRef.current = null;
            }, 4500);
          } else {
            lastRerouteAtRef.current = nowWallMs;
            lastRerouteOriginRef.current = nextRawCoords;
            fetchRouteRef.current?.(nextRawCoords, target, { isAutoReroute: true });
          }
        }
      }

      if (isNavigatingRef.current) {
        if (result.hasArrived && !hasArrivedRef.current) {
          latchArrival(result.distanceToDestinationMeters);
        }
        if (routeLockStateRef.current !== result.routeLockState) {
          routeLockStateRef.current = result.routeLockState;
          setRouteLockState(result.routeLockState);
        }
        if (result.routeLockState === "ON_PATH_LOCKED") {
          setRouteError(null);
          setAutoRerouteError(null);
          pendingOfflineRerouteRef.current = null;
          if (onlineRetryTimerRef.current !== null) {
            window.clearTimeout(onlineRetryTimerRef.current);
            onlineRetryTimerRef.current = null;
          }
          if (autoRerouteErrorTimerRef.current !== null) {
            window.clearTimeout(autoRerouteErrorTimerRef.current);
            autoRerouteErrorTimerRef.current = null;
          }
          if (liveOffPathDistanceMRef.current !== 0) {
            liveOffPathDistanceMRef.current = 0;
            setLiveOffPathDistanceM(0);
          }
        } else {
          const roundedOffPathM = Math.max(
            0,
            Math.round(result.distanceFromRouteMeters)
          );
          if (Math.abs(roundedOffPathM - liveOffPathDistanceMRef.current) >= 1) {
            liveOffPathDistanceMRef.current = roundedOffPathM;
            setLiveOffPathDistanceM(roundedOffPathM);
          }
        }

        notifyGps({ accuracy, confirmedS: result.confirmedProgressS });
        setConfirmedProgressS(result.confirmedProgressS);
        const environment = getRouteEnvironment(routeEdgeIntervalsRef.current, result.confirmedProgressS);
        // Drive 60 FPS locked route glide (or OFF_PATH fallback) imperatively with zero per-frame React overhead
        mapControllerRef.current?.updateLockedRouteTarget({
          routeLockState: result.routeLockState,
          targetS: result.displayProgressS,
          sheltered: environment.isCovered || environment.isIndoorPassthrough,
          rawCoords: nextRawCoords,
          displayCoords: nextDisplayCoords,
          compassHeadingDeg: hasFreshCompass ? liveHeadingRef.current : null,
          fallbackHeadingDeg:
            !hasFreshCompass && headingChanged ? nextHeading : null,
          closestPointOnRoute: result.closestPointOnRoute,
          offPathDistanceM: result.distanceFromRouteMeters,
          isStationary: result.isStationary,
          estimatedSpeedMps: result.estimatedSpeedMps,
          followCamera:
            followUserRef.current &&
            (!result.isHeld || result.routeLockState === "ON_PATH_LOCKED"),
          accuracyMeters: roundedAccuracy,
          signalTier: result.tier,
        });

        if (result.routeLockState === "OFF_PATH") {
          setDisplayProgressS(null);
        }

        // Throttle React UI state updates (ETA / remaining meters / turns) to >= 1m change or >= 350ms
        const nowPerf = performance.now();
        if (
          !result.isHeld &&
          (result.jumpMeters >= 1 || nowPerf - lastNavGpsCommitAtRef.current >= 350)
        ) {
          lastNavGpsCommitAtRef.current = nowPerf;
          setUserGpsCoords(nextRawCoords);
          if (headingChanged && result.routeLockState !== "ON_PATH_LOCKED") {
            setUserHeadingDeg(nextHeading);
          }
        }
        return true;
      }

      if (!result.isHeld) {
        setUserGpsCoords(nextRawCoords);
        if (headingChanged) {
          setUserHeadingDeg(nextHeading);
        }
      }
      return true;
    },
    [latchArrival]
  );

  /**
   * Synchronous iOS WebKit sensor permission trigger:
   * Initiates BOTH DeviceOrientationEvent.requestPermission() and
   * DeviceMotionEvent.requestPermission() synchronously inside the same user
   * click handler BEFORE any await, then settles both with Promise.allSettled.
   */
  const requestSensorPermissions = useCallback(() => {
    if (typeof window === "undefined") return;

    type OrientationWithPermission = typeof DeviceOrientationEvent & {
      requestPermission?: () => Promise<"granted" | "denied">;
    };
    type MotionWithPermission = typeof DeviceMotionEvent & {
      requestPermission?: () => Promise<"granted" | "denied">;
    };

    const OrientationCtor = window.DeviceOrientationEvent as
      | OrientationWithPermission
      | undefined;
    const MotionCtor = window.DeviceMotionEvent as
      | MotionWithPermission
      | undefined;

    let orientPromise: Promise<"granted" | "denied" | "unsupported">;
    if (typeof OrientationCtor === "undefined") {
      orientPromise = Promise.resolve("unsupported");
    } else if (typeof OrientationCtor.requestPermission === "function") {
      try {
        orientPromise = OrientationCtor.requestPermission().then((res) =>
          res === "granted" ? "granted" : "denied"
        );
      } catch {
        orientPromise = Promise.resolve("denied");
      }
    } else {
      orientPromise = Promise.resolve("granted");
    }

    let motionPromise: Promise<MotionPermissionResult>;
    if (typeof MotionCtor === "undefined") {
      motionPromise = Promise.resolve("unsupported");
    } else if (typeof MotionCtor.requestPermission === "function") {
      try {
        motionPromise = MotionCtor.requestPermission().then((res) =>
          res === "granted" ? "granted" : "denied"
        );
      } catch {
        motionPromise = Promise.resolve("denied");
      }
    } else {
      motionPromise = Promise.resolve("granted");
    }

    void Promise.allSettled([orientPromise, motionPromise]).then(
      ([orientRes, motionRes]) => {
        const nextOrient: "granted" | "denied" | "unsupported" =
          orientRes.status === "fulfilled" ? orientRes.value : "denied";
        setCompassPermissionState(nextOrient);
        if (nextOrient === "granted") {
          setCompassPermissionVersion((v) => v + 1);
        }

        const nextMotion: MotionPermissionResult =
          motionRes.status === "fulfilled" ? motionRes.value : "denied";
        setPdrPermissionState(nextMotion);
      }
    );
  }, []);

  const acquireGpsLocation = useCallback(
    (fromUserGesture = false) => {
      if (typeof window === "undefined") return;

      if (fromUserGesture) {
        requestSensorPermissions();
        // Force a fresh live fix when user explicitly taps "ตำแหน่งฉัน"
        qrAnchorCoordsRef.current = null;
        hasInitialGpsFixRef.current = false;
        lastValidGpsTimestampRef.current = 0;
        gpsFilterRef.current?.reset(null);
        setGpsStatusNotice(null);
      }

      if (!navigator.geolocation) {
        setGpsStatus("fallback");
        setHasRealGpsFix(false);
        setGpsUnavailableReason("unavailable");
        if (fromUserGesture) {
          setGpsStatusNotice({
            kind: "unavailable",
            message:
              langRef.current === "en"
                ? "This browser does not support GPS location"
                : "เบราว์เซอร์นี้ไม่รองรับการระบุตำแหน่ง GPS",
          });
        }
        if (debugGpsEnabledRef.current) {
          setGpsDebugInfo((prev) => ({ ...prev, reason: "unavailable" }));
        }
        return;
      }
      setMockGpsEnabled(false);
      setIsMockWalking(false);
      if (fromUserGesture || !hasQrStartNodeRef.current) {
        setOriginMode("gps");
        setOriginBuildingId(null);
      }
      if (!hasInitialGpsFixRef.current || fromUserGesture) {
        setGpsStatus("locating");
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const acceptedInCampus = applyLiveGpsPosition(pos, fromUserGesture);
          if (fromUserGesture && acceptedInCampus) {
            setFollowUser(true);
            setLocateTrigger((n) => n + 1);
          }
        },
        (err) => {
          if (!hasInitialGpsFixRef.current) {
            setGpsStatus("fallback");
            setHasRealGpsFix(false);
          }
          const isDenied = err?.code === 1;
          setGpsUnavailableReason(isDenied ? "permission_denied" : "unavailable");
          if (fromUserGesture) {
            setGpsStatusNotice({
              kind: isDenied ? "permission_denied" : "unavailable",
              message: isDenied
                ? langRef.current === "en"
                  ? "Location permission denied · Enable GPS in browser settings or pick a starting building"
                  : "ไม่อนุญาตให้เข้าถึงตำแหน่ง · กรุณาเปิดสิทธิ์ตำแหน่งในเบราว์เซอร์ หรือเลือกจุดเริ่มต้นเอง"
                : langRef.current === "en"
                  ? "Unable to acquire GPS fix right now · Try outdoors or pick a starting building"
                  : "ยังไม่สามารถจับสัญญาณ GPS ได้ในขณะนี้ · ลองออกที่โล่งหรือเลือกจุดเริ่มต้นเอง",
            });
          }
          if (debugGpsEnabledRef.current) {
            setGpsDebugInfo((prev) => ({
              ...prev,
              reason: isDenied ? "permission_denied" : "unavailable",
            }));
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        }
      );
    },
    [applyLiveGpsPosition, requestSensorPermissions]
  );

  const handleLocateMeClick = useCallback(() => {
    acquireGpsLocation(true);
  }, [acquireGpsLocation]);

  const handleToggleHeadingUp = useCallback(() => {
    requestSensorPermissions();
    const next = !headingUpModeRef.current;
    headingUpModeRef.current = next;
    setHeadingUpMode(next);
    if (next) {
      setFollowUser(true);
    }
  }, [requestSensorPermissions]);

  // React to URL query navigation into/out of Admin Draft Preview (e.g. clicking <Link href="/">)
  useEffect(() => {
    previewVersionIdRef.current = previewVersionId;
    if (prevPreviewVersionIdRef.current === previewVersionId) {
      return;
    }
    prevPreviewVersionIdRef.current = previewVersionId;
    routeAbortControllerRef.current?.abort();
    restoredRouteRef.current = null;
    setRouteData(null);
    setTargetBuilding(null);
    setSelectedTargetDepartment(null);
    setDetailBuilding(null);
    setFocusedNode(null);
    setRouteError(null);
    setQrOriginNode(null);
    setClosedQrOriginNotice(null);
    setAllBuildings([]);
    setPanelView("none");
    setSheetDetent("peek");
    void fetchBuildings("", previewVersionId);
    loadWalkways(previewVersionId);
  }, [previewVersionId, fetchBuildings, loadWalkways]);

  useEffect(() => {
    // Check QR Code deep-link (?start_node=ID or ?from=ID), Share deep-link (?to=ID), & Debug flags
    let qrNodeId: number | null = null;
    let sharedTargetId: number | null = null;
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("debugGps") === "1") {
        debugGpsEnabledRef.current = true;
        setDebugGpsEnabled(true);
      }
      if (params.get("debugFps") === "1") {
        setDebugFpsEnabled(true);
      }
      const parsedStartNodeId = parseQrStartNodeId(params);
      if (parsedStartNodeId !== null) {
        qrNodeId = parsedStartNodeId;
        hasQrStartNodeRef.current = true;
      }
      const toParam = params.get("to");
      if (toParam) {
        const parsedTo = Number(toParam);
        if (Number.isInteger(parsedTo) && parsedTo > 0) {
          sharedTargetId = parsedTo;
        }
      }
    }

    const initialPreviewId = previewVersionIdRef.current;
    void fetchBuildings("", initialPreviewId);
    void fetchPublicMetadata();
    loadWalkways(initialPreviewId);
    acquireGpsLocation(false);

    if (
      typeof window !== "undefined" &&
      shouldTrackAnalyticsContext({
        pathname: window.location.pathname,
        search: window.location.search,
        isOffline: typeof navigator !== "undefined" && navigator.onLine === false,
        isMockGps: mockGpsEnabledRef.current,
      }) &&
      shouldRecordPageView(Date.now())
    ) {
      trackAnalyticsEvent({
        event_type: "page_view",
        map_view_mode: mapViewModeRef.current,
      });
    }

    // Phase 3: Restore active navigation session snapshot on accidental tab reload (TTL 45 min)
    // Allows restore when no conflicting deep-link exists, or when ?start_node= matches the saved QR origin.
    const restoredSession = loadActiveNavSession();
    const canRestoreSession =
      Boolean(restoredSession) &&
      !previewVersionIdRef.current &&
      sharedTargetId === null &&
      (qrNodeId === null || restoredSession?.qrOriginNode?.id === qrNodeId);

    if (canRestoreSession && restoredSession) {
      restoredRouteRef.current = restoredSession.routeData;
      skipNextOriginRouteFetchRef.current = true;
      setTargetBuilding(restoredSession.targetBuilding);
      setSelectedTargetDepartment(
        restoredSession.selectedTargetDepartment ?? null
      );
      setRouteData(restoredSession.routeData);
      setOriginMode(restoredSession.originMode);
      setOriginBuildingId(restoredSession.originBuildingId);
      setVoiceEnabled(restoredSession.preferences.voiceEnabled);
      setHeadingUpMode(restoredSession.preferences.headingUpMode);
      setMapViewMode(restoredSession.preferences.mapViewMode);
      if (restoredSession.qrOriginNode) {
        setQrOriginNode(restoredSession.qrOriginNode);
        setQrBannerDismissed(true);
        if (qrNodeId !== null && restoredSession.qrOriginNode.id) {
          trackResolvedQrScan(restoredSession.qrOriginNode.id);
        }
      }
      qrAnchorMediumConfirmCountRef.current = 0;
      qrAnchorCoordsRef.current = restoredSession.qrAnchorCoords;
      const seedCoord =
        restoredSession.qrAnchorCoords ?? restoredSession.routeData.path[0];
      if (seedCoord) {
        liveCoordsRef.current = seedCoord;
        setUserGpsCoords(seedCoord);
        gpsFilterRef.current?.reset(seedCoord);
        const seeded = gpsFilterRef.current?.seedNavigationStart(
          seedCoord,
          12,
          restoredSession.routeData.path
        );
        routeLockStateRef.current = seeded?.routeLockState ?? "OFF_PATH";
        setRouteLockState(routeLockStateRef.current);
        seedProgress(seeded?.lockedProgressS ?? null);
        const seededOffPath =
          routeLockStateRef.current === "OFF_PATH"
            ? Math.max(0, Math.round(seeded?.distanceFromRouteMeters ?? 0))
            : 0;
        liveOffPathDistanceMRef.current = seededOffPath;
        setLiveOffPathDistanceM(seededOffPath);
      }
      navStartedAtRef.current = Date.now();
      navResumedAtRef.current = Date.now();
      setPanelView("route");
      setSheetDetent("peek");
      setFollowUser(true);
      isNavigatingRef.current = true;
      setIsNavigating(true);
      return;
    }

    const previewParams = initialPreviewId
      ? { preview_version_id: initialPreviewId }
      : undefined;

    if (qrNodeId !== null) {
      api
        .get<MapNode>(`/api/nodes/${qrNodeId}`, { params: previewParams })
        .then((res) => {
          const node = res.data;
          if (node && node.id) {
            trackResolvedQrScan(node.id);
            if (node.is_active === false) {
              hasQrStartNodeRef.current = false;
              setClosedQrOriginNotice(node);
              setFocusedNode(node);
              setOriginMode("gps");
              setOriginBuildingId(null);
              if (!hasInitialGpsFixRef.current) {
                liveCoordsRef.current = [node.lat, node.lng];
                setUserGpsCoords([node.lat, node.lng]);
              }
              return;
            }
            setClosedQrOriginNotice(null);
            setQrOriginNode(node);
            setQrBannerDismissed(false);
            setOriginMode("building");
            setOriginBuildingId(node.id);
            setFollowUser(false);
            setFocusedNode(node);
            qrAnchorMediumConfirmCountRef.current = 0;
            qrAnchorCoordsRef.current = [node.lat, node.lng];
            liveCoordsRef.current = [node.lat, node.lng];
            gpsFilterRef.current?.reset([node.lat, node.lng]);
          }
        })
        .catch(() => {
          hasQrStartNodeRef.current = false;
        });
    }

    if (sharedTargetId !== null) {
      api
        .get<MapNode>(`/api/nodes/${sharedTargetId}`, { params: previewParams })
        .then((res) => {
          const node = res.data;
          if (node && node.id) {
            setDetailBuilding(node);
            setFocusedNode(node);
            setPanelView("detail");
            setSheetDetent("half");
          }
        })
        .catch(() => {
          // Ignore invalid ?to= link
        });
    }
  }, [fetchBuildings, fetchPublicMetadata, loadWalkways, acquireGpsLocation, seedProgress, trackResolvedQrScan]);

  // Handle client-side navigation to another QR start_node URL within the same tab
  const qrSearchParamKey = searchParams.toString();
  useEffect(() => {
    if (!initialQrSearchHandledRef.current) {
      initialQrSearchHandledRef.current = true;
      return;
    }
    const nextQrNodeId = parseQrStartNodeId(qrSearchParamKey);
    if (nextQrNodeId === null) return;

    let cancelled = false;
    const previewParams = previewVersionIdRef.current
      ? { preview_version_id: previewVersionIdRef.current }
      : undefined;

    api
      .get<MapNode>(`/api/nodes/${nextQrNodeId}`, { params: previewParams })
      .then((res) => {
        if (cancelled) return;
        const node = res.data;
        if (!node || !node.id) return;
        trackResolvedQrScan(node.id);
        if (node.is_active === false) {
          hasQrStartNodeRef.current = false;
          setClosedQrOriginNotice(node);
          setFocusedNode(node);
          setOriginMode("gps");
          setOriginBuildingId(null);
          return;
        }
        hasQrStartNodeRef.current = true;
        setClosedQrOriginNotice(null);
        setQrOriginNode(node);
        setQrBannerDismissed(false);
        setOriginMode("building");
        setOriginBuildingId(node.id);
        setFollowUser(false);
        setFocusedNode(node);
        qrAnchorMediumConfirmCountRef.current = 0;
        qrAnchorCoordsRef.current = [node.lat, node.lng];
        liveCoordsRef.current = [node.lat, node.lng];
        gpsFilterRef.current?.reset([node.lat, node.lng]);
      })
      .catch(() => {
        // Ignore invalid QR node ID on client-side navigation
      });

    return () => {
      cancelled = true;
    };
  }, [qrSearchParamKey, trackResolvedQrScan]);

  // Auto-translate admin-added DB content in both directions (TH -> EN when in EN mode, EN -> TH when in TH mode)
  useEffect(() => {
    const toTranslate: (string | null | undefined)[] = [];

    for (const ann of announcements) {
      if (lang === "th" || !ann.title_en) toTranslate.push(ann.title);
      if (lang === "th" || !ann.message_en) toTranslate.push(ann.message);
    }

    const bList = allBuildings.length > 0 ? allBuildings : buildings;
    for (const b of bList) {
      if (
        (lang === "th" || !b.name_en) &&
        needsDynamicTranslation(b.name, lang, { allowContains: true })
      ) {
        toTranslate.push(b.name);
      }
      if (b.badge_label) toTranslate.push(b.badge_label);
      if (b.indoor_guide) {
        for (const line of b.indoor_guide.split(/\n/)) {
          if (line.trim()) toTranslate.push(line);
        }
      }
      for (const d of b.departments || []) {
        if (lang === "th" || !d.name_en) toTranslate.push(d.name);
        if (d.operating_hours) toTranslate.push(d.operating_hours);
      }
    }

    for (const sp of servicePoints) {
      if (lang === "th" || !sp.name_en) toTranslate.push(sp.name);
      if (lang === "th" || !sp.description_en) toTranslate.push(sp.description);
    }

    for (const cat of categories) {
      if (lang === "th" || !cat.name_en) toTranslate.push(cat.name);
    }

    for (const qm of quickMenus) {
      if (lang === "th" || !qm.label_en?.trim()) {
        toTranslate.push(qm.label);
      }
    }

    if (routeData) {
      for (const edge of routeData.route_edges || []) {
        toTranslate.push(edge.instruction);
      }
      for (const notice of routeData.closed_notices || []) {
        toTranslate.push(notice.closure_reason);
      }
      for (const d of routeData.target_building?.departments || []) {
        if (lang === "th" || !d.name_en) toTranslate.push(d.name);
        if (d.operating_hours) toTranslate.push(d.operating_hours);
      }
    }

    if (toTranslate.length > 0) {
      requestTranslations(toTranslate, lang);
    }
  }, [
    lang,
    announcements,
    allBuildings,
    buildings,
    servicePoints,
    categories,
    quickMenus,
    routeData,
    requestTranslations,
  ]);

  // Continuous Real-Time GPS Watch whenever in live GPS mode (paused during Mock GPS, Simulate Walk, or Manual Step Mode)
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !navigator.geolocation ||
      originMode !== "gps" ||
      mockGpsEnabled ||
      isSimulatingWalk ||
      isManualStepMode
    ) {
      return;
    }

    lastValidGpsTimestampRef.current = 0;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        applyLiveGpsPosition(pos);
      },
      (err) => {
        if (err?.code === 1) {
          setHasRealGpsFix(false);
          setGpsUnavailableReason("permission_denied");
        } else if (err?.code === 2 && !hasInitialGpsFixRef.current) {
          setGpsUnavailableReason("unavailable");
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
      lastValidGpsTimestampRef.current = 0;
    };
  }, [
    originMode,
    mockGpsEnabled,
    isSimulatingWalk,
    isManualStepMode,
    gpsWatchRestartSeq,
    applyLiveGpsPosition,
  ]);

  // Stale GPS Timeout (11s silence under roofs) & Weak Signal Persistence (5s) Guard during Real Navigation
  useEffect(() => {
    if (
      !isNavigating ||
      isGuidedTourMode ||
      isSimulatingWalk ||
      mockGpsEnabled ||
      isManualStepMode ||
      originMode !== "gps"
    ) {
      weakSignalSinceRef.current = null;
      notifyGps({ weak: false });
      return;
    }

    const timer = window.setInterval(() => {
      const now = Date.now();
      const lastRefMs = Math.max(
        lastWatchPositionAtRef.current,
        navStartedAtRef.current,
        navResumedAtRef.current
      );

      // Edge Case 2: If no watchPosition callback arrives for > 11s under a covered roof,
      // gracefully degrade to "weak" signal & suppress Auto-Reroute while preserving ON_PATH_LOCKED & s.
      if (lastRefMs > 0 && now - lastRefMs >= STALE_GPS_TIMEOUT_MS) {
        if (gpsSignalTierRef.current !== "weak") {
          gpsSignalTierRef.current = "weak";
          setGpsSignalTier("weak");
        }
        gpsFilterRef.current?.markSignalStale();
        notifyGps({ weak: true });
        return;
      }

      if (
        gpsSignalTierRef.current === "weak" &&
        weakSignalSinceRef.current !== null &&
        now - weakSignalSinceRef.current >= WEAK_SIGNAL_PERSIST_MS
      ) {
        notifyGps({ weak: true });
      }
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [
    isNavigating,
    isGuidedTourMode,
    isSimulatingWalk,
    mockGpsEnabled,
    isManualStepMode,
    originMode,
  ]);

  // Phase 3.1: Screen Wake Lock API (auto-acquire during active navigation, release on arrival/end/unmount, re-acquire on visibilitychange)
  const releaseWakeLock = useCallback(() => {
    const sentinel = wakeLockSentinelRef.current;
    wakeLockSentinelRef.current = null;
    if (!sentinel) return;
    try {
      if (!sentinel.released) {
        void sentinel.release().catch(() => {
          // Ignore release errors on browser tab teardown
        });
      }
    } catch {
      // Ignore unsupported sentinel state
    }
  }, []);

  const acquireWakeLock = useCallback(async () => {
    if (
      typeof window === "undefined" ||
      typeof document === "undefined" ||
      typeof navigator === "undefined" ||
      !("wakeLock" in navigator) ||
      typeof navigator.wakeLock?.request !== "function"
    ) {
      return;
    }
    if (
      document.visibilityState !== "visible" ||
      !isNavigatingRef.current ||
      hasArrivedRef.current ||
      wakeLockRequestingRef.current
    ) {
      return;
    }
    if (wakeLockSentinelRef.current && !wakeLockSentinelRef.current.released) {
      return;
    }
    wakeLockRequestingRef.current = true;
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      if (
        !isNavigatingRef.current ||
        hasArrivedRef.current ||
        document.visibilityState !== "visible"
      ) {
        void sentinel.release().catch(() => {});
        return;
      }
      const handleSentinelRelease = () => {
        if (wakeLockSentinelRef.current === sentinel) {
          wakeLockSentinelRef.current = null;
        }
      };
      sentinel.addEventListener("release", handleSentinelRelease, { once: true });
      wakeLockSentinelRef.current = sentinel;
    } catch {
      // Silently ignore unsupported browsers, background tabs, or low-battery OS rejections
    } finally {
      wakeLockRequestingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (isNavigating && !hasArrivedCurrentTarget) {
      void acquireWakeLock();
      return () => {
        releaseWakeLock();
      };
    }
    releaseWakeLock();
  }, [isNavigating, hasArrivedCurrentTarget, acquireWakeLock, releaseWakeLock]);

  // Phase 3.2: Mobile Lifecycle Recovery (visibilitychange & pageshow during active navigation)
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined" || !isNavigating) {
      return;
    }

    const handleForegroundResume = (isPersistedPageshow = false) => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      navResumedAtRef.current = now;

      if (isNavigatingRef.current && !hasArrivedRef.current) {
        void acquireWakeLock();
      }

      // Cleanly restart watchPosition if live GPS went silent while backgrounded (never in Mock/Tour/Manual Step mode)
      const isLiveGpsEligible =
        originModeRef.current === "gps" &&
        !mockGpsEnabledRef.current &&
        !isGuidedTourModeRef.current &&
        !isSimulatingWalkRef.current &&
        !isManualStepModeRef.current;

      // Background tabs may miss every timer tick. Check the wall clock before a
      // queued online retry or the first post-resume GPS callback can update the route.
      const lastFix = Math.max(lastWatchPositionAtRef.current, navStartedAtRef.current);
      if (isLiveGpsEligible && isNavigatingRef.current && lastFix > 0 &&
          now - lastFix >= STALE_GPS_TIMEOUT_MS) {
        gpsFilterRef.current?.markSignalStale();
        gpsSignalTierRef.current = "weak";
        setGpsSignalTier("weak");
        notifyGps({ weak: true });
      }

      if (
        isLiveGpsEligible &&
        (isPersistedPageshow ||
          lastWatchPositionAtRef.current === 0 ||
          now - lastWatchPositionAtRef.current >= 5000) &&
        now - lastWatchRestartAtRef.current >= 2000
      ) {
        lastWatchRestartAtRef.current = now;
        setGpsWatchRestartSeq((n) => n + 1);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        handleForegroundResume(false);
      }
    };
    const onPageShow = (ev: PageTransitionEvent) => {
      handleForegroundResume(Boolean(ev.persisted));
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [isNavigating, acquireWakeLock]);

  // Phase 3.3 & 3.4: SSR-safe hydration for online/offline listeners, guarded single online retry & In-App Browser detection
  useEffect(() => {
    if (typeof window === "undefined" || typeof navigator === "undefined") return;

    const initialOffline = navigator.onLine === false;
    isOfflineRef.current = initialOffline;
    setIsOffline(initialOffline);

    const detectedInApp = detectInAppBrowser(navigator.userAgent);
    if (detectedInApp) {
      let dismissed = false;
      try {
        dismissed =
          window.sessionStorage.getItem(IN_APP_BROWSER_DISMISSED_KEY) === "1";
      } catch {
        dismissed = false;
      }
      setInAppBrowser(detectedInApp);
      setInAppBannerDismissed(dismissed);
    }

    const executeQueuedOnlineReroute = (expectedTargetId: number) => {
      if (
        isOfflineRef.current ||
        !isNavigatingRef.current ||
        hasArrivedRef.current ||
        isAutoReroutingRef.current ||
        originModeRef.current !== "gps" ||
        mockGpsEnabledRef.current ||
        isGuidedTourModeRef.current ||
        isSimulatingWalkRef.current ||
        isManualStepModeRef.current ||
        routeLockStateRef.current !== "OFF_PATH" ||
        !gpsFilterRef.current?.canRetryReroute(Date.now())
      ) {
        return;
      }
      const target = targetBuildingRef.current;
      if (!target || target.id !== expectedTargetId) return;
      const now = Date.now();
      lastRerouteAtRef.current = now;
      lastRerouteOriginRef.current = liveCoordsRef.current;
      fetchRouteRef.current?.(liveCoordsRef.current, target, {
        isAutoReroute: true,
      });
    };

    const handleOffline = () => {
      isOfflineRef.current = true;
      setIsOffline(true);
      if (onlineRetryTimerRef.current !== null) {
        window.clearTimeout(onlineRetryTimerRef.current);
        onlineRetryTimerRef.current = null;
      }
    };

    const handleOnline = () => {
      isOfflineRef.current = false;
      setIsOffline(false);

      const queued = pendingOfflineRerouteRef.current;
      if (!queued) return;
      // Consume queued marker immediately so at most ONE guarded retry fires on reconnect
      pendingOfflineRerouteRef.current = null;

      if (onlineRetryTimerRef.current !== null) {
        window.clearTimeout(onlineRetryTimerRef.current);
        onlineRetryTimerRef.current = null;
      }

      const now = Date.now();
      const remainingBackoffMs = Math.max(0, rerouteBlockedUntilRef.current - now);
      if (remainingBackoffMs > 0) {
        onlineRetryTimerRef.current = window.setTimeout(() => {
          onlineRetryTimerRef.current = null;
          executeQueuedOnlineReroute(queued.targetId);
        }, remainingBackoffMs);
      } else {
        executeQueuedOnlineReroute(queued.targetId);
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (onlineRetryTimerRef.current !== null) {
        window.clearTimeout(onlineRetryTimerRef.current);
        onlineRetryTimerRef.current = null;
      }
    };
  }, []);

  // Phase 3.3: Persist active navigation session snapshot ONLY on route/target/nav/preference changes (never per GPS tick)
  useEffect(() => {
    if (
      !isNavigating ||
      isGuidedTourMode ||
      mockGpsEnabled ||
      hasArrivedCurrentTarget ||
      !targetBuilding ||
      !routeData ||
      !routeData.path ||
      routeData.path.length < 2
    ) {
      return;
    }

    saveActiveNavSession({
      isNavigating: true,
      targetBuilding,
      selectedTargetDepartment,
      routeData,
      originMode,
      originBuildingId,
      qrOriginNode,
      qrAnchorCoords: qrAnchorCoordsRef.current,
      preferences: {
        voiceEnabled,
        headingUpMode,
        mapViewMode,
      },
    });
  }, [
    isNavigating,
    isGuidedTourMode,
    mockGpsEnabled,
    hasArrivedCurrentTarget,
    targetBuilding,
    selectedTargetDepartment,
    routeData,
    originMode,
    originBuildingId,
    qrOriginNode,
    voiceEnabled,
    headingUpMode,
    mapViewMode,
  ]);

  // Real-time True-North Compass (iOS webkitCompassHeading + Android deviceorientationabsolute w/ graceful fallback)
  useEffect(() => {
    if (typeof window === "undefined" || mockGpsEnabled) return;

    const OrientationCtor = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<"granted" | "denied">;
        })
      | undefined;
    if (typeof OrientationCtor === "undefined") {
      setCompassPermissionState("unsupported");
      return;
    }
    if (typeof OrientationCtor.requestPermission !== "function") {
      setCompassPermissionState("granted");
    }

    receivedAbsoluteCompassRef.current = false;

    const applyCompassReading = (
      heading: number,
      source: CompassHeadingSource
    ) => {
      if (isSimulatingWalkRef.current) return;
      const isAbsoluteTrueNorth = source !== "fallback";
      if (isAbsoluteTrueNorth) {
        hasAbsoluteCompassRef.current = true;
        lastCompassAtRef.current = Date.now();
      }
      const normalized = ((heading % 360) + 360) % 360;
      if (isAbsoluteTrueNorth) {
        const previous = previousCompassRef.current;
        if (previous !== null && Math.abs(((normalized - previous + 540) % 360) - 180) > 35) {
          compassUnstableUntilRef.current = Date.now() + 2500;
        }
        previousCompassRef.current = normalized;
      }

      if (!isAbsoluteTrueNorth && isNavigatingRef.current) {
        if (debugGpsEnabledRef.current) {
          const nowPerf = performance.now();
          if (nowPerf - lastCompassDebugCommitAtRef.current >= 220) {
            lastCompassDebugCommitAtRef.current = nowPerf;
            setCompassDebugInfo({
              source,
              rawDeg: normalized,
              smoothDeg: null,
            });
          }
        }
        return;
      }

      const prev = liveHeadingRef.current;
      const diff = ((normalized - prev + 540) % 360) - 180;
      const nowEventPerf = performance.now();
      const dtSec =
        lastCompassEventPerfRef.current > 0
          ? Math.max(
              0.008,
              Math.min(0.25, (nowEventPerf - lastCompassEventPerfRef.current) / 1000)
            )
          : 1 / 60;
      lastCompassEventPerfRef.current = nowEventPerf;
      const alpha = 1 - Math.exp(-dtSec / 0.18);
      const maxSlewStep = 180 * dtSec; // Clamp sudden magnetic spikes to max 180 deg/s
      const clampedStep = Math.max(
        -maxSlewStep,
        Math.min(maxSlewStep, diff * alpha)
      );
      const smoothed =
        Math.abs(diff) < 1.0
          ? prev
          : ((prev + clampedStep) % 360 + 360) % 360;
      liveHeadingRef.current = smoothed;

      if (debugGpsEnabledRef.current) {
        const nowPerf = performance.now();
        if (nowPerf - lastCompassDebugCommitAtRef.current >= 220) {
          lastCompassDebugCommitAtRef.current = nowPerf;
          setCompassDebugInfo({
            source,
            rawDeg: normalized,
            smoothDeg: smoothed,
          });
        }
      }

      if (isNavigatingRef.current) {
        // Unified imperative compass update drives both WebGL chevron/cone and smooth Heading-Up map rotation
        if (isManualStepModeRef.current) return;
        mapControllerRef.current?.updateCompassHeading(
          smoothed, Date.now() < compassUnstableUntilRef.current
        );
        if (routeLockStateRef.current !== "ON_PATH_LOCKED") {
          const now = performance.now();
          if (now - lastCompassStateAtRef.current >= 300) {
            lastCompassStateAtRef.current = now;
            setUserHeadingDeg(smoothed);
          }
        }
        return;
      }

      // Non-navigating browsing: imperatively rotate user-location-chevron & cone immediately
      mapControllerRef.current?.updateCompassHeading(smoothed);
      const now = performance.now();
      if (now - lastCompassStateAtRef.current >= 450) {
        lastCompassStateAtRef.current = now;
        setUserHeadingDeg(smoothed);
      }
    };

    const handleAbsoluteOrientation = (ev: DeviceOrientationEvent) => {
      const extracted = extractCompassHeadingFromOrientation(ev, true);
      if (extracted) {
        receivedAbsoluteCompassRef.current = true;
        applyCompassReading(extracted.headingDeg, extracted.source);
      }
    };

    const handleStandardOrientation = (ev: DeviceOrientationEvent) => {
      const extracted = extractCompassHeadingFromOrientation(ev, false);
      if (!extracted) return;
      if (extracted.source === "webkit" || extracted.source === "absolute") {
        receivedAbsoluteCompassRef.current = true;
        applyCompassReading(extracted.headingDeg, extracted.source);
        return;
      }
      // Graceful fallback to standard deviceorientation only if deviceorientationabsolute has not fired
      if (!receivedAbsoluteCompassRef.current) {
        applyCompassReading(extracted.headingDeg, "fallback");
      }
    };

    window.addEventListener(
      "deviceorientationabsolute",
      handleAbsoluteOrientation as EventListener,
      true
    );
    window.addEventListener("deviceorientation", handleStandardOrientation, true);

    return () => {
      window.removeEventListener(
        "deviceorientationabsolute",
        handleAbsoluteOrientation as EventListener,
        true
      );
      window.removeEventListener(
        "deviceorientation",
        handleStandardOrientation,
        true
      );
    };
  }, [mockGpsEnabled, compassPermissionVersion]);

  // Progressive-Enhancement Step-Detection PDR: active ONLY during Live Navigation (never in simulation/tour/mock)
  useEffect(() => {
    const shouldRunPdr =
      isNavigating &&
      !isManualStepMode &&
      !isSimulatingWalk &&
      !isGuidedTourMode &&
      !mockGpsEnabled &&
      originMode === "gps";

    if (!shouldRunPdr) {
      pdrHasConfirmedWalkingRef.current = false;
      mapControllerRef.current?.notifyPdrWalkingState({
        isWalking: false,
        hasConfirmedPdr: false,
      });
      if (debugGpsEnabledRef.current) {
        setPdrDebugInfo((prev) => ({
          ...prev,
          status:
            pdrPermissionState === "denied"
              ? "denied"
              : pdrPermissionState === "unsupported"
                ? "unsupported"
                : "idle",
          isWalking: false,
          stepCount: 0,
          unverifiedAdvanceM: 0,
          offsetM: 0,
        }));
      }
      return;
    }

    pdrHasConfirmedWalkingRef.current = false;
    const detector = createDeviceMotionStepDetector({
      permissionState: pdrPermissionState,
      onStatusChange: (status) => {
        if (debugGpsEnabledRef.current) {
          setPdrDebugInfo((prev) => ({ ...prev, status }));
        }
      },
      onWalkingStateChange: (isWalking) => {
        if (isWalking) {
          pdrHasConfirmedWalkingRef.current = true;
        }
        mapControllerRef.current?.notifyPdrWalkingState({
          isWalking,
          hasConfirmedPdr: pdrHasConfirmedWalkingRef.current,
        });
        if (debugGpsEnabledRef.current) {
          setPdrDebugInfo((prev) => ({ ...prev, isWalking }));
        }
      },
      onStep: (ev) => {
        if (isManualStepModeRef.current) return;
        const filter = gpsFilterRef.current;
        if (!filter) return;
        const hasFreshCompass =
          hasAbsoluteCompassRef.current &&
          Date.now() - lastCompassAtRef.current < 4000;
        const liveCompass = hasFreshCompass && Date.now() >= compassUnstableUntilRef.current
          ? liveHeadingRef.current : null;
        const pdrRes = filter.applyPdrStep(
          ev.stepLengthM,
          ev.timestampMs,
          liveCompass
        );
        if (
          pdrRes &&
          pdrRes.accepted &&
          routeLockStateRef.current === "ON_PATH_LOCKED"
        ) {
          mapControllerRef.current?.updateLockedRouteTarget({
            routeLockState: "ON_PATH_LOCKED",
            targetS: pdrRes.lockedProgressS,
            sheltered: pdrRes.sheltered,
            rawCoords: liveCoordsRef.current,
            displayCoords: pdrRes.displayCoords,
            compassHeadingDeg: liveCompass,
            isStationary: false,
            estimatedSpeedMps: pdrRes.estimatedSpeedMps,
            followCamera: followUserRef.current,
            accuracyMeters: lastGpsAccuracyRef.current,
            signalTier: gpsSignalTierRef.current,
          });
        }
        if (debugGpsEnabledRef.current) {
          const diag = filter.getPdrDiagnostics();
          setPdrDebugInfo((prev) => ({
            ...prev,
            stepCount: ev.stepCount,
            unverifiedAdvanceM: diag.unverifiedAdvanceM,
            offsetM: diag.offsetM,
            gatedByHeading: diag.gatedByHeading,
          }));
        }
      },
    });

    const initialStatus = detector.start();
    if (debugGpsEnabledRef.current) {
      setPdrDebugInfo((prev) => ({
        ...prev,
        status: initialStatus,
        isWalking: false,
        stepCount: 0,
      }));
    }

    return () => {
      detector.stop();
      pdrHasConfirmedWalkingRef.current = false;
      mapControllerRef.current?.notifyPdrWalkingState({
        isWalking: false,
        hasConfirmedPdr: false,
      });
    };
  }, [
    isNavigating,
    isSimulatingWalk,
    isGuidedTourMode,
    mockGpsEnabled,
    originMode,
    pdrPermissionState,
    isManualStepMode,
  ]);

  // Update heading automatically from walking movement vector (used in Mock GPS or devices without magnetometer)
  useEffect(() => {
    const prev = prevMovementCoordsRef.current;
    const moved = calculateDistanceMeters(
      prev[0],
      prev[1],
      displayOriginCoords[0],
      displayOriginCoords[1]
    );
    if (moved >= 2.0) {
      const hasFreshCompass =
        hasAbsoluteCompassRef.current &&
        Date.now() - lastCompassAtRef.current < 4000;
      if (mockGpsEnabled || !hasFreshCompass) {
        const moveBearing = calculateBearing(
          prev[0],
          prev[1],
          displayOriginCoords[0],
          displayOriginCoords[1]
        );
        setUserHeadingDeg((prevDeg) => {
          const diff = ((moveBearing - prevDeg + 540) % 360) - 180;
          return ((prevDeg + diff * 0.65) % 360 + 360) % 360;
        });
      }
      prevMovementCoordsRef.current = displayOriginCoords;
    }
  }, [displayOriginCoords, mockGpsEnabled]);

  // Point directional triangle along the start of a newly loaded route when standing still without compass
  useEffect(() => {
    const hasFreshCompass =
      hasAbsoluteCompassRef.current &&
      Date.now() - lastCompassAtRef.current < 4000;
    if (hasFreshCompass && !mockGpsEnabled) return;
    if (routeData?.path && routeData.path.length >= 2) {
      const [p0, p1] = routeData.path;
      setUserHeadingDeg(calculateBearing(p0[0], p0[1], p1[0], p1[1]));
    }
  }, [routeData, mockGpsEnabled]);

  const fetchRoute = useCallback(
    async (
      origin: [number, number],
      target: MapNode,
      options?: { isAutoReroute?: boolean; startNodeId?: number | null }
    ) => {
      if (target.is_active === false) {
        setRouteData(null);
        setIsLoadingRoute(false);
        setRouteError(
          langRef.current === "en"
            ? "This building is temporarily closed and cannot be navigated to."
            : "อาคารนี้ปิดใช้งานชั่วคราว ไม่สามารถนำทางได้"
        );
        return;
      }
      // Prevent overlapping Auto-Reroute calls from aborting an in-flight request on slow 3G/4G
      if (options?.isAutoReroute && isAutoReroutingRef.current) {
        return;
      }
      // Cancel any in-flight /api/route request immediately so rapid building clicks never race
      if (routeAbortControllerRef.current) {
        routeAbortControllerRef.current.abort();
        if (!options?.isAutoReroute && isAutoReroutingRef.current) {
          isAutoReroutingRef.current = false;
          setIsAutoRerouting(false);
        }
      }
      const controller = new AbortController();
      routeAbortControllerRef.current = controller;

      if (options?.isAutoReroute) {
        notifyGps("reroute");
        isAutoReroutingRef.current = true;
        setIsAutoRerouting(true);
        setAutoRerouteError(null);
        if (autoRerouteErrorTimerRef.current !== null) {
          window.clearTimeout(autoRerouteErrorTimerRef.current);
          autoRerouteErrorTimerRef.current = null;
        }
      } else {
        setIsLoadingRoute(true);
        setRouteError(null);
      }

      try {
        const params: Record<string, number> = {
          lat: origin[0],
          lng: origin[1],
          target_node_id: target.id,
        };
        if (options?.startNodeId && options.startNodeId > 0) {
          params.start_node_id = options.startNodeId;
        }
        if (previewVersionIdRef.current) {
          params.preview_version_id = previewVersionIdRef.current;
        }
        const res = await api.get<RouteResponse>("/api/route", {
          params,
          signal: controller.signal,
          ...(options?.isAutoReroute ? { timeout: 7500 } : {}),
        });
        if (controller.signal.aborted) return;
        if (options?.isAutoReroute && !mockGpsEnabledRef.current &&
            (isManualStepModeRef.current || hasArrivedRef.current ||
             !gpsFilterRef.current?.canRetryReroute(Date.now()))) return;
        rerouteFailStreakRef.current = 0;
        rerouteBlockedUntilRef.current = 0;
        pendingOfflineRerouteRef.current = null;
        if (onlineRetryTimerRef.current !== null) {
          window.clearTimeout(onlineRetryTimerRef.current);
          onlineRetryTimerRef.current = null;
        }
        setRouteData(res.data);
        const refreshedTarget = res.data?.target_building;
        if (refreshedTarget) {
          setSelectedTargetDepartment((prev) => {
            if (!prev) return null;
            if (
              refreshedTarget.departments &&
              refreshedTarget.departments.length > 0
            ) {
              const matched = findMatchingDepartment(
                refreshedTarget.departments,
                prev
              );
              if (matched) return matched;
            }
            return prev;
          });
        }
        setRouteError(null);
        setAutoRerouteError(null);
        if (!options?.isAutoReroute && !isNavigatingRef.current) {
          trackAnalyticsEvent(
            {
              event_type: "route_preview",
              target_node_id: target.id,
              origin_node_id:
                options?.startNodeId && options.startNodeId > 0
                  ? options.startNodeId
                  : undefined,
              map_view_mode: mapViewModeRef.current,
            },
            { isMockGps: mockGpsEnabledRef.current }
          );
        }
        if (options?.isAutoReroute) {
          spokenKeysRef.current.clear();
          if (voiceEnabledRef.current) {
            speakNavigation(
              langRef.current === "en"
                ? "Route recalculated"
                : "ปรับเส้นทางใหม่แล้ว",
              true,
              langRef.current
            );
          }
        }
      } catch (err: unknown) {
        const maybeErr = err as { code?: string; name?: string };
        if (
          controller.signal.aborted ||
          maybeErr?.code === "ERR_CANCELED" ||
          maybeErr?.name === "CanceledError" ||
          maybeErr?.name === "AbortError"
        ) {
          return;
        }
        if (options?.isAutoReroute) {
          rerouteFailStreakRef.current += 1;
          const backoffMs = Math.min(
            30000,
            REROUTE_COOLDOWN_MS * Math.pow(2, rerouteFailStreakRef.current - 1)
          );
          const nowFailMs = Date.now();
          rerouteBlockedUntilRef.current = nowFailMs + backoffMs;
          gpsFilterRef.current?.markRerouteTriggered(nowFailMs);
          const failedWhileOffline =
            isOfflineRef.current ||
            (typeof navigator !== "undefined" && navigator.onLine === false);
          if (failedWhileOffline) {
            pendingOfflineRerouteRef.current = {
              targetId: target.id,
              queuedAtMs: nowFailMs,
            };
          }
          const msg = failedWhileOffline
            ? langRef.current === "en"
              ? "Offline — keeping current route, will recalculate when back online"
              : "ไม่มีสัญญาณอินเทอร์เน็ต · ใช้เส้นทางเดิมต่อและจะปรับเส้นทางเมื่อกลับมาออนไลน์"
            : langRef.current === "en"
              ? "Unable to recalculate route — keeping current path"
              : "คำนวณเส้นทางใหม่ไม่สำเร็จ กำลังใช้เส้นทางเดิมต่อ";
          setAutoRerouteError(msg);
          if (autoRerouteErrorTimerRef.current !== null) {
            window.clearTimeout(autoRerouteErrorTimerRef.current);
          }
          autoRerouteErrorTimerRef.current = window.setTimeout(() => {
            setAutoRerouteError(null);
            autoRerouteErrorTimerRef.current = null;
          }, 4500);
        } else {
          setRouteData(null);
          setRouteError(
            extractApiError(
              err,
              langRef.current === "en"
                ? "Unable to find a walking route to the destination building at this time"
                : "ไม่สามารถค้นหาเส้นทางเดินไปยังอาคารปลายทางได้ในขณะนี้"
            )
          );
        }
      } finally {
        if (routeAbortControllerRef.current === controller) {
          routeAbortControllerRef.current = null;
          isAutoReroutingRef.current = false;
          setIsLoadingRoute(false);
          setIsAutoRerouting(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    fetchRouteRef.current = fetchRoute;
  }, [fetchRoute]);

  // Trigger initial route calculation when target or building-origin selection changes
  useEffect(() => {
    if (!targetBuilding) return;
    if (skipNextOriginRouteFetchRef.current) {
      skipNextOriginRouteFetchRef.current = false;
      return;
    }
    lastRerouteAtRef.current = Date.now();
    lastRerouteOriginRef.current = rawOriginCoords;
    fetchRoute(rawOriginCoords, targetBuilding, {
      startNodeId: originMode === "building" ? originBuildingId : null,
    });
    return () => {
      routeAbortControllerRef.current?.abort();
    };
    // Intentionally triggered only when user selects a new target or switches origin mode/building
    // Live GPS movement uses Snap-to-Path & Auto-Reroute below to avoid spamming /api/route
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetBuilding?.id, originMode, originBuildingId]);

  // Mock-GPS-only Auto-Reroute (Real GPS uses the strict 3-Tier Hysteresis Guard inside gpsFilter.ts)
  useEffect(() => {
    if (
      !mockGpsEnabled ||
      !targetBuilding ||
      !routeData ||
      originMode !== "gps" ||
      isMockWalking ||
      isSimulatingWalk ||
      snapResult.distanceFromPathMeters < REROUTE_OFF_PATH_METERS
    ) {
      return;
    }

    // Do not auto-reroute if already arrived at destination
    if (
      distanceToTargetMeters !== null &&
      distanceToTargetMeters < ARRIVAL_THRESHOLD_METERS
    ) {
      return;
    }

    if (lastRerouteOriginRef.current) {
      const movedSinceLastReroute = calculateDistanceMeters(
        rawOriginCoords[0],
        rawOriginCoords[1],
        lastRerouteOriginRef.current[0],
        lastRerouteOriginRef.current[1]
      );
      if (movedSinceLastReroute < REROUTE_MIN_MOVE_METERS) {
        return;
      }
    }

    const now = Date.now();
    if (now - lastRerouteAtRef.current < REROUTE_COOLDOWN_MS) {
      return;
    }

    lastRerouteAtRef.current = now;
    lastRerouteOriginRef.current = rawOriginCoords;
    fetchRoute(rawOriginCoords, targetBuilding, { isAutoReroute: true });
  }, [
    mockGpsEnabled,
    snapResult.distanceFromPathMeters,
    rawOriginCoords,
    targetBuilding,
    routeData,
    originMode,
    isMockWalking,
    isSimulatingWalk,
    distanceToTargetMeters,
    fetchRoute,
  ]);

  // Real-time Arrival Detection (strictly <= 5m to red destination pin + latched state; no early triggers or step reversion)
  useEffect(() => {
    if (!targetBuilding || distanceToTargetMeters === null) {
      if (!targetBuilding) {
        hasArrivedRef.current = false;
        setHasArrivedCurrentTarget(false);
        setArrivedDistanceMeters(null);
      }
      return;
    }

    // Once latched for this navigation session, never revert back to false on GPS drift
    if (hasArrivedRef.current) {
      return;
    }

    // Only trigger arrival during active navigation or Mock GPS testing
    if (!isNavigating && !mockGpsEnabled) {
      return;
    }

    const isLiveGpsNav =
      isNavigating &&
      !mockGpsEnabled &&
      !isGuidedTourMode &&
      !isSimulatingWalk &&
      originMode === "gps";

    if (isLiveGpsNav) {
      // Live GPS navigation relies solely on gpsFilter's 2-sample confirmed & back-wall-guarded
      // arrival latch inside applyLiveGpsPosition (never triggered by visual coasting or PDR drift).
      return;
    }

    // Mock GPS / Walk Simulation / Guided 3D Tour
    if (distanceToTargetMeters <= ARRIVAL_THRESHOLD_METERS) {
      latchArrival(distanceToTargetMeters);
    }
  }, [
    distanceToTargetMeters,
    targetBuilding,
    isNavigating,
    mockGpsEnabled,
    isGuidedTourMode,
    isSimulatingWalk,
    originMode,
    latchArrival,
  ]);

  // Mock GPS Auto-Walk Playback along active Polyline
  useEffect(() => {
    if (!mockGpsEnabled || !isMockWalking || !routeData?.path || routeData.path.length < 2) {
      return;
    }

    const timer = setInterval(() => {
      const next = Math.min(100, mockWalkProgressRef.current + 4);
      mockWalkProgressRef.current = next;
      setMockWalkProgress(next);
      const nextCoord = interpolateAlongPolyline(routeData.path, next / 100);
      if (nextCoord) {
        liveCoordsRef.current = nextCoord;
        setUserGpsCoords(nextCoord);
      }
      if (next >= 100) {
        setIsMockWalking(false);
      }
    }, 350);

    return () => clearInterval(timer);
  }, [mockGpsEnabled, isMockWalking, routeData]);

  // Guided 3D Walkthrough: Silky 60fps requestAnimationFrame (4.0 m/s base * 1x/2x/3x, slows down 5-8m before turns)
  // Drives MapLibre 3D avatar & 58° follow camera directly via mapControllerRef (0 React setState per frame);
  // Commits React UI state ONLY when active step changes or distance moves >= 1.5m.
  useEffect(() => {
    if (!isNavigating || !isSimulatingWalk || !routeData?.path || routeData.path.length < 2) {
      return;
    }
    const path = routeData.path;
    const smoothedPath = smoothPathWithFillets(path, 3.0, 6);
    const totalDistM = Math.max(1, routeData.total_distance_m ?? 1);
    const baseSpeedMps = 4.0;

    // Precompute cumulative distances on the corner-filleted path for exact O(N) look-ahead sampling
    const smoothCumDists: number[] = [0];
    for (let i = 1; i < smoothedPath.length; i++) {
      smoothCumDists.push(
        smoothCumDists[i - 1] +
        calculateDistanceMeters(
          smoothedPath[i - 1][0],
          smoothedPath[i - 1][1],
          smoothedPath[i][0],
          smoothedPath[i][1]
        )
      );
    }
    const smoothTotalDistM = Math.max(
      1,
      smoothCumDists[smoothCumDists.length - 1] || totalDistM
    );

    const sampleSmoothedAtDist = (distM: number): [number, number] => {
      if (smoothedPath.length === 0) return path[0];
      if (smoothedPath.length === 1 || distM <= 0) return smoothedPath[0];
      if (distM >= smoothTotalDistM) {
        return smoothedPath[smoothedPath.length - 1];
      }
      for (let i = 0; i < smoothCumDists.length - 1; i++) {
        const d0 = smoothCumDists[i];
        const d1 = smoothCumDists[i + 1];
        if (distM <= d1) {
          const span = d1 - d0;
          const frac = span > 1e-6 ? (distM - d0) / span : 0;
          return [
            smoothedPath[i][0] +
            (smoothedPath[i + 1][0] - smoothedPath[i][0]) * frac,
            smoothedPath[i][1] +
            (smoothedPath[i + 1][1] - smoothedPath[i][1]) * frac,
          ];
        }
      }
      return smoothedPath[smoothedPath.length - 1];
    };

    let rafId = 0;
    let lastFrameAt = performance.now();
    let lastUiCommitAt = lastFrameAt;
    let lastUiCommitDist = simDistanceRef.current;
    let lastCommittedStepIdx = -1;
    let cancelled = false;

    const getStepIndexAtDist = (distM: number): number => {
      const steps = navStepsRef.current;
      if (steps.length === 0) return 0;
      for (let s = 0; s < steps.length - 1; s++) {
        if (distM < steps[s].turnDistanceM - 2) return s;
      }
      return steps.length - 1;
    };

    const tick = (now: number) => {
      if (cancelled) return;
      const dtSec = Math.min(0.1, Math.max(0, (now - lastFrameAt) / 1000));
      lastFrameAt = now;

      const prevDist = simDistanceRef.current;
      // Slow down slightly when approaching a turn (within 8m) so the user clearly sees the junction
      let turnSlowdown = 1.0;
      const steps = navStepsRef.current;
      for (let s = 1; s < steps.length; s++) {
        const st = steps[s];
        if (
          st.direction === "left" ||
          st.direction === "right" ||
          st.direction === "uturn"
        ) {
          const distToTurn = st.startDistanceM - prevDist;
          if (distToTurn > 0 && distToTurn <= 8) {
            turnSlowdown = 0.45;
            break;
          }
        }
      }

      const effectiveSpeedMps = baseSpeedMps * tourSpeedRef.current * turnSlowdown;
      const nextDist = Math.min(totalDistM, prevDist + effectiveSpeedMps * dtSec);
      const prevSmoothDist = (prevDist / totalDistM) * smoothTotalDistM;
      const nextSmoothDist = (nextDist / totalDistM) * smoothTotalDistM;
      const prevCoord = sampleSmoothedAtDist(prevSmoothDist);
      const nextCoord = sampleSmoothedAtDist(nextSmoothDist);
      simDistanceRef.current = nextDist;

      if (nextCoord) {
        liveCoordsRef.current = nextCoord;
        let heading = liveHeadingRef.current;
        if (prevCoord) {
          const moved = calculateDistanceMeters(
            prevCoord[0],
            prevCoord[1],
            nextCoord[0],
            nextCoord[1]
          );
          if (moved >= 0.02) {
            heading = calculateBearing(
              prevCoord[0],
              prevCoord[1],
              nextCoord[0],
              nextCoord[1]
            );
            liveHeadingRef.current = heading;
          }
        }

        // Look-ahead bearing (~10m ahead along smoothed path) so the game chase-cam sweeps into corners early
        const aheadCoord = sampleSmoothedAtDist(
          Math.min(smoothTotalDistM, nextSmoothDist + 10)
        );
        let cameraBearing = heading;
        if (
          calculateDistanceMeters(
            nextCoord[0],
            nextCoord[1],
            aheadCoord[0],
            aheadCoord[1]
          ) >= 0.5
        ) {
          cameraBearing = calculateBearing(
            nextCoord[0],
            nextCoord[1],
            aheadCoord[0],
            aheadCoord[1]
          );
        }
        const turnDelta = ((cameraBearing - heading + 540) % 360) - 180;
        const turnLeanDeg = Math.max(-9, Math.min(9, turnDelta * 0.22));

        // 1. Direct 60fps imperative MapLibre 3D avatar + critically-damped chase-cam jumpTo update (ZERO React setState!)
        mapControllerRef.current?.updateLivePose(nextCoord, heading, {
          followCamera: followUserRef.current,
          useJumpTo: true,
          dtSec,
          cameraBearing,
          turnLeanDeg,
        });

        // 2. Commit React UI state ONLY on step transition, >= 3m + >= 300ms elapsed, or arrival
        const curStepIdx = getStepIndexAtDist(nextDist);
        const arrived = nextDist >= totalDistM;
        if (
          arrived ||
          curStepIdx !== lastCommittedStepIdx ||
          (now - lastUiCommitAt >= 300 && Math.abs(nextDist - lastUiCommitDist) >= 3.0)
        ) {
          lastCommittedStepIdx = curStepIdx;
          lastUiCommitAt = now;
          lastUiCommitDist = nextDist;
          setUserGpsCoords(nextCoord);
          setUserHeadingDeg(heading);
        }
      }

      if (nextDist >= totalDistM) {
        latchArrival(0);
        setIsSimulatingWalk(false);
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [isNavigating, isSimulatingWalk, routeData, latchArrival]);

  // Active Navigation / Guided Tour Voice Guidance (3-tier speed sync: 1x full, 2x compact, 3x turn_only)
  useEffect(() => {
    if (
      !isNavigating ||
      !voiceEnabled ||
      isManualStepMode ||
      !navProgress ||
      !routeData
    ) {
      return;
    }

    const effectiveSpeed = isGuidedTourMode ? tourSpeed : 1;
    const speedProfile = getNavigationSpeechSpeedProfile(effectiveSpeed);
    const routeKey = `${routeData.target_building.id}-${routeData.path.length}-${Math.round(
      routeData.total_distance_m
    )}-${lang}`;
    const targetDisplayName = getBuildingName(routeData.target_building, lang);

    if (navProgress.hasArrived) {
      const arriveKey = `${routeKey}-arrive`;
      if (!spokenKeysRef.current.has(arriveKey)) {
        spokenKeysRef.current.add(arriveKey);
        const arrivePhrase = formatTourSpeechByVerbosity({
          kind: "arrive",
          verbosity: speedProfile.verbosity,
          lang,
          targetName: targetDisplayName,
        });
        if (arrivePhrase) {
          speakNavigation(arrivePhrase, voiceEnabled, lang);
        }
      }
      return;
    }

    if (
      navProgress.nextStep &&
      navProgress.nextStep.direction !== "arrive"
    ) {
      const distM = navProgress.distanceToNextTurnM;
      const nextDir = navProgress.nextStep.direction;

      // Scale immediate-turn trigger window with tour speed so cues finish cleanly before corners
      const turnNowThresholdM =
        speedProfile.verbosity === "turn_only"
          ? 10
          : speedProfile.verbosity === "compact"
            ? 7
            : 5;
      // Keep a buffer above turnNowThresholdM at 2x so pre_turn never collides with turn_now
      const preTurnMinM =
        speedProfile.verbosity === "compact" ? 11 : turnNowThresholdM + 1;
      const preTurnMaxM = speedProfile.verbosity === "compact" ? 22 : 18;

      const nowKey = `${routeKey}-turn-now-${navProgress.nextStep.index}`;
      const preKey = `${routeKey}-turn-pre-${navProgress.nextStep.index}`;
      const kind = pendingTurnCue(
        distM, turnNowThresholdM, preTurnMinM, preTurnMaxM,
        spokenKeysRef.current.has(nowKey), spokenKeysRef.current.has(preKey),
        Boolean(navProgress.liveGps)
      );
      if (!kind) return;
      const phrase = formatTourSpeechByVerbosity({
        kind,
        verbosity: speedProfile.verbosity,
        lang,
        direction: nextDir,
        ...(kind === "pre_turn"
          ? { distanceM: distM, instruction: navProgress.nextStep.instruction }
          : {}),
      });
      if (phrase) {
        spokenKeysRef.current.add(kind === "turn_now" ? nowKey : preKey);
        speakNavigation(phrase, voiceEnabled, lang);
      }
    }
  }, [isNavigating, isManualStepMode, isGuidedTourMode, tourSpeed, voiceEnabled, navProgress, routeData, lang]);

  // Cleanup voice synthesis, timers, abort controllers, and Wake Lock on unmount
  useEffect(() => {
    return () => {
      buildingsAbortControllerRef.current?.abort();
      stopThaiNavigationSpeech();
      if (autoRerouteErrorTimerRef.current !== null) {
        window.clearTimeout(autoRerouteErrorTimerRef.current);
        autoRerouteErrorTimerRef.current = null;
      }
      if (onlineRetryTimerRef.current !== null) {
        window.clearTimeout(onlineRetryTimerRef.current);
        onlineRetryTimerRef.current = null;
      }
      if (inAppCopyTimerRef.current !== null) {
        window.clearTimeout(inAppCopyTimerRef.current);
        inAppCopyTimerRef.current = null;
      }
    };
  }, []);

  const prefetchUpcomingTurnSpeech = useCallback(
    (
      steps: NavigationStep[],
      targetDisplayName: string,
      currentLang: "th" | "en",
      verbosity: SpeechVerbosity = "full",
      startStepIndex = 0
    ) => {
      if (!voiceEnabledRef.current) return;
      const phrases: string[] = [];
      const sliceStart = Math.max(1, startStepIndex + 1);
      for (const step of steps.slice(sliceStart, sliceStart + 2)) {
        if (step.direction === "arrive") continue;
        const turnNowPhrase = formatTourSpeechByVerbosity({
          kind: "turn_now",
          verbosity,
          lang: currentLang,
          direction: step.direction,
        });
        if (turnNowPhrase) {
          phrases.push(turnNowPhrase);
        }
        const prePhrase = formatTourSpeechByVerbosity({
          kind: "pre_turn",
          verbosity,
          lang: currentLang,
          direction: step.direction,
          distanceM: 15,
          instruction: step.instruction,
        });
        if (prePhrase) {
          phrases.push(prePhrase);
        }
      }
      if (steps.length - startStepIndex <= 3 && targetDisplayName) {
        const arrivePhrase = formatTourSpeechByVerbosity({
          kind: "arrive",
          verbosity,
          lang: currentLang,
          targetName: targetDisplayName,
        });
        if (arrivePhrase) {
          phrases.push(arrivePhrase);
        }
      }
      if (phrases.length > 0) {
        prefetchNavigationSpeech(phrases.slice(0, 3), currentLang);
      }
    },
    []
  );

  const beginActiveNavigation = useCallback(() => {
    setIsPreviewingRoute(false);
    setIsGuidedTourMode(false);
    setIsSimulatingWalk(false);
    setNavigationSpeechPlaybackSpeed(1);
    if (!routeData || !targetBuilding) return;

    setFollowUser(true);
    setHeadingUpMode(true);
    setIsNavigating(true);

    const firstInstruction =
      !mockGpsEnabledRef.current && navSteps[0]?.direction === "arrive"
        ? t("กำลังตรวจสอบตำแหน่ง", "Checking your location")
        : navSteps[0]?.instruction || t("เดินตรงไปตามเส้นทาง", "Continue straight along the route");
    const targetDisplayName = getBuildingName(routeData.target_building, lang);
    const startKey = `${routeData.target_building.id}-start`;
    spokenKeysRef.current.add(startKey);
    speakNavigation(
      lang === "en"
        ? `Starting navigation to ${targetDisplayName}. ${firstInstruction}`
        : `เริ่มนำทางไปยัง ${targetDisplayName} ${firstInstruction}`,
      voiceEnabled,
      lang
    );
    prefetchUpcomingTurnSpeech(navSteps, targetDisplayName, lang);
  }, [routeData, targetBuilding, navSteps, voiceEnabled, lang, t, prefetchUpcomingTurnSpeech]);

  // Primary "Start Navigation" — enters Real GPS Navigation immediately (directional arrow, clean HUD)
  const handleStartNavigation = useCallback(() => {
    if (!routeData || !targetBuilding || targetBuilding.is_active === false) return;
    const wasMockGps = mockGpsEnabledRef.current;
    const isStartingFromQrForAnalytics = Boolean(
      originMode === "building" &&
        qrOriginNode &&
        originBuildingId === qrOriginNode.id
    );
    requestSensorPermissions();
    setNavigationSpeechPlaybackSpeed(1);
    if (voiceEnabled) unlockSpeechSynthesis();
    dismissedArrivalKeyRef.current = null;
    hasArrivedRef.current = false;
    setShowArrivalModal(false);
    setHasArrivedCurrentTarget(false);
    setArrivedDistanceMeters(null);
    setIsPreviewingRoute(false);
    setIsGuidedTourMode(false);
    setIsManualStepMode(false);
    setManualStepIndex(0);
    setIsMockWalking(false);
    setIsSimulatingWalk(false);
    setMockGpsEnabled(false);
    spokenKeysRef.current.clear();

    // If starting from a chosen building / QR origin, place starting point cleanly at route start
    navStartedAtRef.current = Date.now();
    navResumedAtRef.current = Date.now();
    rerouteFailStreakRef.current = 0;
    rerouteBlockedUntilRef.current = 0;
    pendingOfflineRerouteRef.current = null;
    if (onlineRetryTimerRef.current !== null) {
      window.clearTimeout(onlineRetryTimerRef.current);
      onlineRetryTimerRef.current = null;
    }
    weakSignalSinceRef.current = null;
    notifyGps({ weak: false });

    if (originMode === "building" && routeData.path.length > 0) {
      const isStartingFromQr = Boolean(
        qrOriginNode && originBuildingId === qrOriginNode.id
      );
      const seedStart: [number, number] = isStartingFromQr && qrOriginNode
        ? [qrOriginNode.lat, qrOriginNode.lng]
        : routeData.path[0];
      qrAnchorMediumConfirmCountRef.current = 0;
      qrAnchorCoordsRef.current = isStartingFromQr ? seedStart : null;
      gpsFilterRef.current?.reset(seedStart);
      const seeded = gpsFilterRef.current?.seedNavigationStart(
        seedStart,
        5,
        routeData.path
      );
      routeLockStateRef.current = seeded?.routeLockState ?? "OFF_PATH";
      setRouteLockState(routeLockStateRef.current);
      seedProgress(seeded?.lockedProgressS ?? null);
      setLiveOffPathDistanceM(seeded?.distanceFromRouteMeters ?? 0);
      notifyGps({ start: null });
      // Keep the already-calculated QR/building route intact instead of firing a duplicate fetchRoute
      skipNextOriginRouteFetchRef.current = true;
      setOriginMode("gps");
      setOriginBuildingId(null);
      liveCoordsRef.current = seedStart;
      setUserGpsCoords(seedStart);
    } else {
      qrAnchorMediumConfirmCountRef.current = 0;
      qrAnchorCoordsRef.current = null;
      gpsFilterRef.current?.reset(
        hasInitialGpsFixRef.current ? liveCoordsRef.current : null
      );
      let startS: number | null = null;
      if (hasInitialGpsFixRef.current && routeData.path.length >= 2) {
        const seeded = gpsFilterRef.current?.seedNavigationStart(
          liveCoordsRef.current,
          lastGpsAccuracyRef.current ?? 15,
          routeData.path
        );
        startS = seeded?.lockedProgressS ?? null;
        routeLockStateRef.current = seeded?.routeLockState ?? "OFF_PATH";
        setRouteLockState(routeLockStateRef.current);
        seedProgress(seeded?.lockedProgressS ?? null);
        setLiveOffPathDistanceM(seeded?.distanceFromRouteMeters ?? 0);
      } else {
        routeLockStateRef.current = "OFF_PATH";
        setRouteLockState("OFF_PATH");
        seedProgress(null);
        setLiveOffPathDistanceM(0);
      }
      notifyGps({ start: beginStartGuard(lastGpsAccuracyRef.current, startS) });
    }
    simDistanceRef.current = 0;

    setPanelView("route");
    setSheetDetent("peek");
    setFollowUser(true);
    setHeadingUpMode(true);
    setIsNavigating(true);

    trackAnalyticsEvent(
      {
        event_type: "nav_start",
        target_node_id: targetBuilding.id,
        origin_node_id:
          isStartingFromQrForAnalytics && qrOriginNode
            ? qrOriginNode.id
            : undefined,
        map_view_mode: mapViewModeRef.current,
      },
      { isMockGps: wasMockGps }
    );

    const firstInstruction =
      !mockGpsEnabledRef.current && navSteps[0]?.direction === "arrive"
        ? t("กำลังตรวจสอบตำแหน่ง", "Checking your location")
        : navSteps[0]?.instruction || t("เดินตรงไปตามเส้นทาง", "Continue straight along the route");
    const targetDisplayName = getBuildingName(routeData.target_building, lang);
    const startKey = `${routeData.target_building.id}-start`;
    spokenKeysRef.current.add(startKey);
    speakNavigation(
      lang === "en"
        ? `Starting navigation to ${targetDisplayName}. ${firstInstruction}`
        : `เริ่มนำทางไปยัง ${targetDisplayName} ${firstInstruction}`,
      voiceEnabled,
      lang
    );
    prefetchUpcomingTurnSpeech(navSteps, targetDisplayName, lang);
  }, [
    routeData,
    targetBuilding,
    originMode,
    originBuildingId,
    qrOriginNode,
    navSteps,
    voiceEnabled,
    lang,
    t,
    requestSensorPermissions,
    seedProgress,
    prefetchUpcomingTurnSpeech,
  ]);

  // Secondary "3D Guided Tour" — separate walkthrough mode with 3D standing avatar, speed control, and step skipping
  const handleStartGuidedTour = useCallback(() => {
    if (!routeData || !targetBuilding || routeData.path.length < 2) return;
    const wasMockGps = mockGpsEnabledRef.current;
    if (voiceEnabled) unlockSpeechSynthesis();
    preTourCoordsRef.current = liveCoordsRef.current;
    dismissedArrivalKeyRef.current = null;
    hasArrivedRef.current = false;
    setShowArrivalModal(false);
    setHasArrivedCurrentTarget(false);
    setArrivedDistanceMeters(null);
    setIsPreviewingRoute(false);
    setIsManualStepMode(false);
    setManualStepIndex(0);
    setIsMockWalking(false);
    setMockGpsEnabled(false);
    spokenKeysRef.current.clear();

    const startPt = routeData.path[0];
    const nextPt = routeData.path[1];
    const initialBearing = calculateBearing(
      startPt[0],
      startPt[1],
      nextPt[0],
      nextPt[1]
    );

    simDistanceRef.current = 0;
    liveCoordsRef.current = startPt;
    liveHeadingRef.current = initialBearing;
    if (originModeRef.current !== "gps" || originBuildingIdRef.current !== null) {
      // Preserve the currently displayed QR or building-origin route while touring in 3D
      skipNextOriginRouteFetchRef.current = true;
      setOriginMode("gps");
      setOriginBuildingId(null);
    }
    setUserGpsCoords(startPt);
    setUserHeadingDeg(initialBearing);

    tourSpeedRef.current = 1;
    setTourSpeed(1);
    setNavigationSpeechPlaybackSpeed(1);
    setIsGuidedTourMode(true);
    setIsSimulatingWalk(true);
    setPanelView("route");
    setSheetDetent("peek");
    setFollowUser(true);
    setHeadingUpMode(true);
    setIsNavigating(true);

    trackAnalyticsEvent(
      {
        event_type: "nav_sim_start",
        target_node_id: targetBuilding.id,
        map_view_mode: mapViewModeRef.current,
      },
      { isMockGps: wasMockGps }
    );

    const firstInstruction =
      navSteps[0]?.instruction ||
      t("เดินตรงไปตามเส้นทาง", "Continue straight along the route");
    const targetDisplayName = getBuildingName(routeData.target_building, lang);
    speakNavigation(
      lang === "en"
        ? `3D guided tour to ${targetDisplayName}. ${firstInstruction}`
        : `จำลองเส้นทางไปยัง ${targetDisplayName} ${firstInstruction}`,
      voiceEnabled,
      lang
    );
    prefetchUpcomingTurnSpeech(navSteps, targetDisplayName, lang);
  }, [routeData, targetBuilding, navSteps, voiceEnabled, lang, t, prefetchUpcomingTurnSpeech]);

  const handleSwitchToRealNavigation = useCallback(() => {
    if (!routeData || !targetBuilding) return;
    requestSensorPermissions();
    setNavigationSpeechPlaybackSpeed(1);
    if (voiceEnabled) unlockSpeechSynthesis();
    stopThaiNavigationSpeech();
    spokenKeysRef.current.clear();

    const restored = preTourCoordsRef.current;
    preTourCoordsRef.current = null;
    dismissedArrivalKeyRef.current = null;
    hasArrivedRef.current = false;
    setShowArrivalModal(false);
    setHasArrivedCurrentTarget(false);
    setArrivedDistanceMeters(null);
    navStartedAtRef.current = Date.now();
    weakSignalSinceRef.current = null;
    notifyGps({ weak: false });
    if (restored) {
      liveCoordsRef.current = restored;
      setUserGpsCoords(restored);
      gpsFilterRef.current?.reset(restored);
    } else {
      gpsFilterRef.current?.reset(
        hasInitialGpsFixRef.current ? liveCoordsRef.current : null
      );
    }
    let startS: number | null = null;
    if (hasInitialGpsFixRef.current && routeData.path.length >= 2) {
      const seeded = gpsFilterRef.current?.seedNavigationStart(
        liveCoordsRef.current,
        lastGpsAccuracyRef.current ?? 15,
        routeData.path
      );
      startS = seeded?.lockedProgressS ?? null;
      routeLockStateRef.current = seeded?.routeLockState ?? "OFF_PATH";
      setRouteLockState(routeLockStateRef.current);
      seedProgress(seeded?.lockedProgressS ?? null);
      setLiveOffPathDistanceM(seeded?.distanceFromRouteMeters ?? 0);
    } else {
      routeLockStateRef.current = "OFF_PATH";
      setRouteLockState("OFF_PATH");
      seedProgress(null);
      setLiveOffPathDistanceM(0);
    }
    notifyGps({ start: beginStartGuard(lastGpsAccuracyRef.current, startS) });

    setIsGuidedTourMode(false);
    setIsSimulatingWalk(false);
    setIsPreviewingRoute(false);
    setFollowUser(true);
    setHeadingUpMode(true);
    setIsNavigating(true);

    trackAnalyticsEvent(
      {
        event_type: "nav_start",
        target_node_id: targetBuilding.id,
        map_view_mode: mapViewModeRef.current,
      },
      { isMockGps: mockGpsEnabledRef.current }
    );

    const firstInstruction =
      !mockGpsEnabledRef.current && navSteps[0]?.direction === "arrive"
        ? t("กำลังตรวจสอบตำแหน่ง", "Checking your location")
        : navSteps[0]?.instruction || t("เดินตรงไปตามเส้นทาง", "Continue straight along the route");
    const targetDisplayName = getBuildingName(routeData.target_building, lang);
    speakNavigation(
      lang === "en"
        ? `Starting real navigation to ${targetDisplayName}. ${firstInstruction}`
        : `เริ่มนำทางจริงไปยัง ${targetDisplayName} ${firstInstruction}`,
      voiceEnabled,
      lang
    );
    prefetchUpcomingTurnSpeech(navSteps, targetDisplayName, lang);
  }, [
    routeData,
    targetBuilding,
    navSteps,
    voiceEnabled,
    lang,
    t,
    requestSensorPermissions,
    seedProgress,
    prefetchUpcomingTurnSpeech,
  ]);

  const handleChangeTourSpeed = useCallback(
    (nextSpeed: 1 | 2 | 3) => {
      tourSpeedRef.current = nextSpeed;
      setTourSpeed(nextSpeed);
      const profile = setNavigationSpeechPlaybackSpeed(nextSpeed);
      if (voiceEnabledRef.current && routeData) {
        const targetDisplayName = getBuildingName(
          routeData.target_building,
          langRef.current
        );
        prefetchUpcomingTurnSpeech(
          navStepsRef.current,
          targetDisplayName,
          langRef.current,
          profile.verbosity,
          navProgressRef.current?.activeStepIndex ?? 0
        );
      }
    },
    [routeData, prefetchUpcomingTurnSpeech]
  );

  const jumpTourToStep = useCallback(
    (targetStepIndex: number) => {
      if (!routeData?.path || routeData.path.length < 2 || navSteps.length === 0) {
        return;
      }
      const clampedIdx = Math.max(0, Math.min(navSteps.length - 1, targetStepIndex));
      const step = navSteps[clampedIdx];
      const totalDistM = Math.max(1, routeData.total_distance_m ?? 1);
      const targetDist = Math.min(totalDistM, Math.max(0, step.startDistanceM));

      simDistanceRef.current = targetDist;
      const coord =
        interpolateAlongPolyline(routeData.path, targetDist / totalDistM) ??
        step.point;
      const heading = step.bearingDeg;

      liveCoordsRef.current = coord;
      liveHeadingRef.current = heading;
      setUserGpsCoords(coord);
      setUserHeadingDeg(heading);
      setFollowUser(true);

      mapControllerRef.current?.updateLivePose(coord, heading, {
        followCamera: true,
        useJumpTo: false,
      });

      if (clampedIdx >= navSteps.length - 1) {
        setIsSimulatingWalk(false);
        if (isGuidedTourModeRef.current) {
          latchArrival(0);
        }
      }

      if (voiceEnabled) {
        const profile = getNavigationSpeechSpeedProfile(
          isGuidedTourModeRef.current ? tourSpeedRef.current : 1
        );
        const jumpPhrase = formatTourSpeechByVerbosity({
          kind: "step_jump",
          verbosity: profile.verbosity,
          lang,
          direction: step.direction,
          instruction: step.instruction,
          targetName: getBuildingName(routeData.target_building, lang),
        });
        if (jumpPhrase) {
          speakNavigation(jumpPhrase, true, lang);
        }
      }
    },
    [routeData, navSteps, voiceEnabled, lang, latchArrival]
  );

  const handleTourPrevStep = useCallback(() => {
    const cur = navProgressRef.current?.activeStepIndex ?? 0;
    jumpTourToStep(cur - 1);
  }, [jumpTourToStep]);

  const handleTourNextStep = useCallback(() => {
    const cur = navProgressRef.current?.activeStepIndex ?? 0;
    jumpTourToStep(cur + 1);
  }, [jumpTourToStep]);

  const handleTourReplay = useCallback(() => {
    dismissedArrivalKeyRef.current = null;
    hasArrivedRef.current = false;
    setHasArrivedCurrentTarget(false);
    setArrivedDistanceMeters(null);
    setShowArrivalModal(false);
    stopThaiNavigationSpeech();
    spokenKeysRef.current.clear();
    jumpTourToStep(0);
    setIsSimulatingWalk(true);
  }, [jumpTourToStep]);

  const exitActiveNavigation = useCallback(
    (options?: { clearTargetDepartment?: boolean }) => {
      if (isGuidedTourModeRef.current && preTourCoordsRef.current) {
        const restored = preTourCoordsRef.current;
        preTourCoordsRef.current = null;
        liveCoordsRef.current = restored;
        setUserGpsCoords(restored);
      }
      qrAnchorMediumConfirmCountRef.current = 0;
      qrAnchorCoordsRef.current = null;
      rerouteFailStreakRef.current = 0;
      rerouteBlockedUntilRef.current = 0;
      pendingOfflineRerouteRef.current = null;
      if (onlineRetryTimerRef.current !== null) {
        window.clearTimeout(onlineRetryTimerRef.current);
        onlineRetryTimerRef.current = null;
      }
      weakSignalSinceRef.current = null;
      restoredRouteRef.current = null;
      setAutoRerouteError(null);
      clearActiveNavSession();
      if (autoRerouteErrorTimerRef.current !== null) {
        window.clearTimeout(autoRerouteErrorTimerRef.current);
        autoRerouteErrorTimerRef.current = null;
      }
      gpsFilterRef.current?.reset(
        hasInitialGpsFixRef.current ? liveCoordsRef.current : null
      );
      mapControllerRef.current?.resetLiveGlide();
      routeLockStateRef.current = "OFF_PATH";
      setRouteLockState("OFF_PATH");
      seedProgress(null);
      liveOffPathDistanceMRef.current = 0;
      setLiveOffPathDistanceM(0);
      hasArrivedRef.current = false;
      setHasArrivedCurrentTarget(false);
      setArrivedDistanceMeters(null);
      setShowArrivalModal(false);
      if (options?.clearTargetDepartment !== false) {
        setSelectedTargetDepartment(null);
      }
      notifyGps({ weak: false });
      notifyGps({ start: null });
      setIsPreviewingRoute(false);
      setIsGuidedTourMode(false);
      setIsManualStepMode(false);
      setManualStepIndex(0);
      setIsNavigating(false);
      setIsSimulatingWalk(false);
      setIsMockWalking(false);
      setFollowUser(false);
      setHeadingUpMode(false);
      setNavigationSpeechPlaybackSpeed(1);
      stopThaiNavigationSpeech();
    },
    [seedProgress]
  );

  const handleEndNavigation = useCallback(() => {
    exitActiveNavigation({ clearTargetDepartment: true });
  }, [exitActiveNavigation]);

  const handleCloseGuidedTour = useCallback(() => {
    exitActiveNavigation({ clearTargetDepartment: false });
  }, [exitActiveNavigation]);

  const handleMinimizeArrivalModal = useCallback(() => {
    const targetId = targetBuildingRef.current?.id;
    if (targetId !== undefined) {
      dismissedArrivalKeyRef.current = `${targetId}`;
    }
    setShowArrivalModal(false);
  }, []);

  const handleToggleArrivalGuide = useCallback(() => {
    setShowArrivalModal((prev) => {
      const next = !prev;
      if (!next) {
        const targetId = targetBuildingRef.current?.id;
        if (targetId !== undefined) {
          dismissedArrivalKeyRef.current = `${targetId}`;
        }
      }
      return next;
    });
  }, []);

  // Complete Arrival Acknowledgement: dismisses modal, ends navigation/simulation cleanly,
  // clears route line & banners, and centers the map on the destination building in normal browsing mode.
  const handleAcknowledgeArrival = useCallback(() => {
    const arrivedBuilding = routeData?.target_building ?? targetBuilding;
    if (arrivedBuilding) {
      mapControllerRef.current?.setNextExitCenter([
        arrivedBuilding.lat,
        arrivedBuilding.lng,
      ]);
    }
    dismissedArrivalKeyRef.current = null;
    handleEndNavigation();
    setRouteData(null);
    setTargetBuilding(null);
    setSelectedTargetDepartment(null);
    setRouteError(null);
    setFocusedNode(null);
    setMockWalkProgress(0);
    setPanelView("none");
    setSheetDetent("peek");
  }, [routeData, targetBuilding, handleEndNavigation]);

  const handleChooseManualOriginFromNav = useCallback(() => {
    exitActiveNavigation({ clearTargetDepartment: false });
    setPanelView("route");
    setSheetDetent("half");
  }, [exitActiveNavigation]);

  const handleDismissLowAccuracyStartGuard = useCallback(() => {
    notifyGps({ start: null });
  }, []);

  // Phase 3.4: GPS-Denied / Unavailable Manual Step-by-Step Mode handlers
  const focusManualStep = useCallback(
    (targetIdx: number) => {
      const steps = navStepsRef.current;
      if (steps.length === 0) return;
      const clampedIdx = Math.max(0, Math.min(steps.length - 1, targetIdx));
      const step = steps[clampedIdx];
      setManualStepIndex(clampedIdx);
      setFollowUser(false);
      mapControllerRef.current?.focusOnStepPoint(step.point, step.bearingDeg);
      stopThaiNavigationSpeech();
      if (voiceEnabledRef.current && step.direction !== "arrive") {
        speakNavigation(step.instruction, true, langRef.current);
      }
    },
    []
  );

  const handleEnableManualStepMode = useCallback(() => {
    if (navStepsRef.current.length === 0) return;
    const startIdx = Math.max(
      0,
      Math.min(
        navStepsRef.current.length - 1,
        navProgressRef.current?.activeStepIndex ?? 0
      )
    );
    isManualStepModeRef.current = true;
    gpsFilterRef.current?.setManualMode(true);
    setIsManualStepMode(true);
    notifyGps({ weak: false });
    notifyGps({ start: null });
    trackAnalyticsEvent(
      {
        event_type: "manual_step_mode",
        target_node_id: targetBuildingRef.current?.id,
        map_view_mode: mapViewModeRef.current,
      },
      { isMockGps: mockGpsEnabledRef.current }
    );
    focusManualStep(startIdx);
  }, [focusManualStep]);

  const handleExitManualStepMode = useCallback(() => {
    isManualStepModeRef.current = false;
    gpsFilterRef.current?.setManualMode(false);
    notifyGps({ weak: true });
    setIsManualStepMode(false);
    setGpsUnavailableReason(null);
    navResumedAtRef.current = Date.now();
    lastWatchRestartAtRef.current = Date.now();
    setGpsWatchRestartSeq((n) => n + 1);
    setFollowUser(true);
    acquireGpsLocation(false);
  }, [acquireGpsLocation]);

  const handleManualPrevStep = useCallback(() => {
    const cur = navStepsRef.current.length > 0
      ? Math.max(0, Math.min(navStepsRef.current.length - 1, manualStepIndex))
      : 0;
    focusManualStep(cur - 1);
  }, [manualStepIndex, focusManualStep]);

  const handleManualNextStep = useCallback(() => {
    const cur = navStepsRef.current.length > 0
      ? Math.max(0, Math.min(navStepsRef.current.length - 1, manualStepIndex))
      : 0;
    focusManualStep(cur + 1);
  }, [manualStepIndex, focusManualStep]);

  // Phase 3.4: In-App Browser hint banner actions
  const handleDismissInAppBanner = useCallback(() => {
    setInAppBannerDismissed(true);
    try {
      window.sessionStorage.setItem(IN_APP_BROWSER_DISMISSED_KEY, "1");
    } catch {
      // Ignore storage restrictions in WebView
    }
  }, []);

  const handleCopyCurrentLink = useCallback(async () => {
    if (typeof window === "undefined") return;
    const ok = await copyUrlToClipboard(window.location.href);
    if (ok) {
      setInAppLinkCopied(true);
      if (inAppCopyTimerRef.current !== null) {
        window.clearTimeout(inAppCopyTimerRef.current);
      }
      inAppCopyTimerRef.current = window.setTimeout(() => {
        setInAppLinkCopied(false);
        inAppCopyTimerRef.current = null;
      }, 2500);
    }
  }, []);

  const handleRecenterNavigation = useCallback(() => {
    requestSensorPermissions();
    setFollowUser(true);
    setHeadingUpMode(true);
    setRecenterTrigger((n) => n + 1);
  }, [requestSensorPermissions]);

  const handleToggleVoice = useCallback(() => {
    const next = !voiceEnabledRef.current;
    voiceEnabledRef.current = next;
    setVoiceEnabled(next);
    if (next) {
      unlockSpeechSynthesis();
    } else {
      stopThaiNavigationSpeech();
    }
  }, []);

  const navProgressRef = useRef(navProgress);
  useEffect(() => {
    navProgressRef.current = navProgress;
  }, [navProgress]);

  const handleToggleSimulateWalk = useCallback(() => {
    if (!routeData?.path || routeData.path.length < 2) return;
    const next = !isSimulatingWalkRef.current;
    isSimulatingWalkRef.current = next;
    setIsSimulatingWalk(next);
    if (!next || !isGuidedTourModeRef.current) {
      setNavigationSpeechPlaybackSpeed(1);
    } else {
      setNavigationSpeechPlaybackSpeed(tourSpeedRef.current);
    }
    if (next) {
      if (originModeRef.current !== "gps" || originBuildingIdRef.current !== null) {
        // Keep the existing QR or building-origin route intact instead of triggering a new GPS route fetch
        skipNextOriginRouteFetchRef.current = true;
        setOriginMode("gps");
        setOriginBuildingId(null);
      }
      setMockGpsEnabled(false);
      setIsMockWalking(false);
      setFollowUser(true);
      setHeadingUpMode(true);
      const latestProgress = navProgressRef.current;
      const totalM = latestProgress?.totalDistanceM ?? routeData.total_distance_m ?? 0;
      const currM = latestProgress?.traveledDistanceM ?? 0;
      if (latestProgress?.hasArrived || currM >= totalM - 5) {
        // Restart simulation cleanly from the beginning of the route
        simDistanceRef.current = 0;
        dismissedArrivalKeyRef.current = null;
        hasArrivedRef.current = false;
        setHasArrivedCurrentTarget(false);
        setArrivedDistanceMeters(null);
        setShowArrivalModal(false);
        spokenKeysRef.current.clear();
        liveCoordsRef.current = routeData.path[0];
        setUserGpsCoords(routeData.path[0]);
      } else {
        simDistanceRef.current = currM;
      }
    }
  }, [routeData]);

  const handleSelectRoute = useCallback(
    (building: MapNode, department?: Department | null) => {
      if (building.is_active === false) {
        setDetailBuilding(building);
        setFocusedNode(building);
        setActiveChipId(null);
        setActiveQuickMenu(null);
        setPanelView("detail");
        setSheetDetent("half");
        return;
      }
      dismissedArrivalKeyRef.current = null;
      hasArrivedRef.current = false;
      restoredRouteRef.current = null;
      setShowArrivalModal(false);
      setHasArrivedCurrentTarget(false);
      setArrivedDistanceMeters(null);
      setIsMockWalking(false);
      setIsSimulatingWalk(false);
      setIsManualStepMode(false);
      setManualStepIndex(0);
      setIsNavigating(false);
      clearActiveNavSession();
      notifyGps({ weak: false });
      notifyGps({ start: null });
      weakSignalSinceRef.current = null;
      gpsFilterRef.current?.reset(
        hasInitialGpsFixRef.current ? liveCoordsRef.current : null
      );
      stopThaiNavigationSpeech();
      setMockWalkProgress(0);
      setFocusedNode(null);
      setSelectedTargetDepartment((prev) =>
        resolveNextTargetDepartment(prev, building, department)
      );
      setTargetBuilding(building);
      setActiveChipId(null);
      setPanelView("route");
      setSheetDetent("half");
    },
    []
  );

  const handleSelectTargetDepartmentFromRoute = useCallback(
    (dept: Department) => {
      setSelectedTargetDepartment(dept);
    },
    []
  );

  const handleClearTargetDepartment = useCallback(() => {
    setSelectedTargetDepartment(null);
  }, []);

  const handleNavigateToDepartmentFromDetail = useCallback(
    (building: MapNode, dept: Department) => {
      handleSelectRoute(building, dept);
    },
    [handleSelectRoute]
  );

  const handleNavigateToServiceNode = useCallback(
    async (nodeId: number) => {
      const source = allBuildings.length > 0 ? allBuildings : buildings;
      const existing = source.find((b) => b.id === nodeId);
      if (existing) {
        handleSelectRoute(existing);
        return;
      }
      try {
        const previewParams = previewVersionIdRef.current
          ? { preview_version_id: previewVersionIdRef.current }
          : undefined;
        const res = await api.get<MapNode>(`/api/nodes/${nodeId}`, {
          params: previewParams,
        });
        if (res.data && res.data.id) {
          handleSelectRoute(res.data);
        }
      } catch {
        // Ignore if node no longer exists
      }
    },
    [allBuildings, buildings, handleSelectRoute]
  );

  const handleSearchSubmit = (query: string) => {
    const trimmed = query.trim();
    setAppliedQuery(trimmed);
    setActiveChipId(null);
    if (trimmed) {
      setActiveFilter("all");
      setPanelView("buildings");
      setSheetDetent("half");
    }
    if (allBuildings.length === 0) {
      void fetchBuildings(trimmed);
    }
  };

  const handleClearSearch = () => {
    setSearchInput("");
    setAppliedQuery("");
    setActiveChipId(null);
    setActiveQuickMenu(null);
    if (allBuildings.length === 0) {
      void fetchBuildings("");
    }
  };

  const handleSelectSuggestion = (
    building: MapNode,
    fillText: string,
    matchedDepartment?: Department | null
  ) => {
    const typedQuery = searchInput;
    trackSearchSelect(
      {
        targetType: matchedDepartment ? "department" : "building",
        targetId: matchedDepartment ? matchedDepartment.id : building.id,
        targetLabel: fillText,
        queryText: typedQuery,
      },
      { isMockGps: mockGpsEnabledRef.current }
    );
    setSearchInput(fillText);
    setAppliedQuery(fillText);
    setActiveFilter("all");
    setActiveChipId(null);
    setActiveQuickMenu(null);
    setFocusedNode(building);
    setSelectedTargetDepartment((prev) =>
      resolveNextTargetDepartment(prev, building, matchedDepartment)
    );
  };

  const handleSelectPoiChip = (chip: QuickPoiChip) => {
    // Tapping an active chip collapses the overlay back to pure map
    if (activeChipId === chip.id) {
      setActiveChipId(null);
      setActiveQuickMenu(null);
      setSearchInput("");
      setAppliedQuery("");
      setActiveFilter("all");
      setPanelView(targetBuilding ? "route" : "none");
      setSheetDetent("peek");
      return;
    }

    setActiveChipId(chip.id);
    if (chip.action.type === "services") {
      setActiveQuickMenu(null);
      setPanelView("services");
      setSheetDetent("half");
    } else if (chip.action.type === "all_buildings") {
      setActiveQuickMenu(null);
      setSearchInput("");
      setAppliedQuery("");
      setActiveFilter("all");
      setPanelView("buildings");
      setSheetDetent("half");
    } else if (chip.action.type === "buildings_list") {
      setSearchInput("");
      setAppliedQuery("");
      setActiveFilter("all");
      setFocusedNode(null);
      setActiveQuickMenu(chip.action.quickMenu);
      setPanelView("buildings");
      setSheetDetent("half");
    } else if (chip.action.type === "search") {
      setActiveQuickMenu(null);
      setSearchInput(chip.action.query);
      setAppliedQuery(chip.action.query);
      setActiveFilter("all");
      setPanelView("buildings");
      setSheetDetent("half");
    } else if (chip.action.type === "filter") {
      setActiveQuickMenu(null);
      setSearchInput("");
      setAppliedQuery("");
      setActiveFilter(chip.action.categoryId);
      setPanelView("buildings");
      setSheetDetent("half");
    }
  };

  const handleOpenBuildingDetail = useCallback((building: MapNode) => {
    setDetailBuilding(building);
    setFocusedNode(building);
    setActiveChipId(null);
    setActiveQuickMenu(null);
    setPanelView("detail");
    setSheetDetent("half");
  }, []);

  const handleClosePanel = () => {
    if (panelView === "route") {
      clearActiveNavSession();
      setTargetBuilding(null);
      setSelectedTargetDepartment(null);
      setRouteData(null);
      setRouteError(null);
      setFocusedNode(null);
    }
    if (panelView === "detail") {
      setDetailBuilding(null);
      setFocusedNode(null);
    }
    setActiveChipId(null);
    setActiveQuickMenu(null);
    setPanelView("none");
    setSheetDetent("peek");
  };

  const handleChangeOriginMode = (
    mode: "gps" | "building",
    buildingId?: number
  ) => {
    setOriginMode(mode);
    setOriginBuildingId(mode === "building" && buildingId ? buildingId : null);
    notifyGps({ start: null });
    if (mode === "building") {
      setIsMockWalking(false);
      const chosen =
        (buildingId ? allBuildings.find((b) => b.id === buildingId) : null) ||
        (qrOriginNode && qrOriginNode.id === buildingId ? qrOriginNode : null);
      if (chosen) {
        const isQr = Boolean(qrOriginNode && chosen.id === qrOriginNode.id);
        qrAnchorCoordsRef.current = isQr ? [chosen.lat, chosen.lng] : null;
        gpsFilterRef.current?.reset([chosen.lat, chosen.lng]);
      } else {
        qrAnchorCoordsRef.current = null;
        gpsFilterRef.current?.reset(null);
      }
    } else {
      qrAnchorCoordsRef.current = null;
      gpsFilterRef.current?.reset(null);
    }
  };

  const handleSwapOriginAndTarget = () => {
    if (!targetBuilding) return;
    dismissedArrivalKeyRef.current = null;
    hasArrivedRef.current = false;
    setHasArrivedCurrentTarget(false);
    setArrivedDistanceMeters(null);
    setShowArrivalModal(false);
    setSelectedTargetDepartment(null);
    setIsMockWalking(false);
    setMockWalkProgress(0);

    if (originMode === "building" && originBuilding) {
      const prevOrigin = originBuilding;
      const prevTarget = targetBuilding;
      setOriginBuildingId(prevTarget.id);
      setTargetBuilding(prevOrigin);
    } else {
      const fallbackNext = allBuildings.find((b) => b.id !== targetBuilding.id);
      if (fallbackNext) {
        setOriginMode("building");
        setOriginBuildingId(targetBuilding.id);
        setTargetBuilding(fallbackNext);
      }
    }
  };

  // Mock GPS Handlers (memoized with useCallback so React.memo(Public3DMap) avoids unnecessary re-renders)
  const handleToggleMockGps = useCallback(() => {
    lastValidGpsTimestampRef.current = 0;
    const next = !mockGpsEnabledRef.current;
    mockGpsEnabledRef.current = next;
    setMockGpsEnabled(next);
    if (next) {
      setOriginMode("gps");
      setOriginBuildingId(null);
      routeLockStateRef.current = "OFF_PATH";
      setRouteLockState("OFF_PATH");
      seedProgress(null);
      mapControllerRef.current?.resetLiveGlide();
    } else {
      setIsMockWalking(false);
    }
  }, [seedProgress]);

  const handleMockMapClick = useCallback((lat: number, lng: number) => {
    setIsMockWalking(false);
    setOriginMode("gps");
    setOriginBuildingId(null);
    liveCoordsRef.current = [lat, lng];
    setUserGpsCoords([lat, lng]);
  }, []);

  const handleToggleMockWalk = useCallback(() => {
    if (!routeData?.path || routeData.path.length < 2) return;
    setOriginMode("gps");
    setOriginBuildingId(null);
    if (mockWalkProgress >= 100) {
      dismissedArrivalKeyRef.current = null;
      hasArrivedRef.current = false;
      setHasArrivedCurrentTarget(false);
      setArrivedDistanceMeters(null);
      setShowArrivalModal(false);
      setMockWalkProgress(0);
      liveCoordsRef.current = routeData.path[0];
      setUserGpsCoords(routeData.path[0]);
      setIsMockWalking(true);
      return;
    }
    setIsMockWalking((prev) => !prev);
  }, [routeData, mockWalkProgress]);

  const handleChangeMockProgress = useCallback(
    (progressPercent: number) => {
      if (!routeData?.path || routeData.path.length < 2) return;
      setIsMockWalking(false);
      setOriginMode("gps");
      setOriginBuildingId(null);
      setMockWalkProgress(progressPercent);
      const coord = interpolateAlongPolyline(
        routeData.path,
        progressPercent / 100
      );
      if (coord) {
        liveCoordsRef.current = coord;
        setUserGpsCoords(coord);
      }
    },
    [routeData]
  );

  const handleResetMockWalk = useCallback(() => {
    if (!routeData?.path || routeData.path.length === 0) return;
    setIsMockWalking(false);
    dismissedArrivalKeyRef.current = null;
    hasArrivedRef.current = false;
    setHasArrivedCurrentTarget(false);
    setArrivedDistanceMeters(null);
    setShowArrivalModal(false);
    setMockWalkProgress(0);
    liveCoordsRef.current = routeData.path[0];
    setUserGpsCoords(routeData.path[0]);
  }, [routeData]);

  // Dynamic filter chips built from GET /api/categories (with graceful fallback)
  const filterChips = useMemo<FilterChipOption[]>(() => {
    if (categories.length === 0) {
      return FILTER_CHIPS.map((chip) => ({
        ...chip,
        label: translateCategoryLabel(chip.id, chip.label, lang),
      }));
    }
    return [
      { id: "all", label: t("ทั้งหมด", "All") },
      ...categories.map((cat) => ({
        id: cat.slug,
        label: getCategoryName(cat, lang),
        colorHex: cat.color_hex,
      })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, lang, t, translationVersion]);

  // Live ranked building list: filters instantly as user types (including fuzzy/near matches & departments)
  const filteredBuildings = useMemo(() => {
    const sourceList = allBuildings.length > 0 ? allBuildings : buildings;
    const liveQuery = searchInput.trim();

    if (activeQuickMenu && !liveQuery) {
      const boundIds = Array.isArray(activeQuickMenu.building_ids)
        ? activeQuickMenu.building_ids
        : [];
      const byId = new Map(sourceList.map((b) => [b.id, b]));
      const ordered: MapNode[] = [];
      for (const id of boundIds) {
        const match = byId.get(id);
        if (match) ordered.push(match);
      }
      return ordered;
    }

    if (liveQuery) {
      const ranked = rankBuildingsByQuery(sourceList, liveQuery, categories).map(
        (m) => m.building
      );
      if (activeFilter === "all") return ranked;
      const inCategory = ranked.filter(
        (b) => classifyBuilding(b, categories).category === activeFilter
      );
      // If user typed a department outside current chip, show the ranked matches cleanly
      return inCategory.length > 0 ? inCategory : ranked;
    }

    if (activeFilter === "all") return sourceList;
    return sourceList.filter(
      (b) => classifyBuilding(b, categories).category === activeFilter
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    allBuildings,
    buildings,
    searchInput,
    activeFilter,
    categories,
    activeQuickMenu,
    translationVersion,
  ]);

  const activeQrStartNode = useMemo(
    () =>
      qrOriginNode &&
      originMode === "building" &&
      originBuildingId === qrOriginNode.id
        ? qrOriginNode
        : null,
    [qrOriginNode, originMode, originBuildingId]
  );

  const handleFocusQrStartNode = useCallback(() => {
    if (!activeQrStartNode) return;
    setFollowUser(false);
    setFocusedNode(activeQrStartNode);
    setQrFocusTrigger((n) => n + 1);
  }, [activeQrStartNode]);

  const qrOriginNotice =
    qrOriginNode &&
      originMode === "building" &&
      originBuildingId === qrOriginNode.id &&
      !qrBannerDismissed ? (
      <div className="mb-3 rounded-2xl bg-teal-50 border border-teal-200 px-3.5 py-2.5 flex items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={handleFocusQrStartNode}
          title={t("โฟกัสจุดเริ่มต้นบนแผนที่", "Center starting point on map")}
          className="flex items-start gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
        >
          <div className="w-8 h-8 rounded-lg bg-[#0F766E] group-hover:bg-teal-800 text-white flex items-center justify-center shrink-0 transition-colors">
            <QrCode className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#0F766E] group-hover:underline">
              {t("ตั้งจุดเริ่มต้นจาก QR Code แล้ว", "Starting point set from QR Code")}
            </p>
            <p className="text-xs text-slate-700 truncate">
              {getBuildingName(qrOriginNode, lang)} •{" "}
              {t("เลือกอาคารปลายทางได้เลย", "Choose a destination building")}
            </p>
          </div>
        </button>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleFocusQrStartNode}
            aria-label={t("โฟกัสจุดเริ่มต้นบนแผนที่", "Center starting point on map")}
            title={t("โฟกัสจุดเริ่มต้นบนแผนที่", "Center starting point on map")}
            className="w-8 h-8 rounded-lg bg-white border border-teal-200 text-[#0F766E] hover:bg-teal-100/60 flex items-center justify-center cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleChangeOriginMode("gps")}
            className="min-h-[34px] px-2.5 rounded-lg bg-white border border-teal-200 text-[11px] font-bold text-[#0F766E] hover:bg-teal-100/60 cursor-pointer whitespace-nowrap"
          >
            {t("ใช้ GPS", "Use GPS")}
          </button>
          <button
            type="button"
            onClick={() => setQrBannerDismissed(true)}
            aria-label={t("ปิดแถบแจ้งจุดเริ่มต้น QR", "Close QR start notice")}
            className="w-7 h-7 rounded-lg hover:bg-teal-100 text-teal-700 flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    ) : closedQrOriginNotice ? (
      <div className="mb-3 rounded-2xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0">
            <QrCode className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-amber-900">
              {t(
                "อาคารจาก QR ปิดใช้งานชั่วคราว",
                "QR building is temporarily closed"
              )}
            </p>
            <p className="text-xs text-amber-800 truncate">
              {getBuildingName(closedQrOriginNotice, lang)} •{" "}
              {t(
                "เปลี่ยนไปใช้ตำแหน่ง GPS ปัจจุบันแทนแล้ว",
                "Switched starting point to current GPS"
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setClosedQrOriginNotice(null)}
          aria-label={t("ปิดแจ้งเตือน QR", "Close QR notice")}
          className="w-7 h-7 rounded-lg hover:bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    ) : null;

  // Unified public categories (active quickMenus intersected with actually loaded buildings)
  const publicSourceBuildings = useMemo(
    () => (allBuildings.length > 0 ? allBuildings : buildings),
    [allBuildings, buildings]
  );

  const publicCategoryIndex = useMemo(() => {
    const activePublicMenus = quickMenus.filter((qm) => qm.is_active !== false);
    return buildUnifiedCategoryIndex(activePublicMenus, publicSourceBuildings);
  }, [quickMenus, publicSourceBuildings]);

  // Category Filter Tabs (pinned in Fixed Sub-Header so scrolling building cards never eats tabs)
  const buildingCategoryTabs = (
    <BuildingCategoryRail>
      {quickMenusLoaded && publicCategoryIndex.sortedCategories.length > 0 ? (
        <>
          <button
            type="button"
            onClick={() => {
              setActiveQuickMenu(null);
              setActiveChipId("all");
              setActiveFilter("all");
            }}
            className={`h-9 px-3 rounded-full text-sm leading-relaxed font-semibold whitespace-nowrap border transition-colors inline-flex items-center gap-1.5 shrink-0 cursor-pointer tabular-nums ${
              !activeQuickMenu && activeFilter === "all"
                ? "bg-[#1D3B38] text-[#F7F8F5] border-[#1D3B38] shadow-2xs"
                : "bg-[#F7F8F5] text-[#2A3834] border-[#A9B7B0] hover:bg-[#E7ECE8]"
            }`}
          >
            <span>
              {t("ทั้งหมด", "All")}
              {publicSourceBuildings.length > 0
                ? ` (${publicSourceBuildings.length})`
                : ""}
            </span>
          </button>
          {publicCategoryIndex.sortedCategories.map((qm) => {
            const isActive = activeQuickMenu?.id === qm.id;
            const validCount =
              publicCategoryIndex.validBuildingIdsByCategoryId.get(qm.id)
                ?.length ?? 0;
            const QmIcon = getQuickMenuIcon(qm.icon);
            const label =
              lang === "en"
                ? qm.label_en?.trim() || translateText(qm.label, "en")
                : translateText(qm.label, "th") || qm.label;
            return (
              <button
                key={qm.id}
                type="button"
                onClick={() => {
                  setActiveQuickMenu(qm);
                  setActiveChipId(`qm-${qm.id}`);
                  setActiveFilter("all");
                }}
                className={`h-9 px-3 rounded-full text-sm leading-relaxed font-semibold whitespace-nowrap border transition-colors inline-flex items-center gap-1.5 shrink-0 cursor-pointer tabular-nums ${
                  isActive
                    ? "bg-[#1D3B38] text-[#F7F8F5] border-[#1D3B38] shadow-2xs"
                    : "bg-[#F7F8F5] text-[#2A3834] border-[#A9B7B0] hover:bg-[#E7ECE8]"
                }`}
              >
                <QmIcon
                  className="w-3.5 h-3.5 shrink-0"
                  style={{
                    color: isActive ? "#F7F8F5" : qm.icon_color || "#0F766E",
                  }}
                />
                <span>
                  {label} ({validCount})
                </span>
              </button>
            );
          })}
        </>
      ) : (
        filterChips.map((chip) => {
          const isActive = !activeQuickMenu && activeFilter === chip.id;
          const totalCount = publicSourceBuildings.length;
          const countSuffix =
            chip.id === "all" && totalCount > 0 ? ` (${totalCount})` : "";
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                setActiveQuickMenu(null);
                setActiveChipId(null);
                setActiveFilter(chip.id);
              }}
              className={`h-9 px-3 rounded-full text-sm leading-relaxed font-semibold whitespace-nowrap border transition-colors inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${isActive
                ? "bg-[#1D3B38] text-[#F7F8F5] border-[#1D3B38] shadow-2xs"
                : "bg-[#F7F8F5] text-[#2A3834] border-[#A9B7B0] hover:bg-[#E7ECE8]"
                }`}
            >
              {chip.colorHex && (
                <span
                  className="w-2 h-2 rounded-full shrink-0 border border-black/15"
                  style={{
                    backgroundColor: isActive ? "#F7F8F5" : chip.colorHex,
                  }}
                />
              )}
              <span>
                {chip.label}
                {countSuffix}
              </span>
            </button>
          );
        })
      )}
    </BuildingCategoryRail>
  );

  // Building List Content (cards only — tabs are pinned in Fixed Sub-Header above)
  const searchContent = (
    <div className="space-y-3.5">
      {qrOriginNotice}

      {/* Building Cards List */}
      {isLoadingBuildings ? (
        <div className="rounded-2xl bg-slate-50 border-[1.5px] border-[#B9C5BE] p-8 flex flex-col items-center justify-center gap-2 text-[#52635D]">
          <Loader2 className="w-6 h-6 animate-spin text-[#0F766E]" />
          <span className="text-sm">
            {t("กำลังโหลดข้อมูลอาคาร...", "Loading buildings...")}
          </span>
        </div>
      ) : buildingsError ? (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-[#BE123C] shrink-0 mt-0.5" />
          <div className="space-y-2">
            <p className="text-sm font-semibold text-[#BE123C]">
              {buildingsError}
            </p>
            <button
              type="button"
              onClick={() => fetchBuildings(appliedQuery)}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#F7F8F5] border border-rose-200 text-[13px] font-bold text-[#BE123C] cursor-pointer"
            >
              {t("ลองใหม่", "Retry")}
            </button>
          </div>
        </div>
      ) : filteredBuildings.length === 0 ? (
        <div className="rounded-2xl bg-slate-50 border-[1.5px] border-[#B9C5BE] p-7 text-center space-y-2">
          <p className="font-heading text-sm font-bold text-[#1A2421]">
            {t(
              "ไม่พบอาคารหรือแผนกที่ค้นหา",
              "No matching buildings or departments found"
            )}
          </p>
          <p className="text-[13px] text-[#52635D]">
            {t(
              "ลองล้างคำค้นหาหรือเลือกดูอาคารทั้งหมด",
              "Try clearing your search or view all buildings"
            )}
          </p>
          {(searchInput.trim() || appliedQuery || activeFilter !== "all" || Boolean(activeQuickMenu)) && (
            <button
              type="button"
              onClick={() => {
                setActiveFilter("all");
                handleClearSearch();
              }}
              className="mt-2 h-9 px-4 rounded-full bg-teal-50 text-[#0F766E] text-[13px] font-bold cursor-pointer"
            >
              {t("แสดงทั้งหมด", "Show All")}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3 pb-2">
          {filteredBuildings.map((building) => (
            <BuildingCard
              key={building.id}
              building={building}
              categories={categories}
              originCoords={displayOriginCoords}
              isSelected={
                targetBuilding?.id === building.id ||
                detailBuilding?.id === building.id
              }
              searchQuery={searchInput}
              onSelectRoute={handleSelectRoute}
              onOpenDetail={handleOpenBuildingDetail}
              onFocusOnMap={(b) => handleOpenBuildingDetail(b)}
            />
          ))}
        </div>
      )}
    </div>
  );

  const arrivalBannerInPanel =
    hasArrivedCurrentTarget && targetBuilding ? (
      <div className="mb-3 rounded-2xl bg-[#CCFBF1] border border-teal-300 px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-5 h-5 text-[#047857] shrink-0" />
          <div className="min-w-0">
            <p className="font-heading text-sm font-bold text-[#047857] truncate">
              {t("ถึงจุดหมายแล้ว", "Arrived")}: {getBuildingName(targetBuilding, lang)}
            </p>
            <p className="text-xs text-teal-900/80">
              {t("ระยะห่าง", "Distance")}{" "}
              {formatDistance(distanceToTargetMeters ?? 0, lang)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowArrivalModal(true)}
          className="h-9 px-3 rounded-xl bg-[#047857] hover:bg-emerald-800 text-white text-xs font-bold shrink-0 cursor-pointer whitespace-nowrap"
        >
          {t("ข้อมูลตึก", "Building Info")}
        </button>
      </div>
    ) : null;

  const routePanelProps = {
    buildings: allBuildings.length > 0 ? allBuildings : buildings,
    categories,
    previewVersionId,
    originLabel: effectiveOriginLabel,
    originMode,
    originBuildingId,
    qrOriginNode,
    targetBuilding,
    selectedTargetDepartment,
    routeData,
    isLoadingRoute,
    routeError,
    isNavigating,
    highlightQuery: searchInput,
    onChangeOriginMode: handleChangeOriginMode,
    onSwapOriginAndTarget: handleSwapOriginAndTarget,
    onSelectTargetDepartment: handleSelectTargetDepartmentFromRoute,
    onClearTargetDepartment: handleClearTargetDepartment,
    onPickTargetTab: () => {
      setPanelView("buildings");
      setSheetDetent("half");
    },
    onRetryRoute: () => {
      if (targetBuilding) {
        lastRerouteAtRef.current = Date.now();
        fetchRoute(rawOriginCoords, targetBuilding, {
          startNodeId: originMode === "building" ? originBuildingId : null,
        });
      }
    },
    onStartNavigation: handleStartNavigation,
    onStartGuidedTour: handleStartGuidedTour,
    onEndNavigation: isGuidedTourMode
      ? handleCloseGuidedTour
      : handleEndNavigation,
  };

  const hasLeftPanelOpen = !isNavigating && !effectiveIsPreviewingRoute && panelView !== "none";

  const showUserMarker =
    (hasRealGpsFix && !isOutsideHospital) ||
    mockGpsEnabled ||
    isGuidedTourMode ||
    originMode === "building";

  const mobileBottomSheetPeekPx =
    (panelView === "route" && targetBuilding) ||
    (panelView === "detail" && detailBuilding)
      ? 92
      : 88;

  const sharedMapProps = {
    mapViewMode,
    onChangeMapViewMode: setMapViewMode,
    buildings: mapBuildings,
    walkwayEdges,
    categories,
    mapLegendItems,
    previewVersionId,
    liveControllerRef: mapControllerRef,
    displayOriginCoords,
    rawOriginCoords,
    userHeadingDeg,
    gpsStatus,
    showUserMarker,
    gpsAccuracyMeters,
    gpsSignalTier,
    showWeakSignalPill,
    showLowAccuracyStartGuard: startGuard !== null && !showWeakSignalPill,
    onDismissLowAccuracyStartGuard: handleDismissLowAccuracyStartGuard,
    onChooseManualOrigin: handleChooseManualOriginFromNav,
    followUser,
    headingUpMode,
    locateTrigger,
    isSnappedToPath: snapResult.isSnapped,
    routeLockState: isLiveLockedNav ? "ON_PATH_LOCKED" : ("OFF_PATH" as RouteLockState),
    closestPointOnPath: snapResult.closestPointOnPath,
    offPathDistanceM:
      originMode === "gps" && !isLiveLockedNav
        ? snapResult.distanceFromPathMeters
        : 0,
    onLiveDisplaySChange: handleLiveDisplaySChange,
    isAutoRerouting,
    autoRerouteError,
    isOffline,
    gpsUnavailableReason: !hasRealGpsFix ? gpsUnavailableReason : null,
    isManualStepMode,
    onEnableManualStepMode: handleEnableManualStepMode,
    onExitManualStepMode: handleExitManualStepMode,
    onManualPrevStep: handleManualPrevStep,
    onManualNextStep: handleManualNextStep,
    distanceToTargetMeters,
    focusedNode,
    qrStartNode: activeQrStartNode,
    qrFocusTrigger,
    isAnnouncementBannerVisible:
      panelView === "none" && announcements.length > 0 && isAnnouncementBannerVisible,
    mobileBottomSheetPeekPx,
    mobileSheetDetent: sheetDetent,
    highlightedBuildingIds:
      panelView === "buildings" && activeQuickMenu
        ? activeQuickMenu.building_ids.filter((id) => {
          const matched = mapBuildings.find((b) => b.id === id);
          return matched ? matched.is_active !== false : true;
        })
        : null,
    targetBuilding,
    selectedTargetDepartment,
    onOpenArrivalGuide: handleToggleArrivalGuide,
    routeData,
    isNavigating,
    isGuidedTourMode,
    tourSpeed,
    totalStepsCount: navSteps.length,
    isPreviewingRoute: effectiveIsPreviewingRoute,
    onPreviewFinished: beginActiveNavigation,
    navProgress,
    nearbyHint,
    onChangeTourSpeed: handleChangeTourSpeed,
    onTourPrevStep: handleTourPrevStep,
    onTourNextStep: handleTourNextStep,
    onTourReplay: handleTourReplay,
    onSwitchToRealNavigation: handleSwitchToRealNavigation,
    voiceEnabled,
    isSimulatingWalk,
    recenterTrigger,
    openLegendTrigger,
    mockGpsEnabled,
    isMockWalking,
    mockWalkProgress,
    hasLeftPanelOpen,
    onSelectBuilding: handleOpenBuildingDetail,
    onLocateMe: handleLocateMeClick,
    onChangeFollowUser: setFollowUser,
    onToggleHeadingUp: handleToggleHeadingUp,
    onToggleVoice: handleToggleVoice,
    onToggleSimulateWalk: handleToggleSimulateWalk,
    onEndNavigation: isGuidedTourMode
      ? handleCloseGuidedTour
      : handleEndNavigation,
    onRecenterNavigation: handleRecenterNavigation,
    onToggleMockGps: handleToggleMockGps,
    onMockMapClick: handleMockMapClick,
    onToggleMockWalk: handleToggleMockWalk,
    onChangeMockProgress: handleChangeMockProgress,
    onResetMockWalk: handleResetMockWalk,
  };

  // Unified single MapLibre GL instance handles 3D, Satellite, and 2D Road without ever unmounting
  const activeMapElement = <Public3DMap {...sharedMapProps} />;

  const activeQuickMenuLabel = activeQuickMenu
    ? lang === "en"
      ? activeQuickMenu.label_en?.trim() ||
      translateText(activeQuickMenu.label, "en")
      : translateText(activeQuickMenu.label, "th") || activeQuickMenu.label
    : "";

  const activePanelTitle =
    panelView === "route"
      ? targetBuilding
        ? getBuildingName(targetBuilding, lang)
        : t("เส้นทางเดิน", "Walking Route")
      : panelView === "services"
        ? t("จุดบริการ", "Service Points")
        : searchInput.trim()
          ? t(
            `ผลการค้นหา "${searchInput.trim()}"`,
            `Results for "${searchInput.trim()}"`
          )
          : activeQuickMenu
            ? `${activeQuickMenuLabel} (${filteredBuildings.length})`
            : t(
              `อาคารทั้งหมด (${filteredBuildings.length})`,
              `All Buildings (${filteredBuildings.length})`
            );

  const activePanelBody = (
    <>
      {panelView === "buildings" && searchContent}
      {panelView === "detail" && detailBuilding && (
        <BuildingDetailView
          building={detailBuilding}
          categories={categories}
          originCoords={displayOriginCoords}
          highlightQuery={searchInput}
          selectedTargetDepartment={
            selectedTargetDepartment &&
            doesDepartmentBelongToBuilding(
              selectedTargetDepartment,
              detailBuilding
            )
              ? selectedTargetDepartment
              : null
          }
          selectedTargetDepartmentId={
            selectedTargetDepartment &&
            doesDepartmentBelongToBuilding(
              selectedTargetDepartment,
              detailBuilding
            )
              ? selectedTargetDepartment.id
              : null
          }
          onSelectRoute={handleSelectRoute}
          onNavigateToDepartment={handleNavigateToDepartmentFromDetail}
          onBack={() => setPanelView("buildings")}
          onClose={handleClosePanel}
        />
      )}
      {panelView === "route" && (
        <>
          {arrivalBannerInPanel}
          <RoutePanel {...routePanelProps} />
        </>
      )}
      {panelView === "services" && (
        <ServiceDirectory
          servicePoints={servicePoints}
          buildings={allBuildings.length > 0 ? allBuildings : buildings}
          isLoading={isLoadingServices}
          error={servicesError}
          onRetry={fetchPublicMetadata}
          onNavigateToNode={handleNavigateToServiceNode}
        />
      )}
      {panelView === "none" && searchContent}
    </>
  );

  // Mobile Bottom Sheet compact peek header (omitted in expanded/half detail view so BuildingDetailView is never duplicated)
  const mobileSheetHeader =
    panelView === "detail" && detailBuilding ? (
      sheetDetent === "peek" ? (
        <div className="flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="font-heading text-lg font-bold text-[#1A2421] truncate">
              {getBuildingName(detailBuilding, lang)}
            </div>
            <p className="text-[13px] text-[#52635D] truncate">
              {t("ลากขึ้นเพื่อดูรูปภาพและแผนก", "Swipe up for photos & departments")}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={detailBuilding.is_active === false}
              onClick={() => {
                if (detailBuilding.is_active !== false) {
                  handleSelectRoute(detailBuilding);
                }
              }}
              className={`h-9 px-3.5 rounded-full text-[13px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${detailBuilding.is_active === false
                  ? "bg-slate-200 text-[#52635D] cursor-not-allowed"
                  : "bg-[#0D665F] hover:bg-[#0A534D] text-[#F7F8F5] shadow-sm cursor-pointer"
                }`}
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>
                {detailBuilding.is_active === false
                  ? t("ปิดใช้งานชั่วคราว", "Closed")
                  : t("ดูเส้นทาง", "Directions")}
              </span>
            </button>
            <button
              type="button"
              onClick={handleClosePanel}
              aria-label={t("ปิดรายละเอียดอาคาร", "Close building details")}
              className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-[#2D3B37] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : null
    ) : panelView === "route" && targetBuilding ? (
      <div className="flex items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="font-heading text-lg font-bold text-[#1A2421] truncate">
            {getBuildingName(
              routeData?.target_building || targetBuilding,
              lang
            )}
          </div>
          <div className="text-[13px] font-medium text-[#52635D] mt-0.5 tabular-nums truncate">
            {isLoadingRoute
              ? t("กำลังคำนวณเส้นทาง...", "Calculating route...")
              : routeData
                ? `${formatMinutes(routeData.estimated_walk_min, lang)} · ${formatDistance(
                  routeData.total_distance_m,
                  lang
                )}`
                : routeError
                  ? t("ไม่สามารถคำนวณเส้นทางได้", "Unable to calculate route")
                  : t("เลือกเส้นทาง", "Select route")}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {routeData && (
            <button
              type="button"
              onClick={handleStartNavigation}
              className="h-9 px-3.5 rounded-full bg-[#0D665F] hover:bg-[#0A534D] text-[#F7F8F5] text-[13px] font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>{t("เริ่มนำทาง", "Start")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleClosePanel}
            aria-label={t("ปิดเส้นทาง", "Close route")}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-[#2D3B37] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    ) : panelView === "buildings" || panelView === "services" ? (
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-heading text-lg font-bold text-[#1A2421] truncate">
            {activePanelTitle}
          </h2>
          <p className="text-[13px] text-[#52635D] truncate">
            {sheetDetent === "peek"
              ? t("ลากขึ้นเพื่อดูรายการ", "Swipe up to view list")
              : t("แตะที่รายการเพื่อดูเส้นทาง", "Tap an item for directions")}
          </p>
        </div>
        <button
          type="button"
          onClick={handleClosePanel}
          aria-label={t("ปิดแผง", "Close panel")}
          className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-[#2D3B37] flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    ) : (
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-heading text-lg font-bold text-[#1A2421] truncate">
            {t("โรงพยาบาลสกลนคร", "Sakon Nakhon Hospital")}
          </div>
          <p className="text-[13px] text-[#52635D] truncate">
            {t("แตะตึกบนแผนที่ หรือลากขึ้น", "Tap a building on the map or swipe up")}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setPanelView("buildings");
              setSheetDetent("half");
            }}
            className="h-9 px-3 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Building2 className="w-3.5 h-3.5 text-[#0F766E]" />
            <span>{t("ตึกทั้งหมด", "Buildings")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setPanelView("services");
              setSheetDetent("half");
            }}
            className="h-9 px-3 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Headphones className="w-3.5 h-3.5 text-[#0F766E]" />
            <span>{t("จุดบริการ", "Services")}</span>
          </button>
        </div>
      </div>
    );

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#E6EDF4]">
      {/* ================= LAYER 0: 100% FULL-VIEWPORT INTERACTIVE MAP ================= */}
      <main className="fixed inset-0 z-0">{activeMapElement}</main>

      {/* ================= LAYER 1: FLOATING SEARCH BAR + QUICK POI CHIPS ================= */}
      {!isNavigating && !effectiveIsPreviewingRoute && (
        <div
          data-top-overlay-stack="true"
          className="fixed top-3 left-3 right-3 md:top-3.5 md:left-4 md:right-[124px] z-[510] pointer-events-none space-y-2"
        >
          {previewVersionId && (
            <div className="pointer-events-auto max-w-[380px] rounded-xl bg-amber-500 text-white px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-bold shadow-md">
              <span className="truncate">
                {t(
                  `ตัวอย่างแผนที่ฉบับร่าง (#${previewVersionId})`,
                  `Draft Map Preview (#${previewVersionId})`
                )}
              </span>
              <Link
                href="/"
                className="shrink-0 px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px]"
              >
                {t("หน้าจริง", "Live Map")}
              </Link>
            </div>
          )}

          <FloatingSearchOverlay
            value={searchInput}
            allBuildings={allBuildings.length > 0 ? allBuildings : buildings}
            categories={categories}
            quickMenus={quickMenus}
            quickMenusLoaded={quickMenusLoaded}
            activeChipId={activeChipId}
            gpsStatus={gpsStatus}
            onChange={(nextVal) => {
              setSearchInput(nextVal);
              if (nextVal.trim() && activeQuickMenu) {
                setActiveQuickMenu(null);
                setActiveChipId(null);
              }
              if (!nextVal.trim() && appliedQuery) {
                setAppliedQuery("");
                if (allBuildings.length === 0) {
                  void fetchBuildings("");
                }
              }
            }}
            onSubmit={handleSearchSubmit}
            onClear={handleClearSearch}
            onSelectSuggestion={handleSelectSuggestion}
            onRouteSuggestion={handleSelectRoute}
            onSelectPoiChip={handleSelectPoiChip}
            onBrandClick={handleClosePanel}
            onOpenMenu={() => setMenuDrawerOpen(true)}
          />

          {/* Phase 3.4: Dismissible In-App Browser Hint Banner (only outside active navigation so it never overlaps Turn Banner) */}
          {inAppBrowser && !inAppBannerDismissed && (
            <div
              role="region"
              aria-label={t("คำแนะนำการใช้งานเบราว์เซอร์", "Browser recommendation")}
              className="pointer-events-auto max-w-[380px] rounded-xl bg-teal-950/95 md:backdrop-blur-md border border-teal-500/30 text-teal-50 shadow-md px-3 py-2 text-xs flex items-start gap-2.5"
            >
              <ExternalLink className="w-4 h-4 text-teal-300 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="leading-snug text-teal-50/95">
                  {t(
                    `กำลังเปิดผ่านแอป ${getInAppBrowserLabel(inAppBrowser)} · แนะนำให้เปิดใน Safari หรือ Chrome เพื่อใช้งาน GPS เข็มทิศ และเสียงนำทางได้แม่นยำขึ้น`,
                    `Opened in ${getInAppBrowserLabel(inAppBrowser)} · Open in Safari or Chrome for reliable GPS, compass, and voice guidance`
                  )}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyCurrentLink()}
                    className="min-h-[30px] px-2.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    {inAppLinkCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("คัดลอกลิงก์แล้ว", "Link copied")}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("คัดลอกลิงก์", "Copy link")}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDismissInAppBanner}
                aria-label={t("ปิดคำแนะนำเบราว์เซอร์", "Dismiss browser hint")}
                className="w-6 h-6 rounded-md hover:bg-white/10 text-teal-200/80 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Honest GPS Status Chip (shown when outside hospital, coarse desktop IP, or permission blocked) */}
          {gpsStatusNotice && (
            <div className="pointer-events-auto inline-flex items-center gap-2 max-w-[360px] rounded-xl bg-[#F7F8F5]/95 md:bg-[#F7F8F5]/95 md:backdrop-blur-md border-[1.5px] border-[#B2BFB8] shadow-md px-3 py-2 text-[13px] text-[#2D3B37]">
              <LocateFixed className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="leading-snug flex-1">{gpsStatusNotice.message}</span>
              <button
                type="button"
                onClick={() => setGpsStatusNotice(null)}
                aria-label={t("ปิดการแจ้งเตือนตำแหน่ง", "Dismiss location notice")}
                className="w-6 h-6 rounded-md hover:bg-slate-100 text-[#52635D] hover:text-[#2D3B37] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Compact Floating Hospital Announcement / Reopen Pill (pointer-events-none wrapper so map beside pill stays draggable) */}
          {panelView === "none" && announcements.length > 0 && (
            <div className="pointer-events-none pt-1 w-full pr-[52px] sm:w-fit sm:pr-0 max-w-full">
              <AnnouncementBanner
                announcements={announcements}
                buildings={mapBuildings}
                reopenSignal={announcementsReopenSignal}
                onOpenDetail={(ann) => setActiveAnnouncementModalId(ann.id)}
                onNavigateToBuilding={handleOpenBuildingDetail}
                onBannerExpandedChange={setIsAnnouncementBannerVisible}
                floating
                compact
              />
            </div>
          )}
        </div>
      )}

      {/* ================= LAYER 2: DESKTOP FLOATING SIDE CARD (Apple / Google Maps style) ================= */}
      {!isNavigating &&
        !effectiveIsPreviewingRoute &&
        panelView !== "none" &&
        isDesktopViewport === true && (
        <aside className="hidden md:flex fixed top-[72px] left-4 bottom-4 z-[500] w-[380px] flex-col pointer-events-none">
          <div className="pointer-events-auto rounded-[20px] bg-white/58 backdrop-blur-lg backdrop-saturate-150 border border-white/80 ring-1 ring-[#A8B9B0]/45 shadow-[0_12px_32px_rgba(15,23,42,0.14)] flex flex-col max-h-full overflow-hidden">
            {/* Clean Floating Card Header (omitted in "detail" view because BuildingDetailView has Google Maps edge-to-edge hero image with floating Back/Close buttons) */}
            {panelView !== "detail" && (
              <div className="shrink-0 px-4 py-3 border-b border-white/55 bg-white/40 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {panelView === "route" && (
                    <button
                      type="button"
                      onClick={() => setPanelView("buildings")}
                      title={t("กลับไปรายชื่ออาคาร", "Back to buildings list")}
                      aria-label={t("กลับไปรายชื่ออาคาร", "Back to buildings list")}
                      className="w-7 h-7 rounded-full hover:bg-white/70 text-[#2D3B37] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  )}
                  <h2 className="font-heading text-lg font-bold text-[#1A2421] truncate">
                    {activePanelTitle}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleClosePanel}
                  aria-label={t("ปิดแผงข้อมูล", "Close panel")}
                  title={t("ปิด", "Close")}
                  className="w-7 h-7 rounded-full hover:bg-white/70 text-[#52635D] hover:text-[#1A2421] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Fixed Sub-Header for Category Filter Tabs on Desktop */}
            {panelView === "buildings" && (
              <div className="shrink-0 px-3.5 py-2.5 border-b border-white/55 bg-white/30">
                {buildingCategoryTabs}
              </div>
            )}

            {/* Scrollable Panel Body */}
            <div
              data-panel-scroll-container="true"
              className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${panelView === "detail" ? "p-0" : "p-3.5"
                }`}
            >
              {activePanelBody}
            </div>
          </div>
        </aside>
      )}

      {/* ================= LAYER 3: MOBILE 3-DETENT DRAGGABLE BOTTOM SHEET ================= */}
      {!isNavigating &&
        !effectiveIsPreviewingRoute &&
        isDesktopViewport !== true && (
        <MobileBottomSheet
          detent={sheetDetent}
          onChangeDetent={(next) => {
            setSheetDetent(next);
            if (next !== "peek" && panelView === "none") {
              setPanelView("buildings");
            }
          }}
          peekHeightPx={mobileBottomSheetPeekPx}
          topClearancePx={122}
          noBodyPadding={panelView === "detail"}
          headerContent={mobileSheetHeader}
          stickySubHeader={
            panelView === "buildings" || panelView === "none"
              ? buildingCategoryTabs
              : undefined
          }
        >
          {isDesktopViewport === false ? activePanelBody : null}
        </MobileBottomSheet>
      )}

      {/* Slide-Over Left Navigation Menu Drawer */}
      <HospitalMenuDrawer
        open={menuDrawerOpen}
        activeAnnouncementsCount={activeAnnouncementsCount}
        onClose={() => setMenuDrawerOpen(false)}
        onOpenBuildings={() => {
          setActiveQuickMenu(null);
          setActiveChipId(null);
          setSearchInput("");
          setAppliedQuery("");
          setActiveFilter("all");
          setPanelView("buildings");
          setSheetDetent("half");
        }}
        onOpenServices={() => {
          setActiveQuickMenu(null);
          setActiveChipId(null);
          setPanelView("services");
          setSheetDetent("half");
        }}
        onOpenAnnouncements={() => {
          setActiveQuickMenu(null);
          setActiveChipId(null);
          setPanelView("none");
          setSheetDetent("peek");
          setAnnouncementsReopenSignal((n) => n + 1);
          if (activeAnnouncements.length > 0) {
            setActiveAnnouncementModalId(activeAnnouncements[0].id);
          }
        }}
        onOpenColorLegend={() => {
          setSheetDetent("peek");
          setOpenLegendTrigger((n) => n + 1);
        }}
        onOpenFeedback={() => {
          setFeedbackModalOpen(true);
        }}
      />

      {/* Anonymous PDPA-Safe User Feedback & Issue Report Modal */}
      <FeedbackModal
        open={feedbackModalOpen}
        onClose={() => setFeedbackModalOpen(false)}
      />

      {/* Full Announcement Reader Modal + Zoomable Lightbox */}
      <AnnouncementDetailModal
        announcements={activeAnnouncements}
        activeAnnouncementId={activeAnnouncementModalId}
        buildings={mapBuildings}
        onClose={() => setActiveAnnouncementModalId(null)}
        onSelectAnnouncementId={(id) => setActiveAnnouncementModalId(id)}
        onNavigateToBuilding={(bldg) => {
          setActiveAnnouncementModalId(null);
          handleOpenBuildingDetail(bldg);
        }}
      />

      {/* Hidden Field-Testing Diagnostic Overlays (?debugFps=1 and/or ?debugGps=1 stacked cleanly without overlap) */}
      {(debugFpsEnabled || debugGpsEnabled) && (
        <div className="fixed bottom-4 left-3 z-[700] flex flex-col items-start gap-2 pointer-events-none max-w-[calc(100vw-24px)]">
          {debugFpsEnabled && (
            <div className="pointer-events-auto inline-flex items-center gap-2.5 rounded-xl bg-slate-950/94 md:bg-slate-950/90 md:backdrop-blur-md border border-white/15 text-slate-100 px-3 py-1.5 shadow-xl font-mono text-[11px] tabular-nums">
              <span className="font-semibold text-teal-300 tracking-wide">
                PERF
              </span>
              <span>
                <span className="text-slate-400">FPS: </span>
                <span
                  className={
                    debugFpsStats.fps >= 50
                      ? "text-emerald-300 font-semibold"
                      : debugFpsStats.fps >= 30
                        ? "text-amber-300 font-semibold"
                        : "text-rose-300 font-semibold"
                  }
                >
                  {debugFpsStats.fps}
                </span>
              </span>
              <span className="text-white/20">|</span>
              <span>
                <span className="text-slate-400">FRAME: </span>
                <span>{debugFpsStats.avgFrameMs.toFixed(1)}ms</span>
              </span>
            </div>
          )}

          {debugGpsEnabled && (() => {
            const effectiveReason = mockGpsEnabled
              ? "mock_active"
              : gpsDebugInfo.reason;
            const rawPt = gpsDebugInfo.rawCoords;
            const dispPt = showUserMarker ? displayOriginCoords : null;
            const rawToDispM =
              rawPt && dispPt
                ? calculateDistanceMeters(rawPt[0], rawPt[1], dispPt[0], dispPt[1])
                : null;
            const ageSec = gpsDebugInfo.rawTimestamp
              ? Math.max(0, Math.round((debugNowMs - gpsDebugInfo.rawTimestamp) / 1000))
              : null;
            return (
              <div className="w-[300px] max-w-full rounded-xl bg-slate-950/94 md:bg-slate-950/90 md:backdrop-blur-md border border-white/15 text-slate-100 px-3 py-2.5 shadow-xl font-mono text-[11px] leading-relaxed pointer-events-auto">
                <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-white/10">
                  <span className="font-semibold text-teal-300 tracking-wide">
                    GPS DIAGNOSTIC
                  </span>
                  <span className="text-[10px] text-slate-400">
                    status={gpsStatus} · marker={showUserMarker ? "ON" : "OFF"}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center flex-wrap gap-1.5 pb-1 mb-1 border-b border-white/10">
                    <span
                      className={
                        !mockGpsEnabled && routeLockState === "ON_PATH_LOCKED"
                          ? "px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold"
                          : "px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold"
                      }
                    >
                      {!mockGpsEnabled && routeLockState === "ON_PATH_LOCKED"
                        ? "ON_PATH_LOCKED"
                        : "OFF_PATH"}
                    </span>
                    <span>
                      s=
                      {displayProgressS !== null
                        ? `${Math.round(displayProgressS)}m`
                        : gpsDebugInfo.progressS !== null
                          ? `${Math.round(gpsDebugInfo.progressS)}m`
                          : "n/a"}
                    </span>
                    <span className="text-white/25">·</span>
                    <span>
                      acc=
                      {gpsDebugInfo.rawAccuracy !== null
                        ? `${gpsDebugInfo.rawAccuracy}m`
                        : "n/a"}
                    </span>
                    <span className="text-white/25">·</span>
                    <span>
                      crossTrack=
                      {(gpsDebugInfo.offPathM || snapResult.distanceFromPathMeters).toFixed(1)}m
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400">RAW: </span>
                    {rawPt
                      ? `${rawPt[0].toFixed(6)}, ${rawPt[1].toFixed(6)}`
                      : "none"}
                  </div>
                  <div>
                    <span className="text-slate-400">ACC: </span>
                    {gpsDebugInfo.rawAccuracy !== null
                      ? `±${gpsDebugInfo.rawAccuracy}m`
                      : "n/a"}{" "}
                    <span className="text-slate-400">AGE: </span>
                    {ageSec !== null ? `${ageSec}s` : "n/a"}
                  </div>
                  <div>
                    <span className="text-slate-400">DSP: </span>
                    {dispPt
                      ? `${dispPt[0].toFixed(6)}, ${dispPt[1].toFixed(6)}`
                      : "hidden (no fix)"}
                  </div>
                  <div>
                    <span className="text-slate-400">TIER: </span>
                    <span
                      className={
                        gpsDebugInfo.tier === "good"
                          ? "text-emerald-300"
                          : gpsDebugInfo.tier === "medium"
                            ? "text-amber-300"
                            : "text-rose-300"
                      }
                    >
                      {gpsDebugInfo.tier}
                    </span>{" "}
                    <span className="text-slate-400">SNAP: </span>
                    {snapResult.isSnapped || gpsDebugInfo.snapped ? "yes" : "no"}
                  </div>
                  <div>
                    <span className="text-slate-400">REASON: </span>
                    <span className="text-sky-300">{effectiveReason}</span>
                  </div>
                  <div>
                    <span className="text-slate-400">RAW→DSP: </span>
                    {rawToDispM !== null ? `${rawToDispM.toFixed(1)}m` : "n/a"}
                  </div>
                  <div>
                    <span className="text-slate-400">PDR: </span>
                    <span
                      className={
                        pdrDebugInfo.status === "active"
                          ? "text-emerald-300"
                          : pdrDebugInfo.status === "denied"
                            ? "text-rose-300"
                            : "text-slate-300"
                      }
                    >
                      {pdrDebugInfo.status}
                    </span>
                    {" · "}
                    <span>steps={pdrDebugInfo.stepCount}</span>
                    {" · "}
                    <span>{pdrDebugInfo.isWalking ? "walk" : "still"}</span>
                    {" · "}
                    <span
                      className={
                        pdrDebugInfo.gatedByHeading
                          ? "text-amber-300 font-semibold"
                          : "text-slate-300"
                      }
                    >
                      gated={pdrDebugInfo.gatedByHeading ? "YES" : "NO"}
                    </span>
                    {pdrDebugInfo.offsetM > 0.05 && (
                      <span>{` · +${pdrDebugInfo.offsetM.toFixed(1)}m`}</span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-400">COMPASS: </span>
                    <span
                      className={
                        compassPermissionState === "granted"
                          ? "text-emerald-300"
                          : compassPermissionState === "denied"
                            ? "text-rose-300"
                            : "text-amber-300"
                      }
                    >
                      {compassPermissionState}
                    </span>
                    {" · "}
                    <span>src={compassDebugInfo.source}</span>
                    {" · "}
                    <span>
                      raw=
                      {compassDebugInfo.rawDeg !== null
                        ? `${Math.round(compassDebugInfo.rawDeg)}°`
                        : "n/a"}
                    </span>
                    {" · "}
                    <span>
                      sm=
                      {compassDebugInfo.smoothDeg !== null
                        ? `${Math.round(compassDebugInfo.smoothDeg)}°`
                        : "n/a"}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Accessible Arrival Indoor Floor Guide Sheet (Both Real GPS Navigation & 3D Guided Tour) */}
      {showArrivalModal && targetBuilding && (
        <ArrivalModal
          building={routeData?.target_building ?? targetBuilding}
          categories={categories}
          distanceMeters={
            arrivedDistanceMeters ??
            Math.min(
              ARRIVAL_THRESHOLD_METERS,
              Math.max(0, distanceToTargetMeters ?? 0)
            )
          }
          mode={isGuidedTourMode ? "tour" : "navigation"}
          selectedTargetDepartment={selectedTargetDepartment}
          onSelectDepartment={handleSelectTargetDepartmentFromRoute}
          onMinimize={handleMinimizeArrivalModal}
          onFinishNavigation={handleAcknowledgeArrival}
          onSearchAnother={() => {
            handleAcknowledgeArrival();
            setPanelView("buildings");
            setSheetDetent("half");
          }}
          onSwitchToRealNavigation={
            isGuidedTourMode ? handleSwitchToRealNavigation : undefined
          }
          onReplayTour={isGuidedTourMode ? handleTourReplay : undefined}
        />
      )}
    </div>
  );
}
