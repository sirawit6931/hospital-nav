"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  Headphones,
  Loader2,
  Navigation,
  QrCode,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  api,
  extractApiError,
  type Announcement,
  type Category,
  type MapNode,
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
  computeCompassHeadingFromOrientation,
  interpolateAlongPolyline,
  smoothPathWithFillets,
  snapToPolyline,
  type FilterCategoryId,
  type FilterChipOption,
} from "@/lib/hospital";
import type { MapViewMode } from "@/lib/hospital3d";
import {
  buildActiveNavigationSteps,
  computeRouteProgress,
  speakNavigation,
  stopThaiNavigationSpeech,
} from "@/lib/navigation";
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
  translateCategoryLabel,
  translateText,
} from "@/lib/hospitalTranslations";
import AnnouncementBanner from "@/components/AnnouncementBanner";
import BuildingCard from "@/components/BuildingCard";
import BuildingDetailView from "@/components/BuildingDetailView";
import RoutePanel from "@/components/RoutePanel";
import ServiceDirectory from "@/components/ServiceDirectory";
import ArrivalModal from "@/components/ArrivalModal";
import FloatingSearchOverlay, {
  type QuickPoiChip,
} from "@/components/FloatingSearchOverlay";
import MobileBottomSheet, {
  type SheetDetent,
} from "@/components/MobileBottomSheet";
import type { Public3DMapLiveController } from "@/components/maps/Public3DMap";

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
const REROUTE_OFF_PATH_METERS = 22;
const REROUTE_MIN_MOVE_METERS = 8;
const ARRIVAL_THRESHOLD_METERS = 15;
const REROUTE_COOLDOWN_MS = 5000;

export default function HomePage() {
  return (
    <LanguageProvider>
      <HomePageContent />
    </LanguageProvider>
  );
}

function HomePageContent() {
  const { lang, t, requestTranslations } = useLanguage();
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
  const [activeQuickMenu, setActiveQuickMenu] =
    useState<QuickMenuButton | null>(null);
  const [qrOriginNode, setQrOriginNode] = useState<MapNode | null>(null);
  const [qrBannerDismissed, setQrBannerDismissed] = useState(false);
  const [previewVersionId, setPreviewVersionId] = useState<number | null>(null);
  const hasQrStartNodeRef = useRef<boolean>(false);
  const previewVersionIdRef = useRef<number | null>(null);

  const [gpsStatus, setGpsStatus] = useState<
    "idle" | "locating" | "ready" | "fallback"
  >("idle");
  const [userGpsCoords, setUserGpsCoords] =
    useState<[number, number]>(HOSPITAL_CENTER);
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [userHeadingDeg, setUserHeadingDeg] = useState<number>(0);
  const [followUser, setFollowUser] = useState<boolean>(false);
  const [headingUpMode, setHeadingUpMode] = useState<boolean>(false);
  const [locateTrigger, setLocateTrigger] = useState<number>(0);
  const [compassPermissionVersion, setCompassPermissionVersion] = useState<number>(0);
  const hasAbsoluteCompassRef = useRef<boolean>(false);
  const lastCompassAtRef = useRef<number>(0);
  const hasInitialGpsFixRef = useRef<boolean>(false);
  const lastGoodAccuracyRef = useRef<number>(999);
  const prevMovementCoordsRef = useRef<[number, number]>(HOSPITAL_CENTER);

  const [originMode, setOriginMode] = useState<"gps" | "building">("gps");
  const [originBuildingId, setOriginBuildingId] = useState<number | null>(null);
  const [targetBuilding, setTargetBuilding] = useState<MapNode | null>(null);
  const [focusedNode, setFocusedNode] = useState<MapNode | null>(null);

  const [routeData, setRouteData] = useState<RouteResponse | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [isAutoRerouting, setIsAutoRerouting] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  // Mock GPS & Walk Simulator state
  const [mockGpsEnabled, setMockGpsEnabled] = useState(false);
  const [isMockWalking, setIsMockWalking] = useState(false);
  const [mockWalkProgress, setMockWalkProgress] = useState(0);

  // Active Turn-by-Turn Navigation Mode (Google Maps style) + Separate Guided 3D Tour Mode
  const [isNavigating, setIsNavigating] = useState(false);
  const [isGuidedTourMode, setIsGuidedTourMode] = useState(false);
  const [tourSpeed, setTourSpeed] = useState<1 | 2 | 3>(1);
  const [isPreviewingRoute, setIsPreviewingRoute] = useState(false);
  const [landmarks, setLandmarks] = useState<NavigationLandmark[]>([]);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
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

  useEffect(() => {
    let active = true;
    loadNavigationLandmarks().then((list) => {
      if (active) setLandmarks(list);
    });
    return () => {
      active = false;
    };
  }, []);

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

  useEffect(() => {
    isNavigatingRef.current = isNavigating;
  }, [isNavigating]);

  useEffect(() => {
    isSimulatingWalkRef.current = isSimulatingWalk;
  }, [isSimulatingWalk]);

  useEffect(() => {
    followUserRef.current = followUser;
  }, [followUser]);

  // Arrival Detection Modal state
  const [showArrivalModal, setShowArrivalModal] = useState(false);
  const [hasArrivedCurrentTarget, setHasArrivedCurrentTarget] = useState(false);
  const dismissedArrivalKeyRef = useRef<string | null>(null);

  // Auto-reroute cooldown & AbortController to cancel stale /api/route requests on rapid building switches
  const lastRerouteAtRef = useRef<number>(0);
  const lastRerouteOriginRef = useRef<[number, number] | null>(null);
  const routeAbortControllerRef = useRef<AbortController | null>(null);

  // Mobile 3-detent iOS-style Bottom Sheet state ("peek" | "half" | "full")
  const [sheetDetent, setSheetDetent] = useState<SheetDetent>("peek");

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

  // 1. Snap to Path calculation (snaps within 10m of active Polyline; exposes closestPointOnPath for Off-Path Dashed Connector)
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
    return snapToPolyline(
      rawOriginCoords,
      routeData.path,
      SNAP_THRESHOLD_METERS
    );
  }, [rawOriginCoords, routeData]);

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
    [routeData, lang, landmarks]
  );

  const navStepsRef = useRef(navSteps);
  useEffect(() => {
    navStepsRef.current = navSteps;
  }, [navSteps]);

  const navProgress = useMemo(() => {
    if (!routeData?.path || routeData.path.length === 0 || navSteps.length === 0) {
      return null;
    }
    return computeRouteProgress(
      rawOriginCoords,
      routeData.path,
      navSteps,
      ARRIVAL_THRESHOLD_METERS
    );
  }, [rawOriginCoords, routeData, navSteps]);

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

  // 2. Real-time distance to destination building
  const distanceToTargetMeters = useMemo(() => {
    if (!targetBuilding) return null;
    return calculateDistanceMeters(
      displayOriginCoords[0],
      displayOriginCoords[1],
      targetBuilding.lat,
      targetBuilding.lng
    );
  }, [displayOriginCoords, targetBuilding]);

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
  }, [mockGpsEnabled, originMode, originBuilding, gpsStatus, lang, t]);

  const fetchBuildings = useCallback(async (queryText: string) => {
    setIsLoadingBuildings(true);
    setBuildingsError(null);
    try {
      const params: Record<string, string | number> = {};
      if (queryText) params.q = queryText;
      if (previewVersionIdRef.current) {
        params.preview_version_id = previewVersionIdRef.current;
      }
      const res = await api.get<MapNode[]>("/api/buildings", {
        params: Object.keys(params).length > 0 ? params : undefined,
      });
      const list = Array.isArray(res.data) ? res.data : [];
      setBuildings(list);
      if (!queryText) {
        setAllBuildings(list);
      }
    } catch (err) {
      setBuildingsError(
        extractApiError(
          err,
          langRef.current === "en"
            ? "Unable to load buildings at this time"
            : "ไม่สามารถดึงรายชื่ออาคารได้ในขณะนี้"
        )
      );
    } finally {
      setIsLoadingBuildings(false);
    }
  }, []);

  const fetchPublicMetadata = useCallback(async () => {
    setIsLoadingServices(true);
    setServicesError(null);
    const [catResult, spResult, annResult, qmResult] = await Promise.allSettled([
      api.get<Category[]>("/api/categories"),
      api.get<ServicePoint[]>("/api/service-points"),
      api.get<Announcement[]>("/api/announcements"),
      api.get<QuickMenuButton[]>("/api/quick-menus"),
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
  }, []);

  const applyLiveGpsPosition = useCallback((pos: GeolocationPosition) => {
    // Do not let live GPS teleport the 3D avatar during Guided 3D Tour
    if (isGuidedTourModeRef.current) {
      return;
    }

    const rawLat = pos.coords.latitude;
    const rawLng = pos.coords.longitude;
    const accuracy =
      typeof pos.coords.accuracy === "number" && !Number.isNaN(pos.coords.accuracy)
        ? pos.coords.accuracy
        : 25;

    setGpsAccuracyMeters(Math.round(accuracy));
    setGpsStatus("ready");

    // Reject sudden noisy indoor GPS outliers (> 65m) once we already have an accurate lock
    if (
      hasInitialGpsFixRef.current &&
      accuracy > 65 &&
      lastGoodAccuracyRef.current <= 30
    ) {
      return;
    }

    if (accuracy < lastGoodAccuracyRef.current) {
      lastGoodAccuracyRef.current = accuracy;
    }

    const prevCoords = liveCoordsRef.current;
    let nextCoords: [number, number];
    let jumpMeters = 0;

    if (!hasInitialGpsFixRef.current) {
      hasInitialGpsFixRef.current = true;
      prevMovementCoordsRef.current = [rawLat, rawLng];
      nextCoords = [rawLat, rawLng];
      jumpMeters = 999;
    } else {
      jumpMeters = calculateDistanceMeters(
        prevCoords[0],
        prevCoords[1],
        rawLat,
        rawLng
      );
      // Adaptive smoothing: suppress standing-still jitter while staying instant when walking
      let alpha = 1;
      if (jumpMeters < 1.2 && accuracy > 8) {
        alpha = 0.25;
      } else if (jumpMeters < 8) {
        alpha = 0.65;
      }
      nextCoords = [
        prevCoords[0] + (rawLat - prevCoords[0]) * alpha,
        prevCoords[1] + (rawLng - prevCoords[1]) * alpha,
      ];
    }

    liveCoordsRef.current = nextCoords;

    // Use GPS course heading as fallback when walking (>= 0.5 m/s) and no live compass signal
    const hasFreshCompass =
      hasAbsoluteCompassRef.current &&
      Date.now() - lastCompassAtRef.current < 4000;
    const speed = typeof pos.coords.speed === "number" ? pos.coords.speed : 0;
    let nextHeading = liveHeadingRef.current;
    let headingChanged = false;
    if (
      !hasFreshCompass &&
      typeof pos.coords.heading === "number" &&
      !Number.isNaN(pos.coords.heading) &&
      pos.coords.heading >= 0 &&
      (speed >= 0.5 || pos.coords.speed === null)
    ) {
      const gpsHeading = ((pos.coords.heading % 360) + 360) % 360;
      const diff = ((gpsHeading - nextHeading + 540) % 360) - 180;
      nextHeading = ((nextHeading + diff * 0.45) % 360 + 360) % 360;
      liveHeadingRef.current = nextHeading;
      headingChanged = true;
    }

    if (isNavigatingRef.current) {
      // Update MapLibre marker & camera imperatively with zero React overhead
      mapControllerRef.current?.updateLivePose(nextCoords, nextHeading, {
        followCamera: followUserRef.current,
        useJumpTo: false,
      });
      // Throttle React UI state updates (ETA / remaining meters / turns) to >= 1m change or >= 300ms
      const now = performance.now();
      if (jumpMeters >= 1 || now - lastNavGpsCommitAtRef.current >= 300) {
        lastNavGpsCommitAtRef.current = now;
        setUserGpsCoords(nextCoords);
        if (headingChanged) {
          setUserHeadingDeg(nextHeading);
        }
      }
      return;
    }

    setUserGpsCoords(nextCoords);
    if (headingChanged) {
      setUserHeadingDeg(nextHeading);
    }
  }, []);

  const requestCompassPermission = useCallback(() => {
    if (typeof window === "undefined") return;
    const DeviceOrientationWithPermission = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & {
        requestPermission?: () => Promise<"granted" | "denied">;
      })
      | undefined;
    if (typeof DeviceOrientationWithPermission?.requestPermission === "function") {
      DeviceOrientationWithPermission.requestPermission()
        .then((res) => {
          if (res === "granted") {
            setCompassPermissionVersion((v) => v + 1);
          }
        })
        .catch(() => {
          // Ignore if declined or not triggered from user gesture
        });
    }
  }, []);

  const acquireGpsLocation = useCallback(
    (fromUserGesture = false) => {
      if (typeof window === "undefined") return;

      if (fromUserGesture) {
        requestCompassPermission();
        setFollowUser(true);
        setLocateTrigger((n) => n + 1);
      }

      if (!navigator.geolocation) {
        setGpsStatus("fallback");
        return;
      }
      setMockGpsEnabled(false);
      setIsMockWalking(false);
      if (fromUserGesture || !hasQrStartNodeRef.current) {
        setOriginMode("gps");
        setOriginBuildingId(null);
      }
      if (!hasInitialGpsFixRef.current) {
        setGpsStatus("locating");
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          applyLiveGpsPosition(pos);
          if (fromUserGesture) {
            setLocateTrigger((n) => n + 1);
          }
        },
        () => {
          if (!hasInitialGpsFixRef.current) {
            setGpsStatus("fallback");
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        }
      );
    },
    [applyLiveGpsPosition, requestCompassPermission]
  );

  const handleLocateMeClick = useCallback(() => {
    acquireGpsLocation(true);
  }, [acquireGpsLocation]);

  const handleToggleHeadingUp = useCallback(() => {
    requestCompassPermission();
    setHeadingUpMode((prev) => {
      const next = !prev;
      if (next) {
        setFollowUser(true);
      }
      return next;
    });
  }, [requestCompassPermission]);

  useEffect(() => {
    // Check QR Code deep-link (?start_node=ID or ?from=ID), Share deep-link (?to=ID), & Admin Draft Preview
    let qrNodeId: number | null = null;
    let sharedTargetId: number | null = null;
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const previewParam = params.get("preview_version_id");
      if (previewParam) {
        const parsedPreview = Number(previewParam);
        if (Number.isInteger(parsedPreview) && parsedPreview > 0) {
          previewVersionIdRef.current = parsedPreview;
          setPreviewVersionId(parsedPreview);
        }
      }
      const startParam = params.get("start_node") || params.get("from");
      if (startParam) {
        const parsed = Number(startParam);
        if (Number.isInteger(parsed) && parsed > 0) {
          qrNodeId = parsed;
          hasQrStartNodeRef.current = true;
        }
      }
      const toParam = params.get("to");
      if (toParam) {
        const parsedTo = Number(toParam);
        if (Number.isInteger(parsedTo) && parsedTo > 0) {
          sharedTargetId = parsedTo;
        }
      }
    }

    fetchBuildings("");
    fetchPublicMetadata();
    acquireGpsLocation(false);

    if (qrNodeId !== null) {
      api
        .get<MapNode>(`/api/nodes/${qrNodeId}`)
        .then((res) => {
          const node = res.data;
          if (node && node.id) {
            setQrOriginNode(node);
            setQrBannerDismissed(false);
            setOriginMode("building");
            setOriginBuildingId(node.id);
            setFocusedNode(node);
          }
        })
        .catch(() => {
          hasQrStartNodeRef.current = false;
        });
    }

    if (sharedTargetId !== null) {
      api
        .get<MapNode>(`/api/nodes/${sharedTargetId}`)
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
  }, [fetchBuildings, fetchPublicMetadata, acquireGpsLocation]);

  // Auto-translate admin-added DB content in both directions (TH -> EN when in EN mode, EN -> TH when in TH mode)
  useEffect(() => {
    const toTranslate: (string | null | undefined)[] = [];

    for (const ann of announcements) {
      if (lang === "th" || !ann.title_en) toTranslate.push(ann.title);
      if (lang === "th" || !ann.message_en) toTranslate.push(ann.message);
    }

    const bList = allBuildings.length > 0 ? allBuildings : buildings;
    for (const b of bList) {
      if (lang === "th" || !b.name_en) toTranslate.push(b.name);
      if (b.badge_label) toTranslate.push(b.badge_label);
      if (b.indoor_guide) {
        for (const line of b.indoor_guide.split(/\n/)) {
          if (line.trim()) toTranslate.push(line);
        }
      }
      for (const d of b.departments || []) {
        if (lang === "th" || !d.name_en) toTranslate.push(d.name);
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

  // Continuous Real-Time GPS Watch whenever in live GPS mode (paused during Mock GPS or Simulate Walk)
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !navigator.geolocation ||
      originMode !== "gps" ||
      mockGpsEnabled ||
      isSimulatingWalk
    ) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        applyLiveGpsPosition(pos);
      },
      () => {
        // Keep last known position gracefully on temporary GPS hiccup
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [originMode, mockGpsEnabled, applyLiveGpsPosition]);

  // Real-time True-North Tilt-Compensated Compass (Android deviceorientationabsolute + iOS webkitCompassHeading)
  useEffect(() => {
    if (typeof window === "undefined" || mockGpsEnabled) return;

    const applyCompassReading = (heading: number) => {
      if (isSimulatingWalkRef.current) return;
      hasAbsoluteCompassRef.current = true;
      lastCompassAtRef.current = Date.now();
      const normalized = ((heading % 360) + 360) % 360;

      const prev = liveHeadingRef.current;
      const diff = ((normalized - prev + 540) % 360) - 180;
      if (Math.abs(diff) < 1.2) return;
      const smoothed = ((prev + diff * 0.32) % 360 + 360) % 360;
      liveHeadingRef.current = smoothed;

      if (isNavigatingRef.current) {
        // Imperatively rotate marker & camera without triggering React re-render storm
        mapControllerRef.current?.updateLivePose(
          liveCoordsRef.current,
          smoothed,
          { followCamera: followUserRef.current, useJumpTo: false }
        );
        const now = performance.now();
        if (now - lastCompassStateAtRef.current >= 300) {
          lastCompassStateAtRef.current = now;
          setUserHeadingDeg(smoothed);
        }
        return;
      }

      const now = performance.now();
      if (now - lastCompassStateAtRef.current >= 100) {
        lastCompassStateAtRef.current = now;
        setUserHeadingDeg(smoothed);
      }
    };

    const handleAbsoluteOrientation = (ev: DeviceOrientationEvent) => {
      const heading = computeCompassHeadingFromOrientation(ev);
      if (heading !== null) {
        applyCompassReading(heading);
      }
    };

    const handleStandardOrientation = (ev: DeviceOrientationEvent) => {
      // Only accept iOS webkitCompassHeading or events explicitly marked absolute === true.
      // Never accept non-absolute Android deviceorientation (its 0 deg is NOT North!).
      const heading = computeCompassHeadingFromOrientation(ev);
      if (heading !== null) {
        applyCompassReading(heading);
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
      // Cancel any in-flight /api/route request immediately so rapid building clicks never race
      if (routeAbortControllerRef.current) {
        routeAbortControllerRef.current.abort();
      }
      const controller = new AbortController();
      routeAbortControllerRef.current = controller;

      if (options?.isAutoReroute) {
        setIsAutoRerouting(true);
      } else {
        setIsLoadingRoute(true);
      }
      setRouteError(null);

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
        });
        if (controller.signal.aborted) return;
        setRouteData(res.data);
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
        if (!options?.isAutoReroute) {
          setRouteData(null);
        }
        setRouteError(
          extractApiError(
            err,
            langRef.current === "en"
              ? "Unable to find a walking route to the destination building at this time"
              : "ไม่สามารถค้นหาเส้นทางเดินไปยังอาคารปลายทางได้ในขณะนี้"
          )
        );
      } finally {
        if (routeAbortControllerRef.current === controller) {
          routeAbortControllerRef.current = null;
          setIsLoadingRoute(false);
          setIsAutoRerouting(false);
        }
      }
    },
    []
  );

  // Trigger initial route calculation when target or building-origin selection changes
  useEffect(() => {
    if (!targetBuilding) return;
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

  // Auto-Reroute when drifting > 22m off the active route AND user moved >= 8m since last reroute
  // (stationary off-path users see a steady dashed connector to the closest snapped edge without spamming /api/route)
  useEffect(() => {
    if (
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

  // Real-time Arrival Detection (< 15 meters from destination building)
  useEffect(() => {
    if (!targetBuilding || distanceToTargetMeters === null) {
      setHasArrivedCurrentTarget(false);
      return;
    }

    const arrivalKey = `${targetBuilding.id}`;
    if (distanceToTargetMeters < ARRIVAL_THRESHOLD_METERS) {
      setHasArrivedCurrentTarget(true);
      setIsMockWalking(false);
      setIsSimulatingWalk(false);
      // In Guided 3D Tour mode, show the Replay / Start Real Navigation bar instead of the real ArrivalModal
      if (!isGuidedTourMode && dismissedArrivalKeyRef.current !== arrivalKey) {
        setShowArrivalModal(true);
      }
    } else {
      setHasArrivedCurrentTarget(false);
      // Allow modal to show again if user walks away (> 25m) and returns
      if (distanceToTargetMeters > 25 && dismissedArrivalKeyRef.current === arrivalKey) {
        dismissedArrivalKeyRef.current = null;
      }
    }
  }, [distanceToTargetMeters, targetBuilding, isGuidedTourMode]);

  // Mock GPS Auto-Walk Playback along active Polyline
  useEffect(() => {
    if (!mockGpsEnabled || !isMockWalking || !routeData?.path || routeData.path.length < 2) {
      return;
    }

    const timer = setInterval(() => {
      setMockWalkProgress((prev) => {
        const next = Math.min(100, prev + 4);
        const nextCoord = interpolateAlongPolyline(routeData.path, next / 100);
        if (nextCoord) {
          setUserGpsCoords(nextCoord);
        }
        if (next >= 100) {
          setIsMockWalking(false);
        }
        return next;
      });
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
        if (st.direction === "left" || st.direction === "right") {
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
  }, [isNavigating, isSimulatingWalk, routeData]);

  // Active Navigation / Guided Tour Voice Guidance (auto-suppressed at 3x tour speed; cancels prior speech before speaking)
  useEffect(() => {
    if (
      !isNavigating ||
      !voiceEnabled ||
      (isGuidedTourMode && tourSpeed === 3) ||
      !navProgress ||
      !routeData
    ) {
      return;
    }

    const routeKey = `${routeData.target_building.id}-${routeData.path.length}-${Math.round(
      routeData.total_distance_m
    )}-${lang}`;
    const targetDisplayName = getBuildingName(routeData.target_building, lang);

    if (navProgress.hasArrived) {
      const arriveKey = `${routeKey}-arrive`;
      if (!spokenKeysRef.current.has(arriveKey)) {
        spokenKeysRef.current.add(arriveKey);
        speakNavigation(
          lang === "en"
            ? `You have arrived at ${targetDisplayName}`
            : `ถึงจุดหมายแล้ว ${targetDisplayName}`,
          voiceEnabled,
          lang
        );
      }
      return;
    }

    if (
      navProgress.nextStep &&
      navProgress.nextStep.direction !== "arrive" &&
      navProgress.distanceToNextTurnM <= 15
    ) {
      const turnKey = `${routeKey}-turn-${navProgress.nextStep.index}`;
      if (!spokenKeysRef.current.has(turnKey)) {
        spokenKeysRef.current.add(turnKey);
        const distSpeech =
          navProgress.distanceToNextTurnM <= 3
            ? ""
            : lang === "en"
              ? `In ${navProgress.distanceToNextTurnM} meters, `
              : `อีก ${navProgress.distanceToNextTurnM} เมตร `;
        speakNavigation(
          `${distSpeech}${navProgress.nextStep.instruction}`,
          voiceEnabled,
          lang
        );
      }
    }
  }, [isNavigating, isGuidedTourMode, tourSpeed, voiceEnabled, navProgress, routeData, lang]);

  // Cleanup voice synthesis on unmount
  useEffect(() => {
    return () => {
      stopThaiNavigationSpeech();
    };
  }, []);

  const beginActiveNavigation = useCallback(() => {
    setIsPreviewingRoute(false);
    setIsGuidedTourMode(false);
    setIsSimulatingWalk(false);
    if (!routeData || !targetBuilding) return;

    setFollowUser(true);
    setHeadingUpMode(true);
    setIsNavigating(true);

    const firstInstruction =
      navSteps[0]?.instruction ||
      t("เดินตรงไปตามเส้นทาง", "Continue straight along the route");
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
  }, [routeData, targetBuilding, navSteps, voiceEnabled, lang, t]);

  // Primary "Start Navigation" — enters Real GPS Navigation immediately (directional arrow, clean HUD)
  const handleStartNavigation = useCallback(() => {
    if (!routeData || !targetBuilding) return;
    requestCompassPermission();
    dismissedArrivalKeyRef.current = null;
    setShowArrivalModal(false);
    setHasArrivedCurrentTarget(false);
    setIsPreviewingRoute(false);
    setIsGuidedTourMode(false);
    setIsMockWalking(false);
    setIsSimulatingWalk(false);
    setMockGpsEnabled(false);
    spokenKeysRef.current.clear();

    // If starting from a chosen building origin, place starting point cleanly at route start
    if (originMode === "building" && routeData.path.length > 0) {
      setOriginMode("gps");
      setOriginBuildingId(null);
      liveCoordsRef.current = routeData.path[0];
      setUserGpsCoords(routeData.path[0]);
    }
    simDistanceRef.current = 0;

    setPanelView("route");
    setSheetDetent("peek");
    setFollowUser(true);
    setHeadingUpMode(true);
    setIsNavigating(true);

    const firstInstruction =
      navSteps[0]?.instruction ||
      t("เดินตรงไปตามเส้นทาง", "Continue straight along the route");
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
  }, [
    routeData,
    targetBuilding,
    originMode,
    navSteps,
    voiceEnabled,
    lang,
    t,
    requestCompassPermission,
  ]);

  // Secondary "3D Guided Tour" — separate walkthrough mode with 3D standing avatar, speed control, and step skipping
  const handleStartGuidedTour = useCallback(() => {
    if (!routeData || !targetBuilding || routeData.path.length < 2) return;
    preTourCoordsRef.current = liveCoordsRef.current;
    dismissedArrivalKeyRef.current = null;
    setShowArrivalModal(false);
    setHasArrivedCurrentTarget(false);
    setIsPreviewingRoute(false);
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
    setOriginMode("gps");
    setOriginBuildingId(null);
    setUserGpsCoords(startPt);
    setUserHeadingDeg(initialBearing);

    setTourSpeed(1);
    setIsGuidedTourMode(true);
    setIsSimulatingWalk(true);
    setPanelView("route");
    setSheetDetent("peek");
    setFollowUser(true);
    setHeadingUpMode(true);
    setIsNavigating(true);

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
  }, [routeData, targetBuilding, navSteps, voiceEnabled, lang, t]);

  const handleSwitchToRealNavigation = useCallback(() => {
    if (!routeData || !targetBuilding) return;
    requestCompassPermission();
    stopThaiNavigationSpeech();
    spokenKeysRef.current.clear();

    const restored = preTourCoordsRef.current;
    preTourCoordsRef.current = null;
    if (restored) {
      liveCoordsRef.current = restored;
      setUserGpsCoords(restored);
    }

    setIsGuidedTourMode(false);
    setIsSimulatingWalk(false);
    setIsPreviewingRoute(false);
    setFollowUser(true);
    setHeadingUpMode(true);
    setIsNavigating(true);

    const firstInstruction =
      navSteps[0]?.instruction ||
      t("เดินตรงไปตามเส้นทาง", "Continue straight along the route");
    const targetDisplayName = getBuildingName(routeData.target_building, lang);
    speakNavigation(
      lang === "en"
        ? `Starting real navigation to ${targetDisplayName}. ${firstInstruction}`
        : `เริ่มนำทางจริงไปยัง ${targetDisplayName} ${firstInstruction}`,
      voiceEnabled,
      lang
    );
  }, [routeData, targetBuilding, navSteps, voiceEnabled, lang, t, requestCompassPermission]);

  const handleChangeTourSpeed = useCallback((nextSpeed: 1 | 2 | 3) => {
    setTourSpeed(nextSpeed);
    if (nextSpeed === 3) {
      stopThaiNavigationSpeech();
    }
  }, []);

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
      }

      if (voiceEnabled && tourSpeedRef.current < 3) {
        speakNavigation(step.instruction, true, lang);
      }
    },
    [routeData, navSteps, voiceEnabled, lang]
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
    spokenKeysRef.current.clear();
    jumpTourToStep(0);
    setIsSimulatingWalk(true);
  }, [jumpTourToStep]);

  const handleEndNavigation = useCallback(() => {
    if (isGuidedTourModeRef.current && preTourCoordsRef.current) {
      const restored = preTourCoordsRef.current;
      preTourCoordsRef.current = null;
      liveCoordsRef.current = restored;
      setUserGpsCoords(restored);
    }
    setIsPreviewingRoute(false);
    setIsGuidedTourMode(false);
    setIsNavigating(false);
    setIsSimulatingWalk(false);
    setFollowUser(false);
    setHeadingUpMode(false);
    stopThaiNavigationSpeech();
  }, []);

  const handleRecenterNavigation = useCallback(() => {
    setFollowUser(true);
    setHeadingUpMode(true);
    setRecenterTrigger((n) => n + 1);
  }, []);

  const handleToggleVoice = useCallback(() => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      if (!next) {
        stopThaiNavigationSpeech();
      }
      return next;
    });
  }, []);

  const navProgressRef = useRef(navProgress);
  useEffect(() => {
    navProgressRef.current = navProgress;
  }, [navProgress]);

  const handleToggleSimulateWalk = useCallback(() => {
    if (!routeData?.path || routeData.path.length < 2) return;
    setIsSimulatingWalk((prev) => {
      const next = !prev;
      if (next) {
        setOriginMode("gps");
        setOriginBuildingId(null);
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
          setShowArrivalModal(false);
          spokenKeysRef.current.clear();
          liveCoordsRef.current = routeData.path[0];
          setUserGpsCoords(routeData.path[0]);
        } else {
          simDistanceRef.current = currM;
        }
      }
      return next;
    });
  }, [routeData]);

  const handleSelectRoute = useCallback((building: MapNode) => {
    dismissedArrivalKeyRef.current = null;
    setShowArrivalModal(false);
    setHasArrivedCurrentTarget(false);
    setIsMockWalking(false);
    setIsSimulatingWalk(false);
    setIsNavigating(false);
    stopThaiNavigationSpeech();
    setMockWalkProgress(0);
    setFocusedNode(null);
    setTargetBuilding(building);
    setActiveChipId(null);
    setPanelView("route");
    setSheetDetent("half");
  }, []);

  const handleNavigateToServiceNode = useCallback(
    async (nodeId: number) => {
      const source = allBuildings.length > 0 ? allBuildings : buildings;
      const existing = source.find((b) => b.id === nodeId);
      if (existing) {
        handleSelectRoute(existing);
        return;
      }
      try {
        const res = await api.get<MapNode>(`/api/nodes/${nodeId}`);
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
    fetchBuildings(trimmed);
  };

  const handleClearSearch = () => {
    setSearchInput("");
    setAppliedQuery("");
    setActiveChipId(null);
    setActiveQuickMenu(null);
    fetchBuildings("");
  };

  const handleSelectSuggestion = (building: MapNode, fillText: string) => {
    setSearchInput(fillText);
    setAppliedQuery(fillText);
    setActiveFilter("all");
    setActiveChipId(null);
    setActiveQuickMenu(null);
    setFocusedNode(building);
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
      setTargetBuilding(null);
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
    if (mode === "building") {
      setIsMockWalking(false);
    }
  };

  const handleSwapOriginAndTarget = () => {
    if (!targetBuilding) return;
    dismissedArrivalKeyRef.current = null;
    setShowArrivalModal(false);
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
    setMockGpsEnabled((prev) => {
      const next = !prev;
      if (next) {
        setOriginMode("gps");
        setOriginBuildingId(null);
      } else {
        setIsMockWalking(false);
      }
      return next;
    });
  }, []);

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
  }, [categories, lang, t]);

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
      const ranked = rankBuildingsByQuery(sourceList, liveQuery).map(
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
  }, [
    allBuildings,
    buildings,
    searchInput,
    activeFilter,
    categories,
    activeQuickMenu,
  ]);

  const qrOriginNotice =
    qrOriginNode &&
      originMode === "building" &&
      originBuildingId === qrOriginNode.id &&
      !qrBannerDismissed ? (
      <div className="mb-3 rounded-2xl bg-teal-50 border border-teal-200 px-3.5 py-2.5 flex items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
            <QrCode className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#0F766E]">
              {t("ตั้งจุดเริ่มต้นจาก QR Code แล้ว", "Starting point set from QR Code")}
            </p>
            <p className="text-xs text-slate-700 truncate">
              {getBuildingName(qrOriginNode, lang)} •{" "}
              {t("เลือกอาคารปลายทางได้เลย", "Choose a destination building")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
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
    ) : null;

  // Category Filter Tabs (pinned in Fixed Sub-Header so scrolling building cards never eats tabs)
  const buildingCategoryTabs = (
    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
      {filterChips.map((chip) => {
        const isActive = !activeQuickMenu && activeFilter === chip.id;
        const totalCount =
          allBuildings.length > 0 ? allBuildings.length : buildings.length;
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
            className={`h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${isActive
              ? "bg-[#0F766E] border-[#0F766E] text-white"
              : "bg-slate-50 border-slate-200/90 text-slate-700 hover:border-teal-300 hover:text-[#0F766E]"
              }`}
          >
            {chip.colorHex && (
              <span
                className="w-2 h-2 rounded-full shrink-0 border border-black/15"
                style={{
                  backgroundColor: isActive ? "#FFFFFF" : chip.colorHex,
                }}
              />
            )}
            <span>
              {chip.label}
              {countSuffix}
            </span>
          </button>
        );
      })}
    </div>
  );

  // Building List Content (cards only — tabs are pinned in Fixed Sub-Header above)
  const searchContent = (
    <div className="space-y-3.5">
      {qrOriginNotice}

      {/* Building Cards List */}
      {isLoadingBuildings ? (
        <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-8 flex flex-col items-center justify-center gap-2 text-slate-500">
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
              className="min-h-[38px] px-3.5 rounded-xl bg-white border border-rose-200 text-xs font-bold text-[#BE123C] cursor-pointer"
            >
              {t("ลองใหม่", "Retry")}
            </button>
          </div>
        </div>
      ) : filteredBuildings.length === 0 ? (
        <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-7 text-center space-y-2">
          <p className="font-heading text-sm font-bold text-slate-800">
            {t(
              "ไม่พบอาคารหรือแผนกที่ค้นหา",
              "No matching buildings or departments found"
            )}
          </p>
          <p className="text-xs text-slate-500">
            {t(
              "ลองล้างคำค้นหาหรือเลือกดูอาคารทั้งหมด",
              "Try clearing your search or view all buildings"
            )}
          </p>
          {(searchInput.trim() || appliedQuery || activeFilter !== "all") && (
            <button
              type="button"
              onClick={() => {
                setActiveFilter("all");
                handleClearSearch();
              }}
              className="mt-2 h-9 px-4 rounded-full bg-teal-50 text-[#0F766E] text-xs font-bold cursor-pointer"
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
    originLabel: effectiveOriginLabel,
    originMode,
    originBuildingId,
    qrOriginNode,
    targetBuilding,
    routeData,
    isLoadingRoute,
    routeError,
    isNavigating,
    onChangeOriginMode: handleChangeOriginMode,
    onSwapOriginAndTarget: handleSwapOriginAndTarget,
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
    onEndNavigation: handleEndNavigation,
  };

  const hasLeftPanelOpen = !isNavigating && !effectiveIsPreviewingRoute && panelView !== "none";

  const mapBuildings = useMemo(
    () => (allBuildings.length > 0 ? allBuildings : buildings),
    [allBuildings, buildings]
  );

  const sharedMapProps = {
    mapViewMode,
    onChangeMapViewMode: setMapViewMode,
    buildings: mapBuildings,
    categories,
    previewVersionId,
    liveControllerRef: mapControllerRef,
    displayOriginCoords,
    rawOriginCoords,
    userHeadingDeg,
    gpsStatus,
    gpsAccuracyMeters,
    followUser,
    headingUpMode,
    locateTrigger,
    isSnappedToPath: snapResult.isSnapped,
    closestPointOnPath: snapResult.closestPointOnPath,
    offPathDistanceM:
      originMode === "gps" ? snapResult.distanceFromPathMeters : 0,
    isAutoRerouting,
    distanceToTargetMeters,
    focusedNode,
    highlightedBuildingIds:
      panelView === "buildings" && activeQuickMenu
        ? activeQuickMenu.building_ids
        : null,
    targetBuilding,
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
    onEndNavigation: handleEndNavigation,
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
          onSelectRoute={handleSelectRoute}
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
            <div className="font-heading text-[15px] font-bold text-[#0F172A] truncate">
              {getBuildingName(detailBuilding, lang)}
            </div>
            <p className="text-[11.5px] text-slate-500 truncate">
              {t("ลากขึ้นเพื่อดูรูปภาพและแผนก", "Swipe up for photos & departments")}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectRoute(detailBuilding)}
              className="h-9 px-3.5 rounded-full bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>{t("ดูเส้นทาง", "Directions")}</span>
            </button>
            <button
              type="button"
              onClick={handleClosePanel}
              aria-label={t("ปิดรายละเอียดอาคาร", "Close building details")}
              className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : null
    ) : panelView === "route" && targetBuilding ? (
      <div className="flex items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="font-heading text-[15px] font-bold text-[#0F172A] truncate">
            {getBuildingName(
              routeData?.target_building || targetBuilding,
              lang
            )}
          </div>
          <div className="text-xs font-medium text-slate-500 mt-0.5 tabular-nums truncate">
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
              className="h-9 px-3.5 rounded-full bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>{t("เริ่มนำทาง", "Start")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleClosePanel}
            aria-label={t("ปิดเส้นทาง", "Close route")}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    ) : panelView === "buildings" || panelView === "services" ? (
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-heading text-[15px] font-bold text-[#0F172A] truncate">
            {activePanelTitle}
          </h2>
          <p className="text-[11.5px] text-slate-500 truncate">
            {sheetDetent === "peek"
              ? t("ลากขึ้นเพื่อดูรายการ", "Swipe up to view list")
              : t("แตะที่รายการเพื่อดูเส้นทาง", "Tap an item for directions")}
          </p>
        </div>
        <button
          type="button"
          onClick={handleClosePanel}
          aria-label={t("ปิดแผง", "Close panel")}
          className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    ) : (
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-heading text-[15px] font-bold text-[#0F172A] truncate">
            {t("โรงพยาบาลสกลนคร", "Sakon Nakhon Hospital")}
          </div>
          <p className="text-[11.5px] text-slate-500 truncate">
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
        <div className="fixed top-3 left-3 right-3 md:top-3.5 md:left-4 md:right-[124px] z-[510] pointer-events-none space-y-2">
          {previewVersionId && (
            <div className="pointer-events-auto max-w-[380px] rounded-xl bg-amber-500 text-white px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-bold shadow-md">
              <span className="truncate">
                {t(
                  `ตัวอย่างแผนที่ฉบับร่าง (#${previewVersionId})`,
                  `Draft Map Preview (#${previewVersionId})`
                )}
              </span>
              <a
                href="/"
                className="shrink-0 px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px]"
              >
                {t("หน้าจริง", "Live Map")}
              </a>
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
                fetchBuildings("");
              }
            }}
            onSubmit={handleSearchSubmit}
            onClear={handleClearSearch}
            onSelectSuggestion={handleSelectSuggestion}
            onRouteSuggestion={handleSelectRoute}
            onSelectPoiChip={handleSelectPoiChip}
            onBrandClick={handleClosePanel}
          />

          {/* Compact Floating Hospital Announcement / Reopen Pill (pointer-events-none wrapper so map beside pill stays draggable) */}
          {panelView === "none" && announcements.length > 0 && (
            <div className="pointer-events-none max-w-[380px] pr-12 md:pr-0">
              <AnnouncementBanner announcements={announcements} floating compact />
            </div>
          )}
        </div>
      )}

      {/* ================= LAYER 2: DESKTOP FLOATING SIDE CARD (Apple / Google Maps style) ================= */}
      {!isNavigating && !effectiveIsPreviewingRoute && panelView !== "none" && (
        <aside className="hidden md:flex fixed top-[72px] left-4 bottom-4 z-[500] w-[380px] flex-col pointer-events-none">
          <div className="pointer-events-auto rounded-[20px] bg-white/98 border border-black/[0.08] shadow-[0_8px_32px_rgba(15,23,42,0.14)] flex flex-col max-h-full overflow-hidden">
            {/* Clean Floating Card Header (omitted in "detail" view because BuildingDetailView has Google Maps edge-to-edge hero image with floating Back/Close buttons) */}
            {panelView !== "detail" && (
              <div className="shrink-0 px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {panelView === "route" && (
                    <button
                      type="button"
                      onClick={() => setPanelView("buildings")}
                      title={t("กลับไปรายชื่ออาคาร", "Back to buildings list")}
                      aria-label={t("กลับไปรายชื่ออาคาร", "Back to buildings list")}
                      className="w-7 h-7 rounded-full hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  )}
                  <h2 className="font-heading text-[15px] font-bold text-[#0F172A] truncate">
                    {activePanelTitle}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleClosePanel}
                  aria-label={t("ปิดแผงข้อมูล", "Close panel")}
                  title={t("ปิด", "Close")}
                  className="w-7 h-7 rounded-full hover:bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Fixed Sub-Header for Category Filter Tabs on Desktop */}
            {panelView === "buildings" && (
              <div className="shrink-0 px-3.5 py-2.5 border-b border-slate-100 bg-white">
                {buildingCategoryTabs}
              </div>
            )}

            {/* Scrollable Panel Body */}
            <div
              className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${panelView === "detail" ? "p-0" : "p-3.5"
                }`}
            >
              {activePanelBody}
            </div>
          </div>
        </aside>
      )}

      {/* ================= LAYER 3: MOBILE 3-DETENT DRAGGABLE BOTTOM SHEET ================= */}
      {!isNavigating && !effectiveIsPreviewingRoute && (
        <MobileBottomSheet
          detent={sheetDetent}
          onChangeDetent={(next) => {
            setSheetDetent(next);
            if (next !== "peek" && panelView === "none") {
              setPanelView("buildings");
            }
          }}
          peekHeightPx={
            (panelView === "route" && targetBuilding) ||
              (panelView === "detail" && detailBuilding)
              ? 92
              : 88
          }
          topClearancePx={122}
          noBodyPadding={panelView === "detail"}
          headerContent={mobileSheetHeader}
          stickySubHeader={
            panelView === "buildings" || panelView === "none"
              ? buildingCategoryTabs
              : undefined
          }
        >
          {activePanelBody}
        </MobileBottomSheet>
      )}

      {/* Real-time Arrival Detection Modal (< 15m from destination) */}
      {showArrivalModal && targetBuilding && (
        <ArrivalModal
          building={routeData?.target_building ?? targetBuilding}
          categories={categories}
          distanceMeters={distanceToTargetMeters ?? 0}
          onClose={() => {
            dismissedArrivalKeyRef.current = `${targetBuilding.id}`;
            setShowArrivalModal(false);
          }}
          onSearchAnother={() => {
            dismissedArrivalKeyRef.current = `${targetBuilding.id}`;
            setShowArrivalModal(false);
            handleEndNavigation();
            setPanelView("buildings");
            setSheetDetent("half");
          }}
        />
      )}
    </div>
  );
}
