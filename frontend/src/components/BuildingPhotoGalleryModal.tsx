"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Map,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";

interface BuildingPhotoGalleryModalProps {
  isOpen: boolean;
  images: string[];
  activeIndex: number;
  buildingName: string;
  onChangeIndex: (index: number) => void;
  onClose: () => void;
}

export default function BuildingPhotoGalleryModal({
  isOpen,
  images,
  activeIndex,
  buildingName,
  onChangeIndex,
  onClose,
}: BuildingPhotoGalleryModalProps) {
  const { t } = useLanguage();
  const [mounted, setMounted] = useState(false);
  const [isZoomed, setIsZoomed] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const safeIdx =
    images.length > 0 ? Math.max(0, Math.min(activeIndex, images.length - 1)) : 0;

  // Reset zoom whenever the active image or modal open state changes
  useEffect(() => {
    setIsZoomed(false);
  }, [safeIdx, isOpen]);

  // Keyboard navigation (Escape, ArrowLeft, ArrowRight)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowRight" && images.length > 1) {
        e.preventDefault();
        onChangeIndex((safeIdx + 1) % images.length);
      } else if (e.key === "ArrowLeft" && images.length > 1) {
        e.preventDefault();
        onChangeIndex((safeIdx - 1 + images.length) % images.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, images.length, safeIdx, onChangeIndex, onClose]);

  // Lock background page scroll while viewer is open
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!mounted || !isOpen || images.length === 0) {
    return null;
  }

  const handlePrev = () => {
    if (images.length <= 1) return;
    onChangeIndex((safeIdx - 1 + images.length) % images.length);
  };

  const handleNext = () => {
    if (images.length <= 1) return;
    onChangeIndex((safeIdx + 1) % images.length);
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
      handlePrev();
    } else if (delta < -40) {
      handleNext();
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(
        `แกลเลอรีรูปภาพ ${buildingName}`,
        `Photo gallery of ${buildingName}`
      )}
      className="fixed inset-0 z-[2000] select-none"
    >
      {/* ================= DESKTOP LAYOUT (>= 768px): GOOGLE MAPS SPLIT-SCREEN ================= */}
      <div className="hidden md:flex w-full h-full">
        {/* Left Gallery Sidebar */}
        <aside className="w-[380px] lg:w-[400px] h-full bg-white border-r border-slate-200 flex flex-col shrink-0">
          {/* Sticky Top Header */}
          <div className="px-4 py-3.5 border-b border-slate-100 flex items-center gap-3 shrink-0 bg-white">
            <button
              type="button"
              onClick={onClose}
              aria-label={t("กลับไปรายละเอียดอาคาร", "Back to building details")}
              title={t("ย้อนกลับ", "Back")}
              className="w-9 h-9 rounded-full hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {buildingName}
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {t(
                  `รูปภาพทั้งหมด (${images.length})`,
                  `All photos (${images.length})`
                )}
              </p>
            </div>
          </div>

          {/* Scrollable 2-Column Photo Grid */}
          <div className="p-3 grid grid-cols-2 gap-2.5 overflow-y-auto flex-1 content-start">
            {images.map((url, idx) => {
              const isActive = idx === safeIdx;
              return (
                <button
                  key={`desktop-grid-thumb-${idx}`}
                  type="button"
                  onClick={() => onChangeIndex(idx)}
                  aria-label={t(`ดูรูปที่ ${idx + 1}`, `View photo ${idx + 1}`)}
                  aria-current={isActive ? "true" : undefined}
                  className={`aspect-[4/3] rounded-xl overflow-hidden cursor-pointer transition-all bg-slate-100 ${
                    isActive
                      ? "ring-2 ring-teal-600 ring-offset-2"
                      : "opacity-85 hover:opacity-100"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt={t(
                      `${buildingName} รูปที่ ${idx + 1}`,
                      `${buildingName} photo ${idx + 1}`
                    )}
                    className="w-full h-full object-cover"
                  />
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Full-Bleed Dark Stage */}
        <div className="flex-1 h-full bg-neutral-950 relative flex items-center justify-center overflow-hidden">
          {/* Top-Left Floating Info Card */}
          <div className="absolute top-4 left-4 z-20 bg-black/60 backdrop-blur-md text-white px-4 py-2.5 rounded-xl border border-white/10 max-w-[360px]">
            <p className="text-sm font-semibold truncate">{buildingName}</p>
            <p className="text-xs text-white/70 tabular-nums">
              {t(
                `รูปที่ ${safeIdx + 1} จาก ${images.length}`,
                `Photo ${safeIdx + 1} of ${images.length}`
              )}
            </p>
          </div>

          {/* Top-Right Action Controls */}
          <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsZoomed((z) => !z)}
              aria-label={
                isZoomed
                  ? t("ย่อรูปภาพ", "Zoom out")
                  : t("ขยายรูปภาพ", "Zoom in")
              }
              title={
                isZoomed
                  ? t("ย่อรูปภาพ", "Zoom out")
                  : t("ขยายรูปภาพ", "Zoom in")
              }
              className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 text-white backdrop-blur-md border border-white/10 flex items-center justify-center cursor-pointer transition-colors"
            >
              {isZoomed ? (
                <ZoomOut className="w-5 h-5" />
              ) : (
                <ZoomIn className="w-5 h-5" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("ปิดแกลเลอรีรูปภาพ", "Close photo gallery")}
              title={t("ปิด", "Close")}
              className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 text-white backdrop-blur-md border border-white/10 flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Main Centered Image */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={images[safeIdx]}
            alt={t(
              `${buildingName} ภาพขนาดเต็ม ${safeIdx + 1}`,
              `${buildingName} full photo ${safeIdx + 1}`
            )}
            onClick={() => setIsZoomed((z) => !z)}
            className={`max-h-[86vh] max-w-[90%] object-contain select-none transition-transform duration-200 ${
              isZoomed
                ? "scale-150 cursor-zoom-out"
                : "scale-100 cursor-zoom-in"
            }`}
          />

          {/* Navigation Arrows */}
          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={handlePrev}
                aria-label={t("รูปก่อนหน้า", "Previous photo")}
                title={t("รูปก่อนหน้า", "Previous photo")}
                className="absolute left-4 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 text-white backdrop-blur-md border border-white/10 flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label={t("รูปถัดไป", "Next photo")}
                title={t("รูปถัดไป", "Next photo")}
                className="absolute right-4 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 text-white backdrop-blur-md border border-white/10 flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </>
          )}

          {/* Bottom-Left Back to Map Mini Button */}
          <button
            type="button"
            onClick={onClose}
            className="absolute bottom-4 left-4 z-20 bg-white/95 hover:bg-white text-slate-900 text-xs font-medium px-3 py-2 rounded-xl shadow-lg flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Map className="w-4 h-4 text-teal-700 shrink-0" />
            <span>{t("กลับไปที่แผนที่", "Back to map")}</span>
          </button>
        </div>
      </div>

      {/* ================= MOBILE LAYOUT (< 768px): NATIVE FULL-SCREEN DARK VIEWER ================= */}
      <div className="flex md:hidden flex-col w-full h-full bg-black">
        {/* Top Bar */}
        <div className="px-3 py-3 flex items-center justify-between gap-2 bg-black/80 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label={t("ย้อนกลับ", "Back")}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white truncate">
                {buildingName}
              </p>
              <p className="text-xs text-white/70 tabular-nums">
                {safeIdx + 1} / {images.length}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t("ปิดแกลเลอรีรูปภาพ", "Close photo gallery")}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Center Swipe Stage */}
        <div
          className="flex-1 relative flex items-center justify-center overflow-hidden px-2"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={images[safeIdx]}
            alt={t(
              `${buildingName} รูปที่ ${safeIdx + 1}`,
              `${buildingName} photo ${safeIdx + 1}`
            )}
            className="max-w-full max-h-full object-contain select-none"
          />

          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={handlePrev}
                aria-label={t("รูปก่อนหน้า", "Previous photo")}
                className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 text-white border border-white/15 flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label={t("รูปถัดไป", "Next photo")}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 text-white border border-white/15 flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}
        </div>

        {/* Bottom Thumbnail Strip */}
        {images.length > 1 && (
          <div className="px-3 py-3 bg-black/90 border-t border-white/10 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
            {images.map((url, idx) => {
              const isActive = idx === safeIdx;
              return (
                <button
                  key={`mobile-strip-thumb-${idx}`}
                  type="button"
                  onClick={() => onChangeIndex(idx)}
                  aria-label={t(`ดูรูปที่ ${idx + 1}`, `View photo ${idx + 1}`)}
                  className={`h-14 aspect-[4/3] rounded-lg overflow-hidden shrink-0 cursor-pointer transition-all ${
                    isActive
                      ? "ring-2 ring-white"
                      : "opacity-55 hover:opacity-90"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt={t(`รูปย่อ ${idx + 1}`, `Thumbnail ${idx + 1}`)}
                    className="w-full h-full object-cover"
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
