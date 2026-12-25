"use client";

import { useMemo, useState } from "react";
import {
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Footprints,
  Image as ImageIcon,
  Info,
  MapPin,
  Navigation,
  SearchCheck,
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
import { groupDepartmentsByFloor } from "@/lib/departmentGrouping";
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
} from "@/lib/hospitalTranslations";
import PublicDepartmentFloorList from "./PublicDepartmentFloorList";

interface BuildingCardProps {
  building: MapNode;
  categories?: Category[];
  originCoords: [number, number];
  isSelected: boolean;
  searchQuery?: string;
  onSelectRoute: (building: MapNode, department?: Department | null) => void;
  onFocusOnMap?: (building: MapNode) => void;
  onOpenDetail?: (building: MapNode) => void;
}

const DEFAULT_VISIBLE_FLOORS = 4;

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
  const { lang, t, translationVersion } = useLanguage();
  const [showAllFloors, setShowAllFloors] = useState(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [galleryIdx, setGalleryIdx] = useState(0);

  const buildingName = getBuildingName(building, lang);
  const badge = classifyBuilding(building, categories);
  const images = useMemo(() => getBuildingImages(building), [building]);
  const structuredDepts = building.departments ?? [];
  const floorGroups = useMemo(() => {
    void translationVersion;
    return groupDepartmentsByFloor(structuredDepts).map((group) => ({
      key: group.key,
      gridLabel:
        lang === "en"
          ? group.isCustom
            ? translateFloor(group.shortLabelEn, lang) ||
              translateText(group.shortLabelEn, lang)
            : group.shortLabelEn
          : group.shortLabelTh,
      summary: group.departments
        .map((d) => getDepartmentName(d, lang))
        .join(", "),
    }));
  }, [structuredDepts, lang, translationVersion]);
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
  const { distanceLabel, combinedLabel } = formatDistanceAndTimeLocalized(
    approxDistance,
    lang
  );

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
        className={`rounded-2xl bg-[#F7F8F5] border-[1.5px] transition-all p-3 min-[360px]:p-4 ${isSelected
          ? "border-[#0D665F] shadow-md"
          : "border-[#B9C5BE] shadow-2xs hover:border-[#8A9C93]"
          }`}
      >
        {/* Highlighted Room/Department Search Match Banner */}
        {matchedDepts.length > 0 && (
          <div className="mb-3 rounded-xl bg-[#CCFBF1]/70 border border-teal-300 px-3 py-2 space-y-1">
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#0F766E]">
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
                  <button
                    key={`hit-${d.id}`}
                    type="button"
                    disabled={isBuildingClosed}
                    onClick={() => {
                      if (!isBuildingClosed) onSelectRoute(building, d);
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#F7F8F5] border border-teal-200 text-[13px] font-bold text-[#1A2421] max-w-full min-w-0 transition-colors ${
                      isBuildingClosed
                        ? "opacity-70 cursor-not-allowed"
                        : "hover:bg-teal-50 hover:border-teal-400 cursor-pointer"
                    }`}
                  >
                    <Navigation className="w-3 h-3 text-[#0F766E] shrink-0" />
                    {deptFloor && (
                      <span className="text-[#0F766E] shrink-0 whitespace-nowrap">
                        {deptFloor} •
                      </span>
                    )}
                    <span className="truncate">{deptName}</span>
                  </button>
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
            <h3 className="font-heading text-base font-bold text-[#1A2421] leading-snug group-hover:text-[#0F766E] transition-colors">
              {buildingName}
            </h3>
            <div className="mt-1.5 flex items-center flex-wrap gap-1.5">
              <span
                title={combinedLabel}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E5ECE8] border border-[#A9B7B0] text-[#263A35] leading-relaxed text-[13px] font-semibold whitespace-nowrap shrink-0 tabular-nums"
              >
                <Footprints className="w-3 h-3 shrink-0" />
                <span>{distanceLabel}</span>
              </span>
              {isBuildingClosed ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[13px] font-bold border bg-amber-50 text-amber-900 border-amber-300 max-w-[200px]">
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
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[13px] font-bold border max-w-[200px]"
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
            className={`relative w-[84px] h-[64px] shrink-0 rounded-xl overflow-hidden border bg-[#EFF2EE] hover:border-[#0F766E] transition-all cursor-pointer group ${
              images.length > 0 ? "border-[#A9B7B0]" : "border-[#C1CCC6]"
            }`}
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
                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-slate-900/75 text-white text-[13px] font-bold inline-flex items-center gap-0.5 backdrop-blur-xs">
                    <ImageIcon className="w-2.5 h-2.5" />
                    <span>{images.length}</span>
                  </span>
                )}
              </>
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[#EFF2EE] text-[#52635D] group-hover:text-[#0F766E] transition-colors">
                <Building2 className="w-6 h-6 shrink-0 stroke-[1.75]" />
              </div>
            )}
          </button>
        </div>

        {/* Compact Floor-by-Floor 2-Column Summary Grid */}
        {floorGroups.length > 0 && (
          <div className="mt-3 rounded-xl bg-[#EFF2EE] border border-[#C1CCC6] px-3 py-2.5 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1.5">
              {visibleFloorGroups.map((fg) => (
                <div
                  key={`${building.id}-fl-${fg.key}`}
                  className="text-sm leading-relaxed text-[#2D3B37] min-w-0 truncate"
                  title={`${fg.gridLabel}: ${fg.summary}`}
                >
                  <span className="font-medium text-[#2D3B37] mr-1 whitespace-nowrap">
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
                className="w-full pt-1 border-t border-[#C3CEC8] text-[13px] font-bold text-[#0F766E] hover:text-[#115E59] inline-flex items-center justify-center gap-1 cursor-pointer"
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
          <div className="mt-3 rounded-xl bg-[#EFF2EE] border border-[#C1CCC6] px-3 py-2.5">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              {fallbackKeywords.map((dept, idx) => (
                <div
                  key={`${building.id}-kw-${idx}`}
                  className="flex items-center gap-1.5 text-sm text-[#2D3B37] leading-relaxed min-w-0"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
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
            <p className="mt-2.5 text-[13px] text-[#2D3B37] line-clamp-2 leading-relaxed">
              {translateMultiline(building.indoor_guide, lang)}
            </p>
          )}

        <div className="mt-3 pt-2.5 border-t border-[#C5D0CA] flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onOpenDetail ? onOpenDetail(building) : openGalleryAt(0)
            }
            className="flex-1 h-10 px-1.5 min-[360px]:px-2 rounded-xl bg-[#F1F4F0] hover:bg-[#E4EAE6] text-[#1F2E2A] border border-[#A9B7B0] hover:border-[#8A9C93] text-[13px] min-[360px]:text-sm leading-relaxed font-medium whitespace-nowrap flex items-center justify-center gap-1 min-[360px]:gap-1.5 transition-colors cursor-pointer"
          >
            <Info className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
            <span>{t("รายละเอียด", "Details")}</span>
          </button>

          <button
            type="button"
            disabled={isBuildingClosed}
            onClick={() => {
              if (!isBuildingClosed) {
                onSelectRoute(
                  building,
                  matchedDepts.length === 1 ? matchedDepts[0] : undefined
                );
              }
            }}
            className={`flex-[1.35] h-10 px-1.5 min-[360px]:px-2 rounded-xl text-[13px] min-[360px]:text-sm leading-relaxed font-semibold whitespace-nowrap flex items-center justify-center gap-1 min-[360px]:gap-1.5 transition-colors ${
              isBuildingClosed
                ? "bg-slate-200 text-[#52635D] cursor-not-allowed"
                : isSelected
                  ? "bg-[#0D665F] hover:bg-[#0A534D] text-[#F7F8F5] shadow-2xs cursor-pointer"
                  : "bg-[#DFEFEC] text-[#0B534D] border border-[#9DC9C2] hover:bg-[#0D665F] hover:text-[#F7F8F5] hover:border-[#0D665F] cursor-pointer"
            }`}
          >
            <Navigation className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isBuildingClosed
                ? t("ปิดใช้งานชั่วคราว", "Closed")
                : t("นำทางไปอาคารนี้", "Navigate here")}
            </span>
          </button>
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
            className="bg-[#F7F8F5] rounded-t-3xl sm:rounded-3xl border-[1.5px] border-[#B2BFB8] shadow-2xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-[#C3CEC8] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className="px-2 py-0.5 rounded-md text-[13px] font-bold border"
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
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[13px] font-bold border whitespace-nowrap"
                    >
                      <span
                        style={statusBadge.dotStyle}
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                      />
                      <span>{statusBadge.label}</span>
                    </span>
                  )}
                </div>
                <h2 className="font-heading text-lg font-bold text-[#1A2421] mt-1 leading-snug">
                  {buildingName}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailModalOpen(false)}
                aria-label={t("ปิดรายละเอียดอาคาร", "Close building details")}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#2D3B37] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {/* Interactive Multi-Photo Gallery */}
              {images.length > 0 ? (
                <div className="space-y-2">
                  <div className="relative rounded-2xl overflow-hidden bg-slate-100 border border-[#C1CCC6] aspect-[16/10] w-full">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={images[galleryIdx] || images[0]}
                      alt={t(
                        `${buildingName} รูปที่ ${galleryIdx + 1}`,
                        `${buildingName} photo ${galleryIdx + 1}`
                      )}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-slate-900/75 text-white text-[13px] font-bold">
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
                          className="w-9 h-9 rounded-full bg-[#F7F8F5]/90 hover:bg-[#E7ECE8] text-[#1A2421] shadow-md absolute left-2.5 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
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
                          className="w-9 h-9 rounded-full bg-[#F7F8F5]/90 hover:bg-[#E7ECE8] text-[#1A2421] shadow-md absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center justify-center cursor-pointer"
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
                          className={`w-16 h-12 rounded-xl overflow-hidden border-[1.5px] shrink-0 cursor-pointer transition-all ${idx === galleryIdx
                            ? "border-[#0D665F] ring-2 ring-[#0D665F]"
                            : "border-[#A9B7B0] hover:border-[#8A9C93]"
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
                <div className="rounded-2xl border border-[#C1CCC6] bg-[#EFF2EE] p-5 flex items-center gap-3 text-[#52635D]">
                  <Building2 className="w-6 h-6 text-[#52635D] shrink-0" />
                  <p className="text-[13px]">
                    {t(
                      "ยังไม่มีรูปภาพสำหรับอาคารนี้",
                      "No photos available for this building"
                    )}
                  </p>
                </div>
              )}

              {/* Floor-by-Floor Rooms & Departments */}
              {structuredDepts.length > 0 && (
                <PublicDepartmentFloorList
                  departments={structuredDepts}
                  highlightQuery={searchQuery}
                  onNavigateToDepartment={
                    !isBuildingClosed
                      ? (dept) => {
                          setDetailModalOpen(false);
                          onSelectRoute(building, dept);
                        }
                      : undefined
                  }
                />
              )}

              {/* Indoor Guide */}
              {building.indoor_guide && (
                <div className="rounded-xl bg-teal-50/80 border border-teal-200 p-3.5 space-y-1">
                  <p className="text-[13px] font-bold text-[#0F766E]">
                    {t("คำแนะนำภายในอาคาร", "Indoor Guide")}
                  </p>
                  <p className="text-[13px] sm:text-sm text-[#2D3B37] leading-relaxed whitespace-pre-line">
                    {translateMultiline(building.indoor_guide, lang)}
                  </p>
                </div>
              )}
            </div>

            {/* Footer CTA */}
            <div className="px-5 py-3.5 border-t border-[#C3CEC8] flex items-center justify-between gap-3 shrink-0 bg-[#F7F8F5]">
              <div className="flex items-center gap-1.5 text-[13px] sm:text-sm font-semibold text-[#2D3B37] min-w-0 truncate">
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
                    ? "bg-slate-200 text-[#52635D] cursor-not-allowed"
                    : "bg-[#0D665F] hover:bg-[#0A534D] text-[#F7F8F5] shadow-sm cursor-pointer"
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
