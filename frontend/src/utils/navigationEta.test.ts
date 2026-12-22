import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WALKING_SPEED_M_PER_MIN,
  buildActiveNavigationSteps,
  computeRouteProgress,
} from "../lib/navigation";
import { formatDistanceAndTime } from "../lib/hospital";
import { formatDistanceAndTimeLocalized } from "../lib/hospitalTranslations";
import type { MapNode, RouteResponse } from "../lib/api";

function makeNorthPath(lengthMeters: number): [number, number][] {
  const startLat = 17.1633;
  const lng = 104.158;
  const endLat = startLat + lengthMeters / 111320;
  return [
    [startLat, lng],
    [endLat, lng],
  ];
}

function makeDummyRoute(path: [number, number][], totalDistanceM: number): RouteResponse {
  const target: MapNode = {
    id: 1,
    name: "อาคารทดสอบ",
    is_building: true,
    keywords: "",
    indoor_guide: "",
    image_url: "",
    lat: path[path.length - 1][0],
    lng: path[path.length - 1][1],
  };
  return {
    path,
    total_distance_m: totalDistanceM,
    estimated_walk_min: Math.round((totalDistanceM / 65) * 100) / 100,
    target_building: target,
  };
}

describe("frontend walking speed & ETA alignment (65 m/min)", () => {
  it("exports DEFAULT_WALKING_SPEED_M_PER_MIN as 65", () => {
    assert.equal(DEFAULT_WALKING_SPEED_M_PER_MIN, 65);
  });

  it("computes computeRouteProgress remainingMinutes using 65 m/min", () => {
    // 200m at 65 m/min = 3.08 min -> ceil = 4 min (would be 3 min at 80 m/min)
    const path200 = makeNorthPath(200);
    const route200 = makeDummyRoute(path200, 200);
    const steps200 = buildActiveNavigationSteps(route200, "en");
    const prog200 = computeRouteProgress(path200[0], path200, steps200, 5);
    assert.ok(prog200);
    assert.equal(prog200.remainingMinutes, 4);

    // 125m at 65 m/min = 1.92 min -> ceil = 2 min
    const path125 = makeNorthPath(125);
    const route125 = makeDummyRoute(path125, 125);
    const steps125 = buildActiveNavigationSteps(route125, "en");
    const prog125 = computeRouteProgress(path125[0], path125, steps125, 5);
    assert.ok(prog125);
    assert.equal(prog125.remainingMinutes, 2);

    // 30m -> minimum 1 min
    const path30 = makeNorthPath(30);
    const route30 = makeDummyRoute(path30, 30);
    const steps30 = buildActiveNavigationSteps(route30, "en");
    const prog30 = computeRouteProgress(path30[0], path30, steps30, 5);
    assert.ok(prog30);
    assert.equal(prog30.remainingMinutes, 1);
  });

  it("aligns formatDistanceAndTime and formatDistanceAndTimeLocalized to 65 m/min", () => {
    // 195m / 65 = 3 min (would be 2 min at 80 m/min)
    assert.equal(formatDistanceAndTime(195).walkMin, 3);
    assert.equal(formatDistanceAndTimeLocalized(195, "en").walkMin, 3);
    assert.equal(formatDistanceAndTimeLocalized(195, "th").walkMin, 3);
  });
});
