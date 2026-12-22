/**
 * Pure hit-test, mode-transition, and view-only X-Ray paint helpers
 * for `/admin/map` Route-Only Isolation Mode ("เฉพาะเส้นทาง").
 *
 * Kept free of React, DOM, MapLibre, and Next.js imports so `npm test`
 * (`node --test`) can import and verify every rule directly.
 */

import type { AdminEditorMode } from "@/components/maps/AdminMapEditor";

export const ROUTE_ONLY_EDGE_HIT_LAYERS = ["admin-edges-hitbox"] as const;

export const OBSTACLE_3D_AND_ZONE_LAYERS = [
  "trees-3d",
  "admin-entrances-labels",
  "covered-walkway-hitbox",
  "walkways-3d",
  "parking-fill",
  "greens-fill",
  "water-fill",
] as const;

export interface SelectClickTargetPolicy {
  allowRouteEdges: boolean;
  allowRouteNodes: boolean;
  allowBuildingCenterNodes: boolean;
  allow3DBuildings: boolean;
  allowWalkwayRoofs: boolean;
  allowCoveredWalkwayLines: boolean;
  allowZonePolygons: boolean;
  allowDecorativeProps: boolean;
  allow3DHandlesAndMarquee: boolean;
  allowDoubleClick3D: boolean;
  allow3DDeleteShortcuts: boolean;
}

export interface RouteOnlyModeTransitionInput {
  nextMode?: AdminEditorMode;
  activatingPlaceDBBuilding?: boolean;
  activating3DPlacement?: boolean;
  activatingDrawWalkway?: boolean;
  activating3DInspectorSelect?: boolean;
}

export interface ObstacleXRayPaintOptions {
  showSatelliteUnderlay: boolean;
  mode: AdminEditorMode;
  buildingOpacity: number;
}

export interface ObstacleXRayPaintConfig {
  isXRayActive: boolean;
  buildingsSolidOpacity: number;
  buildingsTranslucentOpacity: number;
  buildingsBucketOpacity: (bucket: number) => number;
  buildingsHeight: number | unknown[];
  buildingsBase: number | unknown[];
  buildingsOutlineOpacity: number;
  walkways3DOpacity: number;
  walkways3DHeight: number | unknown[];
  walkways3DBase: number | unknown[];
  trees3DOpacity: number;
  trees3DHeight: number | unknown[];
  trees3DBase: number | unknown[];
  walkwaysFillOpacity: number;
  coveredWalkwayGuideOpacity: number;
  parkingFillOpacity: number;
  parkingOutlineOpacity: number;
  greensFillOpacity: number;
  greensOutlineOpacity: number;
  waterFillOpacity: number;
  waterOutlineOpacity: number;
  roadsInternalOpacity: number;
  campusGroundOpacity: number;
  satelliteUnderlayOpacity: number;
  edgeActiveWidth: unknown[];
  edgeActiveOpacity: number;
  edgeInactiveWidth: unknown[];
  edgeInactiveOpacity: number;
  edgeAutoClosedWidth: unknown[];
  edgeAutoClosedOpacity: number;
  edgeHitboxWidth: number;
}

/**
 * Returns the MapLibre layer IDs queried on `mousemove` in Select mode.
 * In Route-Only Mode, only `admin-edges-hitbox` can change the cursor to pointer.
 */
export function getSelectHoverQueryLayers(
  routeOnlyMode: boolean,
  buildingLayerIds: readonly string[]
): string[] {
  if (routeOnlyMode) {
    return [...ROUTE_ONLY_EDGE_HIT_LAYERS];
  }
  return [
    "trees-3d",
    "admin-entrances-labels",
    "covered-walkway-hitbox",
    "admin-edges-hitbox",
    ...buildingLayerIds,
    "walkways-3d",
    "parking-fill",
    "greens-fill",
    "water-fill",
  ];
}

/**
 * Controls which map targets and 3D interactions are allowed under the current
 * Route-Only Isolation Mode state.
 */
export function getSelectClickTargetPolicy(
  routeOnlyMode: boolean
): SelectClickTargetPolicy {
  const allowObstacles = !routeOnlyMode;
  return {
    allowRouteEdges: true,
    allowRouteNodes: true,
    allowBuildingCenterNodes: allowObstacles,
    allow3DBuildings: allowObstacles,
    allowWalkwayRoofs: allowObstacles,
    allowCoveredWalkwayLines: allowObstacles,
    allowZonePolygons: allowObstacles,
    allowDecorativeProps: allowObstacles,
    allow3DHandlesAndMarquee: allowObstacles,
    allowDoubleClick3D: allowObstacles,
    allow3DDeleteShortcuts: allowObstacles,
  };
}

/**
 * Determines whether an HTML map node marker should accept pointer events.
 * While Route-Only Mode is active, green building-center nodes (`is_building === true`)
 * become non-interactive (`pointer-events: none`) so they never block indoor/through-building
 * route clicks, whereas all routing nodes remain 100% interactive.
 */
export function isRouteNodeInteractive(
  node: { is_building?: boolean | null },
  routeOnlyMode: boolean
): boolean {
  if (!routeOnlyMode) return true;
  return !Boolean(node.is_building);
}

/**
 * Returns true when an editor mode transition enters a 3D building/model/walkway
 * editing workflow and must automatically disable Route-Only Mode.
 */
export function shouldAutoDisableRouteOnlyMode(
  transition: RouteOnlyModeTransitionInput
): boolean {
  if (transition.nextMode === "customize_3d") return true;
  if (transition.activatingPlaceDBBuilding) return true;
  if (transition.activating3DPlacement) return true;
  if (transition.activatingDrawWalkway) return true;
  if (transition.activating3DInspectorSelect) return true;
  return false;
}

/**
 * Pure state transition helper for `routeOnlyMode`.
 */
export function resolveRouteOnlyNextState(
  currentRouteOnly: boolean,
  transition: RouteOnlyModeTransitionInput
): boolean {
  if (shouldAutoDisableRouteOnlyMode(transition)) {
    return false;
  }
  return currentRouteOnly;
}

/**
 * Returns the screen-space edge hit radius in pixels for nearest-edge matching
 * (used in `place_node`, `delete`, and `select` Route-Only fallback).
 */
export function getRouteOnlyEdgeHitRadiusPx(routeOnlyMode: boolean): number {
  return routeOnlyMode ? 20 : 14;
}

/**
 * Computes view-only temporary MapLibre paint values for obstacle layers and
 * route edge layers. Never mutates persisted 3D overrides or triggers `isDirty`.
 *
 * When `routeOnlyMode === true`:
 * - Flattens 3D extrusions (`height: 0.4-0.6`, `base: 0`) to prevent `base > height`
 *   artifacts on multi-tier roofs/wings and reduce opacity to `~0.15-0.22`.
 * - Boosts route edge stroke widths and expands `admin-edges-hitbox` to `24px`.
 *
 * When `routeOnlyMode === false`:
 * - Restores exact original MapLibre expressions for height/base/opacity/width,
 *   preserving `buildingOpacity` and `showSatelliteUnderlay`.
 */
export function getObstacleXRayPaintConfig(
  routeOnlyMode: boolean,
  options: ObstacleXRayPaintOptions
): ObstacleXRayPaintConfig {
  const satOn = options.showSatelliteUnderlay;
  const targetBuildingOpacity =
    options.mode === "customize_3d" || options.mode === "select"
      ? Math.max(0.2, Math.min(1, options.buildingOpacity))
      : 0.92;

  if (routeOnlyMode) {
    return {
      isXRayActive: true,
      buildingsSolidOpacity: 0.18,
      buildingsTranslucentOpacity: 0.18,
      buildingsBucketOpacity: (bucket: number) => Math.min(bucket / 10, 0.18),
      buildingsHeight: 0.6,
      buildingsBase: 0,
      buildingsOutlineOpacity: 0.4,
      walkways3DOpacity: 0.18,
      walkways3DHeight: 0.4,
      walkways3DBase: 0,
      trees3DOpacity: 0.15,
      trees3DHeight: 0.4,
      trees3DBase: 0,
      walkwaysFillOpacity: 0.15,
      coveredWalkwayGuideOpacity: 0.22,
      parkingFillOpacity: 0.22,
      parkingOutlineOpacity: 0.35,
      greensFillOpacity: 0.22,
      greensOutlineOpacity: 0.3,
      waterFillOpacity: 0.22,
      waterOutlineOpacity: 0.3,
      roadsInternalOpacity: satOn ? 0.25 : 0.75,
      campusGroundOpacity: satOn ? 0 : 1,
      satelliteUnderlayOpacity: satOn ? 1 : 0,
      edgeActiveWidth: [
        "interpolate",
        ["linear"],
        ["zoom"],
        15,
        3.0,
        17.5,
        5.6,
        20,
        7.6,
      ],
      edgeActiveOpacity: 1,
      edgeInactiveWidth: [
        "interpolate",
        ["linear"],
        ["zoom"],
        15,
        3.0,
        17.5,
        5.6,
        20,
        7.6,
      ],
      edgeInactiveOpacity: 1,
      edgeAutoClosedWidth: [
        "interpolate",
        ["linear"],
        ["zoom"],
        15,
        2.4,
        17.5,
        4.4,
        20,
        6.0,
      ],
      edgeAutoClosedOpacity: 0.92,
      edgeHitboxWidth: 24,
    };
  }

  return {
    isXRayActive: false,
    buildingsSolidOpacity: targetBuildingOpacity,
    buildingsTranslucentOpacity: 0.35,
    buildingsBucketOpacity: (bucket: number) =>
      Math.min(bucket / 10, targetBuildingOpacity),
    buildingsHeight: ["coalesce", ["get", "height"], 12],
    buildingsBase: ["coalesce", ["get", "base_height"], 0],
    buildingsOutlineOpacity: 0.75,
    walkways3DOpacity: 0.65,
    walkways3DHeight: ["coalesce", ["get", "height"], 4.0],
    walkways3DBase: ["coalesce", ["get", "base_height"], 2.6],
    trees3DOpacity: 0.88,
    trees3DHeight: ["coalesce", ["get", "height"], 6],
    trees3DBase: ["coalesce", ["get", "base_height"], 2],
    walkwaysFillOpacity: 0.35,
    coveredWalkwayGuideOpacity: 0.9,
    parkingFillOpacity: satOn ? 0.48 : 0.9,
    parkingOutlineOpacity: 0.9,
    greensFillOpacity: satOn ? 0.42 : 0.8,
    greensOutlineOpacity: 0.85,
    waterFillOpacity: satOn ? 0.52 : 0.92,
    waterOutlineOpacity: 0.92,
    roadsInternalOpacity: satOn ? 0.25 : 1,
    campusGroundOpacity: satOn ? 0 : 1,
    satelliteUnderlayOpacity: satOn ? 1 : 0,
    edgeActiveWidth: [
      "interpolate",
      ["linear"],
      ["zoom"],
      15,
      2.2,
      17.5,
      4.4,
      20,
      6.2,
    ],
    edgeActiveOpacity: 0.96,
    edgeInactiveWidth: [
      "interpolate",
      ["linear"],
      ["zoom"],
      15,
      2.2,
      17.5,
      4.4,
      20,
      6.2,
    ],
    edgeInactiveOpacity: 0.95,
    edgeAutoClosedWidth: [
      "interpolate",
      ["linear"],
      ["zoom"],
      15,
      1.8,
      17.5,
      3.6,
      20,
      5.0,
    ],
    edgeAutoClosedOpacity: 0.85,
    edgeHitboxWidth: 16,
  };
}
