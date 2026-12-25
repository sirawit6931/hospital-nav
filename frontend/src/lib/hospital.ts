import type { Category, MapNode, RouteResponse } from "./api";

// Real Sakon Nakhon Hospital campus center (OSM way/494975554, Charoen Muang Rd.)
export const HOSPITAL_CENTER: [number, number] = [17.1633, 104.1580];
export const HOSPITAL_DEFAULT_ZOOM = 16.5;
/** Standard hospital walking speed (matches Backend route.go Phase 2B). */
export const DEFAULT_WALKING_SPEED_M_PER_MIN = 65;

export const ESRI_SATELLITE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const ESRI_SATELLITE_ATTRIBUTION =
  "Tiles &copy; Esri &mdash; Esri, Maxar, Earthstar Geographics";

export const OSM_STREET_URL =
  "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_STREET_ATTRIBUTION =
  "&copy; OpenStreetMap contributors";

export type FilterCategoryId = string;

export interface FilterChipOption {
  id: FilterCategoryId;
  label: string;
  colorHex?: string;
}

export const FILTER_CHIPS: FilterChipOption[] = [
  { id: "all", label: "ทั้งหมด" },
  { id: "er_opd", label: "ฉุกเฉิน / OPD" },
  { id: "specialty", label: "ตึก 8 ชั้น / เฉพาะทาง" },
  { id: "diagnostic", label: "ตรวจ / รังสี / กายภาพ" },
  { id: "maternal_child", label: "เด็ก / สูติฯ" },
];

export type BuildingStatusPresetKey = "open" | "open_24h" | "maintenance" | "custom";
export type BuildingStatusTone = "emerald" | "rose" | "amber" | "slate";

export interface ResolvedBuildingStatus {
  label: string;
  labelEn: string;
  presetKey: BuildingStatusPresetKey;
  tone: BuildingStatusTone;
  colorHex: string;
  hasCustomColor: boolean;
  dotCls: string;
  badgeCls: string;
  dotStyle: { backgroundColor: string };
  badgeStyle: {
    backgroundColor: string;
    borderColor: string;
    color: string;
  };
  isCustom: boolean;
}

export const BUILDING_STATUS_PRESETS: {
  key: Exclude<BuildingStatusPresetKey, "custom">;
  label: string;
  labelEn: string;
  colorHex: string;
  dotCls: string;
}[] = [
  {
    key: "open",
    label: "เปิดบริการปกติ",
    labelEn: "Open",
    colorHex: "#10b981",
    dotCls: "bg-emerald-500",
  },
  {
    key: "open_24h",
    label: "เปิด 24 ชั่วโมง",
    labelEn: "Open 24 Hours",
    colorHex: "#e11d48",
    dotCls: "bg-rose-500",
  },
  {
    key: "maintenance",
    label: "ปิดปรับปรุง",
    labelEn: "Under Maintenance",
    colorHex: "#f59e0b",
    dotCls: "bg-amber-500",
  },
];

export const BUILDING_STATUS_COLOR_SWATCHES: {
  name: string;
  hex: string;
}[] = [
  { name: "Emerald", hex: "#10b981" },
  { name: "Rose", hex: "#e11d48" },
  { name: "Amber", hex: "#f59e0b" },
  { name: "Sky", hex: "#0284c7" },
  { name: "Violet", hex: "#7c3aed" },
  { name: "Slate", hex: "#64748b" },
];

const STATUS_HEX_REGEX = /^#[0-9a-fA-F]{6}$/;

export function normalizeStatusHexColor(raw?: string | null): string {
  const trimmed = (raw ?? "").trim();
  if (!STATUS_HEX_REGEX.test(trimmed)) return "";
  return trimmed.toLowerCase();
}

/**
 * Normalizes a building `service_status` into the canonical API enum value
 * (`open`, `open_24h`, `maintenance`) matching backend `normalizeServiceStatus`,
 * while preserving custom freeform labels trimmed to 120 Unicode code points.
 */
export function normalizeServiceStatusForApi(raw?: string | null): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "open";
  const lower = trimmed.toLowerCase();
  if (lower === "open" || lower === "normal" || trimmed === "เปิดบริการปกติ") {
    return "open";
  }
  if (lower === "open_24h" || lower === "24h" || trimmed === "เปิด 24 ชั่วโมง") {
    return "open_24h";
  }
  if (lower === "maintenance" || trimmed === "ปิดปรับปรุง") {
    return "maintenance";
  }
  const chars = Array.from(trimmed);
  if (chars.length > 120) {
    return chars.slice(0, 120).join("");
  }
  return trimmed;
}

function buildStatusColorTokens(hex: string): {
  dotStyle: { backgroundColor: string };
  badgeStyle: { backgroundColor: string; borderColor: string; color: string };
} {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

  // Keep bright shades (yellow/lime/cyan) crisp & legible on soft tinted backgrounds
  let textColor = "#1e293b";
  if (luminance <= 0.42) {
    textColor = hex;
  } else if (luminance <= 0.62) {
    const dr = Math.round(r * 0.58);
    const dg = Math.round(g * 0.58);
    const db = Math.round(b * 0.58);
    textColor = `rgb(${dr}, ${dg}, ${db})`;
  }

  return {
    dotStyle: { backgroundColor: hex },
    badgeStyle: {
      backgroundColor: `rgba(${r}, ${g}, ${b}, 0.10)`,
      borderColor: `rgba(${r}, ${g}, ${b}, 0.24)`,
      color: textColor,
    },
  };
}

/**
 * Single source of truth for resolving building service_status + optional explicit status_color.
 * When a valid custom HEX `rawColor` is provided, it ALWAYS overrides keyword-based color inference.
 */
export function resolveBuildingStatus(
  rawStatus?: string | null,
  rawColor?: string | null
): ResolvedBuildingStatus {
  const trimmed = (rawStatus ?? "").trim();
  const explicitHex = normalizeStatusHexColor(rawColor);

  let label = trimmed;
  let labelEn = trimmed;
  let presetKey: BuildingStatusPresetKey = "custom";
  let tone: BuildingStatusTone = "slate";
  let inferredHex = "#64748b";
  let dotCls = "bg-slate-500";
  let badgeCls = "text-slate-700 bg-slate-100 border-slate-200";
  let isCustom = true;

  const lowerTrimmed = trimmed.toLowerCase();

  if (!trimmed || lowerTrimmed === "open" || lowerTrimmed === "normal" || trimmed === "เปิดบริการปกติ") {
    label = "เปิดบริการปกติ";
    labelEn = "Open";
    presetKey = "open";
    tone = "emerald";
    inferredHex = "#10b981";
    dotCls = "bg-emerald-500";
    badgeCls = "text-[#047857] bg-emerald-50 border-emerald-200";
    isCustom = false;
  } else if (lowerTrimmed === "open_24h" || lowerTrimmed === "24h" || trimmed === "เปิด 24 ชั่วโมง") {
    label = "เปิด 24 ชั่วโมง";
    labelEn = "Open 24 Hours";
    presetKey = "open_24h";
    tone = "rose";
    inferredHex = "#e11d48";
    dotCls = "bg-rose-500";
    badgeCls = "text-[#BE123C] bg-rose-50 border-rose-200";
    isCustom = false;
  } else if (lowerTrimmed === "maintenance" || trimmed === "ปิดปรับปรุง") {
    label = "ปิดปรับปรุง";
    labelEn = "Under Maintenance";
    presetKey = "maintenance";
    tone = "amber";
    inferredHex = "#f59e0b";
    dotCls = "bg-amber-500";
    badgeCls = "text-amber-800 bg-amber-50 border-amber-200";
    isCustom = false;
  } else {
    const lower = trimmed.toLowerCase();
    if (
      trimmed.includes("ปิด") ||
      trimmed.includes("งด") ||
      trimmed.includes("ปรับปรุง") ||
      trimmed.includes("ย้าย") ||
      lower.includes("closed") ||
      lower.includes("maintenance")
    ) {
      tone = "amber";
      inferredHex = "#f59e0b";
      dotCls = "bg-amber-500";
      badgeCls = "text-amber-800 bg-amber-50 border-amber-200";
    } else if (
      trimmed.includes("24") ||
      trimmed.includes("ฉุกเฉิน") ||
      /\ber\b/i.test(trimmed)
    ) {
      tone = "rose";
      inferredHex = "#e11d48";
      dotCls = "bg-rose-500";
      badgeCls = "text-[#BE123C] bg-rose-50 border-rose-200";
    } else if (trimmed.includes("เปิด") || lower.includes("open")) {
      tone = "emerald";
      inferredHex = "#10b981";
      dotCls = "bg-emerald-500";
      badgeCls = "text-[#047857] bg-emerald-50 border-emerald-200";
    }
  }

  const finalHex = explicitHex || inferredHex;
  const tokens = buildStatusColorTokens(finalHex);

  return {
    label,
    labelEn,
    presetKey,
    tone,
    colorHex: finalHex,
    hasCustomColor: Boolean(explicitHex),
    dotCls,
    badgeCls,
    dotStyle: tokens.dotStyle,
    badgeStyle: tokens.badgeStyle,
    isCustom,
  };
}

export interface BuildingBadgeInfo {
  category: string;
  badgeLabel: string;
  accentColor: string;
  badgeStyle: {
    text: string;
    bg: string;
    border: string;
  };
  subtitle: string;
}

function getReadableTextHex(hex: string): string {
  const clean = (hex || "").replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return "#0F172A";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Darken bright yellow/lime/light hex colors so badge text remains WCAG-readable
  return luminance > 0.48 ? "#713F12" : `#${clean}`;
}

function hexWithAlpha(hex: string, alphaHex = "4D"): string {
  const clean = (hex || "").replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return "#CBD5E1";
  return `#${clean}${alphaHex}`;
}

/**
 * Classifies a hospital building node into medical categories and applies live Category
 * names and colors from GET /api/categories when provided.
 */
export function classifyBuilding(
  node: MapNode,
  categories?: Category[]
): BuildingBadgeInfo {
  const customBadge = (node.badge_label || "").trim();

  // 1. Honor explicit category_id from PostgreSQL first when available
  if (node.category_id && categories && categories.length > 0) {
    const directCat = categories.find((c) => c.id === node.category_id);
    if (directCat) {
      const floorPrefix = node.floor_range?.trim()
        ? `ชั้น ${node.floor_range.trim()} • `
        : "";
      return {
        category: directCat.slug,
        badgeLabel: customBadge || directCat.name,
        accentColor: directCat.color_hex,
        badgeStyle: {
          text: getReadableTextHex(directCat.color_hex),
          bg: directCat.badge_bg,
          border: hexWithAlpha(directCat.color_hex, "4D"),
        },
        subtitle: `${floorPrefix}${directCat.name}`,
      };
    }
  }

  const nameLower = (node.name || "").toLowerCase();
  const deptText = (node.departments || [])
    .map((d) => `${d.name} ${d.keywords} ${d.floor}`)
    .join(" ");
  const text = `${node.name} ${node.keywords} ${node.indoor_guide} ${deptText}`.toLowerCase();

  const hasHeartCat = Boolean(
    categories?.some((c) => c.slug === "heart_center")
  );
  const hasSupportCat = Boolean(categories?.some((c) => c.slug === "support"));

  let base: BuildingBadgeInfo;

  // Check explicit primary tower names first so keywords like "Trauma" in ตึกร่มธรรม don't misclassify it as ER
  if (nameLower.includes("10 ชั้น") || nameLower.includes("ร่มเย็น")) {
    base = {
      category: "maternal_child",
      badgeLabel: "ตึก 10 ชั้น",
      accentColor: "#881337",
      badgeStyle: {
        text: "#047857",
        bg: "#CCFBF1",
        border: "#99F6E4",
      },
      subtitle: "ตึกร่มเย็น 10 ชั้น • เด็ก, สูติ-นรีเวช, ตา, หู คอ จมูก, พิเศษ",
    };
  } else if (nameLower.includes("8 ชั้น") || nameLower.includes("ร่มธรรม")) {
    base = {
      category: "specialty",
      badgeLabel: "ตึก 8 ชั้น",
      accentColor: "#EAB308",
      badgeStyle: {
        text: "#047857",
        bg: "#CCFBF1",
        border: "#99F6E4",
      },
      subtitle: "ตึกร่มธรรม 8 ชั้น • หอผู้ป่วยใน, MICU, Stroke, Trauma",
    };
  } else if (nameLower.includes("หัวใจเพื่อแผ่นดิน")) {
    base = {
      category: hasHeartCat ? "heart_center" : "specialty",
      badgeLabel: "ศูนย์หัวใจ",
      accentColor: "#4A83B4",
      badgeStyle: {
        text: "#1D4ED8",
        bg: "#DBEAFE",
        border: "#BFDBFE",
      },
      subtitle: "ชั้น 1 จุดชำระเงิน / รับยา • ศูนย์หัวใจ, CICU, OR, ฟอกไต",
    };
  } else if (
    nameLower.includes("ฉุกเฉิน") ||
    nameLower.includes("อุบัติเหตุ") ||
    /\ber\b/.test(nameLower) ||
    text.includes("ห้องอุบัติเหตุฉุกเฉิน")
  ) {
    base = {
      category: "er_opd",
      badgeLabel: "ER / OPD",
      accentColor: "#A61B29",
      badgeStyle: {
        text: "#BE123C",
        bg: "#FFE4E6",
        border: "#FECDD3",
      },
      subtitle: "ตึก 9 ชั้น • ฉุกเฉิน 24 ชม., ผิวหนัง, สูติฯ, ตา, หู คอ จมูก",
    };
  } else if (
    nameLower.includes("วิเคราะห์") ||
    nameLower.includes("ล้างไต") ||
    nameLower.includes("ไตเทียม")
  ) {
    base = {
      category: "diagnostic",
      badgeLabel: "ตรวจ / ไตเทียม",
      accentColor: "#1F8A70",
      badgeStyle: {
        text: "#1D4ED8",
        bg: "#DBEAFE",
        border: "#BFDBFE",
      },
      subtitle: "อาคารตรวจวิเคราะห์ ห้องปฏิบัติการ ล้างไต และเอ็กซ์เรย์",
    };
  } else if (
    text.includes("ผู้ป่วยนอก") ||
    text.includes("ห้องบัตร") ||
    text.includes("ตรวจโรคทั่วไป") ||
    /\bopd\b/.test(text)
  ) {
    base = {
      category: "er_opd",
      badgeLabel: "OPD / ตึกตรวจ",
      accentColor: "#A61B29",
      badgeStyle: {
        text: "#1D4ED8",
        bg: "#DBEAFE",
        border: "#BFDBFE",
      },
      subtitle: "อาคารตรวจผู้ป่วยนอกและลงทะเบียน",
    };
  } else if (
    text.includes("ตึกร่มเย็น") ||
    text.includes("10 ชั้น") ||
    text.includes("สูติ") ||
    text.includes("นรีเวช") ||
    text.includes("กุมาร") ||
    text.includes("เด็ก") ||
    text.includes("คลอด") ||
    text.includes("nicu") ||
    text.includes("picu")
  ) {
    base = {
      category: "maternal_child",
      badgeLabel:
        text.includes("10 ชั้น") || text.includes("ร่มเย็น")
          ? "ตึก 10 ชั้น"
          : "เด็ก / สูติฯ",
      accentColor: "#881337",
      badgeStyle: {
        text: "#047857",
        bg: "#CCFBF1",
        border: "#99F6E4",
      },
      subtitle: text.includes("ร่มเย็น")
        ? "ตึกร่มเย็น 10 ชั้น • เด็ก, สูติ-นรีเวช, ตา, หู คอ จมูก, พิเศษ"
        : "คลินิกกุมารเวชกรรมและสูติ-นรีเวช",
    };
  } else if (
    text.includes("เอ็กซ์เรย์") ||
    text.includes("เอกซเรย์") ||
    text.includes("รังสี") ||
    text.includes("x-ray") ||
    text.includes("xray") ||
    text.includes("ct") ||
    text.includes("mri") ||
    text.includes("กายภาพ") ||
    text.includes("แล็บ") ||
    text.includes("lab") ||
    text.includes("ทันตกรรม")
  ) {
    base = {
      category: "diagnostic",
      badgeLabel: "ตรวจ / รังสี",
      accentColor: "#1F8A70",
      badgeStyle: {
        text: "#1D4ED8",
        bg: "#DBEAFE",
        border: "#BFDBFE",
      },
      subtitle: "หน่วยตรวจวินิจฉัย รังสีวิทยา และเวชกรรมฟื้นฟู",
    };
  } else if (
    hasSupportCat &&
    (text.includes("เภสัช") ||
      text.includes("ร่มโพธิ์") ||
      text.includes("พัสดุ") ||
      text.includes("จ่ายกลาง") ||
      text.includes("โภชนา") ||
      text.includes("อำนวยการ") ||
      text.includes("สนับสนุน") ||
      text.includes("ประชุม"))
  ) {
    base = {
      category: "support",
      badgeLabel: "อาคารบริการ",
      accentColor: "#6D4C41",
      badgeStyle: {
        text: "#475569",
        bg: "#F1F5F9",
        border: "#CBD5E1",
      },
      subtitle: "อาคารบริการ สนับสนุน และอำนวยการ โรงพยาบาลสกลนคร",
    };
  } else if (
    text.includes("8 ชั้น") ||
    text.includes("หัวใจ") ||
    text.includes("cicu") ||
    text.includes("micu") ||
    text.includes("icu") ||
    text.includes("ฟอกไต") ||
    text.includes("stroke") ||
    text.includes("ผ่าตัด") ||
    text.includes("เฉพาะทาง")
  ) {
    base = {
      category: "specialty",
      badgeLabel: text.includes("8 ชั้น") ? "ตึก 8 ชั้น" : "ศูนย์เฉพาะทาง",
      accentColor: "#EAB308",
      badgeStyle: {
        text: "#047857",
        bg: "#CCFBF1",
        border: "#99F6E4",
      },
      subtitle: "อาคารหอผู้ป่วยในและศูนย์การแพทย์เฉพาะทาง",
    };
  } else {
    base = {
      category: hasSupportCat ? "support" : "specialty",
      badgeLabel: "อาคารบริการ",
      accentColor: "#047857",
      badgeStyle: {
        text: "#047857",
        bg: "#CCFBF1",
        border: "#99F6E4",
      },
      subtitle: "อาคารและจุดให้บริการ โรงพยาบาลสกลนคร",
    };
  }

  // Apply live Category metadata from GET /api/categories if available
  if (categories && categories.length > 0) {
    // Also check if an admin-defined custom category slug/name directly matches this building
    const customMatch = categories.find(
      (c) =>
        ![
          "er_opd",
          "specialty",
          "diagnostic",
          "maternal_child",
          "heart_center",
          "support",
        ].includes(c.slug) &&
        (text.includes(c.name.toLowerCase()) ||
          text.includes(c.slug.toLowerCase().replace(/_/g, " ")))
    );

    const matchedCat =
      customMatch || categories.find((c) => c.slug === base.category);

    if (matchedCat) {
      return {
        category: matchedCat.slug,
        badgeLabel: matchedCat.name,
        accentColor: matchedCat.color_hex || base.accentColor,
        badgeStyle: {
          text: getReadableTextHex(matchedCat.color_hex),
          bg: matchedCat.badge_bg || base.badgeStyle.bg,
          border: hexWithAlpha(matchedCat.color_hex, "4D"),
        },
        subtitle: base.subtitle,
      };
    }
  }

  return base;
}

/**
 * Splits keywords / indoor_guide into neat scannable department items for a 2-column card grid.
 * Prefers structured `departments` attached from PostgreSQL when present.
 */
export function extractDepartmentItems(node: MapNode): string[] {
  if (node.departments && node.departments.length > 0) {
    return node.departments.map((d) =>
      d.floor ? `${d.name} (${d.floor})` : d.name
    );
  }
  const raw = (node.keywords || node.indoor_guide || "").trim();
  if (!raw) return [];

  return raw
    .split(/[,|\n;•]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 6);
}

/**
 * Computes Haversine distance in meters between two WGS84 coordinates.
 */
export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatDistanceAndTime(distanceMeters: number): {
  distanceLabel: string;
  walkMin: number;
  combinedLabel: string;
} {
  const roundedMeters = Math.max(0, Math.round(distanceMeters));
  const walkMin = Math.max(
    1,
    Math.round(roundedMeters / DEFAULT_WALKING_SPEED_M_PER_MIN)
  );
  const distanceLabel =
    roundedMeters >= 1000
      ? `${(roundedMeters / 1000).toFixed(2)} กม.`
      : `${roundedMeters} ม.`;

  return {
    distanceLabel,
    walkMin,
    combinedLabel: `${distanceLabel} • ${walkMin} นาที`,
  };
}

export interface TurnStep {
  stepNumber: number;
  title: string;
  detail: string;
  isDestination?: boolean;
}

export function calculateBearing(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Follow the route when the phone cannot supply a stable walking direction.
 * A bounded circular correction avoids flipping at the +/-180 degree seam.
 */
export function navigationCameraBearing(
  routeDeg: number,
  sensorDeg: number | null,
  sheltered: boolean,
  stationary: boolean,
  unstable: boolean
): number {
  if (sensorDeg === null || !Number.isFinite(sensorDeg) || stationary || unstable) return routeDeg;
  if (!sheltered) return sensorDeg;
  const error = (sensorDeg - routeDeg) * Math.PI / 180;
  return (routeDeg + 12 * Math.sin(error) + 360) % 360;
}

export type CompassHeadingSource = "webkit" | "absolute" | "fallback";

export interface ExtractedCompassHeading {
  headingDeg: number;
  source: CompassHeadingSource;
}

function getScreenOrientationAngle(): number {
  if (typeof window === "undefined") return 0;
  const screenAngle = window.screen?.orientation?.angle;
  if (typeof screenAngle === "number" && Number.isFinite(screenAngle)) {
    return screenAngle;
  }
  const legacyAngle = (window as Window & { orientation?: number }).orientation;
  if (typeof legacyAngle === "number" && Number.isFinite(legacyAngle)) {
    return legacyAngle;
  }
  return 0;
}

/**
 * Computes Android W3C 3D tilt-compensated true-North compass heading (0..360° CW from North)
 * from (alpha, beta, gamma) and screenOrientationAngle:
 * - Guards gimbal lock when |beta| >= 85° (returns null so caller holds last valid heading).
 * - When phone is flat or slightly tilted forward/downward in portrait (beta < 15° && |gamma| < 35°),
 *   uses the flat screen-top formula `(360 - alpha + screenAngle) % 360` so tilting top-down
 *   (e.g. beta = -20°) never flips heading 180°.
 * - When tilted upright toward user (15° <= beta < 85°) or held sideways (|gamma| >= 35°),
 *   projects rear-camera vector (-z) onto Earth horizontal plane via W3C Rz(alpha)*Rx(beta)*Ry(gamma).
 */
export function computeAndroidTiltCompensatedHeading(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngle = 0
): number | null {
  if (
    !Number.isFinite(alphaDeg) ||
    !Number.isFinite(betaDeg) ||
    !Number.isFinite(gammaDeg)
  ) {
    return null;
  }

  // Gimbal-lock guard when device is nearly vertical / inverted
  if (Math.abs(betaDeg) >= 85) {
    return null;
  }

  const flatHeading = ((360 - alphaDeg + screenAngle) % 360 + 360) % 360;

  // Flat or slightly tilted downward in portrait: top-of-phone (+y) points forward
  // (avoids 180° flip of rear-camera -z vector when beta < 0, e.g. beta = -20°)
  if (betaDeg < 15 && Math.abs(gammaDeg) < 35) {
    return flatHeading;
  }

  const deg2rad = Math.PI / 180;
  const a = alphaDeg * deg2rad;
  const b = betaDeg * deg2rad;
  const g = gammaDeg * deg2rad;

  const cA = Math.cos(a);
  const sA = Math.sin(a);
  const cB = Math.cos(b);
  const sB = Math.sin(b);
  const cG = Math.cos(g);
  const sG = Math.sin(g);

  // Rear-camera vector (-z in device frame) projected into Earth East (+x) / North (+y)
  const vx = -cA * sG - sA * sB * cG;
  const vy = -sA * sG + cA * sB * cG;

  if (Math.hypot(vx, vy) < 0.08) {
    return flatHeading;
  }

  const headingRad = Math.atan2(vx, vy);
  return ((headingRad * 180) / Math.PI + 360) % 360;
}

/**
 * Extracts true-North clockwise compass heading (0 = North, 90 = East, 180 = South, 270 = West)
 * along with its source across iOS & Android:
 * - iOS (`webkit`): `webkitCompassHeading` compensated for screen orientation angle (already
 *   tilt-compensated by CoreLocation; gated by `webkitCompassAccuracy` in 0..35°).
 * - Android (`absolute`): `deviceorientationabsolute` or `ev.absolute === true` using 3D
 *   tilt-compensated W3C matrix when beta/gamma are finite (or flat formula fallback).
 * - Fallback (`fallback`): standard `deviceorientation` `alpha` when `deviceorientationabsolute` is unavailable.
 */
export function extractCompassHeadingFromOrientation(
  ev: DeviceOrientationEvent,
  isAbsoluteEvent = false
): ExtractedCompassHeading | null {
  const screenAngle = getScreenOrientationAngle();
  const webkitHeading = (
    ev as DeviceOrientationEvent & { webkitCompassHeading?: number }
  ).webkitCompassHeading;
  const webkitAccuracy = (
    ev as DeviceOrientationEvent & { webkitCompassAccuracy?: number }
  ).webkitCompassAccuracy;

  if (
    typeof webkitHeading === "number" &&
    !Number.isNaN(webkitHeading) &&
    webkitHeading >= 0
  ) {
    if (
      typeof webkitAccuracy === "number" &&
      Number.isFinite(webkitAccuracy) &&
      (webkitAccuracy < 0 || webkitAccuracy > 35)
    ) {
      return null;
    }
    return {
      headingDeg: ((webkitHeading + screenAngle) % 360 + 360) % 360,
      source: "webkit",
    };
  }

  if (typeof ev.alpha !== "number" || Number.isNaN(ev.alpha)) {
    return null;
  }

  const isAbsolute = isAbsoluteEvent || ev.absolute === true;
  if (
    isAbsolute &&
    typeof ev.beta === "number" &&
    Number.isFinite(ev.beta) &&
    typeof ev.gamma === "number" &&
    Number.isFinite(ev.gamma)
  ) {
    const tiltHeading = computeAndroidTiltCompensatedHeading(
      ev.alpha,
      ev.beta,
      ev.gamma,
      screenAngle
    );
    if (tiltHeading === null) {
      return null;
    }
    return {
      headingDeg: tiltHeading,
      source: "absolute",
    };
  }

  const headingDeg = ((360 - ev.alpha + screenAngle) % 360 + 360) % 360;
  return {
    headingDeg,
    source: isAbsolute ? "absolute" : "fallback",
  };
}

/**
 * Computes true-North clockwise compass heading (0 = North, 90 = East, 180 = South, 270 = West)
 * from a DeviceOrientationEvent. Kept for backwards compatibility.
 */
export function computeCompassHeadingFromOrientation(
  ev: DeviceOrientationEvent
): number | null {
  const extracted = extractCompassHeadingFromOrientation(ev, false);
  if (!extracted || extracted.source === "fallback") {
    return null;
  }
  return extracted.headingDeg;
}

/**
 * Generates a closed GeoJSON Polygon ring ([lng, lat][]) representing a circle in meters.
 * Used to visualize real-time GPS accuracy radius on MapLibre 3D.
 */
export function createGeoJsonCircle(
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
  steps = 36
): number[][] {
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * cosLat;
  const ring: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const dx = Math.cos(theta) * radiusMeters;
    const dy = Math.sin(theta) * radiusMeters;
    ring.push([
      Number((centerLng + dx / mPerDegLng).toFixed(6)),
      Number((centerLat + dy / mPerDegLat).toFixed(6)),
    ]);
  }
  return ring;
}

/**
 * Builds crisp HTML/SVG for a directional user location triangle with a soft forward vision cone.
 * - For Leaflet 2D: pass `rotateInHtml = true` so CSS rotates the marker by `headingDeg`.
 * - For MapLibre 3D: pass `rotateInHtml = false` and use MapLibre Marker's native `setRotation(headingDeg)`
 *   with `rotationAlignment: "map"` so it stays aligned even when the 3D map is rotated/tilted.
 */
export function buildDirectionalUserMarkerHTML(
  headingDeg: number,
  isMock: boolean,
  rotateInHtml = true
): string {
  const mainColor = isMock ? "#D97706" : "#0F766E";
  const coneColor = isMock ? "#F59E0B" : "#14B8A6";
  const gradId = isMock ? "user-cone-mock" : "user-cone-live";
  const transformStyle = rotateInHtml
    ? `transform:rotate(${Math.round(headingDeg)}deg);transition:transform 180ms ease-out;`
    : "";

  return `
    <div style="width:64px;height:64px;display:flex;align-items:center;justify-content:center;pointer-events:none;${transformStyle}">
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" style="overflow:visible;">
        <defs>
          <radialGradient id="${gradId}" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="${coneColor}" stop-opacity="0.52" />
            <stop offset="70%" stop-color="${coneColor}" stop-opacity="0.18" />
            <stop offset="100%" stop-color="${coneColor}" stop-opacity="0" />
          </radialGradient>
        </defs>
        <!-- Soft forward vision beam cone pointing North (0 deg) -->
        <path d="M32 32 L13 4 A32 32 0 0 1 51 4 Z" fill="url(#${gradId})" />
        <!-- Subtle outer pulse halo -->
        <circle cx="32" cy="32" r="14" fill="${coneColor}" fill-opacity="0.22" />
        <!-- Crisp directional navigation triangle pointing forward (up = 0 deg North) -->
        <path
          d="M32 13 L45 43 L32 36.5 L19 43 Z"
          fill="${mainColor}"
          stroke="#FFFFFF"
          stroke-width="3"
          stroke-linejoin="round"
        />
        <!-- Center anchor dot -->
        <circle cx="32" cy="32" r="2.8" fill="#FFFFFF" />
      </svg>
    </div>
  `;
}

/**
 * Pre-processes a [lat, lng][] polyline by replacing sharp corners (>= 12 deg)
 * with smooth quadratic Bezier fillets of `filletRadiusM` meters so 3D characters
 * and route ribbons glide naturally around 90-degree turns instead of snapping.
 */
export function smoothPathWithFillets(
  path: [number, number][],
  filletRadiusM = 3.0,
  arcSegments = 6
): [number, number][] {
  if (path.length < 3 || filletRadiusM <= 0) return path;

  const out: [number, number][] = [path[0]];

  for (let i = 1; i < path.length - 1; i++) {
    const prev = path[i - 1];
    const curr = path[i];
    const next = path[i + 1];

    const lenIn = calculateDistanceMeters(prev[0], prev[1], curr[0], curr[1]);
    const lenOut = calculateDistanceMeters(curr[0], curr[1], next[0], next[1]);

    if (lenIn < 1.2 || lenOut < 1.2) {
      out.push(curr);
      continue;
    }

    const inBearing = calculateBearing(prev[0], prev[1], curr[0], curr[1]);
    const outBearing = calculateBearing(curr[0], curr[1], next[0], next[1]);
    const turnDelta = Math.abs(((outBearing - inBearing + 540) % 360) - 180);

    if (turnDelta < 12) {
      out.push(curr);
      continue;
    }

    const radius = Math.min(filletRadiusM, lenIn * 0.42, lenOut * 0.42);
    const tIn = radius / lenIn;
    const tOut = radius / lenOut;

    const pA: [number, number] = [
      curr[0] + (prev[0] - curr[0]) * tIn,
      curr[1] + (prev[1] - curr[1]) * tIn,
    ];
    const pB: [number, number] = [
      curr[0] + (next[0] - curr[0]) * tOut,
      curr[1] + (next[1] - curr[1]) * tOut,
    ];

    for (let s = 0; s <= arcSegments; s++) {
      const t = s / arcSegments;
      const omt = 1 - t;
      const lat = omt * omt * pA[0] + 2 * omt * t * curr[0] + t * t * pB[0];
      const lng = omt * omt * pA[1] + 2 * omt * t * curr[1] + t * t * pB[1];
      out.push([lat, lng]);
    }
  }

  out.push(path[path.length - 1]);
  return out;
}

/**
 * Renders an upright 3D-shaded walking character SVG for the Guided 3D Walkthrough / Simulation mode.
 * Wrapped inside `.walking-person-scale-root` (transform-origin: bottom center) so world-scale zoom
 * transforms never conflict with MapLibre's outer marker positioning transform.
 */
export function build3DWalkingPersonMarkerHTML(isPaused = false): string {
  const bobClass = isPaused ? "" : "avatar-3d-bob";
  const legLeftClass = isPaused ? "" : "avatar-3d-leg-l";
  const legRightClass = isPaused ? "" : "avatar-3d-leg-r";
  const armLeftClass = isPaused ? "" : "avatar-3d-arm-l";
  const armRightClass = isPaused ? "" : "avatar-3d-arm-r";

  return `
    <div style="width:64px;height:72px;display:flex;align-items:flex-end;justify-content:center;pointer-events:none;">
      <div class="walking-person-scale-root" style="width:64px;height:72px;display:flex;align-items:flex-end;justify-content:center;transform-origin:bottom center;will-change:transform;">
        <div class="walking-person-lean-root" style="width:64px;height:72px;display:flex;align-items:flex-end;justify-content:center;transform-origin:bottom center;transition:transform 140ms ease-out;will-change:transform;">
          <svg width="64" height="72" viewBox="0 0 60 68" fill="none" xmlns="http://www.w3.org/2000/svg" style="overflow:visible;">
            <defs>
              <linearGradient id="avatar-shirt-3d" x1="20" y1="22" x2="40" y2="44" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#14B8A6" />
                <stop offset="55%" stop-color="#0F766E" />
                <stop offset="100%" stop-color="#115E59" />
              </linearGradient>
              <linearGradient id="avatar-head-3d" x1="24" y1="8" x2="36" y2="22" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#FDE68A" />
                <stop offset="100%" stop-color="#F59E0B" />
              </linearGradient>
              <radialGradient id="avatar-ground-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#14B8A6" stop-opacity="0.55" />
                <stop offset="65%" stop-color="#0EA5E9" stop-opacity="0.22" />
                <stop offset="100%" stop-color="#0F766E" stop-opacity="0" />
              </radialGradient>
            </defs>
            <!-- Grounded glowing ring & crisp 3D contact shadow under feet -->
            <ellipse cx="30" cy="61" rx="22" ry="8.5" fill="url(#avatar-ground-glow)" />
            <ellipse cx="30" cy="61" rx="14.5" ry="5.5" stroke="#5EEAD4" stroke-opacity="0.7" stroke-width="1.3" fill="none" />
            <ellipse cx="30" cy="61" rx="10.5" ry="4.2" fill="rgba(15,23,42,0.42)" />
            <!-- Standing 3D Character Group -->
            <g class="${bobClass}">
              <!-- Left Leg -->
              <g class="${legLeftClass}">
                <rect x="23" y="40" width="6" height="17" rx="3" fill="#1E293B" stroke="#FFFFFF" stroke-width="1.3" />
                <ellipse cx="26" cy="57.5" rx="4.2" ry="2.4" fill="#0F766E" stroke="#FFFFFF" stroke-width="1.1" />
              </g>
              <!-- Right Leg -->
              <g class="${legRightClass}">
                <rect x="31" y="40" width="6" height="17" rx="3" fill="#0F172A" stroke="#FFFFFF" stroke-width="1.3" />
                <ellipse cx="34" cy="57.5" rx="4.2" ry="2.4" fill="#0F766E" stroke="#FFFFFF" stroke-width="1.1" />
              </g>
              <!-- Left Arm -->
              <g class="${armLeftClass}">
                <rect x="16.5" y="25" width="5.5" height="14.5" rx="2.75" fill="#0F766E" stroke="#FFFFFF" stroke-width="1.2" />
                <circle cx="19.25" cy="39.5" r="2.2" fill="#FDE68A" />
              </g>
              <!-- Right Arm -->
              <g class="${armRightClass}">
                <rect x="38" y="25" width="5.5" height="14.5" rx="2.75" fill="#115E59" stroke="#FFFFFF" stroke-width="1.2" />
                <circle cx="40.75" cy="39.5" r="2.2" fill="#FDE68A" />
              </g>
              <!-- 3D Shaded Torso / Backpack silhouette -->
              <rect x="21" y="23" width="18" height="20" rx="6" fill="url(#avatar-shirt-3d)" stroke="#FFFFFF" stroke-width="2" />
              <!-- Subtle 3D chest/backpack strap highlight -->
              <path d="M25 25.5 H35" stroke="#99F6E4" stroke-width="2" stroke-linecap="round" stroke-opacity="0.75" />
              <!-- 3D Head -->
              <circle cx="30" cy="14.5" r="7.2" fill="url(#avatar-head-3d)" stroke="#FFFFFF" stroke-width="2" />
              <!-- Hair crown (top-back 3D cap) -->
              <path d="M23.3 13.5 C23.3 8.8, 36.7 8.8, 36.7 13.5 C34.5 11.2, 25.5 11.2, 23.3 13.5 Z" fill="#1E293B" />
            </g>
          </svg>
        </div>
      </div>
    </div>
  `;
}

export interface TeardropPinOptions {
  /** Primary fill color for teardrop body and bottom oval ground pad */
  color: string;
  /** Optional [topColor, bottomColor] linear gradient for the teardrop body */
  gradientColors?: [string, string];
  /** Rendered width in pixels (height derives from 48:56 viewBox ratio) */
  width?: number;
  /** Animated sonar ripple rings centered on the bottom oval base */
  ripple?: boolean;
  /** Translucent halo ring centered on the bottom oval base */
  halo?: "none" | "static" | "pulse";
  /** Gently bob the teardrop body while keeping the oval ground pad planted */
  bob?: boolean;
}

export interface TeardropPinMetrics {
  width: number;
  height: number;
  ovalCenterX: number;
  ovalCenterY: number;
  /** Positive Y offset (px) for MapLibre anchor="bottom" so the oval pad center sits exactly on [lng, lat] */
  ovalOffsetFromBottom: number;
}

export function getTeardropPinMetrics(width = 36): TeardropPinMetrics {
  const height = Math.round((width * 56) / 48);
  const ovalCenterX = width / 2;
  const ovalCenterY = Math.round((width * 48.5) / 48);
  return {
    width,
    height,
    ovalCenterX,
    ovalCenterY,
    ovalOffsetFromBottom: height - ovalCenterY,
  };
}

/**
 * Builds a crisp inline SVG teardrop map pin with a circular center cutout,
 * a separated elliptical ground pad underneath the tip, a white separator stroke,
 * and an optional subtle translucent radar/pulse ring centered on the oval base.
 */
export function buildTeardropPinMarkerHTML({
  color,
  gradientColors,
  width = 36,
  ripple = false,
  halo = "none",
  bob = false,
}: TeardropPinOptions): string {
  const { height, ovalCenterY } = getTeardropPinMetrics(width);
  const accentColor = gradientColors?.[0] ?? color;
  const gradId = gradientColors
    ? `pin-grad-${gradientColors[0].replace(/[^a-zA-Z0-9]/g, "")}-${gradientColors[1].replace(/[^a-zA-Z0-9]/g, "")}`
    : null;
  const defsHtml = gradId
    ? `<defs><linearGradient id="${gradId}" x1="15%" y1="10%" x2="85%" y2="90%"><stop offset="0%" stop-color="${gradientColors![0]}" /><stop offset="100%" stop-color="${gradientColors![1]}" /></linearGradient></defs>`
    : "";
  const bodyFill = gradId ? `url(#${gradId})` : color;

  const haloWidth = Math.round(width * 0.86);
  const haloHeight = Math.round(width * 0.36);
  let baseRingHtml = "";
  if (ripple) {
    baseRingHtml = `
      <div style="position:absolute;left:50%;top:${ovalCenterY}px;width:${haloWidth}px;height:${haloHeight}px;transform:translate(-50%,-50%);pointer-events:none;display:flex;align-items:center;justify-content:center;">
        <span class="focus-ripple-ring" style="position:absolute;inset:0;border-radius:9999px;border:2px solid ${color};background:${color}29;pointer-events:none;"></span>
        <span class="focus-ripple-ring-delayed" style="position:absolute;inset:0;border-radius:9999px;border:1.5px solid ${accentColor};background:${accentColor}1A;pointer-events:none;"></span>
      </div>
    `;
  } else if (halo === "static") {
    baseRingHtml = `
      <span style="position:absolute;left:50%;top:${ovalCenterY}px;width:${Math.round(width * 0.92)}px;height:${Math.round(width * 0.38)}px;transform:translate(-50%,-50%);border-radius:9999px;background:${color};opacity:0.24;pointer-events:none;"></span>
    `;
  } else if (halo === "pulse") {
    baseRingHtml = `
      <div style="position:absolute;left:50%;top:${ovalCenterY}px;width:${haloWidth}px;height:${haloHeight}px;transform:translate(-50%,-50%);pointer-events:none;">
        <span style="position:absolute;inset:0;border-radius:9999px;background:${color};opacity:0.34;animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;"></span>
      </div>
    `;
  }

  return `
    <div style="position:relative;width:${width}px;height:${height}px;overflow:visible;">
      ${baseRingHtml}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="${width}"
        height="${height}"
        viewBox="0 0 48 56"
        fill="none"
        style="display:block;overflow:visible;filter:drop-shadow(0 3px 6px rgba(15,23,42,0.32));"
        aria-hidden="true"
      >
        ${defsHtml}
        <ellipse cx="24" cy="48.5" rx="12.5" ry="4.5" fill="${color}" stroke="#FFFFFF" stroke-width="1.6" />
        <g${bob ? ' class="focus-pin-bob"' : ""}>
          <path
            d="M24 4.5C15.99 4.5 9.5 10.99 9.5 19C9.5 29.8 24 47.2 24 47.2C24 47.2 38.5 29.8 38.5 19C38.5 10.99 32.01 4.5 24 4.5Z"
            fill="#FFFFFF"
            stroke="#FFFFFF"
            stroke-width="5"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
          <path
            d="M24 4.5C15.99 4.5 9.5 10.99 9.5 19C9.5 29.8 24 47.2 24 47.2C24 47.2 38.5 29.8 38.5 19C38.5 10.99 32.01 4.5 24 4.5Z"
            fill="${bodyFill}"
          />
          <circle cx="24" cy="19" r="5.6" fill="#FFFFFF" />
        </g>
      </svg>
    </div>
  `;
}

function getBearing(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  return calculateBearing(lat1, lng1, lat2, lng2);
}

function bearingToThaiDirection(bearing: number): string {
  if (bearing >= 337.5 || bearing < 22.5) return "ทิศเหนือ";
  if (bearing < 67.5) return "ทิศตะวันออกเฉียงเหนือ";
  if (bearing < 112.5) return "ทิศตะวันออก";
  if (bearing < 157.5) return "ทิศตะวันออกเฉียงใต้";
  if (bearing < 202.5) return "ทิศใต้";
  if (bearing < 247.5) return "ทิศตะวันตกเฉียงใต้";
  if (bearing < 292.5) return "ทิศตะวันตก";
  return "ทิศตะวันตกเฉียงเหนือ";
}

function turnDirectionThai(prevBearing: number, nextBearing: number): string {
  const diff = ((nextBearing - prevBearing + 540) % 360) - 180;
  if (Math.abs(diff) > 155) return "กลับหลังหัน";
  if (diff >= 28) return "เลี้ยวขวา";
  if (diff <= -28) return "เลี้ยวซ้าย";
  return "เดินตรงต่อไป";
}

/**
 * Generates clean, patient-friendly turn-by-turn steps from the computed route path.
 */
export function buildTurnByTurnSteps(
  route: RouteResponse,
  originLabel: string
): TurnStep[] {
  const pts = route.path || [];
  const targetName = route.target_building?.name || "อาคารปลายทาง";

  if (pts.length <= 1) {
    return [
      {
        stepNumber: 1,
        title: `คุณอยู่บริเวณ ${targetName} แล้ว`,
        detail:
          route.target_building?.indoor_guide ||
          "ตรวจสอบป้ายบอกทางบริเวณทางเข้าอาคาร",
        isDestination: true,
      },
    ];
  }

  const steps: TurnStep[] = [];
  const firstDist = Math.round(
    calculateDistanceMeters(pts[0][0], pts[0][1], pts[1][0], pts[1][1])
  );
  const firstBearing = getBearing(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);

  steps.push({
    stepNumber: 1,
    title: `เริ่มต้นจาก ${originLabel}`,
    detail: `มุ่งหน้าไปทาง${bearingToThaiDirection(firstBearing)} ตามทางเดินหลักประมาณ ${Math.max(10, firstDist)} เมตร`,
  });

  if (pts.length >= 3) {
    // Group intermediate segments into concise, easy-to-follow turns
    let accumulatedDist = 0;
    let prevBearing = firstBearing;
    let intermediateAdded = 0;

    for (let i = 1; i < pts.length - 1; i++) {
      const segDist = calculateDistanceMeters(
        pts[i][0],
        pts[i][1],
        pts[i + 1][0],
        pts[i + 1][1]
      );
      const nextBearing = getBearing(
        pts[i][0],
        pts[i][1],
        pts[i + 1][0],
        pts[i + 1][1]
      );
      const turnText = turnDirectionThai(prevBearing, nextBearing);
      accumulatedDist += segDist;

      const isLastSegment = i === pts.length - 2;
      if (turnText !== "เดินตรงต่อไป" || isLastSegment) {
        if (intermediateAdded < 3) {
          steps.push({
            stepNumber: steps.length + 1,
            title: `${turnText} ตามแนวทางเดินในโรงพยาบาล`,
            detail: `เดินต่อไปทาง${bearingToThaiDirection(nextBearing)} ประมาณ ${Math.max(10, Math.round(accumulatedDist))} เมตร`,
          });
          intermediateAdded++;
          accumulatedDist = 0;
        }
      }
      prevBearing = nextBearing;
    }
  }

  steps.push({
    stepNumber: steps.length + 1,
    title: `ถึงจุดหมาย ${targetName}`,
    detail: route.target_building?.indoor_guide
      ? "เข้าสู่ตัวอาคารและปฏิบัติตามคำแนะนำการเดินภายในอาคารด้านล่าง"
      : "ถึงบริเวณทางเข้าอาคารปลายทางเรียบร้อยแล้ว",
    isDestination: true,
  });

  return steps;
}

export interface SnapResult {
  snappedCoords: [number, number];
  closestPointOnPath: [number, number];
  distanceFromPathMeters: number;
  isSnapped: boolean;
  isOffRoute: boolean;
}

/**
 * Projects a geographic point onto a line segment [a, b] using a local tangent-plane approximation
 * (millimeter accuracy at hospital scale) and returns the closest point and Haversine distance.
 */
export function projectPointOntoSegment(
  point: [number, number],
  a: [number, number],
  b: [number, number]
): { projected: [number, number]; distanceMeters: number } {
  const cosLat = Math.cos(((a[0] + b[0]) * 0.5 * Math.PI) / 180);
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * cosLat;

  const ax = 0;
  const ay = 0;
  const bx = (b[1] - a[1]) * metersPerDegLng;
  const by = (b[0] - a[0]) * metersPerDegLat;
  const px = (point[1] - a[1]) * metersPerDegLng;
  const py = (point[0] - a[0]) * metersPerDegLat;

  const abLenSq = (bx - ax) * (bx - ax) + (by - ay) * (by - ay);
  if (abLenSq <= 1e-9) {
    return {
      projected: [a[0], a[1]],
      distanceMeters: calculateDistanceMeters(point[0], point[1], a[0], a[1]),
    };
  }

  let t = ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / abLenSq;
  t = Math.max(0, Math.min(1, t));

  const projLat = a[0] + t * (b[0] - a[0]);
  const projLng = a[1] + t * (b[1] - a[1]);
  const projected: [number, number] = [projLat, projLng];

  return {
    projected,
    distanceMeters: calculateDistanceMeters(point[0], point[1], projLat, projLng),
  };
}

/**
 * Snaps a raw GPS coordinate onto the closest point on a route polyline if within maxSnapMeters (default 15m).
 * If further than maxSnapMeters, marks isOffRoute = true so the caller can trigger Auto-Reroute.
 */
export function snapToPolyline(
  point: [number, number],
  polyline: [number, number][],
  maxSnapMeters = 15
): SnapResult {
  if (!polyline || polyline.length === 0) {
    return {
      snappedCoords: point,
      closestPointOnPath: point,
      distanceFromPathMeters: 0,
      isSnapped: false,
      isOffRoute: false,
    };
  }

  if (polyline.length === 1) {
    const dist = calculateDistanceMeters(
      point[0],
      point[1],
      polyline[0][0],
      polyline[0][1]
    );
    const within = dist <= maxSnapMeters;
    return {
      snappedCoords: within ? polyline[0] : point,
      closestPointOnPath: polyline[0],
      distanceFromPathMeters: dist,
      isSnapped: within,
      isOffRoute: !within,
    };
  }

  let minDist = Infinity;
  let bestProjected: [number, number] = point;

  for (let i = 0; i < polyline.length - 1; i++) {
    const { projected, distanceMeters } = projectPointOntoSegment(
      point,
      polyline[i],
      polyline[i + 1]
    );
    if (distanceMeters < minDist) {
      minDist = distanceMeters;
      bestProjected = projected;
    }
  }

  const within = minDist <= maxSnapMeters;
  return {
    snappedCoords: within ? bestProjected : point,
    closestPointOnPath: bestProjected,
    distanceFromPathMeters: minDist,
    isSnapped: within,
    isOffRoute: !within,
  };
}

/**
 * Interpolates a coordinate smoothly along a polyline for a progress ratio in [0, 1].
 * Used by the Mock GPS simulator slider and auto-walk playback.
 */
export function interpolateAlongPolyline(
  polyline: [number, number][],
  progress01: number
): [number, number] | null {
  if (!polyline || polyline.length === 0) return null;
  if (polyline.length === 1) return polyline[0];

  const clamped = Math.max(0, Math.min(1, progress01));
  if (clamped === 0) return polyline[0];
  if (clamped === 1) return polyline[polyline.length - 1];

  const segLengths: number[] = [];
  let totalLength = 0;
  for (let i = 0; i < polyline.length - 1; i++) {
    const d = calculateDistanceMeters(
      polyline[i][0],
      polyline[i][1],
      polyline[i + 1][0],
      polyline[i + 1][1]
    );
    segLengths.push(d);
    totalLength += d;
  }

  if (totalLength <= 0) return polyline[polyline.length - 1];

  const targetDist = clamped * totalLength;
  let traversed = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i];
    if (traversed + segLen >= targetDist && segLen > 0) {
      const ratio = (targetDist - traversed) / segLen;
      const start = polyline[i];
      const end = polyline[i + 1];
      return [
        start[0] + ratio * (end[0] - start[0]),
        start[1] + ratio * (end[1] - start[1]),
      ];
    }
    traversed += segLen;
  }

  return polyline[polyline.length - 1];
}
