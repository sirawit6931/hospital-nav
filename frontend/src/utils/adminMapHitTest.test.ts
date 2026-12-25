import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildEffectiveAdminArrivalLinkFeatures,
  buildEffectiveAdminEdgeFeatures,
  getObstacleXRayPaintConfig,
  getRouteOnlyEdgeHitRadiusPx,
  getSelectClickTargetPolicy,
  getSelectHoverQueryLayers,
  getWalkwayOverlayFocusConfig,
  getWorkspaceVisibilityPolicy,
  getZoomAdaptiveNodeRadiusPx,
  isNodeDependentEditorMode,
  isRouteNodeInteractive,
  OBSTACLE_3D_AND_ZONE_LAYERS,
  reconcilePendingNodeCoords,
  resolveEffectiveNodeCoord,
  resolveHideAllNodesTransition,
  resolveRouteOnlyNextState,
  ROUTE_ONLY_EDGE_HIT_LAYERS,
  shouldAutoDisableRouteOnlyMode,
  type AdminMapEdgeLike,
  type AdminMapNodeLike,
  type NodeCoord,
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
    assert.equal(resolveRouteOnlyNextState(true, { nextMode: "edit_roads" }), false);
    assert.equal(isNodeDependentEditorMode("edit_roads"), false);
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

describe("adminMapHitTest — Workspace Visibility Policy (Viewer vs Edit + Hide All Nodes)", () => {
  it("hides ALL nodes, edges, arrival links, and editing chrome and blocks ALL edit hit-tests in Viewer Mode", () => {
    const cases = [
      getWorkspaceVisibilityPolicy("viewer", false, false),
      getWorkspaceVisibilityPolicy("viewer", true, false),
      getWorkspaceVisibilityPolicy("viewer", false, true),
      getWorkspaceVisibilityPolicy("viewer", true, true),
    ];

    for (const policy of cases) {
      assert.equal(policy.workspaceMode, "viewer");
      assert.equal(policy.isViewerMode, true);
      assert.equal(policy.showNodes, false);
      assert.equal(policy.showEdges, false);
      assert.equal(policy.showArrivalLinks, false);
      assert.equal(policy.showEditingChrome, false);
      assert.equal(policy.allowEditInteractions, false);
      assert.equal(policy.allowRouteEdgeClick, false);
      assert.equal(policy.allowRouteNodeClick, false);
      assert.equal(policy.allowBuildingCenterNodeClick, false);
    }
  });

  it("hides all nodes and blocks hidden-node clicks/deletes while keeping route edges visible & clickable in Edit Mode + hideAllNodes", () => {
    const policy = getWorkspaceVisibilityPolicy("edit", true, false);
    assert.equal(policy.isViewerMode, false);
    assert.equal(policy.showNodes, false);
    assert.equal(policy.showArrivalLinks, false);
    assert.equal(policy.showEdges, true);
    assert.equal(policy.showEditingChrome, true);
    assert.equal(policy.allowEditInteractions, true);
    assert.equal(policy.allowRouteEdgeClick, true);
    assert.equal(policy.allowRouteNodeClick, false);
    assert.equal(policy.allowBuildingCenterNodeClick, false);

    const policyWithRouteOnly = getWorkspaceVisibilityPolicy("edit", true, true);
    assert.equal(policyWithRouteOnly.showNodes, false);
    assert.equal(policyWithRouteOnly.showEdges, true);
    assert.equal(policyWithRouteOnly.allowRouteEdgeClick, true);
    assert.equal(policyWithRouteOnly.allowRouteNodeClick, false);
    assert.equal(policyWithRouteOnly.allowBuildingCenterNodeClick, false);
  });

  it("shows both edges and nodes in Edit Mode when hideAllNodes is false, respecting routeOnlyMode for green building centers", () => {
    const normalEdit = getWorkspaceVisibilityPolicy("edit", false, false);
    assert.equal(normalEdit.showNodes, true);
    assert.equal(normalEdit.showEdges, true);
    assert.equal(normalEdit.showArrivalLinks, true);
    assert.equal(normalEdit.allowRouteEdgeClick, true);
    assert.equal(normalEdit.allowRouteNodeClick, true);
    assert.equal(normalEdit.allowBuildingCenterNodeClick, true);

    const routeOnlyEdit = getWorkspaceVisibilityPolicy("edit", false, true);
    assert.equal(routeOnlyEdit.showNodes, true);
    assert.equal(routeOnlyEdit.showEdges, true);
    assert.equal(routeOnlyEdit.allowRouteNodeClick, true);
    assert.equal(routeOnlyEdit.allowBuildingCenterNodeClick, false);
  });
});

describe("adminMapHitTest — Auto-unhide guardrail for node-dependent routing tools", () => {
  it("auto-unhides nodes when activating draw_path, connect_edge, place_node, add_node, or placingArrivalBuilding while hidden", () => {
    const nodeDependentModes = [
      "draw_path",
      "connect_edge",
      "place_node",
      "add_node",
    ] as const;

    for (const nextMode of nodeDependentModes) {
      assert.equal(isNodeDependentEditorMode(nextMode), true);
      assert.deepEqual(resolveHideAllNodesTransition(true, { nextMode }), {
        nextHideAllNodes: false,
        autoUnhidden: true,
      });
    }

    assert.deepEqual(
      resolveHideAllNodesTransition(true, { placingArrivalBuilding: true }),
      { nextHideAllNodes: false, autoUnhidden: true }
    );
  });

  it("keeps hideAllNodes enabled for select, delete, toggle_edge, and customize_3d", () => {
    const edgeOr3DModes = [
      "select",
      "delete",
      "toggle_edge",
      "customize_3d",
    ] as const;

    for (const nextMode of edgeOr3DModes) {
      assert.equal(isNodeDependentEditorMode(nextMode), false);
      assert.deepEqual(resolveHideAllNodesTransition(true, { nextMode }), {
        nextHideAllNodes: true,
        autoUnhidden: false,
      });
    }
  });

  it("does not report autoUnhidden when nodes are already visible", () => {
    assert.deepEqual(
      resolveHideAllNodesTransition(false, { nextMode: "draw_path" }),
      { nextHideAllNodes: false, autoUnhidden: false }
    );
    assert.deepEqual(
      resolveHideAllNodesTransition(false, { placingArrivalBuilding: true }),
      { nextHideAllNodes: false, autoUnhidden: false }
    );
  });
});

describe("adminMapHitTest — Zoom-adaptive GPU node radius", () => {
  it("scales node circle radii smoothly upward from zoomed-out to zoomed-in for all node tiers", () => {
    const tiers = ["junction", "indoor", "arrival", "building"] as const;
    for (const tier of tiers) {
      const rOut = getZoomAdaptiveNodeRadiusPx(tier, 15.0);
      const rMid = getZoomAdaptiveNodeRadiusPx(tier, 17.5);
      const rIn = getZoomAdaptiveNodeRadiusPx(tier, 20.5);
      assert.equal(
        rOut < rMid && rMid < rIn,
        true,
        `expected monotonic zoom radius for tier '${tier}' (${rOut}, ${rMid}, ${rIn})`
      );
    }
    // Hierarchy: junction < indoor < arrival < building at mid zoom
    assert.equal(
      getZoomAdaptiveNodeRadiusPx("junction", 17.5) <
        getZoomAdaptiveNodeRadiusPx("indoor", 17.5) &&
        getZoomAdaptiveNodeRadiusPx("indoor", 17.5) <
          getZoomAdaptiveNodeRadiusPx("arrival", 17.5) &&
        getZoomAdaptiveNodeRadiusPx("arrival", 17.5) <
          getZoomAdaptiveNodeRadiusPx("building", 17.5),
      true
    );
  });
});

describe("adminMapHitTest — Consecutive WebGL node drags (Single Source of Truth)", () => {
  const baseNodes: AdminMapNodeLike[] = [
    { id: 7465, lat: 17.1551, lng: 104.1481, node_type: "junction", is_active: true },
    { id: 7432, lat: 17.1552, lng: 104.1482, node_type: "junction", is_active: true },
    { id: 7500, lat: 17.1553, lng: 104.1483, node_type: "junction", is_active: true },
    {
      id: 9001,
      lat: 17.1560,
      lng: 104.1490,
      is_building: true,
      node_type: "building",
      is_active: true,
    },
    {
      id: 7466,
      lat: 17.1558,
      lng: 104.1488,
      is_building: false,
      node_type: "building_entrance",
      building_node_id: 9001,
      is_active: true,
    },
  ];

  const edges: AdminMapEdgeLike[] = [
    { id: 101, from_node: 7465, to_node: 7500, is_active: true, distance_m: 25 },
    { id: 102, from_node: 7432, to_node: 7500, is_active: true, distance_m: 18 },
    { id: 103, from_node: 7465, to_node: 7432, is_active: true, distance_m: 15 },
  ];

  it("keeps Node A and all of Node A's edges 100% locked at Node A's new position when immediately dragging Node B", () => {
    const pending = new Map<number, NodeCoord>();

    // Step 1: Drag Node A (#7465) to a new coordinate and commit (before baseNodes/API refreshes)
    const nodeANew: NodeCoord = { lat: 17.1575, lng: 104.1505 };
    pending.set(7465, nodeANew);

    // Step 2: Immediately start dragging Node B (#7432) to a live coordinate
    const nodeBLive = { nodeId: 7432, lat: 17.1540, lng: 104.1470 };

    // Verify effective node coordinates
    assert.deepEqual(resolveEffectiveNodeCoord(baseNodes[0], pending, nodeBLive), nodeANew);
    assert.deepEqual(resolveEffectiveNodeCoord(baseNodes[1], pending, nodeBLive), {
      lat: nodeBLive.lat,
      lng: nodeBLive.lng,
    });
    assert.deepEqual(resolveEffectiveNodeCoord(baseNodes[2], pending, nodeBLive), {
      lat: 17.1553,
      lng: 104.1483,
    });

    // Verify edge geometries
    const edgeFeatures = buildEffectiveAdminEdgeFeatures(
      baseNodes,
      edges,
      pending,
      nodeBLive
    );
    const byEdgeId = new Map(
      edgeFeatures.map((f) => [Number(f.properties?.id), f.geometry.coordinates])
    );

    // Edge 101 (Node A -> #7500): Node A MUST stay locked at nodeANew, #7500 untouched
    assert.deepEqual(byEdgeId.get(101), [
      [nodeANew.lng, nodeANew.lat],
      [104.1483, 17.1553],
    ]);
    // Edge 102 (Node B -> #7500): Node B moves to nodeBLive, #7500 untouched
    assert.deepEqual(byEdgeId.get(102), [
      [nodeBLive.lng, nodeBLive.lat],
      [104.1483, 17.1553],
    ]);
    // Edge 103 (Node A -> Node B): Node A locked at nodeANew while Node B moves to nodeBLive
    assert.deepEqual(byEdgeId.get(103), [
      [nodeANew.lng, nodeANew.lat],
      [nodeBLive.lng, nodeBLive.lat],
    ]);
  });

  it("preserves committed arrival point link coordinates while dragging another node", () => {
    const pending = new Map<number, NodeCoord>([
      [7466, { lat: 17.1562, lng: 104.1492 }],
    ]);
    const activeDrag = { nodeId: 7432, lat: 17.1540, lng: 104.1470 };

    const links = buildEffectiveAdminArrivalLinkFeatures(
      baseNodes,
      new Set([9001]),
      pending,
      activeDrag
    );
    assert.equal(links.length, 1);
    assert.deepEqual(links[0].geometry.coordinates, [
      [104.1492, 17.1562],
      [104.1490, 17.1560],
    ]);
  });

  it("lets a rapid second drag of the same node override its own pending committed coordinate", () => {
    const pending = new Map<number, NodeCoord>([
      [7465, { lat: 17.1575, lng: 104.1505 }],
    ]);
    const activeSecondDrag = { nodeId: 7465, lat: 17.1588, lng: 104.1518 };

    assert.deepEqual(
      resolveEffectiveNodeCoord(baseNodes[0], pending, activeSecondDrag),
      { lat: 17.1588, lng: 104.1518 }
    );
  });

  it("reconciles pending overrides cleanly: prunes synced nodes while keeping unsynced ones", () => {
    const pending = new Map<number, NodeCoord>([
      [7465, { lat: 17.1575, lng: 104.1505 }],
      [7432, { lat: 17.1540, lng: 104.1470 }],
    ]);

    // Suppose React state received Node A's update, but not Node B's yet
    const updatedBaseNodes = baseNodes.map((n) =>
      n.id === 7465 ? { ...n, lat: 17.1575, lng: 104.1505 } : n
    );
    const reconciled = reconcilePendingNodeCoords(updatedBaseNodes, pending);

    assert.equal(reconciled.has(7465), false);
    assert.deepEqual(reconciled.get(7432), { lat: 17.1540, lng: 104.1470 });
  });
});

describe("adminMapHitTest — mutual focus-mode dimming & locking (edit_roads vs walkways)", () => {
  it("dims all walkway edges, arrival links, draft paths, and nodes to muted gray and locks interactions in edit_roads", () => {
    const cfg = getWalkwayOverlayFocusConfig("edit_roads");
    assert.equal(cfg.isRoadFocusMode, true);
    assert.equal(cfg.lockWalkwaysAndNodes, true);
    assert.equal(cfg.showNodeHalos, false);
    assert.equal(cfg.showHitboxLayers, false);
    assert.equal(cfg.edgeActiveColor, "#94A3B8");
    assert.equal(cfg.edgeActiveOpacityOverride, 0.35);
    assert.equal(cfg.edgeInactiveColor, "#94A3B8");
    assert.equal(cfg.edgeInactiveOpacityOverride, 0.32);
    assert.equal(cfg.edgeAutoClosedColor, "#94A3B8");
    assert.equal(cfg.edgeAutoClosedOpacityOverride, 0.3);
    assert.equal(cfg.arrivalLinkColor, "#94A3B8");
    assert.equal(cfg.arrivalLinkOpacity, 0.3);
    assert.equal(cfg.draftPathColor, "#94A3B8");
    assert.equal(cfg.draftPathOpacity, 0.32);
    assert.equal(cfg.nodeFillColor, "#CBD5E1");
    assert.equal(cfg.nodeStrokeColor, "#94A3B8");
    assert.equal(cfg.nodeOpacity, 0.4);
  });

  it("restores vibrant walkway and node styles and unlocks interactions in walkway modes and select mode", () => {
    for (const mode of [
      "draw_path",
      "connect_edge",
      "place_node",
      "delete",
      "select",
      "customize_3d",
    ] as const) {
      const cfg = getWalkwayOverlayFocusConfig(mode);
      assert.equal(cfg.isRoadFocusMode, false);
      assert.equal(cfg.lockWalkwaysAndNodes, false);
      assert.equal(cfg.showNodeHalos, true);
      assert.equal(cfg.showHitboxLayers, true);
      assert.equal(cfg.edgeActiveColor, "#0EA5E9");
      assert.equal(cfg.edgeActiveOpacityOverride, null);
      assert.equal(cfg.edgeInactiveColor, "#DC2626");
      assert.equal(cfg.edgeInactiveOpacityOverride, null);
      assert.equal(cfg.draftPathColor, "#F97316");
      assert.equal(cfg.draftPathOpacity, 0.96);
      assert.equal(cfg.nodeStrokeColor, "#FFFFFF");
      assert.deepEqual(cfg.nodeFillColor, ["coalesce", ["get", "color"], "#2563EB"]);
      assert.deepEqual(cfg.nodeOpacity, ["coalesce", ["get", "opacity"], 1]);
    }
  });

  it("keeps walkways dimmed gray and 100% locked during Context-Aware Select Override in roads scope, while unlocking walkways scope", () => {
    const roadsOverrideCfg = getWalkwayOverlayFocusConfig("edit_roads", "roads");
    assert.equal(roadsOverrideCfg.isRoadFocusMode, true);
    assert.equal(roadsOverrideCfg.lockWalkwaysAndNodes, true);
    assert.equal(roadsOverrideCfg.showNodeHalos, false);
    assert.equal(roadsOverrideCfg.showHitboxLayers, false);
    assert.equal(roadsOverrideCfg.edgeActiveColor, "#94A3B8");
    assert.equal(roadsOverrideCfg.nodeFillColor, "#CBD5E1");

    const walkwaysOverrideCfg = getWalkwayOverlayFocusConfig("select", "walkways");
    assert.equal(walkwaysOverrideCfg.isRoadFocusMode, false);
    assert.equal(walkwaysOverrideCfg.lockWalkwaysAndNodes, false);
    assert.equal(walkwaysOverrideCfg.showNodeHalos, true);
    assert.equal(walkwaysOverrideCfg.showHitboxLayers, true);
    assert.equal(walkwaysOverrideCfg.edgeActiveColor, "#0EA5E9");
  });
});
