import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getObstacleXRayPaintConfig,
  getRouteOnlyEdgeHitRadiusPx,
  getSelectClickTargetPolicy,
  getSelectHoverQueryLayers,
  isRouteNodeInteractive,
  OBSTACLE_3D_AND_ZONE_LAYERS,
  resolveRouteOnlyNextState,
  ROUTE_ONLY_EDGE_HIT_LAYERS,
  shouldAutoDisableRouteOnlyMode,
} from "./adminMapHitTest";

const SAMPLE_BUILDING_LAYERS = [
  "buildings-3d-solid",
  "buildings-3d-op-5",
  "buildings-3d-translucent",
] as const;

describe("adminMapHitTest — Route-Only layer & hit-test isolation", () => {
  it("excludes all 3D buildings, walkway roofs, trees, and zone polygons on hover when routeOnlyMode is ON", () => {
    const layersOn: readonly string[] = getSelectHoverQueryLayers(
      true,
      SAMPLE_BUILDING_LAYERS
    );
    const layersOnSet = new Set(layersOn);
    assert.deepEqual(layersOn, [...ROUTE_ONLY_EDGE_HIT_LAYERS]);
    assert.equal(layersOnSet.has("admin-edges-hitbox"), true);

    for (const obstacle of [
      ...OBSTACLE_3D_AND_ZONE_LAYERS,
      ...SAMPLE_BUILDING_LAYERS,
    ]) {
      assert.equal(
        layersOnSet.has(obstacle),
        false,
        `expected obstacle layer '${obstacle}' to be excluded in Route-Only mode`
      );
    }

    const layersOff = getSelectHoverQueryLayers(false, SAMPLE_BUILDING_LAYERS);
    assert.equal(layersOff.includes("admin-edges-hitbox"), true);
    assert.equal(layersOff.includes("buildings-3d-solid"), true);
    assert.equal(layersOff.includes("walkways-3d"), true);
    assert.equal(layersOff.includes("covered-walkway-hitbox"), true);
    assert.equal(layersOff.includes("parking-fill"), true);
    assert.equal(layersOff.includes("trees-3d"), true);
  });

  it("enforces strict click/interaction policy when routeOnlyMode is ON vs OFF", () => {
    const policyOn = getSelectClickTargetPolicy(true);
    assert.equal(policyOn.allowRouteEdges, true);
    assert.equal(policyOn.allowRouteNodes, true);
    assert.equal(policyOn.allowBuildingCenterNodes, false);
    assert.equal(policyOn.allow3DBuildings, false);
    assert.equal(policyOn.allowWalkwayRoofs, false);
    assert.equal(policyOn.allowCoveredWalkwayLines, false);
    assert.equal(policyOn.allowZonePolygons, false);
    assert.equal(policyOn.allowDecorativeProps, false);
    assert.equal(policyOn.allow3DHandlesAndMarquee, false);
    assert.equal(policyOn.allowDoubleClick3D, false);
    assert.equal(policyOn.allow3DDeleteShortcuts, false);

    const policyOff = getSelectClickTargetPolicy(false);
    assert.equal(policyOff.allowRouteEdges, true);
    assert.equal(policyOff.allowRouteNodes, true);
    assert.equal(policyOff.allowBuildingCenterNodes, true);
    assert.equal(policyOff.allow3DBuildings, true);
    assert.equal(policyOff.allowWalkwayRoofs, true);
    assert.equal(policyOff.allowCoveredWalkwayLines, true);
    assert.equal(policyOff.allowZonePolygons, true);
    assert.equal(policyOff.allowDecorativeProps, true);
    assert.equal(policyOff.allow3DHandlesAndMarquee, true);
    assert.equal(policyOff.allowDoubleClick3D, true);
    assert.equal(policyOff.allow3DDeleteShortcuts, true);
  });

  it("keeps routing nodes interactive while making building-center nodes click-through in Route-Only mode", () => {
    assert.equal(isRouteNodeInteractive({ is_building: false }, true), true);
    assert.equal(isRouteNodeInteractive({ is_building: null }, true), true);
    assert.equal(isRouteNodeInteractive({ is_building: true }, true), false);

    assert.equal(isRouteNodeInteractive({ is_building: false }, false), true);
    assert.equal(isRouteNodeInteractive({ is_building: true }, false), true);
  });
});

describe("adminMapHitTest — auto-disable on 3D modes", () => {
  it("auto-disables routeOnlyMode when entering + วางตึก 3D, โมเดล 3D, or 3D placement/walkway tools", () => {
    assert.equal(
      shouldAutoDisableRouteOnlyMode({ nextMode: "customize_3d" }),
      true
    );
    assert.equal(
      shouldAutoDisableRouteOnlyMode({ activatingPlaceDBBuilding: true }),
      true
    );
    assert.equal(
      shouldAutoDisableRouteOnlyMode({ activating3DPlacement: true }),
      true
    );
    assert.equal(
      shouldAutoDisableRouteOnlyMode({ activatingDrawWalkway: true }),
      true
    );
    assert.equal(
      shouldAutoDisableRouteOnlyMode({ activating3DInspectorSelect: true }),
      true
    );

    assert.equal(
      resolveRouteOnlyNextState(true, { nextMode: "customize_3d" }),
      false
    );
    assert.equal(
      resolveRouteOnlyNextState(true, { activatingPlaceDBBuilding: true }),
      false
    );
  });

  it("preserves routeOnlyMode across select and all routing sub-modes", () => {
    const routeFriendlyModes = [
      "select",
      "draw_path",
      "connect_edge",
      "place_node",
      "add_node",
      "delete",
      "toggle_edge",
    ] as const;

    for (const nextMode of routeFriendlyModes) {
      assert.equal(
        shouldAutoDisableRouteOnlyMode({ nextMode }),
        false,
        `expected '${nextMode}' not to auto-disable routeOnlyMode`
      );
      assert.equal(resolveRouteOnlyNextState(true, { nextMode }), true);
      assert.equal(resolveRouteOnlyNextState(false, { nextMode }), false);
    }
  });
});

describe("adminMapHitTest — view-only X-Ray paint & restoration", () => {
  it("flattens 3D extrusions with base=0, lowers obstacle opacity, and boosts edge hit radius when ON", () => {
    const xray = getObstacleXRayPaintConfig(true, {
      showSatelliteUnderlay: false,
      mode: "select",
      buildingOpacity: 0.92,
    });

    assert.equal(xray.isXRayActive, true);
    assert.equal(xray.buildingsSolidOpacity, 0.18);
    assert.equal(xray.buildingsTranslucentOpacity, 0.18);
    assert.equal(xray.buildingsBucketOpacity(5), 0.18);
    assert.equal(xray.buildingsBucketOpacity(1), 0.1);
    assert.equal(xray.buildingsHeight, 0.6);
    assert.equal(xray.buildingsBase, 0);
    assert.equal(xray.walkways3DOpacity, 0.18);
    assert.equal(xray.walkways3DHeight, 0.4);
    assert.equal(xray.walkways3DBase, 0);
    assert.equal(xray.trees3DOpacity, 0.15);
    assert.equal(xray.trees3DHeight, 0.4);
    assert.equal(xray.trees3DBase, 0);
    assert.equal(xray.parkingFillOpacity, 0.22);
    assert.equal(xray.greensFillOpacity, 0.22);
    assert.equal(xray.waterFillOpacity, 0.22);
    assert.equal(xray.edgeHitboxWidth, 24);
    assert.equal(getRouteOnlyEdgeHitRadiusPx(true), 20);
  });

  it("restores exact original MapLibre expressions, scene opacity, and satellite underlay values when OFF", () => {
    const normal = getObstacleXRayPaintConfig(false, {
      showSatelliteUnderlay: false,
      mode: "select",
      buildingOpacity: 0.78,
    });

    assert.equal(normal.isXRayActive, false);
    assert.equal(normal.buildingsSolidOpacity, 0.78);
    assert.equal(normal.buildingsTranslucentOpacity, 0.35);
    assert.equal(normal.buildingsBucketOpacity(9), 0.78);
    assert.equal(normal.buildingsBucketOpacity(4), 0.4);
    assert.deepEqual(normal.buildingsHeight, ["coalesce", ["get", "height"], 12]);
    assert.deepEqual(normal.buildingsBase, ["coalesce", ["get", "base_height"], 0]);
    assert.equal(normal.walkways3DOpacity, 0.65);
    assert.deepEqual(normal.walkways3DHeight, ["coalesce", ["get", "height"], 4.0]);
    assert.deepEqual(normal.walkways3DBase, ["coalesce", ["get", "base_height"], 2.6]);
    assert.equal(normal.trees3DOpacity, 0.88);
    assert.deepEqual(normal.trees3DHeight, ["coalesce", ["get", "height"], 6]);
    assert.deepEqual(normal.trees3DBase, ["coalesce", ["get", "base_height"], 2]);
    assert.equal(normal.parkingFillOpacity, 0.9);
    assert.equal(normal.greensFillOpacity, 0.8);
    assert.equal(normal.waterFillOpacity, 0.92);
    assert.equal(normal.edgeHitboxWidth, 16);
    assert.equal(getRouteOnlyEdgeHitRadiusPx(false), 14);

    const withSat = getObstacleXRayPaintConfig(false, {
      showSatelliteUnderlay: true,
      mode: "draw_path",
      buildingOpacity: 0.55,
    });
    assert.equal(withSat.satelliteUnderlayOpacity, 1);
    assert.equal(withSat.campusGroundOpacity, 0);
    assert.equal(withSat.parkingFillOpacity, 0.48);
    assert.equal(withSat.greensFillOpacity, 0.42);
    assert.equal(withSat.waterFillOpacity, 0.52);
    assert.equal(withSat.buildingsSolidOpacity, 0.92);
  });
});
