"use client";

import { useMemo, useState } from "react";
import {
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Footprints,
  Image as ImageIcon,
  Info,
  MapPin,
  Navigation,
  SearchCheck,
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
import { findMatchingDepartments } from "@/lib/search";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatDistanceAndTimeLocalized,
  formatFloorCount,
  getBuildingName,
  getDepartmentName,
  translateFloor,
  translateMultiline,
  translateText,
  type TranslationLang,
} from "@/lib/hospitalTranslations";

interface BuildingCardProps {
  building: MapNode;
  categories?: Category[];
  originCoords: [number, number];
  isSelected: boolean;
  searchQuery?: string;
  onSelectRoute: (building: MapNode) => void;
  onFocusOnMap?: (building: MapNode) => void;
  onOpenDetail?: (building: MapNode) => void;
}

const DEFAULT_VISIBLE_FLOORS = 4;

function shortFloorKey(raw: string): string {
  const cleaned = (raw || "").replace(/^ชั้น\s*/i, "").trim();
  return cleaned || "ทั่วไป";
}

function floorSortOrder(label: string): number {
  const up = label.toUpperCase();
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
    .map(([floor, items]) => {
      const isGeneral = floor === "ทั่วไป";
      const gridLabel =
        lang === "en"
          ? isGeneral
            ? "General"
            : translateFloor(floor, lang)
          : floor;
      const modalLabel =
        lang === "en"
          ? isGeneral
            ? "General"
            : translateFloor(floor, lang)
          : `ชั้น ${floor}`;
      return {
        floor,
        gridLabel,
        modalLabel,
        items,
        summary: items.map((d) => getDepartmentName(d, lang)).join(", "),
      };
    });
}

export default function BuildingCard({
  building,
  categories,
  originCoords,
  isSelected,
  searchQuery = "",
  onSelectRoute,
  onFocusOnMap,
  onOpenDetail,
}: BuildingCardProps) {
  const { lang, t } = useLanguage();
  const [showAllFloors, setShowAllFloors] = useState(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [galleryIdx, setGalleryIdx] = useState(0);

  const buildingName = getBuildingName(building, lang);
  const badge = classifyBuilding(building, categories);
  const subtitleText = translateText(badge.subtitle, lang);
  const images = useMemo(() => getBuildingImages(building), [building]);
  const structuredDepts = building.departments ?? [];
  const floorGroups = useMemo(
    () => groupDepartmentsByFloor(structuredDepts, lang),
    [structuredDepts, lang]
  );
  const matchedDepts = useMemo(
    () => (searchQuery.trim() ? findMatchingDepartments(building, searchQuery) : []),
    [building, searchQuery]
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

  const visibleFloorGroups = showAllFloors
    ? floorGroups
    : floorGroups.slice(0, DEFAULT_VISIBLE_FLOORS);
  const hiddenFloorCount = Math.max(
    0,
    floorGroups.length - DEFAULT_VISIBLE_FLOORS
  );

  const rawBadgeLabel =
    (building.badge_label || "").trim() || badge.badgeLabel;
  const badgeDisplayText = /^\d+\s*ชั้น$/.test(rawBadgeLabel)
    ? formatFloorCount(rawBadgeLabel, lang)
    : translateText(rawBadgeLabel, lang);

  const isBuildingClosed = building.is_active === false;
  const resolvedStatus = resolveBuildingStatus(
    building.service_status,
    building.status_color
  );
  const statusBadge =
    resolvedStatus.presetKey === "open" &&
      (!resolvedStatus.hasCustomColor || resolvedStatus.colorHex === "#10b981")
      ? null
      : {
        label: resolvedStatus.isCustom
          ? resolvedStatus.label
          : t(resolvedStatus.label, resolvedStatus.labelEn),
        badgeStyle: resolvedStatus.badgeStyle,
        dotStyle: resolvedStatus.dotStyle,
      };

  const openGalleryAt = (idx = 0) => {
    setGalleryIdx(Math.max(0, Math.min(idx, Math.max(0, images.length - 1))));
    setDetailModalOpen(true);
  };

  return (
    <>
      <article
        className={`rounded-2xl bg-white border transition-all p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${isSelected
          ? "border-[#0F766E] ring-2 ring-teal-600/15"
          : "border-slate-200 hover:border-teal-300"
          }`}
      >
        {/* Highlighted Room/Department Search Match Banner */}
        {matchedDepts.length > 0 && (
          <div className="mb-3 rounded-xl bg-[#CCFBF1]/70 border border-teal-300 px-3 py-2 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0F766E]">
              <SearchCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                {t(
                  "พบห้อง/แผนกที่ค้นหาในอาคารนี้",
                  "Matching room/department in this building"
                )}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {matchedDepts.slice(0, 3).map((d) => {
                const deptFloor = d.floor ? translateFloor(d.floor, lang) : "";
                const deptName = getDepartmentName(d, lang);
                return (
                  <span
                    key={`hit-${d.id}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-teal-200 text-xs font-bold text-[#0F172A] max-w-full min-w-0"
                  >
                    {deptFloor && (
                      <span className="text-[#0F766E] shrink-0 whitespace-nowrap">
                        {deptFloor} •
                      </span>
                    )}
                    <span className="truncate">{deptName}</span>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => onFocusOnMap?.(building)}
            className="text-left min-w-0 flex-1 cursor-pointer group"
          >
            <h3 className="font-heading text-[16px] font-bold text-[#0F172A] leading-snug group-hover:text-[#0F766E] transition-colors">
              {buildingName}
            </h3>
            <div className="mt-1 flex items-center flex-wrap gap-x-2 gap-y-1">
              <p className="text-[12.5px] text-slate-500 leading-snug">
                {subtitleText}
              </p>
              {isBuildingClosed ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-bold border bg-amber-50 text-amber-900 border-amber-300 max-w-[200px]">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-600 shrink-0" />
                  <span className="truncate">
                    {t("ปิดใช้งานชั่วคราว", "Temporarily Closed")}
                  </span>
                </span>
              ) : (
                statusBadge && (
                  <span
                    title={statusBadge.label}
                    style={statusBadge.badgeStyle}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-bold border max-w-[200px]"
                  >
                    <span
                      style={statusBadge.dotStyle}
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                    />
                    <span className="truncate">{statusBadge.label}</span>
                  </span>
                )
              )}
            </div>
          </button>

          {/* Compact Building Photo / Placeholder Thumbnail */}
          <button
            type="button"
            onClick={() =>
              onOpenDetail ? onOpenDetail(building) : openGalleryAt(0)
            }
            aria-label={t(
              `ดูรูปภาพและรายละเอียด ${buildingName}`,
              `View photos and details for ${buildingName}`
            )}
            className="relative w-[88px] h-[68px] shrink-0 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 hover:border-[#0F766E] transition-all cursor-pointer group"
          >
            {images.length > 0 ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={images[0]}
                  alt={buildingName}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                {images.length > 1 && (
                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold inline-flex items-center gap-0.5 backdrop-blur-xs">
                    <ImageIcon className="w-2.5 h-2.5" />
                    <span>{images.length}</span>
                  </span>
                )}
              </>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-1 px-1.5 bg-gradient-to-br from-slate-50 to-slate-100/90 border border-dashed border-slate-300/80 rounded-xl text-slate-400 group-hover:text-[#0F766E] transition-colors">
                <ImageIcon className="w-4 h-4 shrink-0" />
                <span className="text-[9.5px] font-semibold leading-tight text-center line-clamp-2 w-full">
                  {buildingName}
                </span>
              </div>
            )}
          </button>
        </div>

        {/* Compact Floor-by-Floor 2-Column Summary Grid */}
        {floorGroups.length > 0 && (
          <div className="mt-3 rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1.5">
              {visibleFloorGroups.map((fg) => (
                <div
                  key={`${building.id}-fl-${fg.floor}`}
                  className="text-[12.5px] leading-snug text-slate-700 min-w-0 truncate"
                  title={`${fg.gridLabel}: ${fg.summary}`}
                >
                  <span className="font-bold text-[#0F172A] mr-1">
                    {fg.gridLabel}:
                  </span>
                  <span>{fg.summary}</span>
                </div>
              ))}
            </div>

            {hiddenFloorCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAllFloors((prev) => !prev)}
                className="w-full pt-1 border-t border-slate-200/70 text-xs font-bold text-[#0F766E] hover:text-[#115E59] inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                {showAllFloors ? (
                  <>
                    <span>{t("ย่อรายการชั้น", "Show fewer floors")}</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    <span>
                      {t(
                        `ดูเพิ่มเติมอีก ${hiddenFloorCount} ชั้น`,
                        `Show ${hiddenFloorCount} more ${hiddenFloorCount === 1 ? "floor" : "floors"}`
                      )}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            )}
          </div>
        )}

        {/* Fallback keywords grid when building has no structured departments yet */}
        {floorGroups.length === 0 && fallbackKeywords.length > 0 && (
          <div className="mt-3 rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5">
            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              {fallbackKeywords.map((dept, idx) => (
                <div
                  key={`${building.id}-kw-${idx}`}
                  className="flex items-start gap-1.5 text-[12.5px] text-slate-700 leading-snug min-w-0"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#0F766E] shrink-0 mt-0.5" />
                  <span className="truncate" title={dept}>
                    {dept}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {building.indoor_guide &&
          floorGroups.length === 0 &&
          fallbackKeywords.length === 0 && (
            <p className="mt-2.5 text-[13px] text-slate-600 line-clamp-2 leading-relaxed">
              {translateMultiline(building.indoor_guide, lang)}
            </p>
          )}

        <div className="mt-3.5 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-600 min-w-0 truncate">
            <Footprints className="w-3.5 h-3.5 text-[#047857] shrink-0" />
            <span className="truncate">{combinedLabel}</span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                onOpenDetail ? onOpenDetail(building) : openGalleryAt(0)
              }
              className="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Info className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
              <span>{t("รายละเอียด", "Details")}</span>
            </button>

            <button
              type="button"
              disabled={isBuildingClosed}
              onClick={() => {
                if (!isBuildingClosed) onSelectRoute(building);
              }}
              className={`h-9 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${isBuildingClosed
                  ? "bg-slate-200 text-slate-500 cursor-not-allowed"
                  : "bg-[#0F766E] hover:bg-[#115E59] active:bg-[#134E4A] text-white shadow-sm cursor-pointer"
                }`}
            >
              <Navigation className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isBuildingClosed
                  ? t("ปิดใช้งานชั่วคราว", "Closed")
                  : t("นำทางไปอาคารนี้", "Directions")}
              </span>
            </button>
          </div>
        </div>
      </article>

      {/* ================= BUILDING DETAIL & MULTI-PHOTO GALLERY MODAL ================= */}
      {detailModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[1200] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setDetailModalOpen(false)}
        >
          <div
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                    style={{
                      color: badge.badgeStyle.text,
                      backgroundColor: badge.badgeStyle.bg,
                      borderColor: badge.badgeStyle.border,
                    }}
                  >
                    {badgeDisplayText}
                  </span>
                  {statusBadge && (
                    <span
                      style={statusBadge.badgeStyle}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap"
                    >
                      <span
                        style={statusBadge.dotStyle}
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                      />
                      <span>{statusBadge.label}</span>
                    </span>
                  )}
                </div>
                <h2 className="font-heading text-lg font-bold text-[#0F172A] mt-1 leading-snug">
                  {buildingName}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailModalOpen(false)}
                aria-label={t("ปิดรายละเอียดอาคาร", "Close building details")}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {/* Interactive Multi-Photo Gallery */}
              {images.length > 0 ? (
                <div className="space-y-2">
                  <div className="relative rounded-2xl overflow-hidden bg-slate-100 border border-slate-200 aspect-[16/10] w-full">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={images[galleryIdx] || images[0]}
                      alt={t(
                        `${buildingName} รูปที่ ${galleryIdx + 1}`,
                        `${buildingName} photo ${galleryIdx + 1}`
                      )}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-slate-900/75 text-white text-xs font-bold">
                      {galleryIdx + 1} / {images.length}
                    </span>

                    {images.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setGalleryIdx((prev) =>
                              prev === 0 ? images.length - 1 : prev - 1
                            )
                          }
                          aria-label={t("รูปก่อนหน้า", "Previous photo")}
                          className="w-9 h-9 rounded-full bg-white/90 hover:bg-white text-slate-800 shadow-md absolute left-2.5 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
                        >
                          <ChevronLeft className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setGalleryIdx((prev) =>
                              prev === images.length - 1 ? 0 : prev + 1
                            )
                          }
                          aria-label={t("รูปถัดไป", "Next photo")}
                          className="w-9 h-9 rounded-full bg-white/90 hover:bg-white text-slate-800 shadow-md absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
                        >
                          <ChevronRight className="w-5 h-5" />
                        </button>
                      </>
                    )}
                  </div>

                  {images.length > 1 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      {images.map((url, idx) => (
                        <button
                          key={`modal-img-${idx}`}
                          type="button"
                          onClick={() => setGalleryIdx(idx)}
                          className={`w-16 h-12 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer transition-all ${idx === galleryIdx
                            ? "border-[#0F766E] ring-2 ring-teal-500/20"
                            : "border-slate-200 opacity-70 hover:opacity-100"
                            }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt={t(`ตัวอย่าง ${idx + 1}`, `Thumbnail ${idx + 1}`)}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-5 flex items-center gap-3 text-slate-500">
                  <Building2 className="w-6 h-6 text-slate-400 shrink-0" />
                  <p className="text-xs">
                    {t(
                      "ยังไม่มีรูปภาพสำหรับอาคารนี้",
                      "No photos available for this building"
                    )}
                  </p>
                </div>
              )}

              {/* Floor-by-Floor Rooms & Departments */}
              {floorGroups.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="font-heading text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
                    <Stethoscope className="w-4 h-4 text-[#0F766E]" />
                    <span>
                      {t("แผนกและห้องแยกตามชั้น", "Departments & Rooms by Floor")}
                    </span>
                  </h3>
                  <div className="space-y-2">
                    {floorGroups.map((fg) => (
                      <div
                        key={`modal-fl-${fg.floor}`}
                        className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-1.5"
                      >
                        <span className="inline-block px-2 py-0.5 rounded-md bg-[#0F766E] text-white text-[11px] font-bold">
                          {fg.modalLabel}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {fg.items.map((dept) => (
                            <span
                              key={`modal-dept-${dept.id}`}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-800"
                            >
                              {getDepartmentName(dept, lang)}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Indoor Guide */}
              {building.indoor_guide && (
                <div className="rounded-xl bg-teal-50/80 border border-teal-200 p-3.5 space-y-1">
                  <p className="text-xs font-bold text-[#0F766E]">
                    {t("คำแนะนำภายในอาคาร", "Indoor Guide")}
                  </p>
                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                    {translateMultiline(building.indoor_guide, lang)}
                  </p>
                </div>
              )}
            </div>

            {/* Footer CTA */}
            <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white">
              <div className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-700 min-w-0 truncate">
                <Footprints className="w-4 h-4 text-[#047857] shrink-0" />
                <span className="truncate">{combinedLabel}</span>
              </div>
              <button
                type="button"
                disabled={isBuildingClosed}
                onClick={() => {
                  if (isBuildingClosed) return;
                  setDetailModalOpen(false);
                  onSelectRoute(building);
                }}
                className={`min-h-[44px] px-5 rounded-xl text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${isBuildingClosed
                    ? "bg-slate-200 text-slate-500 cursor-not-allowed"
                    : "bg-[#0F766E] hover:bg-[#115E59] text-white shadow-sm cursor-pointer"
                  }`}
              >
                <Navigation className="w-4 h-4 shrink-0" />
                <span>
                  {isBuildingClosed
                    ? t("ปิดใช้งานชั่วคราว", "Closed")
                    : t("ดูเส้นทาง", "Directions")}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
