import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  hasThai,
  needsDynamicTranslation,
  setDynamicTranslations,
  translatePlaceName,
} from "../lib/hospitalTranslations";

describe("hospitalTranslations alignment between translatePlaceName and needsDynamicTranslation", () => {
  it("skips dynamic translation for exact curated building names", () => {
    const exact = "ตึกร่มเย็น";
    const translated = translatePlaceName(exact, "en");
    assert.equal(translated, "Romyen Building");
    assert.equal(hasThai(translated), false);
    assert.equal(needsDynamicTranslation(exact, "en", { allowContains: true }), false);
    assert.equal(needsDynamicTranslation(exact, "en"), false);
  });

  it("aligns fuzzy contains-matched building names so no wasted /api/translate calls fire", () => {
    const adminEdited = "อาคารร่มเย็น (ปรับปรุงใหม่)";
    const translated = translatePlaceName(adminEdited, "en");
    assert.equal(translated, "Romyen Building");
    assert.equal(hasThai(translated), false);
    assert.equal(
      needsDynamicTranslation(adminEdited, "en", { allowContains: true }),
      false
    );
  });

  it("keeps allowContains=false default so free-text sentences mentioning a building still translate", () => {
    const sentence = "ย้ายจุดคัดกรองไปตึกร่มเย็นชั่วคราว";
    assert.equal(needsDynamicTranslation(sentence, "en"), true);
    assert.equal(
      needsDynamicTranslation(sentence, "en", { allowContains: false }),
      true
    );
  });

  it("respects NON_BUILDING_PREFIXES even when allowContains=true", () => {
    const connector = "ทางเชื่อมตึกร่มเย็นฝั่งใหม่";
    assert.equal(
      needsDynamicTranslation(connector, "en", { allowContains: true }),
      true
    );
  });

  it("requests dynamic translation for unknown building names until cached", () => {
    const customName = "อาคารศูนย์นวัตกรรมทดสอบเฉพาะกิจ";
    assert.equal(
      needsDynamicTranslation(customName, "en", { allowContains: true }),
      true
    );

    const added = setDynamicTranslations(
      { [customName]: "Special Innovation Test Building" },
      "en"
    );
    assert.equal(added, 1);
    assert.equal(
      translatePlaceName(customName, "en"),
      "Special Innovation Test Building"
    );
    assert.equal(
      needsDynamicTranslation(customName, "en", { allowContains: true }),
      false
    );
  });
});
