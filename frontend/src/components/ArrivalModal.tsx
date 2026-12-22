"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Info,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  RotateCcw,
  Search,
  Square,
  Volume2,
  X,
} from "lucide-react";
import {
  getBuildingImages,
  type Category,
  type Department,
  type MapNode,
} from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import { classifyBuilding, resolveBuildingStatus } from "@/lib/hospital";
import {
  findMatchingDepartment,
  getFloorKeyForDepartment,
  normalizeFloorInfo,
  parseDepartmentContact,
} from "@/lib/departmentGrouping";
import {
  speakLongNavigationText,
  stopThaiNavigationSpeech,
  unlockSpeechSynthesis,
  type LongSpeechPlaybackState,
} from "@/lib/navigation";
import {
  formatDistance,
  formatFloorCount,
  getBuildingName,
  getDepartmentName,
  translateFloor,
  translateHours,
  translateMultiline,
  translateText,
} from "@/lib/hospitalTranslations";
import PublicDepartmentFloorList from "./PublicDepartmentFloorList";

type ReadAloudSource = "summary" | "indoor_guide" | null;

interface ArrivalModalProps {
  building: MapNode;
  categories?: Category[];
  distanceMeters: number;
  mode?: "navigation" | "tour";
  selectedTargetDepartment?: Department | null;
  onSelectDepartment?: (dept: Department) => void;
  onMinimize: () => void;
  onFinishNavigation: () => void;
  onSearchAnother: () => void;
  onSwitchToRealNavigation?: () => void;
  onReplayTour?: () => void;
}

export default function ArrivalModal({
  building,
  categories,
  distanceMeters,
  mode = "navigation",
  selectedTargetDepartment = null,
  onSelectDepartment,
  onMinimize,
  onFinishNavigation,
  onSearchAnother,
  onSwitchToRealNavigation,
  onReplayTour,
}: ArrivalModalProps) {
  const { lang, t } = useLanguage();
  const [photoIdx, setPhotoIdx] = useState(0);
  const [activeReadSource, setActiveReadSource] =
    useState<ReadAloudSource>(null);
  const [playbackState, setPlaybackState] =
    useState<LongSpeechPlaybackState>("idle");
  const readRequestTokenRef = useRef<number>(0);
  const hasStartedReadAloudRef = useRef<boolean>(false);

  const badge = classifyBuilding(building, categories);
  const images = useMemo(() => getBuildingImages(building), [building]);
  const buildingName = getBuildingName(building, lang);
  const distanceLabel = formatDistance(distanceMeters, lang);
  const departments = useMemo(
    () => building.departments ?? [],
    [building.departments]
  );

  // Match against refreshed building.departments by ID or normalized name + floor key
  const resolvedTargetDepartment = useMemo(() => {
    if (!selectedTargetDepartment) return null;
    return (
      findMatchingDepartment(departments, selectedTargetDepartment) ??
      selectedTargetDepartment
    );
  }, [departments, selectedTargetDepartment]);

  const selectedFloorInfo = resolvedTargetDepartment
    ? normalizeFloorInfo(resolvedTargetDepartment.floor)
    : null;
  const selectedFloorKey = getFloorKeyForDepartment(resolvedTargetDepartment);
  const selectedFloorLabel = selectedFloorInfo
    ? selectedFloorInfo.isUnspecified
      ? ""
      : lang === "en"
      ? selectedFloorInfo.isCustom
        ? translateFloor(selectedFloorInfo.labelEn, "en") ||
          translateText(selectedFloorInfo.labelEn, "en")
        : selectedFloorInfo.labelEn
      : selectedFloorInfo.labelTh
    : "";
  const selectedDeptName = resolvedTargetDepartment
    ? getDepartmentName(resolvedTargetDepartment, lang)
    : "";
  const selectedDeptHours = resolvedTargetDepartment?.operating_hours
    ? translateHours(resolvedTargetDepartment.operating_hours, lang)
    : "";
  const selectedDeptContact = parseDepartmentContact(
    resolvedTargetDepartment?.phone
  );

  const floorRangeLabel = building.floor_range
    ? lang === "en"
      ? /ชั้น/.test(building.floor_range)
        ? formatFloorCount(building.floor_range, lang)
        : translateFloor(building.floor_range, lang)
      : `ชั้น ${building.floor_range}`
    : "";

  const resolvedStatus = resolveBuildingStatus(
    building.service_status,
    building.status_color
  );
  const statusBadge = {
    label: resolvedStatus.isCustom
      ? resolvedStatus.label
      : t(resolvedStatus.label, resolvedStatus.labelEn),
    badgeStyle: resolvedStatus.badgeStyle,
    dotStyle: resolvedStatus.dotStyle,
  };

  const indoorGuideDisplayText = building.indoor_guide
    ? translateMultiline(building.indoor_guide, lang)
    : t(
        "สามารถสอบถามจุดประชาสัมพันธ์หรือเจ้าหน้าที่บริเวณโถงชั้น 1 เพื่อไปยังห้องตรวจหรือหอผู้ป่วยที่ต้องการ",
        "Please ask the information desk or staff in the 1st-floor lobby for directions to your clinic or ward."
      );

  const summarySpokenText = useMemo(() => {
    const rawGuide = building.indoor_guide
      ? translateMultiline(building.indoor_guide, lang).trim()
      : "";

    if (lang === "en") {
      const base = resolvedTargetDepartment
        ? selectedFloorLabel
          ? `You have arrived at ${buildingName}. ${selectedDeptName} is on ${selectedFloorLabel}.`
          : `You have arrived at ${buildingName}. Your selected destination is ${selectedDeptName}.`
        : `You have arrived at ${buildingName}.`;
      if (rawGuide) {
        return `${base} Additional indoor guide: ${rawGuide}`;
      }
      return resolvedTargetDepartment
        ? base
        : `${base} ${indoorGuideDisplayText}`;
    }

    const base = resolvedTargetDepartment
      ? selectedFloorLabel
        ? `คุณถึง${buildingName}แล้ว แผนก${selectedDeptName} อยู่ที่${selectedFloorLabel}`
        : `คุณถึง${buildingName}แล้ว แผนกปลายทางของคุณคือ ${selectedDeptName}`
      : `คุณถึง${buildingName}แล้ว`;
    if (rawGuide) {
      return `${base}\nคำแนะนำเพิ่มเติม ${rawGuide}`;
    }
    return resolvedTargetDepartment
      ? base
      : `${base} ${indoorGuideDisplayText}`;
  }, [
    building.indoor_guide,
    buildingName,
    indoorGuideDisplayText,
    lang,
    selectedDeptName,
    selectedFloorLabel,
    resolvedTargetDepartment,
  ]);

  // Only halt read-aloud on unmount if this sheet actually started reading aloud
  // (never cuts off the active navigation "You have arrived" announcement on mount/StrictMode)
  useEffect(() => {
    return () => {
      if (hasStartedReadAloudRef.current) {
        hasStartedReadAloudRef.current = false;
        readRequestTokenRef.current += 1;
        stopThaiNavigationSpeech();
      }
    };
  }, []);

  const stopReadAloud = () => {
    readRequestTokenRef.current += 1;
    hasStartedReadAloudRef.current = false;
    setActiveReadSource(null);
    setPlaybackState("idle");
    stopThaiNavigationSpeech();
  };

  const handleToggleReadAloud = (
    source: Exclude<ReadAloudSource, null>,
    textToRead: string
  ) => {
    if (activeReadSource === source && playbackState !== "idle") {
      stopReadAloud();
      return;
    }

    // Unlock HTMLAudioElement & Web Speech synchronously inside the tap gesture
    unlockSpeechSynthesis();

    const token = ++readRequestTokenRef.current;
    hasStartedReadAloudRef.current = true;
    setActiveReadSource(source);
    setPlaybackState("loading");

    speakLongNavigationText(textToRead, {
      lang,
      onStateChange: (nextState) => {
        if (readRequestTokenRef.current !== token) return;
        setPlaybackState(nextState);
        if (nextState === "idle") {
          hasStartedReadAloudRef.current = false;
          setActiveReadSource(null);
        }
      },
    });
  };

  const handleMinimize = () => {
    if (hasStartedReadAloudRef.current || activeReadSource !== null) {
      stopReadAloud();
    } else {
      stopThaiNavigationSpeech();
    }
    onMinimize();
  };

  const handleFinish = () => {
    stopReadAloud();
    onFinishNavigation();
  };

  const handleSearchOther = () => {
    stopReadAloud();
    onSearchAnother();
  };

  const handleSwitchReal = () => {
    stopReadAloud();
    onSwitchToRealNavigation?.();
  };

  const handleReplay = () => {
    stopReadAloud();
    onReplayTour?.();
  };

  const isSummaryLoading =
    activeReadSource === "summary" && playbackState === "loading";
  const isSummaryPlaying =
    activeReadSource === "summary" && playbackState === "playing";
  const isGuideLoading =
    activeReadSource === "indoor_guide" && playbackState === "loading";
  const isGuidePlaying =
    activeReadSource === "indoor_guide" && playbackState === "playing";

  const safePhotoIdx =
    images.length > 0 ? Math.max(0, Math.min(photoIdx, images.length - 1)) : 0;

  const renderDestinationOrOverviewCard = (viewport: "mobile" | "desktop") => {
    if (resolvedTargetDepartment) {
      return (
        <section
          aria-label={t("จุดหมายปลายทางของคุณ", "Your destination floor")}
          className="rounded-2xl border-2 border-emerald-500 bg-emerald-50/75 p-4 shadow-sm ring-2 ring-emerald-500/15 space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{t("จุดหมายของคุณ", "Your Destination")}</span>
              </span>
              <h3 className="font-heading text-base sm:text-[17px] font-bold text-emerald-950 leading-snug break-words">
                {selectedDeptName}
              </h3>
            </div>

            {selectedFloorLabel && (
              <div className="shrink-0 rounded-xl bg-emerald-600 text-white px-3.5 py-2 text-center shadow-sm">
                <span className="block font-heading text-lg sm:text-xl font-extrabold leading-none whitespace-nowrap">
                  {selectedFloorLabel}
                </span>
              </div>
            )}
          </div>

          {(selectedDeptHours || selectedDeptContact.kind !== "none") && (
            <div className="pt-2.5 border-t border-emerald-200/80 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-emerald-900">
              {selectedDeptHours && (
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="break-words font-medium">
                    {selectedDeptHours}
                  </span>
                </span>
              )}
              {selectedDeptContact.kind === "callable" &&
              selectedDeptContact.telHref ? (
                <a
                  href={selectedDeptContact.telHref}
                  className="inline-flex items-center gap-1.5 font-bold text-emerald-800 hover:text-emerald-950 underline-offset-2 hover:underline tabular-nums"
                >
                  <Phone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>{selectedDeptContact.displayText}</span>
                </a>
              ) : selectedDeptContact.kind === "extension" ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800 tabular-nums">
                  <Phone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>
                    {t(
                      `ต่อ ${selectedDeptContact.displayText}`,
                      `Ext. ${selectedDeptContact.displayText}`
                    )}
                  </span>
                </span>
              ) : null}
            </div>
          )}
        </section>
      );
    }

    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <Building2 className="w-4 h-4 text-[#0F766E] shrink-0" />
            <span>{t("ข้อมูลอาคารปลายทาง", "Destination Building Overview")}</span>
          </div>
          <span
            title={statusBadge.label}
            style={statusBadge.badgeStyle}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border max-w-full"
          >
            <span
              style={statusBadge.dotStyle}
              className="w-1.5 h-1.5 rounded-full shrink-0"
            />
            <span className="truncate">{statusBadge.label}</span>
          </span>
        </div>

        <div className="flex items-center flex-wrap gap-2 text-xs text-slate-600">
          {floorRangeLabel && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold border border-slate-200/80">
              <Building2 className="w-3 h-3 text-slate-500 shrink-0" />
              <span>{floorRangeLabel}</span>
            </span>
          )}
          <span
            className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
            style={{
              color: badge.badgeStyle.text,
              backgroundColor: badge.badgeStyle.bg,
              borderColor: badge.badgeStyle.border,
            }}
          >
            {translateText(badge.badgeLabel, lang)}
          </span>
        </div>

        {departments.length > 0 && (
          <p className="text-xs text-slate-600 leading-relaxed flex items-start gap-1.5 pt-1 border-t border-slate-100">
            <MapPin className="w-3.5 h-3.5 text-[#0F766E] shrink-0 mt-0.5" />
            <span>
              {viewport === "desktop"
                ? t(
                    "แตะเลือกแผนกหรือห้องตรวจทางด้านซ้าย เพื่อไฮไลต์ชั้นปลายทางของคุณ",
                    "Select any clinic or department on the left to highlight its floor."
                  )
                : t(
                    "แตะเลือกแผนกหรือห้องตรวจด้านล่าง เพื่อไฮไลต์ชั้นปลายทางของคุณ",
                    "Tap any clinic or department below to highlight its floor."
                  )}
            </span>
          </p>
        )}
      </section>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="arrival-modal-title"
      onClick={handleMinimize}
      className="fixed inset-0 z-[1200] bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-2.5 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg md:max-w-3xl lg:max-w-4xl w-full max-h-[88dvh] flex flex-col overflow-hidden"
      >
        {/* ================= 1. COMPACT HORIZONTAL HEADER (SLIM ON DESKTOP) ================= */}
        <div className="shrink-0 relative bg-gradient-to-r from-[#0F766E] to-[#047857] text-white px-4 sm:px-5 py-3.5 rounded-t-3xl">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            {/* Left: Arrival Status + Title + Building Name */}
            <div className="flex items-start md:items-center gap-3 pr-11 md:pr-0 min-w-0">
              <div className="w-10 h-10 md:w-11 md:h-11 rounded-2xl bg-white text-[#047857] flex items-center justify-center shrink-0 shadow-md">
                <CheckCircle2 className="w-6 h-6" strokeWidth={2.4} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5">
                  <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-teal-100">
                    {mode === "tour" ? (
                      <>
                        <Compass className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {t(
                            "จำลองเส้นทาง 3D ครบแล้ว",
                            "3D Guided Tour Completed"
                          )}
                        </span>
                      </>
                    ) : (
                      <>
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {t(
                            `อยู่ในระยะ ${distanceLabel}`,
                            `Within ${distanceLabel}`
                          )}
                        </span>
                      </>
                    )}
                  </span>
                </div>
                <div className="flex flex-col md:flex-row md:items-baseline md:gap-2 mt-0.5">
                  <h2
                    id="arrival-modal-title"
                    className="font-heading text-lg md:text-xl font-bold leading-tight shrink-0"
                  >
                    {t("ถึงจุดหมายแล้ว", "You have arrived")}
                  </h2>
                  <p className="text-sm font-semibold text-teal-50/95 leading-snug break-words md:truncate">
                    {buildingName}
                  </p>
                </div>
              </div>
            </div>

            {/* Right: Voice Summary Button + Close Button (horizontal on desktop, full-width button on mobile) */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleToggleReadAloud("summary", summarySpokenText)
                }
                aria-pressed={isSummaryLoading || isSummaryPlaying}
                className={`w-full md:w-auto min-h-[42px] px-4 py-2 rounded-xl text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                  isSummaryPlaying
                    ? "bg-rose-600 hover:bg-rose-700 text-white"
                    : isSummaryLoading
                    ? "bg-white/90 text-[#0F766E]"
                    : "bg-white hover:bg-teal-50 text-[#0F766E]"
                }`}
              >
                {isSummaryLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>{t("กำลังเตรียมเสียง...", "Preparing audio...")}</span>
                  </>
                ) : isSummaryPlaying ? (
                  <>
                    <Square className="w-4 h-4 fill-current shrink-0" />
                    <span>{t("หยุดฟังเสียง", "Stop Audio")}</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-4 h-4 shrink-0" />
                    <span>
                      {t("ฟังสรุปชั้นปลายทาง", "Listen to Summary")}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleMinimize}
                title={t("ย่อชั่วคราวเพื่อดูแผนที่", "Minimize to view map")}
                aria-label={t(
                  "ย่อหน้าต่างคู่มือชั้นเพื่อดูแผนที่ด้านล่าง",
                  "Minimize indoor floor guide to inspect map"
                )}
                className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 text-white absolute top-3.5 right-3.5 md:static flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* ================= 2. RESPONSIVE BODY (MOBILE 1-COL STACK / DESKTOP 2-COL GRID) ================= */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain md:overflow-hidden p-4 sm:p-5 flex flex-col gap-4 md:grid md:grid-cols-12 md:gap-5">
          {/* Mobile-only Destination / Overview Card (placed above floor list so elderly patients see target floor immediately) */}
          <div className="md:hidden">
            {renderDestinationOrOverviewCard("mobile")}
          </div>

          {/* LEFT COLUMN (Desktop md:col-span-7): Single mounted PublicDepartmentFloorList in "arrival" mode */}
          <div className="md:col-span-7 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:pr-1.5 space-y-3">
            {/* Compact Building Subtitle & Badge */}
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-500 leading-snug min-w-0 truncate">
                {translateText(badge.subtitle, lang)}
              </p>
              <span
                className="shrink-0 whitespace-nowrap inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-bold border"
                style={{
                  color: badge.badgeStyle.text,
                  backgroundColor: badge.badgeStyle.bg,
                  borderColor: badge.badgeStyle.border,
                }}
              >
                {translateText(badge.badgeLabel, lang)}
              </span>
            </div>

            {departments.length > 0 ? (
              <PublicDepartmentFloorList
                departments={departments}
                mode="arrival"
                selectedDepartment={resolvedTargetDepartment}
                selectedDepartmentId={resolvedTargetDepartment?.id ?? null}
                highlightFloorKey={selectedFloorKey}
                autoScrollToSelected={Boolean(resolvedTargetDepartment)}
                onSelectDepartment={onSelectDepartment}
                titleTh={`แผนกและคลินิกทุกชั้นในอาคาร (${departments.length})`}
                titleEn={`All Floors & Departments (${departments.length})`}
              />
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 flex items-center gap-3 text-slate-600">
                <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-[#0F766E] flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <p className="text-xs leading-relaxed">
                  {t(
                    "ยังไม่มีรายการแผนกแยกตามชั้นสำหรับอาคารนี้ กรุณาดูคำแนะนำด้านข้างหรือสอบถามเจ้าหน้าที่บริเวณทางเข้า",
                    "No floor-by-floor directory is listed for this building yet. Check the indoor guide or ask staff at the entrance."
                  )}
                </p>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN (Desktop md:col-span-5): Destination Floor Card + Admin Indoor Guide + Photo */}
          <div className="md:col-span-5 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:pl-0.5 flex flex-col gap-3.5">
            {/* Desktop-only Destination / Overview Card */}
            <div className="hidden md:block">
              {renderDestinationOrOverviewCard("desktop")}
            </div>

            {/* Admin Indoor Guide Details + Accessible Read-Aloud Button */}
            <section className="rounded-2xl bg-slate-50 border border-slate-200/90 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                <div className="w-7 h-7 rounded-lg bg-teal-100 text-[#0F766E] flex items-center justify-center shrink-0">
                  <Info className="w-4 h-4" />
                </div>
                <span>
                  {t(
                    "คำแนะนำเพิ่มเติมภายในอาคาร",
                    "Additional Indoor Wayfinding Guide"
                  )}
                </span>
              </div>

              <p className="text-[14.5px] text-slate-900 leading-relaxed whitespace-pre-line">
                {indoorGuideDisplayText}
              </p>

              {/* Accessible Large Read-Aloud Button ("กดฟังคำแนะนำเพิ่มเติม") */}
              <button
                type="button"
                onClick={() =>
                  handleToggleReadAloud("indoor_guide", indoorGuideDisplayText)
                }
                aria-pressed={isGuideLoading || isGuidePlaying}
                className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${
                  isGuidePlaying
                    ? "bg-rose-600 hover:bg-rose-700 text-white focus-visible:ring-rose-500"
                    : isGuideLoading
                    ? "bg-teal-700/90 text-white focus-visible:ring-teal-600"
                    : "bg-[#0F766E] hover:bg-[#115E59] text-white focus-visible:ring-teal-600"
                }`}
              >
                {isGuideLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>{t("กำลังเตรียมเสียง...", "Preparing audio...")}</span>
                  </>
                ) : isGuidePlaying ? (
                  <>
                    <Square className="w-4 h-4 fill-current shrink-0" />
                    <span>{t("หยุดฟังเสียง", "Stop Audio")}</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-4 h-4 shrink-0" />
                    <span>
                      {t(
                        "กดฟังคำแนะนำเพิ่มเติม",
                        "Listen to Additional Indoor Guide"
                      )}
                    </span>
                  </>
                )}
              </button>
            </section>

            {/* Compact Exterior Building Photo Preview */}
            {images.length > 0 && (
              <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={images[safePhotoIdx] || images[0]}
                  alt={t(
                    `ภาพด้านหน้า ${buildingName}`,
                    `Front view of ${buildingName}`
                  )}
                  className="w-full h-36 object-cover"
                />
                {images.length > 1 && (
                  <>
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-slate-900/75 text-white text-[11px] font-bold tabular-nums">
                      {safePhotoIdx + 1} / {images.length}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoIdx((prev) =>
                          prev === 0 ? images.length - 1 : prev - 1
                        )
                      }
                      aria-label={t("รูปก่อนหน้า", "Previous photo")}
                      className="w-8 h-8 rounded-full bg-white/90 hover:bg-white text-slate-800 shadow absolute left-2 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoIdx((prev) =>
                          prev === images.length - 1 ? 0 : prev + 1
                        )
                      }
                      aria-label={t("รูปถัดไป", "Next photo")}
                      className="w-8 h-8 rounded-full bg-white/90 hover:bg-white text-slate-800 shadow absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ================= 3. STICKY BOTTOM FOOTER ACTIONS ================= */}
        <div className="shrink-0 border-t border-slate-100 bg-white/98 px-4 sm:px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          {mode === "tour" ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 md:flex md:items-center md:justify-end">
              {onReplayTour && (
                <button
                  type="button"
                  onClick={handleReplay}
                  className="min-h-[46px] px-5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer sm:order-2 md:order-1"
                >
                  <RotateCcw className="w-4 h-4 text-[#0F766E] shrink-0" />
                  <span>{t("เล่นจำลองซ้ำ", "Replay Tour")}</span>
                </button>
              )}
              {onSwitchToRealNavigation && (
                <button
                  type="button"
                  onClick={handleSwitchReal}
                  className="min-h-[46px] px-6 rounded-xl bg-[#0F766E] hover:bg-[#115E59] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer sm:order-1 md:order-2"
                >
                  <Navigation className="w-4 h-4 shrink-0" />
                  <span>{t("เริ่มนำทางจริง", "Start Real Navigation")}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 md:flex md:items-center md:justify-end">
              <button
                type="button"
                onClick={handleSearchOther}
                className="min-h-[46px] px-5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer sm:order-2 md:order-1"
              >
                <Search className="w-4 h-4 text-[#0F766E] shrink-0" />
                <span>{t("ค้นหาอาคารอื่น", "Search another building")}</span>
              </button>
              <button
                type="button"
                onClick={handleFinish}
                className="min-h-[46px] px-6 rounded-xl bg-[#0F766E] hover:bg-[#115E59] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer sm:order-1 md:order-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t("เสร็จสิ้นการนำทาง", "Finish Navigation")}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
