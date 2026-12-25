import type { Category, Department, MapNode } from "./api";
import {
  getBuildingName, getBuildingSearchAliases, getDepartmentName,
  getCategoryName, translateFloor, translateText, type TranslationLang,
} from "./hospitalTranslations";

export interface RankedBuildingMatch {
  building: MapNode;
  matchedDepartment?: Department;
  score: number;
  snippet?: string;
}

export interface SearchSuggestion extends RankedBuildingMatch {
  id: string;
  primaryText: string;
  secondaryText: string;
  matchType: "building" | "department";
}

const officialAliases = [
  { name: /^อาคารร่มเย็น(?:\s|\(|$)/, aliases: ["ตึก 10 ชั้น", "ตึกร่มเย็น"] },
  { name: /^อาคารร่มธรรม(?:\s|\(|$)/, aliases: ["ตึกร่มธรรม", "ตึก 8 ชั้น"] },
  { name: /^อาคารใจภักดี$/, aliases: ["ตึกใจภักดี"] },
];

// Resolve ties for the two broad campus queries before applying the six-row limit.
function prefixOrder(building: MapNode, query: string) {
  const index = query === "ตึก"
    ? officialAliases.findIndex(entry => entry.name.test(building.name))
    : query === "อาคาร"
      ? ["อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก", "อาคารหัวใจเพื่อแผ่นดิน", "อาคารรังสีรักษา"].indexOf(building.name)
      : -1;
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

const separators = /[-_\/().,•\[\]\s]+/g;
export function normalizeSearchText(input: string): string {
  return input.toLowerCase().replace(/[\u0E47-\u0E4C]/g, "").replace(separators, " ").trim();
}

// Keep offsets in the original string even when Thai tone marks are omitted.
export function searchRanges(text: string, query: string): [number, number][] {
  const tokens = normalizeSearchText(query).split(" ").filter(Boolean);
  if (!tokens.length) return [];
  const escaped = tokens.sort((a, b) => b.length - a.length).map(token =>
    token.split("").map(c => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[\\u0E47-\\u0E4C]*").join("")
  );
  return Array.from(text.matchAll(new RegExp(escaped.join("|"), "gi")), m => [m.index, m.index + m[0].length]);
}

function excerpt(text: string, term: string): string {
  const [start, end] = searchRanges(text, term)[0] ?? [0, 0];
  const offset = Math.max(0, start - 24);
  const boundary = text.indexOf(" ", offset);
  const left = offset && boundary >= offset && boundary < start ? boundary + 1 : offset;
  const right = Math.min(text.length, end + 36);
  return (left ? "…" : "") + text.slice(left, right).trim() + (right < text.length ? "…" : "");
}

function contains(text: string, term: string) {
  // Short codes such as ER should not match the end of "Center".
  return /^[a-z]{1,3}$/.test(term)
    ? text.split(" ").some(word => word.startsWith(term))
    : text.includes(term);
}

const legacyLabels = [
  "อาคาร", "ตึก", "building", "ตึก 8 ชั้น / เฉพาะทาง", "เด็ก / สูติฯ (ตึกร่มเย็น)",
  "ฉุกเฉิน / OPD", "ตรวจ / รังสี / กายภาพ", "ศูนย์หัวใจเพื่อแผ่นดิน", "อาคารบริการและสนับสนุน",
];

function buildingKeywords(b: MapNode, excluded: Set<string>) {
  const embedded = new Set([b.name, b.badge_label ?? "", ...(b.departments ?? []).map(d => d.name)]
    .flatMap(value => value.split(/[,|\n;•]+/)).map(normalizeSearchText));
  return [b.keywords, b.keywords_en ?? "", ...getBuildingSearchAliases(b)]
    .flatMap(value => (value || "").split(/[,|\n;•]+/))
    .map(normalizeSearchText)
    .filter(value => value && !excluded.has(value) && !embedded.has(value));
}

function matchDestination(
  building: MapNode, department: Department | undefined, query: string,
  buildingNames: string[], keywords: string[]
): RankedBuildingMatch | undefined {
  const names = department
    ? [department.name, getDepartmentName(department, "en")].map(normalizeSearchText)
    : buildingNames;
  const match = { building, matchedDepartment: department };
  if (names.includes(query)) return { ...match, score: department ? 80 : 100 };
  if (names.some(n => n.startsWith(query))) return { ...match, score: department ? 70 : 90 };

  const descriptions = (department ? [department.description] : [building.description, building.indoor_guide])
    .flatMap(value => value?.split(/\n+/) ?? []).map(line => line.trim()).filter(Boolean);
  let score = 60;
  let snippet: string | undefined;
  let ownMatch = false;
  for (const term of query.split(" ")) {
    if (names.some(name => contains(name, term))) {
      ownMatch = true;
      continue;
    }
    // Parent names can narrow a department search, never create a match by themselves.
    if (department && buildingNames.some(name => contains(name, term))) continue;
    const line = descriptions.find(value => contains(normalizeSearchText(value), term));
    if (line) {
      ownMatch = true;
      score = Math.min(score, 40);
      snippet ??= excerpt(line, term);
      continue;
    }
    if (!department && keywords.some(k => contains(k, term))) {
      ownMatch = true;
      score = 20;
      continue;
    }
    return;
  }
  if (ownMatch) return { ...match, score, snippet };
}

function rankDestinations(buildings: MapNode[], query: string, categories: Category[] = []) {
  const q = normalizeSearchText(query);
  if (!q) return [];
  const excluded = new Set([...legacyLabels, ...categories.flatMap(c => [c.name, c.name_en ?? ""])]
    .map(normalizeSearchText));
  const results = new Map<string, RankedBuildingMatch>();
  function add(key: string, item?: RankedBuildingMatch) {
    if (item && item.score > (results.get(key)?.score ?? 0)) results.set(key, item);
  }
  for (const b of buildings) {
    const aliases = officialAliases.find(entry => entry.name.test(b.name))?.aliases ?? [];
    const names = [b.name, getBuildingName(b, "en"), ...aliases].map(normalizeSearchText);
    add(String(b.id), matchDestination(b, undefined, q, names, buildingKeywords(b, excluded)));
    for (const d of b.departments ?? []) {
      add(`${b.id}:${d.id}`, matchDestination(b, d, q, names, []));
    }
  }
  return [...results.values()].sort((a, b) => b.score - a.score ||
    prefixOrder(a.building, q) - prefixOrder(b.building, q) || a.building.name.localeCompare(b.building.name, "th"));
}

export function findMatchingDepartments(building: MapNode, query: string): Department[] {
  return rankDestinations([building], query).flatMap(m => m.matchedDepartment ?? []);
}

export function rankBuildingsByQuery(buildings: MapNode[], query: string, categories?: Category[]): RankedBuildingMatch[] {
  if (!normalizeSearchText(query)) return buildings.map(building => ({ building, score: 100 }));
  const best = new Map<number, RankedBuildingMatch>();
  for (const item of rankDestinations(buildings, query, categories)) {
    if (!best.has(item.building.id)) best.set(item.building.id, item);
  }
  return [...best.values()];
}

export function buildSearchSuggestions(
  buildings: MapNode[], query: string, limit = 6, lang: TranslationLang = "th", categories: Category[] = []
): SearchSuggestion[] {
  return rankDestinations(buildings, query, categories).slice(0, limit).map(item => {
    const { building: b, matchedDepartment: d, snippet } = item;
    const name = getBuildingName(b, lang);
    const floor = d?.floor?.trim().replace(/^(ชั้น|floors?)\s*/i, "");
    const location = floor && !/ไม่มีชั้น|ไม่ระบุ|^-$/.test(floor) ? translateFloor("ชั้น " + floor, lang) : "";
    const category = categories.find(c => c.id === b.category_id);
    const summary = (b.description || b.indoor_guide || "").trim().split("\n")[0];
    const details = [
      category ? getCategoryName(category, lang) : translateText(b.badge_label, lang),
      b.floor_range && translateFloor("ชั้น " + b.floor_range, lang),
    ];
    return {
      ...item,
      id: d ? `dept-${b.id}-${d.id}` : `building-${b.id}`,
      matchType: d ? "department" : "building",
      primaryText: d ? getDepartmentName(d, lang) : name,
      secondaryText: d ? [name, location, snippet].filter(Boolean).join(" · ")
        : snippet || translateText(summary, lang) || details.filter(Boolean).join(" · "),
    };
  });
}

export const QUICK_SEARCH_TERMS = [
  "ตึกร่มเย็น",
  "ตึกร่มธรรม",
  "ฉุกเฉิน ER",
  "หัวใจเพื่อแผ่นดิน",
  "รังสีรักษา / MRI",
  "ศัลยกรรม คลอดผ่าตัด",
  "วิเคราะห์ วิจัย บำบัด",
  "ล้างไต / เอ็กซ์เรย์",
];
