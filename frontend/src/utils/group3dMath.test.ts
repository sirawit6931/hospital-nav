import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  adjustGroupVerticalPayload,
  applyColorToGroupMembers,
  computeGroupBounds,
  createFlatGroupInPayload,
  duplicateGroupInPayload,
  extractGroupMembers,
  extractMembersByIds,
  isColorableGroupMember,
  pruneEmptyGroups,
  rotateGroupPayload,
  scaleGroupPayload,
  toggleMultiSelection,
  translateGroupPayload,
  ungroupInPayload,
} from "./group3dMath";
import type { Map3DOverridesPayload } from "@/lib/hospital3d";

function metersBetween(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const mPerLat = 111320;
  const mPerLng = 111320 * Math.cos((((lat1 + lat2) * 0.5) * Math.PI) / 180);
  return Math.hypot((lng2 - lng1) * mPerLng, (lat2 - lat1) * mPerLat);
}

function makeTieredShrinePayload(): Map3DOverridesPayload {
  return {
    overrides: {},
    custom_parts: [
      {
        id: "tier-1",
        name: "ฐานโบสถ์",
        short_name: "โบสถ์หลวงพ่อเลไลย์",
        is_wing: false,
        center_lat: 17.1635,
        center_lng: 104.1575,
        width_m: 20,
        depth_m: 16,
        angle_deg: -24,
        height: 4,
        base_height: 0,
        color: "#EAB308",
        linked_node_id: 42,
      },
      {
        id: "tier-2",
        name: "ชั้นกลาง",
        short_name: "",
        is_wing: false,
        is_blank: true,
        center_lat: 17.1635,
        center_lng: 104.1575,
        width_m: 14,
        depth_m: 10,
        angle_deg: -24,
        height: 8,
        base_height: 4,
        color: "#D97706",
      },
      {
        id: "tier-3",
        name: "ยอดโบสถ์",
        short_name: "",
        is_wing: false,
        is_blank: true,
        center_lat: 17.1635,
        center_lng: 104.1575,
        width_m: 6,
        depth_m: 6,
        angle_deg: -24,
        height: 12,
        base_height: 8,
        color: "#B45309",
      },
      {
        id: "standalone-other",
        name: "อาคารอื่น",
        short_name: "อาคารอื่น",
        is_wing: false,
        center_lat: 17.165,
        center_lng: 104.159,
        width_m: 30,
        depth_m: 20,
        angle_deg: 0,
        height: 16,
        base_height: 0,
        color: "#E2E8F0",
      },
    ],
    custom_elements: [],
    hidden_element_ids: [],
    walkway_lines: [],
    hidden_walkway_line_ids: [],
    groups: [],
  };
}

describe("group3dMath — Non-Destructive 3D Block Grouping Geometry", () => {
  it("computes accurate group centroid, OBB dimensions, and height span", () => {
    const base = makeTieredShrinePayload();
    const created = createFlatGroupInPayload(
      base,
      new Set(["tier-1", "tier-2", "tier-3"]),
      { id: "grp-shrine" }
    );
    assert.ok(created, "expected group creation to succeed");
    assert.equal(created.group.linked_node_id, 42);
    assert.equal(created.group.angle_deg, -24);

    // Child linked_node_id must be cleared so only the group holds the single DB link
    for (const part of created.payload.custom_parts) {
      if (part.group_id === "grp-shrine") {
        assert.equal(part.linked_node_id, null);
      }
    }

    const members = extractGroupMembers(created.payload, "grp-shrine");
    assert.equal(members.length, 3);
    const bounds = computeGroupBounds(members, created.group.angle_deg);
    assert.ok(bounds);
    assert.ok(Math.abs(bounds.centerLat - 17.1635) < 1e-5);
    assert.ok(Math.abs(bounds.centerLng - 104.1575) < 1e-5);
    assert.ok(Math.abs(bounds.widthM - 20) < 0.25);
    assert.ok(Math.abs(bounds.depthM - 16) < 0.25);
    assert.equal(bounds.minBaseHeight, 0);
    assert.equal(bounds.maxHeight, 12);
  });

  it("translates all group members (center + polygon_ring) by exact (dLat, dLng)", () => {
    const base = makeTieredShrinePayload();
    base.custom_parts[1].polygon_ring = [
      [104.1574, 17.1634],
      [104.1576, 17.1634],
      [104.1576, 17.1636],
      [104.1574, 17.1636],
    ];
    const created = createFlatGroupInPayload(
      base,
      new Set(["tier-1", "tier-2"]),
      { id: "grp-move" }
    )!;

    const dLat = 0.00025;
    const dLng = -0.0003;
    const moved = translateGroupPayload(created.payload, "grp-move", dLat, dLng);

    const t1 = moved.custom_parts.find((p) => p.id === "tier-1")!;
    const t2 = moved.custom_parts.find((p) => p.id === "tier-2")!;
    const untouched = moved.custom_parts.find((p) => p.id === "standalone-other")!;

    assert.ok(Math.abs(t1.center_lat - (17.1635 + dLat)) < 1e-6);
    assert.ok(Math.abs(t1.center_lng - (104.1575 + dLng)) < 1e-6);
    assert.ok(t2.polygon_ring);
    assert.ok(Math.abs(t2.polygon_ring[0][0] - (104.1574 + dLng)) < 1e-6);
    assert.ok(Math.abs(t2.polygon_ring[0][1] - (17.1634 + dLat)) < 1e-6);
    assert.equal(untouched.center_lat, 17.165);
    assert.equal(untouched.center_lng, 104.159);
  });

  it("rotates off-center group members in meter space without skew and updates group angle_deg", () => {
    const lat0 = 17.1635;
    const lng0 = 104.1575;
    const mPerLng = 111320 * Math.cos((lat0 * Math.PI) / 180);

    // Two adjacent wings separated by 20m along East-West axis
    const payload: Map3DOverridesPayload = {
      overrides: {},
      custom_parts: [
        {
          id: "wing-west",
          name: "ปีกซ้าย",
          short_name: "",
          is_wing: false,
          center_lat: lat0,
          center_lng: Number((lng0 - 10 / mPerLng).toFixed(6)),
          width_m: 12,
          depth_m: 8,
          angle_deg: 0,
          height: 10,
          base_height: 0,
          color: "#0EA5E9",
        },
        {
          id: "wing-east",
          name: "ปีกขวา",
          short_name: "",
          is_wing: false,
          center_lat: lat0,
          center_lng: Number((lng0 + 10 / mPerLng).toFixed(6)),
          width_m: 12,
          depth_m: 8,
          angle_deg: 0,
          height: 10,
          base_height: 0,
          color: "#0284C7",
        },
      ],
      groups: [],
    };

    const created = createFlatGroupInPayload(
      payload,
      new Set(["wing-west", "wing-east"]),
      { id: "grp-rot" }
    )!;
    const beforeDistM = metersBetween(
      created.payload.custom_parts[0].center_lat,
      created.payload.custom_parts[0].center_lng,
      created.payload.custom_parts[1].center_lat,
      created.payload.custom_parts[1].center_lng
    );

    const bounds = computeGroupBounds(
      extractGroupMembers(created.payload, "grp-rot"),
      created.group.angle_deg
    )!;

    // Rotate 90 degrees CCW in meter space: East-West 20m separation must become North-South 20m separation without skew!
    const rot90 = rotateGroupPayload(
      created.payload,
      "grp-rot",
      bounds.centerLat,
      bounds.centerLng,
      90
    );
    const w90 = rot90.custom_parts.find((p) => p.id === "wing-west")!;
    const e90 = rot90.custom_parts.find((p) => p.id === "wing-east")!;
    const afterDistM = metersBetween(
      w90.center_lat,
      w90.center_lng,
      e90.center_lat,
      e90.center_lng
    );

    assert.ok(
      Math.abs(afterDistM - beforeDistM) < 0.15,
      `expected invariant separation ~${beforeDistM.toFixed(2)}m, got ${afterDistM.toFixed(2)}m`
    );
    assert.equal(w90.angle_deg, 90);
    assert.equal(e90.angle_deg, 90);
    assert.equal(rot90.groups?.[0].angle_deg, 90);

    // Rotate 3 more times by 90 degrees -> full 360° returns to original coordinates
    let cur = rot90;
    for (let i = 0; i < 3; i++) {
      cur = rotateGroupPayload(
        cur,
        "grp-rot",
        bounds.centerLat,
        bounds.centerLng,
        90
      );
    }
    const w360 = cur.custom_parts.find((p) => p.id === "wing-west")!;
    const driftM = metersBetween(
      w360.center_lat,
      w360.center_lng,
      created.payload.custom_parts[0].center_lat,
      created.payload.custom_parts[0].center_lng
    );
    assert.ok(driftM < 0.2, `expected < 0.2m drift after 360° rotation, got ${driftM.toFixed(3)}m`);
  });

  it("scales group footprints proportionally with positive clamping and scales stacked heights flush", () => {
    const base = makeTieredShrinePayload();
    const created = createFlatGroupInPayload(
      base,
      new Set(["tier-1", "tier-2", "tier-3"]),
      { id: "grp-scale" }
    )!;
    const bounds = computeGroupBounds(
      extractGroupMembers(created.payload, "grp-scale"),
      created.group.angle_deg
    )!;

    // Uniform 1.5x scale around centroid
    const scaled = scaleGroupPayload(
      created.payload,
      "grp-scale",
      bounds.centerLat,
      bounds.centerLng,
      1.5,
      1.5,
      bounds.angleDeg
    );
    assert.equal(scaled.custom_parts[0].width_m, 30);
    assert.equal(scaled.custom_parts[0].depth_m, 24);
    assert.equal(scaled.custom_parts[1].width_m, 21);
    assert.equal(scaled.custom_parts[2].width_m, 9);

    // Negative / zero scale factors must be clamped safely (never collapse/invert)
    const safeClamped = scaleGroupPayload(
      created.payload,
      "grp-scale",
      bounds.centerLat,
      bounds.centerLng,
      -5,
      0,
      bounds.angleDeg
    );
    for (const p of safeClamped.custom_parts.filter((x) => x.group_id === "grp-scale")) {
      assert.ok(p.width_m >= 2, `expected width_m >= 2, got ${p.width_m}`);
      assert.ok(p.depth_m >= 2, `expected depth_m >= 2, got ${p.depth_m}`);
    }

    // Vertical height scale 1.5x + base offset +2m keeps all 3 tiers flush without gaps!
    const vert = adjustGroupVerticalPayload(created.payload, "grp-scale", {
      deltaBaseM: 2,
      heightScale: 1.5,
    });
    const v1 = vert.custom_parts.find((p) => p.id === "tier-1")!;
    const v2 = vert.custom_parts.find((p) => p.id === "tier-2")!;
    const v3 = vert.custom_parts.find((p) => p.id === "tier-3")!;
    assert.equal(v1.base_height, 2);
    assert.equal(v1.height, 8);
    assert.equal(v2.base_height, 8);
    assert.equal(v2.height, 14);
    assert.equal(v3.base_height, 14);
    assert.equal(v3.height, 20);
  });

  it("supports flat merge, group duplication, empty group pruning, and lossless ungroup", () => {
    const base = makeTieredShrinePayload();
    const g1 = createFlatGroupInPayload(base, new Set(["tier-1", "tier-2"]), {
      id: "grp-1",
    })!;

    // Flat merge: combining grp-1 + tier-3 produces 1 flat group and removes grp-1
    const merged = createFlatGroupInPayload(
      g1.payload,
      new Set(["grp-1", "tier-3"]),
      { id: "grp-merged" }
    )!;
    assert.equal(merged.payload.groups?.length, 1);
    assert.equal(merged.payload.groups?.[0].id, "grp-merged");
    assert.equal(merged.payload.groups?.[0].linked_node_id, 42);
    assert.equal(extractGroupMembers(merged.payload, "grp-merged").length, 3);

    // Duplicate group creates fresh IDs with cleared linked_node_id
    const dup = duplicateGroupInPayload(merged.payload, "grp-merged", {
      nowMs: 1700000000000,
      offsetMeters: 12,
    })!;
    assert.equal(dup.payload.groups?.length, 2);
    assert.equal(dup.newGroup.linked_node_id, undefined);
    assert.equal(extractGroupMembers(dup.payload, dup.newGroup.id).length, 3);

    // Transform then ungroup: preserves exact transformed pose AND restores linked_node_id to tier-1
    const moved = translateGroupPayload(
      merged.payload,
      "grp-merged",
      0.0001,
      0.0002
    );
    const { payload: ungrouped, memberIds } = ungroupInPayload(
      moved,
      "grp-merged"
    );
    assert.equal(memberIds.length, 3);
    assert.equal(ungrouped.groups?.length, 0);
    const t1 = ungrouped.custom_parts.find((p) => p.id === "tier-1")!;
    assert.equal(t1.group_id, undefined);
    assert.equal(t1.linked_node_id, 42);
    assert.ok(Math.abs(t1.center_lat - 17.1636) < 1e-6);
    assert.ok(Math.abs(t1.center_lng - 104.1577) < 1e-6);

    // Prune empty group when last member is deleted
    const emptied = pruneEmptyGroups({
      ...merged.payload,
      custom_parts: merged.payload.custom_parts.filter(
        (p) => p.group_id !== "grp-merged"
      ),
    });
    assert.equal(emptied.groups?.length, 0);
  });

  it("preserves BOTH A and B on Shift+Click A -> B and toggles cleanly via toggleMultiSelection", () => {
    // Step 1: User clicks A normally (multiSelectedIds is empty, activeSingleId = "tier-1"), then Shift+Clicks B ("tier-2")
    const afterAB = toggleMultiSelection(new Set(), "tier-2", "tier-1");
    assert.deepEqual(Array.from(afterAB).sort(), ["tier-1", "tier-2"]);

    // Step 2: Shift+Click C ("tier-3") adds C while keeping A and B
    const afterABC = toggleMultiSelection(afterAB, "tier-3", null);
    assert.deepEqual(Array.from(afterABC).sort(), ["tier-1", "tier-2", "tier-3"]);

    // Step 3: Shift+Click B ("tier-2") toggles B off while keeping A and C
    const afterToggleB = toggleMultiSelection(afterABC, "tier-2", null);
    assert.deepEqual(Array.from(afterToggleB).sort(), ["tier-1", "tier-3"]);
  });

  it("resolves mixed IDs from Canvas, Layers, un-overridden base buildings, and existing groups in extractMembersByIds", () => {
    const base = makeTieredShrinePayload();
    base.custom_elements = [
      {
        id: "el-tree-1",
        kind: "tree",
        name: "ต้นโพธิ์",
        center_lat: 17.1636,
        center_lng: 104.1576,
        radius_m: 3.5,
        height: 6,
      },
    ];
    const grouped = createFlatGroupInPayload(
      base,
      new Set(["tier-1", "tier-2"]),
      { id: "grp-existing" }
    )!;

    const baseFeatures = [
      {
        properties: {
          id: "bldg-base-osm",
          center_lat: 17.1637,
          center_lng: 104.1577,
          width_m: 24,
          depth_m: 16,
          angle_deg: -24,
          height: 12,
          base_height: 0,
        },
      },
    ];

    const members = extractMembersByIds(
      grouped.payload,
      new Set(["grp-existing", "el-tree-1", "bldg-base-osm"]),
      baseFeatures
    );
    const memberIds = members.map((m) => m.id).sort();
    assert.deepEqual(memberIds, [
      "bldg-base-osm",
      "el-tree-1",
      "tier-1",
      "tier-2",
    ]);

    const bounds = computeGroupBounds(members);
    assert.ok(bounds, "expected valid bounding box for mixed multi-select");
    assert.ok(bounds.widthM >= 2 && bounds.depthM >= 2);
  });

  it("batch recolors ALL colorable members of a group (overrides, custom_parts, tree elements) with hex normalization and case-insensitive no-op", () => {
    const base = makeTieredShrinePayload();
    base.overrides = {
      "base-bldg-1": {
        id: "base-bldg-1",
        name: "อาคารฐาน",
        center_lat: 17.1635,
        center_lng: 104.1575,
        width_m: 24,
        depth_m: 16,
        angle_deg: -24,
        height: 12,
        base_height: 0,
        color: "#E2E8F0",
      },
    };
    base.custom_elements = [
      {
        id: "el-tree-grp",
        kind: "tree",
        name: "ต้นไม้หน้าโบสถ์",
        center_lat: 17.1636,
        center_lng: 104.1576,
        radius_m: 3.5,
        height: 6,
        color: "#22C55E",
      },
      {
        id: "el-label-grp",
        kind: "label",
        name: "ป้ายโบสถ์",
        center_lat: 17.1636,
        center_lng: 104.1576,
      },
    ];

    const created = createFlatGroupInPayload(
      base,
      new Set([
        "base-bldg-1",
        "tier-1",
        "tier-2",
        "tier-3",
        "el-tree-grp",
        "el-label-grp",
      ]),
      { id: "grp-all-color" }
    )!;

    const members = extractGroupMembers(created.payload, "grp-all-color");
    assert.equal(
      members.filter((m) => isColorableGroupMember(m)).length,
      5,
      "override + 3 custom_parts + 1 tree element should be colorable; label should not"
    );

    const allIds = new Set(members.map((m) => m.id));
    const recolored = applyColorToGroupMembers(
      created.payload,
      "grp-all-color",
      allIds,
      "#0ea5e9"
    );

    assert.notEqual(recolored, created.payload);
    // Original payload must not be mutated
    assert.equal(created.payload.overrides["base-bldg-1"].color, "#E2E8F0");
    assert.equal(
      created.payload.custom_parts.find((p) => p.id === "tier-1")?.color,
      "#EAB308"
    );

    // Updated payload has normalized uppercase hex on all colorable members
    assert.equal(recolored.overrides["base-bldg-1"].color, "#0EA5E9");
    for (const id of ["tier-1", "tier-2", "tier-3"]) {
      assert.equal(
        recolored.custom_parts.find((p) => p.id === id)?.color,
        "#0EA5E9"
      );
    }
    assert.equal(
      recolored.custom_elements?.find((e) => e.id === "el-tree-grp")?.color,
      "#0EA5E9"
    );
    // Non-colorable label element must remain untouched
    assert.equal(
      recolored.custom_elements?.find((e) => e.id === "el-label-grp")?.color,
      undefined
    );

    // Case-insensitive no-op: applying same color in lowercase returns exact same payload reference
    const sameRef = applyColorToGroupMembers(
      recolored,
      "grp-all-color",
      allIds,
      "#0ea5e9"
    );
    assert.equal(sameRef, recolored);

    // Shorthand #RGB expands to #RRGGBB
    const expanded = applyColorToGroupMembers(
      recolored,
      "grp-all-color",
      new Set(["tier-1"]),
      "#abc"
    );
    assert.equal(
      expanded.custom_parts.find((p) => p.id === "tier-1")?.color,
      "#AABBCC"
    );

    // Invalid hex is safely ignored
    const invalidRes = applyColorToGroupMembers(
      recolored,
      "grp-all-color",
      allIds,
      "not-a-hex"
    );
    assert.equal(invalidRes, recolored);
  });

  it("batch recolors ONLY checked subset of group members and preserves unchecked colors", () => {
    const base = makeTieredShrinePayload();
    const created = createFlatGroupInPayload(
      base,
      new Set(["tier-1", "tier-2", "tier-3"]),
      { id: "grp-subset" }
    )!;

    const updated = applyColorToGroupMembers(
      created.payload,
      "grp-subset",
      new Set(["tier-1", "tier-3"]),
      "#A61B29"
    );

    assert.equal(
      updated.custom_parts.find((p) => p.id === "tier-1")?.color,
      "#A61B29"
    );
    assert.equal(
      updated.custom_parts.find((p) => p.id === "tier-2")?.color,
      "#D97706",
      "unchecked member tier-2 must retain its exact original color"
    );
    assert.equal(
      updated.custom_parts.find((p) => p.id === "tier-3")?.color,
      "#A61B29"
    );
  });

  it("never modifies members of another group or standalone items even if their IDs are in targetMemberIds", () => {
    const base = makeTieredShrinePayload();
    base.overrides = {
      "other-grp-bldg": {
        id: "other-grp-bldg",
        name: "อาคารกลุ่มอื่น",
        center_lat: 17.164,
        center_lng: 104.158,
        width_m: 20,
        depth_m: 14,
        angle_deg: 0,
        height: 10,
        base_height: 0,
        color: "#2563EB",
      },
    };
    const g1 = createFlatGroupInPayload(base, new Set(["tier-1", "tier-2"]), {
      id: "grp-A",
    })!;
    const g2 = createFlatGroupInPayload(
      g1.payload,
      new Set(["tier-3", "other-grp-bldg"]),
      { id: "grp-B" }
    )!;

    // Pass IDs from grp-A, grp-B, and standalone-other while targeting only grp-A
    const updated = applyColorToGroupMembers(
      g2.payload,
      "grp-A",
      new Set(["tier-1", "tier-3", "other-grp-bldg", "standalone-other"]),
      "#1F8A70"
    );

    assert.equal(
      updated.custom_parts.find((p) => p.id === "tier-1")?.color,
      "#1F8A70"
    );
    assert.equal(
      updated.custom_parts.find((p) => p.id === "tier-2")?.color,
      "#D97706"
    );
    assert.equal(
      updated.custom_parts.find((p) => p.id === "tier-3")?.color,
      "#B45309",
      "tier-3 belongs to grp-B and must never be modified"
    );
    assert.equal(
      updated.overrides["other-grp-bldg"].color,
      "#2563EB",
      "other-grp-bldg belongs to grp-B and must never be modified"
    );
    assert.equal(
      updated.custom_parts.find((p) => p.id === "standalone-other")?.color,
      "#E2E8F0",
      "standalone-other has no group and must never be modified"
    );
  });
});
