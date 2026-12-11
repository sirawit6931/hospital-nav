"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  MapPin,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  getAnnouncementImages,
  type Announcement,
  type MapNode,
} from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  getAnnouncementText,
  getBuildingName,
} from "@/lib/hospitalTranslations";

interface AnnouncementDetailModalProps {
  announcements: Announcement[];
  activeAnnouncementId: number | null;
  buildings: MapNode[];
  onClose: () => void;
  onSelectAnnouncementId?: (id: number) => void;
  onNavigateToBuilding: (building: MapNode) => void;
}

export default function AnnouncementDetailModal({
  announcements,
  activeAnnouncementId,
  buildings,
  onClose,
  onSelectAnnouncementId,
  onNavigateToBuilding,
}: AnnouncementDetailModalProps) {
  const { lang, t } = useLanguage();
  const [mounted, setMounted] = useState(false);
  const [imageIdx, setImageIdx] = useState(0);
  const [isZoomed, setIsZoomed] = useState(false);
  const swipeStartXRef = useRef<number | null>(null);
  const didSwipeRef = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const currentIdx = useMemo(() => {
    if (activeAnnouncementId === null || announcements.length === 0) return -1;
    const found = announcements.findIndex((a) => a.id === activeAnnouncementId);
    return found >= 0 ? found : 0;
  }, [announcements, activeAnnouncementId]);

  const activeAnnouncement =
    currentIdx >= 0 ? announcements[currentIdx] : null;
  const images = useMemo(
    () => getAnnouncementImages(activeAnnouncement),
    [activeAnnouncement]
  );

  // Reset image index & zoom whenever announcement changes
  useEffect(() => {
    setImageIdx(0);
    setIsZoomed(false);
  }, [activeAnnouncement?.id]);

  // Reset zoom when switching slides
  useEffect(() => {
    setIsZoomed(false);
  }, [imageIdx]);

  // Keyboard support: Escape to close, ArrowLeft / ArrowRight to navigate photos
  useEffect(() => {
    if (!activeAnnouncement) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (images.length > 1) {
        if (e.key === "ArrowLeft") {
          setImageIdx((prev) => (prev - 1 + images.length) % images.length);
        } else if (e.key === "ArrowRight") {
          setImageIdx((prev) => (prev + 1) % images.length);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeAnnouncement, images.length, onClose]);

  const linkedBuilding = useMemo(() => {
    const rawId = (activeAnnouncement?.target_building_id || "").trim();
    if (!rawId) return null;
    return buildings.find((b) => String(b.id) === rawId) ?? null;
  }, [activeAnnouncement?.target_building_id, buildings]);

  if (!mounted || typeof document === "undefined" || !activeAnnouncement) {
    return null;
  }

  const safeImgIdx = images.length > 0 ? imageIdx % images.length : 0;
  const { title: rawTitle, message: rawMessage } = getAnnouncementText(
    activeAnnouncement,
    lang
  );
  const title = rawTitle.trim() || t("ประกาศโรงพยาบาล", "Hospital Notice");
  const message = rawMessage.trim();
  const level = (activeAnnouncement.level || "info").toLowerCase();

  const severity =
    level === "urgent" || level === "danger" || level === "error"
      ? {
          label: t("ประกาศด่วน", "Urgent"),
          dotCls: "bg-red-500",
          ambientGlow:
            "radial-gradient(circle at 0% 0%, rgba(239, 68, 68, 0.09), transparent 55%)",
        }
      : level === "warning"
        ? {
            label: t("แจ้งเตือน", "Notice"),
            dotCls: "bg-amber-400",
            ambientGlow:
              "radial-gradient(circle at 0% 0%, rgba(245, 158, 11, 0.08), transparent 55%)",
          }
        : {
            label: t("ข้อมูลทั่วไป", "General Info"),
            dotCls: "bg-sky-400",
            ambientGlow:
              "radial-gradient(circle at 0% 0%, rgba(56, 189, 248, 0.08), transparent 55%)",
          };

  const formattedDate = activeAnnouncement.created_at
    ? new Date(activeAnnouncement.created_at).toLocaleDateString(
        lang === "en" ? "en-US" : "th-TH",
        {
          day: "numeric",
          month: "short",
          year: "numeric",
        }
      )
    : null;

  const prevImage = () => {
    if (images.length <= 1) return;
    setImageIdx((prev) => (prev - 1 + images.length) % images.length);
  };

  const nextImage = () => {
    if (images.length <= 1) return;
    setImageIdx((prev) => (prev + 1) % images.length);
  };

  const handleStageTouchStart = (e: React.TouchEvent) => {
    if (isZoomed || images.length <= 1 || e.touches.length !== 1) return;
    swipeStartXRef.current = e.touches[0].clientX;
    didSwipeRef.current = false;
  };

  const handleStageTouchEnd = (e: React.TouchEvent) => {
    if (swipeStartXRef.current === null || e.changedTouches.length === 0) {
      return;
    }
    const deltaX = e.changedTouches[0].clientX - swipeStartXRef.current;
    swipeStartXRef.current = null;
    if (Math.abs(deltaX) >= 40 && images.length > 1) {
      didSwipeRef.current = true;
      if (deltaX < 0) nextImage();
      else prevImage();
    }
  };

  const handleSwitchAnnouncement = (delta: -1 | 1) => {
    if (announcements.length <= 1 || !onSelectAnnouncementId) return;
    setImageIdx(0);
    setIsZoomed(false);
    const nextIdx =
      (currentIdx + delta + announcements.length) % announcements.length;
    onSelectAnnouncementId(announcements[nextIdx].id);
  };

  const renderTopControls = () => (
    <div className="flex items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 border border-white/10 text-white text-[11px] font-medium leading-none shrink-0">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${severity.dotCls}`}
          />
          <span>{severity.label}</span>
        </span>
        {formattedDate && (
          <span className="text-xs text-slate-400 tabular-nums truncate">
            {formattedDate}
          </span>
        )}
      </div>

      <div className="inline-flex items-center rounded-full bg-white/10 border border-white/10 text-white p-0.5 shrink-0">
        {announcements.length > 1 && onSelectAnnouncementId && (
          <>
            <button
              type="button"
              onClick={() => handleSwitchAnnouncement(-1)}
              aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
              className="w-6 h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="px-1 text-[11px] font-medium text-white/95 tabular-nums leading-none">
              {currentIdx + 1}/{announcements.length}
            </span>
            <button
              type="button"
              onClick={() => handleSwitchAnnouncement(1)}
              aria-label={t("ประกาศถัดไป", "Next announcement")}
              className="w-6 h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronRight size={14} />
            </button>
            <span
              className="w-px h-3.5 bg-white/20 mx-0.5"
              aria-hidden="true"
            />
          </>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={t("ปิดประกาศ", "Close announcement")}
          className="w-6 h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );

  const renderBuildingAction = () => {
    if (!linkedBuilding) return null;
    const buildingLabel = getBuildingName(linkedBuilding, lang);
    const closedSuffix =
      linkedBuilding.is_active === false
        ? ` ${t("(ปิดใช้งานชั่วคราว)", "(Temporarily Closed)")}`
        : "";
    return (
      <div className="pt-4 border-t border-white/10 shrink-0">
        <button
          type="button"
          onClick={() => {
            onClose();
            onNavigateToBuilding(linkedBuilding);
          }}
          title={`${buildingLabel}${closedSuffix}`}
          className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl bg-white text-slate-950 hover:bg-slate-100 text-sm font-medium transition-colors cursor-pointer max-w-full"
        >
          <MapPin size={15} className="shrink-0 text-slate-700" />
          <span className="truncate">
            {buildingLabel}
            {closedSuffix}
          </span>
          <ArrowUpRight size={15} className="shrink-0 text-slate-500" />
        </button>
      </div>
    );
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[900] flex items-center justify-center p-3.5 sm:p-6"
    >
      {/* Deep Frosted Backdrop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/80 backdrop-blur-md"
      />

      {images.length > 0 ? (
        /* Split Editorial Gallery Viewer (Desktop) / Stacked (Mobile) */
        <div
          key={activeAnnouncement.id}
          className="relative w-full max-w-4xl max-h-[90vh] rounded-2xl overflow-hidden border border-white/12 bg-slate-900 shadow-2xl grid grid-cols-1 md:grid-cols-[minmax(0,1.55fr)_minmax(300px,1fr)] announcement-fade-in"
        >
          {/* Left Media Stage */}
          <div
            onTouchStart={handleStageTouchStart}
            onTouchEnd={handleStageTouchEnd}
            className="relative bg-neutral-950 h-[280px] sm:h-[360px] md:h-[520px] max-h-[48vh] md:max-h-[82vh] overflow-hidden select-none group"
          >
            {/* Horizontal Sliding Track */}
            <div
              className="flex h-full w-full transition-transform duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform"
              style={{ transform: `translate3d(-${safeImgIdx * 100}%, 0, 0)` }}
            >
              {images.map((imgUrl, idx) => {
                const isCurrent = idx === safeImgIdx;
                return (
                  <div
                    key={`${activeAnnouncement.id}-stage-${idx}`}
                    onClick={() => {
                      if (didSwipeRef.current) {
                        didSwipeRef.current = false;
                        return;
                      }
                      if (isCurrent) setIsZoomed((prev) => !prev);
                    }}
                    className={`w-full h-full shrink-0 flex items-center justify-center overflow-hidden p-3 sm:p-5 ${
                      isCurrent
                        ? isZoomed
                          ? "cursor-zoom-out"
                          : "cursor-zoom-in"
                        : ""
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imgUrl}
                      alt={`${title} (${idx + 1}/${images.length})`}
                      draggable={false}
                      style={{
                        transform:
                          isCurrent && isZoomed ? "scale(1.75)" : "scale(1)",
                      }}
                      className="max-w-full max-h-full object-contain transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    />
                  </div>
                );
              })}
            </div>

            {/* Discreet Corner Zoom Toggle (32px icon-only) */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsZoomed((prev) => !prev);
              }}
              aria-label={
                isZoomed
                  ? t("ย่อรูปกลับขนาดปกติ", "Reset zoom")
                  : t("ซูมดูรายละเอียดรูปภาพ", "Zoom in image")
              }
              title={isZoomed ? t("ย่อรูป", "Zoom out") : t("ซูมรูป", "Zoom in")}
              className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-slate-950/60 hover:bg-slate-950/85 backdrop-blur-md border border-white/12 text-white/90 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              {isZoomed ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
            </button>

            {/* Stage Edge Navigation Arrows (32px icon-only, when > 1 image) */}
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    prevImage();
                  }}
                  aria-label={t("รูปก่อนหน้า", "Previous photo")}
                  className="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-slate-950/55 hover:bg-slate-950/85 backdrop-blur-md border border-white/12 text-white/90 hover:text-white flex items-center justify-center opacity-80 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    nextImage();
                  }}
                  aria-label={t("รูปถัดไป", "Next photo")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-slate-950/55 hover:bg-slate-950/85 backdrop-blur-md border border-white/12 text-white/90 hover:text-white flex items-center justify-center opacity-80 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}

            {/* Bottom Thumbnail Strip + Discreet Counter Overlay */}
            {images.length > 1 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-3.5 pb-3 pt-8 bg-gradient-to-t from-neutral-950/85 via-neutral-950/35 to-transparent flex items-center justify-between gap-3">
                <div className="pointer-events-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                  {images.map((thumbUrl, idx) => {
                    const isActiveThumb = idx === safeImgIdx;
                    return (
                      <button
                        key={`${activeAnnouncement.id}-thumb-${idx}`}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setImageIdx(idx);
                        }}
                        aria-label={t(
                          `ดูรูปที่ ${idx + 1} จาก ${images.length}`,
                          `View photo ${idx + 1} of ${images.length}`
                        )}
                        className={`relative w-11 h-8 rounded-md overflow-hidden border transition-all duration-200 shrink-0 cursor-pointer ${
                          isActiveThumb
                            ? "border-white ring-1 ring-white/40 opacity-100"
                            : "border-white/15 opacity-55 hover:opacity-90"
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={thumbUrl}
                          alt=""
                          draggable={false}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    );
                  })}
                </div>

                <span className="shrink-0 px-2 py-0.5 rounded-full bg-slate-950/65 backdrop-blur-md border border-white/10 text-[11px] font-medium text-white/80 tabular-nums">
                  {safeImgIdx + 1} / {images.length}
                </span>
              </div>
            )}
          </div>

          {/* Right Details Panel */}
          <div className="bg-slate-900 md:border-l border-t md:border-t-0 border-white/10 p-5 sm:p-6 flex flex-col justify-between min-h-0 max-h-[42vh] md:max-h-[82vh]">
            {renderTopControls()}

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-4 space-y-2.5">
              <h2 className="font-heading text-lg font-semibold text-white leading-snug">
                {title}
              </h2>
              {message && (
                <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                  {message}
                </p>
              )}
              {activeAnnouncement.expires_at && (
                <p className="text-xs text-slate-400 pt-1 tabular-nums">
                  {t("แสดงถึงวันที่", "Valid until")}{" "}
                  {new Date(activeAnnouncement.expires_at).toLocaleString(
                    lang === "en" ? "en-US" : "th-TH",
                    {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    }
                  )}
                </p>
              )}
            </div>

            {renderBuildingAction()}
          </div>
        </div>
      ) : (
        /* Focused Dark Reading Card for Text-Only Announcements */
        <div
          key={activeAnnouncement.id}
          className="relative w-full max-w-lg max-h-[88vh] rounded-2xl bg-slate-900 border border-white/12 text-white shadow-2xl p-5 sm:p-6 flex flex-col overflow-hidden announcement-fade-in"
        >
          {/* Subtle priority-tinted corner ambient whisper */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ background: severity.ambientGlow }}
          />

          <div className="relative flex flex-col min-h-0 flex-1">
            {renderTopControls()}

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-4 space-y-2.5">
              <h2 className="font-heading text-lg font-semibold text-white leading-snug">
                {title}
              </h2>
              {message && (
                <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                  {message}
                </p>
              )}
              {activeAnnouncement.expires_at && (
                <p className="text-xs text-slate-400 pt-1 tabular-nums">
                  {t("แสดงถึงวันที่", "Valid until")}{" "}
                  {new Date(activeAnnouncement.expires_at).toLocaleString(
                    lang === "en" ? "en-US" : "th-TH",
                    {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    }
                  )}
                </p>
              )}
            </div>

            {renderBuildingAction()}
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}
