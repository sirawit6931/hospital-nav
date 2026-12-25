/**
 * Pure helper utilities for the PDPA-Safe User Feedback & Issue Reporting feature.
 * Kept free of React, DOM, and Next.js imports so `npm test` (node --test)
 * can import and verify them directly.
 */

export const FEEDBACK_CATEGORIES = [
  "map_data",
  "navigation",
  "bug",
  "suggestion",
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_STATUSES = [
  "new",
  "in_progress",
  "resolved",
] as const;

export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export type FeedbackLang = "th" | "en";

export const FEEDBACK_MIN_MESSAGE_LENGTH = 5;
export const FEEDBACK_MAX_MESSAGE_LENGTH = 1000;
export const FEEDBACK_MAX_ADMIN_NOTE_LENGTH = 500;
export const FEEDBACK_MAX_BUILDING_NAME_LENGTH = 200;

export interface FeedbackCategoryMeta {
  value: FeedbackCategory;
  labelTh: string;
  labelEn: string;
  shortLabelTh: string;
  descriptionTh: string;
  descriptionEn: string;
}

export const FEEDBACK_CATEGORY_META: Record<
  FeedbackCategory,
  FeedbackCategoryMeta
> = {
  map_data: {
    value: "map_data",
    labelTh: "ข้อมูลอาคาร / แผนกไม่ตรง",
    labelEn: "Building / Dept Info",
    shortLabelTh: "ข้อมูลอาคาร/แผนก",
    descriptionTh: "ชื่อตึก แผนก ชั้น หรือเวลาทำการไม่ถูกต้อง",
    descriptionEn: "Incorrect building, clinic, floor, or hours",
  },
  navigation: {
    value: "navigation",
    labelTh: "เส้นทางนำทางผิดพลาด",
    labelEn: "Navigation Issue",
    shortLabelTh: "เส้นทางนำทาง",
    descriptionTh: "ทางเดินปิด ชี้ตำแหน่งคลาดเคลื่อน หรือเส้นทางอ้อม",
    descriptionEn: "Blocked walkway, wrong turn, or inaccurate route",
  },
  bug: {
    value: "bug",
    labelTh: "แจ้งปัญหาการใช้งานระบบ",
    labelEn: "App / Bug Report",
    shortLabelTh: "ปัญหาการใช้งาน",
    descriptionTh: "หน้าจอค้าง กดไม่ติด หรือแสดงผลผิดปกติ",
    descriptionEn: "Display glitch, button issue, or loading error",
  },
  suggestion: {
    value: "suggestion",
    labelTh: "ข้อเสนอแนะเพิ่มเติม",
    labelEn: "General Suggestion",
    shortLabelTh: "ข้อเสนอแนะ",
    descriptionTh: "ไอเดียปรับปรุงหรือคำชมเชยเพื่อพัฒนาระบบ",
    descriptionEn: "Ideas or compliments to improve wayfinding",
  },
};

export interface FeedbackStatusMeta {
  value: FeedbackStatus;
  labelTh: string;
  labelEn: string;
}

export const FEEDBACK_STATUS_META: Record<FeedbackStatus, FeedbackStatusMeta> =
  {
    new: {
      value: "new",
      labelTh: "รอตรวจสอบ",
      labelEn: "New",
    },
    in_progress: {
      value: "in_progress",
      labelTh: "กำลังดำเนินการ",
      labelEn: "In Progress",
    },
    resolved: {
      value: "resolved",
      labelTh: "แก้ไขแล้ว",
      labelEn: "Resolved",
    },
  };

export function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return (
    typeof value === "string" &&
    (FEEDBACK_CATEGORIES as readonly string[]).includes(value)
  );
}

export function isFeedbackStatus(value: unknown): value is FeedbackStatus {
  return (
    typeof value === "string" &&
    (FEEDBACK_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * Counts Unicode code points (matching Go `utf8.RuneCountInString`).
 */
export function countUnicodeChars(text: string): number {
  if (typeof text !== "string" || text.length === 0) return 0;
  return Array.from(text).length;
}

export interface FeedbackFormValidationInput {
  message: string;
}

export interface FeedbackFormValidationErrors {
  message?: string;
}

export interface FeedbackFormValidationResult {
  valid: boolean;
  errors: FeedbackFormValidationErrors;
  trimmedMessage: string;
  messageLength: number;
}

export function validateFeedbackForm(
  input: FeedbackFormValidationInput,
  lang: FeedbackLang = "th"
): FeedbackFormValidationResult {
  const isEn = lang === "en";
  const errors: FeedbackFormValidationErrors = {};

  const trimmedMessage =
    typeof input.message === "string" ? input.message.trim() : "";
  const messageLength = countUnicodeChars(trimmedMessage);

  if (messageLength < FEEDBACK_MIN_MESSAGE_LENGTH) {
    errors.message = isEn
      ? `Please enter at least ${FEEDBACK_MIN_MESSAGE_LENGTH} characters.`
      : `กรุณากรอกรายละเอียดอย่างน้อย ${FEEDBACK_MIN_MESSAGE_LENGTH} ตัวอักษร`;
  } else if (messageLength > FEEDBACK_MAX_MESSAGE_LENGTH) {
    errors.message = isEn
      ? `Please keep details within ${FEEDBACK_MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters.`
      : `รายละเอียดต้องไม่เกิน ${FEEDBACK_MAX_MESSAGE_LENGTH.toLocaleString("th-TH")} ตัวอักษร`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    trimmedMessage,
    messageLength,
  };
}

export function validateAdminNote(note: string): string | null {
  const trimmed = typeof note === "string" ? note.trim() : "";
  if (countUnicodeChars(trimmed) > FEEDBACK_MAX_ADMIN_NOTE_LENGTH) {
    return `หมายเหตุผู้ดูแลระบบต้องไม่เกิน ${FEEDBACK_MAX_ADMIN_NOTE_LENGTH} ตัวอักษร`;
  }
  return null;
}

export function getFeedbackRateLimitMessage(lang: FeedbackLang = "th"): string {
  return lang === "en"
    ? "You have submitted feedback too frequently. Please wait a few minutes and try again."
    : "คุณส่งข้อเสนอแนะถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง";
}

export function getFeedbackCategoryLabel(
  category: string,
  lang: FeedbackLang = "th"
): string {
  if (isFeedbackCategory(category)) {
    return lang === "en"
      ? FEEDBACK_CATEGORY_META[category].labelEn
      : FEEDBACK_CATEGORY_META[category].labelTh;
  }
  return category || "-";
}

export function getFeedbackStatusLabel(
  status: string,
  lang: FeedbackLang = "th"
): string {
  if (isFeedbackStatus(status)) {
    return lang === "en"
      ? FEEDBACK_STATUS_META[status].labelEn
      : FEEDBACK_STATUS_META[status].labelTh;
  }
  return status || "-";
}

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

/**
 * Formats an ISO timestamp into Thai Buddhist Era format in Asia/Bangkok timezone,
 * e.g. `24 ธ.ค. 2569 15:40 น.`.
 */
export function formatFeedbackThaiDateTime(iso: string): string {
  if (!iso || typeof iso !== "string") return "-";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;

  // Convert UTC epoch to Asia/Bangkok (+07:00) deterministically without locale variance
  const bangkokMs = dt.getTime() + 7 * 60 * 60 * 1000;
  const bkk = new Date(bangkokMs);
  const day = bkk.getUTCDate();
  const monthIdx = bkk.getUTCMonth();
  const yearBE = bkk.getUTCFullYear() + 543;
  const hh = String(bkk.getUTCHours()).padStart(2, "0");
  const mm = String(bkk.getUTCMinutes()).padStart(2, "0");
  return `${day} ${THAI_SHORT_MONTHS[monthIdx]} ${yearBE} ${hh}:${mm} น.`;
}

export function formatAverageRating(
  avgRating: number | null | undefined,
  ratedCount: number
): string {
  if (
    ratedCount <= 0 ||
    typeof avgRating !== "number" ||
    !Number.isFinite(avgRating)
  ) {
    return "-";
  }
  return `${avgRating.toFixed(1)} / 5`;
}

export interface FeedbackSummaryCounters {
  total: number;
  new_count: number;
  in_progress_count: number;
  resolved_count: number;
  avg_rating: number | null;
  rated_count: number;
}

/**
 * Pure helper to adjust summary counters when an item's status changes
 * (used for immediate UI consistency alongside server re-sync).
 */
export function applyFeedbackStatusTransition(
  summary: FeedbackSummaryCounters,
  prevStatus: FeedbackStatus,
  nextStatus: FeedbackStatus
): FeedbackSummaryCounters {
  if (prevStatus === nextStatus) return summary;
  const next = { ...summary };
  const dec = (s: FeedbackStatus) => {
    if (s === "new") next.new_count = Math.max(0, next.new_count - 1);
    else if (s === "in_progress")
      next.in_progress_count = Math.max(0, next.in_progress_count - 1);
    else if (s === "resolved")
      next.resolved_count = Math.max(0, next.resolved_count - 1);
  };
  const inc = (s: FeedbackStatus) => {
    if (s === "new") next.new_count += 1;
    else if (s === "in_progress") next.in_progress_count += 1;
    else if (s === "resolved") next.resolved_count += 1;
  };
  dec(prevStatus);
  inc(nextStatus);
  return next;
}

export const ADMIN_FEEDBACK_LAST_SEEN_ID_KEY =
  "sakon_admin_feedback_last_seen_id_v1";
export const ADMIN_FEEDBACK_CHECKED_EVENT = "admin-feedback-checked";

export function parseLastSeenFeedbackId(raw: string | null | undefined): number {
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Returns true when the sidebar `ข้อเสนอแนะ` red dot should be shown:
 * there is at least one `"new"` feedback item whose ID is newer than the
 * latest ID the admin has already viewed on `/admin/feedback`.
 */
export function hasUnseenNewFeedback(
  latestNewId: number,
  newCount: number,
  lastSeenId: number
): boolean {
  if (!Number.isFinite(newCount) || newCount <= 0) return false;
  if (!Number.isFinite(latestNewId) || latestNewId <= 0) return false;
  const safeSeen = Number.isFinite(lastSeenId) && lastSeenId > 0 ? lastSeenId : 0;
  return latestNewId > safeSeen;
}

export function computeNextLastSeenFeedbackId(
  currentLastSeenId: number,
  latestNewId: number
): number {
  const safeCurrent =
    Number.isFinite(currentLastSeenId) && currentLastSeenId > 0
      ? currentLastSeenId
      : 0;
  const safeLatest =
    Number.isFinite(latestNewId) && latestNewId > 0 ? latestNewId : 0;
  return Math.max(safeCurrent, safeLatest);
}
