export interface DepartmentLike {
  id?: number | string | null;
  node_id?: number | null;
  name?: string | null;
  name_en?: string | null;
  floor?: string | null;
  operating_hours?: string | null;
  phone?: string | null;
  keywords?: string | null;
}

export interface BuildingWithDepartmentsLike<
  T extends DepartmentLike = DepartmentLike
> {
  id: number;
  departments?: readonly T[] | null;
}

export interface NormalizedFloorInfo {
  key: string;
  labelTh: string;
  labelEn: string;
  shortLabelTh: string;
  shortLabelEn: string;
  sortRank: number;
  isCustom?: boolean;
  isUnspecified?: boolean;
}

export interface FloorDepartmentGroup<T extends DepartmentLike = DepartmentLike>
  extends NormalizedFloorInfo {
  departments: T[];
}

export interface ParsedDepartmentContact {
  kind: "callable" | "extension" | "none";
  /** Clean display text (e.g. "1669 / 042-176-000", "042-176-000", or "4905") */
  displayText: string;
  /** Dialable `tel:` URI only when `kind === "callable"` */
  telHref: string | null;
}

const THAI_DIGIT_RE = /[\u0E50-\u0E59]/g;
const DASH_VARIANT_RE = /[\u2012\u2013\u2014\u2015\u2212]/g;

const UNSPECIFIED_TOKENS = new Set([
  "",
  "-",
  "ไม่ระบุ",
  "ไม่ระบุชั้น",
  "ทั่วไป",
  "unspecified",
  "unspecified floor",
  "general",
  "n/a",
]);

const CALLABLE_HOTLINES = new Set([
  "1669",
  "191",
  "199",
  "1155",
  "1323",
  "1330",
  "1422",
  "1506",
  "1646",
  "1667",
  "1668",
  "1719",
]);

const TIER_0_ER_RE = /\ber\b|ฉุกเฉิน|อุบัติเหตุ|emergency/i;
const TIER_1_OPD_RE = /\bopd\b|ผู้ป่วยนอก|คัดกรอง|เวชระเบียน|outpatient|triage/i;
const TIER_3_SUPPORT_RE =
  /รปภ\.?|รักษาความปลอดภัย|พ\.ร\.บ\.?|ธุรการ|พัสดุ|ซักฟอก|ห้องเครื่อง|\bsecurity\b/i;

function thaiDigitsToArabic(input: string): string {
  return input.replace(THAI_DIGIT_RE, (ch) =>
    String(ch.charCodeAt(0) - 0x0e50)
  );
}

function normalizeRawText(raw?: string | null): string {
  if (!raw) return "";
  return thaiDigitsToArabic(String(raw))
    .replace(DASH_VARIANT_RE, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts a callable `tel:` URI from a single phone segment if it is a known
 * Thai emergency hotline or an external phone number (>= 9 digits).
 */
function extractCallableTelHref(segment: string): string | null {
  const trimmed = segment.trim();
  if (!trimmed) return null;

  // Ignore segments that explicitly start as internal extensions (e.g. "ต่อ 4905", "Ext. 4905")
  if (/^(?:ต่อ|ext\.?|extension)\s*/i.test(trimmed)) {
    return null;
  }

  // Strip trailing extension note (e.g. "042-711-615 ต่อ 1234" -> "042-711-615")
  const primaryPart = trimmed
    .split(/(?:ต่อ|ext\.?|extension|\bx\b)/i)[0]
    ?.trim();
  if (!primaryPart) return null;

  const dialable = primaryPart.replace(/(?!^\+)[^0-9]/g, "");
  const digitsOnly = dialable.replace(/\D/g, "");
  if (!digitsOnly) return null;

  if (CALLABLE_HOTLINES.has(digitsOnly) || digitsOnly.length >= 9) {
    return `tel:${dialable}`;
  }

  return null;
}

/**
 * Classifies a raw department phone field into a callable external/emergency number,
 * a non-callable internal hospital extension, or none.
 * Handles slash-separated numbers like "1669 / 042-176-000" safely by splitting on `/`
 * before extracting the first callable `tel:` target.
 */
export function parseDepartmentContact(
  rawPhone?: string | null
): ParsedDepartmentContact {
  const cleaned = normalizeRawText(rawPhone);
  if (!cleaned || cleaned === "-" || cleaned.toLowerCase() === "n/a") {
    return { kind: "none", displayText: "", telHref: null };
  }

  // Split by `/` first so dual numbers ("1669 / 042-176-000") never concatenate digits
  const segments = cleaned.split(/\s*\/\s*/).filter(Boolean);
  for (const segment of segments) {
    const telHref = extractCallableTelHref(segment);
    if (telHref) {
      return {
        kind: "callable",
        displayText: cleaned,
        telHref,
      };
    }
  }

  // Internal hospital extension (e.g. "4905", "ต่อ 4905", "Ext. 4905", "4902-3/4906-7")
  const strippedExt = cleaned
    .replace(/^(?:โทร\.?\s*)?(?:ต่อ|ext\.?|extension)\s*/i, "")
    .trim();

  if (!strippedExt) {
    return { kind: "none", displayText: "", telHref: null };
  }

  return {
    kind: "extension",
    displayText: strippedExt,
    telHref: null,
  };
}

/**
 * Normalizes a raw floor label into a canonical floor group descriptor
 * with bilingual labels, compact short labels, and a natural ascending sort rank.
 */
export function normalizeFloorInfo(
  rawFloor?: string | null
): NormalizedFloorInfo {
  const cleaned = normalizeRawText(rawFloor);
  const lower = cleaned.toLowerCase();

  if (UNSPECIFIED_TOKENS.has(lower)) {
    return {
      key: "UNSPECIFIED",
      labelTh: "ไม่ระบุชั้น",
      labelEn: "Unspecified floor",
      shortLabelTh: "ไม่ระบุ",
      shortLabelEn: "N/A",
      sortRank: 1_000_000,
      isUnspecified: true,
    };
  }

  // Basement: "ชั้นใต้ดิน", "ใต้ดิน", "Basement", "B", "ชั้น B", "Floor B"
  if (
    /^(?:ชั้น)?ใต้ดิน$/.test(cleaned) ||
    /^(?:basement|b|ชั้น\s*b|floors?\s*b|fl\.?\s*b)$/i.test(cleaned)
  ) {
    return {
      key: "B",
      labelTh: "ชั้นใต้ดิน",
      labelEn: "Basement",
      shortLabelTh: "ใต้ดิน",
      shortLabelEn: "B",
      sortRank: -100,
    };
  }

  // Numbered basement: "B1", "ชั้น B1", "Floor B1", "ชั้นใต้ดิน 1", "Basement 2"
  const numberedBasement = cleaned.match(
    /^(?:(?:ชั้น\s*|floors?\s*|fl\.?\s*)?b\s*(\d+)|(?:(?:ชั้น)?ใต้ดิน|basement)\s*(\d+))$/i
  );
  if (numberedBasement) {
    const level = parseInt(numberedBasement[1] || numberedBasement[2], 10);
    return {
      key: `B${level}`,
      labelTh: `ชั้น B${level}`,
      labelEn: `Floor B${level}`,
      shortLabelTh: `B${level}`,
      shortLabelEn: `B${level}`,
      sortRank: -90 + level,
    };
  }

  // Ground floor: "G", "ชั้น G", "Floor G", "Ground", "Ground Floor"
  if (
    /^(?:(?:ชั้น|floors?|fl\.?)\s*)?g$/i.test(cleaned) ||
    /^ground(?:\s+floor)?$/i.test(cleaned)
  ) {
    return {
      key: "G",
      labelTh: "ชั้น G",
      labelEn: "Floor G",
      shortLabelTh: "ชั้น G",
      shortLabelEn: "G",
      sortRank: 0,
    };
  }

  // Mezzanine floor: "M", "ชั้น M", "Floor M", "Mezzanine", "ชั้นลอย"
  if (
    /^(?:(?:ชั้น|floors?|fl\.?)\s*)?m$/i.test(cleaned) ||
    /^mezzanine$/i.test(cleaned) ||
    /^ชั้นลอย$/.test(cleaned)
  ) {
    return {
      key: "M",
      labelTh: "ชั้น M",
      labelEn: "Floor M",
      shortLabelTh: "ชั้น M",
      shortLabelEn: "M",
      sortRank: 5,
    };
  }

  // Strip common Thai/English floor prefixes before checking numeric / range patterns
  const stripped = cleaned
    .replace(/^(?:ชั้น|floors?|fl\.?)\s*/i, "")
    .trim();

  // Single numeric floor: "1", "ชั้น 1", "ชั้น1", "Floor 1", "10"
  const singleNum = stripped.match(/^(\d+)$/);
  if (singleNum) {
    const n = parseInt(singleNum[1], 10);
    return {
      key: String(n),
      labelTh: `ชั้น ${n}`,
      labelEn: `Floor ${n}`,
      shortLabelTh: `ชั้น ${n}`,
      shortLabelEn: `F${n}`,
      sortRank: n * 10,
    };
  }

  // Floor range: "4-5", "ชั้น 4–5", "Floors 4 - 5"
  const rangeNum = stripped.match(/^(\d+)\s*-\s*(\d+)$/);
  if (rangeNum) {
    const start = parseInt(rangeNum[1], 10);
    const end = parseInt(rangeNum[2], 10);
    const key = `${start}-${end}`;
    return {
      key,
      labelTh: `ชั้น ${key}`,
      labelEn: `Floors ${key}`,
      shortLabelTh: `ชั้น ${key}`,
      shortLabelEn: `F${key}`,
      sortRank: start * 10 + 5 + end * 0.001,
    };
  }

  // Non-empty custom floor label (e.g. "ชั้นดาดฟ้า", "Rooftop") — preserved before "ไม่ระบุชั้น"
  const shortCustom = stripped || cleaned;
  return {
    key: `CUSTOM:${lower}`,
    labelTh: cleaned,
    labelEn: cleaned,
    shortLabelTh: shortCustom,
    shortLabelEn: shortCustom,
    sortRank: 900_000,
    isCustom: true,
  };
}

/**
 * Returns the canonical floor group key for a selected department so UI lists
 * can reliably highlight and scroll to the matching floor card.
 */
export function getFloorKeyForDepartment(
  dept?: Pick<DepartmentLike, "floor"> | null
): string | null {
  if (!dept) return null;
  return normalizeFloorInfo(dept.floor).key;
}

function normalizeDepartmentNameForMatch(name?: string | null): string {
  return normalizeRawText(name).toLowerCase();
}

/**
 * Checks whether two department entries refer to the same department,
 * matching by positive numeric ID first and falling back to normalized
 * name + canonical floor key so API refreshes or alias remaps still match.
 */
export function isSameDepartment(
  a?: DepartmentLike | null,
  b?: DepartmentLike | null
): boolean {
  if (!a || !b) return false;

  const numA = parseNumericId(a.id);
  const numB = parseNumericId(b.id);
  if (numA !== null && numA > 0 && numB !== null && numB > 0) {
    if (numA === numB) return true;
  }

  const nameA = normalizeDepartmentNameForMatch(a.name || a.name_en);
  const nameB = normalizeDepartmentNameForMatch(b.name || b.name_en);
  if (!nameA || !nameB || nameA !== nameB) {
    return false;
  }

  const floorKeyA = getFloorKeyForDepartment(a);
  const floorKeyB = getFloorKeyForDepartment(b);
  return floorKeyA !== null && floorKeyA === floorKeyB;
}

/**
 * Finds the matching department in a (possibly API-refreshed) department list.
 * Prefers exact positive ID match, then falls back to normalized name + floor key.
 */
export function findMatchingDepartment<T extends DepartmentLike>(
  departments: readonly T[] | null | undefined,
  target?: DepartmentLike | null
): T | null {
  if (!target || !departments || departments.length === 0) return null;

  const targetId = parseNumericId(target.id);
  if (targetId !== null && targetId > 0) {
    const byId = departments.find((d) => {
      const id = parseNumericId(d?.id);
      return id !== null && id > 0 && id === targetId;
    });
    if (byId) return byId;
  }

  const targetName = normalizeDepartmentNameForMatch(
    target.name || target.name_en
  );
  const targetFloorKey = getFloorKeyForDepartment(target);
  if (!targetName || targetFloorKey === null) return null;

  return (
    departments.find((d) => {
      if (!d) return false;
      const dName = normalizeDepartmentNameForMatch(d.name || d.name_en);
      if (!dName || dName !== targetName) return false;
      return getFloorKeyForDepartment(d) === targetFloorKey;
    }) ?? null
  );
}

/**
 * Determines whether a selected department belongs to the given building
 * (either via matching `node_id` or via membership in `building.departments`).
 */
export function doesDepartmentBelongToBuilding<T extends DepartmentLike>(
  dept: DepartmentLike | null | undefined,
  building: BuildingWithDepartmentsLike<T> | null | undefined
): boolean {
  if (!dept || !building) return false;
  if (
    typeof dept.node_id === "number" &&
    dept.node_id > 0 &&
    dept.node_id === building.id
  ) {
    return true;
  }
  return findMatchingDepartment(building.departments, dept) !== null;
}

/**
 * Resolves the next `selectedTargetDepartment` when routing to `nextBuilding`.
 * - If `explicitDept` is provided (non-undefined): uses it (or clears if `null`),
 *   re-syncing against `nextBuilding.departments` when available.
 * - If `explicitDept` is `undefined`: preserves `currentDept` if and only if it
 *   belongs to `nextBuilding` (never clearing when `nextBuilding.departments` is
 *   temporarily empty/partial), and clears to `null` when switching buildings.
 */
export function resolveNextTargetDepartment<T extends DepartmentLike>(
  currentDept: T | null | undefined,
  nextBuilding: BuildingWithDepartmentsLike<T> | null | undefined,
  explicitDept?: T | null
): T | null {
  if (!nextBuilding) return null;

  if (explicitDept !== undefined) {
    if (explicitDept === null) return null;
    return (
      findMatchingDepartment(nextBuilding.departments, explicitDept) ??
      explicitDept
    );
  }

  if (!currentDept) return null;
  if (!doesDepartmentBelongToBuilding(currentDept, nextBuilding)) {
    return null;
  }
  return (
    findMatchingDepartment(nextBuilding.departments, currentDept) ?? currentDept
  );
}

/**
 * Computes which floor keys should start expanded in an arrival collapsible
 * accordion:
 * - When a destination floor is highlighted (`highlightFloorKey` exists in `floorKeys`),
 *   expands ONLY that destination floor so all other floors stay neatly collapsed.
 * - When no specific department/floor was chosen, expands only the first floor
 *   (e.g. Floor 1) and keeps the remaining floors collapsed.
 */
export function getInitialExpandedFloorKeys(
  floorKeys: readonly string[],
  highlightFloorKey?: string | null
): string[] {
  if (!floorKeys || floorKeys.length === 0) return [];
  if (highlightFloorKey && floorKeys.includes(highlightFloorKey)) {
    return [highlightFloorKey];
  }
  return [floorKeys[0]];
}

/**
 * Returns clinical display priority tier within a floor so primary care services
 * (ER, OPD) appear first and support/security offices stay at the bottom.
 */
export function getDepartmentPriorityRank(dept: DepartmentLike): number {
  const haystack = `${dept.name || ""} ${dept.name_en || ""}`.trim();
  if (!haystack) return 2;
  if (TIER_0_ER_RE.test(haystack)) return 0;
  if (TIER_1_OPD_RE.test(haystack)) return 1;
  if (TIER_3_SUPPORT_RE.test(haystack)) return 3;
  return 2;
}

function parseNumericId(id: number | string | null | undefined): number | null {
  if (typeof id === "number" && Number.isFinite(id)) return id;
  if (typeof id === "string" && id.trim() !== "") {
    const n = Number(id.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function compareDepartmentsDeterministic<T extends DepartmentLike>(
  a: { item: T; index: number },
  b: { item: T; index: number }
): number {
  const tierA = getDepartmentPriorityRank(a.item);
  const tierB = getDepartmentPriorityRank(b.item);
  if (tierA !== tierB) {
    return tierA - tierB;
  }

  const nameA = (a.item.name || a.item.name_en || "").trim();
  const nameB = (b.item.name || b.item.name_en || "").trim();
  if (nameA !== nameB) {
    return nameA.localeCompare(nameB, "th", { numeric: true, sensitivity: "base" });
  }

  const numA = parseNumericId(a.item.id);
  const numB = parseNumericId(b.item.id);
  if (numA !== null && numB !== null && numA !== numB) {
    return numA - numB;
  }
  if (numA !== null && numB === null) return -1;
  if (numA === null && numB !== null) return 1;

  const strA = a.item.id != null ? String(a.item.id).trim() : "";
  const strB = b.item.id != null ? String(b.item.id).trim() : "";
  if (strA && strB && strA !== strB) {
    return strA.localeCompare(strB);
  }

  return a.index - b.index;
}

/**
 * Groups departments by normalized floor, sorts floor groups in natural ascending order,
 * prioritizes primary clinical services (ER -> OPD -> clinics -> support) within each floor
 * with deterministic tie-breaking, and omits empty floors.
 */
export function groupDepartmentsByFloor<T extends DepartmentLike>(
  departments: readonly T[] | null | undefined
): FloorDepartmentGroup<T>[] {
  if (!departments || departments.length === 0) {
    return [];
  }

  const groupMap = new Map<
    string,
    { info: NormalizedFloorInfo; entries: { item: T; index: number }[] }
  >();

  departments.forEach((dept, index) => {
    if (!dept) return;
    const info = normalizeFloorInfo(dept.floor);
    const existing = groupMap.get(info.key);
    if (existing) {
      existing.entries.push({ item: dept, index });
    } else {
      groupMap.set(info.key, { info, entries: [{ item: dept, index }] });
    }
  });

  return Array.from(groupMap.values())
    .filter((g) => g.entries.length > 0)
    .sort((a, b) => {
      if (a.info.sortRank !== b.info.sortRank) {
        return a.info.sortRank - b.info.sortRank;
      }
      return a.info.key.localeCompare(b.info.key);
    })
    .map(({ info, entries }) => ({
      ...info,
      departments: entries
        .sort(compareDepartmentsDeterministic)
        .map((e) => e.item),
    }));
}
