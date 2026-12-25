import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Category, Department, MapNode } from "../lib/api";
import {
  buildSearchSuggestions as search, findMatchingDepartments, rankBuildingsByQuery, searchRanges,
} from "../lib/search";

function building(id: number, name: string, fields: Partial<MapNode> = {}): MapNode {
  return { id, name, keywords: "", indoor_guide: "", is_building: true,
    image_url: "", lat: 0, lng: 0, ...fields };
}

const dialysis: Department = {
  id: 11, node_id: 1, name: "ห้องฟอกไต", name_en: "Dialysis Unit", floor: "ชั้น 3",
  description: "ให้บริการบำบัดทดแทนไต", keywords: "", operating_hours: "", phone: "",
};
const ward = { ...dialysis, id: 12, name: "ตึก MICU", name_en: "MICU", description: "", floor: "4" };
const romyen = building(1, "อาคารร่มเย็น (ตึก 10 ชั้น)", {
  name_en: "Romyen Building", departments: [dialysis, ward],
  keywords: "ห้องฟอกไต, ตึก MICU, OPD, ตึก 8 ชั้น / เฉพาะทาง",
});
const legacy = ["โรงพักขยะ", "งานยานพาหนะ", "โบสถ์หลวงพ่อเลไลย์"].map((name, i) =>
  building(20 + i, name, { keywords: name + ", อาคาร, ตึก, Building, ตึก 8 ชั้น / เฉพาะทาง" }));
const campus = [...legacy, building(2, "อาคารใจภักดี"), building(3, "อาคารร่มธรรม (ตึก 8 ชั้น)"),
  romyen, building(4, "อาคารหัวใจเพื่อแผ่นดิน"), building(5, "อาคารรังสีรักษา"),
  building(6, "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก")];

describe("public map search", () => {
  it("ranks real building prefixes before generated keywords and removes category labels", () => {
    assert.deepEqual(search(campus, "อาคาร").slice(0, 3).map(s => s.building.id), [6, 4, 5]);
    for (const q of ["อาคาร", "ตึก", "building", "เฉพาะทาง"]) assert.deepEqual(search(legacy, q), []);
    assert.deepEqual(search([building(7, "พื้นที่", { keywords: "หมวดเก่า" })],
      "หมวดเก่า", 6, "th", [{ name: "หมวดเก่า" } as Category]), []);
  });

  it("ranks confirmed ตึก aliases before department prefixes and keeps API titles", () => {
    const rows = search(campus, "ตึก");
    assert.deepEqual(rows.slice(0, 3).map(s => s.primaryText), [
      romyen.name, "อาคารร่มธรรม (ตึก 8 ชั้น)", "อาคารใจภักดี",
    ]);
    assert.equal(rows[3].matchedDepartment, ward);
    assert.equal(rows[3].secondaryText, romyen.name + " · ชั้น 4");
    assert.deepEqual(search(campus, "ตึก 8 ชั้น / เฉพาะทาง"), []);
  });

  it("requires all terms within a single department and its parent name", () => {
    const rows = search([romyen], "  ฟอกไต    ตึกร่มเย็น ");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].primaryText, dialysis.name);
    assert.equal(rows[0].secondaryText, romyen.name + " · ชั้น 3");
    assert.equal(rows[0].matchedDepartment, dialysis);
    assert.deepEqual(search([romyen], "ฟอกไต MICU"), []);
    assert.deepEqual(findMatchingDepartments(romyen, "rOmYeN DIALYSIS"), [dialysis]);
    assert.equal(search([romyen], "dIALySis", 6, "en")[0].secondaryText, "Romyen Building · Floor 3");
  });

  it("keeps guide excerpts on the building and uses direct descriptions for departments", () => {
    const b = { ...romyen, indoor_guide: "ชั้น 1\n" + "รายละเอียด ".repeat(10) + "ลงทะเบียนที่นี่",
      description: "จุดชำระเงิน" };
    const rows = search([b], "ลงทะเบียน");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].matchType, "building");
    assert.match(rows[0].secondaryText, /….*ลงทะเบียน/);
    assert.equal(search([b], "ชำระเงิน")[0].secondaryText, b.description);
    assert.match(search([b], "ทดแทน")[0].secondaryText, /ชั้น 3 · .*ทดแทน/);
    assert.deepEqual(search([b], "ลงทะเบียน MICU"), []);
  });

  it("deduplicates by destination before limiting and preserves the strongest reason", () => {
    const b = { ...romyen, description: "ฟอกไต", departments: [dialysis, dialysis] };
    const list = [{ ...b, description: "", keywords: "ฟอกไต" }, b, b];
    assert.deepEqual(search(list, "ฟอกไต", 2).map(s => s.matchType), ["department", "building"]);
    assert.equal(search(list, "ฟอกไต")[1].snippet, "ฟอกไต");
    assert.equal(rankBuildingsByQuery(list, "ฟอกไต").length, 1);
  });

  it("orders exact, prefix, contains, description and keyword matches", () => {
    const data = [building(1, "A", { keywords: "ทดสอบ" }), building(2, "B", { description: "ทดสอบ" }),
      building(3, "ห้องทดสอบ"), building(4, "ทดสอบสอง"), building(5, "ทดสอบ")];
    assert.deepEqual(search(data, "ทดสอบ").map(s => s.building.id), [5, 4, 3, 2, 1]);
    assert.equal(search([romyen], "OPD")[0].primaryText, romyen.name);
    assert.deepEqual(search([building(1, "Center")], "ER"), []);
    assert.deepEqual(search(campus, "   "), []);
  });

  it("highlights separate terms using original Thai text offsets", () => {
    const text = "อาคารร่มเย็น (ตึก 10 ชั้น)";
    assert.deepEqual(searchRanges(text, "ร่มเย็น ตึก").map(([a, b]) => text.slice(a, b)), ["ร่มเย็น", "ตึก"]);
  });
});
