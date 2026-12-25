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
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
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
          pillCls: "bg-amber-50 text-amber-800 border border-amber-200/90",
          dotCls: "bg-amber-500",
        }
      : level === "warning"
        ? {
            label: t("แจ้งเตือน", "Notice"),
            pillCls: "bg-amber-50 text-amber-800 border border-amber-200/90",
            dotCls: "bg-amber-500",
          }
        : {
            label: t("ข้อมูลทั่วไป", "General Info"),
            pillCls: "bg-[#E6F3EF] text-[#0B534D] border border-[#BFE0D7]",
            dotCls: "bg-[#0D665F]",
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
    swipeStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
    didSwipeRef.current = false;
  };

  const handleStageTouchEnd = (e: React.TouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || e.changedTouches.length === 0) {
      return;
    }
    const deltaX = e.changedTouches[0].clientX - start.x;
    const deltaY = e.changedTouches[0].clientY - start.y;
    if (Math.abs(deltaX) >= 40 && Math.abs(deltaX) > Math.abs(deltaY) && images.length > 1) {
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

  const linkedBuildingLabel = linkedBuilding
    ? getBuildingName(linkedBuilding, lang) +
      (linkedBuilding.is_active === false
        ? ` ${t("(ปิดใช้งานชั่วคราว)", "(Temporarily Closed)")}`
        : "")
    : null;

  const renderTopControls = () => (
    <div className="px-6 pt-5 pb-4 border-b border-[#E4EAE7] flex items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold leading-none shrink-0 ${severity.pillCls}`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${severity.dotCls}`}
          />
          <span>{severity.label}</span>
        </span>
        {formattedDate && (
          <span className="text-xs text-[#64748B] tabular-nums truncate">
            {formattedDate}
          </span>
        )}
      </div>

      <div className="inline-flex items-center rounded-full bg-white border border-[#D4DDD8] text-[#1E2E29] p-0.5 shadow-xs shrink-0">
        {announcements.length > 1 && onSelectAnnouncementId && (
          <>
            <button
              type="button"
              onClick={() => handleSwitchAnnouncement(-1)}
              aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
              className="w-6 h-6 rounded-full text-[#52635D] hover:text-[#15221E] hover:bg-[#E7F0ED] flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="px-1.5 text-[11px] font-medium text-[#3F4F4A] tabular-nums leading-none">
              {currentIdx + 1}/{announcements.length}
            </span>
            <button
              type="button"
              onClick={() => handleSwitchAnnouncement(1)}
              aria-label={t("ประกาศถัดไป", "Next announcement")}
              className="w-6 h-6 rounded-full text-[#52635D] hover:text-[#15221E] hover:bg-[#E7F0ED] flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronRight size={14} />
            </button>
            <span
              className="w-px h-3.5 bg-[#DCE4E0] mx-0.5"
              aria-hidden="true"
            />
          </>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={t("ปิดประกาศ", "Close announcement")}
          className="w-6 h-6 rounded-full text-[#64748B] hover:text-[#15221E] hover:bg-[#E7EEEC] flex items-center justify-center transition-colors cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );

  const renderBodyContent = (hasImages: boolean) => (
    <div className="px-6 py-5 flex-1 min-h-0 overflow-y-auto overscroll-contain">
      <h2 className="font-heading text-xl font-bold text-[#15221E] leading-snug">
        {title}
      </h2>
      {message ? (
        <p className="mt-3 text-[14px] text-[#3F4F4A] leading-relaxed whitespace-pre-line">
          {message}
        </p>
      ) : (
        <div className="bg-[#EFF5F2] border border-[#D3E3DD] rounded-xl p-3.5 mt-4">
          {linkedBuildingLabel ? (
            <div className="flex items-start gap-2.5">
              <div className="w-7 h-7 rounded-lg bg-[#E0EFEA] text-[#0D665F] flex items-center justify-center shrink-0 mt-0.5">
                <MapPin size={15} />
              </div>
              <div className="min-w-0">
                <p className="text-[11.5px] font-semibold text-[#0B534D]">
                  {t("อาคารที่เกี่ยวข้อง", "Related Building")}
                </p>
                <p className="text-[13.5px] font-semibold text-[#15221E] leading-snug mt-0.5">
                  {linkedBuildingLabel}
                </p>
                <p className="text-[12.5px] text-[#4B5B56] leading-relaxed mt-1">
                  {t(
                    "กดปุ่มด้านล่างเพื่อเปิดดูตำแหน่งและนำทางไปยังอาคารนี้บนแผนที่",
                    "Tap the button below to view this building on the map and get directions."
                  )}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-[13px] text-[#4B5B56] leading-relaxed">
              {hasImages
                ? t(
                    "สามารถดูรายละเอียดเพิ่มเติมจากภาพประกาศด้านซ้าย หรือแตะที่ภาพเพื่อขยายดูชัดเจนยิ่งขึ้น",
                    "View additional details in the notice image, or tap the image to zoom in."
                  )
                : t(
                    "ประกาศประชาสัมพันธ์จากโรงพยาบาลสกลนคร",
                    "Official announcement from Sakon Nakhon Hospital."
                  )}
            </p>
          )}
        </div>
      )}
      {activeAnnouncement.expires_at && (
        <p className="mt-3.5 text-xs text-[#64748B] tabular-nums">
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
  );

  const renderBuildingAction = (bgClass = "bg-white") => {
    if (!linkedBuilding || !linkedBuildingLabel) return null;
    return (
      <div className={`px-6 py-4 ${bgClass} border-t border-[#E4EAE7] shrink-0`}>
        <button
          type="button"
          onClick={() => {
            onClose();
            onNavigateToBuilding(linkedBuilding);
          }}
          title={linkedBuildingLabel}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0D665F] hover:bg-[#0A524C] text-white font-semibold py-2.5 px-4 shadow-xs transition-colors cursor-pointer"
        >
          <MapPin size={16} className="shrink-0" />
          <span className="truncate">
            {t("ไปยัง", "Go to")} {linkedBuildingLabel}
          </span>
          <ArrowUpRight size={16} className="shrink-0" />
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
      {/* Clean Frosted Backdrop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-[#0F1715]/55 backdrop-blur-xs"
      />

      {images.length > 0 ? (
        /* Balanced 2-Column Light Panel + Soft Charcoal Media Stage */
        <div
          key={activeAnnouncement.id}
          className="relative w-full max-w-[820px] max-h-[86vh] rounded-2xl bg-white border border-[#D4DDD8] shadow-2xl overflow-hidden grid grid-cols-1 md:grid-cols-[1.25fr_1fr] announcement-fade-in"
        >
          {/* Left Media Stage */}
          <div
            onTouchStart={handleStageTouchStart}
            onTouchEnd={handleStageTouchEnd}
            className="relative bg-[#181E1C] h-[270px] sm:h-[340px] md:h-[500px] max-h-[45vh] md:max-h-[86vh] overflow-hidden select-none group"
          >
            {/* Ambient Blurred Backdrop Layer */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={images[safeImgIdx]}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-cover blur-2xl opacity-25 scale-110"
            />

            {/* Horizontal Sliding Track */}
            <div
              key={activeAnnouncement.id}
              className="relative z-[1] flex h-full w-full transition-transform duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:duration-[150ms] will-change-transform"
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
                      className="max-w-full max-h-full object-contain transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] drop-shadow-md"
                    />
                  </div>
                );
              })}
            </div>

            {/* Corner Zoom Toggle */}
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
              className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-sm border border-white/15 text-white/90 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              {isZoomed ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
            </button>

            {/* Stage Edge Navigation Arrows */}
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    prevImage();
                  }}
                  aria-label={t("รูปก่อนหน้า", "Previous photo")}
                  className="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-black/40 hover:bg-black/65 backdrop-blur-sm border border-white/15 text-white/90 hover:text-white flex items-center justify-center opacity-85 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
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
                  className="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-black/40 hover:bg-black/65 backdrop-blur-sm border border-white/15 text-white/90 hover:text-white flex items-center justify-center opacity-85 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}

            {/* Bottom Thumbnail Strip + Counter */}
            {images.length > 1 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-3.5 pb-3 pt-8 bg-gradient-to-t from-[#181E1C]/85 via-[#181E1C]/35 to-transparent flex items-center justify-between gap-3">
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
                            : "border-white/20 opacity-60 hover:opacity-95"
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

                <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 text-[11px] font-medium text-white/90 tabular-nums">
                  {safeImgIdx + 1} / {images.length}
                </span>
              </div>
            )}
          </div>

          {/* Right Info Panel */}
          <div className="bg-[#F9FAF8] md:border-l border-t md:border-t-0 border-[#E4EAE7] flex flex-col min-h-0 max-h-[41vh] md:max-h-[86vh]">
            {renderTopControls()}
            {renderBodyContent(true)}
            {renderBuildingAction("bg-white")}
          </div>
        </div>
      ) : (
        /* Compact Single-Column Light Modal for Text-Only Announcements */
        <div
          key={activeAnnouncement.id}
          className="relative w-full max-w-[520px] max-h-[86vh] rounded-2xl bg-white border border-[#D4DDD8] shadow-2xl overflow-hidden flex flex-col announcement-fade-in"
        >
          <div className="bg-[#F9FAF8]">{renderTopControls()}</div>
          {renderBodyContent(false)}
          {renderBuildingAction("bg-[#F9FAF8]")}
        </div>
      )}
    </div>,
    document.body
  );
}
