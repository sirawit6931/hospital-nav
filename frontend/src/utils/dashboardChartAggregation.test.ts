import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AnalyticsDailyPoint } from "../lib/analytics";
import {
  aggregateDailyTrend,
  type AggregatedTrendPoint,
  type ChartGranularity,
} from "./dashboardChartAggregation";

function sumSeries(points: readonly { page_views: number; nav_starts: number; nav_sim_starts: number }[]) {
  return points.reduce(
    (acc, p) => ({
      page_views: acc.page_views + p.page_views,
      nav_starts: acc.nav_starts + p.nav_starts,
      nav_sim_starts: acc.nav_sim_starts + p.nav_sim_starts,
    }),
    { page_views: 0, nav_starts: 0, nav_sim_starts: 0 }
  );
}

function assertDataConservation(
  raw: readonly AnalyticsDailyPoint[],
  aggregated: readonly AggregatedTrendPoint[],
  label: string
) {
  assert.deepEqual(sumSeries(aggregated), sumSeries(raw), `Data conservation failed for ${label}`);
}

describe("aggregateDailyTrend — daily mode", () => {
  it("preserves daily values in ascending date order with Thai labels", () => {
    const input: AnalyticsDailyPoint[] = [
      { date: "2026-12-25", page_views: 30, nav_starts: 10, nav_sim_starts: 5 },
      { date: "2026-12-24", page_views: 20, nav_starts: 6, nav_sim_starts: 2 },
    ];

    const res = aggregateDailyTrend(input, "daily");
    assert.equal(res.length, 2);
    assert.deepEqual(res[0], {
      key: "2026-12-24",
      xLabel: "24 ธ.ค.",
      tooltipLabel: "24 ธ.ค. 2569",
      page_views: 20,
      nav_starts: 6,
      nav_sim_starts: 2,
    });
    assert.deepEqual(res[1], {
      key: "2026-12-25",
      xLabel: "25 ธ.ค.",
      tooltipLabel: "25 ธ.ค. 2569",
      page_views: 30,
      nav_starts: 10,
      nav_sim_starts: 5,
    });
    assertDataConservation(input, res, "daily");
  });
});

describe("aggregateDailyTrend — weekly mode (ISO Week Mon–Sun)", () => {
  it("groups Monday through Sunday into the same ISO week with Thai labels", () => {
    // 2026-12-14 is Monday, 2026-12-20 is Sunday, 2026-12-21 is next Monday
    const input: AnalyticsDailyPoint[] = [
      { date: "2026-12-14", page_views: 10, nav_starts: 3, nav_sim_starts: 1 },
      { date: "2026-12-17", page_views: 15, nav_starts: 5, nav_sim_starts: 2 },
      { date: "2026-12-20", page_views: 25, nav_starts: 7, nav_sim_starts: 4 }, // Sunday belongs to Dec 14–20
      { date: "2026-12-21", page_views: 12, nav_starts: 4, nav_sim_starts: 3 }, // Next Monday Dec 21–27
    ];

    const res = aggregateDailyTrend(input, "weekly");
    assert.equal(res.length, 2);
    assert.deepEqual(res[0], {
      key: "2026-12-14",
      xLabel: "14–20 ธ.ค.",
      tooltipLabel: "14–20 ธ.ค. 69",
      page_views: 50,
      nav_starts: 15,
      nav_sim_starts: 7,
    });
    assert.deepEqual(res[1], {
      key: "2026-12-21",
      xLabel: "21–27 ธ.ค.",
      tooltipLabel: "21–27 ธ.ค. 69",
      page_views: 12,
      nav_starts: 4,
      nav_sim_starts: 3,
    });
    assertDataConservation(input, res, "weekly Mon-Sun");
  });

  it("formats cross-month and cross-year ISO weeks accurately", () => {
    // 2026-06-29 (Mon) – 2026-07-05 (Sun): cross-month, same year (2569 -> 69)
    const crossMonth: AnalyticsDailyPoint[] = [
      { date: "2026-06-30", page_views: 8, nav_starts: 2, nav_sim_starts: 1 },
      { date: "2026-07-02", page_views: 12, nav_starts: 3, nav_sim_starts: 2 },
    ];
    const cmRes = aggregateDailyTrend(crossMonth, "weekly");
    assert.equal(cmRes.length, 1);
    assert.equal(cmRes[0].key, "2026-06-29");
    assert.equal(cmRes[0].xLabel, "29 มิ.ย.–5 ก.ค.");
    assert.equal(cmRes[0].tooltipLabel, "29 มิ.ย.–5 ก.ค. 69");
    assertDataConservation(crossMonth, cmRes, "weekly cross-month");

    // 2026-12-28 (Mon) – 2027-01-03 (Sun): cross-year (69 -> 70)
    const crossYear: AnalyticsDailyPoint[] = [
      { date: "2026-12-31", page_views: 14, nav_starts: 4, nav_sim_starts: 1 },
      { date: "2027-01-02", page_views: 16, nav_starts: 6, nav_sim_starts: 2 },
    ];
    const cyRes = aggregateDailyTrend(crossYear, "weekly");
    assert.equal(cyRes.length, 1);
    assert.equal(cyRes[0].key, "2026-12-28");
    assert.equal(cyRes[0].xLabel, "28 ธ.ค.–3 ม.ค.");
    assert.equal(cyRes[0].tooltipLabel, "28 ธ.ค. 69–3 ม.ค. 70");
    assertDataConservation(crossYear, cyRes, "weekly cross-year");
  });

  it("zero-fills missing intermediate weeks between first and last week", () => {
    // Week 1: 2026-11-02..08, Week 2 (missing): 11-09..15, Week 3 (missing): 11-16..22, Week 4: 11-23..29
    const input: AnalyticsDailyPoint[] = [
      { date: "2026-11-03", page_views: 40, nav_starts: 10, nav_sim_starts: 5 },
      { date: "2026-11-25", page_views: 60, nav_starts: 20, nav_sim_starts: 8 },
    ];

    const res = aggregateDailyTrend(input, "weekly");
    assert.equal(res.length, 4);
    assert.deepEqual(
      res.map((p) => p.key),
      ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"]
    );
    assert.deepEqual(res[1], {
      key: "2026-11-09",
      xLabel: "9–15 พ.ย.",
      tooltipLabel: "9–15 พ.ย. 69",
      page_views: 0,
      nav_starts: 0,
      nav_sim_starts: 0,
    });
    assert.equal(res[2].page_views, 0);
    assert.equal(res[2].nav_starts, 0);
    assert.equal(res[2].nav_sim_starts, 0);
    assertDataConservation(input, res, "weekly zero-fill");
  });
});

describe("aggregateDailyTrend — monthly mode (YYYY-MM)", () => {
  it("groups across Buddhist-era year boundary and zero-fills missing months", () => {
    const input: AnalyticsDailyPoint[] = [
      { date: "2026-11-10", page_views: 100, nav_starts: 30, nav_sim_starts: 12 },
      { date: "2026-11-20", page_views: 50, nav_starts: 15, nav_sim_starts: 8 },
      // 2026-12 missing
      // 2027-01 missing
      { date: "2027-02-05", page_views: 80, nav_starts: 25, nav_sim_starts: 10 },
    ];

    const res = aggregateDailyTrend(input, "monthly");
    assert.equal(res.length, 4);
    assert.deepEqual(res, [
      {
        key: "2026-11",
        xLabel: "พ.ย. 69",
        tooltipLabel: "พ.ย. 2569",
        page_views: 150,
        nav_starts: 45,
        nav_sim_starts: 20,
      },
      {
        key: "2026-12",
        xLabel: "ธ.ค. 69",
        tooltipLabel: "ธ.ค. 2569",
        page_views: 0,
        nav_starts: 0,
        nav_sim_starts: 0,
      },
      {
        key: "2027-01",
        xLabel: "ม.ค. 70",
        tooltipLabel: "ม.ค. 2570",
        page_views: 0,
        nav_starts: 0,
        nav_sim_starts: 0,
      },
      {
        key: "2027-02",
        xLabel: "ก.พ. 70",
        tooltipLabel: "ก.พ. 2570",
        page_views: 80,
        nav_starts: 25,
        nav_sim_starts: 10,
      },
    ]);
    assertDataConservation(input, res, "monthly cross-year + zero-fill");
  });
});

describe("aggregateDailyTrend — edge cases & 6-month conservation", () => {
  it("handles empty array safely across all granularities", () => {
    const modes: ChartGranularity[] = ["daily", "weekly", "monthly"];
    for (const mode of modes) {
      assert.deepEqual(aggregateDailyTrend([], mode), []);
    }
  });

  it("handles single-day dataset cleanly with 1 point in every granularity", () => {
    const single: AnalyticsDailyPoint[] = [
      { date: "2026-12-25", page_views: 42, nav_starts: 11, nav_sim_starts: 3 },
    ];
    for (const mode of ["daily", "weekly", "monthly"] as const) {
      const res = aggregateDailyTrend(single, mode);
      assert.equal(res.length, 1);
      assertDataConservation(single, res, `single-day ${mode}`);
    }
    assert.equal(aggregateDailyTrend(single, "daily")[0].xLabel, "25 ธ.ค.");
    assert.equal(aggregateDailyTrend(single, "weekly")[0].xLabel, "21–27 ธ.ค.");
    assert.equal(aggregateDailyTrend(single, "monthly")[0].xLabel, "ธ.ค. 69");
  });

  it("conserves 100% of totals across a sparse 6-month span", () => {
    const sixMonthSpan: AnalyticsDailyPoint[] = [
      { date: "2026-07-01", page_views: 120, nav_starts: 40, nav_sim_starts: 15 },
      { date: "2026-07-19", page_views: 85, nav_starts: 22, nav_sim_starts: 9 },
      { date: "2026-09-05", page_views: 210, nav_starts: 65, nav_sim_starts: 30 },
      { date: "2026-10-14", page_views: 95, nav_starts: 31, nav_sim_starts: 11 },
      { date: "2026-12-25", page_views: 310, nav_starts: 90, nav_sim_starts: 44 },
    ];

    const daily = aggregateDailyTrend(sixMonthSpan, "daily");
    const weekly = aggregateDailyTrend(sixMonthSpan, "weekly");
    const monthly = aggregateDailyTrend(sixMonthSpan, "monthly");

    assert.equal(daily.length, 5);
    assert.equal(monthly.length, 6); // Jul, Aug, Sep, Oct, Nov, Dec 2026
    assert.deepEqual(
      monthly.map((m) => m.xLabel),
      ["ก.ค. 69", "ส.ค. 69", "ก.ย. 69", "ต.ค. 69", "พ.ย. 69", "ธ.ค. 69"]
    );
    assert.ok(weekly.length >= 25 && weekly.length <= 27);

    assertDataConservation(sixMonthSpan, daily, "6-month daily");
    assertDataConservation(sixMonthSpan, weekly, "6-month weekly");
    assertDataConservation(sixMonthSpan, monthly, "6-month monthly");
  });
});
