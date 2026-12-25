"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Accessibility,
  AlertTriangle,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  CornerUpLeft,
  CornerUpRight,
  Info,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Umbrella,
  Undo2,
  X,
} from "lucide-react";
import {
  getBuildingImages,
  type Category,
  type Department,
  type MapNode,
  type RouteResponse,
} from "@/lib/api";
import {
  getFloorKeyForDepartment,
  normalizeFloorInfo,
} from "@/lib/departmentGrouping";
import {
  calculateBearing,
  calculateDistanceMeters,
  classifyBuilding,
} from "@/lib/hospital";
import { classifyTurnAngle } from "@/lib/navigation";
import {
  findNearbyLandmark,
  formatLandmarkWithColor,
  loadNavigationLandmarks,
  type NavigationLandmark,
} from "@/lib/landmarks";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatDistance,
  formatMinutes,
  getBuildingName,
  getDepartmentName,
  translateFloor,
  translateHours,
  translateMultiline,
  translateText,
  type TranslationLang,
} from "@/lib/hospitalTranslations";
import PublicDepartmentFloorList from "./PublicDepartmentFloorList";

type TimelineStepKind = "start" | "left" | "right" | "uturn" | "straight" | "arrive";

interface RouteTimelineStep {
  stepNumber: number;
  kind: TimelineStepKind;
  title: string;
  subtitle?: string;
  distanceM?: number;
  isDestination?: boolean;
}

function buildLocalizedTurnByTurnSteps(
  route: RouteResponse,
  originLabel: string,
  lang: TranslationLang,
  landmarks: NavigationLandmark[] = []
): RouteTimelineStep[] {
  const isEn = lang === "en";
  const pts = route.path || [];
  const targetName = route.target_building
    ? getBuildingName(route.target_building, lang)
    : isEn
    ? "destination building"
    : "อาคารปลายทาง";

  if (pts.length <= 1) {
    return [
      {
        stepNumber: 1,
        kind: "arrive",
        title: isEn
          ? `You are already at ${targetName}`
          : `คุณอยู่บริเวณ ${targetName} แล้ว`,
        subtitle: route.target_building?.indoor_guide
          ? translateMultiline(route.target_building.indoor_guide, lang)
          : isEn
          ? "Follow the signs at the building entrance"
          : "ดูป้ายบอกทางบริเวณทางเข้าอาคาร",
        isDestination: true,
      },
    ];
  }

  const steps: RouteTimelineStep[] = [];
  const firstBearing = calculateBearing(
    pts[0][0],
    pts[0][1],
    pts[1][0],
    pts[1][1]
  );

  // Measure distance from start until the first turn (or end of route)
  let firstLegDist = calculateDistanceMeters(
    pts[0][0],
    pts[0][1],
    pts[1][0],
    pts[1][1]
  );
  let prevBearing = firstBearing;
  let firstTurnIdx = pts.length - 1;

  for (let i = 1; i < pts.length - 1; i++) {
    const nextBearing = calculateBearing(
      pts[i][0],
      pts[i][1],
      pts[i + 1][0],
      pts[i + 1][1]
    );
    const turn = classifyTurnAngle(prevBearing, nextBearing);
    if (turn !== "straight") {
      firstTurnIdx = i;
      break;
    }
    firstLegDist += calculateDistanceMeters(
      pts[i][0],
      pts[i][1],
      pts[i + 1][0],
      pts[i + 1][1]
    );
    prevBearing = nextBearing;
  }

  const cleanOrigin = originLabel.replace(/\s*\(GPS\)\s*$/i, "").trim();
  steps.push({
    stepNumber: 1,
    kind: "start",
    title: isEn
      ? `Start from ${cleanOrigin || "Current location"}`
      : `เริ่มจาก${cleanOrigin || "ตำแหน่งปัจจุบัน"}`,
    subtitle: isEn ? "Walk straight along the walkway" : "เดินตรงไปตามทางเดิน",
    distanceM: Math.max(5, Math.round(firstLegDist)),
  });

  if (pts.length >= 3 && firstTurnIdx < pts.length - 1) {
    let lastLandmarkId: string | null = null;
    let curBearing = prevBearing;
    let idx = firstTurnIdx;

    while (idx < pts.length - 1) {
      const nextBearing = calculateBearing(
        pts[idx][0],
        pts[idx][1],
        pts[idx + 1][0],
        pts[idx + 1][1]
      );
      const turn = classifyTurnAngle(curBearing, nextBearing);

      // Accumulate distance until the next turn or destination
      let legDist = calculateDistanceMeters(
        pts[idx][0],
        pts[idx][1],
        pts[idx + 1][0],
        pts[idx + 1][1]
      );
      let scanBearing = nextBearing;
      let nextIdx = idx + 1;
      while (nextIdx < pts.length - 1) {
        const b = calculateBearing(
          pts[nextIdx][0],
          pts[nextIdx][1],
          pts[nextIdx + 1][0],
          pts[nextIdx + 1][1]
        );
        if (classifyTurnAngle(scanBearing, b) !== "straight") {
          break;
        }
        legDist += calculateDistanceMeters(
          pts[nextIdx][0],
          pts[nextIdx][1],
          pts[nextIdx + 1][0],
          pts[nextIdx + 1][1]
        );
        scanBearing = b;
        nextIdx++;
      }

      if (turn !== "straight") {
        const lm: NavigationLandmark | null =
          landmarks.length > 0
            ? findNearbyLandmark(pts[idx], landmarks, lastLandmarkId, 40)
            : null;
        if (lm) {
          lastLandmarkId = lm.id;
        }

        const baseTitle = isEn
          ? turn === "uturn"
            ? "Make a U-turn"
            : turn === "right"
            ? "Turn right"
            : "Turn left"
          : turn === "uturn"
          ? "กลับหลังหัน"
          : turn === "right"
          ? "เลี้ยวขวา"
          : "เลี้ยวซ้าย";

        const subtitle = lm
          ? isEn
            ? `Near ${formatLandmarkWithColor(lm, "en")}`
            : `ใกล้${formatLandmarkWithColor(lm, "th")}`
          : undefined;

        steps.push({
          stepNumber: steps.length + 1,
          kind: turn,
          title: baseTitle,
          subtitle,
          distanceM: Math.max(5, Math.round(legDist)),
        });
      }

      curBearing = scanBearing;
      idx = nextIdx;
    }
  }

  steps.push({
    stepNumber: steps.length + 1,
    kind: "arrive",
    title: isEn ? `Arrive at ${targetName}` : `ถึง${targetName}`,
    subtitle: route.target_building?.indoor_guide
      ? isEn
        ? "Enter and check indoor guide below"
        : "เข้าสู่อาคารและดูคำแนะนำด้านล่าง"
      : isEn
      ? "Destination entrance ahead"
      : "ถึงบริเวณทางเข้าอาคารปลายทาง",
    isDestination: true,
  });

  return steps;
}

interface RoutePanelProps {
  buildings: MapNode[];
  categories?: Category[];
  previewVersionId?: number | null;
  originLabel: string;
  originMode: "gps" | "building";
  originBuildingId: number | null;
  qrOriginNode?: MapNode | null;
  targetBuilding: MapNode | null;
  selectedTargetDepartment?: Department | null;
  routeData: RouteResponse | null;
  isLoadingRoute: boolean;
  routeError: string | null;
  isNavigating?: boolean;
  highlightQuery?: string;
  onChangeOriginMode: (mode: "gps" | "building", buildingId?: number) => void;
  onSwapOriginAndTarget: () => void;
  onSelectTargetDepartment?: (dept: Department) => void;
  onClearTargetDepartment?: () => void;
  onPickTargetTab: () => void;
  onRetryRoute: () => void;
  onStartNavigation?: () => void;
  onStartGuidedTour?: () => void;
  onEndNavigation?: () => void;
  compactHeaderOnly?: boolean;
}

export default function RoutePanel({
  buildings,
  categories,
  previewVersionId = null,
  originLabel,
  originMode,
  originBuildingId,
  qrOriginNode = null,
  targetBuilding,
  selectedTargetDepartment = null,
  routeData,
  isLoadingRoute,
  routeError,
  isNavigating = false,
  highlightQuery = "",
  onChangeOriginMode,
  onSwapOriginAndTarget,
  onSelectTargetDepartment,
  onClearTargetDepartment,
  onPickTargetTab,
  onRetryRoute,
  onStartNavigation,
  onStartGuidedTour,
  onEndNavigation,
  compactHeaderOnly = false,
}: RoutePanelProps) {
  const { lang, t } = useLanguage();
  const routeTopRef = useRef<HTMLDivElement | null>(null);
  const floorPulseTimerRef = useRef<number | null>(null);
  const [isFloorCardPulsing, setIsFloorCardPulsing] = useState(false);
  const [landmarks, setLandmarks] = useState<NavigationLandmark[]>([]);
  const [photoState, setPhotoState] = useState<{
    buildingId: number | null;
    idx: number;
  }>({ buildingId: null, idx: 0 });

  const clearFloorCardPulse = useCallback(() => {
    if (floorPulseTimerRef.current !== null) {
      window.clearTimeout(floorPulseTimerRef.current);
      floorPulseTimerRef.current = null;
    }
    setIsFloorCardPulsing(false);
  }, []);

  const triggerFloorCardPulse = useCallback(() => {
    if (floorPulseTimerRef.current !== null) {
      window.clearTimeout(floorPulseTimerRef.current);
      floorPulseTimerRef.current = null;
    }
    setIsFloorCardPulsing(true);
    floorPulseTimerRef.current = window.setTimeout(() => {
      floorPulseTimerRef.current = null;
      setIsFloorCardPulsing(false);
    }, 1200);
  }, []);

  const scrollRoutePanelToTop = useCallback((behavior: ScrollBehavior) => {
    const rootEl = routeTopRef.current;
    if (!rootEl) return;

    let scrollContainer = rootEl.closest<HTMLElement>(
      '[data-panel-scroll-container="true"]'
    );

    if (!scrollContainer && typeof window !== "undefined") {
      let curr: HTMLElement | null = rootEl.parentElement;
      while (curr) {
        const overflowY = window.getComputedStyle(curr).overflowY;
        if (
          (overflowY === "auto" || overflowY === "scroll") &&
          curr.scrollHeight > curr.clientHeight
        ) {
          scrollContainer = curr;
          break;
        }
        curr = curr.parentElement;
      }
    }

    if (scrollContainer) {
      if (typeof scrollContainer.scrollTo === "function") {
        scrollContainer.scrollTo({ top: 0, behavior });
      } else {
        scrollContainer.scrollTop = 0;
      }
      return;
    }

    if (typeof rootEl.scrollIntoView === "function") {
      rootEl.scrollIntoView({ behavior, block: "start" });
    }
  }, []);

  useEffect(() => {
    return () => {
      if (floorPulseTimerRef.current !== null) {
        window.clearTimeout(floorPulseTimerRef.current);
        floorPulseTimerRef.current = null;
      }
    };
  }, []);

  // Ensure entering RoutePanel (e.g. from BuildingDetailView) always starts cleanly at top: 0
  // and clears any stale floor-card pulse highlight when switching destination building.
  useEffect(() => {
    clearFloorCardPulse();
    if (compactHeaderOnly) return;
    scrollRoutePanelToTop("auto");
    const rafId = window.requestAnimationFrame(() => {
      scrollRoutePanelToTop("auto");
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    compactHeaderOnly,
    targetBuilding?.id,
    clearFloorCardPulse,
    scrollRoutePanelToTop,
  ]);

  useEffect(() => {
    let active = true;
    loadNavigationLandmarks({ previewVersionId, buildings }).then((list) => {
      if (active) setLandmarks(list);
    });
    return () => {
      active = false;
    };
  }, [previewVersionId, buildings]);

  const activeOriginBuildings = buildings.filter((b) => b.is_active !== false);

  const showQrNodeOption =
    qrOriginNode &&
    qrOriginNode.is_active !== false &&
    !activeOriginBuildings.some((b) => b.id === qrOriginNode.id);

  const selectedDeptFloorInfo = selectedTargetDepartment
    ? normalizeFloorInfo(selectedTargetDepartment.floor)
    : null;
  const selectedDeptFloorLabel = selectedDeptFloorInfo
    ? selectedDeptFloorInfo.isUnspecified
      ? ""
      : lang === "en"
      ? selectedDeptFloorInfo.isCustom
        ? translateFloor(selectedDeptFloorInfo.labelEn, "en") ||
          translateText(selectedDeptFloorInfo.labelEn, "en")
        : selectedDeptFloorInfo.labelEn
      : selectedDeptFloorInfo.labelTh
    : "";
  const selectedDeptDisplayName = selectedTargetDepartment
    ? getDepartmentName(selectedTargetDepartment, lang)
    : "";
  const selectedDeptHours = selectedTargetDepartment?.operating_hours
    ? translateHours(selectedTargetDepartment.operating_hours, lang)
    : "";
  const selectedFloorKey = getFloorKeyForDepartment(selectedTargetDepartment);

  const originDestinationCard = (
    <div className="rounded-2xl bg-[#F7F8F5] border-[1.5px] border-[#B9C5BE] p-3.5 shadow-2xs">
      <div className="flex items-center gap-2.5">
        <div className="flex-1 min-w-0 space-y-2">
          {/* Origin row */}
          <div className="flex items-center gap-2.5">
            {qrOriginNode &&
            originMode === "building" &&
            originBuildingId === qrOriginNode.id ? (
              <QrCode className="w-4 h-4 text-[#0F766E] shrink-0" />
            ) : (
              <span className="w-3.5 h-3.5 rounded-full border-[3px] border-[#0F766E] bg-[#F7F8F5] shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <label htmlFor="origin-selector" className="sr-only">
                {t("จุดเริ่มต้น", "Starting point")}
              </label>
              <select
                id="origin-selector"
                value={
                  originMode === "gps"
                    ? "gps"
                    : originBuildingId
                    ? String(originBuildingId)
                    : "gps"
                }
                onChange={(e) => {
                  if (e.target.value === "gps") {
                    onChangeOriginMode("gps");
                  } else {
                    onChangeOriginMode("building", Number(e.target.value));
                  }
                }}
                className="w-full min-h-[38px] text-sm font-medium text-[#2D3B37] bg-[#EFF2EE] border border-[#A9B7B0] rounded-lg px-2.5 py-1 focus:outline-none focus:border-[#0F766E]"
              >
                <option value="gps">
                  {t("จาก", "From")}:{" "}
                  {originMode === "gps"
                    ? originLabel
                    : t("ตำแหน่งปัจจุบัน (GPS)", "Current location (GPS)")}
                </option>
                {showQrNodeOption && qrOriginNode && (
                  <option value={String(qrOriginNode.id)}>
                    {t("จาก (QR)", "From (QR)")}:{" "}
                    {qrOriginNode.name
                      ? getBuildingName(qrOriginNode, lang)
                      : t(`จุด #${qrOriginNode.id}`, `Point #${qrOriginNode.id}`)}
                  </option>
                )}
                {activeOriginBuildings.map((b) => (
                  <option key={`origin-${b.id}`} value={String(b.id)}>
                    {t("จาก", "From")}: {getBuildingName(b, lang)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Destination row */}
          <div className="flex items-center gap-2.5">
            <MapPin className="w-4 h-4 text-[#BE123C] shrink-0" />
            <div className="flex-1 min-w-0 flex items-center justify-between gap-2 bg-rose-50/60 border border-rose-100 rounded-lg px-2.5 py-1.5 min-h-[38px]">
              <span className="text-sm font-bold text-[#1A2421] truncate">
                {targetBuilding
                  ? `${t("ไป", "To")}: ${getBuildingName(targetBuilding, lang)}`
                  : t("กรุณาเลือกอาคารปลายทาง", "Select a destination building")}
              </span>
              <button
                type="button"
                onClick={onPickTargetTab}
                className="shrink-0 whitespace-nowrap text-[13px] font-bold text-[#0F766E] hover:underline px-1 cursor-pointer"
              >
                {t("เปลี่ยน", "Change")}
              </button>
            </div>
          </div>
        </div>

        {/* Swap Origin/Target Button */}
        <button
          type="button"
          onClick={onSwapOriginAndTarget}
          disabled={!targetBuilding}
          title={t("สลับต้นทางและปลายทาง", "Swap origin and destination")}
          aria-label={t("สลับต้นทางและปลายทาง", "Swap origin and destination")}
          className="min-h-[44px] min-w-[44px] rounded-full border border-[#A9B7B0] bg-[#EFF2EE] hover:bg-teal-50 hover:border-teal-300 text-[#0F766E] disabled:opacity-40 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <ArrowUpDown className="w-4 h-4" />
        </button>
      </div>

      {/* Prominent Selected Floor & Department Card directly beneath "ไป: <Building>" */}
      {selectedTargetDepartment && (
        <div
          data-selected-floor-card="true"
          className={`mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 flex items-center justify-between gap-2.5 transition-all duration-300 ${
            isFloorCardPulsing
              ? "ring-2 ring-emerald-400/70 shadow-sm bg-emerald-50"
              : "ring-0"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 text-white px-2.5 py-1 text-[13px] font-bold shrink-0 shadow-2xs whitespace-nowrap">
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>
                {selectedDeptFloorLabel || t("แผนกปลายทาง", "Target")}
              </span>
            </span>

            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-[#1A2421] leading-snug line-clamp-2 break-words">
                {selectedDeptDisplayName}
              </p>
              {selectedDeptHours && (
                <p className="mt-0.5 flex items-center gap-1 text-[13px] text-[#2D3B37] leading-tight min-w-0">
                  <Clock className="w-3 h-3 text-emerald-700/80 shrink-0" />
                  <span className="truncate">{selectedDeptHours}</span>
                </p>
              )}
            </div>
          </div>

          {onClearTargetDepartment && (
            <button
              type="button"
              onClick={() => {
                clearFloorCardPulse();
                onClearTargetDepartment();
              }}
              aria-label={t(
                "ล้างชั้นและแผนกที่เลือก",
                "Clear selected floor & department"
              )}
              title={t(
                "ล้างชั้นและแผนกที่เลือก",
                "Clear selected floor & department"
              )}
              className="w-7 h-7 rounded-full hover:bg-emerald-100/90 text-emerald-700/75 hover:text-emerald-950 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );

  if (compactHeaderOnly) {
    return originDestinationCard;
  }

  const steps = routeData
    ? buildLocalizedTurnByTurnSteps(routeData, originLabel, lang, landmarks)
    : [];
  const targetBadge = routeData?.target_building
    ? classifyBuilding(routeData.target_building, categories)
    : targetBuilding
    ? classifyBuilding(targetBuilding, categories)
    : null;
  const roundedDist = routeData ? Math.round(routeData.total_distance_m) : 0;
  const roundedMin = routeData
    ? Math.max(1, Math.round(routeData.estimated_walk_min))
    : 0;

  const isWheelchairFriendly = routeData?.is_wheelchair_friendly !== false;
  const hasCoveredWalkway = Boolean(routeData?.has_covered_walkway);
  const hasIndoorPassthrough = Boolean(routeData?.has_indoor_passthrough);

  const uniqueClosureReasons = Array.from(
    new Set(
      (routeData?.closed_notices ?? [])
        .map((n) => (n.closure_reason || "").trim())
        .filter((r) => r.length > 0)
    )
  );

  const edgeHighlights = (routeData?.route_edges ?? []).filter(
    (e) => (e.instruction || "").trim().length > 0
  );

  const targetDepts =
    routeData?.target_building?.departments ??
    targetBuilding?.departments ??
    [];

  return (
    <div ref={routeTopRef} className="space-y-4">
      {originDestinationCard}

      {/* Loading State */}
      {isLoadingRoute && (
        <div className="rounded-2xl bg-[#F7F8F5] border-[1.5px] border-[#B9C5BE] p-6 flex flex-col items-center justify-center text-center gap-2.5">
          <Loader2 className="w-7 h-7 text-[#0F766E] animate-spin" />
          <p className="text-sm font-semibold text-[#2D3B37]">
            {t(
              "กำลังคำนวณเส้นทางเดินที่สั้นที่สุด...",
              "Calculating the shortest walking route..."
            )}
          </p>
        </div>
      )}

      {/* Unreachable / Error State */}
      {!isLoadingRoute && routeError && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FFE4E6] text-[#BE123C] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-heading text-sm font-bold text-[#BE123C]">
                {t("ไม่สามารถนำทางได้ในขณะนี้", "Unable to calculate route")}
              </h3>
              <p className="text-sm text-rose-900/90 mt-1 leading-relaxed">
                {translateText(routeError, lang)}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onRetryRoute}
              className="min-h-[44px] px-4 rounded-xl bg-[#BE123C] hover:bg-rose-800 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span className="whitespace-nowrap">
                {t("ลองคำนวณใหม่", "Try again")}
              </span>
            </button>
            <button
              type="button"
              onClick={onPickTargetTab}
              className="min-h-[44px] px-4 rounded-xl bg-[#F7F8F5] border border-rose-200 text-rose-800 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <span className="whitespace-nowrap">
                {t("เลือกอาคารอื่น", "Choose another building")}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Empty State when no target selected */}
      {!isLoadingRoute && !routeError && !routeData && (
        <div className="rounded-2xl bg-[#F7F8F5] border-[1.5px] border-[#B9C5BE] p-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 text-[#0F766E] mx-auto flex items-center justify-center">
            <Navigation className="w-6 h-6" />
          </div>
          <div>
            <h3 className="font-heading text-base font-bold text-[#1A2421]">
              {t(
                "เลือกอาคารเพื่อเริ่มนำทาง",
                "Select a building to start navigation"
              )}
            </h3>
            <p className="text-sm text-[#52635D] mt-1 leading-relaxed">
              {t(
                "แตะที่หมุดอาคารบนแผนที่ หรือเลือกจากรายชื่ออาคารในแท็บค้นหาตึก",
                "Tap a building pin on the map or choose from the Buildings tab"
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onPickTargetTab}
            className="min-h-[44px] px-5 rounded-xl bg-[#0D665F] hover:bg-[#0A534D] text-[#F7F8F5] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <span className="whitespace-nowrap">
              {t("ค้นหารายชื่อตึก", "Browse buildings")}
            </span>
          </button>
        </div>
      )}

      {/* Active Route Summary & Turn-by-Turn Guidance */}
      {!isLoadingRoute && !routeError && routeData && (
        <div className="rounded-2xl bg-[#F7F8F5] border-[1.5px] border-[#B9C5BE] p-5 shadow-2xs">
          {/* 1. Clean Typographic Header (Apple / Google Maps style) */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-teal-700">
                {t("เส้นทางเดินแนะนำ", "Recommended route")}
              </p>
              <h3 className="font-heading text-lg font-bold text-[#1A2421] tracking-tight leading-snug mt-0.5">
                {getBuildingName(routeData.target_building, lang)}
              </h3>
            </div>

            <div className="shrink-0 text-right pt-0.5">
              <div className="font-heading text-xl font-bold text-teal-700 leading-none tabular-nums whitespace-nowrap">
                {formatMinutes(roundedMin, lang)}
              </div>
              <div className="text-[13px] font-medium text-[#52635D] mt-1 text-right tabular-nums whitespace-nowrap">
                {formatDistance(roundedDist, lang)}
              </div>
            </div>
          </div>

          {/* Compact Neutral Metadata Row */}
          <div className="flex items-center flex-wrap gap-2 mt-2.5 text-[13px] text-[#2D3B37]">
            {targetBadge && (
              <span className="inline-flex items-center gap-1.5 bg-slate-100 text-[#2D3B37] px-2 py-0.5 rounded-md font-medium max-w-full">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: targetBadge.accentColor }}
                />
                <span className="truncate">
                  {translateText(targetBadge.badgeLabel, lang)}
                </span>
              </span>
            )}

            {isWheelchairFriendly ? (
              <span className="inline-flex items-center gap-1 bg-slate-100 text-[#2D3B37] px-2 py-0.5 rounded-md font-medium">
                <Accessibility className="w-[13px] h-[13px] text-[#52635D] shrink-0" />
                <span>{t("ทางลาดรถเข็น", "Wheelchair accessible")}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 bg-slate-100 text-[#2D3B37] px-2 py-0.5 rounded-md font-medium">
                <AlertTriangle className="w-[13px] h-[13px] text-amber-600 shrink-0" />
                <span>
                  {t(
                    "บางช่วงไม่เหมาะกับรถเข็น",
                    "Limited wheelchair access"
                  )}
                </span>
              </span>
            )}

            {hasCoveredWalkway && (
              <span className="inline-flex items-center gap-1 bg-slate-100 text-[#2D3B37] px-2 py-0.5 rounded-md font-medium">
                <Umbrella className="w-[13px] h-[13px] text-[#52635D] shrink-0" />
                <span>{t("ทางมีหลังคา", "Covered")}</span>
              </span>
            )}

            {hasIndoorPassthrough && (
              <span className="inline-flex items-center gap-1 bg-slate-100 text-[#2D3B37] px-2 py-0.5 rounded-md font-medium">
                <Building2 className="w-[13px] h-[13px] text-[#52635D] shrink-0" />
                <span>{t("ผ่านชั้นล่างตึก", "Indoor path")}</span>
              </span>
            )}
          </div>

          {/* Closed Walkway Notice Banner (closure_reason from map_edges) */}
          {uniqueClosureReasons.length > 0 && (
            <div className="mt-3.5 rounded-xl bg-amber-50/90 border border-amber-200/80 p-3 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1">
                <p className="text-[13px] font-semibold text-amber-900">
                  {t(
                    "แจ้งเตือนเส้นทางปิดปรับปรุง (ระบบเลี่ยงเส้นทางให้อัตโนมัติ)",
                    "Closed path notice (automatically rerouted)"
                  )}
                </p>
                <ul className="space-y-0.5 text-[13px] text-amber-800 list-disc pl-4">
                  {uniqueClosureReasons.map((reason, idx) => (
                    <li key={`closure-${idx}`}>
                      {translateText(reason, lang)}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* 2. Balanced Action Buttons (Crisp rounded-xl) */}
          {onStartNavigation && (
            <div className="mt-4">
              {isNavigating ? (
                <button
                  type="button"
                  onClick={onEndNavigation}
                  className="w-full h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2"
                >
                  <X className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">
                    {t("สิ้นสุดการนำทาง", "End Navigation")}
                  </span>
                </button>
              ) : onStartGuidedTour ? (
                <div className="grid grid-cols-1 sm:grid-cols-[1.2fr_1fr] gap-2.5">
                  <button
                    type="button"
                    onClick={onStartNavigation}
                    aria-label={t("เริ่มนำทางด้วย GPS", "Start GPS Navigation")}
                    className="w-full h-11 px-4 rounded-xl bg-[#0D665F] hover:bg-[#0A534D] text-[#F7F8F5] text-sm font-semibold flex items-center justify-center gap-2 shadow-sm whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
                  >
                    <Navigation className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">
                      {t("เริ่มนำทาง", "Start Navigation")}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onStartGuidedTour}
                    aria-label={t(
                      "จำลองเส้นทาง 3D เพื่อดูตัวอย่างการเดิน",
                      "Start 3D route tour"
                    )}
                    className="w-full h-10 sm:h-11 px-3.5 rounded-xl bg-[#F1F4F0] hover:bg-[#E4EAE6] text-[#1F2E2A] border border-[#A9B7B0] hover:border-[#8A9C93] text-sm font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2"
                  >
                    <Compass className="w-4 h-4 shrink-0 text-teal-700" />
                    <span className="whitespace-nowrap">
                      {t("จำลองเส้นทาง 3D", "3D Route Tour")}
                    </span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onStartNavigation}
                  aria-label={t("เริ่มนำทางด้วย GPS", "Start GPS Navigation")}
                  className="w-full h-11 px-4 rounded-xl bg-[#0D665F] hover:bg-[#0A534D] text-[#F7F8F5] text-sm font-semibold flex items-center justify-center gap-2 shadow-sm whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
                >
                  <Navigation className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">
                    {t("เริ่มนำทาง", "Start Navigation")}
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Target Building Photos (supports multi-photo image_urls + image_url fallback) */}
          {(() => {
            const targetImages = getBuildingImages(routeData.target_building);
            if (targetImages.length === 0) return null;
            const bldgId = routeData.target_building.id;
            const rawIdx = photoState.buildingId === bldgId ? photoState.idx : 0;
            const safeIdx =
              ((rawIdx % targetImages.length) + targetImages.length) %
              targetImages.length;
            const targetDisplayName = getBuildingName(
              routeData.target_building,
              lang
            );
            return (
              <div className="mt-4 relative overflow-hidden rounded-xl border border-[#C1CCC6] bg-slate-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={targetImages[safeIdx]}
                  alt={t(
                    `ภาพหน้าอาคาร ${routeData.target_building.name}`,
                    `Exterior photo of ${targetDisplayName}`
                  )}
                  className="w-full h-36 object-cover"
                />
                {targetImages.length > 1 && (
                  <>
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-slate-900/75 text-white text-[13px] font-bold tabular-nums">
                      {safeIdx + 1} / {targetImages.length}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoState({
                          buildingId: bldgId,
                          idx:
                            (safeIdx - 1 + targetImages.length) %
                            targetImages.length,
                        })
                      }
                      aria-label={t("รูปก่อนหน้า", "Previous photo")}
                      className="w-8 h-8 rounded-full bg-[#F7F8F5]/90 hover:bg-[#E7ECE8] text-[#1A2421] shadow absolute left-2 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoState({
                          buildingId: bldgId,
                          idx: (safeIdx + 1) % targetImages.length,
                        })
                      }
                      aria-label={t("รูปถัดไป", "Next photo")}
                      className="w-8 h-8 rounded-full bg-[#F7F8F5]/90 hover:bg-[#E7ECE8] text-[#1A2421] shadow absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            );
          })()}

          {/* 3. Scannable Step-by-Step Vertical Timeline */}
          <div className="border-t border-[#C3CEC8] my-4" />
          <div className="relative">
            <h4 className="text-[13px] font-semibold uppercase tracking-wide text-[#52635D] mb-3">
              {t("ขั้นตอนการเดินทาง", "Directions")}
            </h4>
            <ol className="relative">
              {steps.map((step, idx) => {
                const isLast = idx === steps.length - 1;
                return (
                  <li
                    key={`step-${step.stepNumber}`}
                    className={`relative flex items-start gap-3 ${
                      isLast ? "pb-1" : "pb-4"
                    }`}
                  >
                    {/* Vertical connector line between icons */}
                    {!isLast && (
                      <span
                        aria-hidden="true"
                        className="absolute left-4 top-8 bottom-0 -translate-x-1/2 w-px bg-slate-200"
                      />
                    )}

                    {/* Left maneuver icon */}
                    <span
                      className={`relative z-10 w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        step.kind === "arrive"
                          ? "bg-teal-50 text-teal-700"
                          : "bg-slate-100 text-[#2D3B37]"
                      }`}
                    >
                      {step.kind === "start" ? (
                        <LocateFixed className="w-4 h-4" />
                      ) : step.kind === "left" ? (
                        <CornerUpLeft className="w-4 h-4" />
                      ) : step.kind === "right" ? (
                        <CornerUpRight className="w-4 h-4" />
                      ) : step.kind === "uturn" ? (
                        <Undo2 className="w-4 h-4" />
                      ) : step.kind === "arrive" ? (
                        <MapPin className="w-4 h-4" />
                      ) : (
                        <ArrowUp className="w-4 h-4" />
                      )}
                    </span>

                    {/* Middle concise text */}
                    <div className="min-w-0 flex-1 pt-0.5">
                      <p className="text-sm font-medium text-[#1A2421] leading-snug">
                        {step.title}
                      </p>
                      {step.subtitle && (
                        <p className="text-[13px] text-[#52635D] mt-0.5 leading-relaxed">
                          {step.subtitle}
                        </p>
                      )}
                    </div>

                    {/* Right tabular distance */}
                    {typeof step.distanceM === "number" && step.distanceM > 0 && (
                      <span className="text-[13px] font-medium text-[#52635D] tabular-nums shrink-0 pt-1 whitespace-nowrap">
                        {formatDistance(step.distanceM, lang)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
            {/* Subtle bottom scroll fade so clipped edge looks intentional */}
            <div
              aria-hidden="true"
              className="pointer-events-none sticky bottom-0 h-5 -mt-3 bg-gradient-to-t from-white to-transparent"
            />
          </div>

          {/* Specific Walkway Notes from traversed edges */}
          {edgeHighlights.length > 0 && (
            <div className="mt-4 rounded-xl bg-[#EFF2EE] border border-[#C1CCC6] p-3 space-y-1.5">
              <p className="text-[13px] font-semibold text-[#2D3B37]">
                {t("หมายเหตุจุดสำคัญระหว่างทาง", "Notes Along the Way")}
              </p>
              <ul className="space-y-1.5">
                {edgeHighlights.map((edge) => (
                  <li
                    key={`edge-note-${edge.id}`}
                    className="text-[13px] text-[#2D3B37] flex items-start justify-between gap-2"
                  >
                    <span className="min-w-0">
                      {translateText(edge.instruction, lang)}
                    </span>
                    <span className="shrink-0 flex items-center gap-1">
                      {edge.is_covered && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-[#2D3B37] text-[13px] font-medium whitespace-nowrap">
                          {t("มีหลังคา", "Covered")}
                        </span>
                      )}
                      {edge.is_indoor_passthrough && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-[#2D3B37] text-[13px] font-medium whitespace-nowrap">
                          {t("ผ่านชั้นล่างตึก", "Indoor")}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Structured Departments inside Target Building */}
          {targetDepts.length > 0 && (
            <PublicDepartmentFloorList
              departments={targetDepts}
              mode="navigate"
              highlightQuery={highlightQuery}
              selectedDepartment={selectedTargetDepartment}
              selectedDepartmentId={selectedTargetDepartment?.id ?? null}
              highlightFloorKey={selectedFloorKey}
              autoScrollToSelected={false}
              onNavigateToDepartment={
                onSelectTargetDepartment
                  ? (dept) => {
                      onSelectTargetDepartment(dept);
                      triggerFloorCardPulse();
                      window.requestAnimationFrame(() => {
                        scrollRoutePanelToTop("smooth");
                      });
                    }
                  : undefined
              }
              className="mt-4"
            />
          )}

          {/* Indoor Guide Highlight Box */}
          {routeData.target_building.indoor_guide && (
            <div className="mt-4 rounded-xl bg-teal-50/80 border border-teal-200 p-3.5 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#0F766E]">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {t("คำแนะนำการเดินภายในอาคาร", "Indoor Wayfinding Guide")}
                  </span>
                </div>
                <p className="text-sm text-[#1A2421] mt-1 leading-relaxed whitespace-pre-line">
                  {translateMultiline(
                    routeData.target_building.indoor_guide,
                    lang
                  )}
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
