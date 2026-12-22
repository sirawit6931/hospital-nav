/**
 * Thai -> English dictionary & helpers for Sakon Nakhon Hospital building names,
 * departments, categories, service points and common UI-facing data strings.
 *
 * Rules:
 *  - When `lang === "th"` every helper returns the original (Thai) value unchanged.
 *  - When the API already provides an English field (e.g. `name_en`), it always wins.
 *  - Otherwise fall back to the curated dictionary, then to safe phrase substitution.
 */
import type {
  Announcement,
  Category,
  Department,
  MapNode,
  ServicePoint,
} from "./api";
import { DEFAULT_WALKING_SPEED_M_PER_MIN } from "./hospital";

export type TranslationLang = "th" | "en";

const THAI_CHAR_RE = /[\u0E00-\u0E7F]/;
const LATIN_CHAR_RE = /[A-Za-z]/;

export const DYNAMIC_TRANSLATION_STORAGE_KEY = "hospital-nav-en-cache-v1";
export const DYNAMIC_TH_TRANSLATION_STORAGE_KEY = "hospital-nav-th-cache-v1";
const MAX_LOCAL_CACHE_ENTRIES = 600;

// Runtime caches for auto-translated DB strings (TH <-> EN)
const dynamicEnCache = new Map<string, string>();
const dynamicThCache = new Map<string, string>();
let dynamicCacheHydrated = false;

function getCacheForLang(targetLang: TranslationLang): Map<string, string> {
  return targetLang === "th" ? dynamicThCache : dynamicEnCache;
}

function getStorageKeyForLang(targetLang: TranslationLang): string {
  return targetLang === "th"
    ? DYNAMIC_TH_TRANSLATION_STORAGE_KEY
    : DYNAMIC_TRANSLATION_STORAGE_KEY;
}

function hydrateOneCache(storageKey: string, target: Map<string, string>): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    let loaded = false;
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.trim()) {
          target.set(k, v.trim());
          loaded = true;
        }
      }
    }
    return loaded;
  } catch {
    return false;
  }
}

export function hydrateDynamicTranslations(): boolean {
  if (dynamicCacheHydrated || typeof window === "undefined") return false;
  dynamicCacheHydrated = true;
  const loadedEn = hydrateOneCache(DYNAMIC_TRANSLATION_STORAGE_KEY, dynamicEnCache);
  const loadedTh = hydrateOneCache(DYNAMIC_TH_TRANSLATION_STORAGE_KEY, dynamicThCache);
  return loadedEn || loadedTh;
}

export function getDynamicTranslation(
  text: string | null | undefined,
  targetLang: TranslationLang = "en"
): string | null {
  const key = (text || "").trim();
  if (!key) return null;
  return getCacheForLang(targetLang).get(key) ?? null;
}

export function setDynamicTranslations(
  entries: Record<string, string>,
  targetLang: TranslationLang = "en"
): number {
  const cache = getCacheForLang(targetLang);
  let added = 0;
  for (const [rawKey, rawVal] of Object.entries(entries)) {
    const k = rawKey.trim();
    const v = (rawVal || "").trim();
    if (!k || !v || v === k) continue;
    if (cache.get(k) !== v) {
      if (cache.size >= MAX_LOCAL_CACHE_ENTRIES) {
        const firstKey = cache.keys().next().value;
        if (firstKey !== undefined) cache.delete(firstKey);
      }
      cache.set(k, v);
      added++;
    }
  }
  if (added > 0 && typeof window !== "undefined") {
    try {
      const obj: Record<string, string> = {};
      for (const [k, v] of cache.entries()) {
        obj[k] = v;
      }
      window.localStorage.setItem(
        getStorageKeyForLang(targetLang),
        JSON.stringify(obj)
      );
    } catch {
      // Ignore storage quota / private mode errors
    }
  }
  return added;
}

export function hasThai(text: string | null | undefined): boolean {
  return Boolean(text && THAI_CHAR_RE.test(text));
}

export function hasLatin(text: string | null | undefined): boolean {
  return Boolean(text && LATIN_CHAR_RE.test(text));
}

// Short uppercase hospital codes / acronyms that should stay as-is in Thai UI
const KEEP_AS_IS_ACRONYMS = new Set([
  "ER", "OPD", "IPD", "ICU", "MICU", "CICU", "NICU", "PICU", "SICU",
  "OR", "MRI", "CT", "ENT", "SMC", "CAPD", "CSSD", "GPS", "QR", "VIP",
  "PP", "OB", "GYN", "LAB", "XRAY", "X-RAY", "2D", "3D", "G", "B1",
]);

/**
 * Returns true when `text` is pure English (no Thai chars) containing actual words
 * worth translating into Thai — skipping pure numbers, floor codes ("1F", "G"),
 * and standalone medical acronyms ("ER", "OPD", "MRI").
 */
export function isTranslatableEnglish(text: string | null | undefined): boolean {
  const raw = (text || "").trim();
  if (!raw || hasThai(raw) || !hasLatin(raw)) return false;
  if (/^https?:\/\//i.test(raw)) return false;
  if (/^[0-9\s\-+():./]+$/.test(raw)) return false;
  // Floor/building short codes like "1F", "10F", "B1", "A-101"
  if (/^[A-Za-z]?\d+[A-Za-z]?(\s*[-–]\s*[A-Za-z]?\d+[A-Za-z]?)?$/.test(raw)) return false;

  const upperClean = raw.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (KEEP_AS_IS_ACRONYMS.has(upperClean)) return false;

  // Accept if it has at least one 2+ char lowercase sequence (normal English words)
  // OR 2+ multi-letter Latin words (e.g., "EMERGENCY ROOM", "HEART CENTER")
  if (/[a-z]{2,}/.test(raw)) return true;
  const words = raw.match(/[A-Za-z]{2,}/g) || [];
  if (words.length >= 2) return true;
  if (words.length === 1 && words[0].length >= 5 && !KEEP_AS_IS_ACRONYMS.has(words[0].toUpperCase())) {
    return true;
  }
  return false;
}

/** Normalizes Thai/English text for dictionary lookups (case, spaces, punctuation, tone-safe). */
export function normalizeDictKey(input: string): string {
  return (input || "")
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[–—]/g, "-")
    .replace(/[\s()[\]{}.,/\\\-_:;'"•ฯ]+/g, "")
    .trim();
}

function pickEnglishField(obj: unknown, field: string): string | null {
  if (!obj || typeof obj !== "object") return null;
  const v = (obj as Record<string, unknown>)[field];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

// ============================================================================
// 1. BUILDINGS & CAMPUS PLACES
// ============================================================================

interface BuildingEntry {
  /** Exact Thai names (any spacing / punctuation variant) */
  th: string[];
  en: string;
  /** Substrings used as a fuzzy fallback for admin-edited building names */
  contains?: string[];
  /** Extra English search aliases (ER, OPD, Lab, ...) */
  aliases?: string[];
}

const BUILDINGS: BuildingEntry[] = [
  {
    th: ["อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก (ตึก 9 ชั้น)"],
    en: "Emergency & OPD Building (9F)",
    aliases: ["ER", "Emergency", "Accident", "OPD", "Outpatient", "9F", "9 Floors"],
  },
  {
    th: [
      "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก",
      "มุขหน้าอาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก",
    ],
    en: "Emergency & OPD Building",
    contains: ["อุบัติเหตุฉุกเฉินและผู้ป่วยนอก", "ตึก 9 ชั้น"],
    aliases: ["ER", "Emergency", "Accident", "OPD", "Outpatient", "9F"],
  },
  {
    th: ["ตึก 10 ชั้น (ตึกร่มเย็น)", "ตึกร่มเย็น (ตึก 10 ชั้น)", "ตึกร่มเย็น 10 ชั้น"],
    en: "Romyen Building (10F)",
    aliases: ["Romyen", "Rom Yen", "10F", "10 Floors", "Pediatrics", "Children", "NICU", "PICU", "Eye", "ENT", "Gynecology", "Special Ward"],
  },
  {
    th: ["ตึกร่มเย็น", "อาคารร่มเย็น", "ปีกเชื่อมตึกร่มเย็น"],
    en: "Romyen Building",
    contains: ["ร่มเย็น", "ตึก 10 ชั้น"],
    aliases: ["Romyen", "Rom Yen", "10F", "Pediatrics", "Children", "NICU", "PICU"],
  },
  {
    th: ["ตึกร่มธรรม (ตึก 8 ชั้น)", "ตึก 8 ชั้น (ตึกร่มธรรม)", "ตึกร่มธรรม 8 ชั้น"],
    en: "Romtham Building (8F)",
    aliases: ["Romtham", "Rom Tham", "8F", "8 Floors", "IPD", "Inpatient", "MICU", "Stroke", "Trauma", "Medicine", "Surgery Ward"],
  },
  {
    th: ["ตึกร่มธรรม", "อาคารร่มธรรม", "ปีกตะวันออกตึกร่มธรรม"],
    en: "Romtham Building",
    contains: ["ร่มธรรม", "ตึก 8 ชั้น"],
    aliases: ["Romtham", "Rom Tham", "8F", "IPD", "Inpatient", "MICU", "Stroke", "Trauma"],
  },
  { th: ["ชั้นบนตึกร่มธรรม"], en: "Romtham Building (Upper Floors)" },
  {
    th: ["อาคารหัวใจเพื่อแผ่นดิน", "ตึกหัวใจเพื่อแผ่นดิน", "ปีกหน้าอาคารหัวใจเพื่อแผ่นดิน"],
    en: "Heart Center Building",
    contains: ["หัวใจเพื่อแผ่นดิน"],
    aliases: ["Heart", "Cardiac", "Cardiology", "Cashier", "Payment", "Finance", "Pharmacy", "Medicine Pickup", "CICU", "Dialysis", "SMC"],
  },
  {
    th: ["อาคารรังสีรักษา / ศูนย์ MRI"],
    en: "Radiotherapy Building / MRI Center",
    aliases: ["Radiotherapy", "Radiology", "MRI", "CT", "CT Scan", "X-Ray", "Nuclear Medicine"],
  },
  {
    th: ["อาคารรังสีรักษา", "ปีกอาคารรังสีรักษา"],
    en: "Radiotherapy Building",
    contains: ["รังสีรักษา"],
    aliases: ["Radiotherapy", "Radiology", "MRI", "CT", "X-Ray"],
  },
  {
    th: ["อาคารศัลยกรรม คลอดผ่าตัด"],
    en: "Surgery & Delivery Building",
    contains: ["ศัลยกรรม คลอดผ่าตัด", "คลอดผ่าตัด"],
    aliases: ["Surgery", "Surgical", "Operating Room", "OR", "Delivery", "Labor", "Obstetrics"],
  },
  {
    th: ["อาคารวิเคราะห์ วิจัย บำบัด", "มุขหน้าอาคารวิเคราะห์ วิจัย บำบัด"],
    en: "Diagnostic & Research Building",
    contains: ["วิเคราะห์ วิจัย", "วิเคราะห์วิจัย"],
    aliases: ["Diagnostic", "Research", "Therapy", "Lab", "Laboratory", "Blood Test", "Blood Draw"],
  },
  {
    th: ["อาคารล้างไตทางช่องท้อง / เอ็กซ์เรย์", "ล้างไตทางช่องท้อง / เอ็กซ์เรย์"],
    en: "Peritoneal Dialysis / X-Ray Building",
    contains: ["ล้างไตทางช่องท้อง"],
    aliases: ["CAPD", "Dialysis", "Kidney", "X-Ray", "Xray"],
  },
  {
    th: ["อาคารไตเทียมเอกชน", "ไตเทียมเอกชน"],
    en: "Private Hemodialysis Building",
    contains: ["ไตเทียมเอกชน"],
    aliases: ["Hemodialysis", "Dialysis", "Kidney"],
  },
  {
    th: ["โบสถ์หลวงพ่อองค์ดำ", "ยอดหลังคาโบสถ์หลวงพ่อองค์ดำ", "หลังคาชั้น 2 โบสถ์หลวงพ่อองค์ดำ"],
    en: "Luang Pho Ong Dam Chapel",
    contains: ["หลวงพ่อองค์ดำ"],
    aliases: ["Chapel", "Temple", "Shrine"],
  },
  {
    th: ["อาคารเภสัชกรรม"],
    en: "Pharmacy Building",
    contains: ["อาคารเภสัชกรรม"],
    aliases: ["Pharmacy", "Drug", "Medicine"],
  },
  {
    th: ["อาคารกายภาพบำบัด / แพทย์แผนไทย", "อาคารกายภาพบำบัด แพทย์แผนไทย"],
    en: "Physical Therapy & Thai Traditional Medicine Building",
    contains: ["กายภาพบำบัด"],
    aliases: ["Physical Therapy", "Physiotherapy", "Rehab", "Rehabilitation", "Thai Traditional Medicine", "Massage"],
  },
  {
    th: ["อาคารกายอุปกรณ์"],
    en: "Prosthetics & Orthotics Building",
    contains: ["กายอุปกรณ์"],
    aliases: ["Prosthetics", "Orthotics"],
  },
  {
    th: ["อาคารดอกลำดวน / อาชีวอนามัย / ห้องสมุด คลังเภสัชกรรม"],
    en: "Dok Lamduan Building / Occupational Health / Library & Pharmacy Store",
    aliases: ["Dok Lamduan", "Occupational Health", "Library"],
  },
  {
    th: ["อาคารดอกลำดวน / อาชีวอนามัย / ห้องสมุด"],
    en: "Dok Lamduan Building / Occupational Health / Library",
    contains: ["ดอกลำดวน"],
    aliases: ["Dok Lamduan", "Occupational Health", "Library"],
  },
  {
    th: ["อาคารผู้ป่วย ตา หู คอ จมูก / ผู้ป่วยหนักศัลยกรรม"],
    en: "Eye & ENT Ward / Surgical ICU Building",
    contains: ["ตา หู คอ จมูก / ผู้ป่วยหนักศัลยกรรม"],
    aliases: ["Eye", "ENT", "Surgical ICU", "SICU"],
  },
  {
    th: ["อาคารผู้ป่วยกุมารเวชกรรม 1, 2", "อาคารผู้ป่วยกุมารเวชกรรม 1 2"],
    en: "Pediatric Ward Building 1, 2",
    aliases: ["Pediatrics", "Children", "Kids"],
  },
  {
    th: ["อาคารผู้ป่วยกุมารเวชกรรม 3"],
    en: "Pediatric Ward Building 3",
    aliases: ["Pediatrics", "Children", "Kids"],
  },
  {
    th: ["อาคารผู้ป่วยศัลยกรรมกระดูก / ใจสว่าง", "อาคารศัลยกรรมกระดูก ใจสว่าง"],
    en: "Orthopedic Ward / Jai Sawang Building",
    contains: ["ศัลยกรรมกระดูก"],
    aliases: ["Orthopedic", "Orthopedics", "Bone", "Jai Sawang"],
  },
  {
    th: [
      "อาคารผู้ป่วยหนัก (MICU 1) / สูตินรีเวช",
      "อาคารผู้ป่วยหนัก (MICU 1) / อาคารผู้ป่วยสูตินรีเวช",
    ],
    en: "ICU (MICU 1) / Obstetrics & Gynecology Building",
    contains: ["MICU 1"],
    aliases: ["ICU", "MICU", "Obstetrics", "Gynecology", "OB-GYN"],
  },
  {
    th: ["อาคารผู้ป่วยหนักเด็ก (PICU / NICU 2)", "อาคารผู้ป่วยหนักเด็ก (PICU NICU 2)"],
    en: "Pediatric ICU Building (PICU / NICU 2)",
    contains: ["ผู้ป่วยหนักเด็ก"],
    aliases: ["PICU", "NICU", "Pediatric ICU", "Children ICU"],
  },
  {
    th: ["อาคารพระอาจารย์ฝั้น อาจาโร"],
    en: "Phra Ajarn Fan Ajaro Building",
    contains: ["พระอาจารย์ฝั้น"],
    aliases: ["Ajarn Fan", "Ajaro"],
  },
  { th: ["อาคารร่มโพธิ์"], en: "Rom Pho Building", contains: ["ร่มโพธิ์"], aliases: ["Rom Pho", "Rompho"] },
  { th: ["อาคารร่มฉัตร"], en: "Rom Chat Building", contains: ["ร่มฉัตร"], aliases: ["Rom Chat", "Romchat"] },
  { th: ["อาคารร่มฟ้า"], en: "Rom Fa Building", contains: ["ร่มฟ้า"], aliases: ["Rom Fa", "Romfa"] },
  {
    th: ["ศูนย์เครื่องมือแพทย์ / งานจ่ายกลาง"],
    en: "Medical Equipment Center / Central Sterile Supply",
    contains: ["งานจ่ายกลาง"],
    aliases: ["Medical Equipment", "Central Sterile Supply", "CSSD"],
  },
  { th: ["อาคารโภชนาการ"], en: "Nutrition Building", contains: ["โภชนาการ"], aliases: ["Nutrition", "Kitchen", "Food"] },
  { th: ["อาคารซ่อมบำรุง / อาคารช่าง"], en: "Maintenance / Engineering Building", aliases: ["Maintenance", "Engineering"] },
  { th: ["อาคารซ่อมบำรุง"], en: "Maintenance Building", contains: ["ซ่อมบำรุง"], aliases: ["Maintenance"] },
  { th: ["อาคารพัสดุ / คลังเวชภัณฑ์"], en: "Supply Building / Medical Supplies Store", aliases: ["Supply", "Warehouse"] },
  { th: ["อาคารพัสดุ 1 / อาคารพัสดุ 2", "อาคารพัสดุ 1, 2"], en: "Supply Buildings 1, 2", aliases: ["Supply", "Warehouse"] },
  { th: ["อาคารพัสดุ 2"], en: "Supply Building 2", aliases: ["Supply", "Warehouse"] },
  { th: ["อาคารพัสดุ"], en: "Supply Building", contains: ["อาคารพัสดุ"], aliases: ["Supply", "Warehouse"] },
  {
    th: ["อาคารศูนย์แพทยศาสตรศึกษาชั้นคลินิก โรงพยาบาลสกลนคร"],
    en: "Clinical Medical Education Center Building",
    aliases: ["Medical Education", "Medical School"],
  },
  { th: ["ศูนย์แพทยศาสตรศึกษาฯ", "ศูนย์แพทยศาสตรศึกษา"], en: "Medical Education Center", contains: ["แพทยศาสตรศึกษา"], aliases: ["Medical Education", "Medical School"] },
  { th: ["อาคารที่พักเจ้าหน้าที่"], en: "Staff Residence", aliases: ["Staff Residence", "Dormitory"] },
  { th: ["เรือนพักญาติ"], en: "Relatives' Lodge", aliases: ["Relatives", "Lodge"] },
  { th: ["โรงพักขยะ"], en: "Waste Storage" },
  { th: ["งานซักฟอก"], en: "Laundry", aliases: ["Laundry"] },
  { th: ["งานยานพาหนะ"], en: "Vehicle Services" },
  { th: ["ร้านค้าสวัสดิการ"], en: "Welfare Shop", aliases: ["Shop", "Store", "Convenience"] },
  { th: ["ลานจอดรถ"], en: "Parking", aliases: ["Parking", "Car Park"] },
  { th: ["สระหนองจอก"], en: "Nong Jok Pond" },
  { th: ["สนามหญ้าทิศตะวันออกเฉียงเหนือ"], en: "Northeast Lawn" },
  { th: ["สนามหญ้า"], en: "Lawn" },
  { th: ["สระน้ำ"], en: "Pond" },
  { th: ["บ่อบำบัดน้ำเสีย"], en: "Wastewater Treatment Pond" },
  { th: ["สวนหย่อมหน้าอาคารอุบัติเหตุฯ"], en: "Garden (Emergency Building)" },
  { th: ["ดาดฟ้าอาคารอุบัติเหตุฉุกเฉินฯ"], en: "Emergency Building Rooftop" },
  { th: ["ปีกตะวันตกอาคารอุบัติเหตุฉุกเฉินฯ"], en: "Emergency Building (West Wing)" },
  { th: ["ถนนเจริญเมือง"], en: "Charoen Mueang Rd." },
  { th: ["ถนนคูเมือง"], en: "Khu Mueang Rd." },
  { th: ["ถนนรอบเมือง"], en: "Rop Mueang Rd." },
  { th: ["ถนนรอบเมือง2"], en: "Rop Mueang Rd. 2" },
  { th: ["โรงพยาบาลสกลนคร (1041 ถ.เจริญเมือง)"], en: "Sakon Nakhon Hospital (1041 Charoen Mueang Rd.)" },
  { th: ["โรงพยาบาลสกลนคร"], en: "Sakon Nakhon Hospital" },
  { th: ["รพ.สกลนคร"], en: "Sakon Nakhon Hospital" },
  { th: ["นำทาง รพ.สกลนคร"], en: "Sakon Nakhon Hospital Navigation" },
  { th: ["ห้องตรวจผู้ป่วยนอก (OPD)"], en: "Outpatient Department (OPD)", aliases: ["OPD", "Outpatient"] },
  { th: ["ทางเชื่อมมีหลังคา"], en: "Covered Walkway" },
  { th: ["ส่วนยื่นอาคาร 3D"], en: "Building Extension" },
];

/** Regex-based patterns for numbered / templated place names */
const PLACE_PATTERNS: { re: RegExp; en: (m: RegExpMatchArray) => string }[] = [
  { re: /^อาคารที่พักเจ้าหน้าที่\s*(\d+)$/, en: (m) => `Staff Residence ${m[1]}` },
  { re: /^เจริญเมือง\s*(\d+)$/, en: (m) => `Charoen Mueang ${m[1]}` },
  { re: /^ซอยเรืองสวัสดิ์\s*(\d+)$/, en: (m) => `Soi Rueang Sawat ${m[1]}` },
  { re: /^อาคาร\s*#\s*(\d+)$/, en: (m) => `Building #${m[1]}` },
  { re: /^จุดพิกัด\s*#\s*(\d+)$/, en: (m) => `Point #${m[1]}` },
];

const BUILDING_EXACT = new Map<string, BuildingEntry>();
const BUILDING_EN_TO_TH = new Map<string, string>();
for (const entry of BUILDINGS) {
  for (const th of entry.th) {
    BUILDING_EXACT.set(normalizeDictKey(th), entry);
  }
  const enKey = normalizeDictKey(entry.en);
  if (enKey && !BUILDING_EN_TO_TH.has(enKey) && entry.th[0]) {
    BUILDING_EN_TO_TH.set(enKey, entry.th[0]);
  }
}

const PLACE_PATTERNS_EN_TO_TH: { re: RegExp; th: (m: RegExpMatchArray) => string }[] = [
  { re: /^Staff Residence\s*(\d+)$/i, th: (m) => `อาคารที่พักเจ้าหน้าที่ ${m[1]}` },
  { re: /^Building\s*#\s*(\d+)$/i, th: (m) => `อาคาร #${m[1]}` },
  { re: /^Point\s*#\s*(\d+)$/i, th: (m) => `จุดพิกัด #${m[1]}` },
];

// Places whose names start with these prefixes are connectors, never full buildings
const NON_BUILDING_PREFIXES = ["ทางเชื่อม", "ทางเดิน", "ถนน", "ซอย", "แยก"];

function findBuildingEntry(name: string, allowContains: boolean): BuildingEntry | null {
  const key = normalizeDictKey(name);
  if (!key) return null;
  const exact = BUILDING_EXACT.get(key);
  if (exact) return exact;
  if (!allowContains) return null;
  const trimmed = name.trim();
  if (NON_BUILDING_PREFIXES.some((p) => trimmed.startsWith(p))) return null;
  const lower = trimmed.toLowerCase();
  for (const entry of BUILDINGS) {
    if (!entry.contains) continue;
    if (entry.contains.some((c) => lower.includes(c.toLowerCase()))) {
      return entry;
    }
  }
  return null;
}

// ============================================================================
// 2. DEPARTMENTS, CATEGORIES, BADGES, SERVICE POINTS & GENERIC EXACT PHRASES
// ============================================================================

const EXACT_PHRASES: Record<string, string> = {
  // --- Departments (seeded) ---
  "ห้องอุบัติเหตุฉุกเฉิน (ER)": "Emergency Room (ER)",
  "ห้องตรวจผู้ป่วยนอกทั่วไป (OPD)": "General Outpatient Clinic (OPD)",
  "คลินิกโรคผิวหนัง": "Dermatology Clinic",
  "คลินิกสูติ-นรีเวชกรรม": "Obstetrics & Gynecology Clinic",
  "คลินิกตา และ หู คอ จมูก (ENT)": "Eye & ENT Clinic",
  "หอผู้ป่วยวิกฤตทารกแรกเกิด (NICU 1, 2)": "Neonatal ICU (NICU 1, 2)",
  "หอผู้ป่วยวิกฤตเด็ก (PICU)": "Pediatric ICU (PICU)",
  "หอผู้ป่วยกุมารเวชกรรม 2 และ 3": "Pediatric Wards 2 & 3",
  "หอผู้ป่วยพิเศษ (Special Ward)": "Special Ward",
  "ห้องยาผู้ป่วยใน": "Inpatient Pharmacy",
  "หอผู้ป่วยอายุรกรรม / MICU / Stroke": "Medical Ward / MICU / Stroke",
  "หอผู้ป่วยศัลยกรรม และ Trauma": "Surgical & Trauma Ward",
  "จุดชำระเงิน (การเงิน) และจุดรับยาผู้ป่วยนอก": "Cashier (Finance) & Outpatient Pharmacy",
  "ศูนย์โรคหัวใจ คลินิกนอกเวลา (SMC) และฟอกไต": "Heart Center, After-hours Clinic (SMC) & Dialysis",
  "ห้องผ่าตัดหัวใจ (OR) และ CICU": "Cardiac Surgery (OR) & CICU",
  "ศูนย์ตรวจ MRI และ CT Scan": "MRI & CT Scan Center",
  "หน่วยรังสีรักษาและเวชศาสตร์นิวเคลียร์": "Radiotherapy & Nuclear Medicine Unit",
  "ห้องผ่าตัดกลาง (OR) และห้องคลอด": "Main Operating Room (OR) & Delivery Room",
  "ห้องปฏิบัติการตรวจวิเคราะห์และเจาะเลือด (Lab)": "Laboratory & Blood Draw (Lab)",
  "หน่วยล้างไตทางช่องท้อง (CAPD) และเอ็กซ์เรย์": "Peritoneal Dialysis (CAPD) & X-Ray",
  "คลินิกกายภาพบำบัดและแพทย์แผนไทย": "Physical Therapy & Thai Traditional Medicine Clinic",

  // --- Common department / service names ---
  "ห้องอุบัติเหตุฉุกเฉิน": "Emergency Room",
  "อุบัติเหตุฉุกเฉิน": "Emergency",
  "ฉุกเฉิน": "Emergency",
  "ผู้ป่วยนอก": "Outpatient (OPD)",
  "ผู้ป่วยใน": "Inpatient (IPD)",
  "ห้องบัตร": "Registration",
  "เวชระเบียน": "Medical Records",
  "ห้องยา": "Pharmacy",
  "รับยา": "Medicine Pickup",
  "จุดรับยา": "Medicine Pickup",
  "การเงิน": "Finance",
  "ชำระเงิน": "Payment",
  "จุดชำระเงิน": "Cashier",
  "ห้องแล็บ": "Laboratory",
  "แล็บ": "Lab",
  "ห้องปฏิบัติการ": "Laboratory",
  "เจาะเลือด": "Blood Draw",
  "ตรวจเลือด": "Blood Test",
  "เอกซเรย์": "X-Ray",
  "เอ็กซ์เรย์": "X-Ray",
  "รังสีวิทยา": "Radiology",
  "รังสีรักษา": "Radiotherapy",
  "กายภาพบำบัด": "Physical Therapy",
  "แพทย์แผนไทย": "Thai Traditional Medicine",
  "ทันตกรรม": "Dentistry",
  "ห้องคลอด": "Delivery Room",
  "ห้องผ่าตัด": "Operating Room",
  "ผ่าตัด": "Surgery",
  "ศัลยกรรม": "Surgery",
  "อายุรกรรม": "Internal Medicine",
  "กุมารเวชกรรม": "Pediatrics",
  "สูติ-นรีเวช": "Obstetrics & Gynecology",
  "สูติกรรม": "Obstetrics",
  "นรีเวชกรรม": "Gynecology",
  "ตา": "Eye",
  "หู คอ จมูก": "ENT",
  "ฟอกไต": "Hemodialysis",
  "ไตเทียม": "Hemodialysis",
  "ล้างไต": "Dialysis",
  "ประชาสัมพันธ์": "Information",
  "ประกันสังคม": "Social Security",
  "คัดกรอง": "Triage",
  "หอผู้ป่วยพิเศษ": "Special Ward",
  "ห้องพิเศษ": "Private Room",
  "คลินิกนอกเวลา": "After-hours Clinic",
  "ศูนย์หัวใจ": "Heart Center",

  // --- Categories (seeded names) ---
  "ฉุกเฉิน / OPD": "Emergency / OPD",
  "ตึก 8 ชั้น / เฉพาะทาง": "8F Building / Specialty",
  "ตรวจ / รังสี / กายภาพ": "Diagnostics / Radiology / Rehab",
  "เด็ก / สูติฯ (ตึกร่มเย็น)": "Pediatrics / OB (Romyen)",
  "เด็ก / สูติฯ": "Pediatrics / OB",
  "ศูนย์หัวใจเพื่อแผ่นดิน": "Heart Center",
  "อาคารบริการและสนับสนุน": "Support Services",
  "ทั้งหมด": "All",

  // --- classifyBuilding() badge labels ---
  "ตึก 10 ชั้น": "10F Building",
  "ตึก 9 ชั้น": "9F Building",
  "ตึก 8 ชั้น": "8F Building",
  "ER / OPD": "ER / OPD",
  "ตรวจ / ไตเทียม": "Diagnostics / Dialysis",
  "OPD / ตึกตรวจ": "OPD / Clinics",
  "ตรวจ / รังสี": "Diagnostics / Radiology",
  "อาคารบริการ": "Service Building",
  "ศูนย์เฉพาะทาง": "Specialty Center",

  // --- classifyBuilding() subtitles ---
  "ตึกร่มเย็น 10 ชั้น • เด็ก, สูติ-นรีเวช, ตา, หู คอ จมูก, พิเศษ":
    "Romyen 10F • Pediatrics, OB-GYN, Eye, ENT, Special Ward",
  "ตึกร่มธรรม 8 ชั้น • หอผู้ป่วยใน, MICU, Stroke, Trauma":
    "Romtham 8F • Inpatient Wards, MICU, Stroke, Trauma",
  "ชั้น 1 จุดชำระเงิน / รับยา • ศูนย์หัวใจ, CICU, OR, ฟอกไต":
    "Floor 1 Cashier / Pharmacy • Heart Center, CICU, OR, Dialysis",
  "ตึก 9 ชั้น • ฉุกเฉิน 24 ชม., ผิวหนัง, สูติฯ, ตา, หู คอ จมูก":
    "9F Building • 24h Emergency, Dermatology, OB, Eye, ENT",
  "อาคารตรวจวิเคราะห์ ห้องปฏิบัติการ ล้างไต และเอ็กซ์เรย์":
    "Diagnostics, Laboratory, Dialysis & X-Ray",
  "อาคารตรวจผู้ป่วยนอกและลงทะเบียน": "Outpatient Clinics & Registration",
  "คลินิกกุมารเวชกรรมและสูติ-นรีเวช": "Pediatrics & OB-GYN Clinics",
  "หน่วยตรวจวินิจฉัย รังสีวิทยา และเวชกรรมฟื้นฟู":
    "Diagnostics, Radiology & Rehabilitation",
  "อาคารบริการ สนับสนุน และอำนวยการ โรงพยาบาลสกลนคร":
    "Service, Support & Administration Buildings",
  "อาคารหอผู้ป่วยในและศูนย์การแพทย์เฉพาะทาง": "Inpatient Wards & Specialty Medical Center",
  "อาคารและจุดให้บริการ โรงพยาบาลสกลนคร": "Sakon Nakhon Hospital Service Point",

  // --- Service points (seeded) ---
  "สายด่วนเจ็บป่วยฉุกเฉิน 1669": "Emergency Hotline 1669",
  "ประชาสัมพันธ์ รพ.สกลนคร": "Sakon Nakhon Hospital Information Desk",
  "จุดบริการรถเข็นและผู้สูงอายุ": "Wheelchair & Elderly Assistance",
  "ให้บริการตลอด 24 ชั่วโมง สำหรับผู้ป่วยฉุกเฉินวิกฤตและอุบัติเหตุ":
    "Available 24 hours for critical emergencies and accidents",
  "สอบถามข้อมูลอาคาร แผนกบริการ สิทธิการรักษา และเยี่ยมผู้ป่วย":
    "Information on buildings, departments, healthcare coverage and patient visits",
  "วันจันทร์ – ศุกร์ เวลา 08:30 – 16:30 น. (ยื่นบัตรตั้งแต่ 06:30 น.)":
    "Monday – Friday, 08:30 – 16:30 (registration opens 06:30)",
  "สามารถติดต่อขอรับบริการรถเข็นได้ที่จุดคัดกรองหน้าอาคารผู้ป่วยนอกและตึกอุบัติเหตุฉุกเฉิน":
    "Wheelchairs are available at the triage points in front of the OPD and Emergency buildings",

  // --- Hours ---
  "ตลอด 24 ชั่วโมง": "Open 24 hours",
  "24 ชั่วโมง": "24 hours",
  "เปิด 24 ชม.": "Open 24h",
};

const EXACT_PHRASE_MAP = new Map<string, string>();
const EXACT_EN_TO_TH = new Map<string, string>();
for (const [th, en] of Object.entries(EXACT_PHRASES)) {
  EXACT_PHRASE_MAP.set(normalizeDictKey(th), en);
  const enKey = normalizeDictKey(en);
  if (enKey && !EXACT_EN_TO_TH.has(enKey)) {
    EXACT_EN_TO_TH.set(enKey, th);
  }
}

const CATEGORY_SLUG_EN: Record<string, string> = {
  er_opd: "Emergency / OPD",
  specialty: "8F Building / Specialty",
  diagnostic: "Diagnostics / Radiology / Rehab",
  maternal_child: "Pediatrics / OB (Romyen)",
  heart_center: "Heart Center",
  support: "Support Services",
  all: "All",
};

/**
 * Longest-first phrase substitution table used as a last resort for free text
 * (indoor guides, connector names, admin-entered keywords). Only multi-character,
 * unambiguous Thai phrases are listed to avoid corrupting other words.
 */
const SUBSTITUTIONS: [string, string][] = [
  ["ตั้งอยู่ฝั่งทิศใต้ของ", "Located south of"],
  ["ตั้งอยู่ฝั่งทิศเหนือของ", "Located north of"],
  ["ตั้งอยู่ฝั่งทิศตะวันออกติดกับ", "Located on the east side, next to"],
  ["ตั้งอยู่ฝั่งทิศตะวันตกของ", "Located west of"],
  ["ตั้งอยู่ทางทิศใต้ของ", "Located south of"],
  ["ตั้งอยู่ทางทิศเหนือของ", "Located north of"],
  ["ตั้งอยู่ติดด้านทิศใต้ของ", "Located on the south side of"],
  ["ตั้งอยู่บริเวณทางเข้าฝั่ง", "Located near the entrance on"],
  ["ตั้งอยู่โซนทิศใต้ใกล้", "Located in the south zone near"],
  ["ติดทางเดินมีหลังคาแกนกลาง", "next to the Central Covered Walkway"],
  ["เชื่อมต่อตรงกับทางเดินมีหลังคาแกนกลาง", "directly connected to the Central Covered Walkway"],
  ["และเหนือลานจอดรถกลาง", "and north of the central parking lot"],
  ["และเหนือตึกร่มเย็น", "and north of Romyen Building"],
  ["หอผู้ป่วยทารกแรกเกิดป่วย", "Sick Newborn Ward"],
  ["ทารกแรกเกิดป่วย", "Sick Newborn"],
  ["หอผู้ป่วยตา", "Eye Ward"],
  ["หอผู้ป่วยหู คอ จมูก", "ENT Ward"],
  ["หอผู้ป่วยนรีเวชกรรม", "Gynecology Ward"],
  ["หอผู้ป่วยสูติกรรมหลังคลอด", "Postpartum Ward"],
  ["หอผู้ป่วยกุมารเวชกรรม", "Pediatric Ward"],
  ["ฝั่งทิศใต้ของ", "south of"],
  ["ฝั่งทิศเหนือของ", "north of"],
  ["ฝั่งทิศตะวันออกของ", "east of"],
  ["ฝั่งทิศตะวันตกของ", "west of"],
  ["อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก", "Emergency & OPD Building"],
  ["อาคารอุบัติเหตุฉุกเฉินฯ", "Emergency Building"],
  ["ตึกอุบัติเหตุฉุกเฉิน", "Emergency Building"],
  ["ตึกอุบัติเหตุฯ", "Emergency Building"],
  ["อาคารหัวใจเพื่อแผ่นดิน", "Heart Center Building"],
  ["อาคารรังสีรักษา", "Radiotherapy Building"],
  ["อาคารศัลยกรรม คลอดผ่าตัด", "Surgery & Delivery Building"],
  ["ศัลยกรรม คลอดผ่าตัด", "Surgery & Delivery"],
  ["อาคารวิเคราะห์ วิจัย บำบัด", "Diagnostic & Research Building"],
  ["วิเคราะห์วิจัยบำบัด", "Diagnostic & Research"],
  ["อาคารไตเทียมเอกชน", "Private Hemodialysis Building"],
  ["โบสถ์หลวงพ่อองค์ดำ", "Luang Pho Ong Dam Chapel"],
  ["อาคารพัสดุ", "Supply Building"],
  ["อาคารร่มโพธิ์", "Rom Pho Building"],
  ["ตึกร่มเย็น", "Romyen Building"],
  ["ตึกร่มธรรม", "Romtham Building"],
  ["ร่มเย็น", "Romyen"],
  ["ร่มธรรม", "Romtham"],
  ["ทางเดินมีหลังคาแกนกลาง", "Central Covered Walkway"],
  ["ทางเชื่อมมีหลังคา", "Covered Walkway"],
  ["ทางเดินมีหลังคา", "Covered Walkway"],
  ["ทางเชื่อม", "Link:"],
  ["ลานจอดรถ", "Parking"],
  ["ถนนเจริญเมือง", "Charoen Mueang Rd."],
  ["ประตูหลัก", "Main Gate"],
  ["ประตูฉุกเฉิน", "Emergency Gate"],
  ["โซนใต้", "South Zone"],
  ["ทิศตะวันออกเฉียงเหนือ", "northeast"],
  ["ทิศตะวันออกเฉียงใต้", "southeast"],
  ["ทิศตะวันตกเฉียงเหนือ", "northwest"],
  ["ทิศตะวันตกเฉียงใต้", "southwest"],
  ["ทิศตะวันออก", "east"],
  ["ทิศตะวันตก", "west"],
  ["ทิศเหนือ", "north"],
  ["ทิศใต้", "south"],
  ["หอผู้ป่วยวิกฤตทารกแรกเกิด", "Neonatal ICU"],
  ["หอผู้ป่วยวิกฤตเด็ก", "Pediatric ICU"],
  ["หอผู้ป่วยพิเศษ", "Special Ward"],
  ["หอผู้ป่วยใน", "Inpatient Ward"],
  ["หอผู้ป่วย", "Ward"],
  ["ห้องอุบัติเหตุฉุกเฉิน", "Emergency Room"],
  ["อุบัติเหตุฉุกเฉิน", "Emergency"],
  ["ผู้ป่วยนอก", "Outpatient"],
  ["ผู้ป่วยใน", "Inpatient"],
  ["ผู้ป่วยหนัก", "ICU"],
  ["ห้องปฏิบัติการ", "Laboratory"],
  ["ห้องยา", "Pharmacy"],
  ["จุดชำระเงิน", "Cashier"],
  ["ชำระเงิน", "Payment"],
  ["การเงิน", "Finance"],
  ["รับยา", "Medicine Pickup"],
  ["เจาะเลือด", "Blood Draw"],
  ["ตรวจเลือด", "Blood Test"],
  ["เอกซเรย์คอมพิวเตอร์", "CT Scan"],
  ["เอ็กซ์เรย์", "X-Ray"],
  ["เอกซเรย์", "X-Ray"],
  ["รังสีวิทยา", "Radiology"],
  ["รังสีรักษา", "Radiotherapy"],
  ["เวชศาสตร์นิวเคลียร์", "Nuclear Medicine"],
  ["เวชศาสตร์ฟื้นฟู", "Rehabilitation Medicine"],
  ["กายภาพบำบัด", "Physical Therapy"],
  ["แพทย์แผนไทย", "Thai Traditional Medicine"],
  ["ทันตกรรม", "Dentistry"],
  ["ห้องผ่าตัด", "Operating Room"],
  ["ห้องคลอด", "Delivery Room"],
  ["คลอดผ่าตัด", "Delivery & Surgery"],
  ["ศัลยกรรมกระดูก", "Orthopedic Surgery"],
  ["ศัลยกรรม", "Surgery"],
  ["อายุรกรรม", "Internal Medicine"],
  ["กุมารเวชกรรม", "Pediatrics"],
  ["สูติ-นรีเวชกรรม", "Obstetrics & Gynecology"],
  ["สูติ-นรีเวช", "OB-GYN"],
  ["สูตินรีเวช", "OB-GYN"],
  ["นรีเวชกรรม", "Gynecology"],
  ["สูติกรรมหลังคลอด", "Postpartum"],
  ["สูติกรรม", "Obstetrics"],
  ["ทารกแรกเกิด", "Newborn"],
  ["หู คอ จมูก", "ENT"],
  ["จักษุ", "Ophthalmology"],
  ["ผิวหนัง", "Dermatology"],
  ["ล้างไตทางช่องท้อง", "Peritoneal Dialysis"],
  ["ฟอกไต", "Hemodialysis"],
  ["ไตเทียม", "Hemodialysis"],
  ["ล้างไต", "Dialysis"],
  ["ศูนย์โรคหัวใจ", "Heart Center"],
  ["ศูนย์หัวใจ", "Heart Center"],
  ["ผ่าตัดหัวใจ", "Cardiac Surgery"],
  ["คลินิกนอกเวลา", "After-hours Clinic"],
  ["คลินิก", "Clinic"],
  ["ประกันสังคม", "Social Security"],
  ["คัดกรอง", "Triage"],
  ["ยื่นบัตร", "Registration"],
  ["ห้องบัตร", "Registration"],
  ["ประชาสัมพันธ์", "Information"],
  ["ห้องสมุด", "Library"],
  ["เภสัชกรรม", "Pharmacy"],
  ["ห้องพิเศษ", "Private Room"],
  ["ตั้งอยู่", "Located"],
  ["ติดกับ", "next to"],
  ["ตรงข้าม", "opposite"],
  ["ตลอด 24 ชั่วโมง", "open 24 hours"],
  ["ชั่วโมง", "hours"],
  ["ชม.", "h"],
  ["อาคาร", "Building"],
  ["ตึก", "Building"],
  ["และ", "&"],
];

// Sort longest-first once
SUBSTITUTIONS.sort((a, b) => b[0].length - a[0].length);

function substitutePhrases(text: string): string {
  let out = text;
  for (const [th, en] of SUBSTITUTIONS) {
    if (out.includes(th)) {
      out = out.split(th).join(` ${en} `);
    }
  }
  // Floor patterns e.g. "ชั้น 1-4" -> "Floors 1-4"
  out = out.replace(/ชั้น\s*([0-9A-Za-z]+(?:\s*[-–,]\s*[0-9A-Za-z]+)+)/g, " Floors $1 ");
  out = out.replace(/ชั้น\s*([0-9A-Za-z]+)/g, " Floor $1 ");
  out = out
    .replace(/\s+/g, " ")
    .replace(/\s+([,.:;)\]])/g, "$1")
    .replace(/([(\[])\s+/g, "$1")
    // Collapse redundant duplicate parentheticals like "Special Ward (Special Ward)" or "ENT (ENT)"
    .replace(/\b([A-Za-z][A-Za-z0-9 &/-]{1,40})\s*\(\1\)/gi, "$1");
  return out.trim();
}

// ============================================================================
// 3. PUBLIC TRANSLATION HELPERS
// ============================================================================

function translateEnglishToThaiLookup(raw: string): string | null {
  if (!isTranslatableEnglish(raw)) return null;
  const key = normalizeDictKey(raw);
  const bldgTh = BUILDING_EN_TO_TH.get(key);
  if (bldgTh) return bldgTh;
  for (const p of PLACE_PATTERNS_EN_TO_TH) {
    const m = raw.match(p.re);
    if (m) return p.th(m);
  }
  const exactTh = EXACT_EN_TO_TH.get(key);
  if (exactTh) return exactTh;
  const dynamic = dynamicThCache.get(raw);
  if (dynamic) return dynamic;
  return null;
}

/**
 * Translates a building / campus place name (bidirectional TH <-> EN).
 * Order: API field -> curated dictionary -> regex patterns -> dynamic cache -> fallback.
 */
export function translatePlaceName(
  name: string | null | undefined,
  lang: TranslationLang,
  options?: { allowContains?: boolean }
): string {
  const raw = (name || "").trim();
  if (!raw) return raw;

  if (lang === "th") {
    if (hasThai(raw)) return raw;
    return translateEnglishToThaiLookup(raw) || raw;
  }

  if (!hasThai(raw)) return raw;

  const entry = findBuildingEntry(raw, options?.allowContains ?? true);
  if (entry) return entry.en;

  for (const p of PLACE_PATTERNS) {
    const m = raw.match(p.re);
    if (m) return p.en(m);
  }

  const exact = EXACT_PHRASE_MAP.get(normalizeDictKey(raw));
  if (exact) return exact;

  const dynamic = dynamicEnCache.get(raw);
  if (dynamic) return dynamic;

  return substitutePhrases(raw);
}

/** Building/node display name honoring `name_en` from the API first. */
export function getBuildingName(
  node: Pick<MapNode, "name" | "id"> | null | undefined,
  lang: TranslationLang
): string {
  if (!node) return "";
  if (lang === "en") {
    const apiEn = pickEnglishField(node, "name_en");
    if (apiEn) return apiEn;
  }
  const name = (node.name || "").trim();
  if (!name) {
    return lang === "en" ? `Building #${node.id}` : `อาคาร #${node.id}`;
  }
  return translatePlaceName(name, lang);
}

/** Generic data text (department names, keywords, badges, descriptions, indoor guides). */
export function translateText(
  text: string | null | undefined,
  lang: TranslationLang
): string {
  const raw = (text || "").trim();
  if (!raw) return raw;

  if (lang === "th") {
    if (hasThai(raw)) return raw;
    return translateEnglishToThaiLookup(raw) || raw;
  }

  if (!hasThai(raw)) return raw;

  const exact = EXACT_PHRASE_MAP.get(normalizeDictKey(raw));
  if (exact) return exact;

  const building = findBuildingEntry(raw, false);
  if (building) return building.en;

  for (const p of PLACE_PATTERNS) {
    const m = raw.match(p.re);
    if (m) return p.en(m);
  }

  const dynamic = dynamicEnCache.get(raw);
  if (dynamic) return dynamic;

  return substitutePhrases(raw);
}

/**
 * Returns true if `text` should be sent to `/api/translate` to produce `targetLang`.
 * - `targetLang === "en"`: Thai text not covered by the curated dictionary or cache.
 * - `targetLang === "th"`: Pure-English text (with real words, not short medical acronyms)
 *   not covered by the reverse curated dictionary or cache.
 */
export function needsDynamicTranslation(
  text: string | null | undefined,
  targetLang: TranslationLang = "en",
  options?: { allowContains?: boolean }
): boolean {
  const raw = (text || "").trim();
  if (!raw) return false;

  if (targetLang === "th") {
    if (!isTranslatableEnglish(raw)) return false;
    if (dynamicThCache.has(raw)) return false;
    const key = normalizeDictKey(raw);
    if (BUILDING_EN_TO_TH.has(key) || EXACT_EN_TO_TH.has(key)) return false;
    for (const p of PLACE_PATTERNS_EN_TO_TH) {
      if (p.re.test(raw)) return false;
    }
    return true;
  }

  if (!hasThai(raw)) return false;
  if (dynamicEnCache.has(raw)) return false;
  if (EXACT_PHRASE_MAP.has(normalizeDictKey(raw))) return false;
  if (findBuildingEntry(raw, options?.allowContains ?? false)) return false;
  for (const p of PLACE_PATTERNS) {
    if (p.re.test(raw)) return false;
  }
  // If static phrase substitution already produced clean English (no Thai left), skip API call
  const sub = substitutePhrases(raw);
  return hasThai(sub);
}

/** Multi-line text (e.g. indoor_guide) translated line by line. */
export function translateMultiline(
  text: string | null | undefined,
  lang: TranslationLang
): string {
  const raw = text || "";
  if (!raw) return raw;
  if (lang === "th") {
    if (hasThai(raw)) return raw;
    const wholeDynamic = dynamicThCache.get(raw.trim());
    if (wholeDynamic) return wholeDynamic;
    return raw
      .split(/\n/)
      .map((line) => (line.trim() ? translateText(line, "th") : line))
      .join("\n");
  }
  if (!hasThai(raw)) return raw;
  const wholeDynamic = dynamicEnCache.get(raw.trim());
  if (wholeDynamic) return wholeDynamic;
  return raw
    .split(/\n/)
    .map((line) => (line.trim() ? translateText(line, lang) : line))
    .join("\n");
}

/** Comma/pipe separated keyword list translated item by item (deduplicated). */
export function translateKeywordList(
  text: string | null | undefined,
  lang: TranslationLang
): string {
  const raw = text || "";
  if (!raw) return raw;
  if (lang === "th" && hasThai(raw)) return raw;
  if (lang === "en" && !hasThai(raw)) return raw;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw.split(/[,|;]+/)) {
    const tr = translateText(item, lang);
    const k = tr.toLowerCase();
    if (tr && !seen.has(k)) {
      seen.add(k);
      out.push(tr);
    }
  }
  return out.join(", ");
}

export function getDepartmentName(
  dept: Pick<Department, "name"> | null | undefined,
  lang: TranslationLang
): string {
  if (!dept) return "";
  if (lang === "en") {
    const apiEn = pickEnglishField(dept, "name_en");
    if (apiEn) return apiEn;
  }
  return translateText(dept.name, lang);
}

/** "ชั้น 1" <-> "Floor 1", "ชั้น 1-4" <-> "Floors 1-4", "ชั้น G" <-> "Floor G" */
export function translateFloor(
  floor: string | null | undefined,
  lang: TranslationLang
): string {
  const raw = (floor || "").trim();
  if (!raw) return raw;
  if (lang === "th") {
    if (hasThai(raw)) return raw;
    const enMatch = raw.match(/^floors?\s*(.+)$/i);
    if (enMatch) return `ชั้น ${enMatch[1].trim()}`;
    return translateText(raw, "th");
  }
  const m = raw.match(/^ชั้น\s*(.+)$/);
  const value = (m ? m[1] : raw).trim();
  if (!hasThai(value)) {
    const isRange = /[-–,]|และ/.test(value);
    return `${isRange ? "Floors" : "Floor"} ${value}`;
  }
  return translateText(raw, lang);
}

/** Operating hours: "จ.-ศ. 08:30 - 16:30 น." <-> "Mon-Fri 08:30 - 16:30" */
export function translateHours(
  hours: string | null | undefined,
  lang: TranslationLang
): string {
  const raw = (hours || "").trim();
  if (!raw) return raw;
  if (lang === "th") {
    if (hasThai(raw)) return raw;
    const exactTh = EXACT_EN_TO_TH.get(normalizeDictKey(raw));
    if (exactTh) return exactTh;
    const out = raw
      .replace(/\bopen\s*24\s*hours?\b/gi, "ตลอด 24 ชั่วโมง")
      .replace(/\b24\s*hours?\b/gi, "24 ชั่วโมง")
      .replace(/\b24h\b/gi, "24 ชม.")
      .replace(/\bmon\s*[-–]\s*fri\b/gi, "จ.-ศ.")
      .replace(/\bsat\s*[-–]\s*sun\b/gi, "ส.-อา.")
      .replace(/\bmonday\s*[-–]\s*friday\b/gi, "วันจันทร์ – ศุกร์")
      .replace(/\bdaily\b/gi, "ทุกวัน")
      .replace(/\bpublic holidays?\b/gi, "วันหยุดราชการ")
      .replace(/\s+/g, " ")
      .trim();
    if (out !== raw) return out;
    return translateText(raw, "th");
  }
  if (!hasThai(raw)) return raw;
  const exact = EXACT_PHRASE_MAP.get(normalizeDictKey(raw));
  if (exact) return exact;
  return raw
    .replace(/ตลอด\s*24\s*ชั่วโมง/g, "Open 24 hours")
    .replace(/24\s*ชม\.?/g, "24h")
    .replace(/จ\.\s*-\s*ศ\./g, "Mon-Fri")
    .replace(/ส\.\s*-\s*อา\./g, "Sat-Sun")
    .replace(/วันจันทร์\s*[-–]\s*ศุกร์/g, "Monday – Friday")
    .replace(/ทุกวัน/g, "Daily")
    .replace(/วันหยุดราชการ/g, "public holidays")
    .replace(/เวลา/g, "")
    .replace(/\s*น\.(?=\s|$|\))/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function getCategoryName(
  cat: Pick<Category, "name" | "slug"> | null | undefined,
  lang: TranslationLang
): string {
  if (!cat) return "";
  if (lang === "th") return translateText(cat.name, "th");
  const apiEn = pickEnglishField(cat, "name_en");
  if (apiEn) return apiEn;
  const exact = EXACT_PHRASE_MAP.get(normalizeDictKey(cat.name));
  if (exact) return exact;
  if (cat.slug && CATEGORY_SLUG_EN[cat.slug] && hasThai(cat.name)) {
    return CATEGORY_SLUG_EN[cat.slug];
  }
  return translateText(cat.name, lang);
}

/** Category label by slug/id with optional Thai label (e.g. filter chips). */
export function translateCategoryLabel(
  slugOrId: string,
  thaiLabel: string,
  lang: TranslationLang
): string {
  if (lang === "th") return translateText(thaiLabel, "th");
  const exact = EXACT_PHRASE_MAP.get(normalizeDictKey(thaiLabel));
  if (exact) return exact;
  if (CATEGORY_SLUG_EN[slugOrId]) return CATEGORY_SLUG_EN[slugOrId];
  return translateText(thaiLabel, lang);
}

export function getServicePointText(
  sp: Pick<ServicePoint, "name" | "description"> | null | undefined,
  lang: TranslationLang
): { name: string; description: string } {
  if (!sp) return { name: "", description: "" };
  if (lang === "th") {
    return {
      name: translateText(sp.name, "th"),
      description: translateText(sp.description, "th"),
    };
  }
  return {
    name: pickEnglishField(sp, "name_en") || translateText(sp.name, lang),
    description:
      pickEnglishField(sp, "description_en") || translateText(sp.description, lang),
  };
}

export function getAnnouncementText(
  ann: Pick<Announcement, "title" | "message"> | null | undefined,
  lang: TranslationLang
): { title: string; message: string } {
  if (!ann) return { title: "", message: "" };
  if (lang === "th") {
    return {
      title: translateText(ann.title, "th"),
      message: translateText(ann.message, "th"),
    };
  }
  return {
    title: pickEnglishField(ann, "title_en") || translateText(ann.title, lang),
    message: pickEnglishField(ann, "message_en") || translateText(ann.message, lang),
  };
}

// ============================================================================
// 4. UNITS & FORMATTING
// ============================================================================

/** "120 ม." / "1.20 กม."  <->  "120 m" / "1.20 km" */
export function formatDistance(meters: number, lang: TranslationLang): string {
  const m = Math.max(0, Math.round(meters || 0));
  if (m >= 1000) {
    const km = (m / 1000).toFixed(2);
    return lang === "en" ? `${km} km` : `${km} กม.`;
  }
  return lang === "en" ? `${m} m` : `${m} ม.`;
}

/** "5 นาที" <-> "5 min" */
export function formatMinutes(minutes: number, lang: TranslationLang): string {
  const n = Math.max(1, Math.round(minutes || 0));
  return lang === "en" ? `${n} min` : `${n} นาที`;
}

/** Distance + walk time using 65 m/min (matches Backend route.go & hospital.ts) */
export function formatDistanceAndTimeLocalized(
  distanceMeters: number,
  lang: TranslationLang
): { distanceLabel: string; walkMin: number; timeLabel: string; combinedLabel: string } {
  const roundedMeters = Math.max(0, Math.round(distanceMeters));
  const walkMin = Math.max(
    1,
    Math.round(roundedMeters / DEFAULT_WALKING_SPEED_M_PER_MIN)
  );
  const distanceLabel = formatDistance(roundedMeters, lang);
  const timeLabel = formatMinutes(walkMin, lang);
  return { distanceLabel, walkMin, timeLabel, combinedLabel: `${distanceLabel} • ${timeLabel}` };
}

/** "10 ชั้น" <-> "10 Floors" (accepts a number or a raw floor_range/name string) */
export function formatFloorCount(
  value: number | string | null | undefined,
  lang: TranslationLang
): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") {
    return lang === "en" ? `${value} ${value === 1 ? "Floor" : "Floors"}` : `${value} ชั้น`;
  }
  const raw = value.trim();
  const m = raw.match(/(\d+)\s*ชั้น/);
  if (m) {
    const n = Number(m[1]);
    return lang === "en" ? `${n} ${n === 1 ? "Floor" : "Floors"}` : `${n} ชั้น`;
  }
  const mEn = raw.match(/(\d+)\s*floors?\b/i);
  if (mEn) {
    const n = Number(mEn[1]);
    return lang === "en" ? `${n} ${n === 1 ? "Floor" : "Floors"}` : `${n} ชั้น`;
  }
  return translateFloor(raw, lang);
}

// ============================================================================
// 5. BILINGUAL SEARCH SUPPORT
// ============================================================================

const aliasCache = new WeakMap<object, string[]>();

/**
 * Returns extra English & Thai search terms for a building so users can type
 * in either Thai or English ("ER", "Emergency", "OPD", "Surgery", "Romyen", or
 * Thai names for English-entered admin buildings) regardless of the UI language.
 */
export function getBuildingSearchAliases(node: MapNode): string[] {
  let base = aliasCache.get(node);
  if (!base) {
    const terms = new Set<string>();
    const add = (s: string | null | undefined) => {
      const v = (s || "").trim();
      if (v) terms.add(v);
    };

    add(pickEnglishField(node, "name_en"));
    add(pickEnglishField(node, "keywords_en"));

    const entry = findBuildingEntry(node.name || "", true);
    if (entry) {
      add(entry.en);
      entry.aliases?.forEach(add);
    } else {
      const trEn = translatePlaceName(node.name, "en");
      if (trEn && trEn !== node.name) add(trEn);
      const trTh = translatePlaceName(node.name, "th");
      if (trTh && trTh !== node.name) add(trTh);
    }

    for (const dept of node.departments || []) {
      add(pickEnglishField(dept, "name_en"));
      const en = translateText(dept.name, "en");
      if (en && en !== dept.name) add(en);
      const th = translateText(dept.name, "th");
      if (th && th !== dept.name) add(th);
    }

    const kwEn = translateKeywordList(node.keywords, "en");
    if (kwEn) {
      kwEn.split(",").forEach((k) => {
        const v = k.trim();
        if (v && !hasThai(v)) add(v);
      });
    }

    base = Array.from(terms);
    aliasCache.set(node, base);
  }

  // Also include any dynamically translated name (TH <-> EN) that arrived after initial caching
  const dynEn = dynamicEnCache.get((node.name || "").trim());
  const dynTh = dynamicThCache.get((node.name || "").trim());
  if (!dynEn && !dynTh) return base;
  const extra: string[] = [];
  if (dynEn && !base.includes(dynEn)) extra.push(dynEn);
  if (dynTh && !base.includes(dynTh)) extra.push(dynTh);
  return extra.length > 0 ? [...base, ...extra] : base;
}
