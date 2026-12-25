import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildAnalyticsCsvFilename,
  buildAnalyticsQueryParams,
  formatThaiDateRangeBadge,
  getAllQuickPresets,
  getBangkokTodayYMD,
  getChartXAxisLabelIndices,
  getQuickPresetRange,
  parseYMD,
  validateCustomDateRange,
} from "./dashboardDateRange";

describe("getBangkokTodayYMD & parseYMD", () => {
  it("resolves Bangkok calendar date across UTC midnight boundary", () => {
    // 2026-12-24 17:30:00 UTC === 2026-12-25 00:30:00 +07:00
    const utcLate = new Date("2026-12-24T17:30:00.000Z");
    assert.equal(getBangkokTodayYMD(utcLate), "2026-12-25");

    // 2026-12-24 16:59:59 UTC === 2026-12-24 23:59:59 +07:00
    const utcBefore = new Date("2026-12-24T16:59:59.000Z");
    assert.equal(getBangkokTodayYMD(utcBefore), "2026-12-24");
  });

  it("rejects non-existent calendar dates including non-leap Feb 29", () => {
    assert.deepEqual(parseYMD("2024-02-29"), { year: 2024, month: 2, day: 29 });
    assert.equal(parseYMD("2026-02-29"), null);
    assert.equal(parseYMD("2026-04-31"), null);
    assert.equal(parseYMD("2026-13-01"), null);
    assert.equal(parseYMD("2026/12/01"), null);
    assert.equal(parseYMD(""), null);
  });
});

describe("Quick Presets (yesterday, this_month, last_month, this_quarter)", () => {
  it("computes all 4 quick presets for a regular date (2026-12-25)", () => {
    const now = new Date("2026-12-25T07:00:00.000Z"); // 14:00 Bangkok
    const presets = getAllQuickPresets(now);
    assert.equal(presets.length, 4);

    assert.deepEqual(getQuickPresetRange("yesterday", now), {
      key: "yesterday",
      label: "เมื่อวาน",
      from: "2026-12-24",
      to: "2026-12-24",
    });
    assert.deepEqual(getQuickPresetRange("this_month", now), {
      key: "this_month",
      label: "เดือนนี้",
      from: "2026-12-01",
      to: "2026-12-25",
    });
    assert.deepEqual(getQuickPresetRange("last_month", now), {
      key: "last_month",
      label: "เดือนที่แล้ว",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    assert.deepEqual(getQuickPresetRange("this_quarter", now), {
      key: "this_quarter",
      label: "ไตรมาสนี้",
      from: "2026-10-01",
      to: "2026-12-25",
    });
  });

  it("handles year boundary (Jan 1 -> yesterday & last_month in previous Dec)", () => {
    const jan1 = new Date("2026-01-01T03:00:00.000Z"); // 2026-01-01 10:00 +07:00
    assert.deepEqual(getQuickPresetRange("yesterday", jan1), {
      key: "yesterday",
      label: "เมื่อวาน",
      from: "2025-12-31",
      to: "2025-12-31",
    });
    assert.deepEqual(getQuickPresetRange("last_month", jan1), {
      key: "last_month",
      label: "เดือนที่แล้ว",
      from: "2025-12-01",
      to: "2025-12-31",
    });
    assert.deepEqual(getQuickPresetRange("this_quarter", jan1), {
      key: "this_quarter",
      label: "ไตรมาสนี้",
      from: "2026-01-01",
      to: "2026-01-01",
    });
  });

  it("handles leap year Feb 29 vs non-leap year Feb 28 for last_month", () => {
    const marLeap = new Date("2024-03-10T05:00:00.000Z");
    assert.deepEqual(getQuickPresetRange("last_month", marLeap), {
      key: "last_month",
      label: "เดือนที่แล้ว",
      from: "2024-02-01",
      to: "2024-02-29",
    });

    const marNonLeap = new Date("2026-03-10T05:00:00.000Z");
    assert.deepEqual(getQuickPresetRange("last_month", marNonLeap), {
      key: "last_month",
      label: "เดือนที่แล้ว",
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });

  it("computes Q1, Q2, Q3, Q4 start dates accurately", () => {
    const q1 = new Date("2026-02-14T05:00:00.000Z");
    const q2 = new Date("2026-05-20T05:00:00.000Z");
    const q3 = new Date("2026-08-12T05:00:00.000Z");
    const q4 = new Date("2026-11-05T05:00:00.000Z");

    assert.equal(getQuickPresetRange("this_quarter", q1).from, "2026-01-01");
    assert.equal(getQuickPresetRange("this_quarter", q2).from, "2026-04-01");
    assert.equal(getQuickPresetRange("this_quarter", q3).from, "2026-07-01");
    assert.equal(getQuickPresetRange("this_quarter", q4).from, "2026-10-01");
  });
});

describe("validateCustomDateRange", () => {
  const now = new Date("2026-12-25T07:00:00.000Z"); // 2026-12-25 Bangkok

  it("accepts valid ranges including single day and up to today", () => {
    const res1 = validateCustomDateRange("2026-12-01", "2026-12-15", now);
    assert.equal(res1.valid, true);
    assert.equal(res1.dayCount, 15);

    const res2 = validateCustomDateRange("2026-12-25", "2026-12-25", now);
    assert.equal(res2.valid, true);
    assert.equal(res2.dayCount, 1);
  });

  it("rejects from > to, future dates, missing dates, and spans > 366 days", () => {
    assert.equal(validateCustomDateRange("2026-12-20", "2026-12-10", now).valid, false);
    assert.equal(validateCustomDateRange("2026-12-01", "2026-12-26", now).valid, false);
    assert.equal(validateCustomDateRange("2026-12-26", "2026-12-27", now).valid, false);
    assert.equal(validateCustomDateRange("", "2026-12-15", now).valid, false);
    assert.equal(validateCustomDateRange("2026-12-01", "", now).valid, false);
    assert.equal(validateCustomDateRange("2025-12-01", "2026-12-25", now).valid, false);
  });
});

describe("formatThaiDateRangeBadge & API/CSV helpers", () => {
  it("formats compact Thai Buddhist-era badges and preset labels", () => {
    assert.equal(
      formatThaiDateRangeBadge("2026-11-01", "2026-11-30", "last_month"),
      "เดือนที่แล้ว"
    );
    assert.equal(
      formatThaiDateRangeBadge("2026-12-15", "2026-12-15"),
      "15 ธ.ค. 69"
    );
    assert.equal(
      formatThaiDateRangeBadge("2026-12-01", "2026-12-15"),
      "1–15 ธ.ค. 69"
    );
    assert.equal(
      formatThaiDateRangeBadge("2026-11-25", "2026-12-10"),
      "25 พ.ย. – 10 ธ.ค. 69"
    );
    assert.equal(
      formatThaiDateRangeBadge("2025-12-25", "2026-01-05"),
      "25 ธ.ค. 68 – 5 ม.ค. 69"
    );
  });

  it("builds consistent query params and CSV filenames for legacy and custom ranges", () => {
    const now = new Date("2026-12-25T07:00:00.000Z");

    assert.deepEqual(buildAnalyticsQueryParams("7d", null), { range: "7d" });
    assert.deepEqual(
      buildAnalyticsQueryParams("custom", { from: "2026-12-01", to: "2026-12-15" }),
      { range: "custom", from: "2026-12-01", to: "2026-12-15" }
    );

    assert.equal(
      buildAnalyticsCsvFilename("7d", null, now),
      "hospital-nav-analytics-7d-20261225.csv"
    );
    assert.equal(
      buildAnalyticsCsvFilename("custom", { from: "2026-12-01", to: "2026-12-15" }, now),
      "analytics_2026-12-01_to_2026-12-15.csv"
    );
  });

  it("space X-axis labels cleanly without crowding the final label", () => {
    for (const len of [7, 15, 30, 31, 32, 90, 180]) {
      const indices = Array.from(getChartXAxisLabelIndices(len)).sort((a, b) => a - b);
      assert.equal(indices[0], 0);
      assert.equal(indices[indices.length - 1], len - 1);
      assert.ok(indices.length <= 8, `too many labels (${indices.length}) for len=${len}`);
      if (len > 14 && indices.length >= 2) {
        const lastGap = indices[indices.length - 1] - indices[indices.length - 2];
        assert.ok(lastGap >= 2, `last two labels too close (${lastGap}) for len=${len}`);
      }
    }
  });
});
