import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildNavigationLandmarks } from "../lib/landmarks";
import type {
  Map3DOverridesPayload,
  SakonHospital3DDataset,
} from "../lib/hospital3d";

function makeBaseDataset(): SakonHospital3DDataset {
  const emptyFc = { type: "FeatureCollection" as const, features: [] };
  return {
    meta: {
      name: "Test",
      osmCampusWayId: 1,
      center: [104.158, 17.1633],
      bounds: [
        [104.15, 17.16],
        [104.16, 17.17],
      ],
    },
    campus: emptyFc,
    water: emptyFc,
    greens: emptyFc,
    parking: emptyFc,
    roads: emptyFc,
    walkways: emptyFc,
    entrances: emptyFc,
    labels: emptyFc,
    buildings: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            id: "bldg-a",
            name: "อาคารเดิม A",
            short_name: "อาคารเดิม A",
            category: "specialty",
            levels: 4,
            height: 16,
            base_height: 0,
            priority: 1,
            color: "#EAB308",
            source: "test",
            width_m: 20,
            depth_m: 20,
            center_lat: 17.1633,
            center_lng: 104.158,
          },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [104.1579, 17.1632],
                [104.1581, 17.1632],
                [104.1581, 17.1634],
                [104.1579, 17.1634],
                [104.1579, 17.1632],
              ],
            ],
          },
        },
        {
          type: "Feature",
          properties: {
            id: "bldg-hidden",
            name: "อาคารถูกซ่อน",
            short_name: "อาคารถูกซ่อน",
            category: "support",
            levels: 2,
            height: 8,
            base_height: 0,
            priority: 2,
            color: "#2563EB",
            source: "test",
            width_m: 14,
            depth_m: 14,
            center_lat: 17.1638,
            center_lng: 104.1585,
          },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [104.1584, 17.1637],
                [104.1586, 17.1637],
                [104.1586, 17.1639],
                [104.1584, 17.1639],
                [104.1584, 17.1637],
              ],
            ],
          },
        },
      ],
    },
  };
}

describe("buildNavigationLandmarks with 3D overrides and Map3DGroup collapsing", () => {
  it("applies hidden overrides, live building names, and collapses multi-floor groups into 1 landmark", () => {
    const dataset = makeBaseDataset();
    const overrides: Map3DOverridesPayload = {
      overrides: {
        "bldg-a": {
          id: "bldg-a",
          center_lat: 17.1633,
          center_lng: 104.158,
          width_m: 20,
          depth_m: 20,
          angle_deg: 0,
          height: 16,
          base_height: 0,
          color: "#EAB308",
          linked_node_id: 10,
        },
        "bldg-hidden": {
          id: "bldg-hidden",
          center_lat: 17.1638,
          center_lng: 104.1585,
          width_m: 14,
          depth_m: 14,
          angle_deg: 0,
          height: 8,
          base_height: 0,
          color: "#2563EB",
          hidden: true,
        },
      },
      groups: [
        {
          id: "grp-tower",
          name: "กลุ่มอาคาร 9 ชั้น",
          linked_node_id: 20,
        },
      ],
      custom_parts: [
        {
          id: "tower-f1",
          name: "ชั้น 1",
          short_name: "ชั้น 1",
          is_wing: false,
          center_lat: 17.164,
          center_lng: 104.159,
          width_m: 24,
          depth_m: 18,
          angle_deg: 0,
          height: 12,
          base_height: 0,
          color: "#A61B29",
          group_id: "grp-tower",
        },
        {
          id: "tower-f2",
          name: "ชั้น 2",
          short_name: "ชั้น 2",
          is_wing: false,
          center_lat: 17.1642,
          center_lng: 104.1592,
          width_m: 20,
          depth_m: 16,
          angle_deg: 0,
          height: 24,
          base_height: 12,
          color: "#E2E8F0",
          group_id: "grp-tower",
        },
      ],
    };

    const landmarks = buildNavigationLandmarks(dataset, overrides, [
      { id: 10, name: "อาคารใหม่จากการแก้ไข", name_en: "Updated Building A" },
      { id: 20, name: "อาคารอุบัติเหตุฉุกเฉิน 9 ชั้น", name_en: "Emergency Tower 9F" },
    ]);

    assert.equal(landmarks.length, 2);

    const updatedA = landmarks.find((lm) => lm.id === "bldg-a");
    assert.ok(updatedA);
    assert.equal(updatedA.nameTh, "อาคารใหม่จากการแก้ไข");
    assert.equal(updatedA.nameEn, "Updated Building A");

    const hidden = landmarks.find((lm) => lm.id === "bldg-hidden");
    assert.equal(hidden, undefined);

    const collapsedGroup = landmarks.find((lm) => lm.id === "group:grp-tower");
    assert.ok(collapsedGroup);
    assert.equal(collapsedGroup.nameTh, "อาคารอุบัติเหตุฉุกเฉิน 9 ชั้น");
    assert.equal(collapsedGroup.nameEn, "Emergency Tower 9F");
    assert.equal(collapsedGroup.colorTh, "แดง");
    assert.ok(Math.abs(collapsedGroup.lat - 17.1641) < 1e-6);
    assert.ok(Math.abs(collapsedGroup.lng - 104.1591) < 1e-6);
  });
});
