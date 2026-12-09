"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Info,
  MapPin,
  Maximize2,
  Megaphone,
  RotateCcw,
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

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.5;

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
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // Fullscreen Lightbox zoom & pan state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 });
  const swipeStartXRef = useRef<number | null>(null);
  const lastTapAtRef = useRef<number>(0);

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

  // Reset image carousel and zoom whenever announcement changes
  useEffect(() => {
    setImageIdx(0);
    setLightboxOpen(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [activeAnnouncement?.id]);

  // Reset zoom/pan when changing lightbox slide
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [imageIdx, lightboxOpen]);

  // Escape key closes Lightbox first, then Modal; Left/Right arrows navigate slides
  useEffect(() => {
    if (!activeAnnouncement) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightboxOpen) {
          setLightboxOpen(false);
        } else {
          onClose();
        }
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
  }, [activeAnnouncement, lightboxOpen, images.length, onClose]);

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
  const hasExplicitTitle = rawTitle.trim().length > 0;
  const level = (activeAnnouncement.level || "info").toLowerCase();

  const levelMeta =
    level === "urgent" || level === "danger" || level === "error"
      ? {
          label: t("ประกาศด่วน", "Urgent Notice"),
          iconColor: "text-red-600",
          textCls: "text-red-600",
          Icon: AlertTriangle,
        }
      : level === "warning"
        ? {
            label: t("แจ้งเตือน / ปรับปรุง", "Service Update"),
            iconColor: "text-amber-500",
            textCls: "text-amber-700",
            Icon: Megaphone,
          }
        : {
            label: t("ประกาศโรงพยาบาล", "Hospital Notice"),
            iconColor: "text-teal-600",
            textCls: "text-slate-700",
            Icon: Info,
          };
  const ModalLevelIcon = levelMeta.Icon;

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
    if (e.touches.length === 1) {
      swipeStartXRef.current = e.touches[0].clientX;
    }
  };

  const handleStageTouchEnd = (e: React.TouchEvent) => {
    if (swipeStartXRef.current === null || e.changedTouches.length === 0) {
      return;
    }
    const deltaX = e.changedTouches[0].clientX - swipeStartXRef.current;
    swipeStartXRef.current = null;
    if (Math.abs(deltaX) >= 42) {
      if (deltaX < 0) nextImage();
      else prevImage();
    }
  };

  const clampZoom = (next: number) =>
    Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(next.toFixed(2))));

  const handleZoomIn = () => {
    setZoom((prev) => clampZoom(prev + ZOOM_STEP));
  };

  const handleZoomOut = () => {
    setZoom((prev) => {
      const next = clampZoom(prev - ZOOM_STEP);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const handleResetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleDoubleTapToggleZoom = () => {
    if (zoom > 1) {
      handleResetZoom();
    } else {
      setZoom(2);
      setPan({ x: 0, y: 0 });
    }
  };

  const handleLightboxPointerDown = (e: React.PointerEvent) => {
    const now = Date.now();
    if (now - lastTapAtRef.current < 280) {
      lastTapAtRef.current = 0;
      handleDoubleTapToggleZoom();
      return;
    }
    lastTapAtRef.current = now;

    if (zoom > 1) {
      dragRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        originX: pan.x,
        originY: pan.y,
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } else {
      swipeStartXRef.current = e.clientX;
    }
  };

  const handleLightboxPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active || zoom <= 1) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPan({
      x: dragRef.current.originX + dx,
      y: dragRef.current.originY + dy,
    });
  };

  const handleLightboxPointerUp = (e: React.PointerEvent) => {
    if (dragRef.current.active) {
      dragRef.current.active = false;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore if not captured
      }
      return;
    }
    if (zoom <= 1 && swipeStartXRef.current !== null) {
      const deltaX = e.clientX - swipeStartXRef.current;
      swipeStartXRef.current = null;
      if (Math.abs(deltaX) >= 48 && images.length > 1) {
        if (deltaX < 0) nextImage();
        else prevImage();
      }
    }
  };

  const handleSwitchAnnouncement = (delta: -1 | 1) => {
    if (announcements.length <= 1 || !onSelectAnnouncementId) return;
    const nextIdx =
      (currentIdx + delta + announcements.length) % announcements.length;
    onSelectAnnouncementId(announcements[nextIdx].id);
  };

  return createPortal(
    <>
      {/* Announcement Reader Modal */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-0 z-[900] flex items-center justify-center p-3.5 sm:p-5"
      >
        <div
          onClick={onClose}
          className="absolute inset-0 bg-slate-900/45 backdrop-blur-[2px]"
        />

        <div className="relative bg-white border border-slate-200/90 shadow-2xl rounded-2xl max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden">
          {/* Clean Header */}
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0 text-xs">
              <span
                className={`inline-flex items-center gap-2 font-medium ${levelMeta.textCls}`}
              >
                <ModalLevelIcon
                  strokeWidth={2}
                  className={`w-5 h-5 shrink-0 bg-transparent ${levelMeta.iconColor}`}
                />
                <span className="truncate">{levelMeta.label}</span>
              </span>
              {formattedDate && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-400 tabular-nums shrink-0">
                    {formattedDate}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {announcements.length > 1 && onSelectAnnouncementId && (
                <div className="inline-flex items-center gap-0.5 mr-1 bg-slate-100/80 rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => handleSwitchAnnouncement(-1)}
                    aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
                    className="w-6 h-6 rounded-md hover:bg-white text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="px-1.5 text-[11px] font-medium text-slate-600 tabular-nums">
                    {currentIdx + 1}/{announcements.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSwitchAnnouncement(1)}
                    aria-label={t("ประกาศถัดไป", "Next announcement")}
                    className="w-6 h-6 rounded-md hover:bg-white text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label={t("ปิดประกาศ", "Close announcement")}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X size={18} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Scrollable Body (Image Carousel + Full Text) */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
            {images.length > 0 && (
              <div
                onTouchStart={handleStageTouchStart}
                onTouchEnd={handleStageTouchEnd}
                className="relative bg-slate-100 border-b border-slate-100 select-none"
              >
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={t(
                    "ขยายดูรูปภาพเต็มหน้าจอ",
                    "View image fullscreen"
                  )}
                  className="w-full h-[240px] sm:h-[290px] flex items-center justify-center cursor-zoom-in p-2"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={images[safeImgIdx]}
                    alt={`${title} (${safeImgIdx + 1}/${images.length})`}
                    className="max-w-full max-h-full object-contain rounded-md"
                  />
                </button>

                {/* Top-Right Fullscreen Expand Button */}
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  title={t("ขยายเต็มจอ", "Expand fullscreen")}
                  aria-label={t("ขยายเต็มจอ", "Expand fullscreen")}
                  className="absolute top-2.5 right-2.5 h-8 px-2.5 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white text-[11px] font-medium inline-flex items-center gap-1.5 backdrop-blur-xs transition-colors cursor-pointer"
                >
                  <Maximize2 size={13} />
                  <span>{t("ขยายรูป", "Zoom")}</span>
                </button>

                {/* Bottom-Right Slide Counter */}
                {images.length > 1 && (
                  <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[11px] font-medium tabular-nums backdrop-blur-xs">
                    {safeImgIdx + 1} / {images.length}
                  </span>
                )}

                {/* Carousel Left/Right Arrows */}
                {images.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        prevImage();
                      }}
                      aria-label={t("รูปก่อนหน้า", "Previous image")}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 hover:bg-white border border-slate-200/80 text-slate-700 shadow-sm flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ChevronLeft size={17} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        nextImage();
                      }}
                      aria-label={t("รูปถัดไป", "Next image")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 hover:bg-white border border-slate-200/80 text-slate-700 shadow-sm flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ChevronRight size={17} />
                    </button>
                  </>
                )}

                {/* Subtle Pagination Dots */}
                {images.length > 1 && (
                  <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-slate-900/50 backdrop-blur-xs px-2 py-1 rounded-full">
                    {images.map((_, i) => (
                      <button
                        key={`ann-dot-${i}`}
                        type="button"
                        onClick={() => setImageIdx(i)}
                        aria-label={t(`ไปที่รูปที่ ${i + 1}`, `Go to image ${i + 1}`)}
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          i === safeImgIdx
                            ? "w-4 bg-white"
                            : "w-1.5 bg-white/55 hover:bg-white/80"
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Full Announcement Text (compact / omitted cleanly for image-only announcements) */}
            {(hasExplicitTitle || message || activeAnnouncement.expires_at) && (
              <div className="px-5 py-4 space-y-2">
                {hasExplicitTitle && (
                  <h2 className="font-heading text-base sm:text-[17px] font-semibold text-slate-900 leading-snug">
                    {title}
                  </h2>
                )}
                {message && (
                  <p className="text-[13.5px] text-slate-600 leading-relaxed whitespace-pre-line">
                    {message}
                  </p>
                )}
                {activeAnnouncement.expires_at && (
                  <p className="text-[11px] text-slate-400 pt-0.5 tabular-nums">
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
            )}
          </div>

          {/* Target Building Jump CTA Footer */}
          {linkedBuilding && (
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/60 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateToBuilding(linkedBuilding);
                }}
                className="w-full h-10 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <MapPin size={16} className="shrink-0" />
                <span className="truncate">
                  {linkedBuilding.is_active === false
                    ? t(
                        `ดูตำแหน่ง ${getBuildingName(linkedBuilding, "th")} (ปิดใช้งานชั่วคราว)`,
                        `Locate ${getBuildingName(linkedBuilding, "en")} (Temporarily Closed)`
                      )
                    : t(
                        `ดูตำแหน่ง / นำทางไปที่ ${getBuildingName(linkedBuilding, "th")}`,
                        `Locate / Navigate to ${getBuildingName(linkedBuilding, "en")}`
                      )}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Fullscreen Zoomable Image Lightbox */}
      {lightboxOpen && images.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("ดูรูปภาพขนาดใหญ่", "Fullscreen image viewer")}
          className="fixed inset-0 z-[950] bg-slate-950/95 flex flex-col select-none"
        >
          {/* Lightbox Top Bar */}
          <div className="px-4 py-3 flex items-center justify-between gap-3 text-white border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2 text-xs text-slate-300 tabular-nums">
              <span>
                {safeImgIdx + 1} / {images.length}
              </span>
              <span className="text-white/25">·</span>
              <span>{Math.round(zoom * 100)}%</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleZoomOut}
                disabled={zoom <= MIN_ZOOM}
                aria-label={t("ย่อรูป", "Zoom out")}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <ZoomOut size={16} />
              </button>
              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= MAX_ZOOM}
                aria-label={t("ขยายรูป", "Zoom in")}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <ZoomIn size={16} />
              </button>
              <button
                type="button"
                onClick={handleResetZoom}
                disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
                aria-label={t("รีเซ็ตการซูม", "Reset zoom")}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <RotateCcw size={15} />
              </button>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label={t("ปิดภาพเต็มจอ", "Close fullscreen viewer")}
                className="ml-1 w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Interactive Zoom & Pan Stage */}
          <div
            onPointerDown={handleLightboxPointerDown}
            onPointerMove={handleLightboxPointerMove}
            onPointerUp={handleLightboxPointerUp}
            onPointerCancel={handleLightboxPointerUp}
            style={{ touchAction: "none" }}
            className={`relative flex-1 min-h-0 flex items-center justify-center overflow-hidden p-4 ${
              zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={images[safeImgIdx]}
              alt={`${title} (${safeImgIdx + 1}/${images.length})`}
              draggable={false}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transition: dragRef.current.active
                  ? "none"
                  : "transform 160ms ease-out",
              }}
              className="max-w-full max-h-full object-contain pointer-events-none"
            />

            {images.length > 1 && (
              <>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    prevImage();
                  }}
                  aria-label={t("รูปก่อนหน้า", "Previous image")}
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center backdrop-blur-xs transition-colors cursor-pointer"
                >
                  <ChevronLeft size={20} />
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    nextImage();
                  }}
                  aria-label={t("รูปถัดไป", "Next image")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center backdrop-blur-xs transition-colors cursor-pointer"
                >
                  <ChevronRight size={20} />
                </button>
              </>
            )}
          </div>

          <div className="px-4 py-2 text-center text-[11px] text-slate-400 border-t border-white/10 shrink-0">
            {t(
              "แตะสองครั้งเพื่อซูม · ลากเพื่อเลื่อนดูรายละเอียด",
              "Double-tap to zoom · Drag to pan"
            )}
          </div>
        </div>
      )}
    </>,
    document.body
  );
}
