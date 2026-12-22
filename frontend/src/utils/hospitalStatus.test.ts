import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveBuildingStatus } from "../lib/hospital";

describe("resolveBuildingStatus ER word-boundary matching", () => {
  it("does NOT mark English words containing 'er' as red Emergency (ER) status", () => {
    for (const status of [
      "General Clinic",
      "Service Point",
      "Heart Center",
      "Referral Desk",
      "Water Station",
    ]) {
      const resolved = resolveBuildingStatus(status);
      assert.notEqual(
        resolved.tone,
        "rose",
        `Expected "${status}" not to resolve as rose/ER`
      );
      assert.equal(resolved.tone, "slate");
    }
  });

  it("still marks standalone ER and Thai emergency statuses as rose", () => {
    for (const status of [
      "ER",
      "er",
      "ER Room",
      "Open ER",
      "ฉุกเฉิน",
      "ห้องฉุกเฉิน",
      "เปิด 24 ชั่วโมง",
    ]) {
      const resolved = resolveBuildingStatus(status);
      assert.equal(
        resolved.tone,
        "rose",
        `Expected "${status}" to resolve as rose/ER`
      );
    }
  });
});
