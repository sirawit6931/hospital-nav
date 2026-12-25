"use client";

import { memo, useState } from "react";
import {
  ArrowUp,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudOff,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Footprints,
  ListOrdered,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Undo2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from "lucide-react";
import type { Department, MapNode } from "@/lib/api";
import { normalizeFloorInfo } from "@/lib/departmentGrouping";
import {
  liveManeuver,
  type ActiveNavigationProgress,
  type NavDirectionKind,
} from "@/lib/navigation";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatDistance,
  formatMinutes,
  getBuildingName,
  getDepartmentName,
  translateFloor,
  translatePlaceName,
  translateText,
} from "@/lib/hospitalTranslations";

interface ActiveNavigationOverlayProps {
  targetName: string;
  targetBuilding?: Pick<MapNode, "name" | "id"> | null;
  selectedTargetDepartment?: Department | null;
  onOpenArrivalGuide?: () => void;
  navProgress: ActiveNavigationProgress;
  nearbyHint?: string | null;
  isGuidedTourMode?: boolean;
  tourSpeed?: 1 | 2 | 3;
  totalStepsCount?: number;
  offPathDistanceM?: number;
  isRouteLocked?: boolean;
  isAutoRerouting: boolean;
  autoRerouteError?: string | null;
  isOffline?: boolean;
  gpsUnavailableReason?: "permission_denied" | "unavailable" | null;
  isManualStepMode?: boolean;
  onEnableManualStepMode?: () => void;
  onExitManualStepMode?: () => void;
  onManualPrevStep?: () => void;
  onManualNextStep?: () => void;
  showWeakSignalPill?: boolean;
  showLowAccuracyStartGuard?: boolean;
  gpsAccuracyMeters?: number | null;
  onDismissLowAccuracyStartGuard?: () => void;
  onChooseManualOrigin?: () => void;
  followUser: boolean;
  voiceEnabled: boolean;
  isSimulatingWalk: boolean;
  onRecenter: () => void;
  onToggleVoice: () => void;
  onToggleSimulateWalk: () => void;
  onChangeTourSpeed?: (speed: 1 | 2 | 3) => void;
  onTourPrevStep?: () => void;
  onTourNextStep?: () => void;
  onTourReplay?: () => void;
  onSwitchToRealNavigation?: () => void;
  onEndNavigation: () => void;
}

function DirectionIcon({
  kind,
  className = "w-5 h-5",
}: {
  kind: NavDirectionKind;
  className?: string;
}) {
  switch (kind) {
    case "left":
      return <CornerUpLeft className={className} strokeWidth={2.4} />;
    case "right":
      return <CornerUpRight className={className} strokeWidth={2.4} />;
    case "uturn":
      return <Undo2 className={className} strokeWidth={2.4} />;
    case "arrive":
      return <Flag className={className} strokeWidth={2.3} />;
    default:
      return <ArrowUp className={className} strokeWidth={2.4} />;
  }
}

function getConciseTurnAction(
  kind: NavDirectionKind,
  lang: "th" | "en",
  hasArrived: boolean
): string {
  if (hasArrived || kind === "arrive") {
    return lang === "en" ? "Arrive" : "ถึงจุดหมาย";
  }
  switch (kind) {
    case "left":
      return lang === "en" ? "Turn left" : "เลี้ยวซ้าย";
    case "right":
      return lang === "en" ? "Turn right" : "เลี้ยวขวา";
    case "uturn":
      return lang === "en" ? "U-turn" : "กลับหลังหัน";
    default:
      return lang === "en" ? "Go straight" : "ตรงไป";
  }
}

function formatArrivalClock(remainingMinutes: number): string {
  const etaDate = new Date(Date.now() + Math.max(1, remainingMinutes) * 60000);
  const hh = String(etaDate.getHours()).padStart(2, "0");
  const mm = String(etaDate.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Strips robotic cardinal direction phrasing so instructions read naturally. */
function humanizeInstruction(text: string): string {
  return text
    .replace(/\s*มุ่งหน้าไปทางทิศ[^\s,]+/g, "")
    .replace(/\s*เดินตรงไปทางทิศ[^\s,]+/g, "เดินตรงไปตามทางเดิน")
    .replace(
      /,?\s*heading\s+(north|south|east|west|northeast|northwest|southeast|southwest)/gi,
      ""
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Shortens nearbyHint into a compact label and extracts its core building name for deduplication. */
function compactNearbyHint(
  hint: string | null,
  lang: "th" | "en"
): { label: string; coreName: string } | null {
  if (!hint) return null;
  if (lang === "en") {
    const label = hint
      .replace(/^You are near\s+/i, "Near ")
      .replace(/\s*\([^)]*building\)/gi, "")
      .replace(/\s+on your left$/i, " (left)")
      .replace(/\s+on your right$/i, " (right)")
      .replace(/\s+ahead$/i, " (ahead)")
      .replace(/\s+behind you$/i, " (behind)")
      .trim();
    const coreName = label
      .replace(/^Near\s+/i, "")
      .replace(/\s*\((left|right|ahead|behind)\)$/i, "")
      .trim();
    return { label, coreName };
  }

  const label = hint
    .replace(/^คุณอยู่ใกล้/, "ใกล้ ")
    .replace(/\s*\(อาคารสี[^)]+\)/g, "")
    .replace(/\s*ด้านซ้ายมือ$/, " (ซ้าย)")
    .replace(/\s*ด้านขวามือ$/, " (ขวา)")
    .replace(/\s*ด้านหน้า$/, " (หน้า)")
    .replace(/\s*ด้านหลัง$/, " (หลัง)")
    .trim();
  const coreName = label
    .replace(/^ใกล้\s*/, "")
    .replace(/\s*\((ซ้าย|ขวา|หน้า|หลัง)\)$/, "")
    .trim();
  return { label, coreName };
}

function ActiveNavigationOverlay({
  targetName,
  targetBuilding = null,
  selectedTargetDepartment = null,
  onOpenArrivalGuide,
  navProgress,
  nearbyHint = null,
  isGuidedTourMode = false,
  tourSpeed = 1,
  totalStepsCount = 0,
  offPathDistanceM = 0,
  isRouteLocked = false,
  isAutoRerouting,
  autoRerouteError = null,
  isOffline = false,
  gpsUnavailableReason = null,
  isManualStepMode = false,
  onEnableManualStepMode,
  onExitManualStepMode,
  onManualPrevStep,
  onManualNextStep,
  showWeakSignalPill = false,
  showLowAccuracyStartGuard = false,
  gpsAccuracyMeters = null,
  onDismissLowAccuracyStartGuard,
  onChooseManualOrigin,
  followUser,
  voiceEnabled,
  isSimulatingWalk,
  onRecenter,
  onToggleVoice,
  onToggleSimulateWalk,
  onChangeTourSpeed,
  onTourPrevStep,
  onTourNextStep,
  onTourReplay,
  onSwitchToRealNavigation,
  onEndNavigation,
}: ActiveNavigationOverlayProps) {
  const { lang, t } = useLanguage();
  // Persist user's collapse preference across step transitions during the active session
  const [isTurnBannerCollapsed, setIsTurnBannerCollapsed] = useState(false);

  const {
    activeStepIndex,
    activeStep,
    nextStep,
    distanceToNextTurnM,
    traveledDistanceM,
    totalDistanceM,
    remainingDistanceM,
    remainingMinutes,
    hasArrived,
  } = navProgress;

  const rawTargetName = targetBuilding
    ? getBuildingName(targetBuilding, lang)
    : translatePlaceName(targetName, lang);
  const displayTargetName =
    rawTargetName &&
    rawTargetName.trim() !== "" &&
    rawTargetName !== "บล็อกอาคาร 3D ใหม่"
      ? rawTargetName
      : t("อาคารปลายทาง", "Destination");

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
  const selectedDeptName = selectedTargetDepartment
    ? getDepartmentName(selectedTargetDepartment, lang)
    : "";
  const floorReminderText = selectedTargetDepartment
    ? selectedDeptFloorLabel
      ? `${selectedDeptName} · ${selectedDeptFloorLabel}`
      : selectedDeptName
    : null;

  const canOpenArrivalGuide = Boolean(hasArrived && onOpenArrivalGuide);

  const liveCue = isManualStepMode ? null : liveManeuver(navProgress, displayTargetName, lang);
  const showUpcomingTurn =
    !isManualStepMode &&
    !hasArrived &&
    nextStep &&
    nextStep.direction !== "arrive" &&
    distanceToNextTurnM <= 20;

  const isManualArrivalStep =
    isManualStepMode && activeStep.direction === "arrive";

  const displayedStep = showUpcomingTurn && nextStep ? nextStep : activeStep;
  const bannerDirection: NavDirectionKind = hasArrived && !isManualStepMode
    ? "arrive"
    : liveCue?.direction ?? displayedStep.direction;

  const nextTurnDist = liveCue?.distanceM ?? Math.max(1, distanceToNextTurnM);
  const bannerHeadline = isManualStepMode
    ? isManualArrivalStep
      ? t("จุดหมายปลายทาง", "Destination")
      : activeStep.segmentLengthM > 0
      ? t(
          `ระยะ ${formatDistance(Math.round(activeStep.segmentLengthM), "th")}`,
          `${formatDistance(Math.round(activeStep.segmentLengthM), "en")}`
        )
      : t(`ขั้นที่ ${activeStepIndex + 1}`, `Step ${activeStepIndex + 1}`)
    : hasArrived
    ? t("ถึงจุดหมายแล้ว", "You have arrived")
    : t(
        `อีก ${formatDistance(nextTurnDist, "th")}`,
        `In ${formatDistance(nextTurnDist, "en")}`
      );

  const rawInstruction = isManualArrivalStep || (!isManualStepMode && hasArrived)
    ? displayTargetName
    : liveCue?.instruction ?? displayedStep.instruction;
  const bannerInstruction = humanizeInstruction(rawInstruction);
  const conciseTurnAction = liveCue?.approaching
    ? t("มุ่งหน้าสู่จุดหมาย", "Head toward destination")
    : isManualArrivalStep
      ? t("จุดหมาย", "Destination")
      : getConciseTurnAction(bannerDirection, lang, hasArrived);

  const arrivalTimeText = formatArrivalClock(remainingMinutes);

  const stepDisplayTotal = Math.max(1, totalStepsCount);
  const stepDisplayCurrent = Math.min(stepDisplayTotal, activeStepIndex + 1);
  const isAtFirstStep = activeStepIndex <= 0;
  const isAtLastStep = activeStepIndex >= stepDisplayTotal - 1;

  const progressPercent =
    totalDistanceM > 0
      ? Math.min(100, Math.max(0, (traveledDistanceM / totalDistanceM) * 100))
      : hasArrived
      ? 100
      : 0;

  // Deduplicate nearby landmark: suppress if the primary instruction already mentions the building name
  const parsedNearby = compactNearbyHint(nearbyHint, lang);
  const isNearbyAlreadyInInstruction = Boolean(
    parsedNearby?.coreName &&
      parsedNearby.coreName.length >= 2 &&
      bannerInstruction
        .toLowerCase()
        .includes(parsedNearby.coreName.toLowerCase())
  );
  const dedupedNearbyLabel =
    parsedNearby && !isNearbyAlreadyInInstruction ? parsedNearby.label : null;

  // Hide footer strip completely on arrival or on the final step
  const showTourFooter =
    !hasArrived && !isAtLastStep && Boolean(nextStep || dedupedNearbyLabel);
  const footerStep = liveCue ? null : nextStep;
  const showStartGuard = showLowAccuracyStartGuard && !showWeakSignalPill && !gpsUnavailableReason;
  const showRealNavFooter =
    !hasArrived &&
    !isAtLastStep &&
    Boolean(footerStep || dedupedNearbyLabel);

  return (
    <>
      {/* 1. Top Turn Banner — Centered horizontally on Desktop (w-[360px]); Mobile: Ultra-Slim Full-Width */}
      <div className="fixed top-[calc(0.75rem+env(safe-area-inset-top))] inset-x-3 md:top-4 md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-[360px] z-[540] pointer-events-none">
        {isGuidedTourMode ? (
          <div className="pointer-events-auto w-full rounded-2xl bg-[#0B5C56]/98 md:bg-[#0B5C56]/95 md:backdrop-blur-md text-white shadow-[0_10px_28px_rgba(15,23,42,0.26)] border border-white/15 overflow-hidden transition-colors duration-200">
            {isTurnBannerCollapsed ? (
              <button
                type="button"
                onClick={() =>
                  canOpenArrivalGuide
                    ? onOpenArrivalGuide?.()
                    : setIsTurnBannerCollapsed(false)
                }
                aria-expanded={canOpenArrivalGuide ? undefined : false}
                aria-label={
                  canOpenArrivalGuide
                    ? t("เปิดคู่มือชั้นและแผนกในอาคาร", "Open indoor floor guide")
                    : t("ขยายแถบคำแนะนำเส้นทาง", "Expand turn instruction banner")
                }
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer select-none text-left hover:bg-white/[0.05] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-300"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-7 h-7 rounded-lg bg-white/12 flex items-center justify-center shrink-0">
                    {hasArrived ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-200 shrink-0" />
                    ) : (
                      <DirectionIcon
                        kind={bannerDirection}
                        className="w-5 h-5 text-teal-200 shrink-0"
                      />
                    )}
                  </div>
                  <span className="font-heading text-base font-bold leading-none tabular-nums text-white shrink-0">
                    {bannerHeadline}
                  </span>
                  <span className="text-sm text-teal-50/95 truncate">
                    {canOpenArrivalGuide
                      ? displayTargetName
                      : conciseTurnAction}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {canOpenArrivalGuide ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-white text-[#0B5C56] px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shadow-xs">
                      <Building2 className="w-3 h-3 shrink-0" />
                      <span>{t("ดูคู่มือชั้น", "Floor Guide")}</span>
                    </span>
                  ) : (
                    <>
                      <span className="text-[11px] text-teal-200/85 tabular-nums shrink-0">
                        {stepDisplayCurrent}/{stepDisplayTotal}
                      </span>
                      <ChevronDown className="w-4 h-4 text-teal-100 shrink-0" />
                    </>
                  )}
                </div>
              </button>
            ) : (
              <>
                {/* Main body (clickable header to collapse, or reopen Arrival Floor Guide upon arrival) */}
                <button
                  type="button"
                  onClick={() =>
                    canOpenArrivalGuide
                      ? onOpenArrivalGuide?.()
                      : setIsTurnBannerCollapsed(true)
                  }
                  aria-expanded={canOpenArrivalGuide ? undefined : true}
                  aria-label={
                    canOpenArrivalGuide
                      ? t("เปิดคู่มือชั้นและแผนกในอาคาร", "Open indoor floor guide")
                      : t("ย่อแถบคำแนะนำเส้นทาง", "Collapse turn instruction banner")
                  }
                  className="w-full px-3.5 py-2.5 md:px-4 md:py-3 flex items-center gap-3 text-left cursor-pointer select-none hover:bg-white/[0.04] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-300"
                >
                  <div className="w-10 h-10 md:w-11 md:h-11 rounded-xl bg-white/12 flex items-center justify-center shrink-0">
                    {hasArrived ? (
                      <CheckCircle2 className="w-5 h-5 md:w-6 md:h-6 text-emerald-200" />
                    ) : (
                      <DirectionIcon
                        kind={bannerDirection}
                        className="w-5 h-5 md:w-6 md:h-6 text-white"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-heading text-lg md:text-xl font-semibold tracking-tight leading-tight tabular-nums text-white truncate">
                        {bannerHeadline}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canOpenArrivalGuide ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-white text-[#0B5C56] px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shadow-xs">
                            <Building2 className="w-3 h-3 shrink-0" />
                            <span>{t("ดูคู่มือชั้น", "Floor Guide")}</span>
                          </span>
                        ) : (
                          <>
                            <span className="shrink-0 text-[11px] font-medium text-teal-50 bg-white/15 px-2 py-0.5 rounded-full tabular-nums">
                              {t(
                                `จำลอง · ${stepDisplayCurrent}/${stepDisplayTotal}`,
                                `Tour · ${stepDisplayCurrent}/${stepDisplayTotal}`
                              )}
                            </span>
                            <span className="w-7 h-7 rounded-lg hover:bg-white/12 text-teal-100 flex items-center justify-center shrink-0 transition-colors">
                              <ChevronUp className="w-4 h-4" />
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <p className="text-[13px] md:text-sm font-medium text-teal-50/95 leading-snug mt-0.5 line-clamp-2">
                      {bannerInstruction}
                    </p>
                  </div>
                </button>

                {/* Floor Target Reminder Chip inside Tour HUD */}
                {floorReminderText && (
                  <div className="px-3.5 py-1.5 bg-[#094D47] border-t border-white/10 flex items-center gap-1.5 text-xs text-emerald-100">
                    <Navigation className="w-3 h-3 text-emerald-300 shrink-0" />
                    <span className="truncate font-medium">
                      {t("ปลายทาง:", "Target:")} {floorReminderText}
                    </span>
                  </div>
                )}

                {/* Minimal 1-line footer strip (hidden on final step; never repeats landmark already in instruction) */}
                {showTourFooter && (
                  <div className="px-3.5 py-1.5 bg-[#084440] border-t border-white/10 text-xs text-teal-100/95 flex items-center justify-between gap-2">
                    {nextStep ? (
                      <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                        <span className="text-teal-200/80 shrink-0">
                          {t("ถัดไป:", "Next:")}
                        </span>
                        <DirectionIcon
                          kind={nextStep.direction}
                          className="w-3.5 h-3.5 text-white shrink-0"
                        />
                        <span className="truncate font-medium text-white">
                          {nextStep.title}
                        </span>
                      </span>
                    ) : (
                      <span />
                    )}

                    {dedupedNearbyLabel && (
                      <span className="inline-flex items-center gap-1 min-w-0 truncate text-teal-100/90 shrink">
                        <MapPin className="w-3 h-3 text-teal-300 shrink-0" />
                        <span className="truncate">{dedupedNearbyLabel}</span>
                      </span>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Sleek 2px overall simulation progress bar */}
            <div className="h-[2px] w-full bg-white/12">
              <div
                className="h-full bg-teal-300 transition-[width] duration-300 ease-out"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        ) : (
          /* Real GPS Navigation Top Banner — Left-Anchored on Desktop, Slim Full-Width on Mobile */
          <div className="pointer-events-auto w-full rounded-2xl bg-[#0B5C56]/98 md:bg-[#0B5C56]/95 md:backdrop-blur-md text-white shadow-[0_10px_28px_rgba(15,23,42,0.26)] border border-white/15 overflow-hidden transition-colors duration-200">
            {isTurnBannerCollapsed ? (
              <button
                type="button"
                onClick={() =>
                  canOpenArrivalGuide
                    ? onOpenArrivalGuide?.()
                    : setIsTurnBannerCollapsed(false)
                }
                aria-expanded={canOpenArrivalGuide ? undefined : false}
                aria-label={
                  canOpenArrivalGuide
                    ? t("เปิดคู่มือชั้นและแผนกในอาคาร", "Open indoor floor guide")
                    : t("ขยายแถบคำแนะนำเส้นทาง", "Expand turn instruction banner")
                }
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer select-none text-left hover:bg-white/[0.05] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-300"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-7 h-7 rounded-lg bg-white/12 flex items-center justify-center shrink-0">
                    {hasArrived ? (
                      <CheckCircle2 className="w-5 h-5 text-teal-300 shrink-0" />
                    ) : (
                      <DirectionIcon
                        kind={bannerDirection}
                        className="w-5 h-5 text-teal-300 shrink-0"
                      />
                    )}
                  </div>
                  <span className="font-heading text-base font-bold leading-none tabular-nums text-white shrink-0">
                    {bannerHeadline}
                  </span>
                  <span className="text-sm text-teal-50/95 truncate">
                    {canOpenArrivalGuide
                      ? displayTargetName
                      : conciseTurnAction}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {canOpenArrivalGuide ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-white text-[#0B5C56] px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shadow-xs">
                      <Building2 className="w-3 h-3 shrink-0" />
                      <span>{t("ดูคู่มือชั้น", "Floor Guide")}</span>
                    </span>
                  ) : (
                    <>
                      {totalStepsCount > 0 && (
                        <span className="text-[11px] text-teal-200/85 tabular-nums shrink-0">
                          {stepDisplayCurrent}/{stepDisplayTotal}
                        </span>
                      )}
                      <ChevronDown className="w-4 h-4 text-teal-100 shrink-0" />
                    </>
                  )}
                </div>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    canOpenArrivalGuide
                      ? onOpenArrivalGuide?.()
                      : setIsTurnBannerCollapsed(true)
                  }
                  aria-expanded={canOpenArrivalGuide ? undefined : true}
                  aria-label={
                    canOpenArrivalGuide
                      ? t("เปิดคู่มือชั้นและแผนกในอาคาร", "Open indoor floor guide")
                      : t("ย่อแถบคำแนะนำเส้นทาง", "Collapse turn instruction banner")
                  }
                  className="w-full px-3.5 py-2.5 md:px-4 md:py-3 flex items-center gap-3 text-left cursor-pointer select-none hover:bg-white/[0.04] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-300"
                >
                  <div className="w-10 h-10 md:w-11 md:h-11 rounded-xl bg-white/12 flex items-center justify-center shrink-0">
                    {hasArrived ? (
                      <CheckCircle2 className="w-5 h-5 md:w-6 md:h-6 text-emerald-200" />
                    ) : (
                      <DirectionIcon
                        kind={bannerDirection}
                        className="w-5 h-5 md:w-6 md:h-6 text-white"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-heading text-lg md:text-xl font-semibold leading-tight tracking-tight tabular-nums truncate">
                        {bannerHeadline}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canOpenArrivalGuide ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-white text-[#0B5C56] px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shadow-xs">
                            <Building2 className="w-3 h-3 shrink-0" />
                            <span>{t("ดูคู่มือชั้น", "Floor Guide")}</span>
                          </span>
                        ) : (
                          <>
                            {totalStepsCount > 0 && (
                              <span className="shrink-0 text-[11px] font-medium text-teal-100 bg-white/12 px-2 py-0.5 rounded-full tabular-nums">
                                {isManualStepMode
                                  ? t(
                                      `ทีละขั้นตอน · ${stepDisplayCurrent}/${stepDisplayTotal}`,
                                      `Step · ${stepDisplayCurrent}/${stepDisplayTotal}`
                                    )
                                  : `${stepDisplayCurrent}/${stepDisplayTotal}`}
                              </span>
                            )}
                            <span className="w-7 h-7 rounded-lg hover:bg-white/10 text-teal-100 flex items-center justify-center shrink-0 transition-colors">
                              <ChevronUp className="w-4 h-4" />
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <p className="text-[13px] md:text-sm font-medium text-teal-50/95 leading-snug mt-0.5 line-clamp-2">
                      {bannerInstruction}
                    </p>
                  </div>
                </button>

                {/* Floor Target Reminder Chip inside Real GPS Navigation HUD */}
                {floorReminderText && (
                  <div className="px-3.5 py-1.5 bg-[#094D47] border-t border-white/10 flex items-center gap-1.5 text-xs text-emerald-100">
                    <Navigation className="w-3 h-3 text-emerald-300 shrink-0" />
                    <span className="truncate font-medium">
                      {t("ปลายทาง:", "Target:")} {floorReminderText}
                    </span>
                  </div>
                )}

                {isAutoRerouting ? (
                  <div className="bg-[#084440] px-3.5 py-1.5 text-xs font-medium text-teal-100 flex items-center gap-2 border-t border-white/10">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-200 shrink-0" />
                    <span className="truncate">
                      {t("กำลังคำนวณเส้นทางใหม่...", "Recalculating route...")}
                    </span>
                  </div>
                ) : autoRerouteError ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="bg-amber-950/90 px-3.5 py-1.5 text-xs font-medium text-amber-100 flex items-center gap-2 border-t border-amber-400/25"
                  >
                    <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="truncate">{autoRerouteError}</span>
                  </div>
                ) : !hasArrived && !isSimulatingWalk && !isRouteLocked && offPathDistanceM >= 8 ? (
                  <div className="bg-[#094D47] px-3.5 py-1.5 text-xs font-medium text-teal-50 flex items-center gap-2 border-t border-white/10">
                    <Footprints className="w-3.5 h-3.5 text-teal-200 shrink-0" />
                    <span className="truncate">
                      {t(
                        `เดินตามเส้นประเข้าสู่ทางเดินหลักอีก ${formatDistance(Math.round(offPathDistanceM), "th")}`,
                        `Follow dashed line ${formatDistance(Math.round(offPathDistanceM), "en")} to join walkway`
                      )}
                    </span>
                  </div>
                ) : (
                  showRealNavFooter && (
                    <div className="bg-[#084440] px-3.5 py-1.5 text-xs text-teal-100/95 flex items-center justify-between gap-2 border-t border-white/10">
                      {footerStep ? (
                        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                          <span className="text-teal-200/80 shrink-0">
                            {t("ถัดไป:", "Next:")}
                          </span>
                          <DirectionIcon
                            kind={footerStep.direction}
                            className="w-3.5 h-3.5 text-white shrink-0"
                          />
                          <span className="truncate font-medium text-white">
                            {footerStep.title}
                          </span>
                        </span>
                      ) : (
                        <span />
                      )}
                      {dedupedNearbyLabel && (
                        <span className="inline-flex items-center gap-1 min-w-0 truncate text-teal-100/90 shrink">
                          <MapPin className="w-3 h-3 text-teal-300 shrink-0" />
                          <span className="truncate">{dedupedNearbyLabel}</span>
                        </span>
                      )}
                    </div>
                  )
                )}
              </>
            )}

            {/* Sleek 2px overall navigation progress bar */}
            <div className="h-[2px] w-full bg-white/12">
              <div
                className="h-full bg-teal-300 transition-[width] duration-300 ease-out"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {/* Calm, Non-Alarming Offline Badge, Indoor Signal Pill, GPS-Denied Manual Step Offer & Start-Point Guard Stack (Real Navigation Only) */}
        {!isGuidedTourMode &&
          !isSimulatingWalk &&
          !hasArrived &&
          (isOffline ||
            (!isManualStepMode && showWeakSignalPill) ||
            (!isManualStepMode &&
              Boolean(gpsUnavailableReason) &&
              Boolean(onEnableManualStepMode)) ||
            (!isManualStepMode &&
              showStartGuard &&
              Boolean(onChooseManualOrigin))) && (
            <div className="mt-2 flex flex-col items-center gap-1.5">
              {isOffline && (
                <div
                  role="status"
                  aria-live="polite"
                  className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-slate-900/94 md:bg-slate-900/88 md:backdrop-blur-md text-amber-100 border border-amber-400/25 text-xs px-3 py-1.5 shadow-md max-w-full"
                >
                  <CloudOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span className="truncate">
                    {t(
                      "ออฟไลน์ · นำทางต่อด้วยเส้นทางที่โหลดไว้",
                      "Offline · Continuing with loaded route"
                    )}
                  </span>
                </div>
              )}

              {!isManualStepMode &&
                (gpsUnavailableReason || showWeakSignalPill) &&
                onEnableManualStepMode && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="pointer-events-auto inline-flex min-w-0 flex-wrap justify-center items-center gap-1.5 rounded-2xl bg-white/98 md:bg-white/95 md:backdrop-blur-md border border-teal-200 text-slate-700 text-xs pl-3 pr-1.5 py-1 shadow-md max-w-full"
                  >
                    {gpsUnavailableReason
                      ? <ListOrdered className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      : <WifiOff className="w-3.5 h-3.5 shrink-0" />}
                    <span className="min-w-0 break-words">
                      {gpsUnavailableReason === "permission_denied"
                        ? t("ไม่ได้เปิดสิทธิ์ GPS", "GPS permission denied")
                        : gpsUnavailableReason
                          ? t("ไม่พบสัญญาณ GPS", "GPS unavailable")
                          : t("สัญญาณ GPS อ่อน", "Weak GPS")}
                    </span>
                    <button
                      type="button"
                      onClick={onEnableManualStepMode}
                      className="min-h-10 max-w-full rounded-full bg-[#0F766E] hover:bg-[#115E59] text-white px-3 py-1 text-xs font-semibold cursor-pointer transition-colors"
                    >
                      {t("ดูทีละขั้น", "View steps")}
                    </button>
                  </div>
                )}

              {!isManualStepMode && showWeakSignalPill && !onEnableManualStepMode && (
                <div
                  role="status"
                  aria-live="polite"
                  className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-slate-900/94 md:bg-slate-900/85 md:backdrop-blur-md text-slate-100 border border-white/10 text-xs px-3 py-1.5 shadow-md max-w-full"
                >
                  <WifiOff className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                  <span className="truncate">
                    {t(
                      "สัญญาณใต้อาคารอ่อน · เดินตามเส้นสีฟ้าและป้ายอาคาร",
                      "Weak indoor GPS · Follow blue route & building signs"
                    )}
                  </span>
                </div>
              )}

              {!isManualStepMode && showStartGuard && onChooseManualOrigin && (
                <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-white/98 md:bg-white/95 md:backdrop-blur-md border border-slate-200/90 text-slate-700 text-xs pl-3 pr-1.5 py-1 shadow-md max-w-full">
                  <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span className="truncate">
                    {gpsAccuracyMeters !== null
                      ? t(
                          `ตำแหน่งเริ่มต้นคลาดเคลื่อน ~${gpsAccuracyMeters} ม.`,
                          `Start GPS ~${gpsAccuracyMeters}m radius`
                        )
                      : t("ตำแหน่งเริ่มต้นอาจคลาดเคลื่อน", "Start point may be approximate")}
                  </span>
                  <button
                    type="button"
                    onClick={onChooseManualOrigin}
                    className="shrink-0 rounded-full bg-[#0F766E] hover:bg-[#115E59] text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
                  >
                    {t("เลือกจุดเริ่มต้นเอง", "Pick start")}
                  </button>
                  {onDismissLowAccuracyStartGuard && (
                    <button
                      type="button"
                      onClick={onDismissLowAccuracyStartGuard}
                      aria-label={t("ปิดคำแนะนำจุดเริ่มต้น", "Dismiss start-point helper")}
                      className="w-6 h-6 rounded-full hover:bg-slate-100 text-slate-500 hover:text-slate-700 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
      </div>

      {/* 2. Bottom Stack — Centered horizontally on Desktop (w-[360px]); Mobile: Compact Inset (inset-x-3 bottom-3) */}
      <div className="fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] inset-x-3 md:bottom-4 md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-[360px] z-[540] flex flex-col items-end md:items-center pointer-events-none">
        {/* Recenter / Follow Avatar Pill: Right-aligned on Mobile (thumb-friendly), Left-aligned above dock on Desktop */}
        {!followUser && !isManualStepMode && (
          <div className="mb-2 pointer-events-auto">
            <button
              type="button"
              onClick={onRecenter}
              title={
                isGuidedTourMode || isSimulatingWalk
                  ? t("ตามตัวละครต่อ", "Follow avatar")
                  : t("ตามตำแหน่งต่อ", "Follow location")
              }
              aria-label={
                isGuidedTourMode || isSimulatingWalk
                  ? t("ตามตัวละครต่อ", "Follow avatar")
                  : t("ตามตำแหน่งต่อ", "Follow location")
              }
              className="min-h-[36px] md:min-h-[34px] px-3 py-1.5 rounded-full bg-white/96 border border-slate-200/90 shadow-md hover:bg-white text-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-1"
            >
              <LocateFixed className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="whitespace-nowrap">
                {isGuidedTourMode || isSimulatingWalk
                  ? t("ตามตัวละครต่อ", "Follow avatar")
                  : t("ตามตำแหน่งต่อ", "Follow location")}
              </span>
            </button>
          </div>
        )}

        {isGuidedTourMode ? (
          /* Refined Frosted-White Bottom Control Dock (fits cleanly inside 360px desktop & mobile) */
          <div className="pointer-events-auto w-full rounded-2xl bg-white/96 border border-slate-200/80 shadow-[0_8px_30px_rgba(15,23,42,0.12)] overflow-hidden">
            {/* Top row: Destination + Primary Teal CTA + Close */}
            <div className="px-3.5 py-2.5 md:px-4 md:py-3 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {displayTargetName}
                </p>
                {floorReminderText && (
                  <p className="text-[11.5px] font-semibold text-[#047857] truncate mt-0.5">
                    {floorReminderText}
                  </p>
                )}
                <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                  {hasArrived
                    ? t("จำลองเส้นทางครบแล้ว", "Tour completed")
                    : t(
                        `เหลือ ${formatDistance(remainingDistanceM, "th")} · ประมาณ ${formatMinutes(remainingMinutes, "th")}`,
                        `${formatDistance(remainingDistanceM, "en")} left · ~${formatMinutes(remainingMinutes, "en")}`
                      )}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {onSwitchToRealNavigation && (
                  <button
                    type="button"
                    onClick={onSwitchToRealNavigation}
                    aria-label={t(
                      "เริ่มนำทางจริงด้วย GPS",
                      "Start real GPS navigation"
                    )}
                    className="min-h-[38px] md:min-h-[34px] bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium px-3 py-1.5 rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-1"
                  >
                    <Navigation className="w-3.5 h-3.5 shrink-0" />
                    <span className="whitespace-nowrap">
                      {t("เริ่มนำทางจริง", "Navigate")}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onEndNavigation}
                  title={t("ปิดโหมดจำลอง", "Close tour")}
                  aria-label={t("ปิดโหมดจำลองเส้นทาง", "Close 3D guided tour")}
                  className="w-9 h-9 md:w-8 md:h-8 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Bottom playback strip: Transport controls + iOS Segmented Speed + Audio */}
            <div className="px-3.5 py-2 md:px-4 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2">
              {/* Left: Transport controls (40px touch target on mobile, 32px crisp on desktop) */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onTourPrevStep}
                  disabled={isAtFirstStep}
                  title={t("ขั้นก่อนหน้า", "Previous step")}
                  aria-label={t("ไปยังขั้นก่อนหน้า", "Go to previous step")}
                  className="w-9 h-9 md:w-8 md:h-8 rounded-lg text-slate-600 hover:bg-slate-200/70 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                >
                  <SkipBack className="w-4 h-4" />
                </button>

                {hasArrived ? (
                  <button
                    type="button"
                    onClick={onTourReplay}
                    title={t("ดูจำลองซ้ำ", "Replay tour")}
                    aria-label={t("ดูจำลองเส้นทางซ้ำ", "Replay 3D guided tour")}
                    className="w-9 h-9 md:w-8 md:h-8 rounded-full bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 focus-visible:ring-offset-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onToggleSimulateWalk}
                    title={
                      isSimulatingWalk
                        ? t("หยุดชั่วคราว", "Pause tour")
                        : t("เล่นต่อ", "Resume tour")
                    }
                    aria-label={
                      isSimulatingWalk
                        ? t("หยุดจำลองชั่วคราว", "Pause 3D guided tour")
                        : t("เล่นจำลองต่อ", "Resume 3D guided tour")
                    }
                    className="w-9 h-9 md:w-8 md:h-8 rounded-full bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 focus-visible:ring-offset-1"
                  >
                    {isSimulatingWalk ? (
                      <Pause className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5 ml-0.5" />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={onTourNextStep}
                  disabled={isAtLastStep}
                  title={t("ขั้นถัดไป", "Next step")}
                  aria-label={t("ไปยังขั้นถัดไป", "Go to next step")}
                  className="w-9 h-9 md:w-8 md:h-8 rounded-lg text-slate-600 hover:bg-slate-200/70 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>

              {/* Right: iOS Segmented Speed Control + Audio Toggle */}
              <div className="flex items-center gap-1">
                <div
                  className="bg-slate-200/70 p-0.5 rounded-lg flex items-center text-xs font-medium"
                  role="group"
                  aria-label={t("ความเร็วการจำลองเดิน", "Tour playback speed")}
                >
                  {([1, 2, 3] as const).map((spd) => {
                    const active = tourSpeed === spd;
                    return (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => onChangeTourSpeed?.(spd)}
                        aria-label={t(
                          `ตั้งความเร็ว ${spd} เท่า`,
                          `Set speed to ${spd}x`
                        )}
                        aria-pressed={active}
                        className={`min-h-[30px] md:min-h-[26px] px-2.5 py-1 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 ${
                          active
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        {spd}x
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={onToggleVoice}
                  title={
                    voiceEnabled
                      ? t("ปิดเสียงแนะนำ", "Mute voice guidance")
                      : t("เปิดเสียงแนะนำ", "Enable voice guidance")
                  }
                  aria-label={
                    voiceEnabled
                      ? t("ปิดเสียงแนะนำ", "Mute voice guidance")
                      : t("เปิดเสียงแนะนำ", "Enable voice guidance")
                  }
                  className={`w-9 h-9 md:w-8 md:h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${
                    voiceEnabled
                      ? "text-slate-700 hover:bg-slate-200/70"
                      : "text-slate-400 hover:bg-slate-200/70"
                  }`}
                >
                  {voiceEnabled ? (
                    <Volume2 className="w-4 h-4" />
                  ) : (
                    <VolumeX className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : isManualStepMode ? (
          /* GPS-Denied / Unavailable Manual Step-by-Step Control Dock */
          <div className="pointer-events-auto w-full rounded-2xl bg-white/96 border border-slate-200/80 shadow-[0_8px_30px_rgba(15,23,42,0.12)] overflow-hidden">
            <div className="px-3.5 py-2.5 md:px-4 md:py-3 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {displayTargetName}
                </p>
                <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                  {t(
                    `โหมดดูเส้นทางทีละขั้นตอน · ขั้นที่ ${stepDisplayCurrent}/${stepDisplayTotal}`,
                    `Step-by-step mode · Step ${stepDisplayCurrent}/${stepDisplayTotal}`
                  )}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onExitManualStepMode && (
                  <button
                    type="button"
                    onClick={onExitManualStepMode}
                    title={t("ลองกลับไปใช้ GPS", "Retry live GPS")}
                    aria-label={t("ลองกลับไปใช้ GPS", "Retry live GPS")}
                    className="min-h-[36px] px-2.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <LocateFixed className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("ลองใช้ GPS", "Use GPS")}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onEndNavigation}
                  title={t("สิ้นสุดการนำทาง", "End navigation")}
                  aria-label={t("สิ้นสุดการนำทาง", "End navigation")}
                  className="min-h-[36px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("สิ้นสุด", "End")}</span>
                </button>
              </div>
            </div>

            <div className="px-3.5 py-2 md:px-4 bg-slate-50/85 border-t border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1">
                <button
                  type="button"
                  onClick={onManualPrevStep}
                  disabled={isAtFirstStep}
                  aria-label={t("ขั้นตอนก่อนหน้า", "Previous step")}
                  className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4 shrink-0" />
                  <span>{t("ก่อนหน้า", "Previous")}</span>
                </button>
                <button
                  type="button"
                  onClick={onManualNextStep}
                  disabled={isAtLastStep}
                  aria-label={t("ขั้นตอนถัดไป", "Next step")}
                  className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <span>{t("ถัดไป", "Next")}</span>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>
              </div>

              <button
                type="button"
                onClick={onToggleVoice}
                title={
                  voiceEnabled
                    ? t("ปิดเสียงนำทาง", "Mute voice guidance")
                    : t("เปิดเสียงนำทาง", "Enable voice guidance")
                }
                aria-label={
                  voiceEnabled
                    ? t("ปิดเสียงนำทาง", "Mute voice guidance")
                    : t("เปิดเสียงนำทาง", "Enable voice guidance")
                }
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  voiceEnabled
                    ? "bg-teal-50 text-teal-700 hover:bg-teal-100"
                    : "bg-slate-100 text-slate-400 hover:bg-slate-200"
                }`}
              >
                {voiceEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        ) : (
          /* Real GPS Navigation Bottom Bar — Left-Anchored on Desktop, Compact Full-Width on Mobile */
          <div className="pointer-events-auto w-full rounded-2xl bg-white/96 border border-slate-200/80 shadow-[0_8px_30px_rgba(15,23,42,0.12)] px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="font-heading text-xl font-bold text-teal-700 leading-none tabular-nums whitespace-nowrap shrink-0">
                  {hasArrived
                    ? t("ถึงแล้ว", "Arrived")
                    : formatMinutes(remainingMinutes, lang)}
                </span>
                <span className="text-xs font-medium text-slate-500 tabular-nums truncate">
                  {hasArrived
                    ? formatDistance(0, lang)
                    : t(
                        `${formatDistance(remainingDistanceM, "th")} · ถึง ${arrivalTimeText}`,
                        `${formatDistance(remainingDistanceM, "en")} · ETA ${arrivalTimeText}`
                      )}
                </span>
              </div>
              <p className="text-xs font-medium text-slate-700 truncate mt-1">
                {displayTargetName}
              </p>
              {floorReminderText && (
                <p className="text-[11px] font-semibold text-[#047857] truncate mt-0.5">
                  {floorReminderText}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onToggleVoice}
                title={
                  voiceEnabled
                    ? t("ปิดเสียงนำทาง", "Mute voice guidance")
                    : t("เปิดเสียงนำทาง", "Enable voice guidance")
                }
                aria-label={
                  voiceEnabled
                    ? t("ปิดเสียงนำทาง", "Mute voice guidance")
                    : t("เปิดเสียงนำทาง", "Enable voice guidance")
                }
                className={`w-10 h-10 md:w-9 md:h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
                  voiceEnabled
                    ? "bg-teal-50 text-teal-700 hover:bg-teal-100"
                    : "bg-slate-100 text-slate-400 hover:bg-slate-200"
                }`}
              >
                {voiceEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={onEndNavigation}
                title={t("สิ้นสุดการนำทาง", "End navigation")}
                aria-label={t("สิ้นสุดการนำทาง", "End navigation")}
                className="min-h-[40px] md:min-h-[36px] px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-1"
              >
                <X className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">{t("สิ้นสุด", "End")}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export default memo(ActiveNavigationOverlay);
