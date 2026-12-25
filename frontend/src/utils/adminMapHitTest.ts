/**
 * Pure hit-test, mode-transition, and view-only X-Ray paint helpers
 * for `/admin/map` Route-Only Isolation Mode ("เฉพาะเส้นทาง").
 *
 * Kept free of React, DOM, MapLibre, and Next.js imports so `npm test`
 * (`node --test`) can import and verify every rule directly.
 */

import type { AdminEditorMode } from "@/components/maps/AdminMapEditor";
import type { SelectOverrideScope } from "@/utils/selectOverride";

export type WorkspaceMode = "viewer" | "edit";

export type AdminNodeVisualTier =
  | "building"
  | "arrival"
  | "indoor"
  | "junction";

export const HIDE_ALL_NODES_STORAGE_KEY = "sakon_admin_map_hide_all_nodes_v1";

export const NODE_DEPENDENT_EDITOR_MODES = [
  "draw_path",
  "connect_edge",
  "place_node",
  "add_node",
] as const;

const NODE_DEPENDENT_EDITOR_MODE_SET = new Set<string>(
  NODE_DEPENDENT_EDITOR_MODES
);

export interface WorkspaceVisibilityPolicy {
  workspaceMode: WorkspaceMode;
  isViewerMode: boolean;
  showNodes: boolean;
  showEdges: boolean;
  showArrivalLinks: boolean;
  showEditingChrome: boolean;
  allowEditInteractions: boolean;
  allowRouteEdgeClick: boolean;
  allowRouteNodeClick: boolean;
  allowBuildingCenterNodeClick: boolean;
}

export interface HideAllNodesTransitionInput {
  nextMode?: AdminEditorMode;
  placingArrivalBuilding?: boolean;
}

export interface HideAllNodesTransitionResult {
  nextHideAllNodes: boolean;
  autoUnhidden: boolean;
}

/**
 * Single source of truth for map overlay visibility and edit hit-testing across
 * Viewer Mode (`โหมดผู้ชม`), Edit Mode (`โหมดแก้ไข`), Hide All Nodes (`KeyH`),
 * and Route-Only Isolation Mode (`KeyR`).
 *
 * - In `viewer` mode: hides ALL nodes, route edges, arrival links, and editing chrome,
 *   and disables every edit hit-test (regardless of `hideAllNodes` or `routeOnlyMode`).
 * - In `edit` mode + `hideAllNodes === true`: hides ALL nodes & arrival links (0 DOM,
 *   zero hidden-node clicks/deletions) while keeping route edges 100% visible & clickable.
 * - In `edit` mode + `hideAllNodes === false`: shows both edges and nodes; when
 *   `routeOnlyMode === true`, green building-center nodes become non-interactive.
 */
export function getWorkspaceVisibilityPolicy(
  workspaceMode: WorkspaceMode,
  hideAllNodes: boolean,
  routeOnlyMode: boolean
): WorkspaceVisibilityPolicy {
  const isViewerMode = workspaceMode === "viewer";
  if (isViewerMode) {
    return {
      workspaceMode,
      isViewerMode: true,
      showNodes: false,
      showEdges: false,
      showArrivalLinks: false,
      showEditingChrome: false,
      allowEditInteractions: false,
      allowRouteEdgeClick: false,
      allowRouteNodeClick: false,
      allowBuildingCenterNodeClick: false,
    };
  }

  const showNodes = !hideAllNodes;
  return {
    workspaceMode,
    isViewerMode: false,
    showNodes,
    showEdges: true,
    showArrivalLinks: showNodes,
    showEditingChrome: true,
    allowEditInteractions: true,
    allowRouteEdgeClick: true,
    allowRouteNodeClick: showNodes,
    allowBuildingCenterNodeClick: showNodes && !routeOnlyMode,
  };
}

/**
 * Returns true when an editor mode requires route nodes to be visible so the
 * admin can place, snap, or connect them without confusion.
 */
export function isNodeDependentEditorMode(mode: AdminEditorMode): boolean {
  return NODE_DEPENDENT_EDITOR_MODE_SET.has(mode);
}

/**
 * Smart UX Guardrail: when `hideAllNodes` is true and the admin activates a
 * node-dependent routing tool (`draw_path`, `connect_edge`, `place_node`,
 * `add_node`, or placing an Orange building arrival point), automatically
 * unhide nodes and signal `autoUnhidden: true` so the page can show a toast.
 */
export function resolveHideAllNodesTransition(
  currentHideAllNodes: boolean,
  input: HideAllNodesTransitionInput
): HideAllNodesTransitionResult {
  if (!currentHideAllNodes) {
    return { nextHideAllNodes: false, autoUnhidden: false };
  }
  const requiresNodes =
    Boolean(input.placingArrivalBuilding) ||
    (input.nextMode !== undefined && isNodeDependentEditorMode(input.nextMode));
  if (requiresNodes) {
    return { nextHideAllNodes: false, autoUnhidden: true };
  }
  return { nextHideAllNodes: true, autoUnhidden: false };
}

const NODE_RADIUS_STOPS: Record<
  AdminNodeVisualTier,
  readonly [number, number, number]
> = {
  // [zoom <= 15.5, zoom = 17.5, zoom >= 20.0]
  junction: [3.2, 5.4, 7.6],
  indoor: [3.8, 6.4, 8.8],
  arrival: [4.8, 8.0, 10.6],
  building: [5.6, 9.6, 12.2],
};

/**
 * Pure zoom-adaptive circle radius (in px) matching the MapLibre GPU
 * `interpolate` expression for `admin-nodes-circle`.
 * Smaller crisp dots when zoomed out keep building labels readable;
 * larger dots when zoomed in make precise editing effortless.
 */
export function getZoomAdaptiveNodeRadiusPx(
  tier: AdminNodeVisualTier,
  zoom: number
): number {
  const [rLow, rMid, rHigh] = NODE_RADIUS_STOPS[tier];
  if (!Number.isFinite(zoom)) return rMid;
  if (zoom <= 15.5) return rLow;
  if (zoom <= 17.5) {
    return Number((rLow + ((zoom - 15.5) / 2.0) * (rMid - rLow)).toFixed(2));
  }
  if (zoom < 20.0) {
    return Number((rMid + ((zoom - 17.5) / 2.5) * (rHigh - rMid)).toFixed(2));
  }
  return rHigh;
}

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
  if (transition.nextMode === "customize_3d" || transition.nextMode === "edit_roads") return true;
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

export interface WalkwayOverlayFocusConfig {
  isRoadFocusMode: boolean;
  lockWalkwaysAndNodes: boolean;
  showNodeHalos: boolean;
  showHitboxLayers: boolean;
  edgeActiveColor: string;
  edgeActiveOpacityOverride: number | null;
  edgeInactiveColor: string;
  edgeInactiveOpacityOverride: number | null;
  edgeAutoClosedColor: string;
  edgeAutoClosedOpacityOverride: number | null;
  arrivalLinkColor: string | unknown[];
  arrivalLinkOpacity: number | unknown[];
  draftPathColor: string;
  draftPathOpacity: number;
  nodeFillColor: string | unknown[];
  nodeStrokeColor: string;
  nodeOpacity: number | unknown[];
}

/**
 * Mutual focus-mode styling & interaction lock for walkways (`map_edges`) and
 * nodes (`map_nodes`) when switching between the `เส้นถนน` (`edit_roads`) tab
 * and `เส้นทางเดิน` / `เลือก` / `ผู้ชม`.
 *
 * - In `edit_roads`: dims all walkway edges, arrival links, draft paths, and
 *   nodes to muted gray (`#94A3B8` / `#CBD5E1`, opacity `0.30–0.40`), hides all
 *   colored halos and hitboxes, and locks interactions 100%.
 * - Outside `edit_roads`: restores full vibrant walkway & node colors and normal
 *   interactivity so no gray state ever lingers.
 */
export function getWalkwayOverlayFocusConfig(
  mode: AdminEditorMode,
  selectOverrideScope?: SelectOverrideScope
): WalkwayOverlayFocusConfig {
  if (mode === "edit_roads" || selectOverrideScope === "roads") {
    return {
      isRoadFocusMode: true,
      lockWalkwaysAndNodes: true,
      showNodeHalos: false,
      showHitboxLayers: false,
      edgeActiveColor: "#94A3B8",
      edgeActiveOpacityOverride: 0.35,
      edgeInactiveColor: "#94A3B8",
      edgeInactiveOpacityOverride: 0.32,
      edgeAutoClosedColor: "#94A3B8",
      edgeAutoClosedOpacityOverride: 0.3,
      arrivalLinkColor: "#94A3B8",
      arrivalLinkOpacity: 0.3,
      draftPathColor: "#94A3B8",
      draftPathOpacity: 0.32,
      nodeFillColor: "#CBD5E1",
      nodeStrokeColor: "#94A3B8",
      nodeOpacity: 0.4,
    };
  }

  return {
    isRoadFocusMode: false,
    lockWalkwaysAndNodes: false,
    showNodeHalos: true,
    showHitboxLayers: true,
    edgeActiveColor: "#0EA5E9",
    edgeActiveOpacityOverride: null,
    edgeInactiveColor: "#DC2626",
    edgeInactiveOpacityOverride: null,
    edgeAutoClosedColor: "#94A3B8",
    edgeAutoClosedOpacityOverride: null,
    arrivalLinkColor: [
      "case",
      ["boolean", ["get", "is_disabled"], false],
      "#94A3B8",
      "#F97316",
    ],
    arrivalLinkOpacity: [
      "case",
      ["boolean", ["get", "is_disabled"], false],
      0.7,
      0.95,
    ],
    draftPathColor: "#F97316",
    draftPathOpacity: 0.96,
    nodeFillColor: ["coalesce", ["get", "color"], "#2563EB"],
    nodeStrokeColor: "#FFFFFF",
    nodeOpacity: ["coalesce", ["get", "opacity"], 1],
  };
}

export interface NodeCoord {
  lat: number;
  lng: number;
}

export interface ActiveNodeDragCoord extends NodeCoord {
  nodeId: number;
}

export interface AdminMapNodeLike {
  id: number;
  lat: number;
  lng: number;
  is_building?: boolean;
  is_active?: boolean;
  node_type?: string;
  building_node_id?: number | null;
}

export interface AdminMapEdgeLike {
  id: number;
  from_node: number;
  to_node: number;
  is_active: boolean;
  distance_m: number;
}

/**
 * Resolves the single-source-of-truth coordinate for a node during WebGL editing:
 * 1. `activeDragCoord` (live pointermove drag of this node)
 * 2. `pendingCommittedCoords` (committed on pointerup, awaiting React/API reconciliation)
 * 3. `node.lat / node.lng` (base prop coordinate)
 */
export function resolveEffectiveNodeCoord(
  node: Pick<AdminMapNodeLike, "id" | "lat" | "lng">,
  pendingCommittedCoords?: ReadonlyMap<number, NodeCoord> | null,
  activeDragCoord?: ActiveNodeDragCoord | null
): NodeCoord {
  if (activeDragCoord && activeDragCoord.nodeId === node.id) {
    return { lat: activeDragCoord.lat, lng: activeDragCoord.lng };
  }
  const pending = pendingCommittedCoords?.get(node.id);
  if (pending) {
    return { lat: pending.lat, lng: pending.lng };
  }
  return { lat: node.lat, lng: node.lng };
}

/**
 * Prunes entries from `pendingCommittedCoords` once `baseNodes` reflects the
 * committed coordinate (within `epsilon`) or the node no longer exists in `baseNodes`.
 * Unreconciled entries for other dragged nodes remain untouched.
 */
export function reconcilePendingNodeCoords(
  baseNodes: readonly Pick<AdminMapNodeLike, "id" | "lat" | "lng">[],
  pendingCommittedCoords: ReadonlyMap<number, NodeCoord>,
  epsilon = 1e-6
): Map<number, NodeCoord> {
  if (pendingCommittedCoords.size === 0) return new Map();
  const byId = new Map<number, Pick<AdminMapNodeLike, "id" | "lat" | "lng">>();
  for (const n of baseNodes) {
    byId.set(n.id, n);
  }
  const next = new Map<number, NodeCoord>();
  for (const [nodeId, coord] of pendingCommittedCoords.entries()) {
    const base = byId.get(nodeId);
    if (!base) continue;
    const synced =
      Math.abs(base.lat - coord.lat) < epsilon &&
      Math.abs(base.lng - coord.lng) < epsilon;
    if (!synced) {
      next.set(nodeId, coord);
    }
  }
  return next;
}

/**
 * Pure Single-Source-of-Truth GeoJSON builder for `adminEdges`.
 * Every edge endpoint is resolved through `resolveEffectiveNodeCoord` so dragging
 * Node B can NEVER revert Node A's committed or pending edges to stale coordinates.
 */
export function buildEffectiveAdminEdgeFeatures(
  nodes: readonly AdminMapNodeLike[],
  edges: readonly AdminMapEdgeLike[],
  pendingCommittedCoords?: ReadonlyMap<number, NodeCoord> | null,
  activeDragCoord?: ActiveNodeDragCoord | null
): GeoJSON.Feature<GeoJSON.LineString>[] {
  const nodeById = new Map<number, AdminMapNodeLike>();
  const disabledBuildingIds = new Set<number>();
  const disabledArrivalIds = new Set<number>();

  for (const n of nodes) {
    nodeById.set(n.id, n);
    if (n.is_building && n.is_active === false) {
      disabledBuildingIds.add(n.id);
    }
  }
  for (const n of nodes) {
    if (!n.is_building && n.node_type === "building_entrance") {
      if (
        n.is_active === false ||
        (n.building_node_id && disabledBuildingIds.has(n.building_node_id))
      ) {
        disabledArrivalIds.add(n.id);
      }
    }
  }

  const activeDegree = new Map<number, number>();
  for (const edge of edges) {
    if (!edge.is_active) continue;
    activeDegree.set(edge.from_node, (activeDegree.get(edge.from_node) ?? 0) + 1);
    activeDegree.set(edge.to_node, (activeDegree.get(edge.to_node) ?? 0) + 1);
  }

  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  for (const edge of edges) {
    const from = nodeById.get(edge.from_node);
    const to = nodeById.get(edge.to_node);
    if (!from || !to) continue;

    const fromCoord = resolveEffectiveNodeCoord(
      from,
      pendingCommittedCoords,
      activeDragCoord
    );
    const toCoord = resolveEffectiveNodeCoord(
      to,
      pendingCommittedCoords,
      activeDragCoord
    );

    const autoClosed =
      edge.is_active &&
      (disabledBuildingIds.has(edge.from_node) ||
        disabledBuildingIds.has(edge.to_node) ||
        (disabledArrivalIds.has(edge.from_node) &&
          (activeDegree.get(edge.from_node) ?? 0) <= 1) ||
        (disabledArrivalIds.has(edge.to_node) &&
          (activeDegree.get(edge.to_node) ?? 0) <= 1));

    features.push({
      type: "Feature",
      properties: {
        id: edge.id,
        is_active: edge.is_active,
        auto_closed: autoClosed,
        distance_m: edge.distance_m,
      },
      geometry: {
        type: "LineString",
        coordinates: [
          [fromCoord.lng, fromCoord.lat],
          [toCoord.lng, toCoord.lat],
        ],
      },
    });
  }

  return features;
}

/**
 * Pure Single-Source-of-Truth GeoJSON builder for `adminArrivalLinks`
 * (Orange Arrival Point -> Green Building Center dashed association lines).
 */
export function buildEffectiveAdminArrivalLinkFeatures(
  nodes: readonly AdminMapNodeLike[],
  linkedBuildingNodeIds?: ReadonlySet<number> | null,
  pendingCommittedCoords?: ReadonlyMap<number, NodeCoord> | null,
  activeDragCoord?: ActiveNodeDragCoord | null
): GeoJSON.Feature<GeoJSON.LineString>[] {
  const nodeById = new Map<number, AdminMapNodeLike>();
  for (const n of nodes) {
    nodeById.set(n.id, n);
  }

  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  for (const node of nodes) {
    if (
      node.is_building ||
      node.node_type !== "building_entrance" ||
      !node.building_node_id
    ) {
      continue;
    }
    const parentBuilding = nodeById.get(node.building_node_id);
    if (!parentBuilding) continue;
    if (linkedBuildingNodeIds && !linkedBuildingNodeIds.has(parentBuilding.id)) {
      continue;
    }
    const arrivalCoord = resolveEffectiveNodeCoord(
      node,
      pendingCommittedCoords,
      activeDragCoord
    );
    const parentCoord = resolveEffectiveNodeCoord(
      parentBuilding,
      pendingCommittedCoords,
      activeDragCoord
    );
    const isLinkDisabled =
      node.is_active === false || parentBuilding.is_active === false;

    features.push({
      type: "Feature",
      properties: {
        arrival_id: node.id,
        building_id: parentBuilding.id,
        is_disabled: isLinkDisabled,
      },
      geometry: {
        type: "LineString",
        coordinates: [
          [arrivalCoord.lng, arrivalCoord.lat],
          [parentCoord.lng, parentCoord.lat],
        ],
      },
    });
  }

  return features;
}
