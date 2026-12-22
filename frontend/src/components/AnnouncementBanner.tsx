"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Megaphone,
  X,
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

const DISMISSED_STORAGE_KEY = "sakon_nav_dismissed_announcements_v1";
const SEEN_STORAGE_KEY = "sakon_nav_seen_announcements_v1";

function loadIdSet(storage: "session" | "local", key: string): Set<number> {
  if (typeof window === "undefined") return new Set();
  try {
    const store = storage === "local" ? window.localStorage : window.sessionStorage;
    const raw = store.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    );
  } catch {
    return new Set();
  }
}

function saveIdSet(storage: "session" | "local", key: string, ids: Set<number>) {
  if (typeof window === "undefined") return;
  try {
    const store = storage === "local" ? window.localStorage : window.sessionStorage;
    store.setItem(key, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

interface AnnouncementBannerProps {
  announcements: Announcement[];
  buildings?: MapNode[];
  compact?: boolean;
  floating?: boolean;
  reopenSignal?: number;
  onOpenDetail?: (announcement: Announcement) => void;
  onNavigateToBuilding?: (building: MapNode) => void;
  onBannerExpandedChange?: (expanded: boolean) => void;
}

function isAnnouncementActiveNow(item: Announcement): boolean {
  if (!item.is_active) return false;
  const now = Date.now();
  if (item.starts_at) {
    const startMs = Date.parse(item.starts_at);
    if (!Number.isNaN(startMs) && startMs > now) return false;
  }
  if (!item.expires_at) return true;
  const expMs = Date.parse(item.expires_at);
  if (Number.isNaN(expMs)) return true;
  return expMs > now;
}

export default function AnnouncementBanner({
  announcements,
  buildings = [],
  compact = false,
  floating = false,
  reopenSignal = 0,
  onOpenDetail,
  onNavigateToBuilding,
  onBannerExpandedChange,
}: AnnouncementBannerProps) {
  const { lang, t } = useLanguage();
  const [dismissedIds, setDismissedIds] = useState<Set<number>>(() =>
    loadIdSet("session", DISMISSED_STORAGE_KEY)
  );
  const [seenIds, setSeenIds] = useState<Set<number>>(() =>
    loadIdSet("local", SEEN_STORAGE_KEY)
  );
  const dismissedIdsRef = useRef<Set<number>>(dismissedIds);
  const seenIdsRef = useRef<Set<number>>(seenIds);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [imageIdx, setImageIdx] = useState(0);
  const swipeStartXRef = useRef<number | null>(null);
  const didSwipeRef = useRef(false);

  useEffect(() => {
    const loadedDismissed = loadIdSet("session", DISMISSED_STORAGE_KEY);
    const loadedSeen = loadIdSet("local", SEEN_STORAGE_KEY);
    dismissedIdsRef.current = loadedDismissed;
    seenIdsRef.current = loadedSeen;
    setDismissedIds(loadedDismissed);
    setSeenIds(loadedSeen);
  }, []);

  // Allow external triggers (e.g. main menu drawer) to reopen dismissed announcements cleanly
  useEffect(() => {
    if (!reopenSignal || reopenSignal <= 0) return;
    const empty = new Set<number>();
    dismissedIdsRef.current = empty;
    setDismissedIds(empty);
    saveIdSet("session", DISMISSED_STORAGE_KEY, empty);
    setCurrentIdx(0);
  }, [reopenSignal]);

  const activeList = announcements.filter((a) => isAnnouncementActiveNow(a));
  const visible = activeList.filter((a) => !dismissedIds.has(a.id));
  const safeIdx = visible.length > 0 ? currentIdx % visible.length : 0;
  const active = visible.length > 0 ? visible[safeIdx] : null;
  const activeId = active?.id ?? null;
  const isBannerExpanded = activeList.length > 0 && visible.length > 0 && Boolean(active);

  const onBannerExpandedChangeRef = useRef(onBannerExpandedChange);
  useEffect(() => {
    onBannerExpandedChangeRef.current = onBannerExpandedChange;
  }, [onBannerExpandedChange]);

  useEffect(() => {
    onBannerExpandedChangeRef.current?.(isBannerExpanded);
  }, [isBannerExpanded]);

  // Mark currently displayed announcement as seen/read automatically & reset photo carousel index
  useEffect(() => {
    setImageIdx(0);
    if (activeId === null) return;
    if (seenIdsRef.current.has(activeId)) return;
    const next = new Set(seenIdsRef.current);
    next.add(activeId);
    seenIdsRef.current = next;
    setSeenIds(next);
    saveIdSet("local", SEEN_STORAGE_KEY, next);
  }, [activeId]);

  if (activeList.length === 0) return null;

  const hasUnread = activeList.some((a) => !seenIds.has(a.id));

  const handleReopen = () => {
    const empty = new Set<number>();
    dismissedIdsRef.current = empty;
    setDismissedIds(empty);
    saveIdSet("session", DISMISSED_STORAGE_KEY, empty);
    // Open directly to the first unread announcement (if any), else index 0
    const firstUnreadIdx = activeList.findIndex((a) => !seenIds.has(a.id));
    setCurrentIdx(firstUnreadIdx >= 0 ? firstUnreadIdx : 0);
  };

  if (visible.length === 0 || !active) {
    if (!floating) return null;
    return (
      <button
        type="button"
        onClick={handleReopen}
        aria-label={t("เปิดดูประกาศโรงพยาบาล", "Show hospital announcements")}
        title={t("คลิกเพื่อดูประกาศโรงพยาบาล", "Click to view hospital announcements")}
        className="pointer-events-auto relative h-9 px-3.5 rounded-full bg-white/95 hover:bg-white border border-black/[0.08] shadow-[0_2px_10px_rgba(15,23,42,0.10)] text-xs font-bold text-[#0F172A] hover:text-[#0F766E] inline-flex items-center gap-2 transition-colors cursor-pointer"
      >
        <Megaphone
          className={`w-3.5 h-3.5 shrink-0 ${hasUnread ? "text-[#BE123C]" : "text-[#0F766E]"
            }`}
        />
        <span>{t("ประกาศ", "Notices")}</span>
        {hasUnread && (
          <span
            aria-label={t("มีประกาศที่ยังไม่ได้อ่าน", "Unread announcements")}
            className="w-2.5 h-2.5 rounded-full bg-[#DC2626] ring-2 ring-rose-100 shrink-0"
          />
        )}
      </button>
    );
  }

  const { title: activeTitle, message: activeMessage } = getAnnouncementText(
    active,
    lang
  );
  const level = (active.level || "info").toLowerCase();

  const severity =
    level === "urgent" || level === "danger" || level === "error"
      ? {
          label: t("ประกาศด่วน", "Urgent"),
          textCls: "text-[#B91C1C]",
          dotCls: "bg-[#DC2626]",
          overlayDotCls: "bg-red-500",
          ambientGlow:
            "radial-gradient(circle at 0% 0%, rgba(239, 68, 68, 0.09), transparent 58%)",
          barCls: "bg-[#DC2626]",
          tintBgCls: "bg-[#FEF2F2]",
          borderCls: "border-[#FECACA]",
          leftBorderCls: "border-l-[#DC2626]",
        }
      : level === "warning"
        ? {
            label: t("แจ้งเตือน", "Notice"),
            textCls: "text-[#B45309]",
            dotCls: "bg-[#D97706]",
            overlayDotCls: "bg-amber-400",
            ambientGlow:
              "radial-gradient(circle at 0% 0%, rgba(245, 158, 11, 0.08), transparent 58%)",
            barCls: "bg-[#D97706]",
            tintBgCls: "bg-[#FFFBEB]",
            borderCls: "border-[#FDE68A]",
            leftBorderCls: "border-l-[#D97706]",
          }
        : {
            label: t("ข้อมูลทั่วไป", "General Info"),
            textCls: "text-[#0369A1]",
            dotCls: "bg-[#0284C7]",
            overlayDotCls: "bg-sky-400",
            ambientGlow:
              "radial-gradient(circle at 0% 0%, rgba(56, 189, 248, 0.08), transparent 58%)",
            barCls: "bg-[#0284C7]",
            tintBgCls: "bg-[#F0F9FF]",
            borderCls: "border-[#BAE6FD]",
            leftBorderCls: "border-l-[#0284C7]",
          };

  const activeImages = getAnnouncementImages(active);
  const safeImgIdx = activeImages.length > 0 ? imageIdx % activeImages.length : 0;
  const displayTitle =
    activeTitle.trim() || t("ประกาศโรงพยาบาล", "Hospital Notice");
  const trimmedMessage = activeMessage.trim();
  const targetBuildingId = (active.target_building_id || "").trim();
  const linkedBuilding = targetBuildingId
    ? buildings.find((b) => String(b.id) === targetBuildingId) ?? null
    : null;

  const handlePrevImage = () => {
    if (activeImages.length <= 1) return;
    setImageIdx((prev) => (prev - 1 + activeImages.length) % activeImages.length);
  };

  const handleNextImage = () => {
    if (activeImages.length <= 1) return;
    setImageIdx((prev) => (prev + 1) % activeImages.length);
  };

  const handleImageTouchStart = (e: React.TouchEvent) => {
    if (activeImages.length <= 1 || e.touches.length !== 1) return;
    swipeStartXRef.current = e.touches[0].clientX;
    didSwipeRef.current = false;
  };

  const handleImageTouchEnd = (e: React.TouchEvent) => {
    if (swipeStartXRef.current === null || e.changedTouches.length === 0) return;
    const deltaX = e.changedTouches[0].clientX - swipeStartXRef.current;
    swipeStartXRef.current = null;
    if (Math.abs(deltaX) >= 36 && activeImages.length > 1) {
      didSwipeRef.current = true;
      if (deltaX < 0) handleNextImage();
      else handlePrevImage();
    }
  };

  const handlePrevAnnouncement = () => {
    if (visible.length <= 1) return;
    setImageIdx(0);
    setCurrentIdx((prev) => (prev - 1 + visible.length) % visible.length);
  };

  const handleNextAnnouncement = () => {
    if (visible.length <= 1) return;
    setImageIdx(0);
    setCurrentIdx((prev) => (prev + 1) % visible.length);
  };

  const handleDismiss = () => {
    const next = new Set(dismissedIdsRef.current);
    // Dismiss all currently visible announcements when user taps X so banner closes immediately
    for (const item of visible) {
      next.add(item.id);
    }
    dismissedIdsRef.current = next;
    setDismissedIds(next);
    saveIdSet("session", DISMISSED_STORAGE_KEY, next);
    setCurrentIdx(0);
  };

  if (floating) {
    // 1. Photo-Present Mode: Compact Full-Bleed Photo Overlay Card
    if (activeImages.length > 0) {
      return (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto relative group w-full max-w-[340px] sm:w-[360px] sm:max-w-[calc(100vw-24px)] h-[150px] sm:h-[224px] rounded-xl sm:rounded-2xl overflow-hidden bg-slate-900 border border-white/12 shadow-2xl select-none"
        >
          <div
            key={active.id}
            onTouchStart={handleImageTouchStart}
            onTouchEnd={handleImageTouchEnd}
            className="relative w-full h-full announcement-fade-in"
          >
            {/* Horizontal Sliding Image Track */}
            <div
              className="flex h-full w-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform"
              style={{ transform: `translate3d(-${safeImgIdx * 100}%, 0, 0)` }}
            >
              {activeImages.map((imgUrl, idx) => {
                const isCurrent = idx === safeImgIdx;
                return (
                  <div
                    key={`${active.id}-img-${idx}`}
                    className="w-full h-full shrink-0 overflow-hidden"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imgUrl}
                      alt={`${displayTitle} (${idx + 1}/${activeImages.length})`}
                      draggable={false}
                      className={`w-full h-full object-cover object-center block transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                        isCurrent
                          ? "scale-100 opacity-100"
                          : "scale-[1.03] opacity-90"
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            {/* Full-Bleed Tap Target for Detail Lightbox */}
            <button
              type="button"
              onClick={() => {
                if (didSwipeRef.current) {
                  didSwipeRef.current = false;
                  return;
                }
                onOpenDetail?.(active);
              }}
              aria-label={t(
                `ขยายดูรูปภาพ ${displayTitle}`,
                `Expand image for ${displayTitle}`
              )}
              className="absolute inset-0 z-[1] w-full h-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
            />

            {/* Top & Bottom Readability Scrims */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-14 sm:h-20 z-[2] bg-gradient-to-b from-slate-950/45 to-transparent" />
            <div className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-t from-slate-950/95 via-slate-950/55 via-45% to-transparent" />

            {/* Top Floating Controls Row */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 p-2.5 sm:p-3 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full bg-slate-950/50 backdrop-blur-md text-white border border-white/15 text-[11px] sm:text-xs font-medium leading-none shadow-sm">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${severity.overlayDotCls}`}
                />
                <span>{severity.label}</span>
              </span>

              <div className="pointer-events-auto inline-flex items-center rounded-full bg-slate-950/50 backdrop-blur-md border border-white/15 text-white p-0.5 shadow-sm shrink-0">
                {visible.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePrevAnnouncement();
                      }}
                      aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
                      className="w-5 h-5 sm:w-6 sm:h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    </button>
                    <span className="px-1 text-[11px] sm:text-xs font-medium text-white/95 tabular-nums leading-none">
                      {safeIdx + 1}/{visible.length}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleNextAnnouncement();
                      }}
                      aria-label={t("ประกาศถัดไป", "Next announcement")}
                      className="w-5 h-5 sm:w-6 sm:h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    </button>
                    <span
                      className="w-px h-3 sm:h-3.5 bg-white/20 mx-0.5"
                      aria-hidden="true"
                    />
                  </>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDismiss();
                  }}
                  aria-label={t("ปิดประกาศ", "Dismiss announcement")}
                  className="w-5 h-5 sm:w-6 sm:h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
              </div>
            </div>

            {/* Minimal Centered Edge Arrows (when > 1 image) */}
            {activeImages.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePrevImage();
                  }}
                  aria-label={t("รูปก่อนหน้า", "Previous photo")}
                  className="absolute left-2 sm:left-2.5 top-1/2 -translate-y-1/2 z-10 w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-slate-950/40 hover:bg-slate-950/65 backdrop-blur-md border border-white/15 text-white flex items-center justify-center opacity-75 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleNextImage();
                  }}
                  aria-label={t("รูปถัดไป", "Next photo")}
                  className="absolute right-2 sm:right-2.5 top-1/2 -translate-y-1/2 z-10 w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-slate-950/40 hover:bg-slate-950/65 backdrop-blur-md border border-white/15 text-white flex items-center justify-center opacity-75 group-hover:opacity-100 transition-all duration-200 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {/* Bottom Text & Building Action Overlay */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-2.5 pb-2.5 pt-3 sm:px-3.5 sm:pb-3 sm:pt-4 flex flex-col items-start">
              {activeImages.length > 1 && (
                <div
                  className="pointer-events-auto flex items-center gap-1 sm:gap-1.5 mb-1.5 sm:mb-2"
                  role="tablist"
                  aria-label={t("เลือกรูปภาพประกาศ", "Select announcement photo")}
                >
                  {activeImages.map((_, idx) => {
                    const isActiveDot = idx === safeImgIdx;
                    return (
                      <button
                        key={`${active.id}-dot-${idx}`}
                        type="button"
                        role="tab"
                        aria-selected={isActiveDot}
                        aria-label={t(
                          `รูปภาพที่ ${idx + 1} จาก ${activeImages.length}`,
                          `Photo ${idx + 1} of ${activeImages.length}`
                        )}
                        onClick={(e) => {
                          e.stopPropagation();
                          setImageIdx(idx);
                        }}
                        className={`h-1 sm:h-1.5 rounded-full transition-all duration-300 ease-out cursor-pointer ${
                          isActiveDot
                            ? "w-3.5 sm:w-[18px] bg-white"
                            : "w-1 sm:w-1.5 bg-white/45 hover:bg-white/75"
                        }`}
                      />
                    );
                  })}
                </div>
              )}

              <p className="text-[13.5px] sm:text-[15px] text-white font-semibold leading-snug line-clamp-1 sm:line-clamp-2 drop-shadow-[0_1px_2px_rgba(0,0,0,0.4)]">
                {displayTitle}
              </p>

              {trimmedMessage && (
                <p className="mt-0.5 text-white/85 text-[11.5px] sm:text-[12.5px] leading-snug sm:leading-relaxed line-clamp-1">
                  {trimmedMessage}
                </p>
              )}

              {linkedBuilding && onNavigateToBuilding && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigateToBuilding(linkedBuilding);
                  }}
                  title={`${getBuildingName(linkedBuilding, lang)}${
                    linkedBuilding.is_active === false
                      ? ` ${t("(ปิดใช้งานชั่วคราว)", "(Temporarily Closed)")}`
                      : ""
                  }`}
                  className="pointer-events-auto mt-1.5 sm:mt-2 inline-flex items-center gap-1 sm:gap-1.5 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full bg-white/12 hover:bg-white/22 backdrop-blur-md border border-white/15 text-white text-[11px] sm:text-xs font-medium max-w-full transition-colors cursor-pointer"
                >
                  <MapPin className="w-3 h-3 shrink-0 text-white/90" />
                  <span className="truncate">
                    {getBuildingName(linkedBuilding, lang)}
                    {linkedBuilding.is_active === false
                      ? ` ${t("(ปิดใช้งานชั่วคราว)", "(Temporarily Closed)")}`
                      : ""}
                  </span>
                  <ArrowUpRight className="w-3 h-3 shrink-0 text-white/80" />
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    // 2. Text-Only Mode: Unified Dark Frosted-Glass Card (seamless parity with Photo Card)
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto relative w-full max-w-[340px] sm:w-[360px] sm:max-w-[calc(100vw-24px)] min-h-[112px] sm:min-h-[156px] rounded-xl sm:rounded-2xl overflow-hidden bg-slate-900/90 backdrop-blur-xl text-white border border-white/12 shadow-2xl select-none flex flex-col"
      >
        {/* Subtle priority-tinted corner ambient whisper */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: severity.ambientGlow }}
        />

        <div
          key={active.id}
          className="relative flex-1 flex flex-col justify-between announcement-fade-in"
        >
          {/* Full-card tap target for opening the dark reading modal */}
          {onOpenDetail && (
            <button
              type="button"
              onClick={() => onOpenDetail(active)}
              aria-label={t(
                `อ่านรายละเอียดประกาศ ${displayTitle}`,
                `Read announcement details for ${displayTitle}`
              )}
              className="absolute inset-0 z-[1] w-full h-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60"
            />
          )}

          {/* Top Controls Row — exact same padding & alignment as Photo Card */}
          <div className="pointer-events-none relative z-10 p-2.5 sm:p-3 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full bg-white/10 text-white border border-white/10 text-[11px] sm:text-xs font-medium leading-none">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${severity.overlayDotCls}`}
              />
              <span>{severity.label}</span>
            </span>

            <div className="pointer-events-auto inline-flex items-center rounded-full bg-white/10 border border-white/10 text-white p-0.5 shrink-0">
              {visible.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePrevAnnouncement();
                    }}
                    aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
                    className="w-5 h-5 sm:w-6 sm:h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  </button>
                  <span className="px-1 text-[11px] sm:text-xs font-medium text-white/95 tabular-nums leading-none">
                    {safeIdx + 1}/{visible.length}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNextAnnouncement();
                    }}
                    aria-label={t("ประกาศถัดไป", "Next announcement")}
                    className="w-5 h-5 sm:w-6 sm:h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  </button>
                  <span
                    className="w-px h-3 sm:h-3.5 bg-white/20 mx-0.5"
                    aria-hidden="true"
                  />
                </>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDismiss();
                }}
                aria-label={t("ปิดประกาศ", "Dismiss announcement")}
                className="w-5 h-5 sm:w-6 sm:h-6 rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>
          </div>

          {/* Title, Body & Optional Building Action */}
          <div className="pointer-events-none relative z-10 px-2.5 pt-0.5 pb-2.5 sm:px-3.5 sm:pt-0.5 sm:pb-3.5 flex flex-col items-start">
            <p className="text-[13.5px] sm:text-[15px] font-semibold text-white leading-snug line-clamp-1 sm:line-clamp-2">
              {displayTitle}
            </p>
            {trimmedMessage && (
              <p className="mt-0.5 sm:mt-1 text-[11.5px] sm:text-[12.5px] leading-snug sm:leading-relaxed text-slate-300 whitespace-pre-line line-clamp-1 sm:line-clamp-4">
                {trimmedMessage}
              </p>
            )}

            {linkedBuilding && onNavigateToBuilding && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigateToBuilding(linkedBuilding);
                }}
                title={`${getBuildingName(linkedBuilding, lang)}${
                  linkedBuilding.is_active === false
                    ? ` ${t("(ปิดใช้งานชั่วคราว)", "(Temporarily Closed)")}`
                    : ""
                }`}
                className="pointer-events-auto mt-1.5 sm:mt-2.5 inline-flex items-center gap-1 sm:gap-1.5 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full bg-white/12 hover:bg-white/22 backdrop-blur-md border border-white/15 text-white text-[11px] sm:text-xs font-medium max-w-full transition-colors cursor-pointer"
              >
                <MapPin className="w-3 h-3 shrink-0 text-white/90" />
                <span className="truncate">
                  {getBuildingName(linkedBuilding, lang)}
                  {linkedBuilding.is_active === false
                    ? ` ${t("(ปิดใช้งานชั่วคราว)", "(Temporarily Closed)")}`
                    : ""}
                </span>
                <ArrowUpRight className="w-3 h-3 shrink-0 text-white/80" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`shrink-0 bg-white border-b border-slate-200/80 border-l-[3px] ${severity.leftBorderCls} text-slate-900 ${compact ? "px-3 py-2" : "px-4 py-2.5"
        }`}
    >
      <div className="flex items-start gap-2.5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md border text-[10.5px] font-medium leading-tight shrink-0 ${severity.tintBgCls} ${severity.borderCls} ${severity.textCls}`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${severity.dotCls}`}
              />
              <span>{severity.label}</span>
            </span>
            <p className="font-heading text-xs sm:text-[13px] font-semibold text-slate-900 leading-snug">
              {displayTitle}
            </p>
            {visible.length > 1 && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium text-slate-500 bg-slate-100 tabular-nums">
                {safeIdx + 1}/{visible.length}
              </span>
            )}
          </div>
          {trimmedMessage && (
            <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
              {trimmedMessage}
            </p>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {visible.length > 1 && (
            <>
              <button
                type="button"
                onClick={() =>
                  setCurrentIdx(
                    (prev) => (prev - 1 + visible.length) % visible.length
                  )
                }
                aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
                className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setCurrentIdx((prev) => (prev + 1) % visible.length)
                }
                aria-label={t("ประกาศถัดไป", "Next announcement")}
                className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={t("ปิดประกาศนี้ชั่วคราว", "Dismiss announcement")}
            title={t("ปิดประกาศนี้ชั่วคราว", "Dismiss announcement")}
            className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
