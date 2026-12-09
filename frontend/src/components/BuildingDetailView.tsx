"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Footprints,
  Image as ImageIcon,
  Info,
  MapPin,
  Maximize2,
  Navigation,
  Phone,
  Share2,
  Stethoscope,
  X,
} from "lucide-react";
import {
  getBuildingImages,
  type Category,
  type Department,
  type MapNode,
} from "@/lib/api";
import {
  calculateDistanceMeters,
  classifyBuilding,
  extractDepartmentItems,
  resolveBuildingStatus,
} from "@/lib/hospital";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatDistanceAndTimeLocalized,
  formatFloorCount,
  getBuildingName,
  getDepartmentName,
  translateFloor,
  translateHours,
  translateMultiline,
  translateText,
  type TranslationLang,
} from "@/lib/hospitalTranslations";
import BuildingPhotoGalleryModal from "./BuildingPhotoGalleryModal";

interface BuildingDetailViewProps {
  building: MapNode;
  categories?: Category[];
  originCoords: [number, number];
  onSelectRoute: (building: MapNode) => void;
  onBack?: () => void;
  onClose: () => void;
}

function shortFloorKey(raw: string): string {
  const cleaned = (raw || "").replace(/^ชั้น\s*/i, "").trim();
  return cleaned ? `ชั้น ${cleaned}` : "ทั่วไป";
}

function floorSortOrder(label: string): number {
  const up = label.replace(/^ชั้น\s*/i, "").trim().toUpperCase();
  if (up.startsWith("B")) return -1;
  if (up.startsWith("G")) return 0;
  const m = up.match(/\d+/);
  return m ? parseInt(m[0], 10) : 999;
}

function groupDepartmentsByFloor(depts: Department[], lang: TranslationLang) {
  const map = new Map<string, Department[]>();
  for (const d of depts) {
    const key = shortFloorKey(d.floor);
    const list = map.get(key) ?? [];
    list.push(d);
    map.set(key, list);
  }
  return Array.from(map.entries())
    .sort((a, b) => floorSortOrder(a[0]) - floorSortOrder(b[0]))
    .map(([key, items]) => ({
      key,
      floor:
        lang === "en"
          ? key === "ทั่วไป"
            ? "General"
            : translateFloor(key, lang)
          : key,
      items,
    }));
}

export default function BuildingDetailView({
  building,
  categories,
  originCoords,
  onSelectRoute,
  onBack,
  onClose,
}: BuildingDetailViewProps) {
  const { lang, t } = useLanguage();
  const [activeIdx, setActiveIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  const buildingName = getBuildingName(building, lang);
  const images = useMemo(() => getBuildingImages(building), [building]);
  const badge = useMemo(
    () => classifyBuilding(building, categories),
    [building, categories]
  );
  const subtitleText = badge.subtitle ? translateText(badge.subtitle, lang) : "";

  // Reset gallery index whenever user switches to another building
  useEffect(() => {
    setActiveIdx(0);
    setLightboxOpen(false);
    setCopiedShare(false);
  }, [building.id]);

  // Clamp activeIdx safely if image count changes
  const safeIdx =
    images.length > 0 ? Math.max(0, Math.min(activeIdx, images.length - 1)) : 0;

  const handlePrevImage = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (images.length <= 1) return;
    setActiveIdx((prev) => (prev - 1 + images.length) % images.length);
  };

  const handleNextImage = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (images.length <= 1) return;
    setActiveIdx((prev) => (prev + 1) % images.length);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (images.length <= 1) return;
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (images.length <= 1 || touchStartXRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const delta = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (delta > 40) {
      handlePrevImage();
    } else if (delta < -40) {
      handleNextImage();
    }
  };

  const handleShareBuilding = async () => {
    if (typeof window === "undefined") return;
    const shareUrl = `${window.location.origin}/?to=${building.id}`;
    const shareTitle = t(
      `${buildingName} — โรงพยาบาลสกลนคร`,
      `${buildingName} — Sakon Nakhon Hospital`
    );

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: shareTitle,
          text: t(
            `เส้นทางไป ${buildingName} โรงพยาบาลสกลนคร`,
            `Directions to ${buildingName}, Sakon Nakhon Hospital`
          ),
          url: shareUrl,
        });
        return;
      } catch {
        // User cancelled or share unsupported — fall through to clipboard
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2200);
    } catch {
      // Ignore clipboard failure
    }
  };

  const structuredDepts = building.departments ?? [];
  const floorGroups = useMemo(
    () => groupDepartmentsByFloor(structuredDepts, lang),
    [structuredDepts, lang]
  );
  const fallbackKeywords = useMemo(
    () =>
      structuredDepts.length === 0
        ? extractDepartmentItems(building).map((kw) => translateText(kw, lang))
        : [],
    [structuredDepts.length, building, lang]
  );

  const approxDistance = calculateDistanceMeters(
    originCoords[0],
    originCoords[1],
    building.lat,
    building.lng
  );
  const { combinedLabel } = formatDistanceAndTimeLocalized(approxDistance, lang);

  const rawBadgeLabel =
    (building.badge_label || "").trim() || badge.badgeLabel;
  const badgeDisplayText = /^\d+\s*ชั้น$/.test(rawBadgeLabel)
    ? formatFloorCount(rawBadgeLabel, lang)
    : translateText(rawBadgeLabel, lang);

  const floorRangeLabel = building.floor_range
    ? lang === "en"
      ? /ชั้น/.test(building.floor_range)
        ? formatFloorCount(building.floor_range, lang)
        : translateFloor(building.floor_range, lang)
      : `ชั้น ${building.floor_range}`
    : "";

  const isBuildingClosed = building.is_active === false;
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

  return (
    <>
      <div className="flex flex-col">
        {/* ================= 1. TOP HERO IMAGE AREA (Edge-to-Edge Google Maps Style) ================= */}
        <div
          className="relative w-full h-[212px] bg-slate-100 shrink-0 select-none overflow-hidden"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {/* Floating Icon-Only Back & Close Buttons */}
          <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between pointer-events-none">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                aria-label={t("ย้อนกลับ", "Back")}
                title={t("ย้อนกลับ", "Back")}
                className={`pointer-events-auto w-9 h-9 flex items-center justify-center rounded-full bg-transparent border-0 shadow-none hover:scale-105 transition cursor-pointer ${
                  images.length > 0
                    ? "text-white hover:bg-black/20"
                    : "text-slate-700 hover:bg-slate-200/70"
                }`}
              >
                <ChevronLeft
                  strokeWidth={2.25}
                  className={`w-5 h-5 ${
                    images.length > 0
                      ? "drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                      : ""
                  }`}
                />
              </button>
            ) : (
              <span />
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={t("ปิดรายละเอียดอาคาร", "Close building details")}
              title={t("ปิด", "Close")}
              className={`pointer-events-auto w-9 h-9 flex items-center justify-center rounded-full bg-transparent border-0 shadow-none hover:scale-105 transition cursor-pointer ${
                images.length > 0
                  ? "text-white hover:bg-black/20"
                  : "text-slate-700 hover:bg-slate-200/70"
              }`}
            >
              <X
                strokeWidth={2.25}
                className={`w-5 h-5 ${
                  images.length > 0
                    ? "drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                    : ""
                }`}
              />
            </button>
          </div>

          {images.length > 0 ? (
            <>
              {/* Subtle top gradient scrim for icon legibility */}
              <div className="absolute inset-x-0 top-0 h-16 pointer-events-none bg-gradient-to-b from-black/30 via-transparent to-transparent z-10" />

              {/* Hero Photo (click to open Fullscreen Lightbox) */}
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                aria-label={t(
                  `ขยายดูรูปภาพ ${buildingName}`,
                  `Enlarge photo of ${buildingName}`
                )}
                className="relative w-full h-full block group cursor-zoom-in"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={images[safeIdx]}
                  alt={t(
                    `${buildingName} รูปที่ ${safeIdx + 1}`,
                    `${buildingName} photo ${safeIdx + 1}`
                  )}
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
                <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/45 to-transparent pointer-events-none" />
              </button>

              {/* Left / Right Navigation Arrows (when > 1 image) */}
              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={handlePrevImage}
                    aria-label={t("รูปก่อนหน้า", "Previous photo")}
                    className="absolute left-2 top-1/2 -translate-y-1/2 z-20 w-9 h-9 flex items-center justify-center rounded-full bg-transparent border-0 shadow-none text-white hover:bg-black/20 hover:scale-105 transition cursor-pointer"
                  >
                    <ChevronLeft
                      strokeWidth={2.25}
                      className="w-5 h-5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextImage}
                    aria-label={t("รูปถัดไป", "Next photo")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 z-20 w-9 h-9 flex items-center justify-center rounded-full bg-transparent border-0 shadow-none text-white hover:bg-black/20 hover:scale-105 transition cursor-pointer"
                  >
                    <ChevronRight
                      strokeWidth={2.25}
                      className="w-5 h-5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                    />
                  </button>
                </>
              )}

              {/* Bottom-Left "ดูรูปทั้งหมด" Badge (Google Maps Style) */}
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                aria-label={t(
                  `ดูรูปทั้งหมด (${images.length})`,
                  `See all photos (${images.length})`
                )}
                className="absolute bottom-2.5 left-3 z-20 px-2.5 py-1 rounded-full bg-slate-900/75 hover:bg-slate-900/90 backdrop-blur-xs text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {t(
                    `ดูรูปทั้งหมด (${images.length})`,
                    `See all photos (${images.length})`
                  )}
                </span>
              </button>

              {/* Bottom-Right Image Counter & Expand Pill */}
              <div className="absolute bottom-2.5 right-3 z-20 flex items-center gap-1.5">
                {images.length > 1 && (
                  <span className="px-2.5 py-1 rounded-full bg-slate-900/75 backdrop-blur-xs text-white text-[11px] font-semibold tabular-nums">
                    {safeIdx + 1} / {images.length}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  title={t("ดูภาพขนาดเต็ม", "View full size")}
                  aria-label={t("ดูภาพขนาดเต็ม", "View full size")}
                  className="w-7 h-7 rounded-full bg-slate-900/70 hover:bg-slate-900/90 backdrop-blur-xs text-white flex items-center justify-center cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          ) : (
            /* Empty Image Placeholder (NEVER hidden) */
            <div className="w-full h-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100/90 p-3 flex items-center justify-center">
              <div className="w-full h-full rounded-2xl border border-dashed border-slate-300/90 bg-white/60 flex flex-col items-center justify-center text-center px-5 gap-1.5">
                <div className="w-11 h-11 rounded-full bg-slate-100 border border-slate-200/80 text-slate-400 flex items-center justify-center">
                  <ImageIcon className="w-5 h-5" />
                </div>
                <p className="text-[13px] font-semibold text-slate-600">
                  {t("ยังไม่มีรูปภาพอาคาร", "No building photos yet")}
                </p>
                <p className="text-[11px] text-slate-400 leading-snug max-w-[240px]">
                  {t(
                    "รองรับรูปภาพหน้าตึกและมุมต่างๆ (เพิ่มได้จากระบบหลังบ้าน)",
                    "Supports exterior and multiple angles (can be added in Admin)"
                  )}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Thumbnail Strip (when building has > 1 photo) */}
        {images.length > 1 && (
          <div className="px-4 pt-2.5 pb-1 flex items-center gap-2 overflow-x-auto no-scrollbar bg-white border-b border-slate-100">
            {images.map((url, idx) => (
              <button
                key={`${building.id}-hero-thumb-${idx}`}
                type="button"
                onClick={() => {
                  setActiveIdx(idx);
                  setLightboxOpen(true);
                }}
                aria-label={t(`ดูรูปที่ ${idx + 1}`, `View photo ${idx + 1}`)}
                className={`relative w-16 h-12 rounded-xl overflow-hidden shrink-0 border-2 transition-all cursor-pointer ${
                  idx === safeIdx
                    ? "border-[#0F766E] ring-2 ring-teal-600/20"
                    : "border-transparent opacity-70 hover:opacity-100"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={t(`รูปย่อ ${idx + 1}`, `Thumbnail ${idx + 1}`)}
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {/* ================= 2. GOOGLE MAPS CONTENT HIERARCHY ================= */}
        <div className="p-4 space-y-4">
          {/* Building Name + Category / Floor / Status Badges */}
          <div className="space-y-2">
            <h2 className="font-heading text-[18px] font-bold text-[#0F172A] leading-snug">
              {buildingName}
            </h2>

            <div className="flex items-center flex-wrap gap-1.5">
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-bold border"
                style={{
                  color: badge.badgeStyle.text,
                  backgroundColor: badge.badgeStyle.bg,
                  borderColor: badge.badgeStyle.border,
                }}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: badge.accentColor }}
                />
                <span>{badgeDisplayText}</span>
              </span>

              {floorRangeLabel && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-slate-100 text-slate-700 border border-slate-200/80 whitespace-nowrap">
                  <Building2 className="w-3 h-3 text-slate-500 shrink-0" />
                  <span>{floorRangeLabel}</span>
                </span>
              )}

              {isBuildingClosed ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-bold border bg-amber-50 text-amber-900 border-amber-300 max-w-full">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-600 shrink-0" />
                  <span className="truncate">
                    {t("ปิดใช้งานชั่วคราว", "Temporarily Closed")}
                  </span>
                </span>
              ) : (
                <span
                  title={statusBadge.label}
                  style={statusBadge.badgeStyle}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold border max-w-full"
                >
                  <span
                    style={statusBadge.dotStyle}
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                  />
                  <span className="truncate">{statusBadge.label}</span>
                </span>
              )}
            </div>

            {subtitleText && (
              <p className="text-xs text-slate-500 leading-relaxed">
                {subtitleText}
              </p>
            )}
          </div>

          {/* Primary Actions Row (Directions CTA + Share Link) */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBuildingClosed}
              onClick={() => {
                if (!isBuildingClosed) onSelectRoute(building);
              }}
              className={`flex-1 h-11 px-4 rounded-full text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap min-w-0 ${
                isBuildingClosed
                  ? "bg-slate-200 text-slate-500 cursor-not-allowed"
                  : "bg-[#0F766E] hover:bg-[#115E59] active:bg-[#134E4A] text-white shadow-[0_4px_14px_rgba(15,118,110,0.28)] cursor-pointer"
              }`}
            >
              <Navigation className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {isBuildingClosed
                  ? t("ปิดใช้งานชั่วคราว", "Temporarily Closed")
                  : t("นำทางไปอาคารนี้", "Directions")}
              </span>
            </button>

            <button
              type="button"
              onClick={handleShareBuilding}
              className={`h-11 px-4 rounded-full border text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                copiedShare
                  ? "bg-teal-50 border-teal-300 text-[#0F766E]"
                  : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700"
              }`}
            >
              {copiedShare ? (
                <>
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{t("คัดลอกแล้ว", "Copied")}</span>
                </>
              ) : (
                <>
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span>{t("แชร์", "Share")}</span>
                </>
              )}
            </button>
          </div>

          {/* Distance & Entrance / Indoor Guide */}
          <div className="rounded-2xl bg-slate-50/90 border border-slate-200/75 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-700 min-w-0">
                <Footprints className="w-4 h-4 text-[#0F766E] shrink-0" />
                <span className="truncate">
                  {t("ระยะทางจากจุดเริ่มต้น", "Distance from start")}
                </span>
              </div>
              <span className="font-bold text-[#0F172A] tabular-nums shrink-0 whitespace-nowrap">
                {combinedLabel}
              </span>
            </div>

            {building.indoor_guide && (
              <div className="pt-2.5 border-t border-slate-200/70 flex items-start gap-2">
                <Info className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
                <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                  {translateMultiline(building.indoor_guide, lang)}
                </p>
              </div>
            )}
          </div>

          {/* Floor-by-Floor Departments & Rooms List */}
          {floorGroups.length > 0 ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-heading text-sm font-bold text-[#0F172A] flex items-center gap-1.5 min-w-0">
                  <Stethoscope className="w-4 h-4 text-[#0F766E] shrink-0" />
                  <span className="truncate">
                    {t("แผนกและห้องตรวจแยกตามชั้น", "Departments & Clinics by Floor")}
                  </span>
                </h3>
                <span className="text-[11px] font-semibold text-slate-400 shrink-0 whitespace-nowrap">
                  {t(
                    `${structuredDepts.length} แผนก`,
                    `${structuredDepts.length} ${structuredDepts.length === 1 ? "dept" : "depts"}`
                  )}
                </span>
              </div>

              <div className="space-y-2">
                {floorGroups.map((fg) => (
                  <div
                    key={`detail-fl-${building.id}-${fg.key}`}
                    className="rounded-2xl bg-white border border-slate-200/85 overflow-hidden"
                  >
                    <div className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#0F766E] truncate">
                        {fg.floor}
                      </span>
                      <span className="text-[11px] font-medium text-slate-400 shrink-0 whitespace-nowrap">
                        {t(
                          `${fg.items.length} รายการ`,
                          `${fg.items.length} ${fg.items.length === 1 ? "item" : "items"}`
                        )}
                      </span>
                    </div>
                    <ul className="divide-y divide-slate-100">
                      {fg.items.map((dept) => (
                        <li
                          key={`detail-dept-${dept.id}`}
                          className="px-3.5 py-2.5 space-y-1"
                        >
                          <div className="text-[13px] font-semibold text-[#0F172A] leading-snug">
                            {getDepartmentName(dept, lang)}
                          </div>
                          {(dept.operating_hours || dept.phone) && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-500">
                              {dept.operating_hours && (
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span>{translateHours(dept.operating_hours, lang)}</span>
                                </span>
                              )}
                              {dept.phone && (
                                <a
                                  href={`tel:${dept.phone.replace(/[^0-9+*#]/g, "")}`}
                                  aria-label={t(
                                    `โทร ${dept.phone}`,
                                    `Call ${dept.phone}`
                                  )}
                                  className="inline-flex items-center gap-1 text-[#0F766E] hover:underline font-medium"
                                >
                                  <Phone className="w-3 h-3 shrink-0" />
                                  <span>{dept.phone}</span>
                                </a>
                              )}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ) : fallbackKeywords.length > 0 ? (
            <div className="space-y-2">
              <h3 className="font-heading text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-[#0F766E] shrink-0" />
                <span>
                  {t(
                    "หน่วยงานและบริการภายในอาคาร",
                    "Services & Units in this Building"
                  )}
                </span>
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {fallbackKeywords.map((kw, i) => (
                  <span
                    key={`detail-kw-${i}`}
                    className="px-2.5 py-1 rounded-xl bg-slate-50 border border-slate-200/80 text-xs font-medium text-slate-700"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* ================= 3. GOOGLE MAPS PHOTO GALLERY PORTAL ================= */}
      <BuildingPhotoGalleryModal
        isOpen={lightboxOpen}
        images={images}
        activeIndex={safeIdx}
        buildingName={buildingName}
        onChangeIndex={setActiveIdx}
        onClose={() => setLightboxOpen(false)}
      />
    </>
  );
}
