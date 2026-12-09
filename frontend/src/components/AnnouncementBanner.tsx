"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Images,
  Info,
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
}: AnnouncementBannerProps) {
  const { lang, t } = useLanguage();
  const [dismissedIds, setDismissedIds] = useState<Set<number>>(() =>
    loadIdSet("session", DISMISSED_STORAGE_KEY)
  );
  const [seenIds, setSeenIds] = useState<Set<number>>(() =>
    loadIdSet("local", SEEN_STORAGE_KEY)
  );
  const [currentIdx, setCurrentIdx] = useState(0);

  useEffect(() => {
    setDismissedIds(loadIdSet("session", DISMISSED_STORAGE_KEY));
    setSeenIds(loadIdSet("local", SEEN_STORAGE_KEY));
  }, []);

  // Allow external triggers (e.g. main menu drawer) to reopen dismissed announcements cleanly
  useEffect(() => {
    if (!reopenSignal || reopenSignal <= 0) return;
    const empty = new Set<number>();
    setDismissedIds(empty);
    saveIdSet("session", DISMISSED_STORAGE_KEY, empty);
    setCurrentIdx(0);
  }, [reopenSignal]);

  const activeList = announcements.filter((a) => isAnnouncementActiveNow(a));
  const visible = activeList.filter((a) => !dismissedIds.has(a.id));
  const safeIdx = visible.length > 0 ? currentIdx % visible.length : 0;
  const active = visible.length > 0 ? visible[safeIdx] : null;
  const activeId = active?.id ?? null;

  // Mark currently displayed announcement as seen/read automatically
  useEffect(() => {
    if (activeId === null) return;
    setSeenIds((prev) => {
      if (prev.has(activeId)) return prev;
      const next = new Set(prev);
      next.add(activeId);
      saveIdSet("local", SEEN_STORAGE_KEY, next);
      return next;
    });
  }, [activeId]);

  if (activeList.length === 0) return null;

  const hasUnread = activeList.some((a) => !seenIds.has(a.id));

  const handleReopen = () => {
    const empty = new Set<number>();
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

  const palette =
    level === "urgent" || level === "danger" || level === "error"
      ? {
        wrap: "bg-[#FFE4E6] border-rose-200 text-[#9F1239]",
        iconColor: "text-red-600",
        badge: "bg-white/80 text-[#BE123C] border-rose-200",
        btn: "hover:bg-rose-200/70 text-[#9F1239]",
        Icon: AlertTriangle,
      }
      : level === "warning"
        ? {
          wrap: "bg-amber-50 border-amber-200 text-amber-950",
          iconColor: "text-amber-500",
          badge: "bg-white/80 text-amber-800 border-amber-200",
          btn: "hover:bg-amber-200/60 text-amber-900",
          Icon: Megaphone,
        }
        : {
          wrap: "bg-teal-50 border-teal-200 text-[#0F172A]",
          iconColor: "text-teal-600",
          badge: "bg-white/80 text-[#0F766E] border-teal-200",
          btn: "hover:bg-teal-200/60 text-[#0F766E]",
          Icon: Info,
        };

  const LevelIcon = palette.Icon;
  const activeImages = getAnnouncementImages(active);
  const displayTitle =
    activeTitle.trim() || t("ประกาศโรงพยาบาล", "Hospital Notice");
  const trimmedMessage = activeMessage.trim();
  const targetBuildingId = (active.target_building_id || "").trim();
  const linkedBuilding = targetBuildingId
    ? buildings.find((b) => String(b.id) === targetBuildingId) ?? null
    : null;

  const handleDismiss = () => {
    setDismissedIds((prev) => {
      const next = new Set(prev);
      // Dismiss all currently visible announcements when user taps X so banner closes immediately
      for (const item of visible) {
        next.add(item.id);
      }
      saveIdSet("session", DISMISSED_STORAGE_KEY, next);
      return next;
    });
    setCurrentIdx(0);
  };

  if (floating) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto w-[340px] sm:w-[360px] max-w-[calc(100vw-24px)] rounded-2xl bg-white/98 md:bg-white/95 md:backdrop-blur-md border border-slate-200/80 shadow-[0_8px_28px_rgba(15,23,42,0.12)] overflow-hidden text-slate-900"
      >
        {/* 1. Compact Top Header Bar + Full Body Text directly beneath title */}
        <div className="px-3.5 py-2.5 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <LevelIcon
                strokeWidth={2}
                className={`w-5 h-5 shrink-0 mt-0.5 bg-transparent ${palette.iconColor}`}
              />
              <div className="flex items-center gap-1.5 min-w-0 flex-1 flex-wrap pt-0.5">
                <p className="text-[13.5px] font-semibold text-slate-900 leading-snug">
                  {displayTitle}
                </p>
                {visible.length > 1 && (
                  <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md shrink-0 tabular-nums">
                    {safeIdx + 1}/{visible.length}
                  </span>
                )}
              </div>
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
                    <ChevronLeft size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentIdx((prev) => (prev + 1) % visible.length)
                    }
                    aria-label={t("ประกาศถัดไป", "Next announcement")}
                    className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight size={15} />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleDismiss}
                aria-label={t("ปิดประกาศ", "Dismiss announcement")}
                className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* 2. Full Body Text directly under the title (no line-clamp, omitted when empty) */}
          {trimmedMessage && (
            <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
              {trimmedMessage}
            </p>
          )}
        </div>

        {/* 3. Full-Bleed Edge-to-Edge Cover Image (tap image to open zoomable lightbox/carousel) */}
        {activeImages.length > 0 && (
          <button
            type="button"
            onClick={() => onOpenDetail?.(active)}
            aria-label={t(
              `ขยายดูรูปภาพ ${displayTitle}`,
              `Expand image for ${displayTitle}`
            )}
            className="w-full block relative group cursor-pointer bg-slate-50 border-t border-slate-100 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-700/40"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={activeImages[0]}
              alt={displayTitle}
              className="w-full aspect-[16/9] max-h-[195px] object-cover object-center block group-hover:opacity-95 transition-opacity"
            />
            {activeImages.length > 1 && (
              <span className="absolute top-2 right-2 bg-slate-900/85 md:bg-slate-900/65 md:backdrop-blur-sm text-white text-[10.5px] font-medium px-2 py-0.5 rounded-md flex items-center gap-1 tabular-nums">
                <Images size={11} className="shrink-0" />
                <span>
                  {t(
                    `1/${activeImages.length} รูป`,
                    `1/${activeImages.length}`
                  )}
                </span>
              </span>
            )}
          </button>
        )}

        {/* 4. Optional Target Building Shortcut Footer (only rendered when linked to a building) */}
        {linkedBuilding && onNavigateToBuilding && (
          <div className="px-3.5 py-2 border-t border-slate-100 bg-slate-50/50 flex items-center justify-end">
            <button
              type="button"
              onClick={() => onNavigateToBuilding(linkedBuilding)}
              title={`${getBuildingName(linkedBuilding, lang)}${linkedBuilding.is_active === false
                  ? ` ${t("(ปิดใช้งานชั่วคราว)", "(Temporarily Closed)")}`
                  : ""
                }`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-slate-200/80 hover:border-teal-300 hover:text-teal-700 text-xs font-medium text-slate-700 max-w-full transition-colors cursor-pointer"
            >
              <MapPin size={13} className="text-teal-700 shrink-0" />
              <span className="truncate">
                {getBuildingName(linkedBuilding, lang)}
                {linkedBuilding.is_active === false
                  ? ` ${t("(ปิดใช้งานชั่วคราว)", "(Temporarily Closed)")}`
                  : ""}
              </span>
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`shrink-0 border-b ${palette.wrap} ${compact ? "px-3 py-2" : "px-4 py-2.5"
        }`}
    >
      <div className="flex items-start gap-2">
        <LevelIcon
          strokeWidth={2}
          className={`w-5 h-5 shrink-0 mt-0.5 bg-transparent ${palette.iconColor}`}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-heading text-xs sm:text-[13px] font-bold leading-snug">
              {displayTitle}
            </p>
            {visible.length > 1 && (
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border ${palette.badge}`}
              >
                {safeIdx + 1}/{visible.length}
              </span>
            )}
          </div>
          {trimmedMessage && (
            <p className="text-xs opacity-90 leading-relaxed mt-0.5 line-clamp-2">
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
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${palette.btn}`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setCurrentIdx((prev) => (prev + 1) % visible.length)
                }
                aria-label={t("ประกาศถัดไป", "Next announcement")}
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${palette.btn}`}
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
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${palette.btn}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
