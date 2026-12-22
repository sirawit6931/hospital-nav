import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyBuildingLabelTier,
  computeBuildingLabelSortKey,
  formatMapBuildingLabel,
  visualCharLength,
} from "../lib/mapLabels";

describe("formatMapBuildingLabel", () => {
  it("shortens verbose slash-separated building names in overview mode and keeps <= 2 lines", () => {
    const formatted = formatMapBuildingLabel(
      "อาคารดอกลำดวน / อาชีวอนามัย / ห้องสมุด คลังเภสัชกรรม",
      { mode: "overview", lang: "th" }
    );
    assert.equal(formatted, "อาคารดอกลำดวน");
    assert.ok(formatted.split("\n").length <= 2);
  });

  it("keeps concise parenthetical nicknames intact and balanced on 2 lines", () => {
    assert.equal(
      formatMapBuildingLabel("ตึก 10 ชั้น (ตึกร่มเย็น)", { mode: "overview" }),
      "ตึก 10 ชั้น\n(ตึกร่มเย็น)"
    );
    assert.equal(
      formatMapBuildingLabel("ตึกร่มธรรม (ตึก 8 ชั้น)", { mode: "overview" }),
      "ตึกร่มธรรม\n(ตึก 8 ชั้น)"
    );
    assert.equal(
      formatMapBuildingLabel("อาคารผู้ป่วยหนัก (MICU 1) / อาคารผู้ป่วยสูตินรีเวช", {
        mode: "overview",
      }),
      "อาคารผู้ป่วยหนัก\n(MICU 1)"
    );
  });

  it("wraps long Thai compound names cleanly without detaching Thai tone marks or vowels", () => {
    const erLabel = formatMapBuildingLabel(
      "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก",
      { mode: "overview", lang: "th" }
    );
    const lines = erLabel.split("\n");
    assert.equal(lines.length, 2);
    assert.equal(erLabel, "อาคารอุบัติเหตุฉุกเฉิน\nและผู้ป่วยนอก");

    // Verify no line begins with a Thai combining vowel/tone mark
    const leadingCombiningRe = /^[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/;
    for (const line of lines) {
      assert.equal(leadingCombiningRe.test(line), false);
    }
  });

  it("wraps spaced multi-word Thai building names cleanly to at most 2 lines", () => {
    const surgery = formatMapBuildingLabel("อาคารศัลยกรรม คลอดผ่าตัด", {
      mode: "overview",
    });
    assert.equal(surgery, "อาคารศัลยกรรม\nคลอดผ่าตัด");
    assert.ok(surgery.split("\n").length <= 2);

    const analysis = formatMapBuildingLabel("อาคารวิเคราะห์ วิจัย บำบัด", {
      mode: "overview",
    });
    assert.equal(analysis.split("\n").length, 2);
    assert.ok(analysis.includes("วิเคราะห์"));
    assert.ok(analysis.includes("บำบัด"));
  });

  it("handles disabled suffix idempotently without exceeding 2 lines", () => {
    const disabledShort = formatMapBuildingLabel("อาคารโภชนาการ (ปิดใช้งาน)", {
      mode: "overview",
      lang: "th",
    });
    assert.equal(disabledShort, "อาคารโภชนาการ\n(ปิดใช้งาน)");
    assert.ok(disabledShort.split("\n").length <= 2);

    const disabledTwoLine = formatMapBuildingLabel("ตึก 10 ชั้น (ตึกร่มเย็น)", {
      mode: "overview",
      isDisabled: true,
      lang: "th",
    });
    assert.equal(disabledTwoLine.split("\n").length, 2);
    assert.ok(disabledTwoLine.endsWith("(ปิดใช้งาน)"));
  });

  it("counts Thai visual character length without inflating for combining marks", () => {
    // "ตึกร่มเย็น" has 7 base visual characters (ต ก ร ม เ ย น) + 3 combining marks
    assert.equal(visualCharLength("ตึกร่มเย็น"), 7);
  });
});

describe("classifyBuildingLabelTier & computeBuildingLabelSortKey", () => {
  it("classifies all 9 major landmark/clinical buildings as Tier 1", () => {
    const primaryNames = [
      "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก",
      "ตึก 10 ชั้น (ตึกร่มเย็น)",
      "ตึกร่มธรรม (ตึก 8 ชั้น)",
      "อาคารหัวใจเพื่อแผ่นดิน",
      "อาคารรังสีรักษา",
      "อาคารศัลยกรรม คลอดผ่าตัด",
      "อาคารวิเคราะห์ วิจัย บำบัด",
      "โบสถ์หลวงพ่อเลไลย์",
      "โบสถ์หลวงพ่อองค์ดำ",
      "อาคารไตเทียมเอกชน",
    ];

    for (const name of primaryNames) {
      assert.equal(
        classifyBuildingLabelTier({ name }),
        1,
        `Expected "${name}" to be Tier 1`
      );
    }
  });

  it("classifies smaller/support buildings as Tier 2", () => {
    const secondaryNames = [
      "อาคารโภชนาการ",
      "ร้านค้าสวัสดิการ",
      "งานซักฟอก",
      "โรงพักขยะ",
      "อาคารพัสดุ / คลังเวชภัณฑ์",
      "อาคารซ่อมบำรุง",
    ];

    for (const name of secondaryNames) {
      assert.equal(
        classifyBuildingLabelTier({ name, category: "support", priority: 2 }),
        2,
        `Expected "${name}" to be Tier 2`
      );
    }
  });

  it("promotes target and selected buildings to Tier 1 and ranks Tier 1 strictly above Tier 2", () => {
    assert.equal(
      classifyBuildingLabelTier({
        name: "อาคารโภชนาการ",
        category: "support",
        is_target: true,
      }),
      1
    );
    assert.equal(
      classifyBuildingLabelTier({
        name: "อาคารโภชนาการ",
        category: "support",
        is_selected: true,
      }),
      1
    );

    const targetKey = computeBuildingLabelSortKey({
      name: "อาคารโภชนาการ",
      is_target: true,
      linked_node_id: 99,
    });
    const selectedKey = computeBuildingLabelSortKey({
      name: "อาคารโภชนาการ",
      is_selected: true,
      linked_node_id: 99,
    });
    const tier1Key = computeBuildingLabelSortKey({
      name: "อาคารหัวใจเพื่อแผ่นดิน",
      linked_node_id: 10,
    });
    const tier2LinkedKey = computeBuildingLabelSortKey({
      name: "อาคารโภชนาการ",
      linked_node_id: 42,
    });
    const tier2SupportKey = computeBuildingLabelSortKey({
      name: "งานซักฟอก",
      linked_node_id: null,
    });

    assert.ok(targetKey < selectedKey);
    assert.ok(selectedKey < tier1Key);
    assert.ok(tier1Key < tier2LinkedKey);
    assert.ok(tier2LinkedKey < tier2SupportKey);
  });
});
