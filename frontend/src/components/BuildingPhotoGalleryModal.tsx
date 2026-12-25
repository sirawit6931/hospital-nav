"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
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
  const activeThumbnailRef = useRef<HTMLButtonElement>(null);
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

  useEffect(() => {
    if (!mounted || !isOpen || images.length <= 1) return;
    activeThumbnailRef.current?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [mounted, isOpen, safeIdx, images.length]);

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

    const zoomLabel = isZoomed ? t("ย่อรูปภาพ", "Zoom out") : t("ขยายรูปภาพ", "Zoom in");

  return createPortal(
    // Keep the portal above the map controls and the building panel (z-500).
    <div className="fixed inset-0 z-[2000]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(
          `แกลเลอรีรูปภาพ ${buildingName}`,
          `Photo gallery of ${buildingName}`
        )}
        className="fixed inset-0 z-50 bg-[#121615]/95 backdrop-blur-md flex flex-col select-none"
      >
        <div className="h-14 shrink-0 px-4 sm:px-6 flex items-center justify-between border-b border-white/10">
          <div className="flex min-w-0 items-center gap-2.5 mr-3">
            <h2 className="text-sm sm:text-base font-semibold text-[#F7F8F5] truncate">
              {buildingName}
            </h2>
            <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium text-[#D8E2DD] tabular-nums">
              {safeIdx + 1} / {images.length}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsZoomed((z) => !z);
              }}
              aria-label={zoomLabel}
              title={zoomLabel}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
            >
              {isZoomed ? <ZoomOut className="w-5 h-5" /> : <ZoomIn className="w-5 h-5" />}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label={t("ปิดแกลเลอรีรูปภาพ", "Close photo gallery")}
              title={t("ปิด", "Close")}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div
          className="flex-1 relative min-h-0 flex items-center justify-center px-14 sm:px-20 py-4 overflow-hidden"
          onClick={onClose}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={images[safeIdx]}
            alt={t(
              `${buildingName} ภาพขนาดเต็ม ${safeIdx + 1}`,
              `${buildingName} full photo ${safeIdx + 1}`
            )}
            onClick={(e) => {
              e.stopPropagation();
              if (e.detail <= 1) setIsZoomed((z) => !z);
            }}
            className={`max-h-full max-w-full object-contain rounded-xl transition-transform duration-200 ${
              isZoomed ? "scale-150 cursor-zoom-out" : "scale-100 cursor-zoom-in"
            }`}
          />
          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePrev();
                }}
                aria-label={t("รูปก่อนหน้า", "Previous photo")}
                className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleNext();
                }}
                aria-label={t("รูปถัดไป", "Next photo")}
                className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </>
          )}
        </div>

        {images.length > 1 && (
          <div className="shrink-0 border-t border-white/10 bg-[#0D100F]/80 px-4 py-3">
            <div className="mx-auto flex w-fit max-w-full items-center gap-2 overflow-x-auto">
              {images.map((url, idx) => {
                const isActive = idx === safeIdx;
                return (
                  <button
                    key={idx}
                    ref={isActive ? activeThumbnailRef : undefined}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChangeIndex(idx);
                    }}
                    aria-label={t(`ดูรูปที่ ${idx + 1}`, `View photo ${idx + 1}`)}
                    aria-current={isActive ? "true" : undefined}
                    className={`w-16 h-12 sm:w-20 sm:h-14 shrink-0 rounded-lg overflow-hidden border-2 transition-all ${
                      isActive
                        ? "border-[#2DD4BF] opacity-100"
                        : "border-transparent opacity-50 hover:opacity-85"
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
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
