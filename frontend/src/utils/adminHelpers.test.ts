import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeServiceStatusForApi,
  resolveBuildingStatus,
} from "../lib/hospital";
import {
  canRollbackAuditLog,
  filterBuildingNodes,
  getNodeTypeLabel,
  isBuildingNode,
  isDaytimePeakHour,
  partitionQuickMenuBuildingIds,
  summarizeBuildingCounts,
  SUPPORTED_ROLLBACK_ENTITIES,
} from "./adminHelpers";

describe("normalizeServiceStatusForApi & resolveBuildingStatus", () => {
  it("normalizes Thai and English preset aliases to canonical API enums", () => {
    assert.equal(normalizeServiceStatusForApi(""), "open");
    assert.equal(normalizeServiceStatusForApi("   "), "open");
    assert.equal(normalizeServiceStatusForApi(null), "open");
    assert.equal(normalizeServiceStatusForApi("open"), "open");
    assert.equal(normalizeServiceStatusForApi("OPEN"), "open");
    assert.equal(normalizeServiceStatusForApi("normal"), "open");
    assert.equal(normalizeServiceStatusForApi("เปิดบริการปกติ"), "open");

    assert.equal(normalizeServiceStatusForApi("open_24h"), "open_24h");
    assert.equal(normalizeServiceStatusForApi("24H"), "open_24h");
    assert.equal(normalizeServiceStatusForApi("เปิด 24 ชั่วโมง"), "open_24h");

    assert.equal(normalizeServiceStatusForApi("maintenance"), "maintenance");
    assert.equal(normalizeServiceStatusForApi("Maintenance"), "maintenance");
    assert.equal(normalizeServiceStatusForApi("ปิดปรับปรุง"), "maintenance");
  });

  it("preserves custom labels trimmed and safely truncated to 120 Unicode code points", () => {
    assert.equal(
      normalizeServiceStatusForApi("  ปิดปรับปรุงชั้น 2 ชั่วคราว  "),
      "ปิดปรับปรุงชั้น 2 ชั่วคราว"
    );
    const longThai = "ก".repeat(140);
    assert.equal(
      Array.from(normalizeServiceStatusForApi(longThai)).length,
      120
    );
    // Surrogate-pair safe truncation (125 astral code points -> 120 intact code points)
    const longAstral = "\u{1F3E5}".repeat(125);
    const truncated = normalizeServiceStatusForApi(longAstral);
    assert.equal(Array.from(truncated).length, 120);
    assert.equal(truncated.length, 240);
  });

  it("resolves English enum variants case-insensitively to matching preset keys", () => {
    assert.equal(resolveBuildingStatus("OPEN").presetKey, "open");
    assert.equal(resolveBuildingStatus("Open_24h").presetKey, "open_24h");
    assert.equal(resolveBuildingStatus("MAINTENANCE").presetKey, "maintenance");
  });
});

describe("getNodeTypeLabel", () => {
  it("returns accurate Thai labels for buildings and each non-building node_type", () => {
    assert.equal(getNodeTypeLabel({ is_building: true }), "อาคาร");
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "building" }),
      "อาคาร"
    );
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "building_entrance" }),
      "จุดทางเข้า"
    );
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "junction" }),
      "ทางแยก"
    );
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "indoor_walkway" }),
      "ทางเดินในอาคาร"
    );
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "elevator" }),
      "ลิฟต์"
    );
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "stairs" }),
      "บันได"
    );
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "waypoint" }),
      "จุดทางเดิน"
    );
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "" }),
      "ทางแยก"
    );
    assert.equal(
      getNodeTypeLabel({ is_building: false, node_type: "unknown_kind" }),
      "จุดทางเดิน"
    );
  });
});

describe("canRollbackAuditLog", () => {
  it("allows only the 6 backend-supported entities and valid actions", () => {
    assert.deepEqual(
      [...SUPPORTED_ROLLBACK_ENTITIES].sort(),
      ["category", "department", "edge", "map_legend", "map_version", "node"]
    );

    assert.equal(
      canRollbackAuditLog({
        entity_type: "node",
        action_type: "node_create",
        is_rolled_back: false,
        before_json: null,
      }),
      true
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "edge",
        action_type: "edge_split",
        is_rolled_back: false,
        before_json: { id: 10 },
      }),
      true
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "department",
        action_type: "department_update",
        is_rolled_back: false,
        before_json: { name: "OPD" },
      }),
      true
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "category",
        action_type: "category_delete",
        is_rolled_back: false,
        before_json: { name: "ER" },
      }),
      true
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "map_legend",
        action_type: "map_legend_update",
        is_rolled_back: false,
        before_json: [],
      }),
      true
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "map_version",
        action_type: "version_publish",
        is_rolled_back: false,
        before_json: { live_version_id: 1 },
      }),
      true
    );
  });

  it("rejects unsupported entities, rolled-back rows, rollback actions, and non-publish map_version", () => {
    for (const unsupported of [
      "announcement",
      "quick_menu",
      "service_point",
      "map_3d",
      "system_backup",
      "admin",
      "",
    ]) {
      assert.equal(
        canRollbackAuditLog({
          entity_type: unsupported,
          action_type: `${unsupported || "x"}_update`,
          is_rolled_back: false,
        }),
        false,
        `Expected entity_type "${unsupported}" to be ineligible`
      );
    }

    assert.equal(
      canRollbackAuditLog({
        entity_type: "node",
        action_type: "node_update",
        is_rolled_back: true,
      }),
      false
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "node",
        action_type: "rollback",
        is_rolled_back: false,
      }),
      false
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "map_version",
        action_type: "version_update",
        is_rolled_back: false,
      }),
      false
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "map_legend",
        action_type: "map_legend_update",
        is_rolled_back: false,
        before_json: null,
      }),
      false
    );
    assert.equal(
      canRollbackAuditLog({
        entity_type: "node",
        action_type: "node_update",
        is_rolled_back: false,
        before_json: "{}",
      }),
      false
    );
  });
});

describe("isDaytimePeakHour", () => {
  it("matches 06:00–18:00 strictly (6 inclusive, 18 exclusive)", () => {
    assert.equal(isDaytimePeakHour(0), false);
    assert.equal(isDaytimePeakHour(5), false);
    assert.equal(isDaytimePeakHour(6), true);
    assert.equal(isDaytimePeakHour(12), true);
    assert.equal(isDaytimePeakHour(17), true);
    assert.equal(isDaytimePeakHour(18), false);
    assert.equal(isDaytimePeakHour(23), false);
    assert.equal(isDaytimePeakHour(-1), false);
    assert.equal(isDaytimePeakHour(Number.NaN), false);
  });
});

describe("partitionQuickMenuBuildingIds", () => {
  it("separates valid and stale IDs while deduplicating and ignoring non-numbers", () => {
    const validSet = new Set([1, 2, 3]);
    assert.deepEqual(partitionQuickMenuBuildingIds([1, 99, 2, 1, 99, 42], validSet), {
      validIds: [1, 2],
      staleIds: [99, 42],
    });
    assert.deepEqual(partitionQuickMenuBuildingIds([1, 2, 3], validSet), {
      validIds: [1, 2, 3],
      staleIds: [],
    });
    assert.deepEqual(
      partitionQuickMenuBuildingIds([1, "2", null, Number.NaN, 10], validSet),
      {
        validIds: [1],
        staleIds: [10],
      }
    );
    assert.deepEqual(partitionQuickMenuBuildingIds(null, validSet), {
      validIds: [],
      staleIds: [],
    });
    const validMap = new Map([
      [5, { id: 5 }],
      [8, { id: 8 }],
    ]);
    assert.deepEqual(partitionQuickMenuBuildingIds([5, 7, 8], validMap), {
      validIds: [5, 8],
      staleIds: [7],
    });
  });
});

describe("isBuildingNode, filterBuildingNodes & summarizeBuildingCounts", () => {
  it("classifies buildings consistently and summarizes active vs inactive counts", () => {
    const nodes = [
      { id: 1, is_building: true, is_active: true },
      { id: 2, is_building: true, is_active: false },
      { id: 3, is_building: true, is_active: undefined },
      { id: 4, is_building: false, is_active: true },
      { id: 5, is_building: false, is_active: false },
    ];

    assert.equal(isBuildingNode(nodes[0]), true);
    assert.equal(isBuildingNode(nodes[3]), false);
    assert.equal(isBuildingNode(null), false);

    const buildings = filterBuildingNodes(nodes);
    assert.deepEqual(
      buildings.map((b) => b.id),
      [1, 2, 3]
    );
    assert.deepEqual(summarizeBuildingCounts(nodes), {
      total: 3,
      active: 2,
      inactive: 1,
    });
  });
});
