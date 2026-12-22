import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  doesDepartmentBelongToBuilding,
  findMatchingDepartment,
  getDepartmentPriorityRank,
  getFloorKeyForDepartment,
  getInitialExpandedFloorKeys,
  groupDepartmentsByFloor,
  isSameDepartment,
  normalizeFloorInfo,
  parseDepartmentContact,
  resolveNextTargetDepartment,
  type DepartmentLike,
} from "../lib/departmentGrouping";

describe("groupDepartmentsByFloor", () => {
  it("normalizes '1', 'ชั้น 1', 'ชั้น1', 'Floor 1', and Thai numerals into a single 'ชั้น 1' group", () => {
    const input: DepartmentLike[] = [
      { id: 10, name: "ห้องตรวจ 1", floor: "Floor 1" },
      { id: 2, name: "OPD", floor: "ชั้น1" },
      { id: 1, name: "ER", floor: "1" },
      { id: 5, name: "ห้องยา", floor: "ชั้น 1" },
      { id: 7, name: "การเงิน", floor: "ชั้น ๑" },
    ];

    const groups = groupDepartmentsByFloor(input);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].key, "1");
    assert.equal(groups[0].labelTh, "ชั้น 1");
    assert.equal(groups[0].labelEn, "Floor 1");
    assert.deepEqual(
      groups[0].departments.map((d) => d.name),
      ["ER", "OPD", "การเงิน", "ห้องตรวจ 1", "ห้องยา"]
    );
  });

  it("sorts floors naturally (basement -> G -> M -> 1 -> 2 -> 4-5 -> 10 -> custom -> unspecified)", () => {
    const input: DepartmentLike[] = [
      { id: 1, name: "หน่วยทั่วไป", floor: "" },
      { id: 2, name: "หอผู้ป่วยชั้น 10", floor: "10" },
      { id: 3, name: "ห้องผ่าตัด", floor: "ชั้น 4–5" }, // en-dash
      { id: 4, name: "คลินิกอายุรกรรม", floor: "2" },
      { id: 5, name: "ห้องฉุกเฉิน", floor: "ชั้น 1" },
      { id: 6, name: "ประชาสัมพันธ์", floor: "G" },
      { id: 7, name: "ลานจอดรถใต้ดิน", floor: "ชั้นใต้ดิน" },
      { id: 8, name: "ห้องเครื่องชั้นลอย", floor: "M" },
      { id: 9, name: "ลานจอดเฮลิคอปเตอร์", floor: "ชั้นดาดฟ้า" },
    ];

    const groups = groupDepartmentsByFloor(input);
    assert.deepEqual(
      groups.map((g) => g.labelTh),
      [
        "ชั้นใต้ดิน",
        "ชั้น G",
        "ชั้น M",
        "ชั้น 1",
        "ชั้น 2",
        "ชั้น 4-5",
        "ชั้น 10",
        "ชั้นดาดฟ้า",
        "ไม่ระบุชั้น",
      ]
    );
    assert.deepEqual(
      groups.map((g) => g.labelEn),
      [
        "Basement",
        "Floor G",
        "Floor M",
        "Floor 1",
        "Floor 2",
        "Floors 4-5",
        "Floor 10",
        "ชั้นดาดฟ้า",
        "Unspecified floor",
      ]
    );
  });

  it("handles en-dash, em-dash, and Thai numerals in floor ranges", () => {
    const enDash = normalizeFloorInfo("ชั้น ๔–๕");
    const emDash = normalizeFloorInfo("Floors 4—5");
    assert.equal(enDash.key, "4-5");
    assert.equal(enDash.labelTh, "ชั้น 4-5");
    assert.equal(enDash.labelEn, "Floors 4-5");
    assert.equal(emDash.key, "4-5");
  });

  it("keeps custom non-empty floor names separate from 'ไม่ระบุชั้น' and sorts them before unspecified", () => {
    const input: DepartmentLike[] = [
      { id: 1, name: "ไม่ระบุ", floor: null },
      { id: 2, name: "สวนบำบัด", floor: "ชั้นดาดฟ้า" },
      { id: 3, name: "คลินิก 1", floor: "1" },
    ];

    const groups = groupDepartmentsByFloor(input);
    assert.deepEqual(
      groups.map((g) => g.labelTh),
      ["ชั้น 1", "ชั้นดาดฟ้า", "ไม่ระบุชั้น"]
    );
    assert.equal(groups[1].isCustom, true);
    assert.equal(groups[2].isUnspecified, true);
  });

  it("places ER and OPD at the top of Floor 1 ahead of support offices even when support offices have lower IDs", () => {
    const input: DepartmentLike[] = [
      { id: 3, name: "งาน พ.ร.บ", floor: "ชั้น 1" },
      { id: 5, name: "รปภ. ตึก 8 ชั้น", floor: "1" },
      { id: 18, name: "ห้องตรวจกระดูก", floor: "1" },
      { id: 42, name: "ห้องจ่ายยา", floor: "ชั้น 1" },
      { id: 88, name: "OPD ผู้ป่วยนอก", floor: "Floor 1" },
      { id: 99, name: "ER ห้องฉุกเฉิน", floor: "ชั้น 1" },
    ];

    const groups = groupDepartmentsByFloor(input);
    assert.equal(groups.length, 1);
    assert.deepEqual(
      groups[0].departments.map((d) => d.name),
      [
        "ER ห้องฉุกเฉิน",
        "OPD ผู้ป่วยนอก",
        "ห้องจ่ายยา",
        "ห้องตรวจกระดูก",
        "งาน พ.ร.บ",
        "รปภ. ตึก 8 ชั้น",
      ]
    );
  });

  it("uses word-boundary matching so words like General, Service, Center, Dermatology, or Laser are not promoted to ER Tier 0", () => {
    const nonErDepts: DepartmentLike[] = [
      { name: "General Medicine Clinic" },
      { name: "Customer Service Desk" },
      { name: "Heart Center" },
      { name: "Dermatology Clinic" },
      { name: "Laser Eye Unit" },
    ];
    for (const dept of nonErDepts) {
      assert.equal(getDepartmentPriorityRank(dept), 2);
    }

    assert.equal(getDepartmentPriorityRank({ name: "ER ห้องฉุกเฉิน" }), 0);
    assert.equal(getDepartmentPriorityRank({ name: "ห้องอุบัติเหตุ (ER)" }), 0);
    assert.equal(getDepartmentPriorityRank({ name: "OPD คลินิกผู้ป่วยนอก" }), 1);
  });

  it("uses deterministic tie-breaking when names match and ids are missing", () => {
    const input: DepartmentLike[] = [
      { name: "คลินิกทั่วไป", floor: "1" },
      { id: 3, name: "คลินิกทั่วไป", floor: "1" },
      { id: 1, name: "คลินิกทั่วไป", floor: "1" },
    ];

    const groups = groupDepartmentsByFloor(input);
    assert.deepEqual(
      groups[0].departments.map((d) => d.id ?? null),
      [1, 3, null]
    );
  });

  it("returns [] for empty input and omits floors with 0 departments", () => {
    assert.deepEqual(groupDepartmentsByFloor([]), []);
    assert.deepEqual(groupDepartmentsByFloor(null), []);
    assert.deepEqual(groupDepartmentsByFloor(undefined), []);

    const sparse = groupDepartmentsByFloor([
      { id: 1, name: "ห้องฉุกเฉิน", floor: "1" },
      { id: 2, name: "หอผู้ป่วย", floor: "5" },
    ]);
    assert.deepEqual(
      sparse.map((g) => g.key),
      ["1", "5"]
    );
  });
});

describe("parseDepartmentContact", () => {
  it("detects external phone numbers and strips trailing extension text from telHref", () => {
    assert.deepEqual(parseDepartmentContact("042-176-000"), {
      kind: "callable",
      displayText: "042-176-000",
      telHref: "tel:042176000",
    });

    assert.deepEqual(parseDepartmentContact("042-711-615 ต่อ 1234"), {
      kind: "callable",
      displayText: "042-711-615 ต่อ 1234",
      telHref: "tel:042711615",
    });

    assert.deepEqual(parseDepartmentContact("081-234-5678"), {
      kind: "callable",
      displayText: "081-234-5678",
      telHref: "tel:0812345678",
    });
  });

  it("detects emergency hotlines and slash-separated dual numbers without concatenating digits", () => {
    assert.deepEqual(parseDepartmentContact("1669"), {
      kind: "callable",
      displayText: "1669",
      telHref: "tel:1669",
    });

    assert.deepEqual(parseDepartmentContact("191"), {
      kind: "callable",
      displayText: "191",
      telHref: "tel:191",
    });

    assert.deepEqual(parseDepartmentContact("1669 / 042-176-000"), {
      kind: "callable",
      displayText: "1669 / 042-176-000",
      telHref: "tel:1669",
    });
  });

  it("classifies short internal extensions and slash extension ranges as non-callable", () => {
    assert.deepEqual(parseDepartmentContact("4905"), {
      kind: "extension",
      displayText: "4905",
      telHref: null,
    });

    assert.deepEqual(parseDepartmentContact("ต่อ 4904"), {
      kind: "extension",
      displayText: "4904",
      telHref: null,
    });

    assert.deepEqual(parseDepartmentContact("Ext. 4905"), {
      kind: "extension",
      displayText: "4905",
      telHref: null,
    });

    assert.deepEqual(parseDepartmentContact("4902-3/4906-7"), {
      kind: "extension",
      displayText: "4902-3/4906-7",
      telHref: null,
    });
  });

  it("returns none for empty or placeholder values", () => {
    assert.deepEqual(parseDepartmentContact(""), {
      kind: "none",
      displayText: "",
      telHref: null,
    });
    assert.deepEqual(parseDepartmentContact(" - "), {
      kind: "none",
      displayText: "",
      telHref: null,
    });
    assert.deepEqual(parseDepartmentContact(null), {
      kind: "none",
      displayText: "",
      telHref: null,
    });
  });
});

describe("getFloorKeyForDepartment", () => {
  it("maps selected departments to the exact normalized floor group key", () => {
    const sampleDepts: DepartmentLike[] = [
      { id: 1, name: "คลินิกโรคผิวหนัง", floor: "ชั้น 2" },
      { id: 2, name: "คลินิกตา", floor: "Floor 2" },
      { id: 3, name: "ห้องตรวจ 2", floor: "ชั้น ๒" },
      { id: 4, name: "ประชาสัมพันธ์", floor: "Ground Floor" },
      { id: 5, name: "ห้องผ่าตัด", floor: "ชั้น 4–5" },
      { id: 6, name: "ลานจอดรถใต้ดิน", floor: "ชั้นใต้ดิน" },
      { id: 7, name: "หน่วยทั่วไป", floor: "" },
    ];

    const groups = groupDepartmentsByFloor(sampleDepts);
    const groupKeys = new Set(groups.map((g) => g.key));

    assert.equal(getFloorKeyForDepartment(sampleDepts[0]), "2");
    assert.equal(getFloorKeyForDepartment(sampleDepts[1]), "2");
    assert.equal(getFloorKeyForDepartment(sampleDepts[2]), "2");
    assert.equal(getFloorKeyForDepartment(sampleDepts[3]), "G");
    assert.equal(getFloorKeyForDepartment(sampleDepts[4]), "4-5");
    assert.equal(getFloorKeyForDepartment(sampleDepts[5]), "B");
    assert.equal(getFloorKeyForDepartment(sampleDepts[6]), "UNSPECIFIED");

    for (const dept of sampleDepts) {
      const key = getFloorKeyForDepartment(dept);
      assert.ok(key !== null && groupKeys.has(key));
    }
  });

  it("returns null when no department is selected", () => {
    assert.equal(getFloorKeyForDepartment(null), null);
    assert.equal(getFloorKeyForDepartment(undefined), null);
  });
});

describe("department target preservation & matching helpers", () => {
  const dermFloor2: DepartmentLike = {
    id: 201,
    node_id: 10,
    name: "คลินิกโรคผิวหนัง",
    floor: "2",
  };
  const obgynFloor3: DepartmentLike = {
    id: 202,
    node_id: 10,
    name: "คลินิกสูติ-นรีเวชกรรม",
    floor: "ชั้น 3",
  };
  const erFloor1: DepartmentLike = {
    id: 200,
    node_id: 10,
    name: "ห้องอุบัติเหตุฉุกเฉิน (ER)",
    floor: "1",
  };
  const buildingA = {
    id: 10,
    departments: [erFloor1, dermFloor2, obgynFloor3],
  };
  const buildingB = {
    id: 20,
    departments: [
      { id: 301, node_id: 20, name: "คลินิกหัวใจ", floor: "1" },
    ],
  };

  it("matches departments by exact ID or by normalized name + floor key after API refresh", () => {
    assert.equal(isSameDepartment(dermFloor2, { id: 201, name: "ชื่อใหม่", floor: "2" }), true);
    assert.equal(
      isSameDepartment(dermFloor2, {
        id: 999,
        node_id: 10,
        name: "  คลินิกโรคผิวหนัง ",
        floor: "ชั้น ๒",
      }),
      true
    );
    assert.equal(
      isSameDepartment(dermFloor2, {
        id: 999,
        node_id: 10,
        name: "คลินิกโรคผิวหนัง",
        floor: "ชั้น 3",
      }),
      false
    );
  });

  it("finds the refreshed department object from building.departments even if IDs changed across publish", () => {
    const refreshedList: DepartmentLike[] = [
      { id: 5001, node_id: 10, name: "ห้องอุบัติเหตุฉุกเฉิน (ER)", floor: "ชั้น 1" },
      { id: 5002, node_id: 10, name: "คลินิกโรคผิวหนัง", floor: "Floor 2" },
    ];
    const matched = findMatchingDepartment(refreshedList, dermFloor2);
    assert.ok(matched);
    assert.equal(matched.id, 5002);
  });

  it("checks whether a selected department belongs to a building via node_id or departments list", () => {
    assert.equal(doesDepartmentBelongToBuilding(dermFloor2, buildingA), true);
    assert.equal(doesDepartmentBelongToBuilding(dermFloor2, { id: 10, departments: [] }), true);
    assert.equal(doesDepartmentBelongToBuilding(dermFloor2, buildingB), false);
    assert.equal(doesDepartmentBelongToBuilding(null, buildingA), false);
  });

  it("preserves selectedTargetDepartment on same building, syncs refreshed object, and clears on different building or explicit null", () => {
    // 1. Explicit department selection ("ไปชั้น 2")
    const picked = resolveNextTargetDepartment(null, buildingA, dermFloor2);
    assert.equal(picked?.id, 201);

    // 2. Re-selecting same building without explicit department preserves Floor 2
    const preserved = resolveNextTargetDepartment(picked, buildingA, undefined);
    assert.equal(preserved?.id, 201);

    // 3. Partial/empty departments payload on same building still preserves Floor 2
    const preservedPartial = resolveNextTargetDepartment(
      picked,
      { id: 10, departments: [] },
      undefined
    );
    assert.equal(preservedPartial?.id, 201);

    // 4. Switching to a different building clears selectedTargetDepartment
    const clearedOnSwitch = resolveNextTargetDepartment(picked, buildingB, undefined);
    assert.equal(clearedOnSwitch, null);

    // 5. Explicit clear (null) clears selectedTargetDepartment
    const clearedExplicit = resolveNextTargetDepartment(picked, buildingA, null);
    assert.equal(clearedExplicit, null);
  });

  it("expands only the highlighted destination floor by default in arrival accordion, or first floor when none selected", () => {
    const floors = ["1", "2", "3", "4"];
    assert.deepEqual(getInitialExpandedFloorKeys(floors, "2"), ["2"]);
    assert.deepEqual(getInitialExpandedFloorKeys(floors, "3"), ["3"]);
    assert.deepEqual(getInitialExpandedFloorKeys(floors, null), ["1"]);
    assert.deepEqual(getInitialExpandedFloorKeys(floors, "99"), ["1"]);
    assert.deepEqual(getInitialExpandedFloorKeys([], "2"), []);
  });
});
