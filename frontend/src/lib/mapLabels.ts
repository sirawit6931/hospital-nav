/**
 * Pure, testable helpers for public map building label hierarchy,
 * collision priority (`symbol-sort-key`), and concise 2-line Thai/English formatting.
 *
 * NOTE: These helpers format labels ONLY for the map canvas (`display_label`).
 * Official building names in the database, search results, and detail views remain untouched.
 */

export type BuildingLabelTier = 1 | 2;

export interface BuildingLabelTierInput {
  id?: string | null;
  name?: string | null;
  short_name?: string | null;
  category?: string | null;
  priority?: number | null;
  is_target?: boolean | null;
  is_selected?: boolean | null;
  is_blank?: boolean | null;
  linked_node_id?: number | null;
}

export interface FormatMapBuildingLabelOptions {
  shortName?: string | null;
  mode?: "overview" | "detail";
  isDisabled?: boolean;
  lang?: "th" | "en";
  maxLines?: number;
}

/**
 * Known Tier 1 (Primary) landmark / major clinical building IDs in `sakon-hospital-3d.json`.
 */
const PRIMARY_BUILDING_IDS = new Set<string>([
  "osm-845571710", // อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก
  "bldg-romyen-10f", // ตึก 10 ชั้น (ตึกร่มเย็น)
  "bldg-romtham-8f", // ตึกร่มธรรม (ตึก 8 ชั้น)
  "bldg-heart-center", // อาคารหัวใจเพื่อแผ่นดิน
  "bldg-radiology-mri", // อาคารรังสีรักษา
  "bldg-surgery-delivery", // อาคารศัลยกรรม คลอดผ่าตัด
  "bldg-analysis-therapy", // อาคารวิเคราะห์ วิจัย บำบัด
  "osm-532954453", // โบสถ์หลวงพ่อเลไลย์ / โบสถ์หลวงพ่อองค์ดำ
  "osm-532954455", // อาคารไตเทียมเอกชน
]);

/**
 * Regex matchers for Tier 1 (Primary) landmark / major clinical buildings by Thai or English name.
 */
const PRIMARY_BUILDING_NAME_PATTERNS: RegExp[] = [
  /อุบัติเหตุฉุกเฉิน/i,
  /ตึกร่มเย็น|ตึก\s*10\s*ชั้น|10\s*ชั้น/i,
  /ตึกร่มธรรม|ตึก\s*8\s*ชั้น|8\s*ชั้น/i,
  /หัวใจเพื่อแผ่นดิน/i,
  /รังสีรักษา/i,
  /ศัลยกรรม.*(คลอด|ผ่าตัด)|คลอดผ่าตัด/i,
  /วิเคราะห์.*วิจัย/i,
  /โบสถ์หลวงพ่อ/i,
  /ไตเทียมเอกชน/i,
  // English equivalents for EN mode
  /emergency\s*(&|and)?\s*outpatient|emergency\s*(er|department)/i,
  /rom\s*yen|10[-\s]?story|10[-\s]?floor/i,
  /rom\s*tham|8[-\s]?story|8[-\s]?floor/i,
  /heart\s*center|heart\s*for\s*the\s*nation/i,
  /radiotherapy|radiation\s*oncology/i,
  /surgery\s*(&|and)?\s*delivery/i,
  /analysis.*research|diagnostic.*therapy/i,
  /luang\s*pho.*chapel|hospital\s*chapel/i,
  /private\s*(hemo)?dialysis/i,
];

/**
 * Thai combining vowel / tone marks (non-spacing characters that must never be split from their base).
 */
const THAI_COMBINING_RE = /^[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]$/;

/**
 * Splits a string into grapheme-safe clusters so Thai upper/lower vowels and tone marks
 * always stay attached to their base consonant.
 */
function splitThaiClusters(text: string): string[] {
  const clusters: string[] = [];
  for (const ch of text) {
    if (THAI_COMBINING_RE.test(ch) && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
    } else {
      clusters.push(ch);
    }
  }
  return clusters;
}

/**
 * Visual width in base grapheme clusters (ignoring Thai non-spacing tone/vowel marks).
 */
export function visualCharLength(text: string): number {
  return splitThaiClusters(text).length;
}

/**
 * Truncates text cleanly to at most `maxVisualChars` Thai-safe grapheme clusters.
 */
function truncateThaiSafe(text: string, maxVisualChars: number): string {
  const clusters = splitThaiClusters(text.trim());
  if (clusters.length <= maxVisualChars) return text.trim();
  const sliced = clusters
    .slice(0, Math.max(1, maxVisualChars - 1))
    .join("")
    .trimEnd();
  return `${sliced}…`;
}

/**
 * Classifies a building label into Tier 1 (Primary landmark/clinical) or Tier 2 (Secondary/support).
 * Target, selected, ER, and custom admin-labeled blank blocks are always promoted to Tier 1.
 */
export function classifyBuildingLabelTier(
  input: BuildingLabelTierInput
): BuildingLabelTier {
  if (input.is_target || input.is_selected) return 1;
  if (input.category === "er") return 1;
  if (input.is_blank && input.short_name?.trim()) return 1;

  const id = (input.id || "").trim();
  if (id && PRIMARY_BUILDING_IDS.has(id)) return 1;

  const combinedName = `${input.name || ""} ${input.short_name || ""}`.trim();
  if (combinedName) {
    for (const pattern of PRIMARY_BUILDING_NAME_PATTERNS) {
      if (pattern.test(combinedName)) {
        return 1;
      }
    }
  }

  return 2;
}

/**
 * Computes MapLibre `symbol-sort-key` (smaller = higher placement priority).
 * Guarantees Target (0) < Selected (1) < Tier 1 (10-12) < Tier 2 linked (20) < Tier 2 support (30).
 */
export function computeBuildingLabelSortKey(
  input: BuildingLabelTierInput,
  tier?: BuildingLabelTier
): number {
  if (input.is_target) return 0;
  if (input.is_selected) return 1;
  const resolvedTier = tier ?? classifyBuildingLabelTier(input);
  if (resolvedTier === 1) {
    return input.linked_node_id ? 10 : 12;
  }
  return input.linked_node_id ? 20 : 30;
}

/**
 * Natural Thai phrase break tokens used when a long Thai compound name has no spaces.
 */
const THAI_COMPOUND_BREAK_TOKENS = [
  "และ",
  "เพื่อ",
  "ผู้ป่วย",
  "รักษา",
  "บำบัด",
  "สกลนคร",
  "ชั้นคลินิก",
  "การแพทย์",
];

/**
 * Balances a single-line string into at most 2 clean lines without breaking Thai combining marks.
 */
function wrapIntoTwoBalancedLines(
  text: string,
  lang: "th" | "en"
): string {
  const clean = text.trim();
  const visLen = visualCharLength(clean);
  const singleLineThreshold = lang === "en" ? 20 : 16;

  if (visLen <= singleLineThreshold) {
    return clean;
  }

  // 1. Prefer splitting at an existing space closest to the visual midpoint
  const spaceIndices: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] === " ") spaceIndices.push(i);
  }

  if (spaceIndices.length > 0) {
    let bestIdx = -1;
    let bestScore = Infinity;
    for (const idx of spaceIndices) {
      const left = clean.slice(0, idx).trim();
      const right = clean.slice(idx + 1).trim();
      if (!left || !right) continue;
      const leftLen = visualCharLength(left);
      const rightLen = visualCharLength(right);
      // Avoid tiny dangling fragments (< 3 visual chars)
      if (leftLen < 3 || rightLen < 3) continue;
      const diff = Math.abs(leftLen - rightLen);
      if (diff < bestScore) {
        bestScore = diff;
        bestIdx = idx;
      }
    }
    if (bestIdx !== -1) {
      return `${clean.slice(0, bestIdx).trim()}\n${clean.slice(bestIdx + 1).trim()}`;
    }
  }

  // 2. For long Thai compound names without spaces (e.g., "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก"),
  //    split right before a natural Thai phrase boundary closest to the visual midpoint.
  if (lang === "th") {
    let bestIdx = -1;
    let bestScore = Infinity;
    for (const token of THAI_COMPOUND_BREAK_TOKENS) {
      let searchFrom = 1;
      while (searchFrom < clean.length) {
        const idx = clean.indexOf(token, searchFrom);
        if (idx === -1) break;
        const left = clean.slice(0, idx).trim();
        const right = clean.slice(idx).trim();
        const leftLen = visualCharLength(left);
        const rightLen = visualCharLength(right);
        if (leftLen >= 5 && rightLen >= 4) {
          const diff = Math.abs(leftLen - rightLen);
          if (diff < bestScore) {
            bestScore = diff;
            bestIdx = idx;
          }
        }
        searchFrom = idx + token.length;
      }
    }
    if (bestIdx !== -1) {
      return `${clean.slice(0, bestIdx).trim()}\n${clean.slice(bestIdx).trim()}`;
    }
  }

  // 3. Fallback: keep intact if moderately short, or softly cap if excessively long
  const maxSingleLine = lang === "en" ? 28 : 24;
  return visLen > maxSingleLine ? truncateThaiSafe(clean, maxSingleLine) : clean;
}

/**
 * Formats a building name cleanly for the public map canvas:
 * - Shortens verbose slash-separated names in `overview` mode (e.g. "อาคารดอกลำดวน / อาชีวอนามัย / ..." -> "อาคารดอกลำดวน")
 * - Preserves patient-friendly parenthetical nicknames neatly on 2 balanced lines (e.g. "ตึก 10 ชั้น\n(ตึกร่มเย็น)")
 * - Caps output to at most `maxLines` (default 2) lines while preserving Thai tone marks & vowels.
 */
export function formatMapBuildingLabel(
  rawName: string,
  options: FormatMapBuildingLabelOptions = {}
): string {
  const {
    shortName,
    mode = "overview",
    isDisabled: explicitDisabled,
    lang = "th",
    maxLines = 2,
  } = options;

  const normalize = (s: string) =>
    s
      .replace(/\r?\n+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  let working = normalize(rawName || "");
  if (!working && shortName) {
    working = normalize(shortName);
  }
  if (!working) return "";

  // Detect and strip existing disabled suffixes so formatting is idempotent
  let isDisabled = Boolean(explicitDisabled);
  const disabledSuffixRe =
    /\s*\((ปิดใช้งาน|Temporarily Closed|Closed)\)\s*$/i;
  if (disabledSuffixRe.test(working)) {
    isDisabled = true;
    working = working.replace(disabledSuffixRe, "").trim();
  }

  // In overview mode, shorten overly verbose slash-separated names
  if (mode === "overview" && working.includes("/")) {
    const cleanShort = shortName
      ? normalize(shortName).replace(disabledSuffixRe, "").trim()
      : "";
    if (
      cleanShort &&
      !cleanShort.includes("/") &&
      visualCharLength(cleanShort) <= 24
    ) {
      working = cleanShort;
    } else {
      const firstSegment = working
        .split("/")
        .map((part) => part.trim())
        .find((part) => part.length > 0);
      if (firstSegment) {
        working = firstSegment;
      }
    }
  }

  const maxLineCount = Math.max(1, maxLines);
  let lines: string[] = [];

  // Preserve parenthetical nicknames neatly balanced on 2 lines (e.g. "ตึก 10 ชั้น (ตึกร่มเย็น)")
  const parenMatch = working.match(/^(.*?)\s*(\([^()]+\))$/);
  if (parenMatch && maxLineCount >= 2) {
    const basePart = parenMatch[1].trim();
    const parenPart = parenMatch[2].trim();
    if (basePart && parenPart) {
      const combinedVis = visualCharLength(basePart) + visualCharLength(parenPart) + 1;
      if (combinedVis > 12 || visualCharLength(parenPart) >= 5) {
        lines = [
          truncateThaiSafe(basePart, lang === "en" ? 26 : 22),
          truncateThaiSafe(parenPart, lang === "en" ? 26 : 22),
        ];
      } else {
        lines = [working];
      }
    }
  }

  if (lines.length === 0) {
    if (maxLineCount === 1) {
      lines = [truncateThaiSafe(working, lang === "en" ? 26 : 22)];
    } else {
      lines = wrapIntoTwoBalancedLines(working, lang).split("\n");
    }
  }

  // Cap lines strictly to maxLineCount
  if (lines.length > maxLineCount) {
    lines = lines.slice(0, maxLineCount);
  }

  // Append disabled indicator without exceeding maxLineCount
  if (isDisabled) {
    const suffix = lang === "en" ? "(Closed)" : "(ปิดใช้งาน)";
    if (lines.length < maxLineCount) {
      lines.push(suffix);
    } else {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${suffix}`;
    }
  }

  return lines.join("\n");
}
