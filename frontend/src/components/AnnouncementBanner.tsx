"use client";

import { useEffect, useReducer, useRef, useState } from "react";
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

type BannerPosition = { activeAnnouncementIndex: number; activeImageIndex: number };
type BannerAction =
  | { type: "announcement"; delta: number; total: number }
  | { type: "select"; index: number }
  | { type: "image"; delta: number; total: number };

export function resolveHorizontalSwipeDelta(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  threshold = 40
): -1 | 0 | 1 {
  const deltaX = endX - startX;
  const deltaY = endY - startY;
  if (Math.abs(deltaX) < threshold || Math.abs(deltaX) <= Math.abs(deltaY)) {
    return 0;
  }
  return deltaX < 0 ? 1 : -1;
}

export function bannerReducer(state: BannerPosition, action: BannerAction): BannerPosition {
  if (action.type === "select") {
    return { activeAnnouncementIndex: action.index, activeImageIndex: 0 };
  }
  if (action.total < 2) return state;
  const shift = (index: number) => (index + action.delta + action.total) % action.total;
  if (action.type === "image") {
    return { ...state, activeImageIndex: shift(state.activeImageIndex) };
  }
  return { activeAnnouncementIndex: shift(state.activeAnnouncementIndex), activeImageIndex: 0 };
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
  const [{ activeAnnouncementIndex, activeImageIndex }, dispatch] = useReducer(bannerReducer, {
    activeAnnouncementIndex: 0,
    activeImageIndex: 0,
  });
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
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
    dispatch({ type: "select", index: 0 });
  }, [reopenSignal]);

  const activeList = announcements.filter((a) => isAnnouncementActiveNow(a));
  const visible = activeList.filter((a) => !dismissedIds.has(a.id));
  const safeIdx = visible.length > 0 ? activeAnnouncementIndex % visible.length : 0;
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
    dispatch({ type: "select", index: safeIdx });
    if (activeId === null) return;
    if (seenIdsRef.current.has(activeId)) return;
    const next = new Set(seenIdsRef.current);
    next.add(activeId);
    seenIdsRef.current = next;
    setSeenIds(next);
    saveIdSet("local", SEEN_STORAGE_KEY, next);
  }, [activeId, safeIdx]);

  if (activeList.length === 0) return null;

  const hasUnread = activeList.some((a) => !seenIds.has(a.id));

  const handleReopen = () => {
    const empty = new Set<number>();
    dismissedIdsRef.current = empty;
    setDismissedIds(empty);
    saveIdSet("session", DISMISSED_STORAGE_KEY, empty);
    // Open directly to the first unread announcement (if any), else index 0
    const firstUnreadIdx = activeList.findIndex((a) => !seenIds.has(a.id));
    dispatch({ type: "select", index: Math.max(0, firstUnreadIdx) });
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

  const level = (active.level || "info").toLowerCase();

  const severity =
    level === "urgent" || level === "danger" || level === "error"
      ? {
          label: t("ประกาศด่วน", "Urgent"),
          textCls: "text-[#B91C1C]",
          dotCls: "bg-[#DC2626]",
          pillCls: "bg-amber-50 text-amber-800 border border-amber-200/90",
          pillDotCls: "bg-amber-500",
          tintBgCls: "bg-[#FEF2F2]",
          borderCls: "border-[#FECACA]",
          leftBorderCls: "border-l-[#DC2626]",
        }
      : level === "warning"
        ? {
            label: t("แจ้งเตือน", "Notice"),
            textCls: "text-[#B45309]",
            dotCls: "bg-[#D97706]",
            pillCls: "bg-amber-50 text-amber-800 border border-amber-200/90",
            pillDotCls: "bg-amber-500",
            tintBgCls: "bg-[#FFFBEB]",
            borderCls: "border-[#FDE68A]",
            leftBorderCls: "border-l-[#D97706]",
          }
        : {
            label: t("ข้อมูลทั่วไป", "General Info"),
            textCls: "text-[#0B534D]",
            dotCls: "bg-[#0D665F]",
            pillCls: "bg-[#E6F3EF] text-[#0B534D] border border-[#BFE0D7]",
            pillDotCls: "bg-[#0D665F]",
            tintBgCls: "bg-[#E6F3EF]",
            borderCls: "border-[#BFE0D7]",
            leftBorderCls: "border-l-[#0D665F]",
          };

  const { title: rawTitle, message: rawMessage } = getAnnouncementText(active, lang);
  const displayTitle = rawTitle.trim() || t("ประกาศโรงพยาบาล", "Hospital Notice");
  const trimmedMessage = rawMessage.trim();
  const images = getAnnouncementImages(active);
  const targetBuildingId = active.target_building_id?.trim();
  const activeBuilding = targetBuildingId
    ? buildings.find((b) => String(b.id) === targetBuildingId)
    : undefined;
  const activeBuildingLabel = activeBuilding
    ? getBuildingName(activeBuilding, lang) +
      (activeBuilding.is_active === false
        ? t(" (ปิดใช้งานชั่วคราว)", " (Temporarily Closed)")
        : "")
    : undefined;
  const photo = activeImageIndex % (images.length || 1);
  const changeAnnouncement = (delta: number) =>
    dispatch({ type: "announcement", delta, total: visible.length });
  const changeImage = (delta: number) =>
    dispatch({ type: "image", delta, total: images.length });

  const handleTouchStart = (e: React.TouchEvent) => {
    didSwipeRef.current = false;
    if (e.touches.length === 1) {
      swipeStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
      };
    } else {
      swipeStartRef.current = null;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || !e.changedTouches.length) return;
    const endTouch = e.changedTouches[0];
    const delta = resolveHorizontalSwipeDelta(
      start.x,
      start.y,
      endTouch.clientX,
      endTouch.clientY
    );
    if (delta === 0) return;
    didSwipeRef.current = true;
    const isPhotoArea = Boolean((e.target as Element).closest("[data-photo]"));
    if (isPhotoArea) {
      if (images.length > 1) changeImage(delta);
    } else {
      changeAnnouncement(delta);
    }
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
    dispatch({ type: "select", index: 0 });
  };

  if (floating) {
    const photoButton =
      "absolute top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-white/85 hover:bg-white text-[#1A2421] shadow-sm flex items-center justify-center transition-all active:scale-90 cursor-pointer";
    const announcementButton =
      "w-7 h-7 rounded-full bg-white/85 hover:bg-white border border-[#CAD5CF] text-[#1E2E29] shadow-xs flex items-center justify-center transition-all active:scale-95 cursor-pointer";
    const openDetail = () => {
      if (!didSwipeRef.current) onOpenDetail?.(active);
      didSwipeRef.current = false;
    };

    return (
      <div
        onClick={(e) => {
          if (!(e.target as Element).closest("button, [data-footer]")) openDetail();
        }}
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex flex-col w-[310px] sm:w-[332px] max-w-full h-auto max-h-[calc(100dvh-10rem)] rounded-2xl bg-white/58 backdrop-blur-lg backdrop-saturate-150 border border-white/80 ring-1 ring-[#A8B9B0]/45 shadow-[0_12px_32px_rgba(15,23,42,0.14)] overflow-hidden text-[#1A2421]"
      >
        <div className="px-3.5 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold ${severity.pillCls}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${severity.pillDotCls}`} />
            {severity.label}
          </span>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={t("ปิดประกาศ", "Dismiss announcement")}
            className="w-7 h-7 rounded-full text-[#64748B] hover:bg-[#E7EEEC] hover:text-[#1A2421] flex items-center justify-center transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div
          className="min-h-0 overflow-y-auto overscroll-contain"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onPointerDown={() => { didSwipeRef.current = false; }}
        >
          {images.length > 0 && (
            <div className="px-3.5 pb-2.5">
              <div
                data-photo
                className="relative h-[156px] w-full rounded-xl overflow-hidden bg-[#E8EEEC] border border-[#D4DDD8] group cursor-pointer"
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={openDetail}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openDetail();
                    }
                  }}
                  aria-label={t(`เปิดดูรายละเอียด: ${displayTitle}`, `View details: ${displayTitle}`)}
                  className="absolute inset-0 w-full h-full overflow-hidden cursor-pointer touch-pan-y"
                >
                  <div
                    key={active.id}
                    className="flex w-full h-full will-change-transform transition-transform duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:duration-[150ms]"
                    style={{ transform: `translate3d(-${photo * 100}%, 0, 0)` }}
                  >
                    {images.map((src, imageIndex) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={`${active.id}-${imageIndex}-${src}`}
                        src={src}
                        alt={imageIndex === photo ? displayTitle : ""}
                        draggable={false}
                        className="min-w-full h-full shrink-0 object-cover select-none transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    ))}
                  </div>
                </div>
                {images.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label={t("รูปก่อนหน้า", "Previous photo")}
                      onClick={(e) => {
                        e.stopPropagation();
                        changeImage(-1);
                      }}
                      className={`${photoButton} left-2`}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={t("รูปถัดไป", "Next photo")}
                      onClick={(e) => {
                        e.stopPropagation();
                        changeImage(1);
                      }}
                      className={`${photoButton} right-2`}
                    >
                      <ChevronRight size={16} />
                    </button>
                    <span className="pointer-events-none absolute right-2 bottom-2 bg-black/60 backdrop-blur-xs text-white text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums">
                      {photo + 1}/{images.length}
                    </span>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="px-3.5 pb-3">
            <button
              type="button"
              onClick={openDetail}
              className="block w-full text-left break-words cursor-pointer"
            >
              <span className="block text-[15px] font-bold text-[#15221E] leading-snug line-clamp-2">
                {displayTitle}
              </span>
              {trimmedMessage && (
                <span className="block mt-1 text-[13px] text-[#4B5B56] leading-relaxed line-clamp-3 whitespace-pre-line">
                  {trimmedMessage}
                </span>
              )}
            </button>
            {activeBuilding && onNavigateToBuilding && (
              <button
                type="button"
                title={activeBuildingLabel}
                onClick={() => onNavigateToBuilding(activeBuilding)}
                className="mt-2.5 inline-flex items-center gap-1.5 max-w-full rounded-xl bg-[#E2F0EC]/90 hover:bg-[#D2E8E1] border border-[#BDDBD2] px-3 py-1.5 text-[12.5px] font-semibold text-[#0B534D] transition-all active:scale-95 cursor-pointer"
              >
                <MapPin size={14} className="shrink-0" />
                <span className="truncate">{activeBuildingLabel}</span>
                <ArrowUpRight size={14} className="shrink-0" />
              </button>
            )}
          </div>
        </div>

        {visible.length > 1 && (
          <div
            data-footer
            className="shrink-0 px-3.5 py-2.5 bg-white/35 border-t border-white/55 flex items-center justify-between gap-2"
          >
            <div className="flex min-w-0 items-center">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {visible.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={t(
                      `ประกาศที่ ${index + 1} จาก ${visible.length}`,
                      `Announcement ${index + 1} of ${visible.length}`
                    )}
                    aria-pressed={index === safeIdx}
                    onClick={() => dispatch({ type: "select", index })}
                    className="group shrink-0 py-1.5 cursor-pointer"
                  >
                    <span
                      className={`block h-1.5 rounded-full transition-all ${
                        index === safeIdx
                          ? "w-5 bg-[#0D665F]"
                          : "w-1.5 bg-[#BCC8C2] group-hover:bg-[#7F938B]"
                      }`}
                    />
                  </button>
                ))}
              </div>
              <span className="shrink-0 text-[12px] font-medium text-[#52635D] tabular-nums ml-1.5">
                {safeIdx + 1} / {visible.length}
              </span>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <button
                type="button"
                aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
                onClick={() => changeAnnouncement(-1)}
                className={announcementButton}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                aria-label={t("ประกาศถัดไป", "Next announcement")}
                onClick={() => changeAnnouncement(1)}
                className={announcementButton}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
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
                onClick={() => changeAnnouncement(-1)}
                aria-label={t("ประกาศก่อนหน้า", "Previous announcement")}
                className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => changeAnnouncement(1)}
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
