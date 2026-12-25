import type { AnalyticsRangeKey } from "../lib/analytics";

export type DashboardQuickPresetKey =
  | "yesterday"
  | "this_month"
  | "last_month"
  | "this_quarter";

export interface CustomDateRange {
  from: string;
  to: string;
  presetKey?: DashboardQuickPresetKey;
}

export interface QuickPresetOption {
  key: DashboardQuickPresetKey;
  label: string;
  from: string;
  to: string;
}

export interface CustomDateRangeValidationResult {
  valid: boolean;
  error?: string;
  dayCount?: number;
}

export const MAX_CUSTOM_RANGE_DAYS = 366;

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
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

const QUICK_PRESET_LABELS: Record<DashboardQuickPresetKey, string> = {
  yesterday: "เมื่อวาน",
  this_month: "เดือนนี้",
  last_month: "เดือนที่แล้ว",
  this_quarter: "ไตรมาสนี้",
};

const QUICK_PRESET_ORDER: DashboardQuickPresetKey[] = [
  "yesterday",
  "this_month",
  "last_month",
  "this_quarter",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatYMD(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getBangkokDateParts(now: Date = new Date()): {
  year: number;
  month: number;
  day: number;
} {
  const shifted = new Date(now.getTime() + BANGKOK_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export function getBangkokTodayYMD(now: Date = new Date()): string {
  const { year, month, day } = getBangkokDateParts(now);
  return formatYMD(year, month, day);
}

export function parseYMD(
  ymd: string
): { year: number; month: number; day: number } | null {
  if (typeof ymd !== "string") return null;
  const trimmed = ymd.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function ymdToUtcMs(parts: { year: number; month: number; day: number }): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

export function getQuickPresetLabel(preset: DashboardQuickPresetKey): string {
  return QUICK_PRESET_LABELS[preset];
}

export function getQuickPresetRange(
  preset: DashboardQuickPresetKey,
  now: Date = new Date()
): QuickPresetOption {
  const { year, month, day } = getBangkokDateParts(now);
  const today = formatYMD(year, month, day);

  switch (preset) {
    case "yesterday": {
      const prev = new Date(Date.UTC(year, month - 1, day) - MS_PER_DAY);
      const ymd = formatYMD(
        prev.getUTCFullYear(),
        prev.getUTCMonth() + 1,
        prev.getUTCDate()
      );
      return {
        key: "yesterday",
        label: QUICK_PRESET_LABELS.yesterday,
        from: ymd,
        to: ymd,
      };
    }

    case "this_month": {
      return {
        key: "this_month",
        label: QUICK_PRESET_LABELS.this_month,
        from: formatYMD(year, month, 1),
        to: today,
      };
    }

    case "last_month": {
      const prevYear = month === 1 ? year - 1 : year;
      const prevMonth = month === 1 ? 12 : month - 1;
      const lastDay = daysInMonth(prevYear, prevMonth);
      return {
        key: "last_month",
        label: QUICK_PRESET_LABELS.last_month,
        from: formatYMD(prevYear, prevMonth, 1),
        to: formatYMD(prevYear, prevMonth, lastDay),
      };
    }

    case "this_quarter": {
      const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
      return {
        key: "this_quarter",
        label: QUICK_PRESET_LABELS.this_quarter,
        from: formatYMD(year, quarterStartMonth, 1),
        to: today,
      };
    }
  }
}

export function getAllQuickPresets(now: Date = new Date()): QuickPresetOption[] {
  return QUICK_PRESET_ORDER.map((key) => getQuickPresetRange(key, now));
}

export function validateCustomDateRange(
  from: string,
  to: string,
  now: Date = new Date()
): CustomDateRangeValidationResult {
  const fromTrimmed = typeof from === "string" ? from.trim() : "";
  const toTrimmed = typeof to === "string" ? to.trim() : "";

  if (!fromTrimmed || !toTrimmed) {
    return { valid: false, error: "กรุณาเลือกวันเริ่มต้นและวันสิ้นสุด" };
  }

  const fromParts = parseYMD(fromTrimmed);
  if (!fromParts) {
    return { valid: false, error: "รูปแบบวันเริ่มต้นไม่ถูกต้อง" };
  }
  const toParts = parseYMD(toTrimmed);
  if (!toParts) {
    return { valid: false, error: "รูปแบบวันสิ้นสุดไม่ถูกต้อง" };
  }

  const fromMs = ymdToUtcMs(fromParts);
  const toMs = ymdToUtcMs(toParts);
  if (fromMs > toMs) {
    return { valid: false, error: "วันเริ่มต้นต้องไม่มากกว่าวันสิ้นสุด" };
  }

  const todayParts = getBangkokDateParts(now);
  const todayMs = ymdToUtcMs(todayParts);
  if (toMs > todayMs || fromMs > todayMs) {
    return { valid: false, error: "ไม่สามารถเลือกวันที่ในอนาคตได้" };
  }

  const dayCount = Math.round((toMs - fromMs) / MS_PER_DAY) + 1;
  if (dayCount > MAX_CUSTOM_RANGE_DAYS) {
    return {
      valid: false,
      error: `ช่วงวันที่เลือกต้องไม่เกิน ${MAX_CUSTOM_RANGE_DAYS} วัน`,
    };
  }

  return { valid: true, dayCount };
}

function toThaiShortYear(ceYear: number): string {
  return String((ceYear + 543) % 100).padStart(2, "0");
}

export function formatThaiDateRangeBadge(
  from: string,
  to: string,
  presetKey?: DashboardQuickPresetKey
): string {
  if (presetKey) {
    return QUICK_PRESET_LABELS[presetKey];
  }
  const fromParts = parseYMD(from);
  const toParts = parseYMD(to);
  if (!fromParts || !toParts) {
    return "กำหนดเอง";
  }

  const fromMonth = THAI_SHORT_MONTHS[fromParts.month - 1];
  const toMonth = THAI_SHORT_MONTHS[toParts.month - 1];
  const fromYearShort = toThaiShortYear(fromParts.year);
  const toYearShort = toThaiShortYear(toParts.year);

  if (
    fromParts.year === toParts.year &&
    fromParts.month === toParts.month &&
    fromParts.day === toParts.day
  ) {
    return `${fromParts.day} ${fromMonth} ${fromYearShort}`;
  }

  if (fromParts.year === toParts.year && fromParts.month === toParts.month) {
    return `${fromParts.day}–${toParts.day} ${toMonth} ${toYearShort}`;
  }

  if (fromParts.year === toParts.year) {
    return `${fromParts.day} ${fromMonth} – ${toParts.day} ${toMonth} ${toYearShort}`;
  }

  return `${fromParts.day} ${fromMonth} ${fromYearShort} – ${toParts.day} ${toMonth} ${toYearShort}`;
}

export function buildAnalyticsQueryParams(
  range: AnalyticsRangeKey,
  customRange?: { from: string; to: string } | null
): Record<string, string> {
  if (range === "custom" && customRange?.from && customRange?.to) {
    return {
      range: "custom",
      from: customRange.from,
      to: customRange.to,
    };
  }
  return { range: range === "custom" ? "7d" : range };
}

export function buildAnalyticsCsvFilename(
  range: AnalyticsRangeKey,
  customRange?: { from: string; to: string } | null,
  now: Date = new Date()
): string {
  if (range === "custom" && customRange?.from && customRange?.to) {
    return `analytics_${customRange.from}_to_${customRange.to}.csv`;
  }
  const todayStamp = getBangkokTodayYMD(now).replaceAll("-", "");
  const safeRange = range === "custom" ? "7d" : range;
  return `hospital-nav-analytics-${safeRange}-${todayStamp}.csv`;
}

/**
 * Computes non-overlapping X-axis tick indices for the daily trend chart so labels
 * remain readable for 7-day, 30-day, quarterly (90-day), or custom spans.
 */
export function getChartXAxisLabelIndices(
  totalPoints: number,
  maxLabels = 7
): Set<number> {
  const result = new Set<number>();
  if (totalPoints <= 0) return result;
  if (totalPoints <= maxLabels) {
    for (let i = 0; i < totalPoints; i++) result.add(i);
    return result;
  }

  const lastIdx = totalPoints - 1;
  const step =
    totalPoints <= 14
      ? 2
      : totalPoints <= 31
        ? 5
        : Math.ceil(lastIdx / Math.max(1, maxLabels - 2));

  result.add(0);
  const minGapBeforeLast = Math.max(1, Math.ceil(step * 0.6));
  for (let i = step; i < lastIdx; i += step) {
    if (lastIdx - i >= minGapBeforeLast) {
      result.add(i);
    }
  }
  result.add(lastIdx);
  return result;
}
