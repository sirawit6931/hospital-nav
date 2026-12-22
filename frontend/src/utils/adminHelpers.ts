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
