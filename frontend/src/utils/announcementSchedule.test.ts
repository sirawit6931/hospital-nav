import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeExpiryFromPreset,
  detectMatchingDurationPreset,
  formatThaiAnnouncementScheduleSummary,
  isScheduleRangeInvalid,
  parseLocalDateTimeInput,
  toDateTimeLocalValue,
} from "./announcementSchedule";

describe("parseLocalDateTimeInput & toDateTimeLocalValue", () => {
  it("parses datetime-local strings using local date components without timezone drift", () => {
    const parsed = parseLocalDateTimeInput("2027-01-22T10:55");
    assert.ok(parsed);
    assert.equal(parsed.getFullYear(), 2027);
    assert.equal(parsed.getMonth(), 0); // January
    assert.equal(parsed.getDate(), 22);
    assert.equal(parsed.getHours(), 10);
    assert.equal(parsed.getMinutes(), 55);
    assert.equal(toDateTimeLocalValue(parsed), "2027-01-22T10:55");
  });

  it("rejects impossible calendar dates and empty strings", () => {
    assert.equal(parseLocalDateTimeInput(""), null);
    assert.equal(parseLocalDateTimeInput("2027-02-30T10:00"), null);
    assert.equal(toDateTimeLocalValue(""), "");
  });
});

describe("computeExpiryFromPreset", () => {
  it("computes exact target timestamps for 24h, 3d, 7d, and 30d from a baseDate", () => {
    const base = new Date(2026, 11, 23, 10, 55, 0, 0); // 23 Dec 2026 10:55 local

    const exp24h = computeExpiryFromPreset("24h", base);
    assert.equal(exp24h.getTime() - base.getTime(), 24 * 3600_000);
    assert.equal(toDateTimeLocalValue(exp24h), "2026-12-24T10:55");

    const exp3d = computeExpiryFromPreset("3d", base);
    assert.equal(exp3d.getTime() - base.getTime(), 72 * 3600_000);
    assert.equal(toDateTimeLocalValue(exp3d), "2026-12-26T10:55");

    const exp7d = computeExpiryFromPreset("7d", base);
    assert.equal(exp7d.getTime() - base.getTime(), 168 * 3600_000);
    assert.equal(toDateTimeLocalValue(exp7d), "2026-12-30T10:55");

    const exp30d = computeExpiryFromPreset("30d", base);
    assert.equal(exp30d.getTime() - base.getTime(), 720 * 3600_000);
    assert.equal(toDateTimeLocalValue(exp30d), "2027-01-22T10:55");
  });
});

describe("detectMatchingDurationPreset", () => {
  it("detects 24h, 3d, 7d, and 30d accurately relative to startsAt or now", () => {
    const base = new Date(2026, 11, 23, 10, 55, 0, 0);
    const baseIso = base.toISOString();

    assert.equal(
      detectMatchingDurationPreset(
        null,
        computeExpiryFromPreset("24h", base).toISOString(),
        base
      ),
      "24h"
    );
    assert.equal(
      detectMatchingDurationPreset(
        baseIso,
        computeExpiryFromPreset("3d", base).toISOString()
      ),
      "3d"
    );
    assert.equal(
      detectMatchingDurationPreset(
        baseIso,
        computeExpiryFromPreset("7d", base).toISOString()
      ),
      "7d"
    );
    assert.equal(
      detectMatchingDurationPreset(
        null,
        computeExpiryFromPreset("30d", base).toISOString(),
        base
      ),
      "30d"
    );
  });

  it("tolerates small second/minute drift within 5 minutes and falls back to custom otherwise", () => {
    const base = new Date(2026, 11, 23, 10, 55, 0, 0);
    const slightlyShifted7d = new Date(
      base.getTime() + 168 * 3600_000 - 2 * 60_000
    );
    assert.equal(
      detectMatchingDurationPreset(null, slightlyShifted7d.toISOString(), base),
      "7d"
    );

    const custom5d = new Date(base.getTime() + 5 * 24 * 3600_000);
    assert.equal(
      detectMatchingDurationPreset(null, custom5d.toISOString(), base),
      "custom"
    );

    // Inverted or missing expiry returns custom
    assert.equal(detectMatchingDurationPreset(null, null, base), "custom");
    assert.equal(
      detectMatchingDurationPreset(
        "2026-12-25T10:00",
        "2026-12-24T10:00",
        base
      ),
      "custom"
    );
  });
});

describe("isScheduleRangeInvalid & formatThaiAnnouncementScheduleSummary", () => {
  it("formats permanent mode summary clearly", () => {
    assert.equal(
      formatThaiAnnouncementScheduleSummary("always", "", "", "24h"),
      "แสดงตลอดจนกว่าจะปิดหรือลบประกาศ"
    );
    assert.equal(
      isScheduleRangeInvalid("always", "2027-01-25T10:00", "2027-01-22T10:00"),
      false
    );
  });

  it("formats immediate-start scheduled summary in Thai Buddhist era", () => {
    // 22 Jan 2027 is Friday (ศ.) -> BE 2570
    const summary = formatThaiAnnouncementScheduleSummary(
      "scheduled",
      "",
      "2027-01-22T10:55",
      "30d"
    );
    assert.equal(
      summary,
      "แสดงทันที จนถึง ศ. 22 ม.ค. 2570 เวลา 10:55 น. (30 วัน)"
    );
  });

  it("formats future-start scheduled summary with custom preset indicator", () => {
    // 28 Dec 2026 is Monday (จ.) -> BE 2569; 4 Jan 2027 is Monday (จ.) -> BE 2570
    const summary = formatThaiAnnouncementScheduleSummary(
      "scheduled",
      "2026-12-28T09:00",
      "2027-01-04T09:00",
      "custom"
    );
    assert.equal(
      summary,
      "เริ่ม จ. 28 ธ.ค. 2569 เวลา 09:00 น. ถึง จ. 4 ม.ค. 2570 เวลา 09:00 น. (กำหนดเอง)"
    );
  });

  it("detects inverted or equal start/expiry ranges and warns clearly", () => {
    assert.equal(
      isScheduleRangeInvalid(
        "scheduled",
        "2027-01-22T10:55",
        "2027-01-22T10:55"
      ),
      true
    );
    assert.equal(
      isScheduleRangeInvalid(
        "scheduled",
        "2027-01-23T10:55",
        "2027-01-22T10:55"
      ),
      true
    );
    assert.equal(
      formatThaiAnnouncementScheduleSummary(
        "scheduled",
        "2027-01-23T10:55",
        "2027-01-22T10:55",
        "custom"
      ),
      "เวลาหมดอายุต้องอยู่หลังเวลาเริ่มแสดง"
    );
    assert.equal(
      isScheduleRangeInvalid(
        "scheduled",
        "2027-01-22T10:55",
        "2027-01-23T10:55"
      ),
      false
    );
  });
});
