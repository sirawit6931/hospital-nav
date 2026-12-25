/**
 * Pure helper utilities shared across Admin UI pages and components.
 * Kept free of React, DOM, and Next.js imports so `npm test` (node --test)
 * can import and verify them directly.
 */

export const SUPPORTED_ROLLBACK_ENTITIES = [
  "node",
  "edge",
  "department",
  "category",
  "map_legend",
  "map_version",
] as const;

export type SupportedRollbackEntity =
  (typeof SUPPORTED_ROLLBACK_ENTITIES)[number];

const SUPPORTED_ROLLBACK_ENTITY_SET = new Set<string>(
  SUPPORTED_ROLLBACK_ENTITIES
);

export interface RollbackEligibleLogLike {
  entity_type?: string | null;
  action_type?: string | null;
  is_rolled_back?: boolean | null;
  before_json?: unknown;
}

function isEmptyJsonSnapshot(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" || trimmed === "null" || trimmed === "{}";
  }
  if (Array.isArray(value)) return false;
  if (typeof value === "object") {
    return Object.keys(value as Record<string, unknown>).length === 0;
  }
  return false;
}

/**
 * Mirrors backend `RollbackAuditLog` eligibility rules in `backend/handlers/audit.go`.
 */
export function canRollbackAuditLog(item: RollbackEligibleLogLike): boolean {
  if (item.is_rolled_back) return false;
  const actionType = (item.action_type ?? "").trim();
  if (!actionType || actionType === "rollback") return false;

  const entityType = (item.entity_type ?? "").trim();
  if (!SUPPORTED_ROLLBACK_ENTITY_SET.has(entityType)) return false;

  if (entityType === "map_version") {
    if (actionType !== "version_publish") return false;
  }

  const hasBeforeField =
    "before_json" in item && item.before_json !== undefined;
  if (hasBeforeField) {
    const isCreate = actionType.endsWith("_create");
    if (entityType === "map_legend") {
      if (isEmptyJsonSnapshot(item.before_json)) return false;
    } else if (!isCreate && isEmptyJsonSnapshot(item.before_json)) {
      return false;
    }
  }

  return true;
}

/**
 * Returns true for standard daytime hospital hours `06:00–18:00`
 * (hour buckets 06:00–06:59 through 17:00–17:59; excludes 18:00+).
 */
export function isDaytimePeakHour(hour: number): boolean {
  return Number.isFinite(hour) && hour >= 6 && hour < 18;
}

export interface NodeTypeLabelInput {
  is_building?: boolean | null;
  node_type?: string | null;
}

/**
 * Maps a MapNode's `is_building` and `node_type` to an accurate Thai label.
 */
export function getNodeTypeLabel(node: NodeTypeLabelInput): string {
  const nodeType = (node.node_type ?? "").trim().toLowerCase();
  if (node.is_building || nodeType === "building") return "อาคาร";
  switch (nodeType) {
    case "building_entrance":
      return "จุดทางเข้า";
    case "junction":
    case "":
      return "ทางแยก";
    case "indoor_walkway":
      return "ทางเดินในอาคาร";
    case "elevator":
      return "ลิฟต์";
    case "stairs":
      return "บันได";
    case "waypoint":
      return "จุดทางเดิน";
    default:
      return "จุดทางเดิน";
  }
}

export interface QuickMenuBuildingIdPartition {
  validIds: number[];
  staleIds: number[];
}

/**
 * Splits a QuickMenu's raw `building_ids` into IDs present in `validBuildingIds`
 * and stale/missing IDs, deduplicating while preserving insertion order.
 */
export function partitionQuickMenuBuildingIds(
  rawIds: unknown,
  validBuildingIds: ReadonlySet<number> | ReadonlyMap<number, unknown>
): QuickMenuBuildingIdPartition {
  if (!Array.isArray(rawIds)) {
    return { validIds: [], staleIds: [] };
  }
  const seen = new Set<number>();
  const validIds: number[] = [];
  const staleIds: number[] = [];

  for (const raw of rawIds) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    if (validBuildingIds.has(raw)) {
      validIds.push(raw);
    } else {
      staleIds.push(raw);
    }
  }

  return { validIds, staleIds };
}

export interface BuildingNodeLike {
  is_building?: boolean | null;
  is_active?: boolean | null;
}

export interface BuildingCountSummary {
  total: number;
  active: number;
  inactive: number;
}

/**
 * Single source of truth for classifying whether a map node is a building
 * across both `/admin` (ข้อมูลตึก & แผนก) and `/admin/map` (3D Studio).
 */
export function isBuildingNode(node: BuildingNodeLike | null | undefined): boolean {
  return Boolean(node?.is_building);
}

/**
 * Filters a map node list to only building records using the shared classification rule.
 */
export function filterBuildingNodes<T extends BuildingNodeLike>(
  nodes: readonly T[]
): T[] {
  return nodes.filter((node) => isBuildingNode(node));
}

/**
 * Computes consistent total, active, and temporarily-inactive building counts.
 */
export function summarizeBuildingCounts(
  nodes: readonly BuildingNodeLike[]
): BuildingCountSummary {
  let total = 0;
  let inactive = 0;
  for (const node of nodes) {
    if (!isBuildingNode(node)) continue;
    total += 1;
    if (node.is_active === false) {
      inactive += 1;
    }
  }
  return {
    total,
    active: total - inactive,
    inactive,
  };
}

const REPEATED_DRAFT_PREFIX_RE = /^(?:(?:ฉบับร่างจาก|ชุดเส้นทางใหม่จาก|\[DRAFT\])\s*)+/i;
const TRAILING_TIMESTAMP_TOKEN =
  "\\((?:\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|\\d{4}[/-]\\d{1,2}[/-]\\d{1,2})(?:\\s+\\d{1,2}:\\d{2}(?::\\d{2})?)?\\)";
const DUPLICATE_TRAILING_TIMESTAMPS_RE = new RegExp(
  `(?:\\s*${TRAILING_TIMESTAMP_TOKEN}){2,}\\s*$`
);
const LAST_TIMESTAMP_RE = new RegExp(`(${TRAILING_TIMESTAMP_TOKEN})\\s*$`);

/**
 * Formats a LIVE map version name for clean display by stripping repeated cloned
 * draft prefixes (`ฉบับร่างจาก `, `[DRAFT] `) and collapsing consecutive trailing
 * date/time stamps (e.g. `(23/12 10:11) (23/12 10:45)`) to keep only the latest,
 * while preserving meaningful parenthetical labels such as building nicknames.
 */
export function formatLiveVersionDisplayName(
  rawName?: string | null
): string {
  const normalized = (rawName ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return "เวอร์ชันใช้งานจริง";

  let cleaned = normalized.replace(REPEATED_DRAFT_PREFIX_RE, "").trim();
  if (!cleaned) return "เวอร์ชันใช้งานจริง";

  const duplicateTimestampsMatch = cleaned.match(
    DUPLICATE_TRAILING_TIMESTAMPS_RE
  );
  if (duplicateTimestampsMatch) {
    const latestMatch = duplicateTimestampsMatch[0].match(LAST_TIMESTAMP_RE);
    if (latestMatch?.[1]) {
      const baseName = cleaned
        .slice(0, duplicateTimestampsMatch.index)
        .trim();
      cleaned = baseName ? `${baseName} ${latestMatch[1]}` : latestMatch[1];
    }
  }

  return cleaned || "เวอร์ชันใช้งานจริง";
}

export interface BuildingCountSummaryLabels {
  activeLabel: string;
  inactiveLabel: string | null;
  summaryText: string;
}

/**
 * Formats concise Thai header summary wording explicitly referencing "ตึก".
 */
export function formatBuildingCountSummaryLabels(
  counts: BuildingCountSummary
): BuildingCountSummaryLabels {
  const activeLabel = `ตึกที่เปิดใช้งาน ${counts.active}`;
  const inactiveLabel =
    counts.inactive > 0 ? `ตึกที่ปิดชั่วคราว ${counts.inactive}` : null;
  const summaryText = inactiveLabel
    ? `${activeLabel} · ${inactiveLabel}`
    : activeLabel;

  return {
    activeLabel,
    inactiveLabel,
    summaryText,
  };
}

export interface UnifiedCategoryLike {
  id: number;
  sort_order?: number | null;
  is_active?: boolean | null;
  building_ids?: unknown;
}

export type UnifiedCategoryFilterValue = "all" | "uncategorized" | number;

export interface UnifiedCategoryIndex<T extends UnifiedCategoryLike> {
  sortedCategories: T[];
  validBuildingIdsByCategoryId: Map<number, number[]>;
  validBuildingIdSetByCategoryId: Map<number, Set<number>>;
  categoriesByBuildingId: Map<number, T[]>;
  uncategorizedBuildingIds: Set<number>;
}

/**
 * Sorts unified categories consistently by `sort_order ASC, id ASC`.
 */
export function getSortedUnifiedCategories<T extends UnifiedCategoryLike>(
  categories: readonly T[]
): T[] {
  return [...categories].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id
  );
}

/**
 * Single Source of Truth index for unified categories (`quick_menu_buttons`)
 * intersected against the currently loaded buildings list.
 * Guarantees 100% matching counts and building lists across `/admin` and Public Map.
 */
export function buildUnifiedCategoryIndex<
  T extends UnifiedCategoryLike,
  B extends { id: number },
>(
  categories: readonly T[],
  buildings: readonly B[]
): UnifiedCategoryIndex<T> {
  const sortedCategories = getSortedUnifiedCategories(categories);
  const validBuildingSet = new Set<number>();
  for (const b of buildings) {
    validBuildingSet.add(b.id);
  }

  const validBuildingIdsByCategoryId = new Map<number, number[]>();
  const validBuildingIdSetByCategoryId = new Map<number, Set<number>>();
  const categoriesByBuildingId = new Map<number, T[]>();
  const assignedBuildingIds = new Set<number>();

  for (const cat of sortedCategories) {
    const { validIds } = partitionQuickMenuBuildingIds(
      cat.building_ids,
      validBuildingSet
    );
    validBuildingIdsByCategoryId.set(cat.id, validIds);
    validBuildingIdSetByCategoryId.set(cat.id, new Set(validIds));

    for (const bId of validIds) {
      assignedBuildingIds.add(bId);
      const list = categoriesByBuildingId.get(bId);
      if (list) {
        list.push(cat);
      } else {
        categoriesByBuildingId.set(bId, [cat]);
      }
    }
  }

  const uncategorizedBuildingIds = new Set<number>();
  for (const b of buildings) {
    if (!assignedBuildingIds.has(b.id)) {
      uncategorizedBuildingIds.add(b.id);
    }
  }

  return {
    sortedCategories,
    validBuildingIdsByCategoryId,
    validBuildingIdSetByCategoryId,
    categoriesByBuildingId,
    uncategorizedBuildingIds,
  };
}

/**
 * Filters a list of buildings by `"all"`, `"uncategorized"`, or a unified category ID.
 */
export function filterBuildingsByUnifiedCategory<
  B extends { id: number },
  T extends UnifiedCategoryLike,
>(
  buildings: readonly B[],
  filter: UnifiedCategoryFilterValue,
  index: UnifiedCategoryIndex<T>
): B[] {
  if (filter === "all") return [...buildings];
  if (filter === "uncategorized") {
    return buildings.filter((b) => index.uncategorizedBuildingIds.has(b.id));
  }
  const allowedIds = index.validBuildingIdSetByCategoryId.get(filter);
  if (!allowedIds || allowedIds.size === 0) return [];
  return buildings.filter((b) => allowedIds.has(b.id));
}

export interface UnifiedCategoryMembershipChange<T extends UnifiedCategoryLike> {
  category: T;
  nextBuildingIds: number[];
}

/**
 * Computes only the unified categories whose `building_ids` need to be updated
 * when saving a building's multi-category selection in the building editor.
 */
export function computeUnifiedCategoryUpdatesForBuilding<
  T extends UnifiedCategoryLike,
>(
  buildingId: number,
  selectedCategoryIds: readonly number[],
  categories: readonly T[],
  validBuildingIds?: ReadonlySet<number> | ReadonlyMap<number, unknown>
): UnifiedCategoryMembershipChange<T>[] {
  const selectedSet = new Set(selectedCategoryIds);
  const changes: UnifiedCategoryMembershipChange<T>[] = [];

  for (const cat of categories) {
    const rawIds = Array.isArray(cat.building_ids)
      ? (cat.building_ids as unknown[]).filter(
          (id): id is number => typeof id === "number" && Number.isFinite(id)
        )
      : [];
    // Deduplicate while preserving order; optionally drop stale IDs if validBuildingIds provided
    const seen = new Set<number>();
    const currentIds: number[] = [];
    for (const id of rawIds) {
      if (seen.has(id)) continue;
      if (validBuildingIds && !validBuildingIds.has(id) && id !== buildingId) {
        continue;
      }
      seen.add(id);
      currentIds.push(id);
    }

    const currentlyHas = seen.has(buildingId);
    const shouldHave = selectedSet.has(buildingId > 0 ? cat.id : -1);

    if (shouldHave && !currentlyHas) {
      changes.push({
        category: cat,
        nextBuildingIds: [...currentIds, buildingId],
      });
    } else if (!shouldHave && currentlyHas) {
      changes.push({
        category: cat,
        nextBuildingIds: currentIds.filter((id) => id !== buildingId),
      });
    }
  }

  return changes;
}
