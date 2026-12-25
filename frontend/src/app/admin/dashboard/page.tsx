"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Box,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Download,
  Eye,
  Footprints,
  Globe,
  Layers,
  Loader2,
  Map as MapIcon,
  MapPin,
  Monitor,
  Navigation,
  QrCode,
  RefreshCw,
  Satellite,
  Search,
  Smartphone,
  TrendingUp,
  X,
} from "lucide-react";
import { api, extractApiError } from "@/lib/api";
import type {
  AnalyticsBreakdownItem,
  AnalyticsHourlyPoint,
  AnalyticsRangeKey,
  AnalyticsSummaryResponse,
} from "@/lib/analytics";
import { useAdminToast } from "@/components/providers/AdminToastProvider";
import {
  formatSearchTargetTypeLabel,
  getPopularSearchCardMeta,
} from "@/lib/dashboardSearchCard";
import { isDaytimePeakHour } from "@/utils/adminHelpers";
import {
  buildAnalyticsCsvFilename,
  buildAnalyticsQueryParams,
  formatThaiDateRangeBadge,
  getBangkokTodayYMD,
  getChartXAxisLabelIndices,
  getQuickPresetRange,
  validateCustomDateRange,
  type CustomDateRange,
  type DashboardQuickPresetKey,
} from "@/utils/dashboardDateRange";
import {
  aggregateDailyTrend,
  type AggregatedTrendPoint,
  type ChartGranularity,
} from "@/utils/dashboardChartAggregation";

type DropdownPresetItem =
  | { kind: "legacy"; value: Exclude<AnalyticsRangeKey, "custom">; label: string }
  | { kind: "custom_preset"; presetKey: DashboardQuickPresetKey; label: string };

const DROPDOWN_PRESETS: DropdownPresetItem[] = [
  { kind: "legacy", value: "today", label: "วันนี้" },
  { kind: "custom_preset", presetKey: "yesterday", label: "เมื่อวาน" },
  { kind: "legacy", value: "7d", label: "7 วันล่าสุด" },
  { kind: "legacy", value: "30d", label: "30 วันล่าสุด" },
  { kind: "custom_preset", presetKey: "this_month", label: "เดือนนี้" },
  { kind: "custom_preset", presetKey: "last_month", label: "เดือนที่แล้ว" },
  { kind: "custom_preset", presetKey: "this_quarter", label: "ไตรมาสนี้" },
  { kind: "legacy", value: "all", label: "ทั้งหมด" },
];

const LEGACY_RANGE_LABELS: Record<Exclude<AnalyticsRangeKey, "custom">, string> = {
  today: "วันนี้",
  "7d": "7 วันล่าสุด",
  "30d": "30 วันล่าสุด",
  all: "ทั้งหมด",
};

const EMPTY_STATE_TEXT = "ยังไม่มีข้อมูลการใช้งานในช่วงเวลานี้";

const CARD_CLASS =
  "bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.05)]";

const TREND_GRANULARITY_OPTIONS: { value: ChartGranularity; label: string }[] = [
  { value: "daily", label: "รายวัน" },
  { value: "weekly", label: "รายสัปดาห์" },
  { value: "monthly", label: "รายเดือน" },
];

const TREND_ARIA_LABELS: Record<ChartGranularity, string> = {
  daily: "กราฟแนวโน้มการใช้งานรายวัน",
  weekly: "กราฟแนวโน้มการใช้งานรายสัปดาห์",
  monthly: "กราฟแนวโน้มการใช้งานรายเดือน",
};

function formatNumber(n: number): string {
  return new Intl.NumberFormat("th-TH").format(Math.round(n));
}

function formatThaiTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatPercent(part: number, total: number): string {
  if (total <= 0 || part <= 0) return "0%";
  const pct = (part / total) * 100;
  return pct >= 10 || Number.isInteger(pct) ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`;
}

// --- Lightweight Custom SVG Usage Trend Chart ---

function DailyTrendChart({
  data,
  granularity,
}: {
  data: AggregatedTrendPoint[];
  granularity: ChartGranularity;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    setHoveredIdx(null);
  }, [data, granularity]);

  const hasAnyData = useMemo(
    () => data.some((d) => d.page_views > 0 || d.nav_starts > 0 || d.nav_sim_starts > 0),
    [data]
  );

  if (data.length === 0 || !hasAnyData) {
    return (
      <div className="h-56 flex flex-col items-center justify-center text-slate-600 gap-2">
        <TrendingUp className="w-7 h-7 text-slate-400" />
        <p className="text-xs">{EMPTY_STATE_TEXT}</p>
      </div>
    );
  }

  const width = 640;
  const height = 224;
  const padLeft = 44;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.page_views, d.nav_starts, d.nav_sim_starts))
  );
  const niceMax = (() => {
    if (maxVal <= 5) return 5;
    const magnitude = Math.pow(10, Math.floor(Math.log10(maxVal)));
    const step = magnitude / 2;
    return Math.max(1, Math.ceil(maxVal / step) * step);
  })();

  const xAt = (idx: number) => {
    if (data.length <= 1) return padLeft + plotW / 2;
    return padLeft + (idx / (data.length - 1)) * plotW;
  };
  const yAt = (val: number) => padTop + plotH - (val / niceMax) * plotH;

  const buildPolyline = (getter: (d: AggregatedTrendPoint) => number) =>
    data.map((d, i) => `${xAt(i).toFixed(1)},${yAt(getter(d)).toFixed(1)}`).join(" ");

  const buildAreaPath = (getter: (d: AggregatedTrendPoint) => number) => {
    const lineParts = data
      .map((d, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(getter(d)).toFixed(1)}`)
      .join(" ");
    return `${lineParts} L ${xAt(data.length - 1).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${xAt(0).toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(niceMax * r));
  const maxXLabels = granularity === "weekly" ? 5 : granularity === "monthly" ? 6 : 7;
  const visibleLabelIndices = getChartXAxisLabelIndices(data.length, maxXLabels);
  const safeHoveredIdx =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < data.length ? hoveredIdx : null;
  const hovered = safeHoveredIdx !== null ? data[safeHoveredIdx] : null;
  const hoveredPctX = safeHoveredIdx !== null ? (xAt(safeHoveredIdx) / width) * 100 : 0;

  return (
    <div className="relative select-none" onMouseLeave={() => setHoveredIdx(null)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-56 overflow-visible"
        role="img"
        aria-label={TREND_ARIA_LABELS[granularity]}
      >
        <defs>
          <linearGradient id="analyticsPvArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0F766E" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#0F766E" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines */}
        {yTicks.map((tick, idx) => {
          const y = yAt(tick);
          return (
            <g key={`${tick}-${idx}`}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#CBD5E1"
                strokeDasharray={tick === 0 ? undefined : "3 3"}
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fill="#475569"
                fontSize="12"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Area and Lines (only rendered when there are at least 2 points) */}
        {data.length > 1 && (
          <>
            <path d={buildAreaPath((d) => d.page_views)} fill="url(#analyticsPvArea)" />
            <polyline
              fill="none"
              stroke="#0F766E"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={buildPolyline((d) => d.page_views)}
            />
            <polyline
              fill="none"
              stroke="#059669"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={buildPolyline((d) => d.nav_starts)}
            />
            <polyline
              fill="none"
              stroke="#2563EB"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray="4 3"
              points={buildPolyline((d) => d.nav_sim_starts)}
            />
          </>
        )}

        {/* Dots (always shown for <= 10 points or hovered point) */}
        {data.map((d, i) => {
          const showDot = data.length <= 10 || safeHoveredIdx === i;
          if (!showDot) return null;
          const cx = xAt(i);
          const r = safeHoveredIdx === i ? 4.8 : data.length === 1 ? 4.5 : 3.4;
          return (
            <g key={d.key}>
              <circle cx={cx} cy={yAt(d.page_views)} r={r} fill="#0F766E" stroke="#fff" strokeWidth="1.5" />
              <circle cx={cx} cy={yAt(d.nav_starts)} r={r} fill="#059669" stroke="#fff" strokeWidth="1.5" />
              <circle cx={cx} cy={yAt(d.nav_sim_starts)} r={r} fill="#2563EB" stroke="#fff" strokeWidth="1.5" />
            </g>
          );
        })}

        {/* Hover crosshair */}
        {safeHoveredIdx !== null && (
          <line
            x1={xAt(safeHoveredIdx)}
            y1={padTop}
            x2={xAt(safeHoveredIdx)}
            y2={padTop + plotH}
            stroke="#94A3B8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {/* X-axis labels */}
        {data.map((d, i) => {
          if (!visibleLabelIndices.has(i)) return null;
          const anchor =
            data.length <= 1
              ? "middle"
              : i === 0
                ? "start"
                : i === data.length - 1
                  ? "end"
                  : "middle";
          return (
            <text
              key={`lbl-${d.key}`}
              x={xAt(i)}
              y={height - 8}
              textAnchor={anchor}
              fill="#475569"
              fontSize="12"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {d.xLabel}
            </text>
          );
        })}

        {/* Invisible hover hit targets */}
        {data.map((d, i) => {
          const sliceW = data.length <= 1 ? plotW : plotW / (data.length - 1);
          const rx = data.length <= 1 ? padLeft : Math.max(padLeft, xAt(i) - sliceW / 2);
          const rw =
            data.length <= 1 ? plotW : Math.min(width - padRight - rx, sliceW);
          return (
            <rect
              key={`hit-${d.key}`}
              x={rx}
              y={padTop}
              width={Math.max(4, rw)}
              height={plotH}
              fill="transparent"
              className="cursor-crosshair"
              onMouseEnter={() => setHoveredIdx(i)}
            />
          );
        })}
      </svg>

      {hovered && safeHoveredIdx !== null && (
        <div
          className="pointer-events-none absolute top-1 z-20 rounded-lg border border-slate-200 bg-white/95 backdrop-blur-xs shadow-lg px-3 py-2 text-xs min-w-[172px]"
          style={{
            left: hoveredPctX > 62 ? undefined : `${Math.min(hoveredPctX + 2, 65)}%`,
            right: hoveredPctX > 62 ? `${Math.max(100 - hoveredPctX + 2, 2)}%` : undefined,
          }}
        >
          <p className="font-semibold text-slate-900 mb-1.5">
            {hovered.tooltipLabel}
          </p>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <span className="w-2 h-2 rounded-full bg-[#0F766E]" />
                เข้าชมเว็บ
              </span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatNumber(hovered.page_views)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <span className="w-2 h-2 rounded-full bg-[#059669]" />
                นำทางจริง
              </span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatNumber(hovered.nav_starts)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <span className="w-2 h-2 rounded-full bg-[#2563EB]" />
                จำลองนำทาง
              </span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatNumber(hovered.nav_sim_starts)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// --- Lightweight Peak Hours Bar Chart (24h, Bangkok UTC+7) ---

function PeakHoursChart({ data }: { data: AnalyticsHourlyPoint[] }) {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);

  const hasAny = useMemo(() => data.some((d) => d.count > 0), [data]);
  const maxCount = useMemo(() => Math.max(0, ...data.map((d) => d.count)), [data]);

  if (!hasAny) {
    return (
      <div className="h-56 flex flex-col items-center justify-center text-slate-600 gap-2">
        <Clock className="w-7 h-7 text-slate-400" />
        <p className="text-xs">{EMPTY_STATE_TEXT}</p>
      </div>
    );
  }

  const width = 560;
  const height = 224;
  const padLeft = 38;
  const padRight = 10;
  const padTop = 24;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const niceMax = (() => {
    if (maxCount <= 4) return 4;
    const magnitude = Math.pow(10, Math.floor(Math.log10(maxCount)));
    const step = magnitude / 2;
    return Math.max(4, Math.ceil(maxCount / step) * step);
  })();

  const yTicks = [0, 1 / 3, 2 / 3, 1].map((r) => Math.round(niceMax * r));
  const yAt = (val: number) => padTop + plotH - (val / niceMax) * plotH;
  const bucketCount = Math.max(1, data.length);
  const slotW = plotW / bucketCount;
  const barW = Math.max(6, slotW - 3.5);

  const hovered = hoveredHour !== null ? data.find((d) => d.hour === hoveredHour) ?? null : null;

  return (
    <div className="relative select-none" onMouseLeave={() => setHoveredHour(null)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-56 overflow-visible"
        role="img"
        aria-label="กราฟช่วงเวลาที่มีการใช้งานหนาแน่น"
      >
        {/* Horizontal Y-axis gridlines */}
        {yTicks.map((tick, idx) => {
          const y = yAt(tick);
          return (
            <g key={`pk-y-${tick}-${idx}`}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={tick === 0 ? "#CBD5E1" : "#E2E8F0"}
                strokeDasharray={tick === 0 ? undefined : "3 3"}
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 4}
                textAnchor="end"
                fill="#475569"
                fontSize="12"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* 24-hour bars + value labels */}
        {data.map((bucket, idx) => {
          const isDaytime = isDaytimePeakHour(bucket.hour);
          const isHovered = hoveredHour === bucket.hour;
          const slotX = padLeft + idx * slotW;
          const barX = slotX + (slotW - barW) / 2;
          const barH = bucket.count > 0 ? Math.max(3, (bucket.count / niceMax) * plotH) : 2;
          const barY = padTop + plotH - barH;
          const centerX = slotX + slotW / 2;

          const fill =
            bucket.count === 0
              ? "#E2E8F0"
              : isDaytime
                ? isHovered
                  ? "#115E59"
                  : "#0F766E"
                : isHovered
                  ? "#64748B"
                  : "#94A3B8";

          return (
            <g
              key={bucket.hour}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredHour(bucket.hour)}
              aria-label={`เวลา ${bucket.label}:00 จำนวน ${bucket.count} ครั้ง`}
            >
              <rect
                x={slotX}
                y={padTop}
                width={slotW}
                height={plotH}
                fill="transparent"
              />
              <rect
                x={barX}
                y={barY}
                width={barW}
                height={barH}
                rx={bucket.count > 0 ? 2 : 0}
                fill={fill}
              />
              {bucket.count > 0 && (
                <text
                  x={centerX}
                  y={barY - 5}
                  textAnchor="middle"
                  fill="#334155"
                  fontSize={bucket.count >= 1000 ? 10 : 11}
                  fontWeight="600"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {bucket.count}
                </text>
              )}
              {bucket.hour % 3 === 0 && (
                <text
                  x={centerX}
                  y={height - 6}
                  textAnchor="middle"
                  fill="#475569"
                  fontSize="12"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {bucket.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hovered && (
        <div
          className="pointer-events-none absolute top-0 z-20 rounded-lg border border-slate-200 bg-white/95 shadow-md px-2.5 py-1.5 text-xs"
          style={{
            left: hovered.hour > 16 ? undefined : `${Math.min((hovered.hour / 24) * 100 + 2, 62)}%`,
            right: hovered.hour > 16 ? `${Math.max(((23 - hovered.hour) / 24) * 100 + 2, 2)}%` : undefined,
          }}
        >
          <p className="font-semibold text-slate-900 tabular-nums">
            {hovered.label}:00 – {hovered.label}:59 น.
          </p>
          <p className="text-slate-600">
            การใช้งานรวม{" "}
            <span className="font-semibold text-[#0F766E] tabular-nums">
              {formatNumber(hovered.count)}
            </span>{" "}
            ครั้ง
          </p>
        </div>
      )}
    </div>
  );
}

// --- Progress Bar Breakdown Row ---

function BreakdownList({
  items,
  labelMap,
  colorClass = "bg-[#0F766E]",
  iconMap,
}: {
  items: AnalyticsBreakdownItem[];
  labelMap: Record<string, string>;
  colorClass?: string;
  iconMap?: Record<string, typeof Smartphone>;
}) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) {
    return <p className="text-xs text-slate-600 py-3 text-center">{EMPTY_STATE_TEXT}</p>;
  }
  const sorted = [...items].sort((a, b) => b.count - a.count);
  return (
    <div className="divide-y divide-slate-100">
      {sorted.map((item) => {
        const pct = total > 0 ? (item.count / total) * 100 : 0;
        const Icon = iconMap?.[item.key];
        return (
          <div key={item.key} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm text-slate-800 font-medium truncate">
                {Icon && <Icon className="w-4 h-4 text-slate-500 shrink-0" />}
                <span className="truncate">{labelMap[item.key] ?? item.key}</span>
              </span>
              <span className="text-sm text-slate-600 tabular-nums shrink-0">
                <span className="font-semibold text-slate-900">{formatNumber(item.count)}</span>{" "}
                <span className="text-xs text-slate-600">({formatPercent(item.count, total)})</span>
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${colorClass}`}
                style={{ width: `${item.count > 0 ? Math.max(2, pct) : 0}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// --- Loading Skeleton ---

function DashboardSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${CARD_CLASS} p-4 h-28 space-y-3`}>
            <div className="h-3.5 w-24 bg-slate-200 rounded" />
            <div className="h-7 w-20 bg-slate-200 rounded" />
            <div className="h-3 w-36 bg-slate-100 rounded" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        <div className={`xl:col-span-3 ${CARD_CLASS} p-5 h-72`}>
          <div className="h-4 w-44 bg-slate-200 rounded mb-4" />
          <div className="h-52 w-full bg-slate-100 rounded-lg" />
        </div>
        <div className={`xl:col-span-2 ${CARD_CLASS} p-5 h-72`}>
          <div className="h-4 w-40 bg-slate-200 rounded mb-4" />
          <div className="h-52 w-full bg-slate-100 rounded-lg" />
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${CARD_CLASS} p-5 h-64 space-y-3`}>
            <div className="h-4 w-40 bg-slate-200 rounded" />
            {[0, 1, 2, 3].map((r) => (
              <div key={r} className="h-8 w-full bg-slate-100 rounded-lg" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// --- Main Dashboard Page ---

export default function AdminDashboardPage() {
  const { showToast } = useAdminToast();
  const [range, setRange] = useState<AnalyticsRangeKey>("7d");
  const [customRange, setCustomRange] = useState<CustomDateRange | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [draftFrom, setDraftFrom] = useState<string>("");
  const [draftTo, setDraftTo] = useState<string>("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const [trendGranularity, setTrendGranularity] = useState<ChartGranularity>("daily");
  const [summary, setSummary] = useState<AnalyticsSummaryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const todayYMD = useMemo(() => getBangkokTodayYMD(), []);

  const currentRangeLabel = useMemo(() => {
    if (range === "custom" && customRange) {
      return formatThaiDateRangeBadge(
        customRange.from,
        customRange.to,
        customRange.presetKey
      );
    }
    return LEGACY_RANGE_LABELS[range === "custom" ? "7d" : range];
  }, [range, customRange]);

  const toggleDropdown = useCallback(() => {
    setDropdownOpen((prev) => {
      const next = !prev;
      if (next) {
        const latestToday = getBangkokTodayYMD();
        setDraftFrom(customRange?.from ?? latestToday);
        setDraftTo(customRange?.to ?? latestToday);
        setDraftError(null);
      }
      return next;
    });
  }, [customRange]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [dropdownOpen]);

  const handleSelectPreset = useCallback((item: DropdownPresetItem) => {
    setDraftError(null);
    if (item.kind === "legacy") {
      setRange(item.value);
      setCustomRange(null);
      setDropdownOpen(false);
      return;
    }
    const preset = getQuickPresetRange(item.presetKey);
    setCustomRange({
      from: preset.from,
      to: preset.to,
      presetKey: item.presetKey,
    });
    setRange("custom");
    setDropdownOpen(false);
  }, []);

  const handleApplyCustomRange = useCallback(() => {
    const check = validateCustomDateRange(draftFrom, draftTo);
    if (!check.valid) {
      setDraftError(check.error ?? "ช่วงวันที่ไม่ถูกต้อง");
      return;
    }
    setDraftError(null);
    setCustomRange({ from: draftFrom.trim(), to: draftTo.trim() });
    setRange("custom");
    setDropdownOpen(false);
  }, [draftFrom, draftTo]);

  const loadSummary = useCallback(
    async (
      selectedRange: AnalyticsRangeKey,
      selectedCustom: CustomDateRange | null,
      isManualRefresh = false
    ) => {
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const params = buildAnalyticsQueryParams(selectedRange, selectedCustom);
        const res = await api.get<AnalyticsSummaryResponse>(
          "/api/admin/analytics/summary",
          { params }
        );
        setSummary(res.data);
      } catch (err) {
        setError(
          extractApiError(err, "ไม่สามารถโหลดข้อมูลแดชบอร์ดได้ กรุณาลองใหม่อีกครั้ง")
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadSummary(range, customRange, false);
  }, [range, customRange, loadSummary]);

  const handleExportCsv = useCallback(async () => {
    setExporting(true);
    try {
      const params = buildAnalyticsQueryParams(range, customRange);
      const res = await api.get<Blob>("/api/admin/analytics/export", {
        params,
        responseType: "blob",
      });
      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = buildAnalyticsCsvFilename(range, customRange);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      showToast("success", "ส่งออกไฟล์ CSV เรียบร้อยแล้ว");
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ส่งออกไฟล์ CSV ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง")
      );
    } finally {
      setExporting(false);
    }
  }, [range, customRange, showToast]);

  const aggregatedTrend = useMemo(
    () => aggregateDailyTrend(summary?.daily_trend ?? [], trendGranularity),
    [summary?.daily_trend, trendGranularity]
  );

  const topDestMax = useMemo(
    () => Math.max(1, ...(summary?.top_destinations.map((d) => d.total) ?? [0])),
    [summary]
  );
  const topQrOrigins = useMemo(
    () => summary?.top_qr_origins ?? [],
    [summary]
  );
  const topQrMax = useMemo(
    () => Math.max(1, ...(topQrOrigins.map((q) => q.scans) ?? [0])),
    [topQrOrigins]
  );
  const searchCardMeta = useMemo(
    () => getPopularSearchCardMeta(summary),
    [summary]
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#F1F5F9]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        {/* Header Bar */}
        <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-bold text-slate-900 tracking-tight">
              แดชบอร์ดภาพรวมระบบ
            </h1>
            {summary?.generated_at && (
              <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                อัปเดตล่าสุด {formatThaiTimestamp(summary.generated_at)} น.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Single Date Range Dropdown */}
            <div ref={dropdownRef} className="relative">
              <button
                type="button"
                onClick={toggleDropdown}
                aria-haspopup="dialog"
                aria-expanded={dropdownOpen}
                aria-label="เลือกช่วงเวลาสถิติ"
                className={`h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${
                  dropdownOpen
                    ? "border-teal-600 bg-teal-50/70 text-teal-800 ring-2 ring-teal-500/15"
                    : "border-slate-300/90 bg-white hover:bg-slate-50 text-slate-800"
                }`}
              >
                <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>{currentRangeLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform duration-150 ${
                    dropdownOpen ? "rotate-180 text-teal-700" : ""
                  }`}
                />
              </button>

              {dropdownOpen && (
                <div
                  role="dialog"
                  aria-label="เลือกช่วงวันที่สถิติ"
                  className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 z-40 w-[min(20.5rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white shadow-xl p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      เลือกช่วงเวลา
                    </span>
                    <button
                      type="button"
                      onClick={() => setDropdownOpen(false)}
                      aria-label="ปิดหน้าต่างเลือกช่วงเวลา"
                      className="w-6 h-6 rounded-md text-slate-500 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Top Section: 8 Quick Presets (2-Column Grid) */}
                  <div className="grid grid-cols-2 gap-1.5">
                    {DROPDOWN_PRESETS.map((item) => {
                      const isActive =
                        item.kind === "legacy"
                          ? range === item.value
                          : range === "custom" &&
                            customRange?.presetKey === item.presetKey;
                      const key =
                        item.kind === "legacy" ? item.value : item.presetKey;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleSelectPreset(item)}
                          aria-pressed={isActive}
                          className={`h-8 px-2.5 rounded-lg text-xs font-medium text-left transition-colors cursor-pointer truncate ${
                            isActive
                              ? "bg-teal-50 border border-teal-600/70 text-teal-800 font-semibold"
                              : "bg-slate-50 border border-slate-200 text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Divider */}
                  <div className="border-t border-slate-100" />

                  {/* Bottom Section: Custom Date Range Inputs */}
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold text-slate-800">
                      กำหนดช่วงวันเอง
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1 block">
                        <span className="text-xs text-slate-600 block">
                          วันเริ่มต้น
                        </span>
                        <input
                          type="date"
                          value={draftFrom}
                          max={todayYMD}
                          onChange={(e) => {
                            setDraftFrom(e.target.value);
                            if (draftError) setDraftError(null);
                          }}
                          className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-500/15"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="text-xs text-slate-600 block">
                          วันสิ้นสุด
                        </span>
                        <input
                          type="date"
                          value={draftTo}
                          max={todayYMD}
                          onChange={(e) => {
                            setDraftTo(e.target.value);
                            if (draftError) setDraftError(null);
                          }}
                          className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-500/15"
                        />
                      </label>
                    </div>

                    {draftError && (
                      <p className="text-xs text-rose-700 font-medium">
                        {draftError}
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setDropdownOpen(false)}
                        className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
                      >
                        ยกเลิก
                      </button>
                      <button
                        type="button"
                        onClick={handleApplyCustomRange}
                        className="h-8 px-3.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-xs font-semibold text-white transition-colors cursor-pointer"
                      >
                        ใช้งาน
                      </button>
                    </div>
                  </div>

                  {/* Retention Transparency Note */}
                  <p className="text-xs text-slate-600 border-t border-slate-100 pt-2 leading-relaxed">
                    สถิติทั่วไปเก็บย้อนหลัง 180 วัน · คำค้นหาเก็บย้อนหลัง 90 วัน
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void loadSummary(range, customRange, true)}
              disabled={refreshing || loading}
              className="h-9 px-3 rounded-lg border border-slate-300/90 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-medium text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${refreshing ? "animate-spin" : ""}`} />
              <span>รีเฟรช</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={exporting || loading}
              className="h-9 px-3.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(15,23,42,0.08)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>ส่งออก CSV</span>
            </button>
          </div>
        </header>

        {/* Error State */}
        {error && !loading && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5 text-rose-800">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold">โหลดข้อมูลไม่สำเร็จ</p>
                <p className="text-xs text-rose-700 mt-0.5">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadSummary(range, customRange, false)}
              className="h-9 px-3.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-100/60 text-xs font-semibold text-rose-800 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>ลองใหม่อีกครั้ง</span>
            </button>
          </div>
        )}

        {/* Loading Skeleton */}
        {loading && <DashboardSkeleton />}

        {/* Dashboard Body */}
        {!loading && !error && summary && (
          <>
            {/* Section 1 — 4 KPI Cards (NO arrival completion KPI) */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {/* KPI 1: Page Views */}
              <div className={`${CARD_CLASS} p-4 flex flex-col justify-between gap-2`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-700">การเข้าชมเว็บ</span>
                  <Eye className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
                  {formatNumber(summary.kpis.page_views)}
                </p>
                <p className="text-xs text-slate-600 tabular-nums">
                  เซสชันไม่ซ้ำ{" "}
                  <span className="font-semibold text-slate-800">
                    {formatNumber(summary.kpis.unique_sessions)}
                  </span>{" "}
                  เซสชัน
                </p>
              </div>

              {/* KPI 2: Real Navigation Starts */}
              <div className={`${CARD_CLASS} p-4 flex flex-col justify-between gap-2`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-700">นำทางจริง</span>
                  <Navigation className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
                  {formatNumber(summary.kpis.nav_starts)}
                </p>
                <p className="text-xs text-slate-600 tabular-nums">
                  เริ่มจาก QR{" "}
                  <span className="font-semibold text-slate-800">
                    {formatNumber(summary.kpis.nav_starts_from_qr)} ครั้ง
                  </span>{" "}
                  ({formatPercent(summary.kpis.nav_starts_from_qr, summary.kpis.nav_starts)})
                </p>
              </div>

              {/* KPI 3: Simulation Starts */}
              <div className={`${CARD_CLASS} p-4 flex flex-col justify-between gap-2`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-700">จำลองนำทาง</span>
                  <Compass className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
                  {formatNumber(summary.kpis.nav_sim_starts)}
                </p>
                <p className="text-xs text-slate-600 tabular-nums">
                  ดูตัวอย่างเส้นทาง{" "}
                  <span className="font-semibold text-slate-800">
                    {formatNumber(summary.kpis.route_previews)}
                  </span>{" "}
                  ครั้ง
                </p>
              </div>

              {/* KPI 4: QR Scans */}
              <div className={`${CARD_CLASS} p-4 flex flex-col justify-between gap-2`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-700">สแกน QR เริ่มต้น</span>
                  <QrCode className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
                  {formatNumber(summary.kpis.qr_scans)}
                </p>
                {topQrOrigins.length > 0 ? (
                  <p className="text-xs text-slate-600 tabular-nums">
                    จาก{" "}
                    <span className="font-semibold text-slate-800">
                      {formatNumber(topQrOrigins.length)}
                    </span>{" "}
                    จุดสแกน
                  </p>
                ) : (
                  <span className="h-4" aria-hidden="true" />
                )}
              </div>
            </section>

            {/* Section 2 — Charts */}
            <section className="grid grid-cols-1 xl:grid-cols-5 gap-4">
              {/* Usage Trend */}
              <div className={`xl:col-span-3 ${CARD_CLASS} p-5 flex flex-col gap-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <TrendingUp className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                    <h2 className="text-[15px] font-semibold text-slate-900">
                      แนวโน้มการใช้งาน
                    </h2>
                  </div>
                  <div
                    role="group"
                    aria-label="ความละเอียดกราฟแนวโน้มการใช้งาน"
                    className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200 shrink-0"
                  >
                    {TREND_GRANULARITY_OPTIONS.map((opt) => {
                      const isActive = trendGranularity === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => setTrendGranularity(opt.value)}
                          className={`h-7 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            isActive
                              ? "bg-white text-teal-800 shadow-2xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#0F766E]" />
                    เข้าชมเว็บ
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#059669]" />
                    นำทางจริง
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                    จำลองนำทาง
                  </span>
                </div>
                <DailyTrendChart data={aggregatedTrend} granularity={trendGranularity} />
              </div>

              {/* Peak Hours */}
              <div className={`xl:col-span-2 ${CARD_CLASS} p-5 flex flex-col gap-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                    <h2 className="text-[15px] font-semibold text-slate-900">
                      ช่วงเวลาที่มีการใช้งานหนาแน่น
                    </h2>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#0F766E]" />
                      06:00–18:00
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#94A3B8]" />
                      นอกเวลา
                    </span>
                  </div>
                </div>
                <PeakHoursChart data={summary.peak_hours} />
              </div>
            </section>

            {/* Section 3 — Actionable Insights */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Top 10 Destinations */}
              <div className={`${CARD_CLASS} p-5 flex flex-col gap-3`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                    <h2 className="text-[15px] font-semibold text-slate-900 truncate">
                      Top 10 อาคาร / แผนกปลายทางยอดนิยม
                    </h2>
                  </div>
                </div>
                <div className="flex items-center gap-3.5 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#059669]" />
                    นำทางจริง
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                    จำลองนำทาง
                  </span>
                </div>
                {summary.top_destinations.length === 0 ? (
                  <p className="text-xs text-slate-600 py-8 text-center">{EMPTY_STATE_TEXT}</p>
                ) : (
                  <ol className="divide-y divide-slate-100">
                    {summary.top_destinations.map((dest, idx) => {
                      const navPct = (dest.nav_starts / topDestMax) * 100;
                      const simPct = (dest.nav_sim_starts / topDestMax) * 100;
                      return (
                        <li key={dest.target_node_id} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="w-5 text-xs font-semibold text-slate-500 tabular-nums shrink-0">
                                {idx + 1}.
                              </span>
                              <span className="text-sm font-medium text-slate-800 truncate" title={dest.name}>
                                {dest.name}
                              </span>
                            </span>
                            <span
                              className="text-sm font-semibold text-slate-900 tabular-nums shrink-0"
                              title={`นำทางจริง ${dest.nav_starts} / จำลอง ${dest.nav_sim_starts}`}
                            >
                              {formatNumber(dest.total)}
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
                            {dest.nav_starts > 0 && (
                              <div
                                className="h-full bg-[#059669]"
                                style={{ width: `${Math.max(2, navPct)}%` }}
                              />
                            )}
                            {dest.nav_sim_starts > 0 && (
                              <div
                                className="h-full bg-[#2563EB]"
                                style={{ width: `${Math.max(2, simPct)}%` }}
                              />
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              {/* Top QR Origins */}
              <div className={`${CARD_CLASS} p-5 flex flex-col gap-3`}>
                <div className="flex items-center gap-2 min-w-0">
                  <QrCode className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                  <h2 className="text-[15px] font-semibold text-slate-900 truncate">
                    Top จุดสแกน QR Code ยอดนิยม
                  </h2>
                </div>
                {topQrOrigins.length === 0 ? (
                  <p className="text-xs text-slate-600 py-8 text-center">{EMPTY_STATE_TEXT}</p>
                ) : (
                  <ol className="divide-y divide-slate-100">
                    {topQrOrigins.map((origin, idx) => {
                      const pct = (origin.scans / topQrMax) * 100;
                      const displayName =
                        origin.name?.trim() || `จุดสแกน QR #${origin.origin_node_id}`;
                      return (
                        <li key={origin.origin_node_id} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="w-5 text-xs font-semibold text-slate-500 tabular-nums shrink-0">
                                {idx + 1}.
                              </span>
                              <span className="text-sm font-medium text-slate-800 truncate" title={displayName}>
                                {displayName}
                              </span>
                            </span>
                            <span
                              className="text-sm font-semibold text-slate-900 tabular-nums shrink-0"
                              title={`สแกน ${formatNumber(origin.scans)} ครั้ง`}
                            >
                              {formatNumber(origin.scans)}
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#0F766E]"
                              style={{ width: `${Math.max(2, pct)}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              {/* Popular Selected Searches */}
              <div className={`${CARD_CLASS} p-5 flex flex-col gap-3`}>
                <div className="flex items-center gap-2 min-w-0">
                  <Search className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                  <h2 className="text-[15px] font-semibold text-slate-900 truncate">
                    คำค้นหายอดนิยม
                  </h2>
                </div>

                {searchCardMeta.popularItems.length === 0 ? (
                  <div className="py-8 flex flex-col items-center justify-center text-center gap-1.5">
                    <Search className="w-6 h-6 text-slate-400" />
                    <p className="text-xs text-slate-600">{EMPTY_STATE_TEXT}</p>
                  </div>
                ) : (
                  <ol className="divide-y divide-slate-100">
                    {searchCardMeta.popularItems.map((item, idx) => (
                      <li
                        key={`${item.target_type}-${item.label}`}
                        className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="w-5 mt-0.5 text-xs font-semibold text-slate-500 tabular-nums shrink-0">
                            {idx + 1}.
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-800 truncate" title={item.label}>
                              {item.label}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-xs font-medium">
                                {formatSearchTargetTypeLabel(item.target_type)}
                              </span>
                              <span className="text-xs text-slate-600 truncate tabular-nums">
                                ล่าสุด {formatThaiTimestamp(item.last_seen_at)}
                              </span>
                            </div>
                          </div>
                        </div>
                        <span className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                          {formatNumber(item.count)}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </section>

            {/* Section 4 — Device / Mode Breakdowns */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Device OS & Browser Context */}
              <div className={`${CARD_CLASS} p-5 grid grid-cols-1 sm:grid-cols-2 gap-5`}>
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                    <h2 className="text-[15px] font-semibold text-slate-900">อุปกรณ์ที่ใช้งาน</h2>
                  </div>
                  <BreakdownList
                    items={summary.breakdowns.device_os}
                    labelMap={{
                      android: "Android",
                      ios: "iOS",
                      desktop: "Desktop",
                      other: "อื่นๆ",
                    }}
                    iconMap={{
                      android: Smartphone,
                      ios: Smartphone,
                      desktop: Monitor,
                      other: Globe,
                    }}
                    colorClass="bg-[#0F766E]"
                  />
                </div>

                <div className="space-y-3 sm:border-l sm:border-slate-100 sm:pl-5">
                  <div className="flex items-center gap-2">
                    <Globe className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                    <h2 className="text-[15px] font-semibold text-slate-900">ช่องทางเปิดเว็บ</h2>
                  </div>
                  <BreakdownList
                    items={summary.breakdowns.browser_context}
                    labelMap={{
                      browser: "Browser ปกติ",
                      line: "LINE",
                      facebook: "Facebook",
                      messenger: "Messenger",
                      other: "อื่นๆ",
                    }}
                    colorClass="bg-[#059669]"
                  />
                </div>
              </div>

              {/* Map View Mode & Manual Step Mode */}
              <div className={`${CARD_CLASS} p-5 flex flex-col justify-between gap-4`}>
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Layers className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                    <h2 className="text-[15px] font-semibold text-slate-900">โหมดมุมมองแผนที่</h2>
                  </div>
                  <BreakdownList
                    items={summary.breakdowns.map_view_mode}
                    labelMap={{
                      "3d": "แผนที่ 3D",
                      satellite: "ดาวเทียม",
                      road: "ถนน",
                    }}
                    iconMap={{
                      "3d": Box,
                      satellite: Satellite,
                      road: MapIcon,
                    }}
                    colorClass="bg-[#2563EB]"
                  />
                </div>

                <div
                  title="ใช้เมื่อปิดสิทธิ์ GPS หรือรับสัญญาณไม่ได้"
                  className="rounded-lg bg-slate-50 border border-slate-200/90 px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Footprints className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                    <span className="text-sm font-medium text-slate-800 truncate">
                      โหมดดูทีละขั้นตอน
                    </span>
                  </div>
                  <span className="text-base font-semibold text-slate-900 tabular-nums shrink-0">
                    {formatNumber(summary.breakdowns.manual_step_modes)}
                  </span>
                </div>
              </div>
            </section>

            {/* Compact Live System Status Strip */}
            <section className={`${CARD_CLASS} px-4 py-3`}>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-700">
                {(() => {
                  const liveVersionLabel =
                    summary.system_status.live_version_name ||
                    (summary.system_status.live_version_id > 0
                      ? `v${summary.system_status.live_version_id}`
                      : "ไม่พบข้อมูล");
                  return (
                    <span className="inline-flex items-center gap-2 font-semibold text-slate-900 min-w-0">
                      <Activity className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="shrink-0">สถานะแผนที่ LIVE</span>
                      <span
                        title={liveVersionLabel}
                        className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold truncate max-w-[180px] sm:max-w-[260px]"
                      >
                        {liveVersionLabel}
                      </span>
                    </span>
                  );
                })()}

                <Link
                  href="/admin"
                  className="inline-flex items-center gap-1.5 text-slate-700 hover:text-teal-700 hover:underline tabular-nums transition-colors"
                >
                  <Building2 className="w-4 h-4 text-slate-500 shrink-0" />
                  <span>
                    อาคารเปิดใช้งาน{" "}
                    <span className="font-semibold text-slate-900">
                      {formatNumber(summary.system_status.active_buildings)}
                    </span>{" "}
                    แห่ง
                  </span>
                </Link>

                {summary.system_status.disconnected_buildings > 0 ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-medium tabular-nums">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    ยังไม่เชื่อมเส้นทาง {formatNumber(summary.system_status.disconnected_buildings)} แห่ง
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    เชื่อมต่อเส้นทางครบทุกอาคาร
                  </span>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
