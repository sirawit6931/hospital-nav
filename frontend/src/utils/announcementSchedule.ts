export type AnnouncementDurationPreset = "24h" | "3d" | "7d" | "30d" | "custom";

export type AnnouncementScheduleMode = "always" | "scheduled";

export interface DurationPresetOption {
  id: Exclude<AnnouncementDurationPreset, "custom">;
  label: string;
  hours: number;
}

export const DURATION_PRESET_OPTIONS: readonly DurationPresetOption[] = [
  { id: "24h", label: "24 ชม.", hours: 24 },
  { id: "3d", label: "3 วัน", hours: 72 },
  { id: "7d", label: "7 วัน", hours: 168 },
  { id: "30d", label: "30 วัน", hours: 720 },
] as const;

const PRESET_HOURS_MAP: Record<
  Exclude<AnnouncementDurationPreset, "custom">,
  number
> = {
  "24h": 24,
  "3d": 72,
  "7d": 168,
  "30d": 720,
};

const PRESET_LABEL_MAP: Record<
  Exclude<AnnouncementDurationPreset, "custom">,
  string
> = {
  "24h": "24 ชม.",
  "3d": "3 วัน",
  "7d": "7 วัน",
  "30d": "30 วัน",
};

const PRESET_TOLERANCE_MS = 5 * 60_000;

const THAI_SHORT_WEEKDAYS = [
  "อา.",
  "จ.",
  "อ.",
  "พ.",
  "พฤ.",
  "ศ.",
  "ส.",
] as const;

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

const LOCAL_DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function pad2(num: number): string {
  return String(num).padStart(2, "0");
}

/**
 * Parses either a `<input type="datetime-local">` value (`YYYY-MM-DDTHH:mm`)
 * using local date components directly (avoiding timezone drift across environments),
 * or a standard ISO timestamp / Date instance.
 */
export function parseLocalDateTimeInput(
  value: string | Date | null | undefined
): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }

  const trimmed = value.trim();
  if (!trimmed) return null;

  const localMatch = LOCAL_DATETIME_PATTERN.exec(trimmed);
  if (localMatch) {
    const year = Number(localMatch[1]);
    const month = Number(localMatch[2]);
    const day = Number(localMatch[3]);
    const hour = Number(localMatch[4]);
    const minute = Number(localMatch[5]);
    const second = localMatch[6] ? Number(localMatch[6]) : 0;

    const constructed = new Date(year, month - 1, day, hour, minute, second, 0);
    if (
      Number.isNaN(constructed.getTime()) ||
      constructed.getFullYear() !== year ||
      constructed.getMonth() !== month - 1 ||
      constructed.getDate() !== day ||
      constructed.getHours() !== hour ||
      constructed.getMinutes() !== minute
    ) {
      return null;
    }
    return constructed;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Formats a Date or timestamp string into local `YYYY-MM-DDTHH:mm`
 * suitable for `<input type="datetime-local">`.
 */
export function toDateTimeLocalValue(
  value: string | Date | null | undefined
): string {
  const date = parseLocalDateTimeInput(value);
  if (!date) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate()
  )}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Computes the exact expiry Date for a given quick-duration preset,
 * relative to `baseDate` (e.g. `starts_at` if specified, otherwise `now`).
 */
export function computeExpiryFromPreset(
  preset: Exclude<AnnouncementDurationPreset, "custom">,
  baseDate?: Date
): Date {
  const hours = PRESET_HOURS_MAP[preset];
  const baseMs =
    baseDate && !Number.isNaN(baseDate.getTime())
      ? baseDate.getTime()
      : Date.now();
  return new Date(baseMs + hours * 3600_000);
}

/**
 * Detects whether an existing announcement's start/expiry timestamps match
 * one of the quick-duration presets (`24h`, `3d`, `7d`, `30d`) within a small tolerance.
 * Returns `"custom"` when no preset matches or inputs are missing/invalid.
 */
export function detectMatchingDurationPreset(
  startsAtIso: string | null,
  expiresAtIso: string | null,
  now?: Date
): AnnouncementDurationPreset {
  const expDate = parseLocalDateTimeInput(expiresAtIso);
  if (!expDate) return "custom";

  const startDate = parseLocalDateTimeInput(startsAtIso);
  const baseDate =
    startDate ??
    (now && !Number.isNaN(now.getTime()) ? now : new Date());

  const diffMs = expDate.getTime() - baseDate.getTime();
  if (diffMs <= 0) return "custom";

  for (const option of DURATION_PRESET_OPTIONS) {
    const targetMs = option.hours * 3600_000;
    if (Math.abs(diffMs - targetMs) <= PRESET_TOLERANCE_MS) {
      return option.id;
    }
  }

  return "custom";
}

/**
 * Returns true when in `"scheduled"` mode and both `startsAt` and `expiresAt`
 * are specified with `expiresAt <= startsAt`.
 */
export function isScheduleRangeInvalid(
  mode: AnnouncementScheduleMode,
  startsAt: string,
  expiresAt: string
): boolean {
  if (mode !== "scheduled") return false;
  const startDate = parseLocalDateTimeInput(startsAt);
  const expDate = parseLocalDateTimeInput(expiresAt);
  if (!startDate || !expDate) return false;
  return expDate.getTime() <= startDate.getTime();
}

/**
 * Formats a Date into a crisp Thai Buddhist-era string without relying on OS ICU locales.
 * Example: `"ศ. 22 ม.ค. 2570 เวลา 10:55 น."`
 */
export function formatThaiBuddhistDateTime(date: Date): string {
  const weekday = THAI_SHORT_WEEKDAYS[date.getDay()];
  const day = date.getDate();
  const month = THAI_SHORT_MONTHS[date.getMonth()];
  const buddhistYear = date.getFullYear() + 543;
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  return `${weekday} ${day} ${month} ${buddhistYear} เวลา ${hours}:${minutes} น.`;
}

/**
 * Produces a human-readable Thai Buddhist-era summary of the announcement schedule.
 */
export function formatThaiAnnouncementScheduleSummary(
  mode: AnnouncementScheduleMode,
  startsAt: string,
  expiresAt: string,
  preset: AnnouncementDurationPreset
): string {
  if (mode === "always") {
    return "แสดงตลอดจนกว่าจะปิดหรือลบประกาศ";
  }

  const expDate = parseLocalDateTimeInput(expiresAt);
  if (!expDate) {
    return "กรุณาระบุวันและเวลาหมดอายุ";
  }

  const startDate = parseLocalDateTimeInput(startsAt);
  if (startDate && expDate.getTime() <= startDate.getTime()) {
    return "เวลาหมดอายุต้องอยู่หลังเวลาเริ่มแสดง";
  }

  const presetSuffix =
    preset === "custom" ? " (กำหนดเอง)" : ` (${PRESET_LABEL_MAP[preset]})`;

  if (startDate) {
    return `เริ่ม ${formatThaiBuddhistDateTime(
      startDate
    )} ถึง ${formatThaiBuddhistDateTime(expDate)}${presetSuffix}`;
  }

  return `แสดงทันที จนถึง ${formatThaiBuddhistDateTime(expDate)}${presetSuffix}`;
}
