"use client";

import type { RoadStudio } from "../admin/RoadStudio";
import { handleRoadClick, roadPreviewLayers, useRoadInteractions } from "./useRoadInteractions";
import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import {
  canEditVisualRoads,
  getRoadCasingPaint,
  mergeVisualRoads,
  visualRoadLayers,
} from "@/lib/visualRoads";
import {
  Box,
  Compass,
  Eye,
  Globe,
  Info,
  Layers,
  Loader2,
  Map as MapIcon,
  MapPin,
  Minus,
  Orbit,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  X,
} from "lucide-react";
import type { MapEdge, MapNode, SurveyTrack } from "@/lib/api";
import {
  BUILDING_OPACITY_BUCKETS,
  apply3DOverrides,
  bindMapNodesTo3DBuildings,
  closePolygonRing,
  computeElementAreaMetrics,
  createCircleRing,
  createRectBuildingRing,
  ringCentroid,
  rotatePolygonRingAroundCenter,
  scalePolygonRingAroundAnchor,
  type Building3DOverride,
  type Building3DProps,
  type CustomMapElement,
  type CustomMapElementKind,
  type Map3DOverridesPayload,
  type MapViewMode,
  type SakonHospital3DDataset,
  type WalkwayLineOverride,
} from "@/lib/hospital3d";
import {
  computeGroupBounds,
  extractGroupMembers,
  extractMembersByIds,
  rotateGroupPayload,
  scaleGroupPayload,
  translateGroupPayload,
} from "@/utils/group3dMath";
import type {
  AdminEditorMode,
  DraftPathPoint,
} from "@/components/maps/AdminMapEditor";
import {
  buildEffectiveAdminArrivalLinkFeatures,
  buildEffectiveAdminEdgeFeatures,
  getObstacleXRayPaintConfig,
  getRouteOnlyEdgeHitRadiusPx,
  getSelectClickTargetPolicy,
  getSelectHoverQueryLayers,
  getWalkwayOverlayFocusConfig,
  getWorkspaceVisibilityPolicy,
  isRouteNodeInteractive,
  reconcilePendingNodeCoords,
  resolveEffectiveNodeCoord,
  type ActiveNodeDragCoord,
  type AdminNodeVisualTier,
  type NodeCoord,
  type WorkspaceMode,
} from "@/utils/adminMapHitTest";

export type PlacementGhostTool = "block3d" | CustomMapElementKind;

const ADMIN_OPACITY_BUCKET_LAYER_IDS = BUILDING_OPACITY_BUCKETS.map(
  (b) => `buildings-3d-op-${b}`
);
const ADMIN_ALL_BUILDING_LAYER_IDS = [
  "buildings-3d-solid",
  ...ADMIN_OPACITY_BUCKET_LAYER_IDS,
  "buildings-3d-translucent",
];

const ADMIN_NODE_LAYER_IDS = [
  "admin-nodes-selected-halo",
  "admin-nodes-hover-halo",
  "admin-nodes-arrival-halo",
  "admin-nodes-circle",
  "admin-nodes-hitbox",
] as const;

const ADMIN_EDGE_LAYER_IDS = [
  "admin-edges-active",
  "admin-edges-auto-closed",
  "admin-edges-inactive",
  "admin-edges-hitbox",
  "admin-split-edge-highlight",
  "admin-split-edge-dot",
  "admin-draft-path-line",
  "admin-draft-path-points",
] as const;

const ADMIN_EDIT_ONLY_GUIDE_LAYER_IDS = [
  "covered-walkway-guide",
  "covered-walkway-selected",
  "covered-walkway-hitbox",
  "admin-draft-walkway-line",
  "admin-draft-walkway-points",
  "transform-guides-line",
  "admin-cursor-ghost-polygon",
  "admin-cursor-ghost-extrusion",
  "admin-cursor-ghost-outline",
] as const;

export interface PlacementGhostTemplate {
  tool?: PlacementGhostTool;
  width_m: number;
  depth_m: number;
  radius_m?: number;
  angle_deg: number;
  height: number;
  base_height?: number;
  color: string;
  outline_color?: string;
  fill_opacity?: number;
}

interface Admin3DMapEditorProps {
  mapVersionKey?: number | string | null;
  readOnly?: boolean;
  workspaceMode?: WorkspaceMode;
  hideAllNodes?: boolean;
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
  mode: AdminEditorMode;
  routeOnlyMode?: boolean;
  nodes: MapNode[];
  edges: MapEdge[];
  surveys: SurveyTrack[];
  showSurveys: boolean;
  selectedSourceNodeId: number | null;
  draftPathPoints?: DraftPathPoint[];
  overrides3D?: Map3DOverridesPayload | null;
  selectedBuilding3DId?: string | null;
  selected3D?: Building3DOverride | null;
  selectedGroupId?: string | null;
  editingGroupChildId?: string | null;
  multiSelectedIds?: ReadonlySet<string>;
  lockedIds?: Set<string>;
  editVertices3D?: boolean;
  activeVertexRing?: [number, number][] | null;
  onLiveVertexRingChange?: (ring: [number, number][]) => void;
  selectedElement?: CustomMapElement | null;
  onLiveTransformElement?: (patch: Partial<CustomMapElement>) => void;
  onDoubleClickElement?: () => void;
  onDoubleClickGroupMember?: (building: Building3DProps) => void;
  isPlacingBlock3D?: boolean;
  placingArrivalBuilding?: { id: number; name: string } | null;
  onCancelPlacementArrival?: () => void;
  ghostBlockTemplate?: PlacementGhostTemplate;
  onCancelPlacement3D?: () => void;
  showSatelliteUnderlay?: boolean;
  buildingOpacity?: number;
  onSelectBuilding3D?: (
    building: Building3DProps | null,
    options?: { shiftKey?: boolean }
  ) => void;
  onSelectElement?: (
    elementId: string,
    options?: { shiftKey?: boolean }
  ) => void;
  onSelectBaseElement?: (
    element: CustomMapElement,
    options?: { shiftKey?: boolean }
  ) => void;
  onDeselectAll?: () => void;
  onBeginTransform3D?: () => void;
  onLiveTransform3D?: (patch: Partial<Building3DOverride>) => void;
  onLiveTransformGroup?: (nextPayload: Map3DOverridesPayload) => void;
  onMapCenterChange?: (lat: number, lng: number) => void;
  onMapClick: (lat: number, lng: number, options?: { shiftKey?: boolean }) => void;
  onNodeClick: (node: MapNode) => void;
  onDragNodeEnd?: (
    node: MapNode,
    newLat: number,
    newLng: number
  ) => void | Promise<boolean | void>;
  onEdgeClick: (edge: MapEdge) => void;
  onSplitEdgeClick?: (edge: MapEdge, lat: number, lng: number) => void;
  onPlaceNodeEmptyClick?: (
    lat: number,
    lng: number,
    screenPoint: { x: number; y: number }
  ) => void;
  selectedWalkway?: WalkwayLineOverride | null;
  onSelectWalkway?: (walkway: WalkwayLineOverride | null) => void;
  onLiveWalkwayCoordsChange?: (coords: [number, number][]) => void;
  roadStudio?: RoadStudio;
  isSelectOverride?: boolean;
  isDrawingWalkway?: boolean;
  draftWalkwayPoints?: [number, number][];
  pausedDraftWalkwayPoints?: [number, number][];
  onWalkwayDrawClick?: (lat: number, lng: number) => void;
  splitTrackId?: number | null;
  onSplitTrackClick?: (trackId: number, lat: number, lng: number) => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  focusTarget?: { lat: number; lng: number; seq: number } | null;
  linkedBuildingNodeIds?: ReadonlySet<number>;
}

const DEFAULT_3D_CENTER: [number, number] = [104.1581, 17.1633];
const DEFAULT_3D_ZOOM = 17;
const DEFAULT_3D_PITCH = 50;
const DEFAULT_3D_BEARING = -18;
const MAPLIBRE_THAI_GLYPHS_URL =
  "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const EDITABLE_MAP_ELEMENT_LAYERS: Record<string, CustomMapElement["kind"]> = {
  "parking-fill": "parking",
  "greens-fill": "green",
  "water-fill": "water",
  "walkways-fill": "walkway",
  "trees-3d": "tree",
};

let cachedAdmin3DDataset: SakonHospital3DDataset | null = null;

function localOffsetToLngLat(
  centerLat: number,
  centerLng: number,
  angleDeg: number,
  lx: number,
  ly: number
): [number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const rx = lx * cosA - ly * sinA;
  const ry = lx * sinA + ly * cosA;
  return [
    centerLng + rx / (111320 * cosLat),
    centerLat + ry / 111320,
  ];
}

function lngLatToLocalMeters(
  centerLat: number,
  centerLng: number,
  angleDeg: number,
  lng: number,
  lat: number
): { lx: number; ly: number } {
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const dx = (lng - centerLng) * 111320 * cosLat;
  const dy = (lat - centerLat) * 111320;
  const rad = (-angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  return {
    lx: dx * cosA - dy * sinA,
    ly: dx * sinA + dy * cosA,
  };
}

function buildCursorGhostFeatures(
  lat: number,
  lng: number,
  tpl?: PlacementGhostTemplate
): GeoJSON.FeatureCollection {
  const tool: PlacementGhostTool = tpl?.tool ?? "block3d";
  const angleDeg = tpl?.angle_deg ?? -24;

  if (tool === "tree") {
    const radiusM = tpl?.radius_m ?? 3.5;
    const ring = createCircleRing(lat, lng, radiusM, 16);
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            render_mode: "extrusion",
            height: tpl?.height ?? 6,
            base_height: tpl?.base_height ?? 1.5,
            color: tpl?.color ?? "#22c55e",
            outline_color: tpl?.outline_color ?? "#15803d",
            is_marking: false,
          },
          geometry: {
            type: "Polygon",
            coordinates: [ring],
          },
        },
      ],
    };
  }

  if (tool === "walkway") {
    const widthM = tpl?.width_m ?? 20;
    const depthM = tpl?.depth_m ?? 4;
    const ring = createRectBuildingRing(lat, lng, widthM, depthM, angleDeg);
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            render_mode: "extrusion",
            height: tpl?.height ?? 6.5,
            base_height: tpl?.base_height ?? 3.5,
            color: tpl?.color ?? "#e0f2fe",
            outline_color: tpl?.outline_color ?? "#38bdf8",
            is_marking: false,
          },
          geometry: {
            type: "Polygon",
            coordinates: [ring],
          },
        },
      ],
    };
  }

  if (tool === "parking") {
    const widthM = tpl?.width_m ?? 24;
    const depthM = tpl?.depth_m ?? 14;
    const ring = createRectBuildingRing(lat, lng, widthM, depthM, angleDeg);
    const hw = widthM / 2;
    const hd = depthM / 2;
    const bayDepth = Math.min(4.2, depthM * 0.32);
    const bayStep = 3.0;
    const features: GeoJSON.Feature[] = [
      {
        type: "Feature",
        properties: {
          render_mode: "polygon",
          color: tpl?.color ?? "#64748b",
          fill_opacity: tpl?.fill_opacity ?? 0.5,
          outline_color: tpl?.outline_color ?? "#334155",
          is_marking: false,
        },
        geometry: {
          type: "Polygon",
          coordinates: [ring],
        },
      },
      // Center driving lane guide
      {
        type: "Feature",
        properties: {
          render_mode: "marking",
          outline_color: "#f8fafc",
          is_marking: true,
        },
        geometry: {
          type: "LineString",
          coordinates: [
            localOffsetToLngLat(lat, lng, angleDeg, -hw + 1.2, 0),
            localOffsetToLngLat(lat, lng, angleDeg, hw - 1.2, 0),
          ],
        },
      },
    ];
    // Subtle perpendicular parking bay dividers along top and bottom rows
    for (let x = -hw + bayStep; x <= hw - bayStep + 0.01; x += bayStep) {
      features.push(
        {
          type: "Feature",
          properties: {
            render_mode: "marking",
            outline_color: "#f8fafc",
            is_marking: true,
          },
          geometry: {
            type: "LineString",
            coordinates: [
              localOffsetToLngLat(lat, lng, angleDeg, x, -hd + 0.4),
              localOffsetToLngLat(lat, lng, angleDeg, x, -hd + bayDepth),
            ],
          },
        },
        {
          type: "Feature",
          properties: {
            render_mode: "marking",
            outline_color: "#f8fafc",
            is_marking: true,
          },
          geometry: {
            type: "LineString",
            coordinates: [
              localOffsetToLngLat(lat, lng, angleDeg, x, hd - bayDepth),
              localOffsetToLngLat(lat, lng, angleDeg, x, hd - 0.4),
            ],
          },
        }
      );
    }
    return {
      type: "FeatureCollection",
      features,
    };
  }

  if (tool === "green") {
    const widthM = tpl?.width_m ?? 20;
    const depthM = tpl?.depth_m ?? 20;
    const ring = createRectBuildingRing(lat, lng, widthM, depthM, angleDeg);
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            render_mode: "polygon",
            color: tpl?.color ?? "#4ade80",
            fill_opacity: tpl?.fill_opacity ?? 0.5,
            outline_color: tpl?.outline_color ?? "#16a34a",
            is_marking: false,
          },
          geometry: {
            type: "Polygon",
            coordinates: [ring],
          },
        },
      ],
    };
  }

  if (tool === "water") {
    const widthM = tpl?.width_m ?? 22;
    const depthM = tpl?.depth_m ?? 16;
    const ring = createRectBuildingRing(lat, lng, widthM, depthM, angleDeg);
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            render_mode: "polygon",
            color: tpl?.color ?? "#0284c7",
            fill_opacity: tpl?.fill_opacity ?? 0.45,
            outline_color: tpl?.outline_color ?? "#0369a1",
            is_marking: false,
          },
          geometry: {
            type: "Polygon",
            coordinates: [ring],
          },
        },
      ],
    };
  }

  if (tool === "label") {
    const ring = createCircleRing(lat, lng, tpl?.radius_m ?? 3, 16);
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            render_mode: "polygon",
            color: tpl?.color ?? "#64748b",
            fill_opacity: tpl?.fill_opacity ?? 0.35,
            outline_color: tpl?.outline_color ?? "#334155",
            is_marking: false,
          },
          geometry: {
            type: "Polygon",
            coordinates: [ring],
          },
        },
      ],
    };
  }

  // Default: "block3d" (24m x 16m extruded 3D prism, height 12m, translucent cyan/slate #38bdf8)
  const widthM = tpl?.width_m ?? 24;
  const depthM = tpl?.depth_m ?? 16;
  const ring = createRectBuildingRing(lat, lng, widthM, depthM, angleDeg);
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          render_mode: "extrusion",
          height: tpl?.height ?? 12,
          base_height: tpl?.base_height ?? 0,
          color: tpl?.color ?? "#38bdf8",
          outline_color: tpl?.outline_color ?? "#0284c7",
          is_marking: false,
        },
        geometry: {
          type: "Polygon",
          coordinates: [ring],
        },
      },
    ],
  };
}

export default function Admin3DMapEditor({
  mapVersionKey = null,
  readOnly = false,
  workspaceMode = "edit",
  hideAllNodes = false,
  mapViewMode,
  onChangeMapViewMode,
  mode,
  routeOnlyMode = false,
  nodes,
  edges,
  surveys,
  showSurveys,
  selectedSourceNodeId,
  draftPathPoints = [],
  overrides3D,
  selectedBuilding3DId,
  selected3D,
  selectedGroupId = null,
  editingGroupChildId = null,
  multiSelectedIds,
  lockedIds,
  editVertices3D = false,
  activeVertexRing = null,
  onLiveVertexRingChange,
  selectedElement = null,
  onSelectElement,
  onLiveTransformElement,
  onDoubleClickElement,
  onDoubleClickGroupMember,
  isPlacingBlock3D = false,
  placingArrivalBuilding = null,
  onCancelPlacementArrival,
  ghostBlockTemplate,
  onCancelPlacement3D,
  showSatelliteUnderlay = false,
  buildingOpacity = 0.92,
  onSelectBuilding3D,
  onSelectBaseElement,
  onDeselectAll,
  onBeginTransform3D,
  onLiveTransform3D,
  onLiveTransformGroup,
  onMapCenterChange,
  onMapClick,
  onNodeClick,
  onDragNodeEnd,
  onEdgeClick,
  onSplitEdgeClick,
  onPlaceNodeEmptyClick,
  selectedWalkway = null,
  onSelectWalkway,
  onLiveWalkwayCoordsChange,
  roadStudio,
  isSelectOverride = false,
  isDrawingWalkway = false,
  draftWalkwayPoints = [],
  pausedDraftWalkwayPoints,
  onWalkwayDrawClick,
  splitTrackId = null,
  onSplitTrackClick,
  onRefresh,
  isRefreshing = false,
  focusTarget = null,
  linkedBuildingNodeIds,
}: Admin3DMapEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const adminNodesFeaturesRef = useRef<GeoJSON.Feature[]>([]);
  const nodeByIdRef = useRef<Map<number, MapNode>>(new Map());
  const pendingCommittedCoordsRef = useRef<Map<number, NodeCoord>>(new Map());
  const activeDragCoordRef = useRef<ActiveNodeDragCoord | null>(null);
  const hoveredNodeIdRef = useRef<number | null>(null);
  const suppressNodeClickUntilRef = useRef<number>(0);
  const suppressEmptyClickUntilRef = useRef<number>(0);
  const syncAdminNodesLayerRef = useRef<(() => void) | null>(null);
  const syncAdminEdgesLayerRef = useRef<(() => void) | null>(null);
  const syncAdminArrivalLinksLayerRef = useRef<(() => void) | null>(null);
  const syncAdminLayerVisibilityRef = useRef<(() => void) | null>(null);
  const [hoveredNodeTooltip, setHoveredNodeTooltip] = useState<{
    id: number;
    label: string;
    x: number;
    y: number;
  } | null>(null);
  const handleMarkersRef = useRef<maplibregl.Marker[]>([]);
  const vertexMarkersRef = useRef<maplibregl.Marker[]>([]);
  const walkwayVertexMarkersRef = useRef<maplibregl.Marker[]>([]);
  const elementMarkerRef = useRef<maplibregl.Marker | null>(null);
  const elementTransformMarkersRef = useRef<maplibregl.Marker[]>([]);
  const groupTransformMarkersRef = useRef<maplibregl.Marker[]>([]);
  const onLiveVertexRingChangeRef = useRef(onLiveVertexRingChange);
  const onSelectElementRef = useRef(onSelectElement);
  const onLiveTransformElementRef = useRef(onLiveTransformElement);
  const onDoubleClickElementRef = useRef(onDoubleClickElement);
  const onDoubleClickGroupMemberRef = useRef(onDoubleClickGroupMember);
  const onLiveTransformGroupRef = useRef(onLiveTransformGroup);
  const selectedGroupIdRef = useRef<string | null>(selectedGroupId ?? null);
  const editingGroupChildIdRef = useRef<string | null>(editingGroupChildId ?? null);
  const multiSelectedIdsRef = useRef<ReadonlySet<string> | undefined>(multiSelectedIds);
  const onSelectBaseElementRef = useRef(onSelectBaseElement);
  const onDeselectAllRef = useRef(onDeselectAll);
  const onDragNodeEndRef = useRef(onDragNodeEnd);
  const onSelectWalkwayRef = useRef(onSelectWalkway);
  const onLiveWalkwayCoordsChangeRef = useRef(onLiveWalkwayCoordsChange);
  const onWalkwayDrawClickRef = useRef(onWalkwayDrawClick);
  const isDrawingWalkwayRef = useRef(isDrawingWalkway);
  const placingArrivalBuildingRef = useRef(placingArrivalBuilding);
  const editVertices3DRef = useRef(editVertices3D);
  const linkedBuildingNodeIdsRef = useRef(linkedBuildingNodeIds);
  const edgesListRef = useRef(edges);
  const nodesListRef = useRef(nodes);
  const overrides3DRef = useRef(overrides3D);
  const lockedIdsRef = useRef(lockedIds);
  const readOnlyRef = useRef(readOnly);
  const boundBuildingsRef = useRef<ReturnType<typeof bindMapNodesTo3DBuildings> | null>(null);
  const [draggingNodeInfo, setDraggingNodeInfo] = useState<{
    id: number;
    name: string;
    lat: number;
    lng: number;
  } | null>(null);

  useEffect(() => {
    onSelectElementRef.current = onSelectElement;
    onLiveVertexRingChangeRef.current = onLiveVertexRingChange;
    onLiveTransformElementRef.current = onLiveTransformElement;
    onDoubleClickElementRef.current = onDoubleClickElement;
    onDoubleClickGroupMemberRef.current = onDoubleClickGroupMember;
    onLiveTransformGroupRef.current = onLiveTransformGroup;
    selectedGroupIdRef.current = selectedGroupId ?? null;
    editingGroupChildIdRef.current = editingGroupChildId ?? null;
    multiSelectedIdsRef.current = multiSelectedIds;
    onSelectBaseElementRef.current = onSelectBaseElement;
    onDeselectAllRef.current = onDeselectAll;
    onDragNodeEndRef.current = onDragNodeEnd;
    onSelectWalkwayRef.current = onSelectWalkway;
    onLiveWalkwayCoordsChangeRef.current = onLiveWalkwayCoordsChange;
    onWalkwayDrawClickRef.current = onWalkwayDrawClick;
    isDrawingWalkwayRef.current = isDrawingWalkway;
    placingArrivalBuildingRef.current = placingArrivalBuilding;
    editVertices3DRef.current = editVertices3D;
    linkedBuildingNodeIdsRef.current = linkedBuildingNodeIds;
    edgesListRef.current = edges;
    nodesListRef.current = nodes;
    overrides3DRef.current = overrides3D;
    lockedIdsRef.current = lockedIds;
    readOnlyRef.current = readOnly;
  }, [
    readOnly,
    onLiveVertexRingChange,
    onLiveTransformElement,
    onSelectElement,
    onSelectBaseElement,
    onDeselectAll,
    onDragNodeEnd,
    onSelectWalkway,
    onLiveWalkwayCoordsChange,
    onWalkwayDrawClick,
    isDrawingWalkway,
    placingArrivalBuilding,
    edges,
    nodes,
    overrides3D,
    lockedIds,
  ]);
  const controlsPopoverRef = useRef<HTMLDivElement | null>(null);
  const legendPopoverRef = useRef<HTMLDivElement | null>(null);

  const [dataset, setDataset] = useState<SakonHospital3DDataset | null>(
    cachedAdmin3DDataset
  );
  const [mapReady, setMapReady] = useState(false);
  const editingRoad = canEditVisualRoads(workspaceMode, readOnly, routeOnlyMode, mode) &&
    !isDrawingWalkway && !isPlacingBlock3D && !placingArrivalBuilding;
  const roadRef = useRoadInteractions(
    mapRef,
    mapReady,
    editingRoad ? roadStudio : undefined
  );
  const [isTilted3D, setIsTilted3D] = useState(true);
  const [orbitMode, setOrbitMode] = useState(false);
  const orbitModeRef = useRef(orbitMode);
  orbitModeRef.current = orbitMode;
  const [bearingDeg, setBearingDeg] = useState(0);
  const [translucentBuildings, setTranslucentBuildings] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);

  // Auto-resize MapLibre canvas whenever sidebar collapses/hides or container resizes
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      mapRef.current?.resize();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Close floating popovers when clicking outside
  useEffect(() => {
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (controlsPopoverRef.current && !controlsPopoverRef.current.contains(target)) {
        setControlsOpen(false);
      }
      if (legendPopoverRef.current && !legendPopoverRef.current.contains(target)) {
        setLegendOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
    };
  }, []);

  const visibilityPolicy = useMemo(
    () => getWorkspaceVisibilityPolicy(workspaceMode, hideAllNodes, routeOnlyMode),
    [workspaceMode, hideAllNodes, routeOnlyMode]
  );

  const modeRef = useRef(mode);
  const routeOnlyModeRef = useRef(routeOnlyMode);
  const workspaceModeRef = useRef(workspaceMode);
  const hideAllNodesRef = useRef(hideAllNodes);
  const visibilityPolicyRef = useRef(visibilityPolicy);
  const showSatelliteUnderlayRef = useRef(showSatelliteUnderlay);
  const buildingOpacityRef = useRef(buildingOpacity);
  const onMapClickRef = useRef(onMapClick);
  const onNodeClickRef = useRef(onNodeClick);
  const onEdgeClickRef = useRef(onEdgeClick);
  const onSplitEdgeClickRef = useRef(onSplitEdgeClick);
  const onPlaceNodeEmptyClickRef = useRef(onPlaceNodeEmptyClick);
  const onSelectBuilding3DRef = useRef(onSelectBuilding3D);
  const onBeginTransform3DRef = useRef(onBeginTransform3D);
  const onLiveTransform3DRef = useRef(onLiveTransform3D);
  const onMapCenterChangeRef = useRef(onMapCenterChange);
  const onCancelPlacement3DRef = useRef(onCancelPlacement3D);
  const isPlacingBlock3DRef = useRef(isPlacingBlock3D);
  const ghostBlockTemplateRef = useRef(ghostBlockTemplate);
  const splitTrackIdRef = useRef<number | null>(splitTrackId ?? null);
  const onSplitTrackClickRef = useRef(onSplitTrackClick);
  const selected3DRef = useRef<Building3DOverride | null>(selected3D ?? null);
  const edgesByIdRef = useRef<Map<number, MapEdge>>(new Map());
  const buildingPropsByIdRef = useRef<Map<string, Building3DProps>>(new Map());

  // Sync placement- & interaction-critical refs immediately so MapLibre mousemove/click/drag never see stale state after save
  modeRef.current = mode;
  routeOnlyModeRef.current = routeOnlyMode;
  workspaceModeRef.current = workspaceMode;
  hideAllNodesRef.current = hideAllNodes;
  visibilityPolicyRef.current = visibilityPolicy;

  const updateSingleAdminNodeCoordOnGPU = useCallback(
    (map: maplibregl.Map, nodeId: number, lat: number, lng: number) => {
      const nodeSrc = map.getSource("adminNodes") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!nodeSrc || adminNodesFeaturesRef.current.length === 0) return;
      let changed = false;
      const nextFeatures = adminNodesFeaturesRef.current.map((feat) => {
        if (Number(feat.properties?.id) !== nodeId) return feat;
        changed = true;
        return {
          ...feat,
          geometry: {
            type: "Point" as const,
            coordinates: [lng, lat],
          },
        };
      });
      if (!changed) return;
      adminNodesFeaturesRef.current = nextFeatures;
      nodeSrc.setData({
        type: "FeatureCollection",
        features: nextFeatures,
      });
    },
    []
  );
  showSatelliteUnderlayRef.current = showSatelliteUnderlay;
  buildingOpacityRef.current = buildingOpacity;
  onMapClickRef.current = onMapClick;
  onSplitEdgeClickRef.current = onSplitEdgeClick;
  onPlaceNodeEmptyClickRef.current = onPlaceNodeEmptyClick;
  isPlacingBlock3DRef.current = isPlacingBlock3D;
  ghostBlockTemplateRef.current = ghostBlockTemplate;
  selected3DRef.current = selected3D ?? null;
  overrides3DRef.current = overrides3D;
  lockedIdsRef.current = lockedIds;
  readOnlyRef.current = readOnly;
  editVertices3DRef.current = editVertices3D;
  selectedGroupIdRef.current = selectedGroupId ?? null;
  editingGroupChildIdRef.current = editingGroupChildId ?? null;
  multiSelectedIdsRef.current = multiSelectedIds;
  onDoubleClickGroupMemberRef.current = onDoubleClickGroupMember;
  onLiveTransformGroupRef.current = onLiveTransformGroup;

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onNodeClickRef.current = onNodeClick;
  }, [onNodeClick]);

  useEffect(() => {
    onEdgeClickRef.current = onEdgeClick;
  }, [onEdgeClick]);

  useEffect(() => {
    onSelectBuilding3DRef.current = onSelectBuilding3D;
  }, [onSelectBuilding3D]);

  useEffect(() => {
    onBeginTransform3DRef.current = onBeginTransform3D;
  }, [onBeginTransform3D]);

  useEffect(() => {
    onLiveTransform3DRef.current = onLiveTransform3D;
  }, [onLiveTransform3D]);

  useEffect(() => {
    onMapCenterChangeRef.current = onMapCenterChange;
  }, [onMapCenterChange]);

  useEffect(() => {
    onCancelPlacement3DRef.current = onCancelPlacement3D;
  }, [onCancelPlacement3D]);

  useEffect(() => {
    isPlacingBlock3DRef.current = isPlacingBlock3D;
  }, [isPlacingBlock3D]);

  useEffect(() => {
    ghostBlockTemplateRef.current = ghostBlockTemplate;
  }, [ghostBlockTemplate]);

  useEffect(() => {
    splitTrackIdRef.current = splitTrackId ?? null;
  }, [splitTrackId]);

  useEffect(() => {
    onSplitTrackClickRef.current = onSplitTrackClick;
  }, [onSplitTrackClick]);

  useEffect(() => {
    selected3DRef.current = selected3D ?? null;
  }, [selected3D]);

  useEffect(() => {
    const m = new Map<number, MapEdge>();
    for (const e of edges) m.set(e.id, e);
    edgesByIdRef.current = m;
  }, [edges]);

  // Smooth camera fly-to when an external tool (e.g., GraphHealthModal) focuses a node/building
  useEffect(() => {
    if (!focusTarget) return;
    const map = mapRef.current;
    if (!map) return;
    if (!Number.isFinite(focusTarget.lat) || !Number.isFinite(focusTarget.lng)) return;
    map.flyTo({
      center: [focusTarget.lng, focusTarget.lat],
      zoom: Math.max(map.getZoom(), 18.8),
      duration: 550,
      essential: true,
    });
  }, [focusTarget]);

  // Load 3D hospital GeoJSON once
  useEffect(() => {
    if (cachedAdmin3DDataset) {
      setDataset(cachedAdmin3DDataset);
      return;
    }
    let cancelled = false;
    fetch("/data/sakon-hospital-3d.json")
      .then((res) => res.json())
      .then((data: SakonHospital3DDataset) => {
        cachedAdmin3DDataset = data;
        if (!cancelled) setDataset(data);
      })
      .catch(() => {
        // Handled silently
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const buildingNodes = useMemo(
    () => nodes.filter((n) => n.is_building),
    [nodes]
  );

  const datasetRef = useRef<SakonHospital3DDataset | null>(dataset);
  datasetRef.current = dataset;

  const effectiveDataset = useMemo(() => {
    if (!dataset) return null;
    return apply3DOverrides(dataset, overrides3D);
  }, [dataset, overrides3D]);
  const effectiveDatasetRef = useRef<SakonHospital3DDataset | null>(null);
  effectiveDatasetRef.current = effectiveDataset;
  useEffect(() => {
    effectiveDatasetRef.current = effectiveDataset;
  }, [effectiveDataset]);

  const boundBuildings = useMemo(() => {
    if (!effectiveDataset) return null;
    const raw = bindMapNodesTo3DBuildings(
      effectiveDataset,
      buildingNodes,
      null,
      null,
      (translucentBuildings || mode === "add_node" || mode === "draw_path") &&
      mode !== "customize_3d",
      selectedBuilding3DId ?? null
    );
    const activeGroup = selectedGroupId && !editingGroupChildId ? selectedGroupId : null;
    const hasMulti = Boolean(multiSelectedIds && multiSelectedIds.size > 0);
    if (!activeGroup && !hasMulti) {
      return raw;
    }
    return {
      ...raw,
      features: raw.features.map((f) => {
        const p = f.properties;
        const inGroup = Boolean(activeGroup && p.group_id === activeGroup);
        const inMulti = Boolean(
          hasMulti &&
            (multiSelectedIds!.has(p.id) ||
              (p.group_id && multiSelectedIds!.has(p.group_id)))
        );
        if (!inGroup && !inMulti) return f;
        return {
          ...f,
          properties: {
            ...p,
            is_selected: true,
          },
        };
      }),
    };
  }, [
    effectiveDataset,
    buildingNodes,
    translucentBuildings,
    mode,
    selectedBuilding3DId,
    selectedGroupId,
    editingGroupChildId,
    multiSelectedIds,
  ]);

  useEffect(() => {
    boundBuildingsRef.current = boundBuildings;
    const m = new Map<string, Building3DProps>();
    if (boundBuildings) {
      for (const f of boundBuildings.features) {
        m.set(f.properties.id, f.properties);
      }
    }
    buildingPropsByIdRef.current = m;
  }, [boundBuildings]);

  const nodeById = useMemo(() => {
    const m = new Map<number, MapNode>();
    for (const n of nodes) m.set(n.id, n);
    return m;
  }, [nodes]);

  // Initialize MapLibre GL JS WebGL 3D Admin Map
  useEffect(() => {
    if (!containerRef.current || !dataset || mapRef.current) return;

    maplibregl.setWorkerUrl("/maplibre-gl-csp-worker.js");

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: dataset.meta.center || DEFAULT_3D_CENTER,
      zoom: DEFAULT_3D_ZOOM,
      pitch: DEFAULT_3D_PITCH,
      bearing: DEFAULT_3D_BEARING,
      minZoom: 15.8,
      maxZoom: 20,
      maxPitch: 75,
      dragRotate: true,
      pitchWithRotate: true,
      touchPitch: true,
      boxZoom: false,
      clickTolerance: 6,
      maxBounds: [
        [104.1490, 17.1555],
        [104.1670, 17.1710],
      ],
      attributionControl: false,
      style: {
        version: 8,
        glyphs: MAPLIBRE_THAI_GLYPHS_URL,
        light: {
          anchor: "viewport",
          color: "#FFFFFF",
          intensity: 0.45,
          position: [1.5, 200, 42],
        },
        sources: {
          satelliteUnderlay: {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            maxzoom: 18,
          },
          campus: {
            type: "geojson",
            data: dataset.campus as unknown as GeoJSON.FeatureCollection,
          },
          water: {
            type: "geojson",
            data: dataset.water as unknown as GeoJSON.FeatureCollection,
          },
          greens: {
            type: "geojson",
            data: dataset.greens as unknown as GeoJSON.FeatureCollection,
          },
          parking: {
            type: "geojson",
            data: dataset.parking as unknown as GeoJSON.FeatureCollection,
          },
          walkways: {
            type: "geojson",
            data: dataset.walkways as unknown as GeoJSON.FeatureCollection,
          },
          studioRoad: { type: "geojson", data: EMPTY_FC },
          studioRoadVertices: { type: "geojson", data: EMPTY_FC },
          studioRoadBendPreview: { type: "geojson", data: EMPTY_FC },
          studioRoadDeletePreview: { type: "geojson", data: EMPTY_FC },
          roads: {
            type: "geojson",
            data: mergeVisualRoads(dataset.roads) as GeoJSON.FeatureCollection,
          },
          coveredWalkwayLines: {
            type: "geojson",
            data: (dataset.covered_walkway_lines ||
              EMPTY_FC) as unknown as GeoJSON.FeatureCollection,
          },
          trees: {
            type: "geojson",
            data: (dataset.trees ||
              EMPTY_FC) as unknown as GeoJSON.FeatureCollection,
          },
          entrances: {
            type: "geojson",
            data: (dataset.entrances ||
              EMPTY_FC) as unknown as GeoJSON.FeatureCollection,
          },
          buildings: {
            type: "geojson",
            data: dataset.buildings as unknown as GeoJSON.FeatureCollection,
          },
          buildingLabels: {
            type: "geojson",
            data: dataset.labels as unknown as GeoJSON.FeatureCollection,
          },
          adminEdges: { type: "geojson", data: EMPTY_FC },
          adminNodes: { type: "geojson", data: EMPTY_FC },
          adminSplitEdgeHover: { type: "geojson", data: EMPTY_FC },
          adminArrivalLinks: { type: "geojson", data: EMPTY_FC },
          adminSurveys: { type: "geojson", data: EMPTY_FC },
          adminDraftPath: { type: "geojson", data: EMPTY_FC },
          adminDraftWalkway: { type: "geojson", data: EMPTY_FC },
          "admin-cursor-ghost-source": { type: "geojson", data: EMPTY_FC },
          transformGuides: { type: "geojson", data: EMPTY_FC },
        },
        layers: [
          {
            id: "bg-canvas",
            type: "background",
            paint: { "background-color": "#E6EDF4" },
          },
          // Optional Esri Satellite Underlay (toggled in Mode 6 to trace real rooftops!)
          {
            id: "satellite-underlay",
            type: "raster",
            source: "satelliteUnderlay",
            paint: { "raster-opacity": 0 },
          },
          {
            id: "campus-ground",
            type: "fill",
            source: "campus",
            paint: { "fill-color": "#F8FAFC", "fill-opacity": 1 },
          },
          {
            id: "campus-outline",
            type: "line",
            source: "campus",
            paint: {
              "line-color": "#94A3B8",
              "line-width": 2,
              "line-dasharray": [3, 1.5],
            },
          },
          {
            id: "greens-fill",
            type: "fill",
            source: "greens",
            paint: { "fill-color": "#C6F6D5", "fill-opacity": 0.8 },
          },
          {
            id: "greens-outline",
            type: "line",
            source: "greens",
            paint: { "line-color": "#16A34A", "line-width": 1.8, "line-opacity": 0.85 },
          },
          {
            id: "water-fill",
            type: "fill",
            source: "water",
            paint: { "fill-color": "#BAE6FD", "fill-opacity": 0.92 },
          },
          {
            id: "water-outline",
            type: "line",
            source: "water",
            paint: { "line-color": "#0284C7", "line-width": 2, "line-opacity": 0.92 },
          },
          {
            id: "parking-fill",
            type: "fill",
            source: "parking",
            paint: { "fill-color": "#DCE5EF", "fill-opacity": 0.9 },
          },
          {
            id: "parking-outline",
            type: "line",
            source: "parking",
            paint: {
              "line-color": "#2563EB",
              "line-width": 1.8,
              "line-dasharray": [2, 1.5],
              "line-opacity": 0.9,
            },
          },
          {
            id: "walkways-fill",
            type: "fill",
            source: "walkways",
            paint: { "fill-color": "#FDBA74", "fill-opacity": 0.35 },
          },
          ...visualRoadLayers,
          {
            id: "covered-walkway-selected",
            type: "line",
            source: "coveredWalkwayLines",
            filter: ["==", ["get", "id"], "__none__"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#0284C7",
              "line-width": 11,
              "line-opacity": 0.85,
            },
          },
          {
            id: "covered-walkway-guide",
            type: "line",
            source: "coveredWalkwayLines",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FB923C",
              "line-width": ["coalesce", ["get", "width_m"], 4.5],
              "line-opacity": 0.9,
              "line-dasharray": [2, 1.2],
            },
          },
          {
            id: "covered-walkway-hitbox",
            type: "line",
            source: "coveredWalkwayLines",
            paint: {
              "line-color": "#000000",
              "line-width": 18,
              "line-opacity": 0,
            },
          },
          {
            id: "admin-draft-walkway-line",
            type: "line",
            source: "adminDraftWalkway",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#EA580C",
              "line-width": 6,
              "line-opacity": 0.95,
              "line-dasharray": [2, 1.2],
            },
          },
          {
            id: "admin-draft-walkway-points",
            type: "circle",
            source: "adminDraftWalkway",
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": 6.5,
              "circle-color": "#EA580C",
              "circle-stroke-width": 2.5,
              "circle-stroke-color": "#FFFFFF",
            },
          },
          // Survey tracks (Distinct per-track colors + thicker highlight when in Split mode)
          {
            id: "admin-surveys-line",
            type: "line",
            source: "adminSurveys",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": ["coalesce", ["get", "color"], "#F97316"],
              "line-width": [
                "case",
                ["boolean", ["get", "is_splitting"], false],
                8,
                5,
              ],
              "line-opacity": 0.92,
            },
          },
          // Admin Edges: Active (solid sky-blue), Auto-closed Spur (muted dashed gray), & Manually Inactive (red dashed)
          {
            id: "admin-edges-active",
            type: "line",
            source: "adminEdges",
            filter: [
              "all",
              ["==", ["get", "is_active"], true],
              ["!=", ["get", "auto_closed"], true],
            ],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#0EA5E9",
              "line-width": [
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
              "line-opacity": 0.96,
            },
          },
          {
            id: "admin-edges-auto-closed",
            type: "line",
            source: "adminEdges",
            filter: [
              "all",
              ["==", ["get", "is_active"], true],
              ["==", ["get", "auto_closed"], true],
            ],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#94A3B8",
              "line-width": [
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
              "line-opacity": 0.85,
              "line-dasharray": [2.2, 2],
            },
          },
          {
            id: "admin-edges-inactive",
            type: "line",
            source: "adminEdges",
            filter: ["==", ["get", "is_active"], false],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#DC2626",
              "line-width": [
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
              "line-opacity": 0.95,
              "line-dasharray": [2, 1.5],
            },
          },
          // Editor-only visual association line: Orange Destination Dot -> Green Building Center (muted gray when building is closed)
          {
            id: "admin-arrival-links",
            type: "line",
            source: "adminArrivalLinks",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": [
                "case",
                ["boolean", ["get", "is_disabled"], false],
                "#94A3B8",
                "#F97316",
              ],
              "line-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                1.5,
                17.5,
                2.6,
                20,
                3.6,
              ],
              "line-opacity": [
                "case",
                ["boolean", ["get", "is_disabled"], false],
                0.7,
                0.95,
              ],
              "line-dasharray": [3, 2.5],
            },
          },
          // Wide invisible hitbox so clicking edges in 3D is easy
          {
            id: "admin-edges-hitbox",
            type: "line",
            source: "adminEdges",
            paint: {
              "line-color": "#000000",
              "line-width": 16,
              "line-opacity": 0,
            },
          },
          // Place-Node Mode: Highlighted blue edge + projected split preview dot on hover
          {
            id: "admin-split-edge-highlight",
            type: "line",
            source: "adminSplitEdgeHover",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#38BDF8",
              "line-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                4.2,
                17.5,
                7.2,
                20,
                9.6,
              ],
              "line-opacity": 0.9,
            },
          },
          {
            id: "admin-split-edge-dot",
            type: "circle",
            source: "adminSplitEdgeHover",
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                3.4,
                17.5,
                5.6,
                20,
                7.2,
              ],
              "circle-color": "#2563EB",
              "circle-stroke-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                1.4,
                17.5,
                2.0,
                20,
                2.5,
              ],
              "circle-stroke-color": "#FFFFFF",
            },
          },
          // Freeform Draft Path Preview (orange live drawing line + vertex dots)
          {
            id: "admin-draft-path-line",
            type: "line",
            source: "adminDraftPath",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#F97316",
              "line-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                2.8,
                17.5,
                5.0,
                20,
                6.8,
              ],
              "line-opacity": 0.96,
              "line-dasharray": [2, 1.2],
            },
          },
          {
            id: "admin-draft-path-points",
            type: "circle",
            source: "adminDraftPath",
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                3.4,
                17.5,
                5.6,
                20,
                7.2,
              ],
              "circle-color": "#F97316",
              "circle-stroke-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                1.4,
                17.5,
                2.0,
                20,
                2.5,
              ],
              "circle-stroke-color": "#FFFFFF",
            },
          },
          // Crisp architectural footprint outlines & stylized 3D trees
          {
            id: "buildings-outline",
            type: "line",
            source: "buildings",
            paint: {
              "line-color": [
                "case",
                ["boolean", ["get", "is_selected"], false],
                "#0EA5E9",
                "#475569",
              ],
              "line-width": [
                "case",
                ["boolean", ["get", "is_selected"], false],
                3.5,
                1.1,
              ],
              "line-opacity": 0.75,
            },
          },
          {
            id: "trees-3d",
            type: "fill-extrusion",
            source: "trees",
            paint: {
              "fill-extrusion-color": ["coalesce", ["get", "color"], "#4D9A3D"],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 6],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 2],
              "fill-extrusion-opacity": 0.88,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // Solid 3D Buildings (default opaque 100% bucket; highlights selected building in customize_3d mode)
          {
            id: "buildings-3d-solid",
            type: "fill-extrusion",
            source: "buildings",
            filter: [
              "all",
              ["!=", ["get", "route_through"], true],
              ["==", ["coalesce", ["get", "opacity_bucket"], 10], 10],
            ],
            paint: {
              "fill-extrusion-color": [
                "case",
                ["boolean", ["get", "is_selected"], false],
                "#0EA5E9",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 12],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 0],
              "fill-extrusion-opacity": 0.92,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // Covered 3D Walkways Canopy (ทางเชื่อมมีหลังคา) — placed above solid buildings & below translucent layers
          {
            id: "walkways-3d",
            type: "fill-extrusion",
            source: "walkways",
            paint: {
              "fill-extrusion-color": ["coalesce", ["get", "color"], "#FDBA74"],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 4.0],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 2.6],
              "fill-extrusion-opacity": 0.65,
            },
          },
          // Per-Block Opacity Bucket Layers (10% - 90% stepped layers for MapLibre fill-extrusion)
          ...BUILDING_OPACITY_BUCKETS.map((bucket) => ({
            id: `buildings-3d-op-${bucket}`,
            type: "fill-extrusion" as const,
            source: "buildings",
            filter: [
              "all",
              ["!=", ["get", "route_through"], true],
              ["==", ["get", "opacity_bucket"], bucket],
            ] as maplibregl.FilterSpecification,
            paint: {
              "fill-extrusion-color": [
                "case",
                ["boolean", ["get", "is_selected"], false],
                "#0EA5E9",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ] as maplibregl.ExpressionSpecification,
              "fill-extrusion-height": [
                "coalesce",
                ["get", "height"],
                12,
              ] as maplibregl.ExpressionSpecification,
              "fill-extrusion-base": [
                "coalesce",
                ["get", "base_height"],
                0,
              ] as maplibregl.ExpressionSpecification,
              "fill-extrusion-opacity": bucket / 10,
              "fill-extrusion-vertical-gradient": true,
            },
          })),
          // Translucent 3D Buildings (opacity 0.35 so ground-floor nodes & edges are visible!)
          {
            id: "buildings-3d-translucent",
            type: "fill-extrusion",
            source: "buildings",
            filter: ["==", ["get", "route_through"], true],
            paint: {
              "fill-extrusion-color": [
                "case",
                ["boolean", ["get", "is_selected"], false],
                "#0EA5E9",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 12],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 0],
              "fill-extrusion-opacity": 0.35,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // Dedicated Cursor Ghost Preview Layers (zero React state lag, rAF-updated via direct setData)
          {
            id: "admin-cursor-ghost-polygon",
            type: "fill",
            source: "admin-cursor-ghost-source",
            filter: ["==", ["get", "render_mode"], "polygon"],
            paint: {
              "fill-color": ["coalesce", ["get", "color"], "#64748b"],
              "fill-opacity": ["coalesce", ["get", "fill_opacity"], 0.5],
            },
          },
          {
            id: "admin-cursor-ghost-extrusion",
            type: "fill-extrusion",
            source: "admin-cursor-ghost-source",
            filter: ["==", ["get", "render_mode"], "extrusion"],
            paint: {
              "fill-extrusion-color": ["coalesce", ["get", "color"], "#38bdf8"],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 12],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 0],
              "fill-extrusion-opacity": 0.45,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          {
            id: "admin-cursor-ghost-outline",
            type: "line",
            source: "admin-cursor-ghost-source",
            paint: {
              "line-color": [
                "coalesce",
                ["get", "outline_color"],
                ["get", "color"],
                "#0284c7",
              ],
              "line-width": [
                "case",
                ["boolean", ["get", "is_marking"], false],
                1.3,
                2.2,
              ],
              "line-opacity": [
                "case",
                ["boolean", ["get", "is_marking"], false],
                0.75,
                0.9,
              ],
              "line-dasharray": [2, 1.2],
            },
          },
          // Rotate stem / transform guide line for Mode 6 selected building
          {
            id: "transform-guides-line",
            type: "line",
            source: "transformGuides",
            paint: {
              "line-color": "#059669",
              "line-width": 2.4,
              "line-dasharray": [2, 1.5],
            },
          },
          // Building Names Symbol Layer (Primary buildings)
          {
            id: "admin-building-labels",
            type: "symbol",
            source: "buildingLabels",
            minzoom: 15.5,
            filter: ["==", ["get", "priority"], 1],
            layout: {
              "text-field": ["coalesce", ["get", "short_name"], ["get", "name"]],
              "text-font": ["Noto Sans Bold"],
              "text-size": 12,
              "text-max-width": 10,
              "text-allow-overlap": true,
              "text-padding": 3,
            },
            paint: {
              "text-color": "#0F172A",
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2.2,
            },
          },
          // Secondary & Custom Building Names Symbol Layer (Grey / Custom 3D buildings)
          {
            id: "admin-building-labels-secondary",
            type: "symbol",
            source: "buildingLabels",
            minzoom: 16,
            filter: ["!=", ["get", "priority"], 1],
            layout: {
              "text-field": ["coalesce", ["get", "short_name"], ["get", "name"]],
              "text-font": ["Noto Sans Bold"],
              "text-size": 10.5,
              "text-max-width": 10,
              "text-allow-overlap": false,
              "text-padding": 3,
            },
            paint: {
              "text-color": "#334155",
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2,
            },
          },
          // Parking, Water & Custom Freeform Text Labels
          {
            id: "admin-entrances-labels",
            type: "symbol",
            source: "entrances",
            minzoom: 15.5,
            layout: {
              "text-field": ["get", "name"],
              "text-font": ["Noto Sans Bold"],
              "text-size": 11,
              "text-max-width": 10,
              "text-anchor": "center",
              "text-allow-overlap": true,
              "text-padding": 3,
            },
            paint: {
              "text-color": [
                "match",
                ["get", "kind"],
                "parking",
                "#1D4ED8",
                "water",
                "#0369A1",
                "#0F766E",
              ],
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2.2,
            },
          },
          // ==================== GPU WEBGL ADMIN NODE LAYERS (0 DOM MARKERS, TOP OF STACK) ====================
          // Placed ABOVE all 3D extrusions & labels so nodes remain crisp and clickable even at high pitch
          {
            id: "admin-nodes-selected-halo",
            type: "circle",
            source: "adminNodes",
            filter: [
              "any",
              ["==", ["get", "is_selected"], true],
              ["==", ["get", "route_only_glow"], true],
            ],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15.5,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  9.0,
                  "arrival",
                  8.2,
                  "indoor",
                  7.0,
                  6.4,
                ],
                17.5,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  14.5,
                  "arrival",
                  13.0,
                  "indoor",
                  11.2,
                  10.2,
                ],
                20.0,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  17.5,
                  "arrival",
                  16.0,
                  "indoor",
                  14.2,
                  13.0,
                ],
              ],
              "circle-color": [
                "case",
                ["boolean", ["get", "is_selected"], false],
                "rgba(245, 158, 11, 0.34)",
                "rgba(14, 165, 233, 0.30)",
              ],
              "circle-stroke-width": [
                "case",
                ["boolean", ["get", "is_selected"], false],
                2,
                0,
              ],
              "circle-stroke-color": "#F59E0B",
            },
          },
          {
            id: "admin-nodes-hover-halo",
            type: "circle",
            source: "adminNodes",
            filter: ["==", ["get", "id"], -1],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15.5,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  8.6,
                  "arrival",
                  7.8,
                  "indoor",
                  6.8,
                  6.2,
                ],
                17.5,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  13.4,
                  "arrival",
                  11.8,
                  "indoor",
                  10.2,
                  9.2,
                ],
                20.0,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  16.4,
                  "arrival",
                  14.8,
                  "indoor",
                  13.0,
                  11.8,
                ],
              ],
              "circle-color": "rgba(15, 23, 42, 0.14)",
              "circle-stroke-width": 2,
              "circle-stroke-color": "#0F172A",
              "circle-stroke-opacity": 0.65,
            },
          },
          {
            id: "admin-nodes-arrival-halo",
            type: "circle",
            source: "adminNodes",
            filter: [
              "all",
              ["==", ["get", "is_arrival"], true],
              ["!=", ["get", "is_disabled"], true],
            ],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15.5,
                7.6,
                17.5,
                11.8,
                20.0,
                14.8,
              ],
              "circle-color": "rgba(249, 115, 22, 0.28)",
            },
          },
          {
            id: "admin-nodes-circle",
            type: "circle",
            source: "adminNodes",
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15.5,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  5.6,
                  "arrival",
                  4.8,
                  "indoor",
                  3.8,
                  3.2,
                ],
                17.5,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  9.6,
                  "arrival",
                  8.0,
                  "indoor",
                  6.4,
                  5.4,
                ],
                20.0,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  12.2,
                  "arrival",
                  10.6,
                  "indoor",
                  8.8,
                  7.6,
                ],
              ],
              "circle-color": ["coalesce", ["get", "color"], "#2563EB"],
              "circle-opacity": ["coalesce", ["get", "opacity"], 1],
              "circle-stroke-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15.5,
                1.4,
                17.5,
                2.0,
                20.0,
                2.4,
              ],
              "circle-stroke-color": "#FFFFFF",
              "circle-stroke-opacity": ["coalesce", ["get", "opacity"], 1],
            },
          },
          {
            id: "admin-nodes-hitbox",
            type: "circle",
            source: "adminNodes",
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15.5,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  11.0,
                  "arrival",
                  10.5,
                  "indoor",
                  9.5,
                  9.0,
                ],
                17.5,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  15.0,
                  "arrival",
                  14.0,
                  "indoor",
                  12.5,
                  11.5,
                ],
                20.0,
                [
                  "match",
                  ["get", "tier"],
                  "building",
                  18.0,
                  "arrival",
                  16.5,
                  "indoor",
                  15.0,
                  14.0,
                ],
              ],
              "circle-color": "#000000",
              "circle-opacity": 0,
            },
          },
          ...roadPreviewLayers,
        ],
      },
    });

    const applyDynamicPaintProperties = () => {
      const paint = getObstacleXRayPaintConfig(routeOnlyModeRef.current, {
        showSatelliteUnderlay: showSatelliteUnderlayRef.current,
        mode: modeRef.current,
        buildingOpacity: buildingOpacityRef.current,
      });

      const setPaintSafe = (
        layerId: string,
        prop: Parameters<maplibregl.Map["setPaintProperty"]>[1],
        value: unknown
      ) => {
        if (map.getLayer(layerId)) {
          map.setPaintProperty(
            layerId,
            prop,
            value as Parameters<maplibregl.Map["setPaintProperty"]>[2]
          );
        }
      };

      const focus = getWalkwayOverlayFocusConfig(modeRef.current);
      const roadPaint = getRoadCasingPaint(modeRef.current === "edit_roads", {
        showSatelliteUnderlay: showSatelliteUnderlayRef.current,
        routeOnlyMode: routeOnlyModeRef.current,
      });

      setPaintSafe("satellite-underlay", "raster-opacity", paint.satelliteUnderlayOpacity);
      setPaintSafe("campus-ground", "fill-opacity", paint.campusGroundOpacity);
      setPaintSafe("greens-fill", "fill-opacity", paint.greensFillOpacity);
      setPaintSafe("greens-outline", "line-opacity", paint.greensOutlineOpacity);
      setPaintSafe("water-fill", "fill-opacity", paint.waterFillOpacity);
      setPaintSafe("water-outline", "line-opacity", paint.waterOutlineOpacity);
      setPaintSafe("parking-fill", "fill-opacity", paint.parkingFillOpacity);
      setPaintSafe("parking-outline", "line-opacity", paint.parkingOutlineOpacity);
      setPaintSafe("walkways-fill", "fill-opacity", paint.walkwaysFillOpacity);
      setPaintSafe("covered-walkway-guide", "line-opacity", paint.coveredWalkwayGuideOpacity);
      for (const id of ["roads-external-casing", "roads-internal-casing"]) {
        setPaintSafe(id, "line-color", roadPaint.casingColor);
        setPaintSafe(id, "line-opacity", roadPaint.casingOpacity);
      }
      for (const id of ["roads-external-fill", "roads-internal-fill"]) {
        setPaintSafe(id, "line-opacity", roadPaint.fillOpacity);
      }
      setPaintSafe("buildings-outline", "line-opacity", paint.buildingsOutlineOpacity);

      setPaintSafe("buildings-3d-solid", "fill-extrusion-opacity", paint.buildingsSolidOpacity);
      setPaintSafe("buildings-3d-solid", "fill-extrusion-height", paint.buildingsHeight);
      setPaintSafe("buildings-3d-solid", "fill-extrusion-base", paint.buildingsBase);

      for (const bucket of BUILDING_OPACITY_BUCKETS) {
        const layerId = `buildings-3d-op-${bucket}`;
        setPaintSafe(layerId, "fill-extrusion-opacity", paint.buildingsBucketOpacity(bucket));
        setPaintSafe(layerId, "fill-extrusion-height", paint.buildingsHeight);
        setPaintSafe(layerId, "fill-extrusion-base", paint.buildingsBase);
      }

      setPaintSafe(
        "buildings-3d-translucent",
        "fill-extrusion-opacity",
        paint.buildingsTranslucentOpacity
      );
      setPaintSafe("buildings-3d-translucent", "fill-extrusion-height", paint.buildingsHeight);
      setPaintSafe("buildings-3d-translucent", "fill-extrusion-base", paint.buildingsBase);

      setPaintSafe("walkways-3d", "fill-extrusion-opacity", paint.walkways3DOpacity);
      setPaintSafe("walkways-3d", "fill-extrusion-height", paint.walkways3DHeight);
      setPaintSafe("walkways-3d", "fill-extrusion-base", paint.walkways3DBase);

      setPaintSafe("trees-3d", "fill-extrusion-opacity", paint.trees3DOpacity);
      setPaintSafe("trees-3d", "fill-extrusion-height", paint.trees3DHeight);
      setPaintSafe("trees-3d", "fill-extrusion-base", paint.trees3DBase);

      setPaintSafe("admin-edges-active", "line-color", focus.edgeActiveColor);
      setPaintSafe("admin-edges-active", "line-width", paint.edgeActiveWidth);
      setPaintSafe(
        "admin-edges-active",
        "line-opacity",
        focus.edgeActiveOpacityOverride ?? paint.edgeActiveOpacity
      );
      setPaintSafe("admin-edges-inactive", "line-color", focus.edgeInactiveColor);
      setPaintSafe("admin-edges-inactive", "line-width", paint.edgeInactiveWidth);
      setPaintSafe(
        "admin-edges-inactive",
        "line-opacity",
        focus.edgeInactiveOpacityOverride ?? paint.edgeInactiveOpacity
      );
      setPaintSafe("admin-edges-auto-closed", "line-color", focus.edgeAutoClosedColor);
      setPaintSafe("admin-edges-auto-closed", "line-width", paint.edgeAutoClosedWidth);
      setPaintSafe(
        "admin-edges-auto-closed",
        "line-opacity",
        focus.edgeAutoClosedOpacityOverride ?? paint.edgeAutoClosedOpacity
      );
      setPaintSafe("admin-arrival-links", "line-color", focus.arrivalLinkColor);
      setPaintSafe("admin-arrival-links", "line-opacity", focus.arrivalLinkOpacity);
      setPaintSafe("admin-draft-path-line", "line-color", focus.draftPathColor);
      setPaintSafe("admin-draft-path-line", "line-opacity", focus.draftPathOpacity);
      setPaintSafe("admin-draft-path-points", "circle-color", focus.draftPathColor);
      setPaintSafe("admin-draft-path-points", "circle-opacity", focus.draftPathOpacity);
      setPaintSafe("admin-draft-path-points", "circle-stroke-opacity", focus.draftPathOpacity);
      setPaintSafe("admin-nodes-circle", "circle-color", focus.nodeFillColor);
      setPaintSafe("admin-nodes-circle", "circle-stroke-color", focus.nodeStrokeColor);
      setPaintSafe("admin-nodes-circle", "circle-opacity", focus.nodeOpacity);
      setPaintSafe("admin-nodes-circle", "circle-stroke-opacity", focus.nodeOpacity);
      setPaintSafe("admin-edges-hitbox", "line-width", paint.edgeHitboxWidth);
    };

    map.on("style.load", () => {
      applyDynamicPaintProperties();
      syncAdminLayerVisibilityRef.current?.();
      syncAdminNodesLayerRef.current?.();
    });

    map.on("load", () => {
      applyDynamicPaintProperties();
      syncAdminLayerVisibilityRef.current?.();
      syncAdminNodesLayerRef.current?.();
      setMapReady(true);
      const c = map.getCenter();
      onMapCenterChangeRef.current?.(c.lat, c.lng);
    });

    map.on("moveend", () => {
      const c = map.getCenter();
      onMapCenterChangeRef.current?.(c.lat, c.lng);
      const b = ((Math.round(map.getBearing()) % 360) + 360) % 360;
      setBearingDeg(b);
    });

    map.on("rotate", () => {
      const b = ((Math.round(map.getBearing()) % 360) + 360) % 360;
      setBearingDeg(b);
    });

    let handledEdgeClickOriginalEvent: Event | null = null;

    const clearNodeHoverFeedback = () => {
      if (hoveredNodeIdRef.current !== null) {
        hoveredNodeIdRef.current = null;
        if (map.getLayer("admin-nodes-hover-halo")) {
          map.setFilter("admin-nodes-hover-halo", ["==", ["get", "id"], -1]);
        }
        setHoveredNodeTooltip(null);
      }
    };

    const queryInteractiveNodeAtPoint = (
      pt: maplibregl.PointLike
    ): { node: MapNode; label: string; canDrag: boolean } | null => {
      if (modeRef.current === "edit_roads" || !visibilityPolicyRef.current.allowRouteNodeClick) return null;
      if (
        (modeRef.current === "customize_3d" && !placingArrivalBuildingRef.current) ||
        isPlacingBlock3DRef.current ||
        editVertices3DRef.current
      ) {
        return null;
      }
      if (!map.getLayer("admin-nodes-hitbox")) return null;
      const hits = map.queryRenderedFeatures(pt, {
        layers: ["admin-nodes-hitbox"],
      });
      for (const feat of hits) {
        if (!feat.properties?.is_interactive) continue;
        const nodeId = Number(feat.properties?.id);
        const node = nodeByIdRef.current.get(nodeId);
        if (!node) continue;
        const canDrag =
          !readOnlyRef.current &&
          !node.is_building &&
          (modeRef.current === "select" || modeRef.current === "add_node") &&
          !isDrawingWalkwayRef.current &&
          !placingArrivalBuildingRef.current;
        return {
          node,
          label: String(feat.properties?.tooltip || `#${node.id}`),
          canDrag,
        };
      }
      return null;
    };

    map.on("mouseenter", "admin-edges-hitbox", () => {
      if (modeRef.current === "edit_roads") return;
      if (!visibilityPolicyRef.current.allowRouteEdgeClick) return;
      if (modeRef.current === "toggle_edge" || modeRef.current === "delete") {
        map.getCanvas().style.cursor = "pointer";
      }
    });

    map.on("mouseenter", "covered-walkway-hitbox", () => {
      if (modeRef.current === "edit_roads") return;
      if (!visibilityPolicyRef.current.allowEditInteractions) return;
      if (routeOnlyModeRef.current) return;
      if (
        !isDrawingWalkwayRef.current &&
        !isPlacingBlock3DRef.current &&
        modeRef.current !== "connect_edge" &&
        modeRef.current !== "delete" &&
        modeRef.current !== "draw_path"
      ) {
        map.getCanvas().style.cursor = "pointer";
      }
    });

    map.on("mouseleave", "covered-walkway-hitbox", () => {
      if (modeRef.current === "edit_roads") return;
      if (!visibilityPolicyRef.current.allowEditInteractions) return;
      if (routeOnlyModeRef.current) return;
      if (isDrawingWalkwayRef.current || modeRef.current === "add_node" || modeRef.current === "draw_path") {
        map.getCanvas().style.cursor = "crosshair";
      } else {
        map.getCanvas().style.cursor = "";
      }
    });

    map.on("click", "covered-walkway-hitbox", (e) => {
      if (modeRef.current === "edit_roads") return;
      if (!visibilityPolicyRef.current.allowEditInteractions) return;
      if (performance.now() < suppressNodeClickUntilRef.current) return;
      if (
        routeOnlyModeRef.current ||
        modeRef.current === "select" ||
        isDrawingWalkwayRef.current ||
        isPlacingBlock3DRef.current ||
        modeRef.current === "connect_edge" ||
        modeRef.current === "delete" ||
        modeRef.current === "draw_path"
      ) {
        return;
      }
      const feat = e.features?.[0];
      const wlId = typeof feat?.properties?.id === "string" ? feat.properties.id : null;
      if (!wlId) return;
      const fullFeat = effectiveDatasetRef.current?.covered_walkway_lines?.features.find(
        (f) => f.properties.id === wlId
      );
      if (!fullFeat) return;
      e.originalEvent.stopPropagation();
      onSelectWalkwayRef.current?.({
        id: fullFeat.properties.id,
        name: fullFeat.properties.name || "ทางเชื่อมมีหลังคา",
        width_m: (fullFeat.properties as { width_m?: number }).width_m ?? 4.5,
        coordinates: fullFeat.geometry.coordinates.map(([lng, lat]) => [
          Number(lng.toFixed(6)),
          Number(lat.toFixed(6)),
        ]),
      });
    });

    map.on("mouseleave", "admin-edges-hitbox", () => {
      if (modeRef.current === "edit_roads") return;
      if (!visibilityPolicyRef.current.allowEditInteractions) return;
      map.getCanvas().style.cursor =
        modeRef.current === "add_node" || modeRef.current === "place_node"
          ? "crosshair"
          : "";
    });

    map.on("click", "admin-edges-hitbox", (e) => {
      if (modeRef.current === "edit_roads") return;
      if (!visibilityPolicyRef.current.allowRouteEdgeClick) return;
      if (performance.now() < suppressNodeClickUntilRef.current) return;
      if (modeRef.current !== "toggle_edge" && modeRef.current !== "delete") {
        return;
      }
      // If an interactive node sits right on top of this edge (and nodes are visible), let the node click own it
      if (queryInteractiveNodeAtPoint(e.point)) {
        return;
      }
      const feat = e.features?.[0];
      const edgeId = Number(feat?.properties?.id);
      const edge = edgesByIdRef.current.get(edgeId);
      if (edge) {
        handledEdgeClickOriginalEvent = e.originalEvent;
        onEdgeClickRef.current(edge);
      }
    });

    // Hover cursor feedback on 3D building/wing layers in customize_3d mode
    // (Clicks are handled centrally in map.on("click") via queryRenderedFeatures so overlapping opacity layers never double-fire)
    for (const bLayer of ADMIN_ALL_BUILDING_LAYER_IDS) {
      map.on("mouseenter", bLayer, () => {
        if (!visibilityPolicyRef.current.allowEditInteractions) return;
        if (routeOnlyModeRef.current) return;
        if (modeRef.current === "customize_3d") {
          map.getCanvas().style.cursor = isPlacingBlock3DRef.current
            ? "crosshair"
            : "pointer";
        }
      });
      map.on("mouseleave", bLayer, () => {
        if (!visibilityPolicyRef.current.allowEditInteractions) return;
        if (routeOnlyModeRef.current) return;
        if (modeRef.current === "customize_3d") {
          map.getCanvas().style.cursor = isPlacingBlock3DRef.current
            ? "crosshair"
            : "";
        }
      });
    }

    for (const layerId of Object.keys(EDITABLE_MAP_ELEMENT_LAYERS)) {
      map.on("mouseenter", layerId, () => {
        if (!visibilityPolicyRef.current.allowEditInteractions) return;
        if (routeOnlyModeRef.current) return;
        if (modeRef.current === "customize_3d") {
          map.getCanvas().style.cursor = isPlacingBlock3DRef.current
            ? "crosshair"
            : "pointer";
        }
      });
      map.on("mouseleave", layerId, () => {
        if (!visibilityPolicyRef.current.allowEditInteractions) return;
        if (routeOnlyModeRef.current) return;
        if (modeRef.current === "customize_3d") {
          map.getCanvas().style.cursor = isPlacingBlock3DRef.current
            ? "crosshair"
            : "";
        }
      });
    }

    // Ghost 3D / Ground Shape Preview (rAF-throttled, zero React state lag) + Select & Place-Node Hover Feedback
    let lastSelectHoverAt = 0;
    let ghostRafId: number | null = null;
    let pendingGhostLat = 0;
    let pendingGhostLng = 0;
    let splitHoverRafId: number | null = null;
    let pendingSplitScreenPt: { x: number; y: number } | null = null;

    const findNearestEdgeAtScreenPoint = (
      screenPt: { x: number; y: number },
      hitRadiusPx = 14
    ): {
      edge: MapEdge;
      fromNode: MapNode;
      toNode: MapNode;
      projLat: number;
      projLng: number;
    } | null => {
      const currentNodes = nodesListRef.current;
      const currentEdges = edgesListRef.current;
      if (!currentEdges.length || !currentNodes.length) return null;

      const byId = new Map<number, MapNode>();
      for (const n of currentNodes) byId.set(n.id, n);

      let bestDistSq = hitRadiusPx * hitRadiusPx;
      let bestMatch: {
        edge: MapEdge;
        fromNode: MapNode;
        toNode: MapNode;
        projLat: number;
        projLng: number;
      } | null = null;

      for (const edge of currentEdges) {
        const a = byId.get(edge.from_node);
        const b = byId.get(edge.to_node);
        if (!a || !b) continue;
        const pA = map.project([a.lng, a.lat]);
        const pB = map.project([b.lng, b.lat]);
        const dx = pB.x - pA.x;
        const dy = pB.y - pA.y;
        const lenSq = dx * dx + dy * dy;
        if (lenSq < 1e-4) continue;

        let t = ((screenPt.x - pA.x) * dx + (screenPt.y - pA.y) * dy) / lenSq;
        if (t < 0 || t > 1) {
          const clampedT = Math.max(0, Math.min(1, t));
          const cx = pA.x + clampedT * dx;
          const cy = pA.y + clampedT * dy;
          const dSq = (screenPt.x - cx) ** 2 + (screenPt.y - cy) ** 2;
          if (dSq > bestDistSq) continue;
          t = clampedT;
        }
        const clampedT = Math.max(0.02, Math.min(0.98, t));
        const px = pA.x + t * dx;
        const py = pA.y + t * dy;
        const distSq = (screenPt.x - px) ** 2 + (screenPt.y - py) ** 2;
        if (distSq <= bestDistSq) {
          bestDistSq = distSq;
          bestMatch = {
            edge,
            fromNode: a,
            toNode: b,
            projLat: Number((a.lat + clampedT * (b.lat - a.lat)).toFixed(7)),
            projLng: Number((a.lng + clampedT * (b.lng - a.lng)).toFixed(7)),
          };
        }
      }
      return bestMatch;
    };

    const clearSplitEdgeHover = () => {
      if (splitHoverRafId !== null) {
        cancelAnimationFrame(splitHoverRafId);
        splitHoverRafId = null;
      }
      pendingSplitScreenPt = null;
      const hoverSrc = map.getSource("adminSplitEdgeHover") as
        | maplibregl.GeoJSONSource
        | undefined;
      hoverSrc?.setData(EMPTY_FC);
    };

    const flushSplitEdgeHover = () => {
      splitHoverRafId = null;
      if (modeRef.current !== "place_node" || readOnlyRef.current || !pendingSplitScreenPt) {
        clearSplitEdgeHover();
        return;
      }
      const hoverSrc = map.getSource("adminSplitEdgeHover") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!hoverSrc) return;

      const hit = findNearestEdgeAtScreenPoint(
        pendingSplitScreenPt,
        getRouteOnlyEdgeHitRadiusPx(routeOnlyModeRef.current)
      );
      if (!hit) {
        hoverSrc.setData(EMPTY_FC);
        map.getCanvas().style.cursor = "crosshair";
        return;
      }

      map.getCanvas().style.cursor = "pointer";
      hoverSrc.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { id: hit.edge.id },
            geometry: {
              type: "LineString",
              coordinates: [
                [hit.fromNode.lng, hit.fromNode.lat],
                [hit.toNode.lng, hit.toNode.lat],
              ],
            },
          },
          {
            type: "Feature",
            properties: { id: hit.edge.id },
            geometry: {
              type: "Point",
              coordinates: [hit.projLng, hit.projLat],
            },
          },
        ],
      });
    };

    const flushGhostPreview = () => {
      ghostRafId = null;
      const isPlacementMode =
        isPlacingBlock3DRef.current &&
        (modeRef.current === "customize_3d" || modeRef.current === "select");
      if (!isPlacementMode) return;
      const ghostSrc = map.getSource("admin-cursor-ghost-source") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!ghostSrc) return;
      ghostSrc.setData(
        buildCursorGhostFeatures(
          pendingGhostLat,
          pendingGhostLng,
          ghostBlockTemplateRef.current
        )
      );
    };

    const clearGhostPreview = () => {
      if (ghostRafId !== null) {
        cancelAnimationFrame(ghostRafId);
        ghostRafId = null;
      }
      const ghostSrc = map.getSource("admin-cursor-ghost-source") as
        | maplibregl.GeoJSONSource
        | undefined;
      ghostSrc?.setData(EMPTY_FC);
    };

    map.on("mousemove", (e) => {
      if (modeRef.current === "edit_roads" || !visibilityPolicyRef.current.allowEditInteractions) {
        clearNodeHoverFeedback();
        clearSplitEdgeHover();
        return;
      }

      const isPlacementMode =
        isPlacingBlock3DRef.current &&
        (modeRef.current === "customize_3d" || modeRef.current === "select");

      if (isPlacementMode) {
        clearNodeHoverFeedback();
        pendingGhostLat = e.lngLat.lat;
        pendingGhostLng = e.lngLat.lng;
        if (ghostRafId === null) {
          ghostRafId = requestAnimationFrame(flushGhostPreview);
        }
        return;
      }

      // GPU Node Hover Highlight + Lightweight Tooltip (throttled ~40ms, zero DOM markers)
      const now = performance.now();
      if (now - lastSelectHoverAt >= 40) {
        const nodeHit = queryInteractiveNodeAtPoint(e.point);
        if (nodeHit) {
          lastSelectHoverAt = now;
          clearSplitEdgeHover();
          if (hoveredNodeIdRef.current !== nodeHit.node.id) {
            hoveredNodeIdRef.current = nodeHit.node.id;
            if (map.getLayer("admin-nodes-hover-halo")) {
              map.setFilter("admin-nodes-hover-halo", [
                "==",
                ["get", "id"],
                nodeHit.node.id,
              ]);
            }
          }
          setHoveredNodeTooltip({
            id: nodeHit.node.id,
            label: nodeHit.label,
            x: e.point.x,
            y: e.point.y,
          });
          map.getCanvas().style.cursor = nodeHit.canDrag ? "grab" : "pointer";
          return;
        }
        clearNodeHoverFeedback();
      }

      if (modeRef.current === "place_node" && !readOnlyRef.current) {
        pendingSplitScreenPt = { x: e.point.x, y: e.point.y };
        if (splitHoverRafId === null) {
          splitHoverRafId = requestAnimationFrame(flushSplitEdgeHover);
        }
        return;
      }

      if (modeRef.current === "select" && !isDrawingWalkwayRef.current) {
        if (now - lastSelectHoverAt >= 60) {
          lastSelectHoverAt = now;
          const hoverLayers = getSelectHoverQueryLayers(
            routeOnlyModeRef.current,
            ADMIN_ALL_BUILDING_LAYER_IDS
          );
          const anyHit = map.queryRenderedFeatures(e.point, {
            layers: hoverLayers,
          });
          const hasRouteOnlyEdgeFallback =
            routeOnlyModeRef.current &&
            anyHit.length === 0 &&
            findNearestEdgeAtScreenPoint(
              { x: e.point.x, y: e.point.y },
              getRouteOnlyEdgeHitRadiusPx(true)
            ) !== null;
          map.getCanvas().style.cursor =
            anyHit.length > 0 || hasRouteOnlyEdgeFallback ? "pointer" : "";
        }
        return;
      }

      if (
        routeOnlyModeRef.current &&
        (modeRef.current === "delete" || modeRef.current === "toggle_edge")
      ) {
        if (now - lastSelectHoverAt >= 60) {
          lastSelectHoverAt = now;
          const nearEdge = findNearestEdgeAtScreenPoint(
            { x: e.point.x, y: e.point.y },
            getRouteOnlyEdgeHitRadiusPx(true)
          );
          map.getCanvas().style.cursor = nearEdge ? "pointer" : "";
        }
        return;
      }
    });

    const canvasEl = map.getCanvas();
    const handleCanvasMouseLeave = () => {
      clearNodeHoverFeedback();
      if (isPlacingBlock3DRef.current) {
        clearGhostPreview();
      }
      if (modeRef.current === "place_node") {
        clearSplitEdgeHover();
      }
    };
    canvasEl.addEventListener("mouseleave", handleCanvasMouseLeave);

    // Right-click cancels Placement Mode immediately (ignored in Viewer & Route-Only mode)
    map.on("contextmenu", (e) => {
      if (!visibilityPolicyRef.current.allowEditInteractions) return;
      if (routeOnlyModeRef.current) return;
      if (
        (modeRef.current === "customize_3d" || modeRef.current === "select") &&
        isPlacingBlock3DRef.current
      ) {
        e.preventDefault();
        clearGhostPreview();
        onCancelPlacement3DRef.current?.();
      }
    });

    map.on("click", (e) => {
      if (modeRef.current === "edit_roads") {
        if (roadRef.current) handleRoadClick(map, e, roadRef.current);
        return;
      }
      if (!visibilityPolicyRef.current.allowEditInteractions) return;
      if (performance.now() < suppressNodeClickUntilRef.current) return;

      if (isDrawingWalkwayRef.current) {
        onWalkwayDrawClickRef.current?.(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      if (splitTrackIdRef.current !== null) {
        onSplitTrackClickRef.current?.(
          splitTrackIdRef.current,
          e.lngLat.lat,
          e.lngLat.lng
        );
        return;
      }

      // Placement Mode Click (works in unified Select & 3D modes; passes shiftKey for continuous placement)
      if (
        isPlacingBlock3DRef.current &&
        (modeRef.current === "customize_3d" || modeRef.current === "select")
      ) {
        onMapClickRef.current(e.lngLat.lat, e.lngLat.lng, {
          shiftKey: Boolean(e.originalEvent?.shiftKey),
        });
        return;
      }

      // Priority 1: GPU WebGL Node Click (strictly gated by allowRouteNodeClick so hidden nodes can NEVER be clicked or deleted!)
      const clickedNodeHit = queryInteractiveNodeAtPoint(e.point);
      if (clickedNodeHit) {
        onNodeClickRef.current(clickedNodeHit.node);
        return;
      }

      // === SINGLE-POINT PLACEMENT MODE (Priority 1: Node Marker above canvas; Priority 2: Split Blue Edge; Priority 3: Empty Space Picker) ===
      if (modeRef.current === "place_node" && !readOnlyRef.current) {
        const edgeHit = findNearestEdgeAtScreenPoint(
          { x: e.point.x, y: e.point.y },
          getRouteOnlyEdgeHitRadiusPx(routeOnlyModeRef.current)
        );
        if (edgeHit) {
          clearSplitEdgeHover();
          onSplitEdgeClickRef.current?.(
            edgeHit.edge,
            edgeHit.projLat,
            edgeHit.projLng
          );
          return;
        }
        onPlaceNodeEmptyClickRef.current?.(
          Number(e.lngLat.lat.toFixed(7)),
          Number(e.lngLat.lng.toFixed(7)),
          { x: e.point.x, y: e.point.y }
        );
        return;
      }

      // === ROUTE-ONLY BOOSTED HIT-RADIUS FALLBACK FOR DELETE / TOGGLE_EDGE ===
      if (
        routeOnlyModeRef.current &&
        (modeRef.current === "delete" || modeRef.current === "toggle_edge")
      ) {
        if (e.originalEvent === handledEdgeClickOriginalEvent) return;
        const nearEdge = findNearestEdgeAtScreenPoint(
          { x: e.point.x, y: e.point.y },
          getRouteOnlyEdgeHitRadiusPx(true)
        );
        if (nearEdge) {
          onEdgeClickRef.current(nearEdge.edge);
        }
        return;
      }

      // === UNIVERSAL SELECT / EDIT MODE (Strict 6-Level Hit-Testing Priority) ===
      // (Priority 1: Vertex/Transform Handles & Priority 2: Map Nodes are HTML Markers above canvas)
      if (modeRef.current === "select") {
        if (performance.now() < suppressEmptyClickUntilRef.current) return;
        const clickPolicy = getSelectClickTargetPolicy(routeOnlyModeRef.current);
        if (!clickPolicy.allow3DBuildings) {
          const edgeHits = map.queryRenderedFeatures(e.point, {
            layers: ["admin-edges-hitbox"],
          });
          if (edgeHits.length > 0) {
            const edgeId = Number(edgeHits[0].properties?.id);
            const edge = edgesByIdRef.current.get(edgeId);
            if (edge) {
              onEdgeClickRef.current(edge);
              return;
            }
          }
          const nearEdge = findNearestEdgeAtScreenPoint(
            { x: e.point.x, y: e.point.y },
            getRouteOnlyEdgeHitRadiusPx(true)
          );
          if (nearEdge) {
            onEdgeClickRef.current(nearEdge.edge);
          }
          return;
        }
        const extractElementFromFeature = (
          feat: maplibregl.MapGeoJSONFeature,
          kind: CustomMapElement["kind"]
        ): CustomMapElement | null => {
          const id =
            typeof feat.properties?.id === "string"
              ? feat.properties.id
              : `${kind}-${Date.now()}`;
          const name =
            typeof feat.properties?.name === "string"
              ? feat.properties.name
              : kind === "parking"
                ? "ลานจอดรถ"
                : kind === "water"
                  ? "สระน้ำ"
                  : kind === "green"
                    ? "สนามหญ้า"
                    : kind === "tree"
                      ? "ต้นไม้"
                      : kind === "walkway"
                        ? "ทางเชื่อมมีหลังคา"
                        : "ป้ายข้อความ";
          if (feat.geometry.type === "Point") {
            const [pLng, pLat] = feat.geometry.coordinates as [number, number];
            return {
              id,
              kind,
              name,
              center_lat: Number(pLat.toFixed(6)),
              center_lng: Number(pLng.toFixed(6)),
            };
          }
          if (feat.geometry.type === "Polygon") {
            const rawRing = (feat.geometry.coordinates[0] || []) as [number, number][];
            const openRing =
              rawRing.length > 3 &&
                rawRing[0][0] === rawRing[rawRing.length - 1][0] &&
                rawRing[0][1] === rawRing[rawRing.length - 1][1]
                ? rawRing.slice(0, -1)
                : rawRing;
            if (openRing.length < 3) return null;
            let sumLng = 0;
            let sumLat = 0;
            for (const [x, y] of openRing) {
              sumLng += x;
              sumLat += y;
            }
            const cLng = Number((sumLng / openRing.length).toFixed(6));
            const cLat = Number((sumLat / openRing.length).toFixed(6));
            return {
              id,
              kind,
              name,
              center_lat: cLat,
              center_lng: cLng,
              height:
                typeof feat.properties?.height === "number"
                  ? feat.properties.height
                  : kind === "tree"
                    ? 6.5
                    : kind === "walkway"
                      ? 4.0
                      : undefined,
              base_height:
                typeof feat.properties?.base_height === "number"
                  ? feat.properties.base_height
                  : kind === "tree"
                    ? 2
                    : kind === "walkway"
                      ? 2.6
                      : undefined,
              radius_m: kind === "tree" ? 3.5 : undefined,
              color:
                typeof feat.properties?.color === "string"
                  ? feat.properties.color
                  : undefined,
              polygon_ring:
                kind === "tree"
                  ? undefined
                  : openRing.map(([x, y]) => [
                    Number(x.toFixed(6)),
                    Number(y.toFixed(6)),
                  ]),
            };
          }
          return null;
        };

        const selectElementHit = (
          feat: maplibregl.MapGeoJSONFeature,
          kind: CustomMapElement["kind"]
        ) => {
          const shiftKey = Boolean(e.originalEvent?.shiftKey);
          const fid = typeof feat.properties?.id === "string" ? feat.properties.id : "";
          if (fid.startsWith("el-") || fid.startsWith("custom-el-")) {
            onSelectElementRef.current?.(fid, { shiftKey });
            return true;
          }
          const savedElement = overrides3DRef.current?.custom_elements?.find(
            (element) => element.id === fid
          );
          if (savedElement) {
            onSelectElementRef.current?.(savedElement.id, { shiftKey });
            return true;
          }
          const promoted = extractElementFromFeature(feat, kind);
          if (promoted) {
            onSelectBaseElementRef.current?.(promoted, { shiftKey });
            return true;
          }
          return false;
        };

        // Priority 3: Trees, Decorative Point Labels & 3D Raised Orange Canopy Blocks (walkways-3d)
        const p3Hits = map.queryRenderedFeatures(e.point, {
          layers: ["trees-3d", "admin-entrances-labels", "walkways-3d"],
        });
        if (p3Hits.length > 0) {
          const top = p3Hits[0];
          const kind: CustomMapElement["kind"] =
            top.layer.id === "trees-3d"
              ? "tree"
              : top.layer.id === "walkways-3d"
                ? "walkway"
                : "label";
          if (selectElementHit(top, kind)) return;
        }

        // Priority 4: Orange Walkways & Blue Edges
        const wlHits = map.queryRenderedFeatures(e.point, {
          layers: ["covered-walkway-hitbox"],
        });
        if (wlHits.length > 0) {
          const wlId =
            typeof wlHits[0].properties?.id === "string"
              ? wlHits[0].properties.id
              : null;
          if (wlId) {
            const fullFeat =
              effectiveDatasetRef.current?.covered_walkway_lines?.features.find(
                (f) => f.properties.id === wlId
              );
            if (fullFeat) {
              onSelectWalkwayRef.current?.({
                id: fullFeat.properties.id,
                name: fullFeat.properties.name || "ทางเชื่อมมีหลังคา",
                width_m:
                  (fullFeat.properties as { width_m?: number }).width_m ?? 4.5,
                coordinates: fullFeat.geometry.coordinates.map(([lng, lat]) => [
                  Number(lng.toFixed(6)),
                  Number(lat.toFixed(6)),
                ]),
              });
              return;
            }
          }
        }

        const edgeHits = map.queryRenderedFeatures(e.point, {
          layers: ["admin-edges-hitbox"],
        });
        if (edgeHits.length > 0) {
          const edgeId = Number(edgeHits[0].properties?.id);
          const edge = edgesByIdRef.current.get(edgeId);
          if (edge) {
            onEdgeClickRef.current(edge);
            return;
          }
        }

        // Priority 5: 3D Buildings
        const bldgHits = map.queryRenderedFeatures(e.point, {
          layers: ADMIN_ALL_BUILDING_LAYER_IDS,
        });
        if (bldgHits.length > 0) {
          const feat = bldgHits[0];
          const bId = feat.properties?.id ? String(feat.properties.id) : null;
          if (bId) {
            const fullProps =
              buildingPropsByIdRef.current.get(bId) ||
              (feat.properties as unknown as Building3DProps);
            onSelectBuilding3DRef.current?.(fullProps, {
              shiftKey: Boolean(e.originalEvent?.shiftKey),
            });
            return;
          }
        }

        // Priority 6: Zones (Parking, Water, Grass)
        const zoneHits = map.queryRenderedFeatures(e.point, {
          layers: ["parking-fill", "water-fill", "greens-fill"],
        });
        if (zoneHits.length > 0) {
          const top = zoneHits[0];
          const kind: CustomMapElement["kind"] =
            top.layer.id === "parking-fill"
              ? "parking"
              : top.layer.id === "water-fill"
                ? "water"
                : "green";
          if (selectElementHit(top, kind)) return;
        }

        // Empty ground click -> deselect everything cleanly (ignore right after handle drag, during vertex edit, or while holding Shift for multi-select)
        if (
          !editVertices3DRef.current &&
          !e.originalEvent?.shiftKey &&
          performance.now() >= suppressEmptyClickUntilRef.current
        ) {
          onDeselectAllRef.current?.();
        }
        return;
      }

      // If user clicked an orange walkway hitbox in non-select mode, let the hitbox handler own it (unless Route-Only Mode is active)
      if (
        !routeOnlyModeRef.current &&
        !isPlacingBlock3DRef.current &&
        modeRef.current !== "connect_edge" &&
        modeRef.current !== "delete" &&
        modeRef.current !== "draw_path"
      ) {
        const wlHits = map.queryRenderedFeatures(e.point, {
          layers: ["covered-walkway-hitbox"],
        });
        if (wlHits.length > 0) return;
      }
      if (placingArrivalBuildingRef.current && !readOnlyRef.current) {
        onMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      if (modeRef.current === "add_node" || modeRef.current === "draw_path") {
        onMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      if (modeRef.current === "customize_3d") {
        if (isPlacingBlock3DRef.current) {
          onMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
          return;
        }
        const buildingHits = map.queryRenderedFeatures(e.point, {
          layers: ADMIN_ALL_BUILDING_LAYER_IDS,
        });
        if (buildingHits.length > 0) {
          if (performance.now() >= suppressEmptyClickUntilRef.current) {
            const feat = buildingHits[0];
            const bId = feat.properties?.id ? String(feat.properties.id) : null;
            if (bId) {
              const fullProps =
                buildingPropsByIdRef.current.get(bId) ||
                (feat.properties as unknown as Building3DProps);
              onSelectBuilding3DRef.current?.(fullProps, {
                shiftKey: Boolean(e.originalEvent?.shiftKey),
              });
            }
          }
          return;
        }

        // Check if admin clicked directly on a custom or base campus element
        const elementHits = map.queryRenderedFeatures(e.point, {
          layers: [
            "walkways-3d",
            ...Object.keys(EDITABLE_MAP_ELEMENT_LAYERS),
            "admin-entrances-labels",
          ],
        });
        const elementHit = elementHits[0];
        if (elementHit) {
          const shiftKey = Boolean(e.originalEvent?.shiftKey);
          const id = String(elementHit.properties?.id ?? "");
          if (id.startsWith("el-") || id.startsWith("custom-el-")) {
            onSelectElementRef.current?.(id, { shiftKey });
            return;
          }
          const savedElement = overrides3DRef.current?.custom_elements?.find(
            (element) => element.id === id
          );
          if (savedElement) {
            onSelectElementRef.current?.(savedElement.id, { shiftKey });
            return;
          }
          const kind =
            EDITABLE_MAP_ELEMENT_LAYERS[elementHit.layer.id] ||
            (elementHit.layer.id === "walkways-3d" ? "walkway" : undefined);
          if (id && kind) {
            let polygonRing: [number, number][] | undefined;
            if (elementHit.geometry.type === "Polygon") {
              const ring = elementHit.geometry.coordinates[0];
              if (ring && ring.length >= 4) {
                polygonRing = ring
                  .slice(0, -1)
                  .map(
                    (position) =>
                      [Number(position[0]), Number(position[1])] as [
                        number,
                        number,
                      ]
                  );
              }
            }
            const center = polygonRing?.length
              ? ringCentroid(polygonRing)
              : { lat: e.lngLat.lat, lng: e.lngLat.lng };
            const properties = elementHit.properties ?? {};
            onSelectBaseElementRef.current?.(
              {
                id,
                kind,
                name: String(properties.name ?? kind),
                center_lat: center.lat,
                center_lng: center.lng,
                ...(polygonRing ? { polygon_ring: polygonRing } : {}),
                ...(kind === "tree"
                  ? {
                    height: Number(properties.height ?? 6.5),
                    base_height: Number(properties.base_height ?? 2),
                    color: String(properties.color ?? "#4D9A3D"),
                  }
                  : {}),
              },
              { shiftKey }
            );
            return;
          }
        }
        if (
          !editVertices3DRef.current &&
          !e.originalEvent?.shiftKey &&
          performance.now() >= suppressEmptyClickUntilRef.current
        ) {
          onMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
        }
      }
    });

    // Double-click grouped 3D block -> enter Child Drill-Down; double-click area element -> Polygon Vertex Edit
    map.on("dblclick", (e) => {
      if (modeRef.current === "edit_roads") {
        // Cancel MapLibre's zoom for this gesture without changing its persisted state.
        e.preventDefault();
        if (roadRef.current?.effectiveTool === "draw") {
          roadRef.current.finish();
        }
        return;
      }
      if (!visibilityPolicyRef.current.allowEditInteractions) return;
      if (readOnlyRef.current) return;
      if (!getSelectClickTargetPolicy(routeOnlyModeRef.current).allowDoubleClick3D) {
        return;
      }
      const m = modeRef.current;
      if (m !== "select" && m !== "customize_3d") return;
      if (isDrawingWalkwayRef.current || isPlacingBlock3DRef.current) return;

      const bldgHits = map.queryRenderedFeatures(e.point, {
        layers: ADMIN_ALL_BUILDING_LAYER_IDS,
      });
      if (bldgHits.length > 0) {
        const bId = bldgHits[0].properties?.id
          ? String(bldgHits[0].properties.id)
          : null;
        if (bId) {
          const fullProps =
            buildingPropsByIdRef.current.get(bId) ||
            (bldgHits[0].properties as unknown as Building3DProps);
          if (fullProps?.group_id) {
            e.preventDefault();
            onDoubleClickGroupMemberRef.current?.(fullProps);
            return;
          }
        }
      }

      const elementHits = map.queryRenderedFeatures(e.point, {
        layers: [
          "walkways-3d",
          ...Object.keys(EDITABLE_MAP_ELEMENT_LAYERS),
        ],
      });
      if (elementHits.length > 0) {
        e.preventDefault();
        onDoubleClickElementRef.current?.();
      }
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => map.resize());
    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      if (ghostRafId !== null) {
        cancelAnimationFrame(ghostRafId);
        ghostRafId = null;
      }
      canvasEl.removeEventListener("mouseleave", handleCanvasMouseLeave);
      resizeObserver.disconnect();
      for (const m of handleMarkersRef.current) m.remove();
      handleMarkersRef.current = [];
      for (const m of groupTransformMarkersRef.current) m.remove();
      groupTransformMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [dataset]);

  // Sync Satellite Underlay, Live 3D Building Opacity & View-Only Route-Only X-Ray Paint
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const paint = getObstacleXRayPaintConfig(routeOnlyMode, {
      showSatelliteUnderlay,
      mode,
      buildingOpacity,
    });

    const setPaintSafe = (
      layerId: string,
      prop: Parameters<maplibregl.Map["setPaintProperty"]>[1],
      value: unknown
    ) => {
      if (map.getLayer(layerId)) {
        map.setPaintProperty(
          layerId,
          prop,
          value as Parameters<maplibregl.Map["setPaintProperty"]>[2]
        );
      }
    };

    const focus = getWalkwayOverlayFocusConfig(mode);
    const roadPaint = getRoadCasingPaint(mode === "edit_roads", {
      showSatelliteUnderlay,
      routeOnlyMode,
    });

    setPaintSafe("satellite-underlay", "raster-opacity", paint.satelliteUnderlayOpacity);
    setPaintSafe("campus-ground", "fill-opacity", paint.campusGroundOpacity);
    setPaintSafe("greens-fill", "fill-opacity", paint.greensFillOpacity);
    setPaintSafe("greens-outline", "line-opacity", paint.greensOutlineOpacity);
    setPaintSafe("water-fill", "fill-opacity", paint.waterFillOpacity);
    setPaintSafe("water-outline", "line-opacity", paint.waterOutlineOpacity);
    setPaintSafe("parking-fill", "fill-opacity", paint.parkingFillOpacity);
    setPaintSafe("parking-outline", "line-opacity", paint.parkingOutlineOpacity);
    setPaintSafe("walkways-fill", "fill-opacity", paint.walkwaysFillOpacity);
    setPaintSafe("covered-walkway-guide", "line-opacity", paint.coveredWalkwayGuideOpacity);
    for (const id of ["roads-external-casing", "roads-internal-casing"]) {
      setPaintSafe(id, "line-color", roadPaint.casingColor);
      setPaintSafe(id, "line-opacity", roadPaint.casingOpacity);
    }
    for (const id of ["roads-external-fill", "roads-internal-fill"]) {
      setPaintSafe(id, "line-opacity", roadPaint.fillOpacity);
    }
    setPaintSafe("buildings-outline", "line-opacity", paint.buildingsOutlineOpacity);

    setPaintSafe("buildings-3d-solid", "fill-extrusion-opacity", paint.buildingsSolidOpacity);
    setPaintSafe("buildings-3d-solid", "fill-extrusion-height", paint.buildingsHeight);
    setPaintSafe("buildings-3d-solid", "fill-extrusion-base", paint.buildingsBase);

    for (const bucket of BUILDING_OPACITY_BUCKETS) {
      const layerId = `buildings-3d-op-${bucket}`;
      setPaintSafe(layerId, "fill-extrusion-opacity", paint.buildingsBucketOpacity(bucket));
      setPaintSafe(layerId, "fill-extrusion-height", paint.buildingsHeight);
      setPaintSafe(layerId, "fill-extrusion-base", paint.buildingsBase);
    }

    setPaintSafe(
      "buildings-3d-translucent",
      "fill-extrusion-opacity",
      paint.buildingsTranslucentOpacity
    );
    setPaintSafe("buildings-3d-translucent", "fill-extrusion-height", paint.buildingsHeight);
    setPaintSafe("buildings-3d-translucent", "fill-extrusion-base", paint.buildingsBase);

    setPaintSafe("walkways-3d", "fill-extrusion-opacity", paint.walkways3DOpacity);
    setPaintSafe("walkways-3d", "fill-extrusion-height", paint.walkways3DHeight);
    setPaintSafe("walkways-3d", "fill-extrusion-base", paint.walkways3DBase);

    setPaintSafe("trees-3d", "fill-extrusion-opacity", paint.trees3DOpacity);
    setPaintSafe("trees-3d", "fill-extrusion-height", paint.trees3DHeight);
    setPaintSafe("trees-3d", "fill-extrusion-base", paint.trees3DBase);

    setPaintSafe("admin-edges-active", "line-color", focus.edgeActiveColor);
    setPaintSafe("admin-edges-active", "line-width", paint.edgeActiveWidth);
    setPaintSafe(
      "admin-edges-active",
      "line-opacity",
      focus.edgeActiveOpacityOverride ?? paint.edgeActiveOpacity
    );
    setPaintSafe("admin-edges-inactive", "line-color", focus.edgeInactiveColor);
    setPaintSafe("admin-edges-inactive", "line-width", paint.edgeInactiveWidth);
    setPaintSafe(
      "admin-edges-inactive",
      "line-opacity",
      focus.edgeInactiveOpacityOverride ?? paint.edgeInactiveOpacity
    );
    setPaintSafe("admin-edges-auto-closed", "line-color", focus.edgeAutoClosedColor);
    setPaintSafe("admin-edges-auto-closed", "line-width", paint.edgeAutoClosedWidth);
    setPaintSafe(
      "admin-edges-auto-closed",
      "line-opacity",
      focus.edgeAutoClosedOpacityOverride ?? paint.edgeAutoClosedOpacity
    );
    setPaintSafe("admin-arrival-links", "line-color", focus.arrivalLinkColor);
    setPaintSafe("admin-arrival-links", "line-opacity", focus.arrivalLinkOpacity);
    const draftPathOpacity = isSelectOverride ? 0.42 : focus.draftPathOpacity;
    setPaintSafe("admin-draft-path-line", "line-color", focus.draftPathColor);
    setPaintSafe("admin-draft-path-line", "line-opacity", draftPathOpacity);
    setPaintSafe("admin-draft-path-points", "circle-color", focus.draftPathColor);
    setPaintSafe("admin-draft-path-points", "circle-opacity", draftPathOpacity);
    setPaintSafe("admin-draft-path-points", "circle-stroke-opacity", draftPathOpacity);
    setPaintSafe("admin-nodes-circle", "circle-color", focus.nodeFillColor);
    setPaintSafe("admin-nodes-circle", "circle-stroke-color", focus.nodeStrokeColor);
    setPaintSafe("admin-nodes-circle", "circle-opacity", focus.nodeOpacity);
    setPaintSafe("admin-nodes-circle", "circle-stroke-opacity", focus.nodeOpacity);
    setPaintSafe("admin-edges-hitbox", "line-width", paint.edgeHitboxWidth);
  }, [mode, isSelectOverride, showSatelliteUnderlay, buildingOpacity, routeOnlyMode, mapReady]);

  // Desktop 360° Orbit Mode (Left-click drag when orbitMode is ON, or Middle-click / Shift+Left drag anytime) + Q/E keys
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const canvas = map.getCanvas();

    if (orbitMode) {
      map.dragPan.disable();
      canvas.style.cursor = "grab";
    } else {
      map.dragPan.enable();
      if (
        !((mode === "customize_3d" || mode === "select") && isPlacingBlock3D) &&
        mode !== "add_node" &&
        mode !== "draw_path"
      ) {
        canvas.style.cursor = "";
      }
    }

    let pendingShiftOrbit = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    const SHIFT_ORBIT_DRAG_THRESHOLD_PX = 5;

    const onPointerDown = (e: PointerEvent) => {
      const isLeftOrbit = orbitMode && e.button === 0;
      const isMiddleOrbit = e.button === 1;
      const isShiftLeft =
        e.button === 0 && e.shiftKey && !orbitMode && !isPlacingBlock3DRef.current;

      if (!isLeftOrbit && !isMiddleOrbit && !isShiftLeft) return;

      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;

      // For Shift + Left click, wait for >= 5px drag before engaging camera orbit so Shift+Click cleanly multi-selects!
      if (isShiftLeft) {
        pendingShiftOrbit = true;
        dragging = false;
        return;
      }

      dragging = true;
      pendingShiftOrbit = false;
      map.stop();
      map.dragPan.disable();
      canvas.style.cursor = "grabbing";
      e.preventDefault();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (pendingShiftOrbit) {
        const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
        if (dist < SHIFT_ORBIT_DRAG_THRESHOLD_PX) return;
        pendingShiftOrbit = false;
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        map.stop();
        map.dragPan.disable();
        canvas.style.cursor = "grabbing";
      }
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const nextBearing = map.getBearing() + dx * 0.45;
      const nextPitch = Math.max(0, Math.min(75, map.getPitch() - dy * 0.35));
      map.jumpTo({ bearing: nextBearing, pitch: nextPitch });
    };

    const onPointerUp = () => {
      pendingShiftOrbit = false;
      if (!dragging) return;
      dragging = false;
      suppressEmptyClickUntilRef.current = performance.now() + 180;
      if (!orbitMode) {
        map.dragPan.enable();
        canvas.style.cursor = "";
      } else {
        canvas.style.cursor = "grab";
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "q" || e.key === "Q") {
        map.stop();
        map.easeTo({ bearing: map.getBearing() - 30, duration: 280, essential: true });
      } else if (e.key === "e" || e.key === "E") {
        map.stop();
        map.easeTo({ bearing: map.getBearing() + 30, duration: 280, essential: true });
      }
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      map.dragPan.enable();
    };
  }, [orbitMode, mode, isPlacingBlock3D, mapReady]);

  const handleStepRotate = useCallback((deltaDeg: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.stop();
    map.easeTo({
      bearing: map.getBearing() + deltaDeg,
      duration: 320,
      essential: true,
    });
  }, []);

  // Clear Ghost Preview & sync cursor whenever Placement Mode, tool, or editor mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const isPlacementActive =
      isPlacingBlock3D && (mode === "customize_3d" || mode === "select");
    const activeRoadTool = roadStudio?.effectiveTool ?? roadStudio?.tool;
    const canvas = map.getCanvas();
    if (
      isPlacementActive ||
      mode === "add_node" ||
      mode === "draw_path" ||
      activeRoadTool === "draw" ||
      activeRoadTool === "connect" ||
      activeRoadTool === "place_point"
    ) {
      canvas.style.cursor = "crosshair";
    } else {
      canvas.style.cursor = "";
    }

    if (!isPlacementActive) {
      const ghostSrc = map.getSource("admin-cursor-ghost-source") as
        | maplibregl.GeoJSONSource
        | undefined;
      ghostSrc?.setData(EMPTY_FC);
    }
  }, [
    mode,
    isPlacingBlock3D,
    ghostBlockTemplate?.tool,
    mapReady,
    roadStudio?.tool,
    roadStudio?.effectiveTool,
  ]);

  // Compute exact 3D transform handle coordinates from the latest block geometry (both rectangle & custom polygon_ring)
  const computeBuildingHandleLayout = useCallback((bldg: Building3DOverride) => {
    const angleDeg = Number.isFinite(bldg.angle_deg) ? bldg.angle_deg : -24;
    const hasCustomRing =
      Array.isArray(bldg.polygon_ring) && bldg.polygon_ring.length >= 3;

    if (hasCustomRing) {
      const ring = bldg.polygon_ring!;
      const centroid = ringCentroid(ring);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [vLng, vLat] of ring) {
        const { lx, ly } = lngLatToLocalMeters(
          centroid.lat,
          centroid.lng,
          angleDeg,
          vLng,
          vLat
        );
        if (lx < minX) minX = lx;
        if (lx > maxX) maxX = lx;
        if (ly < minY) minY = ly;
        if (ly > maxY) maxY = ly;
      }
      const midX = (minX + maxX) * 0.5;
      const midY = (minY + maxY) * 0.5;
      const widthM = Math.max(2, maxX - minX);
      const depthM = Math.max(2, maxY - minY);
      const [boxCenterLng, boxCenterLat] = localOffsetToLngLat(
        centroid.lat,
        centroid.lng,
        angleDeg,
        midX,
        midY
      );
      const hw = widthM / 2;
      const hd = depthM / 2;
      const pCenter: [number, number] = [centroid.lng, centroid.lat];
      const pRight = localOffsetToLngLat(boxCenterLat, boxCenterLng, angleDeg, hw, 0);
      const pLeft = localOffsetToLngLat(boxCenterLat, boxCenterLng, angleDeg, -hw, 0);
      const pFront = localOffsetToLngLat(boxCenterLat, boxCenterLng, angleDeg, 0, hd);
      const pBack = localOffsetToLngLat(boxCenterLat, boxCenterLng, angleDeg, 0, -hd);
      const pRotate = localOffsetToLngLat(boxCenterLat, boxCenterLng, angleDeg, 0, hd + 8);
      return {
        boxCenterLat,
        boxCenterLng,
        widthM,
        depthM,
        angleDeg,
        pCenter,
        pRight,
        pLeft,
        pFront,
        pBack,
        pRotate,
      };
    }

    const centerLat = Number.isFinite(bldg.center_lat) ? bldg.center_lat : 17.1633;
    const centerLng = Number.isFinite(bldg.center_lng) ? bldg.center_lng : 104.1581;
    const widthM = Number.isFinite(bldg.width_m) && bldg.width_m > 0 ? bldg.width_m : 24;
    const depthM = Number.isFinite(bldg.depth_m) && bldg.depth_m > 0 ? bldg.depth_m : 16;
    const hw = widthM / 2;
    const hd = depthM / 2;

    const pCenter: [number, number] = [centerLng, centerLat];
    const pRight = localOffsetToLngLat(centerLat, centerLng, angleDeg, hw, 0);
    const pLeft = localOffsetToLngLat(centerLat, centerLng, angleDeg, -hw, 0);
    const pFront = localOffsetToLngLat(centerLat, centerLng, angleDeg, 0, hd);
    const pBack = localOffsetToLngLat(centerLat, centerLng, angleDeg, 0, -hd);
    const pRotate = localOffsetToLngLat(centerLat, centerLng, angleDeg, 0, hd + 8);

    return {
      boxCenterLat: centerLat,
      boxCenterLng: centerLng,
      widthM,
      depthM,
      angleDeg,
      pCenter,
      pRight,
      pLeft,
      pFront,
      pBack,
      pRotate,
    };
  }, []);

  const syncBuildingHandlesAndGuides = useCallback(
    (map: maplibregl.Map, bldg: Building3DOverride) => {
      const layout = computeBuildingHandleLayout(bldg);
      if (handleMarkersRef.current.length >= 6) {
        handleMarkersRef.current[0].setLngLat(layout.pCenter);
        handleMarkersRef.current[1].setLngLat(layout.pRight);
        handleMarkersRef.current[2].setLngLat(layout.pLeft);
        handleMarkersRef.current[3].setLngLat(layout.pFront);
        handleMarkersRef.current[4].setLngLat(layout.pBack);
        handleMarkersRef.current[5].setLngLat(layout.pRotate);
      }
      const gSrc = map.getSource("transformGuides") as
        | maplibregl.GeoJSONSource
        | undefined;
      gSrc?.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [layout.pFront, layout.pRotate],
            },
          },
        ],
      });
      return layout;
    },
    [computeBuildingHandleLayout]
  );

  // Interactive 3D Transform Handles (Move + 4 Edge Resize + Rotate) in Select & 3D Studio modes
  const isUnifiedGroupSelected = Boolean(
    selectedGroupId && !editingGroupChildId
  );
  const isMultiSelecting = (multiSelectedIds?.size ?? 0) >= 2;
  const allow3DHandlesAndMarquee =
    mode !== "edit_roads" &&
    visibilityPolicy.allowEditInteractions &&
    getSelectClickTargetPolicy(routeOnlyMode).allow3DHandlesAndMarquee;
  const selectedIdForHandles =
    !readOnly &&
      allow3DHandlesAndMarquee &&
      (mode === "customize_3d" || mode === "select") &&
      !isPlacingBlock3D &&
      !editVertices3D &&
      !isUnifiedGroupSelected &&
      !isMultiSelecting
      ? selected3D?.id ?? null
      : null;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    for (const m of handleMarkersRef.current) m.remove();
    handleMarkersRef.current = [];

    if (!selectedIdForHandles || !selected3DRef.current) {
      if (
        !selectedElementRef.current &&
        !(selectedGroupIdRef.current && !editingGroupChildIdRef.current) &&
        (multiSelectedIdsRef.current?.size ?? 0) < 2
      ) {
        const gSrc = map.getSource("transformGuides") as
          | maplibregl.GeoJSONSource
          | undefined;
        gSrc?.setData(EMPTY_FC);
      }
      return;
    }

    // Pure imperative 60fps drag preview: updates MapLibre GeoJSON source + handle markers via rAF ONLY (ZERO React setState during drag!)
    const applyBuildingDragPreview = (
      snap: Building3DOverride,
      patch: Partial<Building3DOverride>
    ) => {
      const next: Building3DOverride = { ...snap, ...patch };
      const layout = syncBuildingHandlesAndGuides(map, next);
      const { center_lat, center_lng, width_m, depth_m, angle_deg } = next;

      const currentBound = boundBuildingsRef.current;
      if (!currentBound) return;

      const hasNextRing =
        Array.isArray(next.polygon_ring) && next.polygon_ring.length >= 3;
      const nextRing: number[][] = hasNextRing
        ? closePolygonRing(next.polygon_ring!)
        : createRectBuildingRing(
            center_lat,
            center_lng,
            width_m,
            depth_m,
            angle_deg
          );
      const nextCenterLng = layout.pCenter[0];
      const nextCenterLat = layout.pCenter[1];

      const bldgSrc = map.getSource("buildings") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (bldgSrc) {
        bldgSrc.setData({
          type: "FeatureCollection",
          features: currentBound.features.map((f) =>
            f.properties.id === snap.id
              ? {
                ...f,
                properties: {
                  ...f.properties,
                  center_lat: nextCenterLat,
                  center_lng: nextCenterLng,
                  width_m,
                  depth_m,
                  angle_deg,
                },
                geometry: {
                  type: "Polygon",
                  coordinates: [nextRing],
                },
              }
              : f
          ),
        } as unknown as GeoJSON.FeatureCollection);
      }

      const lblSrc = map.getSource("buildingLabels") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (lblSrc) {
        lblSrc.setData({
          type: "FeatureCollection",
          features: currentBound.labelFeatures.map((f) =>
            f.properties.id === snap.id
              ? {
                ...f,
                geometry: {
                  type: "Point",
                  coordinates: [nextCenterLng, nextCenterLat],
                },
              }
              : f
          ),
        } as unknown as GeoJSON.FeatureCollection);
      }

      // Live-sync linked Green building-center dot & orange dashed association lines (Orange/Blue nodes stay stationary)
      const linkedNodeId = snap.linked_node_id;
      if (linkedNodeId && linkedNodeId > 0) {
        updateSingleAdminNodeCoordOnGPU(
          map,
          linkedNodeId,
          nextCenterLat,
          nextCenterLng
        );

        const arrivalSrc = map.getSource("adminArrivalLinks") as
          | maplibregl.GeoJSONSource
          | undefined;
        if (arrivalSrc) {
          const byId = new Map(nodesListRef.current.map((n) => [n.id, n]));
          const linkFeatures: GeoJSON.Feature[] = [];
          for (const n of nodesListRef.current) {
            if (
              n.is_building ||
              n.node_type !== "building_entrance" ||
              !n.building_node_id
            ) {
              continue;
            }
            const parent = byId.get(n.building_node_id);
            if (!parent) continue;
            const parentCoord: [number, number] =
              parent.id === linkedNodeId
                ? [nextCenterLng, nextCenterLat]
                : [parent.lng, parent.lat];
            linkFeatures.push({
              type: "Feature",
              properties: { arrival_id: n.id, building_id: parent.id },
              geometry: {
                type: "LineString",
                coordinates: [[n.lng, n.lat], parentCoord],
              },
            });
          }
          arrivalSrc.setData({
            type: "FeatureCollection",
            features: linkFeatures,
          });
        }
      }
    };

    let activeDragCleanup: (() => void) | null = null;

    const startPointerDrag = (
      ev: PointerEvent,
      computePatch: (
        lngLat: maplibregl.LngLat,
        startLngLat: maplibregl.LngLat,
        snap: Building3DOverride,
        moveEv: PointerEvent
      ) => Partial<Building3DOverride> | null
    ) => {
      if (ev.button === 2) return;
      const snap = selected3DRef.current;
      if (!snap) return;
      if (lockedIdsRef.current?.has(snap.id)) return;
      ev.stopPropagation();
      ev.preventDefault();
      activeDragCleanup?.();

      const canvas = map.getCanvas();
      const rect = canvas.getBoundingClientRect();
      const startLngLat = map.unproject([
        ev.clientX - rect.left,
        ev.clientY - rect.top,
      ]);

      map.dragPan.disable();
      map.dragRotate.disable();
      map.doubleClickZoom.disable();

      let latestPatch: Partial<Building3DOverride> | null = null;
      let rafId: number | null = null;
      let finished = false;

      const handleMove = (moveEv: PointerEvent) => {
        moveEv.preventDefault();
        const currRect = canvas.getBoundingClientRect();
        const currLngLat = map.unproject([
          moveEv.clientX - currRect.left,
          moveEv.clientY - currRect.top,
        ]);
        const patch = computePatch(currLngLat, startLngLat, snap, moveEv);
        if (!patch) return;
        latestPatch = patch;
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            if (latestPatch) {
              applyBuildingDragPreview(snap, latestPatch);
            }
          });
        }
      };

      const teardownDrag = (commit: boolean) => {
        if (finished) return;
        finished = true;
        activeDragCleanup = null;
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
        window.removeEventListener("blur", handleUp);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (!orbitModeRef.current) {
          map.dragPan.enable();
        }
        map.dragRotate.enable();
        map.doubleClickZoom.enable();
        suppressEmptyClickUntilRef.current = performance.now() + 200;

        // Commit ONCE to Undo history + React state on pointerup!
        if (commit && latestPatch) {
          onBeginTransform3DRef.current?.();
          onLiveTransform3DRef.current?.(latestPatch);
        }
      };

      const handleUp = () => teardownDrag(true);
      activeDragCleanup = () => teardownDrag(false);

      window.addEventListener("pointermove", handleMove, { passive: false });
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
      window.addEventListener("blur", handleUp);
    };

    const initialLayout = computeBuildingHandleLayout(selected3DRef.current);

    const createHandleMarker = (
      initialPos: [number, number],
      html: string,
      title: string,
      sizePx: number,
      onDrag: (
        lngLat: maplibregl.LngLat,
        startLngLat: maplibregl.LngLat,
        snap: Building3DOverride,
        moveEv: PointerEvent
      ) => Partial<Building3DOverride> | null
    ) => {
      const el = document.createElement("div");
      el.title = title;
      el.style.width = `${sizePx}px`;
      el.style.height = `${sizePx}px`;
      el.style.touchAction = "none";
      el.style.zIndex = "40";
      el.className = "flex items-center justify-center select-none";
      el.innerHTML = html;
      el.addEventListener("pointerdown", (ev) => startPointerDrag(ev, onDrag));
      el.addEventListener("mousedown", (ev) => ev.stopPropagation());
      el.addEventListener("mouseup", (ev) => ev.stopPropagation());
      el.addEventListener("click", (ev) => ev.stopPropagation());
      const marker = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat(initialPos)
        .addTo(map);
      return marker;
    };

    // 0: Center Move Handle (Blue circle with 4-way arrows SVG)
    const moveMarker = createHandleMarker(
      initialLayout.pCenter,
      `<div style="width:32px;height:32px;border-radius:9999px;background:#0284C7;border:2.5px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;cursor:move;">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>
      </div>`,
      "ลากเพื่อย้ายตำแหน่งบล็อก 3D",
      32,
      (curr, start, snap) => {
        const dLng = curr.lng - start.lng;
        const dLat = curr.lat - start.lat;
        if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
          const translated: [number, number][] = snap.polygon_ring.map(
            ([pLng, pLat]) => [
              Number((pLng + dLng).toFixed(6)),
              Number((pLat + dLat).toFixed(6)),
            ]
          );
          const nextC = ringCentroid(translated);
          return {
            center_lat: nextC.lat,
            center_lng: nextC.lng,
            polygon_ring: translated,
          };
        }
        return {
          center_lat: Number((snap.center_lat + dLat).toFixed(6)),
          center_lng: Number((snap.center_lng + dLng).toFixed(6)),
        };
      }
    );

    const resizeHandleHtml = `<div style="width:18px;height:18px;border-radius:5px;background:#FFFFFF;border:2.5px solid #0284C7;box-shadow:0 2px 6px rgba(15,23,42,0.4);cursor:grab;"></div>`;

    // 1: +W (Right/East local edge)
    const rightMarker = createHandleMarker(
      initialLayout.pRight,
      resizeHandleHtml,
      "ลากเพื่อยืด-หดด้านขวา (ความกว้าง)",
      22,
      (curr, _start, snap) => {
        const snapLayout = computeBuildingHandleLayout(snap);
        const { lx } = lngLatToLocalMeters(
          snapLayout.boxCenterLat,
          snapLayout.boxCenterLng,
          snapLayout.angleDeg,
          curr.lng,
          curr.lat
        );
        const fixedLeft = -snapLayout.widthM / 2;
        const nextW = Math.max(3, Math.min(160, Math.round((lx - fixedLeft) * 2) / 2));
        if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
          const scaleX = nextW / Math.max(1, snapLayout.widthM);
          const scaledRing = scalePolygonRingAroundAnchor(
            snap.polygon_ring,
            snapLayout.pLeft[1],
            snapLayout.pLeft[0],
            scaleX,
            1,
            snapLayout.angleDeg
          );
          const nextC = ringCentroid(scaledRing);
          return {
            width_m: nextW,
            center_lat: nextC.lat,
            center_lng: nextC.lng,
            polygon_ring: scaledRing,
          };
        }
        const shiftX = (nextW - snapLayout.widthM) / 2;
        const [nLng, nLat] = localOffsetToLngLat(
          snapLayout.boxCenterLat,
          snapLayout.boxCenterLng,
          snapLayout.angleDeg,
          shiftX,
          0
        );
        return {
          width_m: nextW,
          center_lat: Number(nLat.toFixed(6)),
          center_lng: Number(nLng.toFixed(6)),
        };
      }
    );

    // 2: -W (Left/West local edge)
    const leftMarker = createHandleMarker(
      initialLayout.pLeft,
      resizeHandleHtml,
      "ลากเพื่อยืด-หดด้านซ้าย (ความกว้าง)",
      22,
      (curr, _start, snap) => {
        const snapLayout = computeBuildingHandleLayout(snap);
        const { lx } = lngLatToLocalMeters(
          snapLayout.boxCenterLat,
          snapLayout.boxCenterLng,
          snapLayout.angleDeg,
          curr.lng,
          curr.lat
        );
        const fixedRight = snapLayout.widthM / 2;
        const nextW = Math.max(3, Math.min(160, Math.round((fixedRight - lx) * 2) / 2));
        if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
          const scaleX = nextW / Math.max(1, snapLayout.widthM);
          const scaledRing = scalePolygonRingAroundAnchor(
            snap.polygon_ring,
            snapLayout.pRight[1],
            snapLayout.pRight[0],
            scaleX,
            1,
            snapLayout.angleDeg
          );
          const nextC = ringCentroid(scaledRing);
          return {
            width_m: nextW,
            center_lat: nextC.lat,
            center_lng: nextC.lng,
            polygon_ring: scaledRing,
          };
        }
        const shiftX = -(nextW - snapLayout.widthM) / 2;
        const [nLng, nLat] = localOffsetToLngLat(
          snapLayout.boxCenterLat,
          snapLayout.boxCenterLng,
          snapLayout.angleDeg,
          shiftX,
          0
        );
        return {
          width_m: nextW,
          center_lat: Number(nLat.toFixed(6)),
          center_lng: Number(nLng.toFixed(6)),
        };
      }
    );

    // 3: +D (Front/North local edge)
    const frontMarker = createHandleMarker(
      initialLayout.pFront,
      resizeHandleHtml,
      "ลากเพื่อยืด-หดด้านหน้า (ความยาว)",
      22,
      (curr, _start, snap) => {
        const snapLayout = computeBuildingHandleLayout(snap);
        const { ly } = lngLatToLocalMeters(
          snapLayout.boxCenterLat,
          snapLayout.boxCenterLng,
          snapLayout.angleDeg,
          curr.lng,
          curr.lat
        );
        const fixedBack = -snapLayout.depthM / 2;
        const nextD = Math.max(3, Math.min(160, Math.round((ly - fixedBack) * 2) / 2));
        if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
          const scaleY = nextD / Math.max(1, snapLayout.depthM);
          const scaledRing = scalePolygonRingAroundAnchor(
            snap.polygon_ring,
            snapLayout.pBack[1],
            snapLayout.pBack[0],
            1,
            scaleY,
            snapLayout.angleDeg
          );
          const nextC = ringCentroid(scaledRing);
          return {
            depth_m: nextD,
            center_lat: nextC.lat,
            center_lng: nextC.lng,
            polygon_ring: scaledRing,
          };
        }
        const shiftY = (nextD - snapLayout.depthM) / 2;
        const [nLng, nLat] = localOffsetToLngLat(
          snapLayout.boxCenterLat,
          snapLayout.boxCenterLng,
          snapLayout.angleDeg,
          0,
          shiftY
        );
        return {
          depth_m: nextD,
          center_lat: Number(nLat.toFixed(6)),
          center_lng: Number(nLng.toFixed(6)),
        };
      }
    );

    // 4: -D (Back/South local edge)
    const backMarker = createHandleMarker(
      initialLayout.pBack,
      resizeHandleHtml,
      "ลากเพื่อยืด-หดด้านหลัง (ความยาว)",
      22,
      (curr, _start, snap) => {
        const snapLayout = computeBuildingHandleLayout(snap);
        const { ly } = lngLatToLocalMeters(
          snapLayout.boxCenterLat,
          snapLayout.boxCenterLng,
          snapLayout.angleDeg,
          curr.lng,
          curr.lat
        );
        const fixedFront = snapLayout.depthM / 2;
        const nextD = Math.max(3, Math.min(160, Math.round((fixedFront - ly) * 2) / 2));
        if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
          const scaleY = nextD / Math.max(1, snapLayout.depthM);
          const scaledRing = scalePolygonRingAroundAnchor(
            snap.polygon_ring,
            snapLayout.pFront[1],
            snapLayout.pFront[0],
            1,
            scaleY,
            snapLayout.angleDeg
          );
          const nextC = ringCentroid(scaledRing);
          return {
            depth_m: nextD,
            center_lat: nextC.lat,
            center_lng: nextC.lng,
            polygon_ring: scaledRing,
          };
        }
        const shiftY = -(nextD - snapLayout.depthM) / 2;
        const [nLng, nLat] = localOffsetToLngLat(
          snapLayout.boxCenterLat,
          snapLayout.boxCenterLng,
          snapLayout.angleDeg,
          0,
          shiftY
        );
        return {
          depth_m: nextD,
          center_lat: Number(nLat.toFixed(6)),
          center_lng: Number(nLng.toFixed(6)),
        };
      }
    );

    // 5: Rotate Handle (Emerald circle 8m outside Front edge)
    const rotateMarker = createHandleMarker(
      initialLayout.pRotate,
      `<div style="width:26px;height:26px;border-radius:9999px;background:#059669;border:2.5px solid #FFFFFF;box-shadow:0 3px 8px rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;cursor:grab;">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
      </div>`,
      "ลากเพื่อหมุนองศาบล็อก 3D (กด Shift ค้าง = หมุนทีละ 15°)",
      28,
      (curr, _start, snap, moveEv) => {
        const snapLayout = computeBuildingHandleLayout(snap);
        const cosLat = Math.cos((snapLayout.boxCenterLat * Math.PI) / 180);
        const dx = (curr.lng - snapLayout.boxCenterLng) * 111320 * cosLat;
        const dy = (curr.lat - snapLayout.boxCenterLat) * 111320;
        if (Math.hypot(dx, dy) < 1) return null;
        let deg = Math.round((Math.atan2(-dx, dy) * 180) / Math.PI);
        if (moveEv.shiftKey) {
          deg = Math.round(deg / 15) * 15;
        }
        if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
          const deltaDeg = deg - snapLayout.angleDeg;
          const rotated = rotatePolygonRingAroundCenter(
            snap.polygon_ring,
            snapLayout.boxCenterLat,
            snapLayout.boxCenterLng,
            deltaDeg
          );
          const nextC = ringCentroid(rotated);
          return {
            angle_deg: deg,
            center_lat: nextC.lat,
            center_lng: nextC.lng,
            polygon_ring: rotated,
          };
        }
        return { angle_deg: deg };
      }
    );

    handleMarkersRef.current = [
      moveMarker,
      rightMarker,
      leftMarker,
      frontMarker,
      backMarker,
      rotateMarker,
    ];
    // Immediately sync guide stem on mount so handles and stem never lag behind on mode/edit toggle
    syncBuildingHandlesAndGuides(map, selected3DRef.current);

    return () => {
      activeDragCleanup?.();
      for (const m of handleMarkersRef.current) m.remove();
      handleMarkersRef.current = [];
    };
  }, [
    selectedIdForHandles,
    mapReady,
    computeBuildingHandleLayout,
    syncBuildingHandlesAndGuides,
  ]);

  // Smoothly update handle positions & rotate guide stem whenever selected3D geometry or handle mode updates
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const gSrc = map.getSource("transformGuides") as
      | maplibregl.GeoJSONSource
      | undefined;

    if (
      !selectedIdForHandles ||
      !selected3D ||
      handleMarkersRef.current.length < 6
    ) {
      if (
        !selectedElementRef.current &&
        !(selectedGroupIdRef.current && !editingGroupChildIdRef.current) &&
        (multiSelectedIdsRef.current?.size ?? 0) < 2
      ) {
        gSrc?.setData(EMPTY_FC);
      }
      return;
    }

    syncBuildingHandlesAndGuides(map, selected3D);
  }, [
    selectedIdForHandles,
    mode,
    selected3D,
    mapReady,
    syncBuildingHandlesAndGuides,
  ]);

  // Update cursor for active editing mode & clear split-edge hover when leaving place_node
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.getCanvas().style.cursor =
      mode === "add_node" ||
        mode === "place_node" ||
        mode === "customize_3d" ||
        Boolean(placingArrivalBuilding)
        ? "crosshair"
        : "";
    if (mode !== "place_node") {
      const hoverSrc = map.getSource("adminSplitEdgeHover") as
        | maplibregl.GeoJSONSource
        | undefined;
      hoverSrc?.setData(EMPTY_FC);
    }
  }, [mode, placingArrivalBuilding, mapReady]);

  // Sync 3D Buildings & Labels
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !boundBuildings) return;

    const bldgSrc = map.getSource("buildings") as
      | maplibregl.GeoJSONSource
      | undefined;
    bldgSrc?.setData({
      type: "FeatureCollection",
      features: boundBuildings.features,
    } as unknown as GeoJSON.FeatureCollection);

    const lblSrc = map.getSource("buildingLabels") as
      | maplibregl.GeoJSONSource
      | undefined;
    lblSrc?.setData({
      type: "FeatureCollection",
      features: boundBuildings.labelFeatures,
    } as unknown as GeoJSON.FeatureCollection);

    if (effectiveDataset) {
      const syncSource = (id: string, data: unknown) => {
        const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
        if (src && data) src.setData(data as GeoJSON.FeatureCollection);
      };
      syncSource("coveredWalkwayLines", effectiveDataset.covered_walkway_lines || EMPTY_FC);
    }
  }, [boundBuildings, effectiveDataset, mapReady]);

  // Keep static campus GeoJSON out of the frequently changing building update path.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !effectiveDataset) return;

    const syncSource = (id: string, data: unknown) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src && data) src.setData(data as GeoJSON.FeatureCollection);
    };
    syncSource("roads", effectiveDataset.roads);
    syncSource("parking", effectiveDataset.parking);
    syncSource("greens", effectiveDataset.greens);
    syncSource("water", effectiveDataset.water);
    syncSource("walkways", effectiveDataset.walkways);
    syncSource("trees", effectiveDataset.trees || EMPTY_FC);
    syncSource("entrances", effectiveDataset.entrances);
  }, [effectiveDataset, mapReady]);

  // Interactive Polygon Vertex Editor (corner drag, midpoint "+" insert, right-click delete)
  useEffect(() => {
    const map = mapRef.current;
    for (const m of vertexMarkersRef.current) m.remove();
    vertexMarkersRef.current = [];

    if (
      readOnly ||
      !allow3DHandlesAndMarquee ||
      !map ||
      !mapReady ||
      (mode !== "customize_3d" && mode !== "select") ||
      !editVertices3D ||
      !activeVertexRing ||
      activeVertexRing.length < 3
    ) {
      return;
    }

    const ring = activeVertexRing;
    const canvas = map.getCanvas();
    const created: maplibregl.Marker[] = [];
    const midpointMarkers: maplibregl.Marker[] = [];
    let activeVertexDragCleanup: (() => void) | null = null;

    // Corner vertex handles
    ring.forEach(([vLng, vLat], idx) => {
      const el = document.createElement("div");
      el.title = "ลากเพื่อดัดมุม • คลิกขวาเพื่อลบมุม";
      el.style.width = "16px";
      el.style.height = "16px";
      el.style.touchAction = "none";
      el.style.zIndex = "45";
      el.className = "flex items-center justify-center select-none";
      el.innerHTML = `<div style="width:15px;height:15px;border-radius:9999px;background:#FFFFFF;border:3px solid #0284C7;box-shadow:0 2px 6px rgba(15,23,42,0.45);cursor:grab;"></div>`;

      let markerRef: maplibregl.Marker | null = null;
      el.addEventListener("pointerdown", (ev) => {
        if (ev.button === 2) return;
        const activeId = selected3DRef.current?.id || selectedElementRef.current?.id;
        if (activeId && lockedIdsRef.current?.has(activeId)) return;
        ev.stopPropagation();
        ev.preventDefault();
        activeVertexDragCleanup?.();

        map.dragPan.disable();
        map.dragRotate.disable();
        map.doubleClickZoom.disable();

        let latestRing: [number, number][] | null = null;
        let rafId: number | null = null;
        let finished = false;

        const onMove = (me: PointerEvent) => {
          me.preventDefault();
          const rect = canvas.getBoundingClientRect();
          const ll = map.unproject([me.clientX - rect.left, me.clientY - rect.top]);
          const nextPt: [number, number] = [
            Number(ll.lng.toFixed(6)),
            Number(ll.lat.toFixed(6)),
          ];
          latestRing = ring.map((pt, i) => (i === idx ? nextPt : pt));
          if (rafId === null) {
            rafId = window.requestAnimationFrame(() => {
              rafId = null;
              if (!latestRing) return;
              markerRef?.setLngLat(latestRing[idx]);
              // Live-update the two adjacent midpoint "+" handles during drag
              const n = latestRing.length;
              const prevIdx = (idx - 1 + n) % n;
              const nextIdx = (idx + 1) % n;
              const prevMid = midpointMarkers[prevIdx];
              const nextMid = midpointMarkers[idx];
              if (prevMid) {
                const [aLng, aLat] = latestRing[prevIdx];
                const [bLng, bLat] = latestRing[idx];
                prevMid.setLngLat([(aLng + bLng) / 2, (aLat + bLat) / 2]);
              }
              if (nextMid) {
                const [aLng, aLat] = latestRing[idx];
                const [bLng, bLat] = latestRing[nextIdx];
                nextMid.setLngLat([(aLng + bLng) / 2, (aLat + bLat) / 2]);
              }
              const closed = [...latestRing, latestRing[0]];
              const selBldg = selected3DRef.current;
              const currentBound = boundBuildingsRef.current;
              if (selBldg && currentBound) {
                const bldgSrc = map.getSource("buildings") as
                  | maplibregl.GeoJSONSource
                  | undefined;
                bldgSrc?.setData({
                  type: "FeatureCollection",
                  features: currentBound.features.map((f) =>
                    f.properties.id === selBldg.id
                      ? {
                        ...f,
                        geometry: { type: "Polygon", coordinates: [closed] },
                      }
                      : f
                  ),
                } as unknown as GeoJSON.FeatureCollection);

                // Live-sync building label, Green center dot, and orange dashed association lines during polygon vertex edit
                const c = ringCentroid(latestRing);
                const lblSrc = map.getSource("buildingLabels") as
                  | maplibregl.GeoJSONSource
                  | undefined;
                if (lblSrc) {
                  lblSrc.setData({
                    type: "FeatureCollection",
                    features: currentBound.labelFeatures.map((f) =>
                      f.properties.id === selBldg.id
                        ? {
                          ...f,
                          geometry: { type: "Point", coordinates: [c.lng, c.lat] },
                        }
                        : f
                    ),
                  } as unknown as GeoJSON.FeatureCollection);
                }
                const linkedNodeId = selBldg.linked_node_id;
                if (linkedNodeId && linkedNodeId > 0) {
                  updateSingleAdminNodeCoordOnGPU(
                    map,
                    linkedNodeId,
                    c.lat,
                    c.lng
                  );
                  const arrivalSrc = map.getSource("adminArrivalLinks") as
                    | maplibregl.GeoJSONSource
                    | undefined;
                  if (arrivalSrc) {
                    const byId = new Map(nodesListRef.current.map((n) => [n.id, n]));
                    const linkFeatures: GeoJSON.Feature[] = [];
                    for (const n of nodesListRef.current) {
                      if (
                        n.is_building ||
                        n.node_type !== "building_entrance" ||
                        !n.building_node_id
                      ) {
                        continue;
                      }
                      const parent = byId.get(n.building_node_id);
                      if (!parent) continue;
                      const parentCoord: [number, number] =
                        parent.id === linkedNodeId
                          ? [c.lng, c.lat]
                          : [parent.lng, parent.lat];
                      linkFeatures.push({
                        type: "Feature",
                        properties: { arrival_id: n.id, building_id: parent.id },
                        geometry: {
                          type: "LineString",
                          coordinates: [[n.lng, n.lat], parentCoord],
                        },
                      });
                    }
                    arrivalSrc.setData({
                      type: "FeatureCollection",
                      features: linkFeatures,
                    });
                  }
                }
              } else if (selectedElementRef.current && effectiveDatasetRef.current) {
                const selEl = selectedElementRef.current;
                const srcKey =
                  selEl.kind === "parking"
                    ? "parking"
                    : selEl.kind === "green"
                      ? "greens"
                      : selEl.kind === "water"
                        ? "water"
                        : selEl.kind === "walkway"
                          ? "walkways"
                          : null;
                if (srcKey) {
                  const src = map.getSource(srcKey) as
                    | maplibregl.GeoJSONSource
                    | undefined;
                  const fc = effectiveDatasetRef.current[srcKey];
                  if (src && fc?.features) {
                    src.setData({
                      type: "FeatureCollection",
                      features: fc.features.map((f) =>
                        f.properties?.id === selEl.id
                          ? {
                            ...f,
                            geometry: { type: "Polygon", coordinates: [closed] },
                          }
                          : f
                      ),
                    } as unknown as GeoJSON.FeatureCollection);
                  }
                }
              }
            });
          }
        };
        const teardownVertexDrag = (commit: boolean) => {
          if (finished) return;
          finished = true;
          activeVertexDragCleanup = null;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          window.removeEventListener("blur", onUp);
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          }
          if (!orbitModeRef.current) {
            map.dragPan.enable();
          }
          map.dragRotate.enable();
          map.doubleClickZoom.enable();
          suppressEmptyClickUntilRef.current = performance.now() + 200;
          if (commit && latestRing) {
            onBeginTransform3DRef.current?.();
            onLiveVertexRingChangeRef.current?.(latestRing);
          }
        };
        const onUp = () => teardownVertexDrag(true);
        activeVertexDragCleanup = () => teardownVertexDrag(false);

        window.addEventListener("pointermove", onMove, { passive: false });
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        window.addEventListener("blur", onUp);
      });

      el.addEventListener("mousedown", (ev) => ev.stopPropagation());
      el.addEventListener("mouseup", (ev) => ev.stopPropagation());
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (ring.length <= 3) return;
        suppressEmptyClickUntilRef.current = performance.now() + 180;
        onBeginTransform3DRef.current?.();
        const next = ring.filter((_, i) => i !== idx);
        onLiveVertexRingChangeRef.current?.(next);
      });

      el.addEventListener("click", (ev) => ev.stopPropagation());

      const marker = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([vLng, vLat])
        .addTo(map);
      markerRef = marker;
      created.push(marker);
    });

    // Edge midpoint "+" handles (click to insert a new corner)
    ring.forEach(([lng1, lat1], idx) => {
      const [lng2, lat2] = ring[(idx + 1) % ring.length];
      const midLng = Number(((lng1 + lng2) / 2).toFixed(6));
      const midLat = Number(((lat1 + lat2) / 2).toFixed(6));

      const el = document.createElement("div");
      el.title = "คลิกเพื่อเพิ่มจุดมุมใหม่ตรงกลางด้านนี้";
      el.style.width = "16px";
      el.style.height = "16px";
      el.style.zIndex = "45";
      el.className = "flex items-center justify-center select-none";
      el.innerHTML = `<div style="width:14px;height:14px;border-radius:9999px;background:#0F766E;border:2px solid #FFFFFF;color:#FFFFFF;font-size:11px;font-weight:700;line-height:10px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(15,23,42,0.35);cursor:pointer;">+</div>`;

      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        suppressEmptyClickUntilRef.current = performance.now() + 180;
        onBeginTransform3DRef.current?.();
        const next = [
          ...ring.slice(0, idx + 1),
          [midLng, midLat] as [number, number],
          ...ring.slice(idx + 1),
        ];
        onLiveVertexRingChangeRef.current?.(next);
      });
      el.addEventListener("pointerdown", (ev) => ev.stopPropagation());
      el.addEventListener("mousedown", (ev) => ev.stopPropagation());
      el.addEventListener("mouseup", (ev) => ev.stopPropagation());

      const marker = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([midLng, midLat])
        .addTo(map);
      midpointMarkers.push(marker);
      created.push(marker);
    });

    vertexMarkersRef.current = created;
    return () => {
      activeVertexDragCleanup?.();
      for (const m of vertexMarkersRef.current) m.remove();
      vertexMarkersRef.current = [];
    };
  }, [mapReady, mode, editVertices3D, activeVertexRing, readOnly, allow3DHandlesAndMarquee]);

  // Free Transform Box Handles (4 Corners + 4 Edges + Rotate + Move) for Selected Campus Element
  // Zero-lag: pointermove updates MapLibre GeoJSON & handle markers purely via requestAnimationFrame; commits ONCE on pointerup.
  const selectedElementId =
    !readOnly &&
      allow3DHandlesAndMarquee &&
      (mode === "customize_3d" || mode === "select") &&
      !editVertices3D &&
      !isUnifiedGroupSelected &&
      !isMultiSelecting &&
      selectedElement
      ? selectedElement.id
      : null;
  const selectedElementRef = useRef(selectedElement);
  selectedElementRef.current = selectedElement;
  useEffect(() => {
    selectedElementRef.current = selectedElement;
  }, [selectedElement]);

  useEffect(() => {
    const map = mapRef.current;
    elementMarkerRef.current?.remove();
    elementMarkerRef.current = null;
    for (const m of elementTransformMarkersRef.current) m.remove();
    elementTransformMarkersRef.current = [];

    const guideSrc = map?.getSource("transformGuides") as
      | maplibregl.GeoJSONSource
      | undefined;

    if (!map || !mapReady || !selectedElementId || !selectedElementRef.current) {
      if (
        !selected3DRef.current &&
        !(selectedGroupIdRef.current && !editingGroupChildIdRef.current) &&
        (multiSelectedIdsRef.current?.size ?? 0) < 2
      ) {
        guideSrc?.setData(EMPTY_FC);
      }
      return;
    }

    const canvas = map.getCanvas();
    const initialEl = selectedElementRef.current;
    const isAreaElement = ["parking", "green", "water", "walkway", "tree"].includes(
      initialEl.kind
    );

    const getSourceKeyForKind = (kind: CustomMapElement["kind"]) =>
      kind === "parking"
        ? "parking"
        : kind === "green"
          ? "greens"
          : kind === "water"
            ? "water"
            : kind === "walkway"
              ? "walkways"
              : kind === "tree"
                ? "trees"
                : "entrances";

    // Helper: compute world [lng, lat] of local offset (u, v) in meters around (cLat, cLng) rotated by angleDeg
    const localToLngLat = (
      cLat: number,
      cLng: number,
      u: number,
      v: number,
      angleDeg: number
    ): [number, number] => {
      const mPerLat = 111320;
      const mPerLng = Math.max(1, 111320 * Math.cos((cLat * Math.PI) / 180));
      const rad = (angleDeg * Math.PI) / 180;
      const cosA = Math.cos(rad);
      const sinA = Math.sin(rad);
      const east = u * cosA - v * sinA;
      const north = u * sinA + v * cosA;
      return [cLng + east / mPerLng, cLat + north / mPerLat];
    };

    const computeHandlePositions = (el: CustomMapElement) => {
      const metrics = computeElementAreaMetrics(el);
      const { boxCenterLat, boxCenterLng, widthM, depthM, angleDeg } = metrics;
      const hw = widthM * 0.5;
      const hd = depthM * 0.5;
      const rotStemM = Math.max(5.5, Math.min(12, hd * 0.35));

      const nw = localToLngLat(boxCenterLat, boxCenterLng, -hw, hd, angleDeg);
      const ne = localToLngLat(boxCenterLat, boxCenterLng, hw, hd, angleDeg);
      const se = localToLngLat(boxCenterLat, boxCenterLng, hw, -hd, angleDeg);
      const sw = localToLngLat(boxCenterLat, boxCenterLng, -hw, -hd, angleDeg);
      const n = localToLngLat(boxCenterLat, boxCenterLng, 0, hd, angleDeg);
      const s = localToLngLat(boxCenterLat, boxCenterLng, 0, -hd, angleDeg);
      const e = localToLngLat(boxCenterLat, boxCenterLng, hw, 0, angleDeg);
      const w = localToLngLat(boxCenterLat, boxCenterLng, -hw, 0, angleDeg);
      const rot = localToLngLat(
        boxCenterLat,
        boxCenterLng,
        0,
        hd + rotStemM,
        angleDeg
      );
      const center: [number, number] = [el.center_lng, el.center_lat];

      return {
        metrics,
        center,
        nw,
        ne,
        se,
        sw,
        n,
        s,
        e,
        w,
        rot,
      };
    };

    const syncGuidesAndHandles = (
      el: CustomMapElement,
      markersByKey: Record<string, maplibregl.Marker>
    ) => {
      const pos = computeHandlePositions(el);
      markersByKey.move?.setLngLat(pos.center);
      if (!isAreaElement) return;
      markersByKey.nw?.setLngLat(pos.nw);
      markersByKey.ne?.setLngLat(pos.ne);
      markersByKey.se?.setLngLat(pos.se);
      markersByKey.sw?.setLngLat(pos.sw);
      markersByKey.n?.setLngLat(pos.n);
      markersByKey.s?.setLngLat(pos.s);
      markersByKey.e?.setLngLat(pos.e);
      markersByKey.w?.setLngLat(pos.w);
      markersByKey.rotate?.setLngLat(pos.rot);

      guideSrc?.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [pos.nw, pos.ne, pos.se, pos.sw, pos.nw],
            },
          },
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [pos.n, pos.rot],
            },
          },
        ],
      });
    };

    const previewElementOnMap = (
      snap: CustomMapElement,
      patch: Partial<CustomMapElement>
    ) => {
      const nextEl: CustomMapElement = { ...snap, ...patch };
      syncGuidesAndHandles(nextEl, markersByKey);

      const eff = effectiveDatasetRef.current;
      if (!eff) return;
      const srcKey = getSourceKeyForKind(snap.kind);
      const src = map.getSource(srcKey) as maplibregl.GeoJSONSource | undefined;
      const fc = eff[srcKey] as GeoJSON.FeatureCollection | undefined;
      if (!src || !fc?.features) return;

      const nextRingCoords: number[][] | null =
        nextEl.polygon_ring && nextEl.polygon_ring.length >= 3
          ? closePolygonRing(nextEl.polygon_ring)
          : snap.kind === "tree"
            ? (() => {
              const r = Math.max(1, nextEl.radius_m ?? 3.5);
              const mLat = 111320;
              const mLng = Math.max(
                1,
                111320 * Math.cos((nextEl.center_lat * Math.PI) / 180)
              );
              const pts: number[][] = [];
              for (let i = 0; i <= 12; i++) {
                const a = (i / 12) * Math.PI * 2;
                pts.push([
                  nextEl.center_lng + (Math.cos(a) * r) / mLng,
                  nextEl.center_lat + (Math.sin(a) * r) / mLat,
                ]);
              }
              return pts;
            })()
            : snap.kind === "label"
              ? null
              : createRectBuildingRing(
                nextEl.center_lat,
                nextEl.center_lng,
                nextEl.width_m ??
                  (snap.kind === "walkway"
                    ? 20
                    : snap.kind === "parking"
                      ? 24
                      : snap.kind === "green"
                        ? 20
                        : snap.kind === "water"
                          ? 22
                          : 26),
                nextEl.depth_m ??
                  (snap.kind === "walkway"
                    ? 4
                    : snap.kind === "parking"
                      ? 14
                      : snap.kind === "green"
                        ? 20
                        : snap.kind === "water"
                          ? 16
                          : 16),
                nextEl.angle_deg ?? -24
              );

      src.setData({
        type: "FeatureCollection",
        features: fc.features.map((f) => {
          if (f.properties?.id !== snap.id) return f;
          if (f.geometry.type === "Point") {
            return {
              ...f,
              geometry: {
                type: "Point",
                coordinates: [nextEl.center_lng, nextEl.center_lat],
              },
            };
          }
          if (f.geometry.type === "Polygon" && nextRingCoords) {
            return {
              ...f,
              geometry: {
                type: "Polygon",
                coordinates: [nextRingCoords],
              },
            };
          }
          return f;
        }),
      });
    };

    const markersByKey: Record<string, maplibregl.Marker> = {};
    const initialPos = computeHandlePositions(initialEl);

    type TransformHandleKind =
      | "move"
      | "nw"
      | "ne"
      | "se"
      | "sw"
      | "n"
      | "s"
      | "e"
      | "w"
      | "rotate";

    let activeElementDragCleanup: (() => void) | null = null;

    const attachTransformDrag = (
      domEl: HTMLDivElement,
      handleKind: TransformHandleKind
    ) => {
      domEl.addEventListener("pointerdown", (ev) => {
        const snap = selectedElementRef.current;
        if (!snap) return;
        if (lockedIdsRef.current?.has(snap.id)) return;
        ev.stopPropagation();
        ev.preventDefault();
        activeElementDragCleanup?.();

        const rect = canvas.getBoundingClientRect();
        const startLL = map.unproject([
          ev.clientX - rect.left,
          ev.clientY - rect.top,
        ]);
        const startPos = computeHandlePositions(snap);
        const { boxCenterLat, boxCenterLng, widthM, depthM, angleDeg } =
          startPos.metrics;
        const mPerLat = 111320;
        const mPerLng = Math.max(
          1,
          111320 * Math.cos((boxCenterLat * Math.PI) / 180)
        );
        const rad = (angleDeg * Math.PI) / 180;
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);

        // Anchor point (opposite corner/edge) in world [lng, lat] for scale/stretch handles
        const anchorMap: Record<string, [number, number]> = {
          nw: startPos.se,
          ne: startPos.sw,
          se: startPos.nw,
          sw: startPos.ne,
          n: startPos.s,
          s: startPos.n,
          e: startPos.w,
          w: startPos.e,
        };
        const anchorLngLat = anchorMap[handleKind] ?? [
          boxCenterLng,
          boxCenterLat,
        ];
        const startRotateAngleRad = Math.atan2(
          (startLL.lat - boxCenterLat) * mPerLat,
          (startLL.lng - boxCenterLng) * mPerLng
        );

        map.dragPan.disable();
        map.dragRotate.disable();

        let latestPatch: Partial<CustomMapElement> | null = null;
        let rafId: number | null = null;

        const onMove = (me: PointerEvent) => {
          me.preventDefault();
          const r = canvas.getBoundingClientRect();
          const currLL = map.unproject([
            me.clientX - r.left,
            me.clientY - r.top,
          ]);

          let patch: Partial<CustomMapElement> | null = null;

          if (handleKind === "move") {
            const dLng = currLL.lng - startLL.lng;
            const dLat = currLL.lat - startLL.lat;
            patch = {
              center_lat: Number((snap.center_lat + dLat).toFixed(6)),
              center_lng: Number((snap.center_lng + dLng).toFixed(6)),
            };
            if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
              patch.polygon_ring = snap.polygon_ring.map(([pLng, pLat]) => [
                Number((pLng + dLng).toFixed(6)),
                Number((pLat + dLat).toFixed(6)),
              ]);
            }
          } else if (handleKind === "rotate") {
            const currAngleRad = Math.atan2(
              (currLL.lat - boxCenterLat) * mPerLat,
              (currLL.lng - boxCenterLng) * mPerLng
            );
            let deltaDeg =
              ((currAngleRad - startRotateAngleRad) * 180) / Math.PI;
            if (me.shiftKey) {
              deltaDeg = Math.round(deltaDeg / 15) * 15;
            }
            if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
              const rotated = rotatePolygonRingAroundCenter(
                snap.polygon_ring,
                boxCenterLat,
                boxCenterLng,
                deltaDeg
              );
              const nextCenter = ringCentroid(rotated);
              patch = {
                polygon_ring: rotated,
                center_lat: nextCenter.lat,
                center_lng: nextCenter.lng,
              };
            } else {
              const nextAngle = Number(
                ((snap.angle_deg ?? -24) + deltaDeg).toFixed(1)
              );
              patch = { angle_deg: nextAngle };
            }
          } else {
            // Corner or Edge scale/stretch relative to opposite anchor
            const dxFromAnchor = (currLL.lng - anchorLngLat[0]) * mPerLng;
            const dyFromAnchor = (currLL.lat - anchorLngLat[1]) * mPerLat;
            const localU = dxFromAnchor * cosA + dyFromAnchor * sinA;
            const localV = -dxFromAnchor * sinA + dyFromAnchor * cosA;

            const isEast =
              handleKind === "ne" || handleKind === "se" || handleKind === "e";
            const isWest =
              handleKind === "nw" || handleKind === "sw" || handleKind === "w";
            const isNorth =
              handleKind === "nw" || handleKind === "ne" || handleKind === "n";
            const isSouth =
              handleKind === "sw" || handleKind === "se" || handleKind === "s";

            const signedW = isEast ? localU : isWest ? -localU : widthM;
            const signedD = isNorth ? localV : isSouth ? -localV : depthM;

            let nextW = Math.max(2, Math.min(260, signedW));
            let nextD = Math.max(2, Math.min(260, signedD));

            let scaleX = isEast || isWest ? nextW / Math.max(1, widthM) : 1;
            let scaleY = isNorth || isSouth ? nextD / Math.max(1, depthM) : 1;

            // Hold Shift on corner handles to lock aspect ratio uniformly
            if (me.shiftKey && (isEast || isWest) && (isNorth || isSouth)) {
              const uniform = Math.max(scaleX, scaleY);
              scaleX = uniform;
              scaleY = uniform;
              nextW = Math.max(2, Math.min(260, widthM * uniform));
              nextD = Math.max(2, Math.min(260, depthM * uniform));
            }

            if (snap.polygon_ring && snap.polygon_ring.length >= 3) {
              const scaledRing = scalePolygonRingAroundAnchor(
                snap.polygon_ring,
                anchorLngLat[1],
                anchorLngLat[0],
                scaleX,
                scaleY,
                angleDeg
              );
              const nextCenter = ringCentroid(scaledRing);
              patch = {
                polygon_ring: scaledRing,
                center_lat: nextCenter.lat,
                center_lng: nextCenter.lng,
              };
            } else if (snap.kind === "tree") {
              const nextRadius = Number(
                Math.max(1, Math.min(25, Math.max(nextW, nextD) * 0.5)).toFixed(1)
              );
              patch = { radius_m: nextRadius };
            } else {
              // Rectangle: keep anchor fixed by shifting center by half the delta along local axes
              const deltaU = isEast
                ? (nextW - widthM) * 0.5
                : isWest
                  ? -(nextW - widthM) * 0.5
                  : 0;
              const deltaV = isNorth
                ? (nextD - depthM) * 0.5
                : isSouth
                  ? -(nextD - depthM) * 0.5
                  : 0;
              const [newCenterLng, newCenterLat] = localToLngLat(
                boxCenterLat,
                boxCenterLng,
                deltaU,
                deltaV,
                angleDeg
              );
              patch = {
                width_m: Number(nextW.toFixed(1)),
                depth_m: Number(nextD.toFixed(1)),
                center_lat: Number(newCenterLat.toFixed(6)),
                center_lng: Number(newCenterLng.toFixed(6)),
              };
            }
          }

          if (!patch) return;
          latestPatch = patch;
          if (rafId === null) {
            rafId = window.requestAnimationFrame(() => {
              rafId = null;
              if (!latestPatch) return;
              previewElementOnMap(snap, latestPatch);
            });
          }
        };

        let finished = false;
        const teardownElementDrag = (commit: boolean) => {
          if (finished) return;
          finished = true;
          activeElementDragCleanup = null;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          window.removeEventListener("blur", onUp);
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          }
          if (!orbitModeRef.current) {
            map.dragPan.enable();
          }
          map.dragRotate.enable();
          suppressEmptyClickUntilRef.current = performance.now() + 200;
          if (commit && latestPatch) {
            onBeginTransform3DRef.current?.();
            onLiveTransformElementRef.current?.(latestPatch);
          }
        };

        const onUp = () => teardownElementDrag(true);
        activeElementDragCleanup = () => teardownElementDrag(false);

        window.addEventListener("pointermove", onMove, { passive: false });
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        window.addEventListener("blur", onUp);
      });
      domEl.addEventListener("mousedown", (ev) => ev.stopPropagation());
      domEl.addEventListener("mouseup", (ev) => ev.stopPropagation());
      domEl.addEventListener("click", (ev) => ev.stopPropagation());
    };

    // 1. Center Move Handle (double-click enters Polygon Vertex Edit for area elements)
    const moveEl = document.createElement("div");
    moveEl.title = isAreaElement
      ? "ลากเพื่อย้ายตำแหน่ง · ดับเบิลคลิกเพื่อดัดจุดมุม (Polygon)"
      : "ลากเพื่อย้ายตำแหน่งองค์ประกอบบนแผนที่";
    moveEl.style.width = "30px";
    moveEl.style.height = "30px";
    moveEl.style.touchAction = "none";
    moveEl.style.zIndex = "40";
    moveEl.className = "flex items-center justify-center select-none";
    moveEl.innerHTML = `<div style="width:30px;height:30px;border-radius:9999px;background:#0F766E;border:2.5px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;cursor:move;"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg></div>`;
    attachTransformDrag(moveEl, "move");
    if (isAreaElement) {
      moveEl.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        onDoubleClickElementRef.current?.();
      });
    }
    const moveMarker = new maplibregl.Marker({
      element: moveEl,
      anchor: "center",
    })
      .setLngLat(initialPos.center)
      .addTo(map);
    elementMarkerRef.current = moveMarker;
    markersByKey.move = moveMarker;

    // 2. Free Transform Box Handles for Area Elements (4 Corners + 4 Edges + Rotate)
    if (isAreaElement) {
      const cornerSpecs: Array<{
        key: "nw" | "ne" | "se" | "sw";
        pos: [number, number];
        cursor: string;
      }> = [
          { key: "nw", pos: initialPos.nw, cursor: "nwse-resize" },
          { key: "ne", pos: initialPos.ne, cursor: "nesw-resize" },
          { key: "se", pos: initialPos.se, cursor: "nwse-resize" },
          { key: "sw", pos: initialPos.sw, cursor: "nesw-resize" },
        ];
      for (const spec of cornerSpecs) {
        const hEl = document.createElement("div");
        hEl.title = "ลากมุมเพื่อย่อ-ขยายอิสระ (กด Shift ค้างเพื่อล็อกสัดส่วน)";
        hEl.style.width = "16px";
        hEl.style.height = "16px";
        hEl.style.touchAction = "none";
        hEl.style.cursor = spec.cursor;
        hEl.style.zIndex = "40";
        hEl.className = "flex items-center justify-center select-none";
        hEl.innerHTML = `<div style="width:12px;height:12px;border-radius:3px;background:#FFFFFF;border:2.5px solid #0F766E;box-shadow:0 2px 6px rgba(15,23,42,0.38);"></div>`;
        attachTransformDrag(hEl, spec.key);
        const mk = new maplibregl.Marker({ element: hEl, anchor: "center" })
          .setLngLat(spec.pos)
          .addTo(map);
        markersByKey[spec.key] = mk;
        elementTransformMarkersRef.current.push(mk);
      }

      const edgeSpecs: Array<{
        key: "n" | "s" | "e" | "w";
        pos: [number, number];
        cursor: string;
      }> = [
          { key: "n", pos: initialPos.n, cursor: "ns-resize" },
          { key: "s", pos: initialPos.s, cursor: "ns-resize" },
          { key: "e", pos: initialPos.e, cursor: "ew-resize" },
          { key: "w", pos: initialPos.w, cursor: "ew-resize" },
        ];
      for (const spec of edgeSpecs) {
        const hEl = document.createElement("div");
        hEl.title = "ลากขอบเพื่อยืด-หดเฉพาะด้านนี้";
        hEl.style.width = "14px";
        hEl.style.height = "14px";
        hEl.style.touchAction = "none";
        hEl.style.cursor = spec.cursor;
        hEl.style.zIndex = "40";
        hEl.className = "flex items-center justify-center select-none";
        hEl.innerHTML = `<div style="width:10px;height:10px;border-radius:9999px;background:#FFFFFF;border:2px solid #0284C7;box-shadow:0 2px 5px rgba(15,23,42,0.32);"></div>`;
        attachTransformDrag(hEl, spec.key);
        const mk = new maplibregl.Marker({ element: hEl, anchor: "center" })
          .setLngLat(spec.pos)
          .addTo(map);
        markersByKey[spec.key] = mk;
        elementTransformMarkersRef.current.push(mk);
      }

      const rotEl = document.createElement("div");
      rotEl.title = "ลากเพื่อหมุนองศา (กด Shift ค้าง = หมุนทีละ 15°)";
      rotEl.style.width = "24px";
      rotEl.style.height = "24px";
      rotEl.style.touchAction = "none";
      rotEl.style.cursor = "grab";
      rotEl.style.zIndex = "40";
      rotEl.className = "flex items-center justify-center select-none";
      rotEl.innerHTML = `<div style="width:22px;height:22px;border-radius:9999px;background:#059669;border:2px solid #FFFFFF;box-shadow:0 2px 8px rgba(15,23,42,0.4);display:flex;align-items:center;justify-content:center;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg></div>`;
      attachTransformDrag(rotEl, "rotate");
      const rotMk = new maplibregl.Marker({ element: rotEl, anchor: "center" })
        .setLngLat(initialPos.rot)
        .addTo(map);
      markersByKey.rotate = rotMk;
      elementTransformMarkersRef.current.push(rotMk);

      syncGuidesAndHandles(initialEl, markersByKey);
    }

    return () => {
      activeElementDragCleanup?.();
      elementMarkerRef.current?.remove();
      elementMarkerRef.current = null;
      for (const m of elementTransformMarkersRef.current) m.remove();
      elementTransformMarkersRef.current = [];
      if (
        !selected3DRef.current &&
        !(selectedGroupIdRef.current && !editingGroupChildIdRef.current) &&
        (multiSelectedIdsRef.current?.size ?? 0) < 2
      ) {
        guideSrc?.setData(EMPTY_FC);
      }
    };
  }, [selectedElementId, selectedElement, mapReady]);

  // Unified Group Transform Box (OBB highlight + 8 Resize Handles + 1 Move + 1 Rotate, 60fps rAF preview)
  // Also renders a dashed bounding box highlight when >= 2 items are multi-selected.
  useEffect(() => {
    const map = mapRef.current;
    for (const m of groupTransformMarkersRef.current) m.remove();
    groupTransformMarkersRef.current = [];

    const guideSrc = map?.getSource("transformGuides") as
      | maplibregl.GeoJSONSource
      | undefined;

    if (!map || !mapReady) return;

    if (!allow3DHandlesAndMarquee) {
      guideSrc?.setData(EMPTY_FC);
      return;
    }

    // Case A: Multi-select bounding box guide (when >= 2 items selected, before grouping)
    if (
      isMultiSelecting &&
      !isUnifiedGroupSelected &&
      overrides3DRef.current
    ) {
      const mMembers = extractMembersByIds(
        overrides3DRef.current,
        multiSelectedIds!,
        effectiveDatasetRef.current?.buildings?.features
      );
      const mBounds = computeGroupBounds(mMembers);
      if (mBounds) {
        guideSrc?.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: [
                  mBounds.nw,
                  mBounds.ne,
                  mBounds.se,
                  mBounds.sw,
                  mBounds.nw,
                ],
              },
            },
          ],
        });
      }
      return;
    }

    // Case B: Unified Group Selection
    const activeGroupId =
      (mode === "customize_3d" || mode === "select") &&
      !isPlacingBlock3D &&
      !editVertices3D &&
      isUnifiedGroupSelected
        ? selectedGroupId
        : null;

    if (!activeGroupId || !overrides3DRef.current) {
      if (!selected3DRef.current && !selectedElementRef.current) {
        guideSrc?.setData(EMPTY_FC);
      }
      return;
    }

    const activeGroup = (overrides3DRef.current.groups || []).find(
      (g) => g.id === activeGroupId
    );
    if (!activeGroup) return;

    const initialMembers = extractGroupMembers(
      overrides3DRef.current,
      activeGroupId
    );
    const initialBounds = computeGroupBounds(
      initialMembers,
      activeGroup.angle_deg
    );
    if (!initialBounds) return;

    const syncGroupGuidesAndHandles = (
      payloadSnap: Map3DOverridesPayload,
      markersByKey: Record<string, maplibregl.Marker>
    ) => {
      const grp = (payloadSnap.groups || []).find((g) => g.id === activeGroupId);
      const members = extractGroupMembers(payloadSnap, activeGroupId);
      const bounds = computeGroupBounds(members, grp?.angle_deg);
      if (!bounds) return null;

      markersByKey.move?.setLngLat(bounds.center);
      markersByKey.nw?.setLngLat(bounds.nw);
      markersByKey.ne?.setLngLat(bounds.ne);
      markersByKey.se?.setLngLat(bounds.se);
      markersByKey.sw?.setLngLat(bounds.sw);
      markersByKey.n?.setLngLat(bounds.n);
      markersByKey.s?.setLngLat(bounds.s);
      markersByKey.e?.setLngLat(bounds.e);
      markersByKey.w?.setLngLat(bounds.w);
      markersByKey.rotate?.setLngLat(bounds.rot);

      guideSrc?.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [
                bounds.nw,
                bounds.ne,
                bounds.se,
                bounds.sw,
                bounds.nw,
              ],
            },
          },
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [bounds.n, bounds.rot],
            },
          },
        ],
      });
      return bounds;
    };

    const isGroupLocked = Boolean(
      readOnly ||
        activeGroup.locked ||
        lockedIdsRef.current?.has(activeGroupId)
    );

    const markersByKey: Record<string, maplibregl.Marker> = {};
    if (isGroupLocked) {
      syncGroupGuidesAndHandles(overrides3DRef.current, markersByKey);
      return () => {
        if (!selected3DRef.current && !selectedElementRef.current) {
          guideSrc?.setData(EMPTY_FC);
        }
      };
    }

    const previewGroupPayloadOnMap = (nextPayload: Map3DOverridesPayload) => {
      const bounds = syncGroupGuidesAndHandles(nextPayload, markersByKey);
      const baseDataset = datasetRef.current;
      if (!baseDataset) return;

      const nextEffective = apply3DOverrides(baseDataset, nextPayload);
      const nextBound = bindMapNodesTo3DBuildings(
        nextEffective,
        nodesListRef.current.filter((n) => n.is_building),
        null,
        null,
        false,
        null
      );

      const bldgSrc = map.getSource("buildings") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (bldgSrc) {
        bldgSrc.setData({
          type: "FeatureCollection",
          features: nextBound.features.map((f) =>
            f.properties.group_id === activeGroupId
              ? { ...f, properties: { ...f.properties, is_selected: true } }
              : f
          ),
        } as unknown as GeoJSON.FeatureCollection);
      }

      const lblSrc = map.getSource("buildingLabels") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (lblSrc) {
        lblSrc.setData({
          type: "FeatureCollection",
          features: nextBound.labelFeatures,
        } as unknown as GeoJSON.FeatureCollection);
      }

      const hasGroupedElements = (nextPayload.custom_elements || []).some(
        (el) => el.group_id === activeGroupId
      );
      if (hasGroupedElements) {
        const elementSourceKeys: Array<
          "parking" | "greens" | "water" | "walkways" | "trees" | "entrances"
        > = ["parking", "greens", "water", "walkways", "trees", "entrances"];
        for (const srcKey of elementSourceKeys) {
          const src = map.getSource(srcKey) as
            | maplibregl.GeoJSONSource
            | undefined;
          const fc = nextEffective[srcKey];
          if (src && fc) {
            src.setData(fc as unknown as GeoJSON.FeatureCollection);
          }
        }
      }

      const grp = (nextPayload.groups || []).find((g) => g.id === activeGroupId);
      const linkedNodeId = grp?.linked_node_id;
      if (linkedNodeId && linkedNodeId > 0 && bounds) {
        updateSingleAdminNodeCoordOnGPU(
          map,
          linkedNodeId,
          bounds.centerLat,
          bounds.centerLng
        );

        const arrivalSrc = map.getSource("adminArrivalLinks") as
          | maplibregl.GeoJSONSource
          | undefined;
        if (arrivalSrc) {
          const byId = new Map(nodesListRef.current.map((n) => [n.id, n]));
          const linkFeatures: GeoJSON.Feature[] = [];
          for (const n of nodesListRef.current) {
            if (
              n.is_building ||
              n.node_type !== "building_entrance" ||
              !n.building_node_id
            ) {
              continue;
            }
            const parent = byId.get(n.building_node_id);
            if (!parent) continue;
            const parentCoord: [number, number] =
              parent.id === linkedNodeId
                ? [bounds.centerLng, bounds.centerLat]
                : [parent.lng, parent.lat];
            linkFeatures.push({
              type: "Feature",
              properties: { arrival_id: n.id, building_id: parent.id },
              geometry: {
                type: "LineString",
                coordinates: [[n.lng, n.lat], parentCoord],
              },
            });
          }
          arrivalSrc.setData({
            type: "FeatureCollection",
            features: linkFeatures,
          });
        }
      }
    };

    type GroupHandleKind =
      | "move"
      | "nw"
      | "ne"
      | "se"
      | "sw"
      | "n"
      | "s"
      | "e"
      | "w"
      | "rotate";

    const canvas = map.getCanvas();
    let activeGroupDragCleanup: (() => void) | null = null;

    const attachGroupHandleDrag = (
      domEl: HTMLDivElement,
      handleKind: GroupHandleKind
    ) => {
      domEl.addEventListener("pointerdown", (ev) => {
        if (ev.button === 2) return;
        const snapPayload = overrides3DRef.current;
        if (!snapPayload) return;
        const snapGroup = (snapPayload.groups || []).find(
          (g) => g.id === activeGroupId
        );
        if (
          !snapGroup ||
          snapGroup.locked ||
          lockedIdsRef.current?.has(activeGroupId)
        ) {
          return;
        }
        const snapMembers = extractGroupMembers(snapPayload, activeGroupId);
        const startBounds = computeGroupBounds(
          snapMembers,
          snapGroup.angle_deg
        );
        if (!startBounds) return;

        ev.stopPropagation();
        ev.preventDefault();
        activeGroupDragCleanup?.();

        const rect = canvas.getBoundingClientRect();
        const startLL = map.unproject([
          ev.clientX - rect.left,
          ev.clientY - rect.top,
        ]);
        const { centerLat, centerLng, widthM, depthM, angleDeg } = startBounds;
        const mPerLat = 111320;
        const mPerLng = Math.max(
          1,
          111320 * Math.cos((centerLat * Math.PI) / 180)
        );
        const rad = (angleDeg * Math.PI) / 180;
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);

        const anchorMap: Record<string, [number, number]> = {
          nw: startBounds.se,
          ne: startBounds.sw,
          se: startBounds.nw,
          sw: startBounds.ne,
          n: startBounds.s,
          s: startBounds.n,
          e: startBounds.w,
          w: startBounds.e,
        };
        const anchorLngLat = anchorMap[handleKind] ?? [centerLng, centerLat];
        const startRotRad = Math.atan2(
          (startLL.lat - centerLat) * mPerLat,
          (startLL.lng - centerLng) * mPerLng
        );

        map.dragPan.disable();
        map.dragRotate.disable();
        map.doubleClickZoom.disable();

        let latestPayload: Map3DOverridesPayload | null = null;
        let rafId: number | null = null;
        let finished = false;

        const onMove = (me: PointerEvent) => {
          me.preventDefault();
          const r = canvas.getBoundingClientRect();
          const currLL = map.unproject([
            me.clientX - r.left,
            me.clientY - r.top,
          ]);

          let nextPayload: Map3DOverridesPayload | null = null;
          if (handleKind === "move") {
            const dLat = currLL.lat - startLL.lat;
            const dLng = currLL.lng - startLL.lng;
            nextPayload = translateGroupPayload(
              snapPayload,
              activeGroupId,
              dLat,
              dLng
            );
          } else if (handleKind === "rotate") {
            const currRotRad = Math.atan2(
              (currLL.lat - centerLat) * mPerLat,
              (currLL.lng - centerLng) * mPerLng
            );
            let deltaDeg = ((currRotRad - startRotRad) * 180) / Math.PI;
            if (me.shiftKey) {
              deltaDeg = Math.round(deltaDeg / 15) * 15;
            }
            nextPayload = rotateGroupPayload(
              snapPayload,
              activeGroupId,
              centerLat,
              centerLng,
              deltaDeg
            );
          } else {
            const dxFromAnchor = (currLL.lng - anchorLngLat[0]) * mPerLng;
            const dyFromAnchor = (currLL.lat - anchorLngLat[1]) * mPerLat;
            const localU = dxFromAnchor * cosA + dyFromAnchor * sinA;
            const localV = -dxFromAnchor * sinA + dyFromAnchor * cosA;

            const isEast =
              handleKind === "ne" || handleKind === "se" || handleKind === "e";
            const isWest =
              handleKind === "nw" || handleKind === "sw" || handleKind === "w";
            const isNorth =
              handleKind === "nw" || handleKind === "ne" || handleKind === "n";
            const isSouth =
              handleKind === "sw" || handleKind === "se" || handleKind === "s";

            const signedW = isEast ? localU : isWest ? -localU : widthM;
            const signedD = isNorth ? localV : isSouth ? -localV : depthM;

            const safeW = Math.max(2, Math.min(260, signedW));
            const safeD = Math.max(2, Math.min(260, signedD));

            let scaleX = isEast || isWest ? safeW / Math.max(2, widthM) : 1;
            let scaleY = isNorth || isSouth ? safeD / Math.max(2, depthM) : 1;

            if (me.shiftKey && (isEast || isWest) && (isNorth || isSouth)) {
              const uniform = Math.max(scaleX, scaleY);
              scaleX = uniform;
              scaleY = uniform;
            }

            nextPayload = scaleGroupPayload(
              snapPayload,
              activeGroupId,
              anchorLngLat[1],
              anchorLngLat[0],
              scaleX,
              scaleY,
              angleDeg
            );
          }

          if (!nextPayload) return;
          latestPayload = nextPayload;
          if (rafId === null) {
            rafId = window.requestAnimationFrame(() => {
              rafId = null;
              if (latestPayload) {
                previewGroupPayloadOnMap(latestPayload);
              }
            });
          }
        };

        const teardown = (commit: boolean) => {
          if (finished) return;
          finished = true;
          activeGroupDragCleanup = null;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          window.removeEventListener("blur", onUp);
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          }
          if (!orbitModeRef.current) {
            map.dragPan.enable();
          }
          map.dragRotate.enable();
          map.doubleClickZoom.enable();
          suppressEmptyClickUntilRef.current = performance.now() + 200;

          if (commit && latestPayload) {
            onBeginTransform3DRef.current?.();
            onLiveTransformGroupRef.current?.(latestPayload);
          }
        };

        const onUp = () => teardown(true);
        activeGroupDragCleanup = () => teardown(false);

        window.addEventListener("pointermove", onMove, { passive: false });
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        window.addEventListener("blur", onUp);
      });
      domEl.addEventListener("mousedown", (ev) => ev.stopPropagation());
      domEl.addEventListener("mouseup", (ev) => ev.stopPropagation());
      domEl.addEventListener("click", (ev) => ev.stopPropagation());
    };

    const moveEl = document.createElement("div");
    moveEl.title = "ลากเพื่อย้ายทั้งกลุ่มพร้อมกัน · ดับเบิลคลิกที่บล็อกเพื่อแก้ไขทีละชั้น";
    moveEl.style.width = "32px";
    moveEl.style.height = "32px";
    moveEl.style.touchAction = "none";
    moveEl.style.zIndex = "42";
    moveEl.className = "flex items-center justify-center select-none";
    moveEl.innerHTML = `<div style="width:30px;height:30px;border-radius:9999px;background:#0F766E;border:2.5px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;cursor:move;"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg></div>`;
    attachGroupHandleDrag(moveEl, "move");
    const moveMk = new maplibregl.Marker({ element: moveEl, anchor: "center" })
      .setLngLat(initialBounds.center)
      .addTo(map);
    markersByKey.move = moveMk;
    groupTransformMarkersRef.current.push(moveMk);

    const cornerSpecs: Array<{
      key: "nw" | "ne" | "se" | "sw";
      pos: [number, number];
      cursor: string;
    }> = [
      { key: "nw", pos: initialBounds.nw, cursor: "nwse-resize" },
      { key: "ne", pos: initialBounds.ne, cursor: "nesw-resize" },
      { key: "se", pos: initialBounds.se, cursor: "nwse-resize" },
      { key: "sw", pos: initialBounds.sw, cursor: "nesw-resize" },
    ];
    for (const spec of cornerSpecs) {
      const hEl = document.createElement("div");
      hEl.title = "ลากมุมเพื่อย่อ-ขยายทั้งกลุ่ม (กด Shift ค้างเพื่อล็อกสัดส่วน)";
      hEl.style.width = "16px";
      hEl.style.height = "16px";
      hEl.style.touchAction = "none";
      hEl.style.cursor = spec.cursor;
      hEl.style.zIndex = "42";
      hEl.className = "flex items-center justify-center select-none";
      hEl.innerHTML = `<div style="width:12px;height:12px;border-radius:3px;background:#FFFFFF;border:2.5px solid #0F766E;box-shadow:0 2px 6px rgba(15,23,42,0.38);"></div>`;
      attachGroupHandleDrag(hEl, spec.key);
      const mk = new maplibregl.Marker({ element: hEl, anchor: "center" })
        .setLngLat(spec.pos)
        .addTo(map);
      markersByKey[spec.key] = mk;
      groupTransformMarkersRef.current.push(mk);
    }

    const edgeSpecs: Array<{
      key: "n" | "s" | "e" | "w";
      pos: [number, number];
      cursor: string;
    }> = [
      { key: "n", pos: initialBounds.n, cursor: "ns-resize" },
      { key: "s", pos: initialBounds.s, cursor: "ns-resize" },
      { key: "e", pos: initialBounds.e, cursor: "ew-resize" },
      { key: "w", pos: initialBounds.w, cursor: "ew-resize" },
    ];
    for (const spec of edgeSpecs) {
      const hEl = document.createElement("div");
      hEl.title = "ลากขอบเพื่อยืด-หดทั้งกลุ่มในแกนนี้";
      hEl.style.width = "14px";
      hEl.style.height = "14px";
      hEl.style.touchAction = "none";
      hEl.style.cursor = spec.cursor;
      hEl.style.zIndex = "42";
      hEl.className = "flex items-center justify-center select-none";
      hEl.innerHTML = `<div style="width:10px;height:10px;border-radius:9999px;background:#FFFFFF;border:2px solid #0284C7;box-shadow:0 2px 5px rgba(15,23,42,0.32);"></div>`;
      attachGroupHandleDrag(hEl, spec.key);
      const mk = new maplibregl.Marker({ element: hEl, anchor: "center" })
        .setLngLat(spec.pos)
        .addTo(map);
      markersByKey[spec.key] = mk;
      groupTransformMarkersRef.current.push(mk);
    }

    const rotEl = document.createElement("div");
    rotEl.title = "ลากเพื่อหมุนทั้งกลุ่มรอบจุดกึ่งกลาง (กด Shift ค้าง = หมุนทีละ 15°)";
    rotEl.style.width = "24px";
    rotEl.style.height = "24px";
    rotEl.style.touchAction = "none";
    rotEl.style.cursor = "grab";
    rotEl.style.zIndex = "42";
    rotEl.className = "flex items-center justify-center select-none";
    rotEl.innerHTML = `<div style="width:22px;height:22px;border-radius:9999px;background:#059669;border:2px solid #FFFFFF;box-shadow:0 2px 8px rgba(15,23,42,0.4);display:flex;align-items:center;justify-content:center;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg></div>`;
    attachGroupHandleDrag(rotEl, "rotate");
    const rotMk = new maplibregl.Marker({ element: rotEl, anchor: "center" })
      .setLngLat(initialBounds.rot)
      .addTo(map);
    markersByKey.rotate = rotMk;
    groupTransformMarkersRef.current.push(rotMk);

    syncGroupGuidesAndHandles(overrides3DRef.current, markersByKey);

    return () => {
      activeGroupDragCleanup?.();
      for (const m of groupTransformMarkersRef.current) m.remove();
      groupTransformMarkersRef.current = [];
      if (!selected3DRef.current && !selectedElementRef.current) {
        guideSrc?.setData(EMPTY_FC);
      }
    };
  }, [
    selectedGroupId,
    editingGroupChildId,
    isUnifiedGroupSelected,
    isMultiSelecting,
    multiSelectedIds,
    overrides3D,
    lockedIds,
    mode,
    readOnly,
    isPlacingBlock3D,
    editVertices3D,
    allow3DHandlesAndMarquee,
    mapReady,
  ]);

  // Clear pending drag overrides whenever switching map versions
  useEffect(() => {
    pendingCommittedCoordsRef.current.clear();
    activeDragCoordRef.current = null;
  }, [mapVersionKey]);

  // Prune pending committed coordinates once base `nodes` reflects the committed move
  useEffect(() => {
    if (pendingCommittedCoordsRef.current.size === 0) return;
    pendingCommittedCoordsRef.current = reconcilePendingNodeCoords(
      nodes,
      pendingCommittedCoordsRef.current
    );
  }, [nodes]);

  // Sync Admin Edges GeoJSON (hidden with EMPTY_FC in Viewer Mode)
  const syncAdminEdgesLayer = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const src = map.getSource("adminEdges") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!src) return;

    if (!visibilityPolicy.showEdges) {
      src.setData(EMPTY_FC);
      return;
    }

    const features = buildEffectiveAdminEdgeFeatures(
      nodes,
      edges,
      pendingCommittedCoordsRef.current,
      activeDragCoordRef.current
    );
    src.setData({ type: "FeatureCollection", features });
  }, [edges, nodes, visibilityPolicy.showEdges]);

  syncAdminEdgesLayerRef.current = syncAdminEdgesLayer;

  useEffect(() => {
    if (!mapReady) return;
    syncAdminEdgesLayer();
  }, [mapReady, syncAdminEdgesLayer]);

  // Sync Editor-only Orange Dashed Association Lines (Orange Arrival Point -> Green Building Center)
  const syncAdminArrivalLinksLayer = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const src = map.getSource("adminArrivalLinks") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!src) return;

    const hideMarkers =
      !visibilityPolicy.showArrivalLinks ||
      (mode === "customize_3d" && !placingArrivalBuilding) ||
      isPlacingBlock3D ||
      editVertices3D;
    if (hideMarkers) {
      src.setData(EMPTY_FC);
      return;
    }

    const features = buildEffectiveAdminArrivalLinkFeatures(
      nodes,
      linkedBuildingNodeIds,
      pendingCommittedCoordsRef.current,
      activeDragCoordRef.current
    );
    src.setData({ type: "FeatureCollection", features });
  }, [
    nodes,
    linkedBuildingNodeIds,
    visibilityPolicy.showArrivalLinks,
    mode,
    placingArrivalBuilding,
    isPlacingBlock3D,
    editVertices3D,
  ]);

  syncAdminArrivalLinksLayerRef.current = syncAdminArrivalLinksLayer;

  useEffect(() => {
    if (!mapReady) return;
    syncAdminArrivalLinksLayer();
  }, [mapReady, syncAdminArrivalLinksLayer, allow3DHandlesAndMarquee]);

  // Sync Survey Tracks Overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const src = map.getSource("adminSurveys") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!src) return;

    if (!showSurveys) {
      src.setData(EMPTY_FC);
      return;
    }

    const features: GeoJSON.Feature[] = [];
    for (const track of surveys) {
      const pts = Array.isArray(track.points_json)
        ? track.points_json.filter(
          (p) =>
            Array.isArray(p) &&
            p.length >= 2 &&
            typeof p[0] === "number" &&
            typeof p[1] === "number"
        )
        : [];
      if (pts.length < 2) continue;
      features.push({
        type: "Feature",
        properties: {
          id: track.id,
          name: track.name,
          color: track.color_hex || "#F97316",
          is_splitting: splitTrackId === track.id,
        },
        geometry: {
          type: "LineString",
          coordinates: pts.map(([lat, lng]) => [lng, lat]),
        },
      });
    }
    src.setData({ type: "FeatureCollection", features });
  }, [surveys, showSurveys, splitTrackId, mapReady]);

  // Sync Freeform Draft Path Preview (Mode: draw_path)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource("adminDraftPath") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!src) return;

    if (!draftPathPoints || draftPathPoints.length === 0) {
      src.setData(EMPTY_FC);
      return;
    }

    const features: GeoJSON.Feature[] = [];
    if (draftPathPoints.length >= 2) {
      features.push({
        type: "Feature",
        properties: { kind: "line" },
        geometry: {
          type: "LineString",
          coordinates: draftPathPoints.map((p) => [p.lng, p.lat]),
        },
      });
    }
    draftPathPoints.forEach((p, idx) => {
      features.push({
        type: "Feature",
        properties: { index: idx + 1 },
        geometry: {
          type: "Point",
          coordinates: [p.lng, p.lat],
        },
      });
    });
    src.setData({ type: "FeatureCollection", features });
  }, [draftPathPoints, mapReady]);

  // Sync Orange Walkway Highlight, Draft Walkway Drawing, and Interactive Vertex Handles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer("covered-walkway-selected")) {
      map.setFilter("covered-walkway-selected", [
        "==",
        ["get", "id"],
        selectedWalkway?.id ?? "__none__",
      ]);
    }
  }, [selectedWalkway?.id, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource("adminDraftWalkway") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!src) return;
    const activePoints = isDrawingWalkway
      ? draftWalkwayPoints
      : pausedDraftWalkwayPoints ?? [];
    const isPausedWalkway = !isDrawingWalkway && activePoints.length > 0;
    if (map.getLayer("admin-draft-walkway-line")) {
      map.setPaintProperty(
        "admin-draft-walkway-line",
        "line-opacity",
        isPausedWalkway ? 0.42 : 0.95
      );
    }
    if (map.getLayer("admin-draft-walkway-points")) {
      map.setPaintProperty(
        "admin-draft-walkway-points",
        "circle-opacity",
        isPausedWalkway ? 0.45 : 1
      );
      map.setPaintProperty(
        "admin-draft-walkway-points",
        "circle-stroke-opacity",
        isPausedWalkway ? 0.45 : 1
      );
    }
    if (activePoints.length === 0) {
      src.setData(EMPTY_FC);
      return;
    }
    const features: GeoJSON.Feature[] = [];
    if (activePoints.length >= 2) {
      features.push({
        type: "Feature",
        properties: { kind: "line" },
        geometry: {
          type: "LineString",
          coordinates: activePoints,
        },
      });
    }
    activePoints.forEach((pt, idx) => {
      features.push({
        type: "Feature",
        properties: { index: idx + 1 },
        geometry: { type: "Point", coordinates: pt },
      });
    });
    src.setData({ type: "FeatureCollection", features });
  }, [isDrawingWalkway, draftWalkwayPoints, pausedDraftWalkwayPoints, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    for (const m of walkwayVertexMarkersRef.current) m.remove();
    walkwayVertexMarkersRef.current = [];

    if (
      readOnly ||
      !allow3DHandlesAndMarquee ||
      !map ||
      !mapReady ||
      !selectedWalkway ||
      selectedWalkway.coordinates.length < 2
    ) {
      return;
    }

    const coords = selectedWalkway.coordinates;
    const canvas = map.getCanvas();

    // 1. Draggable Orange Vertex Handles (right-click to remove bend if > 2 points)
    coords.forEach(([vLng, vLat], idx) => {
      const el = document.createElement("div");
      el.title = `จุดที่ ${idx + 1} — ลากเพื่อดัดเส้นส้ม${coords.length > 2 ? " (คลิกขวาเพื่อลบจุดนี้)" : ""
        }`;
      el.style.width = "18px";
      el.style.height = "18px";
      el.style.touchAction = "none";
      el.className = "flex items-center justify-center select-none";
      el.innerHTML = `<div style="width:16px;height:16px;border-radius:9999px;background:#EA580C;border:2.5px solid #FFFFFF;box-shadow:0 2px 8px rgba(15,23,42,0.45);cursor:grab;"></div>`;

      el.addEventListener("pointerdown", (ev) => {
        if (ev.button === 2) return;
        ev.stopPropagation();
        ev.preventDefault();
        map.dragPan.disable();
        map.dragRotate.disable();
        map.doubleClickZoom.disable();
        onBeginTransform3DRef.current?.();
        const baseCoords = coords.map(([a, b]) => [a, b] as [number, number]);

        const onMove = (me: PointerEvent) => {
          me.preventDefault();
          const r = canvas.getBoundingClientRect();
          const ll = map.unproject([me.clientX - r.left, me.clientY - r.top]);
          const next = baseCoords.map(([a, b]) => [a, b] as [number, number]);
          next[idx] = [Number(ll.lng.toFixed(6)), Number(ll.lat.toFixed(6))];
          onLiveWalkwayCoordsChangeRef.current?.(next);
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          map.dragPan.enable();
          map.dragRotate.enable();
          map.doubleClickZoom.enable();
        };
        window.addEventListener("pointermove", onMove, { passive: false });
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      });

      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (coords.length <= 2) return;
        onBeginTransform3DRef.current?.();
        const next = coords.filter((_, i) => i !== idx);
        onLiveWalkwayCoordsChangeRef.current?.(next);
      });
      el.addEventListener("click", (ev) => ev.stopPropagation());

      const marker = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([vLng, vLat])
        .addTo(map);
      walkwayVertexMarkersRef.current.push(marker);
    });

    // 2. Clickable "+" Midpoint Handles to insert new bend vertices along the orange line
    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i];
      const b = coords[i + 1];
      const midLng = Number(((a[0] + b[0]) / 2).toFixed(6));
      const midLat = Number(((a[1] + b[1]) / 2).toFixed(6));

      const mel = document.createElement("button");
      mel.type = "button";
      mel.title = "คลิกเพื่อเพิ่มจุดหักมุมใหม่บนเส้นส้ม";
      mel.style.width = "16px";
      mel.style.height = "16px";
      mel.className = "flex items-center justify-center select-none cursor-pointer";
      mel.innerHTML = `<div style="width:15px;height:15px;border-radius:9999px;background:rgba(255,255,255,0.95);border:1.8px solid #EA580C;color:#EA580C;font-size:11px;font-weight:800;line-height:1;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(15,23,42,0.35);">+</div>`;
      mel.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onBeginTransform3DRef.current?.();
        const next = [...coords];
        next.splice(i + 1, 0, [midLng, midLat]);
        onLiveWalkwayCoordsChangeRef.current?.(next);
      });

      const mMarker = new maplibregl.Marker({ element: mel, anchor: "center" })
        .setLngLat([midLng, midLat])
        .addTo(map);
      walkwayVertexMarkersRef.current.push(mMarker);
    }

    return () => {
      for (const m of walkwayVertexMarkersRef.current) m.remove();
      walkwayVertexMarkersRef.current = [];
    };
  }, [selectedWalkway, mapReady, readOnly, allow3DHandlesAndMarquee]);

  // Keep nodeByIdRef synced for O(1) GPU canvas hit-tests & drag callbacks
  useEffect(() => {
    nodeByIdRef.current = nodeById;
  }, [nodeById]);

  const shouldShowNodesNow =
    visibilityPolicy.showNodes &&
    !(mode === "customize_3d" && !placingArrivalBuilding) &&
    !isPlacingBlock3D &&
    !editVertices3D;

  // Sync MapLibre layer visibility for Viewer Mode vs Edit Mode vs Hide All Nodes vs Road Focus Mode (re-run on style.load too)
  const syncAdminLayerVisibility = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const focus = getWalkwayOverlayFocusConfig(mode);
    const setVisibilitySafe = (layerId: string, visible: boolean) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(
          layerId,
          "visibility",
          visible ? "visible" : "none"
        );
      }
    };

    for (const id of ADMIN_NODE_LAYER_IDS) {
      const visible =
        id === "admin-nodes-circle"
          ? shouldShowNodesNow
          : id === "admin-nodes-hitbox"
            ? shouldShowNodesNow && focus.showHitboxLayers
            : shouldShowNodesNow && focus.showNodeHalos;
      setVisibilitySafe(id, visible);
    }
    for (const id of ADMIN_EDGE_LAYER_IDS) {
      const visible =
        id === "admin-edges-hitbox" ||
        id === "admin-split-edge-highlight" ||
        id === "admin-split-edge-dot"
          ? visibilityPolicy.showEdges && focus.showHitboxLayers
          : visibilityPolicy.showEdges;
      setVisibilitySafe(id, visible);
    }
    if (focus.lockWalkwaysAndNodes) {
      const splitSrc = map.getSource("adminSplitEdgeHover") as
        | maplibregl.GeoJSONSource
        | undefined;
      splitSrc?.setData(EMPTY_FC);
    }
    setVisibilitySafe(
      "admin-arrival-links",
      visibilityPolicy.showArrivalLinks && shouldShowNodesNow
    );
    for (const id of ADMIN_EDIT_ONLY_GUIDE_LAYER_IDS) {
      setVisibilitySafe(id, visibilityPolicy.allowEditInteractions);
    }
  }, [
    mode,
    shouldShowNodesNow,
    visibilityPolicy.showEdges,
    visibilityPolicy.showArrivalLinks,
    visibilityPolicy.allowEditInteractions,
  ]);

  // Sync GPU WebGL Admin Nodes GeoJSON (0 DOM markers, 60 FPS GPU circle layers)
  const syncAdminNodesLayer = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const src = map.getSource("adminNodes") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!src) return;

    if (!shouldShowNodesNow) {
      adminNodesFeaturesRef.current = [];
      src.setData(EMPTY_FC);
      hoveredNodeIdRef.current = null;
      if (map.getLayer("admin-nodes-hover-halo")) {
        map.setFilter("admin-nodes-hover-halo", ["==", ["get", "id"], -1]);
      }
      setHoveredNodeTooltip(null);
      if (visibilityPolicy.isViewerMode || hideAllNodes) {
        map.getCanvas().style.cursor = "";
      }
      return;
    }

    const typeColor: Record<string, string> = {
      building_entrance: "#F97316",
      indoor_walkway: "#7C3AED",
      elevator: "#9333EA",
      stairs: "#6366F1",
    };
    const nodeTypeLabel: Record<string, string> = {
      building_entrance: "จุดถึงอาคาร (สีส้ม)",
      indoor_walkway: "ทางเดินในอาคาร",
      elevator: "ลิฟต์",
      stairs: "บันได",
    };

    const features: GeoJSON.Feature[] = [];
    for (const node of nodes) {
      // Dynamic Green-Dot Binding Rule: render Green building-center dots ONLY for buildings linked to a placed 3D block
      if (
        node.is_building &&
        linkedBuildingNodeIds &&
        !linkedBuildingNodeIds.has(node.id)
      ) {
        continue;
      }

      const isSelectedSource = selectedSourceNodeId === node.id;
      const isArrivalPoint =
        !node.is_building && node.node_type === "building_entrance";
      const isIndoorNode =
        !node.is_building && !isArrivalPoint && Boolean(node.building_node_id);
      const linkedBuilding = node.building_node_id
        ? nodeById.get(node.building_node_id)
        : undefined;
      const isNodeDisabled =
        node.is_active === false ||
        (isArrivalPoint && linkedBuilding?.is_active === false);
      const isInteractiveNode =
        mode !== "edit_roads" && isRouteNodeInteractive(node, routeOnlyMode);

      const tier: AdminNodeVisualTier = node.is_building
        ? "building"
        : isArrivalPoint
          ? "arrival"
          : isIndoorNode
            ? "indoor"
            : "junction";

      const color = isSelectedSource
        ? "#F59E0B"
        : mode === "delete"
          ? "#DC2626"
          : node.is_building
            ? isNodeDisabled
              ? "#64748B"
              : "#0F766E"
            : isArrivalPoint
              ? isNodeDisabled
                ? "#94A3B8"
                : "#F97316"
              : typeColor[node.node_type || ""] ||
                (isIndoorNode ? "#7C3AED" : "#2563EB");

      const baseTitle = isArrivalPoint
        ? isNodeDisabled
          ? `ปิดใช้งานชั่วคราว: ${linkedBuilding?.name || node.name || `อาคาร #${node.building_node_id ?? node.id}`}`
          : `จุดหมาย: ${linkedBuilding?.name || node.name || `อาคาร #${node.building_node_id ?? node.id}`}`
        : `#${node.id} ${node.name || (node.is_building ? "จุดกึ่งกลางอาคาร" : "จุดเส้นทางเดิน")}`;
      const tooltip = `${baseTitle}${isArrivalPoint ? ` (#${node.id})` : ""}${
        node.floor ? ` · ชั้น ${node.floor}` : ""
      }${
        !isArrivalPoint && node.building_node_id
          ? ` · ${linkedBuilding?.name || `อาคาร #${node.building_node_id}`}`
          : ""
      }${
        !isArrivalPoint && nodeTypeLabel[node.node_type || ""]
          ? ` · ${nodeTypeLabel[node.node_type || ""]}`
          : ""
      }`;

      const effectiveCoord = resolveEffectiveNodeCoord(
        node,
        pendingCommittedCoordsRef.current,
        activeDragCoordRef.current
      );

      features.push({
        type: "Feature",
        properties: {
          id: node.id,
          tier,
          color,
          opacity: isInteractiveNode ? 1 : 0.32,
          is_interactive: isInteractiveNode,
          is_selected: isSelectedSource,
          is_arrival: isArrivalPoint,
          is_disabled: isNodeDisabled,
          route_only_glow: routeOnlyMode && isInteractiveNode,
          tooltip,
        },
        geometry: {
          type: "Point",
          coordinates: [effectiveCoord.lng, effectiveCoord.lat],
        },
      });
    }

    if (mode === "edit_roads") {
      hoveredNodeIdRef.current = null;
      if (map.getLayer("admin-nodes-hover-halo")) {
        map.setFilter("admin-nodes-hover-halo", ["==", ["get", "id"], -1]);
      }
      setHoveredNodeTooltip(null);
    }

    adminNodesFeaturesRef.current = features;
    src.setData({ type: "FeatureCollection", features });
  }, [
    shouldShowNodesNow,
    visibilityPolicy.isViewerMode,
    hideAllNodes,
    nodes,
    nodeById,
    linkedBuildingNodeIds,
    selectedSourceNodeId,
    mode,
    routeOnlyMode,
  ]);

  syncAdminLayerVisibilityRef.current = syncAdminLayerVisibility;
  syncAdminNodesLayerRef.current = syncAdminNodesLayer;

  useEffect(() => {
    if (!mapReady) return;
    syncAdminLayerVisibility();
    syncAdminNodesLayer();
  }, [mapReady, syncAdminLayerVisibility, syncAdminNodesLayer]);

  // Smooth 60 FPS Single-Node Dragging via MapLibre canvas pointer events + rAF GPU GeoJSON update (0 DOM markers)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const canDragNodes =
      !roadStudio &&
      mode !== "edit_roads" &&
      !readOnly &&
      shouldShowNodesNow &&
      visibilityPolicy.allowRouteNodeClick &&
      (mode === "select" || mode === "add_node") &&
      !isDrawingWalkway &&
      !placingArrivalBuilding;

    if (!canDragNodes) return;

    const canvas = map.getCanvas();
    let activeCleanup: (() => void) | null = null;

    const handlePointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || ev.shiftKey || orbitModeRef.current) return;
      if (!map.getLayer("admin-nodes-hitbox")) return;

      const rect = canvas.getBoundingClientRect();
      const pt: [number, number] = [
        ev.clientX - rect.left,
        ev.clientY - rect.top,
      ];
      const hits = map.queryRenderedFeatures(pt, {
        layers: ["admin-nodes-hitbox"],
      });

      let targetNode: MapNode | null = null;
      for (const feat of hits) {
        if (!feat.properties?.is_interactive) continue;
        const nId = Number(feat.properties?.id);
        const candidate = nodeByIdRef.current.get(nId);
        // Green building center dots remain strictly locked to their 3D building centroid
        if (candidate && !candidate.is_building) {
          targetNode = candidate;
          break;
        }
      }
      if (!targetNode) return;

      const dragNode = targetNode;
      const initialCoord = resolveEffectiveNodeCoord(
        dragNode,
        pendingCommittedCoordsRef.current,
        activeDragCoordRef.current
      );
      const startX = ev.clientX;
      const startY = ev.clientY;
      let isDragging = false;
      let latestLat = initialCoord.lat;
      let latestLng = initialCoord.lng;
      let rafId: number | null = null;
      let finished = false;

      const flushGPUDragCoords = (active: ActiveNodeDragCoord | null) => {
        updateSingleAdminNodeCoordOnGPU(map, dragNode.id, latestLat, latestLng);

        const edgeSrc = map.getSource("adminEdges") as
          | maplibregl.GeoJSONSource
          | undefined;
        if (edgeSrc) {
          const edgeFeatures = buildEffectiveAdminEdgeFeatures(
            nodesListRef.current,
            edgesListRef.current,
            pendingCommittedCoordsRef.current,
            active
          );
          edgeSrc.setData({ type: "FeatureCollection", features: edgeFeatures });
        }

        const arrivalSrc = map.getSource("adminArrivalLinks") as
          | maplibregl.GeoJSONSource
          | undefined;
        if (arrivalSrc) {
          const linkFeatures = buildEffectiveAdminArrivalLinkFeatures(
            nodesListRef.current,
            linkedBuildingNodeIdsRef.current,
            pendingCommittedCoordsRef.current,
            active
          );
          arrivalSrc.setData({
            type: "FeatureCollection",
            features: linkFeatures,
          });
        }
      };

      const applyLiveGPUDragFrame = () => {
        rafId = null;
        const active: ActiveNodeDragCoord = {
          nodeId: dragNode.id,
          lat: latestLat,
          lng: latestLng,
        };
        activeDragCoordRef.current = active;
        flushGPUDragCoords(active);

        setDraggingNodeInfo({
          id: dragNode.id,
          name: dragNode.name || "จุดแยกทางเดิน",
          lat: latestLat,
          lng: latestLng,
        });
      };

      const onMove = (me: PointerEvent) => {
        if (!isDragging) {
          if (Math.hypot(me.clientX - startX, me.clientY - startY) < 5) {
            return;
          }
          isDragging = true;
          map.dragPan.disable();
          map.dragRotate.disable();
          map.doubleClickZoom.disable();
          canvas.style.cursor = "grabbing";
          setHoveredNodeTooltip(null);
        }
        me.preventDefault();
        const r = canvas.getBoundingClientRect();
        const ll = map.unproject([me.clientX - r.left, me.clientY - r.top]);
        latestLat = Number(ll.lat.toFixed(6));
        latestLng = Number(ll.lng.toFixed(6));
        if (rafId === null) {
          rafId = window.requestAnimationFrame(applyLiveGPUDragFrame);
        }
      };

      const finishDrag = (commit: boolean) => {
        if (finished) return;
        finished = true;
        activeCleanup = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("blur", onCancel);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        activeDragCoordRef.current = null;
        if (isDragging) {
          if (!orbitModeRef.current) {
            map.dragPan.enable();
          }
          map.dragRotate.enable();
          map.doubleClickZoom.enable();
          canvas.style.cursor =
            modeRef.current === "add_node" ? "crosshair" : "";
          setDraggingNodeInfo(null);
          // Suppress follow-up map click for 180ms so releasing a drag never opens node modal
          const suppressUntil = performance.now() + 180;
          suppressNodeClickUntilRef.current = suppressUntil;
          suppressEmptyClickUntilRef.current = suppressUntil;
          if (commit) {
            const committedLat = latestLat;
            const committedLng = latestLng;
            // Lock this node's committed coordinate immediately so consecutive drags of other nodes
            // never snap this node or its connected edges back to stale pre-drag coordinates.
            pendingCommittedCoordsRef.current.set(dragNode.id, {
              lat: committedLat,
              lng: committedLng,
            });
            // Flush final pointerup coordinates to GPU sources synchronously
            flushGPUDragCoords(null);
            const maybePromise = onDragNodeEndRef.current?.(
              dragNode,
              committedLat,
              committedLng
            );
            if (
              maybePromise &&
              typeof (maybePromise as Promise<unknown>).then === "function"
            ) {
              void (maybePromise as Promise<boolean | void>).then((ok) => {
                if (ok !== false) return;
                const currentPending = pendingCommittedCoordsRef.current.get(
                  dragNode.id
                );
                if (
                  currentPending &&
                  Math.abs(currentPending.lat - committedLat) < 1e-6 &&
                  Math.abs(currentPending.lng - committedLng) < 1e-6
                ) {
                  pendingCommittedCoordsRef.current.delete(dragNode.id);
                  syncAdminNodesLayerRef.current?.();
                  syncAdminEdgesLayerRef.current?.();
                  syncAdminArrivalLinksLayerRef.current?.();
                }
              });
            }
          } else {
            // Cancelled mid-drag (blur/unmount/mode switch): restore all GPU layers cleanly
            syncAdminNodesLayerRef.current?.();
            syncAdminEdgesLayerRef.current?.();
            syncAdminArrivalLinksLayerRef.current?.();
          }
        }
      };

      const onUp = () => finishDrag(true);
      const onCancel = () => finishDrag(false);
      activeCleanup = () => finishDrag(false);

      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("blur", onCancel);
    };

    canvas.addEventListener("pointerdown", handlePointerDown);
    return () => {
      canvas.removeEventListener("pointerdown", handlePointerDown);
      activeCleanup?.();
    };
  }, [
    mapReady,
    readOnly,
    shouldShowNodesNow,
    visibilityPolicy.allowRouteNodeClick,
    roadStudio,
    mode,
    isDrawingWalkway,
    placingArrivalBuilding,
    updateSingleAdminNodeCoordOnGPU,
  ]);

  const handleToggleTilt = useCallback(() => {
    const map = mapRef.current;
    const next = !isTilted3D;
    setIsTilted3D(next);
    map?.easeTo({
      pitch: next ? DEFAULT_3D_PITCH : 0,
      bearing: next ? DEFAULT_3D_BEARING : 0,
      duration: 450,
    });
  }, [isTilted3D]);

  const handleResetView = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setIsTilted3D(true);
    map.easeTo({
      center: dataset?.meta.center || DEFAULT_3D_CENTER,
      zoom: DEFAULT_3D_ZOOM,
      pitch: DEFAULT_3D_PITCH,
      bearing: DEFAULT_3D_BEARING,
      duration: 550,
    });
  }, [dataset]);

  return (
    <div className="relative w-full h-full bg-[#E6EDF4]">
      <div ref={containerRef} className="w-full h-full" />

      {hoveredNodeTooltip && !draggingNodeInfo && shouldShowNodesNow && (
        <div
          style={{
            left: hoveredNodeTooltip.x,
            top: Math.max(12, hoveredNodeTooltip.y - 14),
          }}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full z-[425] max-w-[260px] truncate rounded-lg bg-slate-900/92 text-white px-2.5 py-1 shadow-lg border border-white/10 text-[11px] font-semibold"
        >
          {hoveredNodeTooltip.label}
        </div>
      )}

      {draggingNodeInfo && (
        <div className="pointer-events-none absolute bottom-14 left-1/2 -translate-x-1/2 z-[430] rounded-full bg-slate-900/92 text-white px-4 py-1.5 shadow-xl border border-white/15 flex items-center gap-2 text-xs font-semibold whitespace-nowrap">
          <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shrink-0" />
          <span className="truncate max-w-[180px]">
            กำลังย้าย #{draggingNodeInfo.id} {draggingNodeInfo.name}
          </span>
          <span className="font-mono text-[11px] text-sky-200 tabular-nums">
            {draggingNodeInfo.lat.toFixed(6)}, {draggingNodeInfo.lng.toFixed(6)}
          </span>
        </div>
      )}

      {!mapReady && (
        <div className="absolute inset-0 z-10 bg-[#E6EDF4] flex flex-col items-center justify-center gap-2 text-slate-600">
          <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
          <span className="text-sm font-semibold">
            กำลังเปิดแผนที่จัดการข้อมูล 3D...
          </span>
        </div>
      )}

      {/* Floating Banner while placing an Orange Building Arrival Point */}
      {placingArrivalBuilding && !readOnly && (
        <div className="absolute top-[70px] left-1/2 -translate-x-1/2 z-[450] pointer-events-auto max-w-[92vw] rounded-2xl bg-orange-600 text-white shadow-xl border border-orange-400/70 px-3.5 py-2 flex items-center gap-2.5 text-xs font-semibold">
          <MapPin className="w-4 h-4 shrink-0" />
          <span className="truncate">
            คลิกตรงประตูทางเข้า/จุดรับส่งของ{" "}
            <strong className="font-bold">{placingArrivalBuilding.name}</strong>{" "}
            เพื่อวางจุดถึงอาคาร (สีส้ม)
          </span>
          {onCancelPlacementArrival && (
            <button
              type="button"
              onClick={onCancelPlacementArrival}
              className="ml-1 px-2 py-0.5 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
            >
              ยกเลิก
            </button>
          )}
        </div>
      )}

      {/* Top-Right Collapsible Layers Popover (collapsed by default for clean full-viewport canvas) */}
      <div
        ref={controlsPopoverRef}
        className="absolute top-[70px] right-3 z-[400] flex flex-col items-end gap-2"
      >
        <div className="relative">
          <button
            type="button"
            onClick={() => setControlsOpen((prev) => !prev)}
            title="ชั้นข้อมูลและการแสดงผลแผนที่"
            aria-label="ชั้นข้อมูลและการแสดงผลแผนที่"
            aria-expanded={controlsOpen}
            className={`w-10 h-10 rounded-xl border shadow-md flex items-center justify-center transition-colors cursor-pointer ${controlsOpen || translucentBuildings || !isTilted3D
              ? "bg-[#0F766E] border-[#0F766E] text-white"
              : "bg-white/95 backdrop-blur border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
          >
            <Layers className="w-4 h-4" />
          </button>

          {controlsOpen && (
            <div className="absolute top-0 right-12 w-64 rounded-2xl bg-white/98 backdrop-blur border border-slate-200 shadow-xl p-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#0F172A]">
                  ชั้นข้อมูลและการแสดงผล
                </span>
                <button
                  type="button"
                  onClick={() => setControlsOpen(false)}
                  aria-label="ปิดแผงควบคุม"
                  className="w-6 h-6 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* 3-Mode Map Switcher */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("3d");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${mapViewMode === "3d"
                    ? "bg-[#0F766E] text-white shadow-xs"
                    : "text-slate-600 hover:bg-white"
                    }`}
                >
                  <Box className="w-3.5 h-3.5" />
                  <span>3D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("satellite");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${mapViewMode === "satellite"
                    ? "bg-[#0F766E] text-white shadow-xs"
                    : "text-slate-600 hover:bg-white"
                    }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>ดาวเทียม</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("street");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${mapViewMode === "street"
                    ? "bg-[#0F766E] text-white shadow-xs"
                    : "text-slate-600 hover:bg-white"
                    }`}
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>ถนน</span>
                </button>
              </div>

              {/* 3D Tools & Refresh */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleTilt}
                  className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${!isTilted3D
                    ? "bg-teal-50 border-teal-200 text-[#0F766E]"
                    : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                >
                  <Box className="w-3.5 h-3.5" />
                  <span>{isTilted3D ? "มุมบน 2D" : "เอียง 3D"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTranslucentBuildings((prev) => !prev)}
                  className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${translucentBuildings
                    ? "bg-[#0F766E] border-[#0F766E] text-white"
                    : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>โปร่งแสงตึก</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleResetView();
                    setControlsOpen(false);
                  }}
                  className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>รีเซ็ตมุมกล้อง</span>
                </button>

                {onRefresh && (
                  <button
                    type="button"
                    onClick={() => {
                      onRefresh();
                      setControlsOpen(false);
                    }}
                    disabled={isRefreshing}
                    className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                    />
                    <span>รีเฟรช</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Zoom (+ / -) & Compass Control Stack (aligned directly under Layer button, shifts left automatically when 3D Studio opens) */}
        <div
          className="w-10 rounded-xl bg-white/95 backdrop-blur border border-slate-200 shadow-md overflow-hidden flex flex-col divide-y divide-slate-200/80"
          role="group"
          aria-label="ควบคุมการซูมและทิศทางแผนที่"
        >
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn({ duration: 220 })}
            title="ซูมเข้า (+)"
            aria-label="ซูมเข้า"
            className="w-10 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-50 hover:text-[#0F766E] active:bg-slate-100 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut({ duration: 220 })}
            title="ซูมออก (-)"
            aria-label="ซูมออก"
            className="w-10 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-50 hover:text-[#0F766E] active:bg-slate-100 transition-colors cursor-pointer"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const map = mapRef.current;
              if (!map) return;
              if (Math.abs(map.getBearing()) > 1) {
                map.easeTo({ bearing: 0, duration: 350 });
              } else {
                map.easeTo({
                  bearing: 0,
                  pitch: map.getPitch() > 10 ? 0 : DEFAULT_3D_PITCH,
                  duration: 350,
                });
              }
            }}
            title={`เข็มทิศ (${bearingDeg}°) — คลิกเพื่อรีเซ็ตทิศเหนือ`}
            aria-label="รีเซ็ตทิศเหนือ"
            className="w-10 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-50 hover:text-[#0F766E] active:bg-slate-100 transition-colors cursor-pointer"
          >
            <Compass
              className="w-4 h-4 transition-transform duration-150"
              style={{ transform: `rotate(${-bearingDeg}deg)` }}
            />
          </button>
        </div>
      </div>

      {/* Bottom-Left Collapsible Legend ("คำอธิบายสี") — collapsed by default */}
      <div
        ref={legendPopoverRef}
        className="absolute bottom-4 left-3 z-[400]"
      >
        {legendOpen && (
          <div className="mb-2 w-72 rounded-2xl bg-white/98 backdrop-blur border border-slate-200 shadow-lg p-3 space-y-2 text-xs font-semibold text-slate-700">
            <div className="flex items-center justify-between pb-1 border-b border-slate-100">
              <span className="text-[#0F172A] font-bold">คำอธิบายสีแผนที่</span>
              <button
                type="button"
                onClick={() => setLegendOpen(false)}
                aria-label="ปิดคำอธิบายสี"
                className="w-6 h-6 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1.5 leading-snug">
              {visibilityPolicy.isViewerMode ? (
                <>
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-sm bg-[#EF4444] border border-white shadow-xs inline-block shrink-0" />
                    <span>อาคารฉุกเฉิน / ผู้ป่วยนอกหลัก</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-sm bg-[#60A5FA] border border-white shadow-xs inline-block shrink-0" />
                    <span>อาคารบริการทางการแพทย์</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-sm bg-[#86EFAC] border border-white shadow-xs inline-block shrink-0" />
                    <span>พื้นที่สีเขียว / สวน</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-sm bg-[#DCE5EF] border border-[#2563EB] inline-block shrink-0" />
                    <span>ลานจอดรถ</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-sm bg-[#BAE6FD] border border-[#0284C7] inline-block shrink-0" />
                    <span>สระน้ำ</span>
                  </span>
                </>
              ) : (
                <>
                  <span className="flex items-start gap-2">
                    <span className="w-2.5 h-2.5 mt-0.5 rounded-full bg-[#2563EB] border border-white shadow-xs inline-block shrink-0" />
                    <span>สีฟ้า: จุดเส้นทางเดิน (คลิกเปลี่ยนเป็นจุดหมายได้)</span>
                  </span>
                  <span className="flex items-start gap-2">
                    <span className="w-3 h-3 mt-0.5 rounded-full bg-[#F97316] border-2 border-white ring-1 ring-orange-400 inline-block shrink-0" />
                    <span>สีส้ม: จุดหมาย / จุดถึงอาคาร</span>
                  </span>
                  <span className="flex items-start gap-2">
                    <span className="w-3 h-3 mt-0.5 rounded-full bg-[#0F766E] border border-white shadow-xs inline-block shrink-0" />
                    <span>สีเขียว: จุดกึ่งกลางตึกที่ผูกฐานข้อมูล (แสดงเฉพาะบล็อกที่ผูกข้อมูลตึก)</span>
                  </span>
                  <span className="flex items-center gap-2 pt-1 border-t border-slate-100">
                    <span className="w-4 border-t-2 border-dashed border-[#F97316] inline-block shrink-0" />
                    <span>เส้นประสีส้ม: เชื่อมจุดหมายกับอาคาร (เฉพาะหน้าแก้ไข)</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-1 bg-[#0EA5E9] inline-block rounded shrink-0" />
                    <span>เส้นทางเดินเปิดใช้งาน</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="w-4 border-t-2 border-dashed border-[#DC2626] inline-block shrink-0" />
                    <span>เส้นทางปิดปรับปรุง</span>
                  </span>
                  {showSurveys && (
                    <span className="flex items-center gap-2">
                      <span className="w-4 h-1 bg-[#F97316] inline-block rounded shrink-0" />
                      <span>Survey Track</span>
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLegendOpen((prev) => !prev)}
            title="คำอธิบายสี"
            aria-expanded={legendOpen}
            className={`h-9 px-3 rounded-xl border shadow-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${legendOpen
              ? "bg-[#0F766E] border-[#0F766E] text-white"
              : "bg-white/95 backdrop-blur border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
          >
            <Info className="w-3.5 h-3.5" />
            <span>คำอธิบายสี</span>
          </button>
        </div>
      </div>
    </div>
  );
}
