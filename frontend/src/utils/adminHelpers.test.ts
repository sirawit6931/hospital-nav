import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeServiceStatusForApi,
  resolveBuildingStatus,
} from "../lib/hospital";
import {
  buildUnifiedCategoryIndex,
  canRollbackAuditLog,
  computeUnifiedCategoryUpdatesForBuilding,
  filterBuildingNodes,
  filterBuildingsByUnifiedCategory,
  formatBuildingCountSummaryLabels,
  formatLiveVersionDisplayName,
  getNodeTypeLabel,
  getSortedUnifiedCategories,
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

describe("formatLiveVersionDisplayName", () => {
  it("strips repeated draft prefixes and collapses duplicate trailing timestamps to the latest", () => {
    assert.equal(
      formatLiveVersionDisplayName(
        "ฉบับร่างจาก ฉบับร่างจาก ตัดทางเดินผ่านตึกหัวใจออก (23/12 10:11) (23/12 10:45)"
      ),
      "ตัดทางเดินผ่านตึกหัวใจออก (23/12 10:45)"
    );
    assert.equal(
      formatLiveVersionDisplayName(
        "[DRAFT] [DRAFT] ปรับปรุงเส้นทาง OPD (23/12 09:00) (23/12 09:15) (23/12 09:30)"
      ),
      "ปรับปรุงเส้นทาง OPD (23/12 09:30)"
    );
    assert.equal(
      formatLiveVersionDisplayName(
        "ฉบับร่างจาก [DRAFT] ฉบับร่างจาก แผนที่หลัก (23/12 10:11)"
      ),
      "แผนที่หลัก (23/12 10:11)"
    );
    assert.equal(
      formatLiveVersionDisplayName(
        "ชุดเส้นทางใหม่จาก ชุดเส้นทางใหม่จาก ฉบับร่างจาก ตัดทางเดินผ่านตึกหัวใจออก (23/12 10:45)"
      ),
      "ตัดทางเดินผ่านตึกหัวใจออก (23/12 10:45)"
    );
  });

  it("preserves non-timestamp parenthetical place names while collapsing duplicate timestamps", () => {
    assert.equal(
      formatLiveVersionDisplayName(
        "ฉบับร่างจาก แก้ไขตึก 10 ชั้น (ตึกร่มเย็น) (23/12 10:11) (23/12 10:45)"
      ),
      "แก้ไขตึก 10 ชั้น (ตึกร่มเย็น) (23/12 10:45)"
    );
    assert.equal(
      formatLiveVersionDisplayName("แก้ไขตึก 10 ชั้น (ตึกร่มเย็น) (อาคาร A)"),
      "แก้ไขตึก 10 ชั้น (ตึกร่มเย็น) (อาคาร A)"
    );
  });

  it("keeps normal version names intact and handles empty or null inputs safely", () => {
    assert.equal(
      formatLiveVersionDisplayName("แผนที่โรงพยาบาล v2"),
      "แผนที่โรงพยาบาล v2"
    );
    assert.equal(formatLiveVersionDisplayName(null), "เวอร์ชันใช้งานจริง");
    assert.equal(formatLiveVersionDisplayName(undefined), "เวอร์ชันใช้งานจริง");
    assert.equal(formatLiveVersionDisplayName(""), "เวอร์ชันใช้งานจริง");
    assert.equal(formatLiveVersionDisplayName("   "), "เวอร์ชันใช้งานจริง");
    assert.equal(
      formatLiveVersionDisplayName("ฉบับร่างจาก   "),
      "เวอร์ชันใช้งานจริง"
    );
  });
});

describe("formatBuildingCountSummaryLabels", () => {
  it("formats explicit Thai building count wording for active and inactive states", () => {
    assert.deepEqual(
      formatBuildingCountSummaryLabels({ total: 60, active: 57, inactive: 3 }),
      {
        activeLabel: "ตึกที่เปิดใช้งาน 57",
        inactiveLabel: "ตึกที่ปิดชั่วคราว 3",
        summaryText: "ตึกที่เปิดใช้งาน 57 · ตึกที่ปิดชั่วคราว 3",
      }
    );
    assert.deepEqual(
      formatBuildingCountSummaryLabels({ total: 60, active: 60, inactive: 0 }),
      {
        activeLabel: "ตึกที่เปิดใช้งาน 60",
        inactiveLabel: null,
        summaryText: "ตึกที่เปิดใช้งาน 60",
      }
    );
  });
});

describe("Unified Categories helpers (Single Source of Truth)", () => {
  const sampleBuildings = [
    { id: 7091, name: "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก" },
    { id: 7094, name: "อาคารหัวใจเพื่อแผ่นดิน" },
    { id: 7100, name: "อาคารเภสัชกรรม" },
    { id: 7200, name: "ตึกใจภักดี" },
  ];

  const sampleCategories = [
    {
      id: 2,
      label: "ผู้ป่วยนอก",
      sort_order: 2,
      is_active: true,
      building_ids: [7091, 7094, 99999], // 99999 is stale
    },
    {
      id: 1,
      label: "ฉุกเฉิน ER",
      sort_order: 1,
      is_active: true,
      building_ids: [7091, 7091], // duplicate 7091
    },
    {
      id: 7,
      label: "ศูนย์หัวใจเพื่อแผ่นดิน",
      sort_order: 6,
      is_active: false,
      building_ids: [7094],
    },
  ];

  it("sorts categories by sort_order ASC, id ASC", () => {
    const sorted = getSortedUnifiedCategories(sampleCategories);
    assert.deepEqual(
      sorted.map((c) => c.id),
      [1, 2, 7]
    );
  });

  it("builds consistent counts, multi-category membership, and uncategorized set while ignoring stale IDs", () => {
    const index = buildUnifiedCategoryIndex(sampleCategories, sampleBuildings);

    assert.deepEqual(index.validBuildingIdsByCategoryId.get(1), [7091]);
    assert.deepEqual(index.validBuildingIdsByCategoryId.get(2), [7091, 7094]);
    assert.deepEqual(index.validBuildingIdsByCategoryId.get(7), [7094]);

    // 7091 belongs to ER (#1) and OPD (#2)
    assert.deepEqual(
      (index.categoriesByBuildingId.get(7091) ?? []).map((c) => c.id),
      [1, 2]
    );
    // 7094 belongs to OPD (#2) and Heart Center (#7)
    assert.deepEqual(
      (index.categoriesByBuildingId.get(7094) ?? []).map((c) => c.id),
      [2, 7]
    );
    // 7100 and 7200 are uncategorized
    assert.deepEqual(
      [...index.uncategorizedBuildingIds].sort((a, b) => a - b),
      [7100, 7200]
    );

    assert.deepEqual(
      filterBuildingsByUnifiedCategory(sampleBuildings, "all", index).map(
        (b) => b.id
      ),
      [7091, 7094, 7100, 7200]
    );
    assert.deepEqual(
      filterBuildingsByUnifiedCategory(sampleBuildings, 1, index).map(
        (b) => b.id
      ),
      [7091]
    );
    assert.deepEqual(
      filterBuildingsByUnifiedCategory(sampleBuildings, 2, index).map(
        (b) => b.id
      ),
      [7091, 7094]
    );
    assert.deepEqual(
      filterBuildingsByUnifiedCategory(
        sampleBuildings,
        "uncategorized",
        index
      ).map((b) => b.id),
      [7100, 7200]
    );
  });

  it("computes minimal category membership updates when editing or creating a building", () => {
    const validSet = new Set(sampleBuildings.map((b) => b.id));
    // Move 7091: keep #1, remove #2, add #7
    const updates = computeUnifiedCategoryUpdatesForBuilding(
      7091,
      [1, 7],
      sampleCategories,
      validSet
    );

    assert.deepEqual(
      updates.map((u) => ({
        catId: u.category.id,
        nextBuildingIds: u.nextBuildingIds,
      })),
      [
        { catId: 2, nextBuildingIds: [7094] },
        { catId: 7, nextBuildingIds: [7094, 7091] },
      ]
    );

    // Newly created building 8888 assigned to #1 and #2
    const createUpdates = computeUnifiedCategoryUpdatesForBuilding(
      8888,
      [1, 2],
      sampleCategories,
      validSet
    );
    assert.deepEqual(
      createUpdates.map((u) => ({
        catId: u.category.id,
        nextBuildingIds: u.nextBuildingIds,
      })),
      [
        { catId: 2, nextBuildingIds: [7091, 7094, 8888] },
        { catId: 1, nextBuildingIds: [7091, 8888] },
      ]
    );
  });
});
