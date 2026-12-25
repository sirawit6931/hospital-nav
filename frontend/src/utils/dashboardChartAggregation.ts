import type { AnalyticsDailyPoint } from "../lib/analytics";
import { parseYMD } from "./dashboardDateRange";

export type ChartGranularity = "daily" | "weekly" | "monthly";

export interface AggregatedTrendPoint {
  key: string;
  xLabel: string;
  tooltipLabel: string;
  page_views: number;
  nav_starts: number;
  nav_sim_starts: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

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
] as const;

interface UtcDateParts {
  year: number;
  month: number;
  day: number;
}

interface SeriesTotals {
  page_views: number;
  nav_starts: number;
  nav_sim_starts: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatYMD(parts: UtcDateParts): string {
  return `${String(parts.year).padStart(4, "0")}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function getUtcDateParts(utcMs: number): UtcDateParts {
  const dt = new Date(utcMs);
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

function toThaiShortYear(ceYear: number): string {
  return String((ceYear + 543) % 100).padStart(2, "0");
}

function toThaiFullYear(ceYear: number): string {
  return String(ceYear + 543);
}

function safeMetricValue(value: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function formatDailyXLabel(parts: UtcDateParts): string {
  return `${parts.day} ${THAI_SHORT_MONTHS[parts.month - 1]}`;
}

function formatDailyTooltipLabel(parts: UtcDateParts): string {
  return `${parts.day} ${THAI_SHORT_MONTHS[parts.month - 1]} ${toThaiFullYear(parts.year)}`;
}

function formatWeeklyXLabel(start: UtcDateParts, end: UtcDateParts): string {
  const startMonth = THAI_SHORT_MONTHS[start.month - 1];
  const endMonth = THAI_SHORT_MONTHS[end.month - 1];
  if (start.year === end.year && start.month === end.month) {
    return `${start.day}–${end.day} ${endMonth}`;
  }
  return `${start.day} ${startMonth}–${end.day} ${endMonth}`;
}

function formatWeeklyTooltipLabel(start: UtcDateParts, end: UtcDateParts): string {
  const startMonth = THAI_SHORT_MONTHS[start.month - 1];
  const endMonth = THAI_SHORT_MONTHS[end.month - 1];
  const startYear = toThaiShortYear(start.year);
  const endYear = toThaiShortYear(end.year);

  if (start.year === end.year && start.month === end.month) {
    return `${start.day}–${end.day} ${endMonth} ${endYear}`;
  }
  if (start.year === end.year) {
    return `${start.day} ${startMonth}–${end.day} ${endMonth} ${endYear}`;
  }
  return `${start.day} ${startMonth} ${startYear}–${end.day} ${endMonth} ${endYear}`;
}

function formatMonthlyXLabel(year: number, month: number): string {
  return `${THAI_SHORT_MONTHS[month - 1]} ${toThaiShortYear(year)}`;
}

function formatMonthlyTooltipLabel(year: number, month: number): string {
  return `${THAI_SHORT_MONTHS[month - 1]} ${toThaiFullYear(year)}`;
}

/**
 * Aggregates daily analytics trend points into daily, ISO weekly (Monday–Sunday),
 * or monthly (YYYY-MM) buckets with zero-filled gaps and Thai calendar labels.
 */
export function aggregateDailyTrend(
  data: readonly AnalyticsDailyPoint[],
  granularity: ChartGranularity
): AggregatedTrendPoint[] {
  if (!Array.isArray(data) || data.length === 0) {
    return [];
  }

  // Normalize, filter invalid dates, and combine duplicate dates without mutating input
  const dailyMap = new Map<number, { parts: UtcDateParts; totals: SeriesTotals }>();
  for (const item of data) {
    if (!item || typeof item.date !== "string") continue;
    const parts = parseYMD(item.date);
    if (!parts) continue;
    const utcMs = Date.UTC(parts.year, parts.month - 1, parts.day);
    const existing = dailyMap.get(utcMs);
    if (existing) {
      existing.totals.page_views += safeMetricValue(item.page_views);
      existing.totals.nav_starts += safeMetricValue(item.nav_starts);
      existing.totals.nav_sim_starts += safeMetricValue(item.nav_sim_starts);
    } else {
      dailyMap.set(utcMs, {
        parts,
        totals: {
          page_views: safeMetricValue(item.page_views),
          nav_starts: safeMetricValue(item.nav_starts),
          nav_sim_starts: safeMetricValue(item.nav_sim_starts),
        },
      });
    }
  }

  if (dailyMap.size === 0) {
    return [];
  }

  const sortedUtcMs = Array.from(dailyMap.keys()).sort((a, b) => a - b);

  if (granularity === "daily") {
    return sortedUtcMs.map((utcMs) => {
      const entry = dailyMap.get(utcMs)!;
      return {
        key: formatYMD(entry.parts),
        xLabel: formatDailyXLabel(entry.parts),
        tooltipLabel: formatDailyTooltipLabel(entry.parts),
        page_views: entry.totals.page_views,
        nav_starts: entry.totals.nav_starts,
        nav_sim_starts: entry.totals.nav_sim_starts,
      };
    });
  }

  if (granularity === "weekly") {
    const weeklyMap = new Map<number, SeriesTotals>();
    let minMondayMs = Number.POSITIVE_INFINITY;
    let maxMondayMs = Number.NEGATIVE_INFINITY;

    for (const utcMs of sortedUtcMs) {
      const entry = dailyMap.get(utcMs)!;
      const dow = new Date(utcMs).getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
      const offsetToMonday = dow === 0 ? 6 : dow - 1;
      const mondayMs = utcMs - offsetToMonday * MS_PER_DAY;

      if (mondayMs < minMondayMs) minMondayMs = mondayMs;
      if (mondayMs > maxMondayMs) maxMondayMs = mondayMs;

      const bucket = weeklyMap.get(mondayMs);
      if (bucket) {
        bucket.page_views += entry.totals.page_views;
        bucket.nav_starts += entry.totals.nav_starts;
        bucket.nav_sim_starts += entry.totals.nav_sim_starts;
      } else {
        weeklyMap.set(mondayMs, {
          page_views: entry.totals.page_views,
          nav_starts: entry.totals.nav_starts,
          nav_sim_starts: entry.totals.nav_sim_starts,
        });
      }
    }

    const result: AggregatedTrendPoint[] = [];
    for (let mondayMs = minMondayMs; mondayMs <= maxMondayMs; mondayMs += 7 * MS_PER_DAY) {
      const startParts = getUtcDateParts(mondayMs);
      const endParts = getUtcDateParts(mondayMs + 6 * MS_PER_DAY);
      const bucket = weeklyMap.get(mondayMs);
      result.push({
        key: formatYMD(startParts),
        xLabel: formatWeeklyXLabel(startParts, endParts),
        tooltipLabel: formatWeeklyTooltipLabel(startParts, endParts),
        page_views: bucket?.page_views ?? 0,
        nav_starts: bucket?.nav_starts ?? 0,
        nav_sim_starts: bucket?.nav_sim_starts ?? 0,
      });
    }
    return result;
  }

  // granularity === "monthly"
  const monthlyMap = new Map<number, SeriesTotals>();
  let minMonthIdx = Number.POSITIVE_INFINITY;
  let maxMonthIdx = Number.NEGATIVE_INFINITY;

  for (const utcMs of sortedUtcMs) {
    const entry = dailyMap.get(utcMs)!;
    const monthIdx = entry.parts.year * 12 + (entry.parts.month - 1);

    if (monthIdx < minMonthIdx) minMonthIdx = monthIdx;
    if (monthIdx > maxMonthIdx) maxMonthIdx = monthIdx;

    const bucket = monthlyMap.get(monthIdx);
    if (bucket) {
      bucket.page_views += entry.totals.page_views;
      bucket.nav_starts += entry.totals.nav_starts;
      bucket.nav_sim_starts += entry.totals.nav_sim_starts;
    } else {
      monthlyMap.set(monthIdx, {
        page_views: entry.totals.page_views,
        nav_starts: entry.totals.nav_starts,
        nav_sim_starts: entry.totals.nav_sim_starts,
      });
    }
  }

  const result: AggregatedTrendPoint[] = [];
  for (let monthIdx = minMonthIdx; monthIdx <= maxMonthIdx; monthIdx++) {
    const year = Math.floor(monthIdx / 12);
    const month = (monthIdx % 12) + 1;
    const bucket = monthlyMap.get(monthIdx);
    result.push({
      key: `${String(year).padStart(4, "0")}-${pad2(month)}`,
      xLabel: formatMonthlyXLabel(year, month),
      tooltipLabel: formatMonthlyTooltipLabel(year, month),
      page_views: bucket?.page_views ?? 0,
      nav_starts: bucket?.nav_starts ?? 0,
      nav_sim_starts: bucket?.nav_sim_starts ?? 0,
    });
  }
  return result;
}
