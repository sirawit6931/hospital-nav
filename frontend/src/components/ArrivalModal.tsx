"use client";

import { useMemo, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  MapPin,
  Search,
  X,
} from "lucide-react";
import { getBuildingImages, type Category, type MapNode } from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import { classifyBuilding } from "@/lib/hospital";
import {
  formatDistance,
  getBuildingName,
  translateMultiline,
  translateText,
} from "@/lib/hospitalTranslations";

interface ArrivalModalProps {
  building: MapNode;
  categories?: Category[];
  distanceMeters: number;
  onClose: () => void;
  onSearchAnother: () => void;
}

export default function ArrivalModal({
  building,
  categories,
  distanceMeters,
  onClose,
  onSearchAnother,
}: ArrivalModalProps) {
  const { lang, t } = useLanguage();
  const [photoIdx, setPhotoIdx] = useState(0);
  const badge = classifyBuilding(building, categories);
  const images = useMemo(() => getBuildingImages(building), [building]);
  const buildingName = getBuildingName(building, lang);
  const distanceLabel = formatDistance(distanceMeters, lang);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="arrival-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-[1200] bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-md w-full max-h-[85dvh] flex flex-col overflow-hidden"
      >
        {/* Sticky Celebration Header (Clean Medical Emerald) */}
        <div className="shrink-0 relative bg-gradient-to-br from-[#0F766E] to-[#047857] text-white px-5 pt-5 pb-4 rounded-t-3xl">
          <button
            type="button"
            onClick={onClose}
            aria-label={t("ปิดหน้าต่าง", "Close dialog")}
            className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 text-white absolute top-3.5 right-3.5 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-3.5 pr-10">
            <div className="w-12 h-12 rounded-2xl bg-white text-[#047857] flex items-center justify-center shrink-0 shadow-md">
              <CheckCircle2 className="w-7 h-7" strokeWidth={2.4} />
            </div>
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-100">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {t(`อยู่ในระยะ ${distanceLabel}`, `Within ${distanceLabel}`)}
                </span>
              </span>
              <h2
                id="arrival-modal-title"
                className="font-heading text-xl font-bold leading-tight mt-0.5"
              >
                {t("ถึงจุดหมายแล้ว", "You have arrived")}
              </h2>
            </div>
          </div>
        </div>

        {/* Scrollable Middle Body (Building Photos & Indoor Wayfinding Guide) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-4">
          {/* Building Name & Type Badge */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-heading text-lg font-bold text-[#0F172A] leading-snug">
                {buildingName}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {translateText(badge.subtitle, lang)}
              </p>
            </div>
            <span
              className="shrink-0 whitespace-nowrap inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border"
              style={{
                color: badge.badgeStyle.text,
                backgroundColor: badge.badgeStyle.bg,
                borderColor: badge.badgeStyle.border,
              }}
            >
              {translateText(badge.badgeLabel, lang)}
            </span>
          </div>

          {/* Building Multi-Photo Gallery (image_urls) */}
          {images.length > 0 ? (
            <div className="space-y-2">
              <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={images[photoIdx] || images[0]}
                  alt={t(`ภาพด้านหน้า ${buildingName}`, `Front view of ${buildingName}`)}
                  className="w-full h-48 object-cover"
                />
                {images.length > 1 && (
                  <>
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-slate-900/75 text-white text-[11px] font-bold">
                      {photoIdx + 1} / {images.length}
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
              {images.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {images.map((url, idx) => (
                    <button
                      key={`arr-img-${idx}`}
                      type="button"
                      onClick={() => setPhotoIdx(idx)}
                      className={`w-14 h-10 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${idx === photoIdx
                          ? "border-[#0F766E]"
                          : "border-slate-200 opacity-70 hover:opacity-100"
                        }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt={t(`รูปที่ ${idx + 1}`, `Photo ${idx + 1}`)}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 flex items-center gap-3 text-slate-500">
              <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 text-[#0F766E] flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <p className="text-xs leading-relaxed">
                {lang === "en" ? (
                  <>
                    You have arrived at{" "}
                    <strong className="text-slate-700">{buildingName}</strong>.
                    Please look for the building entrance signs.
                  </>
                ) : (
                  <>
                    คุณมาถึงบริเวณด้านหน้า{" "}
                    <strong className="text-slate-700">{buildingName}</strong>{" "}
                    แล้ว กรุณาสังเกตป้ายทางเข้าอาคาร
                  </>
                )}
              </p>
            </div>
          )}

          {/* Indoor Guide Box */}
          <div className="rounded-2xl bg-teal-50/85 border border-teal-200 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0F766E]">
              <Info className="w-4 h-4 shrink-0" />
              <span>{t("คำแนะนำการเดินภายในอาคาร", "Indoor Wayfinding Guide")}</span>
            </div>
            <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
              {building.indoor_guide
                ? translateMultiline(building.indoor_guide, lang)
                : t(
                    "สามารถสอบถามจุดประชาสัมพันธ์หรือเจ้าหน้าที่บริเวณโถงชั้น 1 เพื่อไปยังห้องตรวจหรือหอผู้ป่วยที่ต้องการ",
                    "Please ask the information desk or staff in the 1st-floor lobby for directions to your clinic or ward."
                  )}
            </p>
          </div>
        </div>

        {/* Sticky Bottom Footer (Always Visible on Mobile Without Scrolling) */}
        <div className="shrink-0 border-t border-slate-100 bg-white/98 px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{t("รับทราบ", "Got it")}</span>
            </button>
            <button
              type="button"
              onClick={onSearchAnother}
              className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4 text-[#0F766E] shrink-0" />
              <span>{t("ค้นหาอาคารอื่น", "Search another building")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
