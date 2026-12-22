"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Baby,
  Building2,
  ChevronLeft,
  ChevronRight,
  Headphones,
  HeartPulse,
  MapPin,
  Menu,
  Navigation,
  PanelLeftClose,
  PanelLeftOpen,
  Pill,
  Search,
  Stethoscope,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Category, Department, MapNode, QuickMenuButton } from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import { classifyBuilding } from "@/lib/hospital";
import { getBuildingName, translateText } from "@/lib/hospitalTranslations";
import { getQuickMenuIcon } from "@/lib/quickMenuIcons";
import {
  QUICK_SEARCH_TERMS,
  buildSearchSuggestions,
  type SearchSuggestion,
} from "@/lib/search";

const QUICK_SEARCH_LABELS_EN: Record<string, string> = {
  "ตึกร่มเย็น": "Romyen Building",
  "ตึกร่มธรรม": "Romtham Building",
  "ฉุกเฉิน ER": "Emergency ER",
  "หัวใจเพื่อแผ่นดิน": "Heart Center",
  "รังสีรักษา / MRI": "Radiotherapy / MRI",
  "ศัลยกรรม คลอดผ่าตัด": "Surgery & Delivery",
  "วิเคราะห์ วิจัย บำบัด": "Diagnostic & Research",
  "ล้างไต / เอ็กซ์เรย์": "Dialysis / X-Ray",
};

export interface QuickPoiChip {
  id: string;
  label: string;
  labelEn: string;
  icon: LucideIcon;
  iconColor: string;
  action:
    | { type: "filter"; categoryId: string }
    | { type: "search"; query: string }
    | { type: "buildings_list"; buildingIds: number[]; quickMenu: QuickMenuButton }
    | { type: "services" }
    | { type: "all_buildings" };
}

export const QUICK_POI_CHIPS: QuickPoiChip[] = [
  {
    id: "poi-all",
    label: "ตึกทั้งหมด",
    labelEn: "All Buildings",
    icon: Building2,
    iconColor: "#334155",
    action: { type: "all_buildings" },
  },
  {
    id: "poi-er",
    label: "ฉุกเฉิน ER",
    labelEn: "Emergency ER",
    icon: HeartPulse,
    iconColor: "#BE123C",
    action: { type: "search", query: "ฉุกเฉิน" },
  },
  {
    id: "poi-opd",
    label: "ผู้ป่วยนอก",
    labelEn: "Outpatient",
    icon: Stethoscope,
    iconColor: "#0F766E",
    action: { type: "search", query: "ผู้ป่วยนอก" },
  },
  {
    id: "poi-pharmacy",
    label: "รับยา / การเงิน",
    labelEn: "Pharmacy / Cashier",
    icon: Pill,
    iconColor: "#2563EB",
    action: { type: "search", query: "รับยา" },
  },
  {
    id: "poi-lab",
    label: "ตรวจ / รังสี",
    labelEn: "Exams / Radiology",
    icon: Activity,
    iconColor: "#047857",
    action: { type: "search", query: "รังสี" },
  },
  {
    id: "poi-maternal",
    label: "เด็ก / สูติฯ",
    labelEn: "Pediatrics / OB",
    icon: Baby,
    iconColor: "#9F1239",
    action: { type: "search", query: "ร่มเย็น" },
  },
  {
    id: "poi-services",
    label: "จุดบริการ",
    labelEn: "Service Points",
    icon: Headphones,
    iconColor: "#475569",
    action: { type: "services" },
  },
];

interface FloatingSearchOverlayProps {
  value: string;
  allBuildings: MapNode[];
  categories?: Category[];
  quickMenus?: QuickMenuButton[];
  quickMenusLoaded?: boolean;
  activeChipId: string | null;
  gpsStatus: "idle" | "locating" | "ready" | "fallback";
  onChange: (nextValue: string) => void;
  onSubmit: (query: string) => void;
  onClear: () => void;
  onFocusSearch?: () => void;
  onSelectSuggestion: (
    building: MapNode,
    fillText: string,
    matchedDepartment?: Department | null
  ) => void;
  onRouteSuggestion: (
    building: MapNode,
    matchedDepartment?: Department | null
  ) => void;
  onSelectPoiChip: (chip: QuickPoiChip) => void;
  onBrandClick?: () => void;
  onOpenMenu?: () => void;
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  if (parts.length <= 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === trimmed.toLowerCase() ? (
          <mark
            key={i}
            className="bg-teal-100/90 text-[#0F766E] font-semibold rounded px-0.5"
          >
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

const ADMIN_SECRET_TAPS = 5;
const TAP_WINDOW_MS = 1800;

export default function FloatingSearchOverlay({
  value,
  allBuildings,
  categories,
  quickMenus,
  quickMenusLoaded = false,
  activeChipId,
  gpsStatus,
  onChange,
  onSubmit,
  onClear,
  onFocusSearch,
  onSelectSuggestion,
  onRouteSuggestion,
  onSelectPoiChip,
  onBrandClick,
  onOpenMenu,
}: FloatingSearchOverlayProps) {
  const router = useRouter();
  const { lang, t, translationVersion } = useLanguage();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [chipsCollapsed, setChipsCollapsed] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const chipsRailRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const tapCountRef = useRef(0);
  const lastTapAtRef = useRef(0);

  const displayedChips = useMemo<QuickPoiChip[]>(() => {
    const allChip = QUICK_POI_CHIPS[0];
    const servicesChip = QUICK_POI_CHIPS[QUICK_POI_CHIPS.length - 1];

    if (!quickMenusLoaded) {
      return QUICK_POI_CHIPS;
    }

    const dynamicMiddle: QuickPoiChip[] = (quickMenus || [])
      .filter((qm) => qm.is_active !== false)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id)
      .map((qm) => {
        const customEn = (qm.label_en || "").trim();
        return {
          id: `qm-${qm.id}`,
          label: translateText(qm.label, "th") || qm.label,
          labelEn: customEn || translateText(qm.label, "en"),
          icon: getQuickMenuIcon(qm.icon),
          iconColor: qm.icon_color || "#0F766E",
          action: {
            type: "buildings_list",
            buildingIds: Array.isArray(qm.building_ids) ? qm.building_ids : [],
            quickMenu: qm,
          },
        };
      });

    return [allChip, ...dynamicMiddle, servicesChip];
    // translationVersion triggers recalculation as soon as /api/translate fills dynamic cache
  }, [quickMenus, quickMenusLoaded, translationVersion]);

  const updateChipsScrollState = () => {
    const el = chipsRailRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    if (chipsCollapsed) return;
    updateChipsScrollState();
    const timer = window.setTimeout(updateChipsScrollState, 150);
    window.addEventListener("resize", updateChipsScrollState);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", updateChipsScrollState);
    };
  }, [chipsCollapsed, lang, displayedChips.length]);

  const scrollChipsBy = (delta: number) => {
    const el = chipsRailRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: "smooth" });
  };

  const handleLogoTap = () => {
    const now = Date.now();
    if (now - lastTapAtRef.current > TAP_WINDOW_MS) {
      tapCountRef.current = 1;
    } else {
      tapCountRef.current += 1;
    }
    lastTapAtRef.current = now;

    if (tapCountRef.current >= ADMIN_SECRET_TAPS) {
      tapCountRef.current = 0;
      router.push("/admin/login");
      return;
    }

    onBrandClick?.();
  };

  const suggestions = useMemo<SearchSuggestion[]>(
    () => buildSearchSuggestions(allBuildings, value, 6, lang),
    [allBuildings, value, lang]
  );

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
        setHighlightedIndex(-1);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownOpen || suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev < suggestions.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev > 0 ? prev - 1 : suggestions.length - 1
      );
    } else if (e.key === "Escape") {
      setDropdownOpen(false);
      setHighlightedIndex(-1);
    } else if (e.key === "Enter" && highlightedIndex >= 0) {
      e.preventDefault();
      const picked = suggestions[highlightedIndex];
      if (picked) {
        const matchedDept = picked.matchedDepartment ?? undefined;
        onSelectSuggestion(picked.building, picked.primaryText, matchedDept);
        onRouteSuggestion(picked.building, matchedDept);
        setDropdownOpen(false);
        setHighlightedIndex(-1);
      }
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDropdownOpen(false);
    setHighlightedIndex(-1);
    onSubmit(value.trim());
  };

  const hasTyped = value.trim().length > 0;

  return (
    <div className="flex flex-col md:flex-row md:items-center gap-2.5 pointer-events-none">
      {/* 1. Primary Floating Search Pill (Apple Maps / Google Maps style) */}
      <div
        ref={wrapperRef}
        className="relative w-full md:w-[380px] md:shrink-0 pointer-events-auto"
      >
        <form
          onSubmit={handleFormSubmit}
          suppressHydrationWarning
          className="flex items-center h-12 rounded-2xl bg-white/96 border border-black/[0.08] shadow-[0_2px_10px_rgba(15,23,42,0.08),0_8px_24px_rgba(15,23,42,0.08)] pl-1.5 pr-2 transition-shadow focus-within:shadow-[0_4px_16px_rgba(15,118,110,0.16),0_10px_28px_rgba(15,23,42,0.10)] focus-within:border-[#0F766E]/40"
        >
          {onOpenMenu && (
            <button
              type="button"
              onClick={() => {
                setDropdownOpen(false);
                onOpenMenu();
              }}
              title={t("เมนูหลัก", "Main menu")}
              aria-label={t("เปิดเมนูหลัก", "Open main menu")}
              className="w-9 h-9 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center shrink-0 transition cursor-pointer"
            >
              <Menu className="w-[18px] h-[18px]" strokeWidth={1.85} />
            </button>
          )}

          {/* Compact Hospital Logo Emblem (5 quick taps -> /admin/login) */}
          <button
            type="button"
            onClick={handleLogoTap}
            title={t("โรงพยาบาลสกลนคร", "Sakon Nakhon Hospital")}
            aria-label={t("โรงพยาบาลสกลนคร", "Sakon Nakhon Hospital")}
            className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 hover:bg-slate-100/80 transition-colors cursor-pointer mr-1 select-none"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/sakon-hospital-logo.png"
              alt={t("รพ.สกลนคร", "Sakon Nakhon Hospital")}
              className="w-6 h-6 object-contain"
            />
          </button>

          <Search className="w-4 h-4 text-slate-400 shrink-0 mr-1.5 pointer-events-none" />

          <input
            type="text"
            value={value}
            suppressHydrationWarning
            onFocus={() => {
              setDropdownOpen(true);
              onFocusSearch?.();
            }}
            onChange={(e) => {
              onChange(e.target.value);
              setDropdownOpen(true);
              setHighlightedIndex(-1);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t(
              "ค้นหาตึกหรือแผนก...",
              "Search buildings or departments..."
            )}
            aria-label={t(
              "ค้นหาอาคารหรือแผนกในโรงพยาบาลสกลนคร",
              "Search buildings or departments at Sakon Nakhon Hospital"
            )}
            aria-expanded={dropdownOpen}
            aria-autocomplete="list"
            autoComplete="off"
            className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-sm font-medium text-[#0F172A] placeholder:text-slate-400 focus:outline-none"
          />

          {value ? (
            <button
              type="button"
              onClick={() => {
                onClear();
                setHighlightedIndex(-1);
              }}
              aria-label={t("ล้างคำค้นหา", "Clear search")}
              className="w-8 h-8 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <span
              title={
                gpsStatus === "ready"
                  ? t("GPS พร้อมใช้งาน", "GPS ready")
                  : gpsStatus === "locating"
                  ? t("กำลังหาพิกัด GPS", "Locating GPS")
                  : t("ใช้พิกัดเริ่มต้น รพ.", "Using hospital default location")
              }
              className="flex items-center gap-1.5 pl-2 pr-2 text-[11px] font-semibold text-slate-500 shrink-0 whitespace-nowrap"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  gpsStatus === "ready"
                    ? "bg-emerald-500"
                    : gpsStatus === "locating"
                    ? "bg-amber-400 animate-pulse"
                    : "bg-slate-300"
                }`}
              />
              <span className="hidden sm:inline">
                {t("รพ.สกลนคร", "Sakon Nakhon Hospital")}
              </span>
            </span>
          )}
        </form>

        {/* Live Autocomplete Dropdown */}
        {dropdownOpen && (
          <div
            role="listbox"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-[620] rounded-2xl bg-white/98 border border-black/[0.08] shadow-[0_14px_38px_rgba(15,23,42,0.16)] overflow-hidden"
          >
            {!hasTyped ? (
              <div className="p-3 space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold text-slate-400">
                    {t("ค้นหายอดนิยม", "Popular searches")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDropdownOpen(false)}
                    className="text-[11px] font-medium text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {t("ปิด", "Close")}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_SEARCH_TERMS.map((term) => {
                    const displayTerm =
                      lang === "en"
                        ? QUICK_SEARCH_LABELS_EN[term] ||
                          translateText(term, lang)
                        : term;
                    return (
                      <button
                        key={term}
                        type="button"
                        onClick={() => {
                          onChange(displayTerm);
                          onSubmit(displayTerm);
                          setDropdownOpen(false);
                        }}
                        className="h-8 px-3 rounded-full bg-slate-100/90 hover:bg-teal-50 text-xs font-semibold text-slate-700 hover:text-[#0F766E] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {displayTerm}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : suggestions.length > 0 ? (
              <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100 py-1">
                {suggestions.map((item, idx) => {
                  const badge = classifyBuilding(item.building, categories);
                  const isHighlighted = idx === highlightedIndex;
                  const targetName = getBuildingName(item.building, lang);
                  return (
                    <li
                      key={item.id}
                      role="option"
                      aria-selected={isHighlighted}
                      className={`flex items-center gap-2 px-3 py-2.5 transition-colors ${
                        isHighlighted ? "bg-teal-50/90" : "hover:bg-slate-50"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const matchedDept =
                            item.matchedDepartment ?? undefined;
                          onSelectSuggestion(
                            item.building,
                            item.primaryText,
                            matchedDept
                          );
                          onRouteSuggestion(item.building, matchedDept);
                          setDropdownOpen(false);
                          setHighlightedIndex(-1);
                        }}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0">
                          {item.matchType === "building" ||
                          item.matchType === "fuzzy" ? (
                            <Building2
                              className="w-4 h-4"
                              style={{ color: badge.accentColor }}
                            />
                          ) : (
                            <MapPin
                              className="w-4 h-4"
                              style={{ color: badge.accentColor }}
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[13.5px] font-semibold text-[#0F172A] truncate">
                              <HighlightMatch
                                text={item.primaryText}
                                query={value}
                              />
                            </span>
                            {item.building.is_active === false && (
                              <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold shrink-0">
                                {t("ปิดใช้งานชั่วคราว", "Closed")}
                              </span>
                            )}
                          </div>
                          {item.secondaryText && (
                            <div className="text-[11.5px] text-slate-500 truncate">
                              {item.secondaryText}
                            </div>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={item.building.is_active === false}
                        onClick={() => {
                          if (item.building.is_active === false) return;
                          const matchedDept =
                            item.matchedDepartment ?? undefined;
                          onSelectSuggestion(
                            item.building,
                            item.primaryText,
                            matchedDept
                          );
                          onRouteSuggestion(item.building, matchedDept);
                          setDropdownOpen(false);
                          setHighlightedIndex(-1);
                        }}
                        title={
                          item.building.is_active === false
                            ? t("ปิดใช้งานชั่วคราว", "Temporarily Closed")
                            : t("นำทาง", "Navigate")
                        }
                        aria-label={t(
                          `นำทางไป ${item.building.name}`,
                          `Navigate to ${targetName}`
                        )}
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          item.building.is_active === false
                            ? "bg-slate-100 text-slate-400 cursor-not-allowed"
                            : "bg-teal-50 hover:bg-[#0F766E] text-[#0F766E] hover:text-white cursor-pointer"
                        }`}
                      >
                        <Navigation className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="px-4 py-5 text-center text-xs text-slate-500">
                {t(
                  "ไม่พบอาคารหรือแผนกที่ตรงกับ",
                  "No buildings or departments matching"
                )}{" "}
                &ldquo;{value.trim()}&rdquo;
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Quick POI Chips Rail (Clean flex row: collapse button shrink-0 + isolated scrollable chip rail) */}
      <div className="w-full md:flex-1 min-w-0 flex items-center gap-2 pointer-events-auto md:mr-14">
        {/* Collapse / Expand Icon Button as separate flex item (distinct PanelLeft icon, never overlaps "ตึกทั้งหมด") */}
        <button
          type="button"
          onClick={() => setChipsCollapsed((prev) => !prev)}
          aria-label={
            chipsCollapsed
              ? t("กางแถบเมนูหมวดด่วน", "Expand quick categories")
              : t("ย่อแถบเมนูหมวดด่วน", "Collapse quick categories")
          }
          title={
            chipsCollapsed
              ? t("กางแถบเมนูหมวดด่วน", "Expand quick categories")
              : t("ย่อแถบเมนูหมวดด่วน", "Collapse quick categories")
          }
          aria-expanded={!chipsCollapsed}
          className="h-9 w-9 rounded-full bg-white/95 hover:bg-white border border-black/[0.08] shadow-[0_2px_8px_rgba(15,23,42,0.10)] text-slate-600 hover:text-[#0F766E] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          {chipsCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>

        {!chipsCollapsed && (
          <div className="relative flex-1 min-w-0 flex items-center overflow-hidden">
            {canScrollLeft && (
              <button
                type="button"
                onClick={() => scrollChipsBy(-220)}
                aria-label={t("เลื่อนแท็บไปทางซ้าย", "Scroll categories left")}
                className="hidden md:flex shrink-0 mr-1.5 w-8 h-8 rounded-full bg-white/95 hover:bg-white border border-black/[0.08] shadow-[0_2px_8px_rgba(15,23,42,0.14)] text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}

            <div
              ref={chipsRailRef}
              onScroll={updateChipsScrollState}
              onWheel={(e) => {
                const el = chipsRailRef.current;
                if (!el || el.scrollWidth <= el.clientWidth) return;
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  el.scrollLeft += e.deltaY;
                }
              }}
              style={
                canScrollLeft || canScrollRight
                  ? {
                      maskImage: `linear-gradient(to right, ${
                        canScrollLeft ? "transparent 0px, black 18px" : "black 0px"
                      }, ${
                        canScrollRight
                          ? "black calc(100% - 18px), transparent 100%"
                          : "black 100%"
                      })`,
                      WebkitMaskImage: `linear-gradient(to right, ${
                        canScrollLeft ? "transparent 0px, black 18px" : "black 0px"
                      }, ${
                        canScrollRight
                          ? "black calc(100% - 18px), transparent 100%"
                          : "black 100%"
                      })`,
                    }
                  : undefined
              }
              className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar px-1 pb-0.5 pr-4 md:pr-2 scroll-smooth"
            >
              {displayedChips.map((chip) => {
                const Icon = chip.icon;
                const isActive = activeChipId === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => {
                      setDropdownOpen(false);
                      onSelectPoiChip(chip);
                    }}
                    className={`h-9 px-3.5 rounded-full text-[12.5px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 border transition-colors cursor-pointer shrink-0 ${
                      isActive
                        ? "bg-[#0F766E] border-[#0F766E] text-white shadow-[0_4px_12px_rgba(15,118,110,0.28)]"
                        : "bg-white/96 border-black/[0.07] text-slate-700 shadow-[0_2px_8px_rgba(15,23,42,0.08)] hover:bg-white hover:text-[#0F172A]"
                    }`}
                  >
                    <Icon
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: isActive ? "#FFFFFF" : chip.iconColor }}
                    />
                    <span>{t(chip.label, chip.labelEn)}</span>
                  </button>
                );
              })}
            </div>

            {canScrollRight && (
              <button
                type="button"
                onClick={() => scrollChipsBy(220)}
                aria-label={t("เลื่อนแท็บไปทางขวา", "Scroll categories right")}
                className="hidden md:flex shrink-0 ml-1.5 w-8 h-8 rounded-full bg-white/95 hover:bg-white border border-black/[0.08] shadow-[0_2px_8px_rgba(15,23,42,0.14)] text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
