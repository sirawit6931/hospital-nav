"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Box,
  Building2,
  CheckCircle2,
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
  SearchX,
  ShieldCheck,
  Smartphone,
  TrendingUp,
} from "lucide-react";
import { api, extractApiError } from "@/lib/api";
import type {
  AnalyticsBreakdownItem,
  AnalyticsDailyPoint,
  AnalyticsHourlyPoint,
  AnalyticsRangeKey,
  AnalyticsSummaryResponse,
} from "@/lib/analytics";
import { useAdminToast } from "@/components/providers/AdminToastProvider";
import {
  formatSearchTargetTypeLabel,
  getSearchCardTabMeta,
  type SearchCardTab,
} from "@/lib/dashboardSearchCard";
import { isDaytimePeakHour } from "@/utils/adminHelpers";

const RANGE_OPTIONS: { value: AnalyticsRangeKey; label: string }[] = [
  { value: "today", label: "วันนี้" },
  { value: "7d", label: "7 วันล่าสุด" },
  { value: "30d", label: "30 วันล่าสุด" },
  { value: "all", label: "ทั้งหมด" },
];

const EMPTY_STATE_TEXT = "ยังไม่มีข้อมูลการใช้งานในช่วงเวลานี้";

const THAI_SHORT_MONTHS = [
  "ม.ค.",
  "ก.พ.",
  "มี.ค.",
  "เม.ย.",
  "พ.ค.",
  "มิ.ย.",
  "ก.ค.",
  "ส.ค.",
  "ก.ย.",
  "ต.ค.",
  "พ.ย.",
  "ธ.ค.",
];

function formatNumber(n: number): string {
  return new Intl.NumberFormat("th-TH").format(Math.round(n));
}

function formatThaiShortDate(ymd: string): string {
  const parts = ymd.split("-");
  if (parts.length !== 3) return ymd;
  const day = Number(parts[2]);
  const monthIdx = Number(parts[1]) - 1;
  if (!Number.isFinite(day) || monthIdx < 0 || monthIdx > 11) return ymd;
  return `${day} ${THAI_SHORT_MONTHS[monthIdx]}`;
}

function formatThaiFullDate(ymd: string): string {
  const parts = ymd.split("-");
  if (parts.length !== 3) return ymd;
  const year = Number(parts[0]) + 543;
  const day = Number(parts[2]);
  const monthIdx = Number(parts[1]) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(day) || monthIdx < 0 || monthIdx > 11) {
    return ymd;
  }
  return `${day} ${THAI_SHORT_MONTHS[monthIdx]} ${year}`;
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

// --- Lightweight Custom SVG Daily Trend Chart ---

function DailyTrendChart({ data }: { data: AnalyticsDailyPoint[] }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const hasAnyData = useMemo(
    () => data.some((d) => d.page_views > 0 || d.nav_starts > 0 || d.nav_sim_starts > 0),
    [data]
  );

  if (data.length === 0 || !hasAnyData) {
    return (
      <div className="h-56 flex flex-col items-center justify-center text-slate-400 gap-2">
        <TrendingUp className="w-7 h-7 text-slate-300" />
        <p className="text-xs">{EMPTY_STATE_TEXT}</p>
      </div>
    );
  }

  const width = 640;
  const height = 220;
  const padLeft = 38;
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
    return Math.ceil(maxVal / step) * step;
  })();

  const xAt = (idx: number) => {
    if (data.length === 1) return padLeft + plotW / 2;
    return padLeft + (idx / (data.length - 1)) * plotW;
  };
  const yAt = (val: number) => padTop + plotH - (val / niceMax) * plotH;

  const buildPolyline = (getter: (d: AnalyticsDailyPoint) => number) =>
    data.map((d, i) => `${xAt(i).toFixed(1)},${yAt(getter(d)).toFixed(1)}`).join(" ");

  const buildAreaPath = (getter: (d: AnalyticsDailyPoint) => number) => {
    if (data.length === 1) {
      const cx = xAt(0);
      const cy = yAt(getter(data[0]));
      return `M ${cx - 18} ${padTop + plotH} L ${cx - 18} ${cy} L ${cx + 18} ${cy} L ${cx + 18} ${padTop + plotH} Z`;
    }
    const lineParts = data
      .map((d, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(getter(d)).toFixed(1)}`)
      .join(" ");
    return `${lineParts} L ${xAt(data.length - 1).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${xAt(0).toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(niceMax * r));
  const labelStep = data.length <= 7 ? 1 : data.length <= 16 ? 2 : data.length <= 35 ? 5 : Math.ceil(data.length / 6);
  const hovered = hoveredIdx !== null ? data[hoveredIdx] : null;
  const hoveredPctX = hoveredIdx !== null ? (xAt(hoveredIdx) / width) * 100 : 0;

  return (
    <div className="relative select-none" onMouseLeave={() => setHoveredIdx(null)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-56 overflow-visible"
        role="img"
        aria-label="กราฟแนวโน้มการใช้งานรายวัน"
      >
        <defs>
          <linearGradient id="analyticsPvArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0f766e" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#0f766e" stopOpacity="0.01" />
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
                stroke="#e2e8f0"
                strokeDasharray={tick === 0 ? undefined : "3 3"}
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                className="fill-slate-400 text-[10px]"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Area for Page Views */}
        <path d={buildAreaPath((d) => d.page_views)} fill="url(#analyticsPvArea)" />

        {/* Lines */}
        {data.length > 1 && (
          <>
            <polyline
              fill="none"
              stroke="#0f766e"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={buildPolyline((d) => d.page_views)}
            />
            <polyline
              fill="none"
              stroke="#10b981"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={buildPolyline((d) => d.nav_starts)}
            />
            <polyline
              fill="none"
              stroke="#0284c7"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray="4 3"
              points={buildPolyline((d) => d.nav_sim_starts)}
            />
          </>
        )}

        {/* Dots (always shown for <= 10 points or hovered point) */}
        {data.map((d, i) => {
          const showDot = data.length <= 10 || hoveredIdx === i;
          if (!showDot) return null;
          const cx = xAt(i);
          const r = hoveredIdx === i ? 4.2 : 2.8;
          return (
            <g key={d.date}>
              <circle cx={cx} cy={yAt(d.page_views)} r={r} fill="#0f766e" stroke="#fff" strokeWidth="1.4" />
              <circle cx={cx} cy={yAt(d.nav_starts)} r={r} fill="#10b981" stroke="#fff" strokeWidth="1.4" />
              <circle cx={cx} cy={yAt(d.nav_sim_starts)} r={r} fill="#0284c7" stroke="#fff" strokeWidth="1.4" />
            </g>
          );
        })}

        {/* Hover crosshair */}
        {hoveredIdx !== null && (
          <line
            x1={xAt(hoveredIdx)}
            y1={padTop}
            x2={xAt(hoveredIdx)}
            y2={padTop + plotH}
            stroke="#94a3b8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {/* X-axis labels */}
        {data.map((d, i) => {
          if (i % labelStep !== 0 && i !== data.length - 1) return null;
          return (
            <text
              key={`lbl-${d.date}`}
              x={xAt(i)}
              y={height - 8}
              textAnchor="middle"
              className="fill-slate-500 text-[10px]"
            >
              {formatThaiShortDate(d.date)}
            </text>
          );
        })}

        {/* Invisible hover hit targets */}
        {data.map((d, i) => {
          const sliceW = data.length === 1 ? plotW : plotW / (data.length - 1);
          const rx = Math.max(padLeft, xAt(i) - sliceW / 2);
          const rw = Math.min(width - padRight - rx, data.length === 1 ? plotW : sliceW);
          return (
            <rect
              key={`hit-${d.date}`}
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

      {hovered && hoveredIdx !== null && (
        <div
          className="pointer-events-none absolute top-1 z-20 rounded-lg border border-slate-200 bg-white/95 backdrop-blur-xs shadow-lg px-3 py-2 text-[11px] min-w-[160px]"
          style={{
            left: hoveredPctX > 62 ? undefined : `${Math.min(hoveredPctX + 2, 65)}%`,
            right: hoveredPctX > 62 ? `${Math.max(100 - hoveredPctX + 2, 2)}%` : undefined,
          }}
        >
          <p className="font-semibold text-slate-800 mb-1.5">
            {formatThaiFullDate(hovered.date)}
          </p>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <span className="w-2 h-2 rounded-full bg-[#0f766e]" />
                เข้าชมเว็บ
              </span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatNumber(hovered.page_views)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                นำทางจริง
              </span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatNumber(hovered.nav_starts)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <span className="w-2 h-2 rounded-full bg-sky-600" />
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
  const maxCount = useMemo(() => Math.max(1, ...data.map((d) => d.count)), [data]);

  if (!hasAny) {
    return (
      <div className="h-56 flex flex-col items-center justify-center text-slate-400 gap-2">
        <Clock className="w-7 h-7 text-slate-300" />
        <p className="text-xs">{EMPTY_STATE_TEXT}</p>
      </div>
    );
  }

  const hovered = hoveredHour !== null ? data.find((d) => d.hour === hoveredHour) ?? null : null;

  return (
    <div className="relative flex flex-col h-56 select-none" onMouseLeave={() => setHoveredHour(null)}>
      {hovered && (
        <div
          className="pointer-events-none absolute top-0 z-20 rounded-lg border border-slate-200 bg-white/95 shadow-md px-2.5 py-1.5 text-[11px]"
          style={{
            left: hovered.hour > 16 ? undefined : `${Math.min((hovered.hour / 24) * 100 + 2, 62)}%`,
            right: hovered.hour > 16 ? `${Math.max(((23 - hovered.hour) / 24) * 100 + 2, 2)}%` : undefined,
          }}
        >
          <p className="font-semibold text-slate-800 tabular-nums">
            {hovered.label}:00 – {hovered.label}:59 น.
          </p>
          <p className="text-slate-600">
            การใช้งานรวม{" "}
            <span className="font-semibold text-teal-700 tabular-nums">
              {formatNumber(hovered.count)}
            </span>{" "}
            ครั้ง
          </p>
        </div>
      )}

      <div className="flex-1 flex items-end gap-[3px] pt-8 pb-1 border-b border-slate-200">
        {data.map((bucket) => {
          const isDaytime = isDaytimePeakHour(bucket.hour);
          const pct = bucket.count > 0 ? Math.max(6, Math.round((bucket.count / maxCount) * 100)) : 2;
          const isHovered = hoveredHour === bucket.hour;
          return (
            <div
              key={bucket.hour}
              className="flex-1 h-full flex items-end justify-center cursor-pointer group"
              onMouseEnter={() => setHoveredHour(bucket.hour)}
              aria-label={`เวลา ${bucket.label}:00 จำนวน ${bucket.count} ครั้ง`}
            >
              <div
                className={`w-full rounded-t-xs transition-all duration-150 ${
                  bucket.count === 0
                    ? "bg-slate-100"
                    : isDaytime
                      ? isHovered
                        ? "bg-[#0f766e]"
                        : "bg-teal-600/85"
                      : isHovered
                        ? "bg-slate-500"
                        : "bg-slate-300"
                }`}
                style={{ height: `${pct}%` }}
              />
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-24 gap-[3px] pt-1.5 text-[9px] text-slate-400 tabular-nums">
        {data.map((bucket) => (
          <span key={`h-${bucket.hour}`} className="text-center truncate">
            {bucket.hour % 3 === 0 ? bucket.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

// --- Progress Bar Breakdown Row ---

function BreakdownList({
  items,
  labelMap,
  colorClass = "bg-teal-600",
  iconMap,
}: {
  items: AnalyticsBreakdownItem[];
  labelMap: Record<string, string>;
  colorClass?: string;
  iconMap?: Record<string, typeof Smartphone>;
}) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) {
    return <p className="text-xs text-slate-400 py-3 text-center">{EMPTY_STATE_TEXT}</p>;
  }
  const sorted = [...items].sort((a, b) => b.count - a.count);
  return (
    <div className="space-y-2.5">
      {sorted.map((item) => {
        const pct = total > 0 ? (item.count / total) * 100 : 0;
        const Icon = iconMap?.[item.key];
        return (
          <div key={item.key} className="space-y-1">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium truncate">
                {Icon && <Icon className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                <span>{labelMap[item.key] ?? item.key}</span>
              </span>
              <span className="text-slate-600 tabular-nums shrink-0">
                <span className="font-semibold text-slate-900">{formatNumber(item.count)}</span>{" "}
                <span className="text-[11px] text-slate-400">({formatPercent(item.count, total)})</span>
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
          <div key={i} className="bg-white border border-slate-200/80 rounded-xl p-4 h-28 space-y-3">
            <div className="h-3.5 w-24 bg-slate-200 rounded" />
            <div className="h-7 w-20 bg-slate-200 rounded" />
            <div className="h-3 w-36 bg-slate-100 rounded" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        <div className="xl:col-span-3 bg-white border border-slate-200/80 rounded-xl p-5 h-72">
          <div className="h-4 w-44 bg-slate-200 rounded mb-4" />
          <div className="h-52 w-full bg-slate-100 rounded-lg" />
        </div>
        <div className="xl:col-span-2 bg-white border border-slate-200/80 rounded-xl p-5 h-72">
          <div className="h-4 w-40 bg-slate-200 rounded mb-4" />
          <div className="h-52 w-full bg-slate-100 rounded-lg" />
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-white border border-slate-200/80 rounded-xl p-5 h-64 space-y-3">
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
  const [searchTab, setSearchTab] = useState<SearchCardTab>("popular");
  const [summary, setSummary] = useState<AnalyticsSummaryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(
    async (selectedRange: AnalyticsRangeKey, isManualRefresh = false) => {
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.get<AnalyticsSummaryResponse>(
          "/api/admin/analytics/summary",
          { params: { range: selectedRange } }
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
    void loadSummary(range, false);
  }, [range, loadSummary]);

  const handleExportCsv = useCallback(async () => {
    setExporting(true);
    try {
      const res = await api.get<Blob>("/api/admin/analytics/export", {
        params: { range },
        responseType: "blob",
      });
      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      const todayStamp = new Date()
        .toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" })
        .replaceAll("-", "");
      a.href = url;
      a.download = `hospital-nav-analytics-${range}-${todayStamp}.csv`;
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
  }, [range, showToast]);

  const topDestMax = useMemo(
    () => Math.max(1, ...(summary?.top_destinations.map((d) => d.total) ?? [0])),
    [summary]
  );
  const topQrMax = useMemo(
    () => Math.max(1, ...(summary?.top_qr_origins.map((q) => q.scans) ?? [0])),
    [summary]
  );
  const searchCardMeta = useMemo(
    () => getSearchCardTabMeta(summary),
    [summary]
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50/70">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        {/* Header Bar */}
        <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-bold text-slate-900 tracking-tight">
              แดชบอร์ดภาพรวมระบบ
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
                สถิติแบบไม่ระบุตัวตน (PDPA-Safe · ไม่เก็บ IP และพิกัด GPS)
              </span>
              {summary?.generated_at && (
                <span className="text-slate-400">
                  · อัปเดตล่าสุด {formatThaiTimestamp(summary.generated_at)} น.
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Range Filter */}
            <div
              role="group"
              aria-label="เลือกช่วงเวลาสถิติ"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 border border-slate-200/80"
            >
              {RANGE_OPTIONS.map((opt) => {
                const active = range === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setRange(opt.value)}
                    aria-pressed={active}
                    className={`h-8 px-2.5 sm:px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-white text-teal-800 shadow-2xs font-semibold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void loadSummary(range, true)}
              disabled={refreshing || loading}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${refreshing ? "animate-spin" : ""}`} />
              <span>รีเฟรช</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={exporting || loading}
              className="h-9 px-3.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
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
              onClick={() => void loadSummary(range, false)}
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
              <div className="bg-white border border-slate-200/80 rounded-xl p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">การเข้าชมเว็บ</span>
                  <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center shrink-0">
                    <Eye className="w-4 h-4" />
                  </div>
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
                  {formatNumber(summary.kpis.page_views)}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  เซสชันไม่ซ้ำ{" "}
                  <span className="font-semibold text-slate-700">
                    {formatNumber(summary.kpis.unique_sessions)}
                  </span>{" "}
                  เซสชัน
                </p>
              </div>

              {/* KPI 2: Real Navigation Starts */}
              <div className="bg-white border border-slate-200/80 rounded-xl p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">การใช้การนำทางจริง</span>
                  <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <Navigation className="w-4 h-4" />
                  </div>
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
                  {formatNumber(summary.kpis.nav_starts)}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  เริ่มจาก QR{" "}
                  <span className="font-semibold text-emerald-700">
                    {formatNumber(summary.kpis.nav_starts_from_qr)} ครั้ง
                  </span>{" "}
                  ({formatPercent(summary.kpis.nav_starts_from_qr, summary.kpis.nav_starts)})
                </p>
              </div>

              {/* KPI 3: Simulation Starts */}
              <div className="bg-white border border-slate-200/80 rounded-xl p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">การใช้การจำลองนำทาง</span>
                  <div className="w-8 h-8 rounded-lg bg-sky-50 border border-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                    <Compass className="w-4 h-4" />
                  </div>
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
                  {formatNumber(summary.kpis.nav_sim_starts)}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  ดูตัวอย่างเส้นทาง{" "}
                  <span className="font-semibold text-slate-700">
                    {formatNumber(summary.kpis.route_previews)}
                  </span>{" "}
                  ครั้ง
                </p>
              </div>

              {/* KPI 4: QR Scans */}
              <div className="bg-white border border-slate-200/80 rounded-xl p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">ยอดสแกน QR จุดเริ่มต้น</span>
                  <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <QrCode className="w-4 h-4" />
                  </div>
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
                  {formatNumber(summary.kpis.qr_scans)}
                </p>
                <p className="text-[11px] text-slate-500">
                  เข้าใช้งานผ่านป้าย QR ภายในโรงพยาบาล
                </p>
              </div>
            </section>

            {/* Section 2 — Charts */}
            <section className="grid grid-cols-1 xl:grid-cols-5 gap-4">
              {/* Daily Trend */}
              <div className="xl:col-span-3 bg-white border border-slate-200/80 rounded-xl p-5 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-teal-700" />
                    <h2 className="text-sm font-semibold text-slate-900">
                      แนวโน้มการใช้งานรายวัน
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#0f766e]" />
                      เข้าชมเว็บ
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                      นำทางจริง
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-sky-600" />
                      จำลองนำทาง
                    </span>
                  </div>
                </div>
                <DailyTrendChart data={summary.daily_trend} />
              </div>

              {/* Peak Hours */}
              <div className="xl:col-span-2 bg-white border border-slate-200/80 rounded-xl p-5 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-teal-700" />
                    <h2 className="text-sm font-semibold text-slate-900">
                      ช่วงเวลาที่มีการใช้งานหนาแน่น
                    </h2>
                  </div>
                  <div className="flex items-center gap-2.5 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-xs bg-teal-600/85" />
                      06:00–18:00
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-xs bg-slate-300" />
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
              <div className="bg-white border border-slate-200/80 rounded-xl p-5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
                    <h2 className="text-sm font-semibold text-slate-900 truncate">
                      Top 10 อาคาร / แผนกปลายทางยอดนิยม
                    </h2>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    นำทางจริง
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    จำลองนำทาง
                  </span>
                </div>
                {summary.top_destinations.length === 0 ? (
                  <p className="text-xs text-slate-400 py-8 text-center">{EMPTY_STATE_TEXT}</p>
                ) : (
                  <ol className="space-y-2.5">
                    {summary.top_destinations.map((dest, idx) => {
                      const navPct = (dest.nav_starts / topDestMax) * 100;
                      const simPct = (dest.nav_sim_starts / topDestMax) * 100;
                      return (
                        <li key={dest.target_node_id} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums">
                                {idx + 1}
                              </span>
                              <span className="font-medium text-slate-800 truncate" title={dest.name}>
                                {dest.name}
                              </span>
                            </span>
                            <span
                              className="text-slate-700 font-semibold tabular-nums shrink-0"
                              title={`นำทางจริง ${dest.nav_starts} / จำลอง ${dest.nav_sim_starts}`}
                            >
                              {formatNumber(dest.total)}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                            {dest.nav_starts > 0 && (
                              <div
                                className="h-full bg-emerald-500"
                                style={{ width: `${Math.max(2, navPct)}%` }}
                              />
                            )}
                            {dest.nav_sim_starts > 0 && (
                              <div
                                className="h-full bg-sky-500"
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
              <div className="bg-white border border-slate-200/80 rounded-xl p-5 flex flex-col gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <QrCode className="w-4 h-4 text-amber-600 shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-900 truncate">
                    Top จุดสแกน QR Code ยอดนิยม
                  </h2>
                </div>
                {summary.top_qr_origins.length === 0 ? (
                  <p className="text-xs text-slate-400 py-8 text-center">{EMPTY_STATE_TEXT}</p>
                ) : (
                  <ol className="space-y-2.5">
                    {summary.top_qr_origins.map((origin, idx) => {
                      const pct = (origin.scans / topQrMax) * 100;
                      return (
                        <li key={origin.origin_node_id} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="w-5 h-5 rounded-md bg-amber-50 text-amber-700 text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums">
                                {idx + 1}
                              </span>
                              <span className="font-medium text-slate-800 truncate" title={origin.name}>
                                {origin.name}
                              </span>
                            </span>
                            <span className="text-slate-700 font-semibold tabular-nums shrink-0">
                              {formatNumber(origin.scans)}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-amber-500"
                              style={{ width: `${Math.max(2, pct)}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              {/* User Searches (2 Tabs: Popular Selected & Zero-Result Submitted) */}
              <div className="bg-white border border-slate-200/80 rounded-xl p-5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Search className="w-4 h-4 text-teal-700 shrink-0" />
                    <h2 className="text-sm font-semibold text-slate-900 truncate">
                      คำค้นหาจากผู้ใช้
                    </h2>
                  </div>
                  <Link
                    href="/admin"
                    className="text-[11px] font-semibold text-teal-700 hover:text-teal-900 inline-flex items-center gap-0.5 shrink-0"
                  >
                    <span>เพิ่มคำค้น</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </Link>
                </div>

                {/* Compact 2-Tab Switcher */}
                <div
                  role="tablist"
                  aria-label="มุมมองคำค้นหาจากผู้ใช้"
                  className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 border border-slate-200/80"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={searchTab === "popular"}
                    onClick={() => setSearchTab("popular")}
                    className={`h-7 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                      searchTab === "popular"
                        ? "bg-white text-teal-800 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <span>ค้นหายอดนิยม</span>
                    {searchCardMeta.popularCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-teal-50 text-teal-700 text-[10px] tabular-nums">
                        {formatNumber(searchCardMeta.popularCount)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={searchTab === "zero_result"}
                    onClick={() => setSearchTab("zero_result")}
                    className={`h-7 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                      searchTab === "zero_result"
                        ? "bg-white text-rose-700 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <span>ไม่พบผลลัพธ์</span>
                    {searchCardMeta.zeroResultCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-rose-50 text-rose-700 text-[10px] tabular-nums">
                        {formatNumber(searchCardMeta.zeroResultCount)}
                      </span>
                    )}
                  </button>
                </div>

                {searchTab === "popular" ? (
                  searchCardMeta.popularItems.length === 0 ? (
                    <div className="py-8 flex flex-col items-center justify-center text-center gap-1.5">
                      <Search className="w-6 h-6 text-slate-300" />
                      <p className="text-xs text-slate-400">{EMPTY_STATE_TEXT}</p>
                    </div>
                  ) : (
                    <ol className="divide-y divide-slate-100">
                      {searchCardMeta.popularItems.map((item, idx) => (
                        <li
                          key={`${item.target_type}-${item.label}`}
                          className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <span className="w-5 h-5 mt-0.5 rounded-md bg-teal-50 text-teal-700 text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-slate-800 truncate" title={item.label}>
                                {item.label}
                              </p>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 text-[10px] font-medium">
                                  {formatSearchTargetTypeLabel(item.target_type)}
                                </span>
                                <span className="text-[10px] text-slate-400 truncate">
                                  ล่าสุด {formatThaiTimestamp(item.last_seen_at)}
                                </span>
                              </div>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-teal-50 border border-teal-200/80 text-[11px] font-semibold text-teal-700 tabular-nums shrink-0">
                            {formatNumber(item.count)}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )
                ) : searchCardMeta.zeroResultItems.length === 0 ? (
                  <div className="py-8 flex flex-col items-center justify-center text-center gap-1.5">
                    <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                    <p className="text-xs text-slate-500">ไม่มีคำค้นหาที่ตกหล่นในช่วงเวลานี้</p>
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {searchCardMeta.zeroResultItems.map((item) => (
                      <li
                        key={item.query}
                        className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <SearchX className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                            <p className="text-xs font-medium text-slate-800 truncate" title={item.query}>
                              {item.query}
                            </p>
                          </div>
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            ล่าสุด {formatThaiTimestamp(item.last_seen_at)}
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200/80 text-[11px] font-semibold text-rose-700 tabular-nums shrink-0">
                          {formatNumber(item.count)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* Section 4 — Device / Mode Breakdowns */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Device OS & Browser Context */}
              <div className="bg-white border border-slate-200/80 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-teal-700" />
                    <h2 className="text-sm font-semibold text-slate-900">อุปกรณ์ที่ใช้งาน</h2>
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
                    colorClass="bg-teal-600"
                  />
                </div>

                <div className="space-y-3 sm:border-l sm:border-slate-100 sm:pl-5">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-teal-700" />
                    <h2 className="text-sm font-semibold text-slate-900">ช่องทางเปิดเว็บ</h2>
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
                    colorClass="bg-emerald-600"
                  />
                </div>
              </div>

              {/* Map View Mode & Manual Step Mode */}
              <div className="bg-white border border-slate-200/80 rounded-xl p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-teal-700" />
                    <h2 className="text-sm font-semibold text-slate-900">โหมดมุมมองแผนที่</h2>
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
                    colorClass="bg-sky-600"
                  />
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                      <Footprints className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 truncate">
                        โหมดดูเส้นทางทีละขั้นตอน
                      </p>
                      <p className="text-[11px] text-slate-500">
                        ใช้เมื่อปิดสิทธิ์ GPS หรือรับสัญญาณไม่ได้
                      </p>
                    </div>
                  </div>
                  <span className="text-lg font-bold text-slate-900 tabular-nums shrink-0">
                    {formatNumber(summary.breakdowns.manual_step_modes)}
                  </span>
                </div>
              </div>
            </section>

            {/* Compact Live System Status Strip */}
            <section className="bg-white border border-slate-200/80 rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  <Activity className="w-4 h-4 text-emerald-600" />
                  สถานะแผนที่ปัจจุบัน (LIVE):
                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200/80 text-emerald-800 font-semibold">
                    {summary.system_status.live_version_name ||
                      (summary.system_status.live_version_id > 0
                        ? `v${summary.system_status.live_version_id}`
                        : "ไม่พบข้อมูล")}
                  </span>
                </span>

                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Building2 className="w-3.5 h-3.5 text-slate-400" />
                  อาคารเปิดใช้งาน{" "}
                  <span className="font-semibold text-slate-900">
                    {formatNumber(summary.system_status.active_buildings)}
                  </span>{" "}
                  แห่ง
                </span>

                {summary.system_status.disconnected_buildings > 0 ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-medium tabular-nums">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    ยังไม่เชื่อมเส้นทาง {formatNumber(summary.system_status.disconnected_buildings)} แห่ง
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    เชื่อมต่อเส้นทางครบทุกอาคาร
                  </span>
                )}

                <span className="text-[11px] text-slate-400">
                  เก็บข้อมูลย้อนหลัง {summary.retention_days} วัน
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Link
                  href="/admin"
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors"
                >
                  <Building2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>ข้อมูลตึก &amp; แผนก</span>
                </Link>
                <Link
                  href="/admin/map"
                  className="h-8 px-3 rounded-lg border border-teal-200 bg-teal-50/70 hover:bg-teal-50 text-xs font-semibold text-teal-800 inline-flex items-center gap-1.5 transition-colors"
                >
                  <Box className="w-3.5 h-3.5 text-teal-700" />
                  <span>แก้ไขแผนที่ 3D</span>
                </Link>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
