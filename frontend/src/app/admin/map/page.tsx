"use client";

import { RoadLayers, RoadProperties, useRoadStudio } from "@/components/admin/RoadStudio";
import { roadFields, roadSaveState, sameRoads, type RoadEdits } from "@/lib/visualRoads";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import { CONFIRM_DIALOG_CLASSES } from "@/utils/confirmDialogConfig";
import { useAdminToast } from "@/components/providers/AdminToastProvider";
import { useUnsavedGuard } from "@/components/providers/UnsavedChangesProvider";
import {
  Accessibility,
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ArrowUpFromLine,
  Box,
  Building,
  Building2,
  Car,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  CopyPlus,
  Crosshair,
  DoorOpen,
  ExternalLink,
  Eye,
  EyeOff,
  Footprints,
  GitBranch,
  GitMerge,
  Globe,
  Group,
  Info,
  Keyboard,
  Layers,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MapPinPlus,
  Maximize2,
  Minimize2,
  MousePointer2,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  Pencil,
  Pentagon,
  Plus,
  Power,
  Redo2,
  Road,
  Repeat,
  RotateCcw,
  RotateCw,
  Route,
  Save,
  Scissors,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sprout,
  ToggleLeft,
  Trash2,
  TreePine,
  Type,
  Umbrella,
  Undo2,
  Ungroup,
  Unlock,
  Upload,
  UploadCloud,
  Waves,
  X,
} from "lucide-react";
import {
  api,
  extractApiError,
  type Category,
  type MapEdge,
  type MapNode,
  type MapVersion,
  type SurveyTrack,
  type UploadResponse,
} from "@/lib/api";
import BuildingPicker3D from "@/components/admin/BuildingPicker3D";
import StudioLayersTab, {
  type StudioLayerItem,
} from "@/components/admin/StudioLayersTab";
import StudioColorPalette from "@/components/admin/StudioColorPalette";
import InlineNumberInput from "@/components/admin/InlineNumberInput";
import GraphHealthModal, {
  analyzeRoutingGraphHealth,
} from "@/components/admin/GraphHealthModal";
import MapEditorToolbar from "@/components/admin/MapEditorToolbar";
import SearchableBuildingSelect from "@/components/admin/SearchableBuildingSelect";
import PlaceBuildingModal from "@/components/admin/PlaceBuildingModal";
import type {
  AdminEditorMode,
  DraftPathPoint,
} from "@/components/maps/AdminMapEditor";
import {
  EMPTY_MAP_3D_OVERRIDES,
  WALL_MAP_COLOR_PRESETS,
  computeElementAreaMetrics,
  computePlaced3DBuildingNodeIds,
  createRectBuildingRing,
  inferHeightFromBuilding,
  normalizeBuildingOpacity,
  ringCentroid,
  rotatePolygonRingAroundCenter,
  scalePolygonRingAroundAnchor,
  type Building3DOverride,
  type Building3DProps,
  type Custom3DPart,
  type CustomMapElement,
  type CustomMapElementKind,
  type Map3DGroup,
  type Map3DOverridesPayload,
  type MapViewMode,
  type SakonHospital3DDataset,
  type WalkwayLineOverride,
} from "@/lib/hospital3d";
import {
  adjustGroupVerticalPayload,
  applyColorToGroupMembers,
  computeGroupBounds,
  computeGroupCentroidFromPayload,
  createFlatGroupInPayload,
  duplicateGroupInPayload,
  extractGroupMembers,
  isColorableGroupMember,
  pruneEmptyGroups,
  rotateGroupPayload,
  scaleGroupPayload,
  toggleMultiSelection,
  translateGroupPayload,
  ungroupInPayload,
} from "@/utils/group3dMath";
import { calculateDistanceMeters } from "@/lib/hospital";
import {
  filterBuildingNodes,
  formatLiveVersionDisplayName,
} from "@/utils/adminHelpers";
import {
  HIDE_ALL_NODES_STORAGE_KEY,
  getSelectClickTargetPolicy,
  resolveHideAllNodesTransition,
  resolveRouteOnlyNextState,
  shouldAutoDisableRouteOnlyMode,
  type WorkspaceMode,
} from "@/utils/adminMapHitTest";
import {
  computeEffectiveMapMode,
  resolveSelectOverrideOnEscape,
  resolveSelectOverrideOnSubToolAction,
  resolveSelectOverrideScope,
  shouldPreserveUnderlyingPanelOn3DSelect,
  toggleSelectOverride,
  type SelectOverridePanelState,
} from "@/utils/selectOverride";
import {
  DEFAULT_RECENT_COLOR_SLOTS,
  RECENT_COLORS_STORAGE_KEY,
  hydrateRecentColors,
  normalizeHexColor,
  pushRecentColor,
} from "@/utils/recentColors";

const DEFAULT_3D_STUDIO_COLORS: string[] = WALL_MAP_COLOR_PRESETS.map(
  (preset) => normalizeHexColor(preset.color) ?? preset.color.toUpperCase()
);

const WALL_MAP_COLOR_LABELS: Record<string, string> = Object.fromEntries(
  WALL_MAP_COLOR_PRESETS.map((preset) => [
    normalizeHexColor(preset.color) ?? preset.color.toUpperCase(),
    preset.label,
  ])
);

const ELEMENT_PALETTE: {
  kind: CustomMapElementKind;
  label: string;
  defaultName: string;
  icon: typeof Car;
  accent: string;
}[] = [
    { kind: "parking", label: "ลานจอดรถ", defaultName: "ลานจอดรถ", icon: Car, accent: "text-blue-600" },
    { kind: "green", label: "สนามหญ้า", defaultName: "สนามหญ้า", icon: Sprout, accent: "text-emerald-600" },
    { kind: "tree", label: "ต้นไม้ 3D", defaultName: "ต้นไม้", icon: TreePine, accent: "text-green-700" },
    { kind: "walkway", label: "หลังคาทางเชื่อม 3D", defaultName: "หลังคาทางเชื่อม 3D", icon: Building, accent: "text-sky-600" },
    { kind: "water", label: "สระน้ำ", defaultName: "สระน้ำ", icon: Waves, accent: "text-sky-600" },
    { kind: "label", label: "ป้ายข้อความ", defaultName: "ป้ายตำแหน่ง", icon: Type, accent: "text-slate-700" },
  ];

const MULTI_PLACE_DEFAULT_KINDS = new Set<CustomMapElementKind>(["tree", "green"]);

const AdminMapEditor = dynamic(
  () => import("@/components/maps/AdminMapEditor"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full bg-slate-100 flex flex-col items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
        <span className="text-sm font-medium">กำลังโหลดแผนที่จัดการข้อมูล...</span>
      </div>
    ),
  }
);

const Admin3DMapEditor = dynamic(
  () => import("@/components/maps/Admin3DMapEditor"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full bg-[#E6EDF4] flex flex-col items-center justify-center gap-2 text-slate-600">
        <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
        <span className="text-sm font-medium">กำลังโหลดแผนที่ 3D ผู้ดูแลระบบ...</span>
      </div>
    ),
  }
);

interface NodeFormState {
  id: number | null;
  name: string;
  is_building: boolean;
  node_type: string;
  floor: string;
  building_node_id: number;
  keywords: string;
  indoor_guide: string;
  image_url: string;
  lat: number;
  lng: number;
}

interface DeleteConfirmState {
  type: "node" | "edge" | "survey";
  id: number;
  label: string;
}

interface EdgeFormState {
  id: number;
  from_node: number;
  to_node: number;
  distance_m: number;
  is_active: boolean;
  is_wheelchair_friendly: boolean;
  is_covered: boolean;
  is_indoor_passthrough: boolean;
  instruction: string;
  closure_reason: string;
}

type MapUndoAction =
  | { kind: "batch_path"; edgeIds: number[]; createdNodeIds: number[] }
  | {
      kind: "split_edge";
      originalEdge: MapEdge;
      createdNodeId: number;
      createdEdgeIds: number[];
    }
  | { kind: "create_edge"; edgeId: number }
  | { kind: "update_edge"; before: MapEdge }
  | { kind: "delete_edge"; before: MapEdge }
  | { kind: "create_node"; nodeId: number }
  | { kind: "update_node"; before: MapNode }
  | { kind: "delete_node"; before: MapNode };

interface PlaceNodePopoverState {
  lat: number;
  lng: number;
  x: number;
  y: number;
}

const SINGLE_NODE_TYPE_OPTIONS: {
  nodeType: string;
  label: string;
  description: string;
  dotColor: string;
  icon: typeof MapPin;
}[] = [
  {
    nodeType: "junction",
    label: "จุดทางเดิน",
    description: "จุดเชื่อมต่อเส้นทางเดินปกติ",
    dotColor: "#2563EB",
    icon: MapPin,
  },
  {
    nodeType: "building_entrance",
    label: "จุดทางเข้าอาคาร",
    description: "จุดหมายหน้าประตูอาคาร",
    dotColor: "#F97316",
    icon: DoorOpen,
  },
  {
    nodeType: "indoor_walkway",
    label: "ทางเดินในอาคาร",
    description: "จุดเชื่อมต่อเส้นทางภายในอาคาร",
    dotColor: "#7C3AED",
    icon: Footprints,
  },
  {
    nodeType: "elevator",
    label: "ลิฟต์",
    description: "จุดขึ้นลงลิฟต์ภายในอาคาร",
    dotColor: "#9333EA",
    icon: ArrowUpDown,
  },
  {
    nodeType: "stairs",
    label: "บันได",
    description: "จุดขึ้นลงบันไดภายในอาคาร",
    dotColor: "#6366F1",
    icon: ArrowUp,
  },
];

export default function AdminMapPage() {
  const router = useRouter();
  const confirm = useConfirm();
  const [authChecked, setAuthChecked] = useState(false);
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>("3d");
  const topBarRef = useRef<HTMLDivElement | null>(null);
  const [canScrollTopLeft, setCanScrollTopLeft] = useState(false);
  const [canScrollTopRight, setCanScrollTopRight] = useState(false);

  const updateTopBarScrollState = useCallback(() => {
    const el = topBarRef.current;
    if (!el) return;
    setCanScrollTopLeft(el.scrollLeft > 4);
    setCanScrollTopRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  const scrollTopBarBy = (delta: number) => {
    const el = topBarRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: "smooth" });
  };

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("viewer");
  const [editConfirmModalOpen, setEditConfirmModalOpen] = useState(false);
  const [hideAllNodes, setHideAllNodes] = useState<boolean>(false);
  const hideAllNodesRef = useRef(hideAllNodes);
  hideAllNodesRef.current = hideAllNodes;

  // Hydration-safe client restore for hideAllNodes preference (Edit Mode)
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(HIDE_ALL_NODES_STORAGE_KEY);
      if (saved === "true") {
        hideAllNodesRef.current = true;
        setHideAllNodes(true);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const setHideAllNodesPersisted = useCallback((next: boolean) => {
    hideAllNodesRef.current = next;
    setHideAllNodes(next);
    try {
      window.localStorage.setItem(HIDE_ALL_NODES_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const handleToggleHideAllNodes = useCallback(() => {
    setHideAllNodesPersisted(!hideAllNodesRef.current);
  }, [setHideAllNodesPersisted]);

  const [mode, setMode] = useState<AdminEditorMode>("select");
  const [selectToggleActive, setSelectToggleActive] = useState(false);
  const effectiveMapMode = computeEffectiveMapMode(mode, selectToggleActive);
  const [routeOnlyMode, setRouteOnlyMode] = useState(false);
  const routeOnlyModeRef = useRef(routeOnlyMode);
  routeOnlyModeRef.current = routeOnlyMode;
  const [showSurveys, setShowSurveys] = useState(false);

  const [nodes, setNodes] = useState<MapNode[]>([]);
  const nodesRef = useRef<MapNode[]>(nodes);
  nodesRef.current = nodes;
  const [edges, setEdges] = useState<MapEdge[]>([]);
  const [surveys, setSurveys] = useState<SurveyTrack[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);

  // Map Versioning state (Live / Clone Draft / Switch Live)
  const [versions, setVersions] = useState<MapVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<number | null>(null);
  const activeVersionIdRef = useRef<number | null>(activeVersionId);
  const [isSyncingBuildings, setIsSyncingBuildings] = useState(false);
  const activeVersion = useMemo(
    () => versions.find((v) => v.id === activeVersionId) ?? versions[0] ?? null,
    [versions, activeVersionId]
  );
  // LIVE versions require explicit confirmation before editing; Viewer Mode is the clean default
  const [liveEditUnlocked, setLiveEditUnlocked] = useState(false);
  const isViewerMode = workspaceMode === "viewer";
  const isLiveLocked = Boolean(activeVersion?.is_live && !liveEditUnlocked);
  const isLiveEditing = Boolean(
    activeVersion?.is_live && liveEditUnlocked && workspaceMode === "edit"
  );
  const isReadOnly = isViewerMode || isLiveLocked;

  // Re-lock LIVE editing and sync ref whenever switching map versions
  useEffect(() => {
    activeVersionIdRef.current = activeVersionId;
    setLiveEditUnlocked(false);
    setEditConfirmModalOpen(false);
    setPlaceNodePopover(null);
  }, [activeVersionId]);

  // If user switches to a LIVE version while in Edit Mode (not unlocked), return cleanly to Viewer Mode
  useEffect(() => {
    if (activeVersion?.is_live && !liveEditUnlocked && workspaceMode === "edit") {
      setWorkspaceMode("viewer");
    }
  }, [activeVersion?.is_live, liveEditUnlocked, workspaceMode]);

  // Attach X-Allow-Live-Edit header ONLY while admin has explicitly unlocked LIVE editing
  useEffect(() => {
    if (!isLiveEditing) return;
    const interceptorId = api.interceptors.request.use((config) => {
      config.headers = config.headers ?? {};
      config.headers["X-Allow-Live-Edit"] = "true";
      return config;
    });
    return () => {
      api.interceptors.request.eject(interceptorId);
    };
  }, [isLiveEditing]);

  const handleRequestUnlockLiveEdit = useCallback(async () => {
    await confirm({
      variant: "warning",
      title: "ยืนยันการแก้ไขแผนที่ใช้งานจริง (LIVE)",
      description:
        "การเปลี่ยนแปลงจะมีผลกับผู้ใช้หน้าแผนที่จริงทันทีหลังจากกดบันทึก ต้องการปลดล็อกเพื่อแก้ไขใช่หรือไม่?",
      confirmLabel: "ยืนยันการแก้ไข",
      cancelLabel: "ยกเลิก",
      onConfirm: () => {
        setLiveEditUnlocked(true);
        setLiveWarningDismissed(false);
      },
    });
  }, [confirm]);
  const [isVersionBusy, setIsVersionBusy] = useState(false);
  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [cloneName, setCloneName] = useState("");
  const [cloneDesc, setCloneDesc] = useState("");
  const [cloneKeepBuildingsOnly, setCloneKeepBuildingsOnly] = useState(false);
  const [draftPathPoints, setDraftPathPoints] = useState<DraftPathPoint[]>([]);
  const [pathPaused, setPathPaused] = useState(false);
  const pausedPath = pathPaused && mode !== "draw_path" && draftPathPoints.length > 0;
  const [isSavingDraftPath, setIsSavingDraftPath] = useState(false);
  const [mapUndoStack, setMapUndoStack] = useState<MapUndoAction[]>([]);
  const [isUndoingMap, setIsUndoingMap] = useState(false);
  const [editVersionModal, setEditVersionModal] = useState<{
    id: number;
    name: string;
    description: string;
    is_live: boolean;
  } | null>(null);
  const [liveWarningDismissed, setLiveWarningDismissed] = useState(false);

  // Full-Viewport UI & Floating Popover state
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [modeInfoOpen, setModeInfoOpen] = useState(false);
  const [panel3DCollapsed, setPanel3DCollapsed] = useState(false);
  const [panel3DForcedOpen, setPanel3DForcedOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<
    "properties" | "layers" | "scene"
  >("properties");
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    if (typeof window === "undefined") return 300;
    try {
      const saved = Number(
        window.localStorage.getItem("sakon_admin_3d_inspector_w_v1")
      );
      return Number.isFinite(saved) && saved >= 260 && saved <= 480
        ? saved
        : 300;
    } catch {
      return 300;
    }
  });
  const [lockedIds, setLockedIds] = useState<Set<string>>(() => new Set());
  const [layerSearch, setLayerSearch] = useState("");
  const [recentColors3D, setRecentColors3D] = useState<string[]>(
    () => DEFAULT_3D_STUDIO_COLORS
  );

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(RECENT_COLORS_STORAGE_KEY);
      if (raw) {
        setRecentColors3D(
          hydrateRecentColors(
            raw,
            DEFAULT_3D_STUDIO_COLORS,
            DEFAULT_RECENT_COLOR_SLOTS
          )
        );
      }
    } catch {
      // Ignore storage access errors (private mode / quota / SSR)
    }
  }, []);

  const recordRecentColor3D = useCallback((color: string) => {
    setRecentColors3D((prev) => {
      const next = pushRecentColor(prev, color, DEFAULT_RECENT_COLOR_SLOTS);
      if (next === prev) return prev;
      try {
        window.localStorage.setItem(
          RECENT_COLORS_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);
  const toggleLockId = useCallback((id: string) => {
    setLockedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const startResizeInspector = useCallback((ev: React.PointerEvent) => {
    ev.preventDefault();
    const startX = ev.clientX;
    const startW = inspectorWidth;
    let latestW = startW;
    const onMove = (me: PointerEvent) => {
      const delta = startX - me.clientX;
      latestW = Math.max(260, Math.min(480, Math.round(startW + delta)));
      setInspectorWidth(latestW);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      try {
        window.localStorage.setItem(
          "sakon_admin_3d_inspector_w_v1",
          String(latestW)
        );
      } catch {
        // ignore
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, [inspectorWidth]);

  // Per-track Survey visibility, Merge Tracks, and Split Track state
  const [visibleSurveyIds, setVisibleSurveyIds] = useState<number[]>([]);
  const [splitTrackId, setSplitTrackId] = useState<number | null>(null);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [mergeName, setMergeName] = useState("");
  const [mergeZone, setMergeZone] = useState("");
  const [mergeDeleteOriginals, setMergeDeleteOriginals] = useState(false);
  const [isSurveyBusy, setIsSurveyBusy] = useState(false);

  // Connect edge state
  const [selectedSourceNodeId, setSelectedSourceNodeId] = useState<number | null>(
    null
  );
  const [edgeInstruction, setEdgeInstruction] = useState("");
  const [edgeWheelchair, setEdgeWheelchair] = useState(true);
  const [edgeCovered, setEdgeCovered] = useState(false);
  const [edgeIndoor, setEdgeIndoor] = useState(false);

  // Edge edit modal state (Mode 3)
  const [edgeModal, setEdgeModal] = useState<EdgeFormState | null>(null);
  const [isSavingEdge, setIsSavingEdge] = useState(false);

  // Orange Building Arrival Point placement state (from 3D Studio -> Properties or draw_path)
  const [placingArrivalBuilding, setPlacingArrivalBuilding] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [draftPathArrivalBuildingId, setDraftPathArrivalBuildingId] =
    useState<number>(0);

  // Top-bar "+ วางตึก 3D" (DB-linked 3D Building) click-to-place state
  const [isPlacingDBBuilding, setIsPlacingDBBuilding] = useState(false);
  const [placeBuildingModalCoord, setPlaceBuildingModalCoord] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [isTogglingBuildingActive, setIsTogglingBuildingActive] = useState(false);

  // Node add/edit modal state
  const [nodeModal, setNodeModal] = useState<NodeFormState | null>(null);
  const [focusNodeApplied, setFocusNodeApplied] = useState(false);
  const [isSavingNode, setIsSavingNode] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [placeNodePopover, setPlaceNodePopover] =
    useState<PlaceNodePopoverState | null>(null);
  const [isPlacingSingleNode, setIsPlacingSingleNode] = useState(false);
  const mapWorkspaceRef = useRef<HTMLDivElement | null>(null);

  // Support /admin/map?focus_node=<id> deep-link from "ดูตำแหน่งบนแผนที่ 3D"
  useEffect(() => {
    if (focusNodeApplied || nodes.length === 0 || typeof window === "undefined") {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const focusParam = params.get("focus_node");
    if (!focusParam) return;
    const focusId = Number(focusParam);
    if (!Number.isFinite(focusId) || focusId <= 0) return;
    const target = nodes.find((n) => n.id === focusId);
    if (!target) return;
    setFocusNodeApplied(true);
    setMapViewMode("3d");
    setMapFocusTarget({ lat: target.lat, lng: target.lng, seq: Date.now() });
    if (workspaceMode === "edit") {
      setNodeModal({
        id: target.id,
        name: target.name || "",
        is_building: target.is_building,
        node_type: target.node_type || (target.is_building ? "building" : "junction"),
        floor: target.floor || "",
        building_node_id: target.building_node_id || 0,
        keywords: target.keywords || "",
        indoor_guide: target.indoor_guide || "",
        image_url: target.image_url || "",
        lat: target.lat,
        lng: target.lng,
      });
    }
  }, [nodes, focusNodeApplied, workspaceMode]);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<DeleteConfirmState | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  // 3D Building Customizer state (free drag/resize/rotate/nudge, satellite underlay, undo, multi-block & node link)
  const [overrides3D, setOverrides3D] = useState<Map3DOverridesPayload>(
    EMPTY_MAP_3D_OVERRIDES
  );
  const [categories, setCategories] = useState<Category[]>([]);
  const [dataset3D, setDataset3D] = useState<SakonHospital3DDataset | null>(
    null
  );
  useEffect(() => {
    Promise.allSettled([
      api.get<Category[]>("/api/admin/categories"),
      fetch("/data/sakon-hospital-3d.json").then((r) =>
        r.ok ? (r.json() as Promise<SakonHospital3DDataset>) : null
      ),
    ]).then(([catRes, geoRes]) => {
      if (catRes.status === "fulfilled" && Array.isArray(catRes.value.data)) {
        setCategories(catRes.value.data);
      }
      if (geoRes.status === "fulfilled" && geoRes.value) {
        setDataset3D(geoRes.value);
      }
    });
  }, []);
  const dbBuildings = useMemo(() => filterBuildingNodes(nodes), [nodes]);
  const placed3DNodeIds = useMemo(
    () => computePlaced3DBuildingNodeIds(dataset3D, overrides3D, dbBuildings),
    [dataset3D, overrides3D, dbBuildings]
  );
  const [selected3D, setSelected3D] = useState<Building3DOverride | null>(null);
  const [selected3DIsCustom, setSelected3DIsCustom] = useState(false);
  const [selected3DIsWing, setSelected3DIsWing] = useState(false);
  const [isSaving3D, setIsSaving3D] = useState(false);
  const [hasUnsaved3D, setHasUnsaved3D] = useState(false);
  const [isSavingAllPending, setIsSavingAllPending] = useState(false);
  const isSavingAllPendingRef = useRef(false);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const saveSeqRef = useRef(0);
  const loadVersionSeqRef = useRef(0);
  const editMutationSeqRef = useRef(0);
  const lastSavedOverrides3DRef = useRef<Map3DOverridesPayload>(
    EMPTY_MAP_3D_OVERRIDES
  );
  const overrides3DRef = useRef(overrides3D);
  const hasUnsaved3DRef = useRef(hasUnsaved3D);
  const selected3DRef = useRef<Building3DOverride | null>(selected3D);
  selected3DRef.current = selected3D;

  const setHasUnsaved3DState = useCallback((next: boolean) => {
    hasUnsaved3DRef.current = next;
    setHasUnsaved3D(next);
  }, []);

  const commitOverrides3D = useCallback(
    (
      nextOrUpdater:
        | Map3DOverridesPayload
        | ((curr: Map3DOverridesPayload) => Map3DOverridesPayload),
      options?: { markUnsaved?: boolean; countMutation?: boolean }
    ): Map3DOverridesPayload => {
      const next =
        typeof nextOrUpdater === "function"
          ? nextOrUpdater(overrides3DRef.current)
          : nextOrUpdater;
      overrides3DRef.current = next;
      if (options?.countMutation !== false) {
        editMutationSeqRef.current += 1;
      }
      if (options?.markUnsaved) {
        setHasUnsaved3DState(true);
      }
      setOverrides3D(next);
      return next;
    },
    [setHasUnsaved3DState]
  );

  const flushActiveEditableInput = useCallback(() => {
    if (typeof document === "undefined") return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return;
    const tag = active.tagName;
    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      active.isContentEditable
    ) {
      active.blur();
    }
  }, []);
  const [clickToMove3D, setClickToMove3D] = useState(false);
  const [clickToPlace3D, setClickToPlace3D] = useState(false);
  const [placingBuildingNodeId, setPlacingBuildingNodeId] = useState<
    number | null
  >(null);
  const [placePickerOpen, setPlacePickerOpen] = useState(false);
  const [placePickerSearch, setPlacePickerSearch] = useState("");
  const [placingElementKind, setPlacingElementKind] =
    useState<CustomMapElementKind | null>(null);
  const [continuousPlaceMode, setContinuousPlaceMode] = useState(false);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(
    null
  );
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [editingGroupChildId, setEditingGroupChildId] = useState<string | null>(
    null
  );
  const [checkedGroupMemberIds, setCheckedGroupMemberIds] = useState<
    Set<string>
  >(() => new Set());
  const prevCheckedGroupIdRef = useRef<string | null>(null);
  const [multiSelectedIds, setMultiSelectedIds] = useState<Set<string>>(
    () => new Set()
  );
  const multiSelectedIdsRef = useRef<Set<string>>(multiSelectedIds);
  multiSelectedIdsRef.current = multiSelectedIds;

  const commitMultiSelectedIds = useCallback(
    (
      nextOrUpdater: Set<string> | ((prev: Set<string>) => Set<string>)
    ): Set<string> => {
      const next =
        typeof nextOrUpdater === "function"
          ? nextOrUpdater(multiSelectedIdsRef.current)
          : nextOrUpdater;
      multiSelectedIdsRef.current = next;
      setMultiSelectedIds(next);
      return next;
    },
    []
  );
  const [editVertices3D, setEditVertices3D] = useState(false);
  const [nudgeStepM, setNudgeStepM] = useState<number>(0.5);
  const [showSatelliteUnderlay, setShowSatelliteUnderlay] = useState(false);
  const [buildingOpacity, setBuildingOpacity] = useState<number>(0.92);
  const [selectedWalkway, setSelectedWalkway] =
    useState<WalkwayLineOverride | null>(null);
  const [isDrawingWalkway, setIsDrawingWalkway] = useState(false);
  const [draftWalkwayPoints, setDraftWalkwayPoints] = useState<
    [number, number][]
  >([]);
  const [mapViewportCenter, setMapViewportCenter] = useState<[number, number]>([
    17.1633, 104.1581,
  ]);
  const [undoStack, setUndoStack] = useState<
    {
      overrides3D: Map3DOverridesPayload;
      selected3D: Building3DOverride | null;
      selected3DIsCustom: boolean;
      selected3DIsWing: boolean;
      selectedGroupId?: string | null;
    }[]
  >([]);
  const [redoStack, setRedoStack] = useState<
    {
      overrides3D: Map3DOverridesPayload;
      selected3D: Building3DOverride | null;
      selected3DIsCustom: boolean;
      selected3DIsWing: boolean;
      selectedGroupId?: string | null;
    }[]
  >([]);

  // Optimistic locking revision token for 3D map overrides
  const map3DRevisionRef = useRef<string>("");
  const loadedVersionRef = useRef<number | null>(null);
  const [loaded3DVersion, setLoaded3DVersion] = useState<number | null>(null);
  const [hasRoadDraft, setHasRoadDraft] = useState(false);
  const [roadUndo, setRoadUndo] = useState<RoadEdits[]>([]);
  const [roadRedo, setRoadRedo] = useState<RoadEdits[]>([]);

  // Immediately invalidate in-flight saves and clear all undo/redo stacks on version switch
  // (guards against A -> B -> A stale save responses and cross-version Ctrl+Z/Ctrl+Y)
  useEffect(() => {
    saveSeqRef.current += 1;
    setIsSaving3D(false);
    setRoadUndo([]);
    setRoadRedo([]);
    setPathPaused(false);
    setSelectToggleActive(false);
    setMode(prev => prev === "edit_roads" ? "select" : prev);
    setUndoStack([]);
    setRedoStack([]);
    setMapUndoStack([]);
  }, [activeVersionId]);
  const [map3DConflictMessage, setMap3DConflictMessage] = useState<string | null>(
    null
  );
  const [graphHealthOpen, setGraphHealthOpen] = useState(false);
  const [mapFocusTarget, setMapFocusTarget] = useState<{
    lat: number;
    lng: number;
    seq: number;
  } | null>(null);
  const graphHealthReport = useMemo(
    () => analyzeRoutingGraphHealth(nodes, edges),
    [nodes, edges]
  );
  const graphHealthIssueCount = graphHealthReport.totalIssues;

  // Toast feedback (shared enterprise bottom-right stack)
  const { showToast } = useAdminToast();

  const syncBuildingsFromLive = useCallback(
    async (
      targetVersionId: number,
      options?: { silentWhenZero?: boolean; refreshNodesOnly?: boolean }
    ): Promise<number> => {
      setIsSyncingBuildings(true);
      try {
        const res = await api.post<{
          synced_count?: number;
          updated_count?: number;
          pruned_count?: number;
          synced_buildings?: MapNode[];
          version?: MapVersion;
          message?: string;
        }>(`/api/admin/map-versions/${targetVersionId}/sync-buildings`);
        const syncedCount = res.data?.synced_count ?? 0;
        const updatedCount = res.data?.updated_count ?? 0;
        const prunedCount = res.data?.pruned_count ?? 0;
        const totalChanges = syncedCount + updatedCount + prunedCount;
        const updatedVersion = res.data?.version;
        if (updatedVersion) {
          setVersions((prev) =>
            prev.map((v) => (v.id === updatedVersion.id ? updatedVersion : v))
          );
        }
        if (options?.refreshNodesOnly && totalChanges > 0) {
          const nodesRes = await api.get<MapNode[]>("/api/admin/nodes", {
            params: { version_id: targetVersionId },
          });
          setNodes(Array.isArray(nodesRes.data) ? nodesRes.data : []);
        }
        if (totalChanges > 0) {
          const fallbackParts: string[] = [];
          if (syncedCount > 0) fallbackParts.push(`เพิ่มใหม่ ${syncedCount} อาคาร`);
          if (updatedCount > 0) fallbackParts.push(`อัปเดต ${updatedCount} อาคาร`);
          if (prunedCount > 0)
            fallbackParts.push(`นำตึกที่ถูกลบใน LIVE ออก ${prunedCount} อาคาร`);
          showToast(
            "success",
            res.data?.message ||
              `ซิงค์ข้อมูลอาคารจาก LIVE แล้ว: ${fallbackParts.join(", ")}`
          );
        } else if (!options?.silentWhenZero) {
          showToast(
            "success",
            res.data?.message || "ข้อมูลอาคารในฉบับร่างนี้ครบตรงกับ LIVE แล้ว"
          );
        }
        return totalChanges;
      } catch (err) {
        if (!options?.silentWhenZero) {
          showToast(
            "error",
            extractApiError(err, "ไม่สามารถดึงตึกใหม่จาก LIVE ได้")
          );
        }
        return 0;
      } finally {
        setIsSyncingBuildings(false);
      }
    },
    [showToast]
  );

  const handleManualSyncBuildingsFromLive = useCallback(async () => {
    if (!activeVersionId || !activeVersion || activeVersion.is_live) return;
    await syncBuildingsFromLive(activeVersionId, {
      silentWhenZero: false,
      refreshNodesOnly: true,
    });
  }, [activeVersionId, activeVersion, syncBuildingsFromLive]);

  const refreshNodesAndEdges = useCallback(
    async (versionId: number) => {
      const cacheBust = Date.now();
      const [nodesRes, edgesRes] = await Promise.all([
        api.get<MapNode[]>("/api/admin/nodes", {
          params: { version_id: versionId, _ts: cacheBust },
        }),
        api.get<MapEdge[]>("/api/admin/edges", {
          params: { version_id: versionId, _ts: cacheBust },
        }),
      ]);
      setNodes(Array.isArray(nodesRes.data) ? nodesRes.data : []);
      setEdges(Array.isArray(edgesRes.data) ? edgesRes.data : []);
    },
    []
  );

  const loadVersionData = useCallback(
    async (versionId: number, options?: { autoSyncDraft?: boolean }) => {
      setMode(prev => prev === "edit_roads" ? "select" : prev);
      const loadSeq = ++loadVersionSeqRef.current;
      setLoaded3DVersion(null);
      saveSeqRef.current += 1;
      setIsSaving3D(false);
      setIsLoadingData(true);
      try {
        if (options?.autoSyncDraft) {
          await syncBuildingsFromLive(versionId, { silentWhenZero: true });
        }
        const cacheBust = Date.now();
        const [nodesRes, edgesRes, surveysRes, overridesRes] = await Promise.all([
          api.get<MapNode[]>("/api/admin/nodes", {
            params: { version_id: versionId, _ts: cacheBust },
          }),
          api.get<MapEdge[]>("/api/admin/edges", {
            params: { version_id: versionId, _ts: cacheBust },
          }),
          api.get<SurveyTrack[]>("/api/admin/surveys"),
          api
            .get<Map3DOverridesPayload>("/api/map-3d-overrides", {
              params: { version_id: versionId, _ts: cacheBust },
            }).catch(() => ({ data: null })),
        ]);
        if (loadSeq !== loadVersionSeqRef.current) return;
        setNodes(Array.isArray(nodesRes.data) ? nodesRes.data : []);
        setEdges(Array.isArray(edgesRes.data) ? edgesRes.data : []);
        const loadedSurveys = Array.isArray(surveysRes.data)
          ? surveysRes.data
          : [];
        setSurveys(loadedSurveys);
        setVisibleSurveyIds((prev) => {
          if (prev.length === 0) return loadedSurveys.map((s) => s.id);
          const validIds = new Set(loadedSurveys.map((s) => s.id));
          const kept = prev.filter((id) => validIds.has(id));
          return kept.length > 0 ? kept : loadedSurveys.map((s) => s.id);
        });
        selected3DRef.current = null;
        setSelected3D(null);
        setSelectedElementId(null);
        setSelectedGroupId(null);
        setEditingGroupChildId(null);
        commitMultiSelectedIds(new Set());
        setSelectedWalkway(null);
        setIsDrawingWalkway(false);
        setDraftWalkwayPoints([]);
        setEditVertices3D(false);
        setPlacingElementKind(null);
        setSelectedSourceNodeId(null);
        setRoadUndo([]);
        setRoadRedo([]);
        setUndoStack([]);
        setRedoStack([]);
        setMapUndoStack([]);
        if (!overridesRes.data) {
          map3DRevisionRef.current = "";
          setMap3DConflictMessage("โหลดข้อมูล 3D ไม่สำเร็จ กรุณาโหลดใหม่ก่อนบันทึก");
          if (loadedVersionRef.current !== versionId) {
            commitOverrides3D(EMPTY_MAP_3D_OVERRIDES, { countMutation: false });
            setHasUnsaved3DState(false);
          }
          return;
        }
        {
          loadedVersionRef.current = versionId;
          setLoaded3DVersion(versionId);
          map3DRevisionRef.current = overridesRes.data.revision || "";
          setMap3DConflictMessage(null);
          const loadedPayload: Map3DOverridesPayload = {
            hidden_road_ids: overridesRes.data.hidden_road_ids ?? [],
            road_overrides: overridesRes.data.road_overrides ?? {},
            custom_roads: overridesRes.data.custom_roads ?? [],
            overrides: overridesRes.data.overrides || {},
            custom_parts: overridesRes.data.custom_parts || [],
            custom_elements: overridesRes.data.custom_elements || [],
            hidden_element_ids: overridesRes.data.hidden_element_ids || [],
            walkway_lines: overridesRes.data.walkway_lines || [],
            hidden_walkway_line_ids:
              overridesRes.data.hidden_walkway_line_ids || [],
            groups: overridesRes.data.groups || [],
          };
          setLockedIds(() => {
            const next = new Set<string>();
            for (const g of loadedPayload.groups || []) {
              if (g.locked) next.add(g.id);
            }
            return next;
          });
          lastSavedOverrides3DRef.current =
            cloneOverridesSnapshot(loadedPayload);
          commitOverrides3D(loadedPayload, { countMutation: false });
          setHasUnsaved3DState(false);
        }
      } catch (err) {
        if (loadSeq === loadVersionSeqRef.current) {
          showToast("error", extractApiError(err, "ไม่สามารถโหลดข้อมูลแผนที่ได้"));
        }
      } finally {
        if (loadSeq === loadVersionSeqRef.current) {
          setIsLoadingData(false);
        }
      }
    },
    [showToast, syncBuildingsFromLive, commitOverrides3D, setHasUnsaved3DState]
  );

  const loadVersionsAndMap = useCallback(
    async (preferredVersionId?: number | null) => {
      setIsLoadingData(true);
      try {
        const verRes = await api.get<MapVersion[]>("/api/admin/map-versions");
        const list = Array.isArray(verRes.data) ? verRes.data : [];
        setVersions(list);

        const targetVer =
          (preferredVersionId
            ? list.find((v) => v.id === preferredVersionId)
            : null) ||
          list.find((v) => v.is_live) ||
          list[0] ||
          null;

        if (targetVer) {
          activeVersionIdRef.current = targetVer.id;
          setActiveVersionId(targetVer.id);
          await loadVersionData(targetVer.id, {
            autoSyncDraft: !targetVer.is_live,
          });
        } else {
          setIsLoadingData(false);
        }
      } catch (err) {
        showToast(
          "error",
          extractApiError(err, "ไม่สามารถโหลดรายการเวอร์ชันแผนที่ได้")
        );
        setIsLoadingData(false);
      }
    },
    [loadVersionData, showToast]
  );

  const loadAllMapData = useCallback(async () => {
    await loadVersionsAndMap(activeVersionId);
  }, [loadVersionsAndMap, activeVersionId]);

  useEffect(() => {
    setAuthChecked(true);
    loadVersionsAndMap(null);
  }, [loadVersionsAndMap]);

  // Keep fullscreen sidebar toggle state synced with AdminLayout
  useEffect(() => {
    const onState = (ev: Event) => {
      const custom = ev as CustomEvent<{ hidden?: boolean }>;
      if (typeof custom.detail?.hidden === "boolean") {
        setSidebarHidden(custom.detail.hidden);
      }
    };
    window.addEventListener("admin-sidebar-state", onState);
    return () => window.removeEventListener("admin-sidebar-state", onState);
  }, []);

  const isSingleNewDraftPoint =
    draftPathPoints.length === 1 &&
    !(draftPathPoints[0].nodeId && draftPathPoints[0].nodeId > 0);
  const canSaveDraftPath =
    !pausedPath && (draftPathPoints.length >= 2 || isSingleNewDraftPoint);
  const hasAnyPendingSave = !isReadOnly && (hasUnsaved3D || canSaveDraftPath);
  const hasPausedUnsavedEdits =
    isViewerMode && !isLiveLocked && (hasUnsaved3D || canSaveDraftPath);
  const isSavingAnyPending =
    isSavingAllPending || isSaving3D || isSavingDraftPath;

  // Guard browser refresh/close and Admin Sidebar navigation when 3D model or drawn path has unsaved edits (preserved even when pausing in Viewer Mode)
  const hasUnsavedWorkForGuard =
    !isLiveLocked &&
    (hasUnsaved3D || hasRoadDraft || draftPathPoints.length > 0 || isSavingAnyPending);

  // Immediately clear any in-progress drawing, vertex handles, modals, or editing modes ONLY when switching to a locked LIVE version
  // (Switching Edit -> Viewer on a DRAFT safely preserves unsaved 3D work and undo/redo history!)
  useEffect(() => {
    if (!isLiveLocked) return;
    setSelectToggleActive(false);
    setMode("select");
    setDraftPathPoints([]);
    setIsDrawingWalkway(false);
    setDraftWalkwayPoints([]);
    setClickToPlace3D(false);
    setClickToMove3D(false);
    setPlacingElementKind(null);
    setPlacingBuildingNodeId(null);
    setPlacePickerOpen(false);
    setEditVertices3D(false);
    setSelectedSourceNodeId(null);
    setSelectedWalkway(null);
    setNodeModal(null);
    setEdgeModal(null);
    setEditVersionModal(null);
    setHasUnsaved3DState(false);
  }, [isLiveLocked, setHasUnsaved3DState]);

  useUnsavedGuard("admin-map-3d", {
    isDirty: hasUnsavedWorkForGuard,
    title: "ยังไม่ได้บันทึกการแก้ไขที่ค้างไว้",
    description:
      "มีการปรับแต่งแผนที่ 3D หรือเส้นทางที่กำลังวาดค้างไว้และยังไม่ได้บันทึก หากออกจากหน้านี้การแก้ไขที่ยังไม่บันทึกจะหายไป",
    confirmLabel: "ออกโดยไม่บันทึก",
    cancelLabel: "อยู่ต่อเพื่อบันทึก",
  });

  useEffect(() => {
    if (!hasUnsavedWorkForGuard) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [hasUnsavedWorkForGuard]);

  const handleToggleFullscreen = () => {
    window.dispatchEvent(new Event("admin-sidebar-toggle"));
  };

  const handleSwitchVersion = async (nextVersionId: number) => {
    if (nextVersionId === activeVersionId) return;
    const hasPendingEdits =
      !isLiveLocked &&
      (hasUnsaved3D || draftPathPoints.length > 0 || hasRoadDraft || isDrawingWalkway);
    if (hasPendingEdits) {
      const ok = await confirm({
        variant: "warning",
        title: "มีการแก้ไขค้างอยู่ในฉบับร่างนี้",
        description:
          "คุณมีการแก้ไขแผนที่ 3D หรือเส้นทางที่ยังไม่ได้บันทึก หากสลับเวอร์ชันตอนนี้การแก้ไขที่ยังไม่บันทึกจะหายไป ต้องการสลับเวอร์ชันใช่หรือไม่?",
        confirmLabel: "สลับเวอร์ชันโดยไม่บันทึก",
        cancelLabel: "ยกเลิก",
      });
      if (!ok) return;
    }
    if (pausedPath) {
      setDraftPathPoints([]);
      setDraftPathArrivalBuildingId(0);
      setPathPaused(false);
    }
    setSelectToggleActive(false);
    activeVersionIdRef.current = nextVersionId;
    setActiveVersionId(nextVersionId);
    setLiveWarningDismissed(false);
    const nextVer = versions.find((v) => v.id === nextVersionId);
    await loadVersionData(nextVersionId, {
      autoSyncDraft: Boolean(nextVer && !nextVer.is_live),
    });
  };

  const confirmProceedWithUnsavedEdits = async (
    action: "publish" | "clone"
  ): Promise<boolean> => {
    const hasPending =
      !isLiveLocked &&
      (hasUnsaved3D ||
        hasUnsaved3DRef.current ||
        draftPathPoints.length > 0 ||
        hasRoadDraft || isDrawingWalkway);
    if (!hasPending) return true;
    const isPublish = action === "publish";
    return confirm({
      variant: "warning",
      title: isPublish
        ? "มีการแก้ไขที่ยังไม่ได้บันทึกก่อนเผยแพร่"
        : "มีการแก้ไขที่ยังไม่ได้บันทึกก่อนคัดลอก",
      description: isPublish
        ? "คุณมีการแก้ไขแผนที่ 3D หรือเส้นทางที่ยังไม่ได้บันทึก การแก้ไขเหล่านี้จะไม่ถูกรวมในการเผยแพร่และจะสูญหายเมื่อโหลดเวอร์ชันใหม่ ต้องการดำเนินการต่อโดยไม่บันทึกใช่หรือไม่?"
        : "คุณมีการแก้ไขแผนที่ 3D หรือเส้นทางที่ยังไม่ได้บันทึก การแก้ไขเหล่านี้จะไม่ถูกคัดลอกไปยังฉบับร่างใหม่และจะสูญหายเมื่อสลับไปฉบับร่างใหม่ ต้องการดำเนินการต่อโดยไม่บันทึกใช่หรือไม่?",
      confirmLabel: isPublish
        ? "เผยแพร่ต่อโดยไม่บันทึก"
        : "คัดลอกต่อโดยไม่บันทึก",
      cancelLabel: "กลับไปบันทึกก่อน",
    });
  };

  // One-click "สร้างฉบับร่างเพื่อแก้ไข" directly from the LIVE Read-Only banner
  const handleQuickCreateDraftFromLive = async () => {
    if (!activeVersionId || !activeVersion || isVersionBusy) return;
    const canProceed = await confirmProceedWithUnsavedEdits("clone");
    if (!canProceed) return;
    setIsVersionBusy(true);
    try {
      const nowStamp = new Date().toLocaleString("th-TH", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      const baseDisplayName = formatLiveVersionDisplayName(activeVersion.name);
      const autoName = `ฉบับร่างจาก ${baseDisplayName} (${nowStamp})`;
      const res = await api.post<MapVersion>(
        `/api/admin/map-versions/${activeVersionId}/clone`,
        {
          name: autoName,
          description: `คัดลอกจากเวอร์ชันใช้งานจริง #${activeVersion.id} (${baseDisplayName})`,
          keep_buildings_only: false,
        }
      );
      setLiveWarningDismissed(false);
      setEditConfirmModalOpen(false);
      setDraftPathPoints([]);
      await loadVersionsAndMap(res.data.id);
      setWorkspaceMode("edit");
      showToast("success", "สร้างฉบับร่างและเข้าสู่โหมดแก้ไขแล้ว");
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถสร้างฉบับร่างจากเวอร์ชันจริงได้")
      );
    } finally {
      setIsVersionBusy(false);
    }
  };

  const handleOpenCloneModal = async () => {
    const canProceed = await confirmProceedWithUnsavedEdits("clone");
    if (!canProceed) return;
    const curr = versions.find((v) => v.id === activeVersionId);
    setCloneName(
      curr ? `ชุดเส้นทางใหม่จาก ${curr.name}` : `ฉบับร่างแผนที่ใหม่`
    );
    setCloneDesc(
      curr ? `คัดลอกจากเวอร์ชัน #${curr.id} เพื่อจัดทำเส้นทางใหม่` : ""
    );
    setCloneKeepBuildingsOnly(false);
    setCloneModalOpen(true);
  };

  const handleCloneVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVersionId) return;
    setIsVersionBusy(true);
    try {
      const res = await api.post<MapVersion>(
        `/api/admin/map-versions/${activeVersionId}/clone`,
        {
          name: cloneName.trim(),
          description: cloneDesc.trim(),
          keep_buildings_only: cloneKeepBuildingsOnly,
        }
      );
      setCloneModalOpen(false);
      setLiveWarningDismissed(false);
      setDraftPathPoints([]);
      await loadVersionsAndMap(res.data.id);
      if (cloneKeepBuildingsOnly) {
        setMode("draw_path");
      }
      showToast(
        "success",
        cloneKeepBuildingsOnly
          ? `สร้างชุดเส้นทางใหม่ "${res.data.name}" แล้ว (เก็บตึกสีเขียวครบ พร้อมวาดเส้นทางอิสระ)`
          : `คัดลอกเป็นฉบับร่าง "${res.data.name}" เรียบร้อยแล้ว`
      );
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถคัดลอกเวอร์ชันแผนที่ได้")
      );
    } finally {
      setIsVersionBusy(false);
    }
  };

  const handleClearVersionPaths = async (versionId: number) => {
    const ver = versions.find((v) => v.id === versionId);
    await confirm({
      variant: "danger",
      title: "ยืนยันการล้างเส้นทางเดิมทั้งหมด",
      description: `ต้องการล้างเส้นทางและจุดทางแยกสีน้ำเงินทั้งหมดใน "${ver?.name || `เวอร์ชัน #${versionId}`}" ใช่หรือไม่? (ข้อมูลอาคารสีเขียวจะยังคงอยู่ครบทั้งหมด)`,
      confirmLabel: "ล้างเส้นทางเดิม",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        setIsVersionBusy(true);
        try {
          await api.post(`/api/admin/map-versions/${versionId}/clear-paths`);
          setEditVersionModal(null);
          setDraftPathPoints([]);
          await loadVersionsAndMap(versionId);
          setMode("draw_path");
          showToast(
            "success",
            "ล้างเส้นทางและจุดทางแยกเดิมแล้ว (ข้อมูลตึกสีเขียวอยู่ครบทั้งหมด)"
          );
        } catch (err) {
          showToast("error", extractApiError(err, "ไม่สามารถล้างเส้นทางเดิมได้"));
          throw err;
        } finally {
          setIsVersionBusy(false);
        }
      },
    });
  };

  const pushMapUndo = useCallback((action: MapUndoAction) => {
    setMapUndoStack((prev) => {
      const next = [...prev, action];
      return next.length > 40 ? next.slice(next.length - 40) : next;
    });
  }, []);

  const handleSaveDraftPath = async (options?: {
    suppressSuccessToast?: boolean;
    suppressErrorToast?: boolean;
  }): Promise<{
    ok: boolean;
    kind?: "point" | "path";
    edgeCount?: number;
    errorMessage?: string;
  }> => {
    if (!canSaveDraftPath) {
      const msg =
        draftPathPoints.length === 1
          ? "จุดนี้มีอยู่แล้ว กรุณาคลิกจุดที่ 2 เพื่อเชื่อมเส้นทาง"
          : "คลิกวางอย่างน้อย 1 จุดใหม่ หรือ 2 จุดเพื่อสร้างเส้นทาง";
      if (!options?.suppressErrorToast) {
        showToast("error", msg);
      }
      return { ok: false, errorMessage: msg };
    }
    setIsSavingDraftPath(true);
    try {
      if (isSingleNewDraftPoint) {
        const pt = draftPathPoints[0];
        const isArrivalPoint = draftPathArrivalBuildingId > 0;
        const arrivalBuilding = isArrivalPoint
          ? nodes.find((n) => n.id === draftPathArrivalBuildingId)
          : undefined;
        const res = await api.post<MapNode>(
          "/api/admin/nodes",
          {
            name: isArrivalPoint
              ? `จุดถึง: ${arrivalBuilding?.name || `อาคาร #${draftPathArrivalBuildingId}`}`
              : "",
            is_building: false,
            node_type: isArrivalPoint ? "building_entrance" : "junction",
            floor: "",
            building_node_id: isArrivalPoint ? draftPathArrivalBuildingId : 0,
            keywords: "",
            indoor_guide: "",
            image_url: "",
            lat: Number(pt.lat.toFixed(7)),
            lng: Number(pt.lng.toFixed(7)),
          },
          {
            params: activeVersionId
              ? { version_id: activeVersionId }
              : undefined,
          }
        );

        pushMapUndo({ kind: "create_node", nodeId: res.data.id });

        setDraftPathPoints([]);
        setDraftPathArrivalBuildingId(0);
        setEdgeInstruction("");
        if (activeVersionId) {
          await refreshNodesAndEdges(activeVersionId);
        }
        if (!options?.suppressSuccessToast) {
          showToast("success", "บันทึกจุดใหม่แล้ว (1 จุด)");
        }
        return { ok: true, kind: "point", edgeCount: 0 };
      }
      const resolvedNodeIds: number[] = [];
      const createdNodeIds: number[] = [];
      for (let i = 0; i < draftPathPoints.length; i++) {
        const pt = draftPathPoints[i];
        const isFinalArrivalPoint =
          i === draftPathPoints.length - 1 && draftPathArrivalBuildingId > 0;
        const arrivalBuilding = isFinalArrivalPoint
          ? nodes.find((n) => n.id === draftPathArrivalBuildingId)
          : undefined;
        if (pt.nodeId && pt.nodeId > 0) {
          resolvedNodeIds.push(pt.nodeId);
        } else {
          const res = await api.post<MapNode>(
            "/api/admin/nodes",
            {
              name: isFinalArrivalPoint
                ? `จุดถึง: ${arrivalBuilding?.name || `อาคาร #${draftPathArrivalBuildingId}`}`
                : "",
              is_building: false,
              node_type: isFinalArrivalPoint ? "building_entrance" : "junction",
              floor: "",
              building_node_id: isFinalArrivalPoint
                ? draftPathArrivalBuildingId
                : 0,
              keywords: "",
              indoor_guide: "",
              image_url: "",
              lat: Number(pt.lat.toFixed(7)),
              lng: Number(pt.lng.toFixed(7)),
            },
            {
              params: activeVersionId
                ? { version_id: activeVersionId }
                : undefined,
            }
          );
          resolvedNodeIds.push(res.data.id);
          createdNodeIds.push(res.data.id);
        }
      }

      const createdEdgeIds: number[] = [];
      for (let i = 0; i < resolvedNodeIds.length - 1; i++) {
        const fromId = resolvedNodeIds[i];
        const toId = resolvedNodeIds[i + 1];
        if (fromId === toId) continue;
        const edgeRes = await api.post<MapEdge>("/api/admin/edges", {
          from_node: fromId,
          to_node: toId,
          instruction: edgeInstruction.trim(),
          is_wheelchair_friendly: edgeWheelchair,
          is_covered: edgeCovered,
          is_indoor_passthrough: edgeIndoor,
        });
        createdEdgeIds.push(edgeRes.data.id);
      }

      if (createdEdgeIds.length > 0 || createdNodeIds.length > 0) {
        pushMapUndo({
          kind: "batch_path",
          edgeIds: createdEdgeIds,
          createdNodeIds,
        });
      }

      setDraftPathPoints([]);
      setDraftPathArrivalBuildingId(0);
      setEdgeInstruction("");
      if (activeVersionId) {
        await refreshNodesAndEdges(activeVersionId);
      }
      if (!options?.suppressSuccessToast) {
        showToast("success", `บันทึกเส้นทางแล้ว (${createdEdgeIds.length} ช่วง)`);
      }
      return { ok: true, kind: "path", edgeCount: createdEdgeIds.length };
    } catch (err) {
      const errorMessage = extractApiError(err, "บันทึกเส้นทางไม่สำเร็จ");
      if (!options?.suppressErrorToast) {
        showToast("error", errorMessage);
      }
      return { ok: false, errorMessage };
    } finally {
      setIsSavingDraftPath(false);
    }
  };

  const handleUpdateVersionMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editVersionModal) return;
    setIsVersionBusy(true);
    try {
      const res = await api.put<MapVersion>(
        `/api/admin/map-versions/${editVersionModal.id}`,
        {
          name: editVersionModal.name.trim(),
          description: editVersionModal.description.trim(),
        }
      );
      setVersions((prev) =>
        prev.map((v) => (v.id === res.data.id ? res.data : v))
      );
      setEditVersionModal(null);
      showToast("success", `อัปเดตชื่อเวอร์ชัน "${res.data.name}" แล้ว`);
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถแก้ไขชื่อเวอร์ชันได้"));
    } finally {
      setIsVersionBusy(false);
    }
  };

  const handleDeleteDraftVersion = async (versionId: number) => {
    const ver = versions.find((v) => v.id === versionId);
    await confirm({
      variant: "danger",
      title: "ยืนยันการลบเวอร์ชันฉบับร่าง",
      description: `ต้องการลบเวอร์ชันฉบับร่าง "${ver?.name || `#${versionId}`}" ออกจากระบบถาวรใช่หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้`,
      confirmLabel: "ลบฉบับร่าง",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        setIsVersionBusy(true);
        try {
          await api.delete(`/api/admin/map-versions/${versionId}`);
          setEditVersionModal(null);
          await loadVersionsAndMap(null);
          showToast("success", "ลบเวอร์ชันฉบับร่างเรียบร้อยแล้ว");
        } catch (err) {
          showToast("error", extractApiError(err, "ไม่สามารถลบเวอร์ชันแผนที่ได้"));
          throw err;
        } finally {
          setIsVersionBusy(false);
        }
      },
    });
  };

  const handlePublishVersion = async (targetVer: MapVersion) => {
    const canProceed = await confirmProceedWithUnsavedEdits("publish");
    if (!canProceed) return;
    await confirm({
      variant: "primary",
      title: "ยืนยันการตั้งเป็นแผนที่ใช้งานจริง (Live)",
      description: `ต้องการเผยแพร่ "${targetVer.name}" ให้ผู้ป่วยและญาติเห็นบนหน้าหลักทันทีใช่หรือไม่? (เวอร์ชันเดิมจะถูกเก็บไว้เป็นฉบับสำรอง สามารถสลับกลับได้ตลอดเวลา)`,
      confirmLabel: "เผยแพร่ทันที",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        setIsVersionBusy(true);
        try {
          const res = await api.post<
            MapVersion & { has_changes?: boolean; change_summary?: string }
          >(`/api/admin/map-versions/${targetVer.id}/publish`);
          await loadVersionsAndMap(res.data.id);
          const hasChanges = res.data.has_changes;
          const changeSummary = res.data.change_summary?.trim();
          if (hasChanges === false) {
            showToast(
              "success",
              `ตั้ง "${res.data.name}" เป็นแผนที่ใช้งานจริง (Live) แล้ว (ไม่พบการเปลี่ยนแปลงจากเวอร์ชัน LIVE เดิม)`
            );
          } else if (changeSummary) {
            showToast(
              "success",
              `เผยแพร่ "${res.data.name}" ขึ้น LIVE และบันทึกประวัติแล้ว (${changeSummary})`
            );
          } else {
            showToast(
              "success",
              `เผยแพร่ "${res.data.name}" ขึ้น LIVE และบันทึกประวัติแล้ว`
            );
          }
        } catch (err) {
          showToast(
            "error",
            extractApiError(err, "ไม่สามารถเผยแพร่เวอร์ชันแผนที่ได้")
          );
          throw err;
        } finally {
          setIsVersionBusy(false);
        }
      },
    });
  };

  const handleToggleSurveyVisible = (id: number) => {
    setVisibleSurveyIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleOpenMergeModal = () => {
    const selected = surveys.filter((s) => visibleSurveyIds.includes(s.id));
    if (selected.length < 2) {
      showToast("error", "กรุณาติ๊กเลือกรอยเดินอย่างน้อย 2 เส้นเพื่อนำมารวมกัน");
      return;
    }
    setMergeName(`รวมรอยเดิน ${selected.length} เส้น`);
    setMergeZone(selected[0]?.zone || "");
    setMergeDeleteOriginals(false);
    setMergeModalOpen(true);
  };

  const handleMergeSurveys = async (e: React.FormEvent) => {
    e.preventDefault();
    if (visibleSurveyIds.length < 2) return;
    setIsSurveyBusy(true);
    try {
      const res = await api.post<SurveyTrack>("/api/admin/survey-tracks/merge", {
        track_ids: visibleSurveyIds,
        name: mergeName.trim(),
        zone: mergeZone.trim(),
        status: "in_progress",
        delete_originals: mergeDeleteOriginals,
      });
      setSurveys((prev) => {
        const filtered = mergeDeleteOriginals
          ? prev.filter((s) => !visibleSurveyIds.includes(s.id))
          : prev;
        return [res.data, ...filtered];
      });
      setVisibleSurveyIds([res.data.id]);
      setMergeModalOpen(false);
      showToast(
        "success",
        `รวมรอยเดินเป็น "${res.data.name}" เรียบร้อยแล้ว`
      );
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถรวมรอยเดินสำรวจได้"));
    } finally {
      setIsSurveyBusy(false);
    }
  };

  const handleSplitSurveyTrack = useCallback(
    async (trackId: number, lat: number, lng: number) => {
      setIsSurveyBusy(true);
      try {
        const res = await api.post<{
          tracks: SurveyTrack[];
          deleted_id: number;
        }>(`/api/admin/survey-tracks/${trackId}/split`, { lat, lng });
        const newParts = Array.isArray(res.data?.tracks) ? res.data.tracks : [];
        setSurveys((prev) => [
          ...newParts,
          ...prev.filter((s) => s.id !== trackId),
        ]);
        setVisibleSurveyIds((prev) => [
          ...prev.filter((id) => id !== trackId),
          ...newParts.map((t) => t.id),
        ]);
        setSplitTrackId(null);
        showToast("success", "ตัดแบ่งรอยเดินออกเป็น 2 ท่อนเรียบร้อยแล้ว");
      } catch (err) {
        showToast(
          "error",
          extractApiError(err, "ไม่สามารถตัดแบ่งรอยเดินได้")
        );
      } finally {
        setIsSurveyBusy(false);
      }
    },
    [showToast]
  );

  const clearAllPlacementTools = useCallback(() => {
    setClickToMove3D(false);
    setClickToPlace3D(false);
    setPlacingBuildingNodeId(null);
    setPlacingElementKind(null);
    setPlacingArrivalBuilding(null);
    setIsPlacingDBBuilding(false);
    setPlaceBuildingModalCoord(null);
    setPlacePickerOpen(false);
    setContinuousPlaceMode(false);
  }, []);

  const clearAllGraphTools = useCallback(() => {
    setIsDrawingWalkway(false);
    setDraftWalkwayPoints([]);
    setDraftPathPoints([]);
    setDraftPathArrivalBuildingId(0);
    setSelectedSourceNodeId(null);
    setSplitTrackId(null);
  }, []);

  const handleToggleRouteOnlyMode = useCallback(() => {
    const next = !routeOnlyModeRef.current;
    if (next) {
      // Clear 3D selections/handles/placement tools only — preserve active routing sub-tool,
      // draftPathPoints, and selectedSourceNodeId so pressing R mid-draw never loses work.
      selected3DRef.current = null;
      setSelected3D(null);
      setSelectedElementId(null);
      setSelectedGroupId(null);
      setEditingGroupChildId(null);
      commitMultiSelectedIds(new Set());
      setSelectedWalkway(null);
      setEditVertices3D(false);
      clearAllPlacementTools();
      setIsDrawingWalkway(false);
      setDraftWalkwayPoints([]);
      setPanel3DForcedOpen(false);
      setMode((currMode) => {
        if (currMode === "customize_3d" || currMode === "edit_roads") {
          setSelectToggleActive(false);
          return "select";
        }
        return currMode;
      });
    }
    routeOnlyModeRef.current = next;
    setRouteOnlyMode(next);
  }, [clearAllPlacementTools, commitMultiSelectedIds]);

  // Safety net: auto-disable Route-Only Mode whenever any 3D building/model/walkway tool activates
  useEffect(() => {
    if (
      routeOnlyMode &&
      shouldAutoDisableRouteOnlyMode({
        nextMode: mode,
        activatingPlaceDBBuilding: isPlacingDBBuilding,
        activating3DPlacement: clickToPlace3D || placingElementKind !== null,
        activatingDrawWalkway: isDrawingWalkway,
      })
    ) {
      routeOnlyModeRef.current = false;
      setRouteOnlyMode(false);
    }
  }, [
    routeOnlyMode,
    mode,
    isPlacingDBBuilding,
    clickToPlace3D,
    placingElementKind,
    isDrawingWalkway,
  ]);

  const handleModeChange = (nextMode: AdminEditorMode) => {
    setSelectToggleActive(false);
    if (nextMode === "edit_roads") {
      openRoads();
      return;
    }
    if (mode === "edit_roads") {
      setPanel3DForcedOpen(false);
      setPanel3DCollapsed(true);
    }
    setSelectedSourceNodeId(null);
    setSplitTrackId(null);
    setIsDrawingWalkway(false);
    setDraftWalkwayPoints([]);
    setPlaceNodePopover(null);
    setRouteOnlyMode((prev) => resolveRouteOnlyNextState(prev, { nextMode }));
    const hideTransition = resolveHideAllNodesTransition(
      hideAllNodesRef.current,
      { nextMode }
    );
    if (hideTransition.autoUnhidden) {
      setHideAllNodesPersisted(false);
      showToast("info", "แสดงจุดอัตโนมัติสำหรับเครื่องมือทำเส้นทาง");
    }
    if (nextMode === "draw_path") {
      setPathPaused(false);
    } else if (!pausedPath) {
      setDraftPathPoints([]);
    }
    if (nextMode === "customize_3d") {
      setMapViewMode("3d");
      setShowSurveys(false);
      setMode("customize_3d");
      setPanel3DCollapsed(false);
      setPanel3DForcedOpen(true);
      return;
    }
    // Switching to any non-3D mode immediately cancels active 3D placement & clears Ghost Preview
    clearAllPlacementTools();
    setEditVertices3D(false);
    setMode(nextMode);
    if (nextMode !== "select") {
      setPanel3DForcedOpen(false);
    }
  };

  // Smart UX Guardrail: auto-unhide nodes if admin starts placing an Orange building arrival point while hidden
  useEffect(() => {
    if (!placingArrivalBuilding) return;
    const hideTransition = resolveHideAllNodesTransition(
      hideAllNodesRef.current,
      { placingArrivalBuilding: true }
    );
    if (hideTransition.autoUnhidden) {
      setHideAllNodesPersisted(false);
      showToast("info", "แสดงจุดอัตโนมัติสำหรับเครื่องมือทำเส้นทาง");
    }
  }, [placingArrivalBuilding, setHideAllNodesPersisted, showToast]);

  const handleRequestWorkspaceModeChange = useCallback(
    (next: WorkspaceMode) => {
      if (next === workspaceMode) return;
      if (next === "viewer") {
        setSelectToggleActive(false);
        setMode(prev => prev === "edit_roads" ? "select" : prev);
        // Pause transient editing overlays & panels cleanly while preserving ALL unsaved 3D / path work!
        clearAllPlacementTools();
        setIsPlacingDBBuilding(false);
        setPlaceBuildingModalCoord(null);
        setEditVertices3D(false);
        setPlaceNodePopover(null);
        setPlacingArrivalBuilding(null);
        setModeInfoOpen(false);
        setPanel3DCollapsed(true);
        setPanel3DForcedOpen(false);
        setWorkspaceMode("viewer");
        return;
      }

      // Switching Viewer -> Edit: always ask for confirmation (both LIVE & DRAFT)
      if (!activeVersion) return;
      setEditConfirmModalOpen(true);
    },
    [
      workspaceMode,
      activeVersion,
      clearAllPlacementTools,
    ]
  );

  const activate3DPlacementTool = useCallback(
    (
      tool:
        | { type: "element"; kind: CustomMapElementKind }
        | { type: "block3d"; buildingNodeId?: number | null; openPicker?: boolean }
    ) => {
      if (isReadOnly) return;
      setSelectToggleActive(false);

      if (tool.type === "element" && placingElementKind === tool.kind) {
        setPlacingElementKind(null);
        setContinuousPlaceMode(false);
        return;
      }
      if (
        tool.type === "block3d" &&
        tool.openPicker &&
        clickToPlace3D &&
        placingBuildingNodeId === null
      ) {
        clearAllPlacementTools();
        return;
      }

      // Immediately switch to 3D Model mode and clear conflicting graph/path states
      setRouteOnlyMode((prev) =>
        resolveRouteOnlyNextState(prev, { activating3DPlacement: true })
      );
      clearAllGraphTools();
      setMapViewMode("3d");
      setShowSurveys(false);
      setMode("customize_3d");
      setClickToMove3D(false);
      setEditVertices3D(false);

      if (tool.type === "element") {
        setClickToPlace3D(false);
        setPlacingBuildingNodeId(null);
        setPlacePickerOpen(false);
        setPlacingElementKind(tool.kind);
        setContinuousPlaceMode(MULTI_PLACE_DEFAULT_KINDS.has(tool.kind));
        return;
      }

      setPlacingElementKind(null);
      setPlacingBuildingNodeId(tool.buildingNodeId ?? null);
      setClickToPlace3D(true);
      setContinuousPlaceMode(false);
      if (tool.openPicker) {
        setPanel3DCollapsed(false);
        setPanel3DForcedOpen(true);
        setInspectorTab("properties");
        setPlacePickerSearch("");
        setPlacePickerOpen(true);
      } else {
        setPlacePickerOpen(false);
      }
    },
    [
      isReadOnly,
      clearAllGraphTools,
      clearAllPlacementTools,
      placingElementKind,
      clickToPlace3D,
      placingBuildingNodeId,
    ]
  );

  const handleActivatePlacementElement = useCallback(
    (kind: CustomMapElementKind) => {
      activate3DPlacementTool({ type: "element", kind });
    },
    [activate3DPlacementTool]
  );

  const handleActivateBlock3DPicker = useCallback(() => {
    activate3DPlacementTool({ type: "block3d", buildingNodeId: null, openPicker: true });
  }, [activate3DPlacementTool]);

  const handleStartBlock3DPlacement = useCallback(
    (buildingNodeId: number | null) => {
      activate3DPlacementTool({ type: "block3d", buildingNodeId, openPicker: false });
    },
    [activate3DPlacementTool]
  );

  const handleToggleDrawCoveredWalkway = useCallback(() => {
    if (isReadOnly) return;
    setSelectToggleActive(false);
    setSelectedWalkway(null);
    setDraftWalkwayPoints([]);
    if (isDrawingWalkway) {
      setIsDrawingWalkway(false);
      return;
    }
    setRouteOnlyMode((prev) =>
      resolveRouteOnlyNextState(prev, { activatingDrawWalkway: true })
    );
    clearAllPlacementTools();
    setDraftPathPoints([]);
    setSelectedSourceNodeId(null);
    setSplitTrackId(null);
    setEditVertices3D(false);
    setMode("customize_3d");
    setIsDrawingWalkway(true);
  }, [isReadOnly, isDrawingWalkway, clearAllPlacementTools]);

  const cloneOverridesSnapshot = useCallback(
    (src: Map3DOverridesPayload): Map3DOverridesPayload => ({
      hidden_road_ids: structuredClone(src.hidden_road_ids ?? []),
      road_overrides: structuredClone(src.road_overrides ?? {}),
      custom_roads: structuredClone(src.custom_roads ?? []),
      overrides: JSON.parse(JSON.stringify(src.overrides || {})),
      custom_parts: JSON.parse(JSON.stringify(src.custom_parts || [])),
      custom_elements: JSON.parse(JSON.stringify(src.custom_elements || [])),
      hidden_element_ids: [...(src.hidden_element_ids || [])],
      walkway_lines: JSON.parse(JSON.stringify(src.walkway_lines || [])),
      hidden_walkway_line_ids: [...(src.hidden_walkway_line_ids || [])],
      groups: JSON.parse(JSON.stringify(src.groups || [])),
    }),
    []
  );

  // Capture before committing. State updaters can run later or twice in Strict Mode.
  const capture3D = useCallback(() => ({
    overrides3D: cloneOverridesSnapshot(overrides3DRef.current),
    selected3D: selected3DRef.current ? { ...selected3DRef.current } : null,
    selected3DIsCustom, selected3DIsWing, selectedGroupId,
  }), [cloneOverridesSnapshot, selected3DIsCustom, selected3DIsWing, selectedGroupId]);

  const pushUndoSnapshot = useCallback(() => {
    const snapshot = capture3D();
    setRedoStack([]);
    setUndoStack(prev => [...prev.slice(-39), snapshot]);
  }, [capture3D]);

  const restore3D = useCallback((snapshot: (typeof undoStack)[number]) => {
    // Building undo must never restore an older copy of the visual roads.
    commitOverrides3D({ ...snapshot.overrides3D, ...roadFields(overrides3DRef.current) }, { markUnsaved: true });
    selected3DRef.current = snapshot.selected3D;
    setSelected3D(snapshot.selected3D);
    setSelected3DIsCustom(snapshot.selected3DIsCustom);
    setSelected3DIsWing(snapshot.selected3DIsWing);
    setSelectedGroupId(snapshot.overrides3D.groups?.some(g => g.id === snapshot.selectedGroupId)
      ? snapshot.selectedGroupId ?? null : null);
    setEditingGroupChildId(null);
    commitMultiSelectedIds(new Set());
  }, [commitOverrides3D, commitMultiSelectedIds]);

  const handleUndo3D = useCallback(() => {
    const last = undoStack.at(-1);
    if (!last) return;
    const snapshot = capture3D();
    setRedoStack(prev => [...prev.slice(-29), snapshot]);
    setUndoStack(prev => prev.slice(0, -1));
    restore3D(last);
    showToast("success", "ย้อนกลับการปรับแต่งล่าสุดแล้ว (Undo)");
  }, [undoStack, capture3D, restore3D, showToast]);

  const handleRedo3D = useCallback(() => {
    const next = redoStack.at(-1);
    if (!next) return;
    const snapshot = capture3D();
    setUndoStack(prev => [...prev.slice(-29), snapshot]);
    setRedoStack(prev => prev.slice(0, -1));
    restore3D(next);
    showToast("success", "ทำซ้ำการปรับแต่งแล้ว (Redo)");
  }, [redoStack, capture3D, restore3D, showToast]);

  const handleUndoMapAction = useCallback(async () => {
    if (isUndoingMap || mapUndoStack.length === 0) return;
    const last = mapUndoStack[mapUndoStack.length - 1];
    setMapUndoStack((prev) => prev.slice(0, -1));
    setIsUndoingMap(true);
    try {
      if (last.kind === "batch_path") {
        for (const eid of last.edgeIds) {
          await api.delete(`/api/admin/edges/${eid}`).catch(() => { });
        }
        for (const nid of last.createdNodeIds) {
          await api.delete(`/api/admin/nodes/${nid}`).catch(() => { });
        }
      } else if (last.kind === "split_edge") {
        for (const eid of last.createdEdgeIds) {
          await api.delete(`/api/admin/edges/${eid}`).catch(() => { });
        }
        await api.delete(`/api/admin/nodes/${last.createdNodeId}`).catch(() => { });
        await api.post("/api/admin/edges", {
          from_node: last.originalEdge.from_node,
          to_node: last.originalEdge.to_node,
          instruction: last.originalEdge.instruction || "",
          is_wheelchair_friendly: last.originalEdge.is_wheelchair_friendly,
          is_covered: Boolean(last.originalEdge.is_covered),
          is_indoor_passthrough: Boolean(last.originalEdge.is_indoor_passthrough),
          closure_reason: last.originalEdge.closure_reason || "",
        });
      } else if (last.kind === "create_edge") {
        await api.delete(`/api/admin/edges/${last.edgeId}`);
      } else if (last.kind === "update_edge") {
        await api.put(`/api/admin/edges/${last.before.id}`, {
          is_active: last.before.is_active,
          is_wheelchair_friendly: last.before.is_wheelchair_friendly,
          is_covered: Boolean(last.before.is_covered),
          is_indoor_passthrough: Boolean(last.before.is_indoor_passthrough),
          instruction: last.before.instruction || "",
          closure_reason: last.before.closure_reason || "",
        });
      } else if (last.kind === "delete_edge") {
        await api.post("/api/admin/edges", {
          from_node: last.before.from_node,
          to_node: last.before.to_node,
          instruction: last.before.instruction || "",
          is_wheelchair_friendly: last.before.is_wheelchair_friendly,
          is_covered: Boolean(last.before.is_covered),
          is_indoor_passthrough: Boolean(last.before.is_indoor_passthrough),
          closure_reason: last.before.closure_reason || "",
        });
      } else if (last.kind === "create_node") {
        await api.delete(`/api/admin/nodes/${last.nodeId}`);
      } else if (last.kind === "update_node") {
        await api.put(`/api/admin/nodes/${last.before.id}`, {
          name: last.before.name || "",
          is_building: last.before.is_building,
          node_type: last.before.node_type || (last.before.is_building ? "building" : "junction"),
          floor: last.before.floor || "",
          building_node_id: last.before.building_node_id || 0,
          keywords: last.before.keywords || "",
          indoor_guide: last.before.indoor_guide || "",
          image_url: last.before.image_url || "",
          lat: last.before.lat,
          lng: last.before.lng,
        });
      } else if (last.kind === "delete_node") {
        await api.post(
          "/api/admin/nodes",
          {
            name: last.before.name || "",
            is_building: last.before.is_building,
            node_type: last.before.node_type || (last.before.is_building ? "building" : "junction"),
            floor: last.before.floor || "",
            building_node_id: last.before.building_node_id || 0,
            keywords: last.before.keywords || "",
            indoor_guide: last.before.indoor_guide || "",
            image_url: last.before.image_url || "",
            lat: last.before.lat,
            lng: last.before.lng,
          },
          {
            params: activeVersionId
              ? { version_id: activeVersionId }
              : undefined,
          }
        );
      }

      if (activeVersionId) {
        await refreshNodesAndEdges(activeVersionId);
      }
      showToast("success", "ย้อนกลับแล้ว");
    } catch (err) {
      showToast("error", extractApiError(err, "ย้อนกลับไม่สำเร็จ"));
    } finally {
      setIsUndoingMap(false);
    }
  }, [isUndoingMap, mapUndoStack, activeVersionId, refreshNodesAndEdges, showToast]);

  const handleGlobalUndo = useCallback(() => {
    if (effectiveMapMode === "draw_path" && draftPathPoints.length > 0) {
      setDraftPathPoints((prev) => prev.slice(0, -1));
      return;
    }
    if (undoStack.length > 0) {
      handleUndo3D();
      return;
    }
    if (mapUndoStack.length > 0) {
      handleUndoMapAction();
    }
  }, [
    effectiveMapMode,
    draftPathPoints.length,
    undoStack.length,
    handleUndo3D,
    mapUndoStack.length,
    handleUndoMapAction,
  ]);

  // The unified keyboard handler below owns Ctrl+Z and Escape.
  const handleSelectBuilding3D = useCallback(
    (
      b: Building3DProps | null,
      options?: { shiftKey?: boolean; forceChildDrillDown?: boolean }
    ) => {
      setClickToMove3D(false);
      setClickToPlace3D(false);
      if (!b) {
        selected3DRef.current = null;
        setSelected3D(null);
        return;
      }

      const existingCustom = overrides3DRef.current.custom_parts.find(
        (p) => p.id === b.id
      );
      const existingOv = overrides3DRef.current.overrides[b.id];
      const memberGroupId =
        existingCustom?.group_id || existingOv?.group_id || b.group_id || null;
      const validGroup = memberGroupId
        ? (overrides3DRef.current.groups || []).find((g) => g.id === memberGroupId) ??
          null
        : null;

      // Shift + Click -> toggle item (or its parent group) in multiSelectedIds for Ctrl+G grouping
      if (options?.shiftKey) {
        if (isReadOnly) {
          showToast(
            "error",
            "โหมดดูอย่างเดียว (LIVE) — กรุณากด 'แก้ไขแมพจริง' หรือสลับเป็นฉบับร่างก่อนเลือกหลายชิ้นเพื่อรวมกลุ่ม"
          );
          return;
        }
        const targetId = validGroup ? validGroup.id : b.id;
        const activeSingleId =
          selectedGroupId && !editingGroupChildId
            ? selectedGroupId
            : selected3DRef.current?.id || selectedElementId || null;
        const nextSet = commitMultiSelectedIds((prev) =>
          toggleMultiSelection(prev, targetId, activeSingleId)
        );
        setSelectedGroupId(null);
        setEditingGroupChildId(null);
        if (nextSet.size >= 2) {
          selected3DRef.current = null;
          setSelected3D(null);
          setSelectedElementId(null);
          setSelectedWalkway(null);
          setEditVertices3D(false);
          setInspectorTab("properties");
        }
        setPanel3DCollapsed(false);
        setPanel3DForcedOpen(true);
        return;
      }

      // Single-click on any grouped block selects the entire Group as 1 unified item
      if (validGroup && !options?.forceChildDrillDown) {
        commitMultiSelectedIds(new Set());
        selected3DRef.current = null;
        setSelected3D(null);
        setSelectedElementId(null);
        setSelectedWalkway(null);
        setEditVertices3D(false);
        setSelectedGroupId(validGroup.id);
        setEditingGroupChildId(null);
        setPanel3DCollapsed(false);
        setPanel3DForcedOpen(true);
        return;
      }

      // Single item or Child Drill-Down selection
      commitMultiSelectedIds(new Set());
      if (validGroup && options?.forceChildDrillDown) {
        setSelectedGroupId(validGroup.id);
        setEditingGroupChildId(b.id);
      } else {
        setSelectedGroupId(null);
        setEditingGroupChildId(null);
      }

      if (existingCustom) {
        setSelected3DIsCustom(true);
        setSelected3DIsWing(existingCustom.is_wing);
        const nextSel: Building3DOverride = {
          id: existingCustom.id,
          name: existingCustom.name,
          short_name: existingCustom.short_name,
          center_lat: existingCustom.center_lat,
          center_lng: existingCustom.center_lng,
          width_m: existingCustom.width_m,
          depth_m: existingCustom.depth_m,
          angle_deg: existingCustom.angle_deg,
          height: existingCustom.height,
          base_height: existingCustom.base_height,
          color: existingCustom.color,
          opacity: normalizeBuildingOpacity(existingCustom.opacity),
          is_blank: Boolean(existingCustom.is_blank),
          linked_node_id: existingCustom.linked_node_id ?? null,
          polygon_ring: existingCustom.polygon_ring
            ? existingCustom.polygon_ring.map(([lng, lat]) => [lng, lat])
            : undefined,
          group_id: existingCustom.group_id,
        };
        selected3DRef.current = nextSel;
        setSelected3D(nextSel);
        return;
      }

      setSelected3DIsCustom(false);
      setSelected3DIsWing(Boolean(b.is_wing));
      const nextSel: Building3DOverride = {
        id: b.id,
        name: existingOv?.name ?? b.name,
        short_name: existingOv?.short_name ?? b.short_name,
        center_lat: existingOv?.center_lat ?? b.center_lat,
        center_lng: existingOv?.center_lng ?? b.center_lng,
        width_m: existingOv?.width_m ?? b.width_m ?? 28,
        depth_m: existingOv?.depth_m ?? b.depth_m ?? 20,
        angle_deg: existingOv?.angle_deg ?? b.angle_deg ?? -24,
        height: existingOv?.height ?? b.height ?? 12,
        base_height: existingOv?.base_height ?? b.base_height ?? 0,
        color: existingOv?.color ?? b.color ?? "#E2E8F0",
        opacity: normalizeBuildingOpacity(existingOv?.opacity ?? b.opacity),
        is_blank: Boolean(existingOv?.is_blank ?? b.is_blank),
        linked_node_id: existingOv?.linked_node_id ?? b.linked_node_id ?? null,
        polygon_ring: existingOv?.polygon_ring
          ? existingOv.polygon_ring.map(([lng, lat]) => [lng, lat])
          : undefined,
        group_id: existingOv?.group_id,
      };
      selected3DRef.current = nextSel;
      setSelected3D(nextSel);
    },
    [
      isReadOnly,
      selectedGroupId,
      editingGroupChildId,
      selectedElementId,
      commitMultiSelectedIds,
      showToast,
    ]
  );

  const updateSelected3DField = useCallback(
    (
      patch: Partial<Building3DOverride>,
      nextIsWing?: boolean,
      recordUndo = false
    ) => {
      const prev = selected3DRef.current;
      if (!prev) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const normalizedPatch: Partial<Building3DOverride> = { ...patch };
      const hasExplicitPolygonPatch = "polygon_ring" in patch;
      if (
        !hasExplicitPolygonPatch &&
        prev.polygon_ring &&
        prev.polygon_ring.length >= 3
      ) {
        let transformedRing = prev.polygon_ring.map(
          ([lng, lat]) => [lng, lat] as [number, number]
        );
        let ringChanged = false;

        // 1. Translate custom polygon ring when moving center via nudge or click-to-move
        if (
          normalizedPatch.center_lat !== undefined ||
          normalizedPatch.center_lng !== undefined
        ) {
          const prevC = ringCentroid(transformedRing);
          const nextLat = normalizedPatch.center_lat ?? prevC.lat;
          const nextLng = normalizedPatch.center_lng ?? prevC.lng;
          const dLat = nextLat - prevC.lat;
          const dLng = nextLng - prevC.lng;
          if (Math.abs(dLat) > 1e-8 || Math.abs(dLng) > 1e-8) {
            transformedRing = transformedRing.map(([lng, lat]) => [
              Number((lng + dLng).toFixed(6)),
              Number((lat + dLat).toFixed(6)),
            ]);
            ringChanged = true;
          }
        }

        // 2. Scale custom polygon ring when width_m / depth_m changes from side panel
        if (
          normalizedPatch.width_m !== undefined ||
          normalizedPatch.depth_m !== undefined
        ) {
          const prevW = Math.max(1, prev.width_m || 24);
          const prevD = Math.max(1, prev.depth_m || 16);
          const nextW = Math.max(1, normalizedPatch.width_m ?? prevW);
          const nextD = Math.max(1, normalizedPatch.depth_m ?? prevD);
          const scaleX = nextW / prevW;
          const scaleY = nextD / prevD;
          if (Math.abs(scaleX - 1) > 1e-4 || Math.abs(scaleY - 1) > 1e-4) {
            const c = ringCentroid(transformedRing);
            transformedRing = scalePolygonRingAroundAnchor(
              transformedRing,
              c.lat,
              c.lng,
              scaleX,
              scaleY,
              prev.angle_deg ?? -24
            );
            ringChanged = true;
          }
        }

        // 3. Rotate custom polygon ring when angle_deg changes from side panel
        if (normalizedPatch.angle_deg !== undefined) {
          const prevAngle = Number.isFinite(prev.angle_deg) ? prev.angle_deg : -24;
          const deltaDeg = normalizedPatch.angle_deg - prevAngle;
          if (Math.abs(deltaDeg) > 1e-4) {
            const c = ringCentroid(transformedRing);
            transformedRing = rotatePolygonRingAroundCenter(
              transformedRing,
              c.lat,
              c.lng,
              deltaDeg
            );
            ringChanged = true;
          }
        }

        if (ringChanged) {
          normalizedPatch.polygon_ring = transformedRing;
          const nextC = ringCentroid(transformedRing);
          normalizedPatch.center_lat = nextC.lat;
          normalizedPatch.center_lng = nextC.lng;
        }
      }

      if (
        normalizedPatch.polygon_ring &&
        normalizedPatch.polygon_ring.length >= 3 &&
        (normalizedPatch.center_lat === undefined ||
          normalizedPatch.center_lng === undefined)
      ) {
        const c = ringCentroid(normalizedPatch.polygon_ring);
        normalizedPatch.center_lat = c.lat;
        normalizedPatch.center_lng = c.lng;
      }
      const updated: Building3DOverride = { ...prev, ...normalizedPatch };
      selected3DRef.current = updated;
      setSelected3D(updated);
      commitOverrides3D(
        (curr) => {
          const idx = curr.custom_parts.findIndex((p) => p.id === updated.id);
          if (idx >= 0) {
            const nextParts = [...curr.custom_parts];
            nextParts[idx] = {
              ...nextParts[idx],
              name: updated.name ?? nextParts[idx].name,
              short_name: updated.short_name ?? nextParts[idx].short_name,
              is_wing: nextIsWing ?? nextParts[idx].is_wing,
              center_lat: updated.center_lat,
              center_lng: updated.center_lng,
              width_m: updated.width_m,
              depth_m: updated.depth_m,
              angle_deg: updated.angle_deg,
              height: updated.height,
              base_height: updated.base_height,
              color: updated.color,
              opacity: normalizeBuildingOpacity(
                updated.opacity ?? nextParts[idx].opacity
              ),
              is_blank: updated.is_blank,
              linked_node_id: updated.linked_node_id ?? null,
              polygon_ring: updated.polygon_ring,
            };
            return { ...curr, custom_parts: nextParts };
          }
          return {
            ...curr,
            overrides: {
              ...curr.overrides,
              [updated.id]: updated,
            },
          };
        },
        { markUnsaved: true }
      );
      if (nextIsWing !== undefined) {
        setSelected3DIsWing(nextIsWing);
      }
    },
    [pushUndoSnapshot, commitOverrides3D]
  );

  // Keep every linked Green building-center node locked to its 3D block's geometric centroid
  // across all commits: drag, resize, rotate, polygon vertex edit, side-panel inputs, link/place, Undo/Redo, Revert.
  // Never moves Orange arrival dots or Blue path nodes.
  useEffect(() => {
    const centroidByNodeId = new Map<number, { lat: number; lng: number }>();

    for (const ov of Object.values(overrides3D.overrides || {})) {
      if (ov.hidden || !ov.linked_node_id || ov.linked_node_id <= 0) continue;
      const c =
        ov.polygon_ring && ov.polygon_ring.length >= 3
          ? ringCentroid(ov.polygon_ring)
          : { lat: ov.center_lat, lng: ov.center_lng };
      if (Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        centroidByNodeId.set(ov.linked_node_id, {
          lat: Number(c.lat.toFixed(6)),
          lng: Number(c.lng.toFixed(6)),
        });
      }
    }

    for (const part of overrides3D.custom_parts || []) {
      if (part.is_wing || part.group_id || !part.linked_node_id || part.linked_node_id <= 0) {
        continue;
      }
      const c =
        part.polygon_ring && part.polygon_ring.length >= 3
          ? ringCentroid(part.polygon_ring)
          : { lat: part.center_lat, lng: part.center_lng };
      if (Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        centroidByNodeId.set(part.linked_node_id, {
          lat: Number(c.lat.toFixed(6)),
          lng: Number(c.lng.toFixed(6)),
        });
      }
    }

    for (const grp of overrides3D.groups || []) {
      if (grp.hidden || !grp.linked_node_id || grp.linked_node_id <= 0) continue;
      const c = computeGroupCentroidFromPayload(overrides3D, grp.id);
      if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        centroidByNodeId.set(grp.linked_node_id, {
          lat: Number(c.lat.toFixed(6)),
          lng: Number(c.lng.toFixed(6)),
        });
      }
    }

    if (centroidByNodeId.size === 0) return;

    setNodes((prev) => {
      let changed = false;
      const next = prev.map((n) => {
        if (!n.is_building) return n;
        const target = centroidByNodeId.get(n.id);
        if (!target) return n;
        if (
          Math.abs(n.lat - target.lat) < 1e-6 &&
          Math.abs(n.lng - target.lng) < 1e-6
        ) {
          return n;
        }
        changed = true;
        return { ...n, lat: target.lat, lng: target.lng };
      });
      return changed ? next : prev;
    });
  }, [overrides3D]);

  const nudgeSelected3D = useCallback(
    (dNorthMeters: number, dEastMeters: number) => {
      if (!selected3D) return;
      const cosLat = Math.cos((selected3D.center_lat * Math.PI) / 180);
      const nextLat = Number(
        (selected3D.center_lat + dNorthMeters / 111320).toFixed(6)
      );
      const nextLng = Number(
        (selected3D.center_lng + dEastMeters / (111320 * cosLat)).toFixed(6)
      );
      updateSelected3DField({ center_lat: nextLat, center_lng: nextLng }, undefined, true);
    },
    [selected3D, updateSelected3DField]
  );

  // Vertical elevation nudge: since `height` is top elevation from ground in MapLibre,
  // shift BOTH `base_height` and `height` together to preserve exact block thickness.
  const nudgeSelected3DVertical = useCallback(
    (deltaMeters: number) => {
      if (!selected3D) return;
      const prevBase = Number.isFinite(selected3D.base_height)
        ? selected3D.base_height
        : 0;
      const prevHeight = Number.isFinite(selected3D.height)
        ? selected3D.height
        : 12;
      const thickness = Math.max(0.5, prevHeight - prevBase);
      const maxBase = Math.max(0, 80 - thickness);
      const nextBase = Number(
        Math.max(0, Math.min(maxBase, prevBase + deltaMeters)).toFixed(2)
      );
      const nextHeight = Number((nextBase + thickness).toFixed(2));
      if (nextBase === prevBase && nextHeight === prevHeight) return;
      updateSelected3DField(
        { base_height: nextBase, height: nextHeight },
        undefined,
        true
      );
    },
    [selected3D, updateSelected3DField]
  );

  const placingBuilding = useMemo(
    () =>
      placingBuildingNodeId
        ? dbBuildings.find((b) => b.id === placingBuildingNodeId) ?? null
        : null,
    [dbBuildings, placingBuildingNodeId]
  );

  const syncBuildingNodeCoords = useCallback(
    async (bldg: MapNode, lat: number, lng: number) => {
      const nextLat = Number(lat.toFixed(6));
      const nextLng = Number(lng.toFixed(6));
      try {
        const res = await api.put<MapNode>(`/api/admin/nodes/${bldg.id}`, {
          name: bldg.name,
          is_building: true,
          node_type: bldg.node_type || "building",
          floor: bldg.floor || "",
          building_node_id: bldg.building_node_id ?? null,
          badge_label: bldg.badge_label || "",
          floor_range: bldg.floor_range || "",
          service_status: bldg.service_status || "open",
          status_color: bldg.status_color || "",
          category_id: bldg.category_id ?? null,
          keywords: bldg.keywords || "",
          indoor_guide: bldg.indoor_guide || "",
          image_url: bldg.image_url || "",
          image_urls: Array.isArray(bldg.image_urls) ? bldg.image_urls : [],
          lat: nextLat,
          lng: nextLng,
        });
        setNodes((prev) =>
          prev.map((n) =>
            n.id === bldg.id
              ? { ...n, ...res.data, lat: nextLat, lng: nextLng }
              : n
          )
        );
      } catch {
        // Non-fatal: 3D block is still placed cleanly
      }
    },
    []
  );

  const handleAddBlock3D = useCallback(
    (
      asWing = false,
      customLat?: number,
      customLng?: number,
      keepPlacing = false,
      explicitBuilding?: MapNode | null
    ) => {
      pushUndoSnapshot();
      const baseLat =
        customLat ??
        (asWing && selected3D
          ? selected3D.center_lat + 0.0001
          : mapViewportCenter[0]);
      const baseLng =
        customLng ??
        (asWing && selected3D
          ? selected3D.center_lng + 0.0001
          : mapViewportCenter[1]);

      const chosenBldg = !asWing
        ? explicitBuilding !== undefined
          ? explicitBuilding
          : placingBuilding
        : null;
      const chosenCatColor = chosenBldg?.category_id
        ? categories.find((c) => c.id === chosenBldg.category_id)?.color_hex
        : undefined;
      const finalLat = Number(baseLat.toFixed(6));
      const finalLng = Number(baseLng.toFixed(6));

      const isBlankBlock = !asWing && !chosenBldg;
      const newPart: Custom3DPart = {
        id: `custom-3d-${Date.now()}`,
        parent_id: asWing && selected3D ? selected3D.id : undefined,
        name: asWing
          ? `ส่วนยื่น ${selected3D?.short_name || selected3D?.name || "อาคาร"}`
          : chosenBldg?.name || "บล็อกเปล่า",
        short_name: asWing || isBlankBlock ? "" : chosenBldg?.name || "",
        is_wing: asWing,
        is_blank: isBlankBlock,
        center_lat: finalLat,
        center_lng: finalLng,
        width_m: asWing ? 18 : 24,
        depth_m: asWing ? 12 : 16,
        angle_deg: selected3D?.angle_deg ?? -24,
        height: asWing
          ? Math.max(8, Math.round((selected3D?.height ?? 16) * 0.65))
          : chosenBldg
            ? inferHeightFromBuilding(chosenBldg, 14)
            : 12,
        base_height: 0,
        color: asWing
          ? selected3D?.color ?? "#EAB308"
          : isBlankBlock
            ? "#94A3B8"
            : chosenCatColor || selected3D?.color || "#0EA5E9",
        linked_node_id: asWing
          ? selected3D?.linked_node_id ?? null
          : chosenBldg?.id ?? null,
      };
      commitOverrides3D(
        (curr) => ({
          ...curr,
          custom_parts: [...curr.custom_parts, newPart],
        }),
        { markUnsaved: true }
      );
      if (!keepPlacing) {
        setSelected3DIsCustom(true);
        setSelected3DIsWing(newPart.is_wing);
        const nextSel: Building3DOverride = {
          id: newPart.id,
          name: newPart.name,
          short_name: newPart.short_name,
          center_lat: newPart.center_lat,
          center_lng: newPart.center_lng,
          width_m: newPart.width_m,
          depth_m: newPart.depth_m,
          angle_deg: newPart.angle_deg,
          height: newPart.height,
          base_height: newPart.base_height,
          color: newPart.color,
          is_blank: newPart.is_blank,
          linked_node_id: newPart.linked_node_id ?? null,
        };
        selected3DRef.current = nextSel;
        setSelected3D(nextSel);
      }
      setPlacingBuildingNodeId(null);

      if (chosenBldg) {
        void syncBuildingNodeCoords(chosenBldg, finalLat, finalLng);
        showToast(
          "success",
          `วางบล็อก 3D "${chosenBldg.name}" และอัปเดตพิกัดหมุดตึกแล้ว (อย่าลืมกด "บันทึก")`
        );
      } else if (keepPlacing) {
        showToast(
          "success",
          "วางบล็อกเปล่า 3D แล้ว — คลิกต่อเพื่อวางเพิ่ม หรือกด Esc เพื่อจบ"
        );
      } else {
        showToast(
          "success",
          asWing
            ? "เพิ่มปีกยื่น 3D แล้ว ลากจุดจับเพื่อจัดวางได้เลย"
            : "วางบล็อกเปล่า 3D แล้ว ปรับขนาด/สี/ดัดมุม หรือผูกตึกทีหลังได้"
        );
      }
    },
    [
      selected3D,
      mapViewportCenter,
      pushUndoSnapshot,
      showToast,
      placingBuilding,
      categories,
      syncBuildingNodeCoords,
    ]
  );

  const handleDuplicateSelected3D = useCallback(() => {
    if (!selected3D) return;
    pushUndoSnapshot();
    const cosLat = Math.cos((selected3D.center_lat * Math.PI) / 180);
    const rad = (selected3D.angle_deg * Math.PI) / 180;
    const shiftM = Math.min(18, Math.max(8, selected3D.width_m * 0.45));
    const dx = Math.cos(rad) * shiftM;
    const dy = Math.sin(rad) * shiftM;
    const nextLat = Number((selected3D.center_lat + dy / 111320).toFixed(6));
    const nextLng = Number(
      (selected3D.center_lng + dx / (111320 * cosLat)).toFixed(6)
    );

    const dupPart: Custom3DPart = {
      id: `custom-3d-${Date.now()}`,
      parent_id: selected3D.id,
      name: `${selected3D.name || selected3D.short_name || "บล็อก"} (คัดลอก)`,
      short_name: "",
      is_wing: !selected3D.is_blank,
      is_blank: Boolean(selected3D.is_blank),
      center_lat: nextLat,
      center_lng: nextLng,
      width_m: selected3D.width_m,
      depth_m: selected3D.depth_m,
      angle_deg: selected3D.angle_deg,
      height: selected3D.height,
      base_height: selected3D.base_height,
      color: selected3D.color,
      opacity: normalizeBuildingOpacity(selected3D.opacity),
      linked_node_id: selected3D.is_blank ? null : selected3D.linked_node_id ?? null,
    };

    commitOverrides3D(
      (curr) => ({
        ...curr,
        custom_parts: [...curr.custom_parts, dupPart],
      }),
      { markUnsaved: true }
    );
    setSelected3DIsCustom(true);
    setSelected3DIsWing(dupPart.is_wing);
    const nextDupSel: Building3DOverride = {
      id: dupPart.id,
      name: dupPart.name,
      short_name: dupPart.short_name,
      center_lat: dupPart.center_lat,
      center_lng: dupPart.center_lng,
      width_m: dupPart.width_m,
      depth_m: dupPart.depth_m,
      angle_deg: dupPart.angle_deg,
      height: dupPart.height,
      base_height: dupPart.base_height,
      color: dupPart.color,
      opacity: dupPart.opacity,
      is_blank: dupPart.is_blank,
      linked_node_id: dupPart.linked_node_id ?? null,
    };
    selected3DRef.current = nextDupSel;
    setSelected3D(nextDupSel);
    showToast("success", "คัดลอกบล็อก 3D เรียบร้อยแล้ว ลากต่อเป็นตึก L/U ได้เลย");
  }, [selected3D, pushUndoSnapshot, showToast]);

  const handleDeleteSelected3D = useCallback(async () => {
    if (!selected3D) return;
    const blockLabel = selected3D.name || selected3D.short_name || selected3D.id;
    const ok = await confirm({
      variant: "danger",
      title: "ลบบล็อก 3D นี้?",
      description: (
        <>
          <span className="inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-800 mr-1.5">
            &ldquo;{blockLabel}&rdquo;
          </span>
          บล็อกนี้จะถูกนำออกจากแผนที่ฉบับร่าง คุณสามารถกดย้อนกลับ (Ctrl+Z) ได้ก่อนกดบันทึก
        </>
      ),
      confirmLabel: "ลบบล็อก",
      cancelLabel: "ยกเลิก",
    });
    if (!ok) return;

    pushUndoSnapshot();
    const deletedParentGroupId = selected3D.group_id || null;
    if (selected3DIsCustom) {
      const nextPayload = commitOverrides3D(
        (curr) =>
          pruneEmptyGroups({
            ...curr,
            custom_parts: curr.custom_parts.filter((p) => p.id !== selected3D.id),
          }),
        { markUnsaved: true }
      );
      selected3DRef.current = null;
      setSelected3D(null);
      if (deletedParentGroupId) {
        const stillExists = (nextPayload.groups || []).some(
          (g) => g.id === deletedParentGroupId
        );
        setEditingGroupChildId(null);
        setSelectedGroupId(stillExists ? deletedParentGroupId : null);
      }
      showToast("success", "ลบบล็อก 3D ที่สร้างเองแล้ว (กดบันทึก 3D เพื่อยืนยัน)");
      return;
    }
    const nextPayload = commitOverrides3D(
      (curr) =>
        pruneEmptyGroups({
          ...curr,
          overrides: {
            ...curr.overrides,
            [selected3D.id]: { ...selected3D, hidden: true, group_id: undefined },
          },
        }),
      { markUnsaved: true }
    );
    selected3DRef.current = null;
    setSelected3D(null);
    if (deletedParentGroupId) {
      const stillExists = (nextPayload.groups || []).some(
        (g) => g.id === deletedParentGroupId
      );
      setEditingGroupChildId(null);
      setSelectedGroupId(stillExists ? deletedParentGroupId : null);
    }
    showToast("success", "ลบบล็อกนี้ออกจากแผนที่ 3D แล้ว (กดบันทึก 3D หรือ Undo ได้)");
  }, [selected3D, selected3DIsCustom, pushUndoSnapshot, showToast, confirm]);

  const handleResetSelected3D = useCallback(async () => {
    if (!selected3D || selected3DIsCustom) return;
    const blockLabel = selected3D.name || selected3D.short_name || selected3D.id;
    const ok = await confirm({
      variant: "warning",
      title: "ยืนยันการรีเซ็ตทรงตึก 3D",
      description: `ต้องการล้างการปรับแต่งตำแหน่ง ขนาด และสีของ "${blockLabel}" กลับเป็นค่าตั้งต้นใช่หรือไม่?`,
      confirmLabel: "รีเซ็ตค่าเดิม",
      cancelLabel: "ยกเลิก",
    });
    if (!ok) return;

    pushUndoSnapshot();
    commitOverrides3D(
      (curr) => {
        const nextOv = { ...curr.overrides };
        delete nextOv[selected3D.id];
        return { ...curr, overrides: nextOv };
      },
      { markUnsaved: true }
    );
    selected3DRef.current = null;
    setSelected3D(null);
    showToast("success", "รีเซ็ตทรงตึกกลับค่าตั้งต้นแล้ว (กดบันทึก 3D เพื่อยืนยัน)");
  }, [selected3D, selected3DIsCustom, pushUndoSnapshot, showToast, confirm]);

  const handleSave3DOverrides = useCallback(
    async (options?: {
      silent?: boolean;
      suppressSuccessToast?: boolean;
      suppressErrorToast?: boolean;
    }): Promise<{ ok: boolean; errorMessage?: string }> => {
      if (isReadOnly) return { ok: false };
      if (!activeVersionId || loaded3DVersion !== activeVersionId) {
        const errorMessage = "กรุณาโหลดข้อมูลแผนที่เวอร์ชันนี้ให้สำเร็จก่อนบันทึก";
        showToast("error", errorMessage);
        return { ok: false, errorMessage };
      }
      const silent = Boolean(options?.silent);
      const suppressSuccessToast = Boolean(options?.suppressSuccessToast);
      const suppressErrorToast = Boolean(options?.suppressErrorToast);
      flushActiveEditableInput();
      const local = overrides3DRef.current;
      const saved = lastSavedOverrides3DRef.current;
      const delta = roadSaveState(saved, local);
      const roadsOnly = mode === "edit_roads" || (delta.roadsDirty && !delta.otherDirty);
      if (roadsOnly) {
        if (activeVersion?.is_live !== false || activeVersion.id !== activeVersionId ||
            activeVersionIdRef.current !== activeVersionId || isLoadingData) return { ok: false };
        // A no-op PUT bypasses the Go road-only fast path and can schedule building sync.
        if (!delta.roadsDirty) return { ok: true };
      }
      const seq = ++saveSeqRef.current;
      const savedVersionId = activeVersionId;
      const mutationSeqAtSaveStart = editMutationSeqRef.current;
      // The endpoint replaces the entire file. Use the saved building data, not local edits.
      const payload = roadsOnly ? delta.payload : local;
      setIsSaving3D(true);
      try {
        const expectedRevision = map3DRevisionRef.current;
        const res = await api.put<Map3DOverridesPayload>(
          "/api/admin/map-3d-overrides",
          expectedRevision
            ? { ...payload, base_revision: expectedRevision }
            : payload,
          {
            params: savedVersionId
              ? { version_id: savedVersionId }
              : undefined,
            headers: expectedRevision
              ? { "If-Match": expectedRevision }
              : undefined,
          }
        );
        const isCurrentSave = () =>
          seq === saveSeqRef.current &&
          activeVersionIdRef.current === savedVersionId;
        if (!isCurrentSave()) {
          return { ok: false };
        }
        if (res.data.revision) {
          map3DRevisionRef.current = res.data.revision;
        }
        if ((payload.custom_roads?.length && !res.data.custom_roads?.length) ||
            (payload.hidden_road_ids?.length && !res.data.hidden_road_ids?.length) ||
            (Object.keys(payload.road_overrides ?? {}).length && !Object.keys(res.data.road_overrides ?? {}).length)) {
          const errorMessage = "เซิร์ฟเวอร์ยังไม่คืนข้อมูลถนน กรุณาตรวจสอบเวอร์ชัน Backend แล้วบันทึกอีกครั้ง";
          setMap3DConflictMessage(errorMessage);
          return { ok: false, errorMessage };
        }
        setMap3DConflictMessage(null);
        if (roadsOnly) {
          const baseline = { ...saved, ...roadFields(res.data) };
          lastSavedOverrides3DRef.current = baseline;
          const pending = roadSaveState(baseline, overrides3DRef.current);
          setHasUnsaved3DState(pending.roadsDirty || pending.otherDirty);
          if (!suppressSuccessToast) {
            showToast("success", pending.otherDirty
              ? "บันทึกถนนแล้ว งาน 3D อื่นยังค้างบันทึก"
              : "บันทึกถนนลงฉบับร่างแล้ว");
          }
          return { ok: true };
        }
        {
          const savedPayload: Map3DOverridesPayload = {
            hidden_road_ids: res.data.hidden_road_ids ?? [],
            road_overrides: res.data.road_overrides ?? {},
            custom_roads: res.data.custom_roads ?? [],
            overrides: res.data.overrides || {},
            custom_parts: res.data.custom_parts || [],
            custom_elements: res.data.custom_elements || [],
            hidden_element_ids: res.data.hidden_element_ids || [],
            walkway_lines: res.data.walkway_lines || [],
            hidden_walkway_line_ids: res.data.hidden_walkway_line_ids || [],
            groups: res.data.groups || [],
          };
          lastSavedOverrides3DRef.current =
            cloneOverridesSnapshot(savedPayload);
          const noNewerLocalEdits =
            editMutationSeqRef.current === mutationSeqAtSaveStart;

          if (!silent) {
            if (noNewerLocalEdits) {
              commitOverrides3D(savedPayload, { countMutation: false });
              setSelected3D((prev) => {
                if (!prev) return prev;
                const savedPart = savedPayload.custom_parts.find(
                  (part) => part.id === prev.id
                );
                if (savedPart) {
                  const synced: Building3DOverride = {
                    ...prev,
                    name: savedPart.name,
                    short_name: savedPart.short_name,
                    center_lat: savedPart.center_lat,
                    center_lng: savedPart.center_lng,
                    width_m: savedPart.width_m,
                    depth_m: savedPart.depth_m,
                    angle_deg: savedPart.angle_deg,
                    height: savedPart.height,
                    base_height: savedPart.base_height,
                    color: savedPart.color,
                    opacity: normalizeBuildingOpacity(savedPart.opacity),
                    is_blank: Boolean(savedPart.is_blank),
                    linked_node_id: savedPart.linked_node_id ?? null,
                    polygon_ring: savedPart.polygon_ring
                      ? savedPart.polygon_ring.map(([lng, lat]) => [lng, lat])
                      : undefined,
                    group_id: savedPart.group_id,
                  };
                  selected3DRef.current = synced;
                  return synced;
                }
                const savedOverride = savedPayload.overrides[prev.id];
                if (savedOverride) {
                  const synced: Building3DOverride = {
                    ...prev,
                    name: savedOverride.name ?? prev.name,
                    short_name: savedOverride.short_name ?? prev.short_name,
                    center_lat: savedOverride.center_lat,
                    center_lng: savedOverride.center_lng,
                    width_m: savedOverride.width_m,
                    depth_m: savedOverride.depth_m,
                    angle_deg: savedOverride.angle_deg,
                    height: savedOverride.height,
                    base_height: savedOverride.base_height,
                    color: savedOverride.color,
                    opacity: normalizeBuildingOpacity(savedOverride.opacity),
                    is_blank: Boolean(savedOverride.is_blank),
                    linked_node_id: savedOverride.linked_node_id ?? null,
                    polygon_ring: savedOverride.polygon_ring
                      ? savedOverride.polygon_ring.map(([lng, lat]) => [
                          lng,
                          lat,
                        ])
                      : undefined,
                  };
                  selected3DRef.current = synced;
                  return synced;
                }
                return prev;
              });
              // Sync selectedElement (derived from savedPayload.custom_elements) & selectedWalkway
              setSelectedElementId((prevElId) => {
                if (!prevElId) return prevElId;
                const stillExists = (savedPayload.custom_elements || []).some(
                  (el) => el.id === prevElId
                );
                return stillExists ? prevElId : null;
              });
              setSelectedWalkway((prevWl) => {
                if (!prevWl) return prevWl;
                const savedWl = (savedPayload.walkway_lines || []).find(
                  (wl) => wl.id === prevWl.id
                );
                return savedWl
                  ? {
                      ...savedWl,
                      coordinates: savedWl.coordinates.map(([lng, lat]) => [
                        lng,
                        lat,
                      ]),
                    }
                  : prevWl;
              });
            } else {
              // User kept editing while save was in flight: preserve newer local geometry
              // and only adopt newly assigned linked_node_id from the server response.
              setSelected3D((prev) => {
                if (!prev) return prev;
                const savedPart = savedPayload.custom_parts.find(
                  (part) => part.id === prev.id
                );
                if (savedPart && prev.linked_node_id == null && savedPart.linked_node_id != null) {
                  const synced = { ...prev, linked_node_id: savedPart.linked_node_id };
                  selected3DRef.current = synced;
                  return synced;
                }
                const savedOverride = savedPayload.overrides[prev.id];
                if (savedOverride && prev.linked_node_id == null && savedOverride.linked_node_id != null) {
                  const synced = { ...prev, linked_node_id: savedOverride.linked_node_id };
                  selected3DRef.current = synced;
                  return synced;
                }
                return prev;
              });
            }
          }
          if (noNewerLocalEdits) {
            setHasUnsaved3DState(false);
          }
        }

        if (!silent) {
          try {
            const cacheBust = Date.now();
            const [nodesRes, edgesRes] = await Promise.all([
              api.get<MapNode[]>("/api/admin/nodes", {
                params: savedVersionId
                  ? { version_id: savedVersionId, _ts: cacheBust }
                  : { _ts: cacheBust },
              }),
              api.get<MapEdge[]>("/api/admin/edges", {
                params: savedVersionId
                  ? { version_id: savedVersionId, _ts: cacheBust }
                  : { _ts: cacheBust },
              }),
            ]);
            if (!isCurrentSave()) {
              return { ok: false };
            }
            setNodes(Array.isArray(nodesRes.data) ? nodesRes.data : []);
            setEdges(Array.isArray(edgesRes.data) ? edgesRes.data : []);
            if (!suppressSuccessToast) {
              showToast(
                "success",
                "บันทึกโมเดล 3D และข้อมูลอาคารเรียบร้อยแล้ว"
              );
            }
          } catch (refreshErr) {
            if (!isCurrentSave()) {
              return { ok: false };
            }
            if (!suppressErrorToast) {
              showToast(
                "error",
                `บันทึกโมเดล 3D แล้ว แต่โหลดข้อมูลอาคารล่าสุดไม่สำเร็จ: ${extractApiError(
                  refreshErr,
                  "กรุณารีเฟรชหน้าเพื่อดูข้อมูลล่าสุด"
                )}`
              );
            }
          }
        } else {
          // Keep local nodes/buildings names in sync even after silent saves
          const syncedNameByNodeId = new Map<number, string>();
          for (const ov of Object.values(res.data.overrides || {})) {
            if (!ov.hidden && ov.linked_node_id && ov.linked_node_id > 0 && ov.name?.trim()) {
              syncedNameByNodeId.set(ov.linked_node_id, ov.name.trim());
            }
          }
          for (const part of res.data.custom_parts || []) {
            if (!part.is_wing && !part.group_id && part.linked_node_id && part.linked_node_id > 0 && part.name?.trim()) {
              if (!syncedNameByNodeId.has(part.linked_node_id)) {
                syncedNameByNodeId.set(part.linked_node_id, part.name.trim());
              }
            }
          }
          for (const grp of res.data.groups || []) {
            if (!grp.hidden && grp.linked_node_id && grp.linked_node_id > 0 && grp.name?.trim()) {
              syncedNameByNodeId.set(grp.linked_node_id, grp.name.trim());
            }
          }
          if (syncedNameByNodeId.size > 0) {
            setNodes((prev) => {
              let changed = false;
              const next = prev.map((n) => {
                if (!n.is_building) return n;
                const nextName = syncedNameByNodeId.get(n.id);
                if (!nextName || n.name === nextName) return n;
                changed = true;
                return { ...n, name: nextName };
              });
              return changed ? next : prev;
            });
          }
        }
        return { ok: true };
      } catch (err) {
        const status = (err as { response?: { status?: number } })?.response
          ?.status;
        const message = extractApiError(err, "ไม่สามารถบันทึกโมเดล 3D ได้");
        if (
          status === 409 &&
          seq === saveSeqRef.current &&
          activeVersionIdRef.current === savedVersionId
        ) {
          setMap3DConflictMessage(message);
        }
        if (!suppressErrorToast) {
          showToast("error", message);
        }
        return { ok: false, errorMessage: message };
      } finally {
        if (seq === saveSeqRef.current) {
          setIsSaving3D(false);
        }
      }
    },
    [
      loaded3DVersion,
      mode,
      activeVersion,
      isLoadingData,
      activeVersionId,
      isReadOnly,
      showToast,
      commitOverrides3D,
      flushActiveEditableInput,
      setHasUnsaved3DState,
    ]
  );

  const handleSaveAllPending = async () => {
    if (
      isReadOnly ||
      isSavingAllPendingRef.current ||
      isSaving3D ||
      isSavingDraftPath
    ) {
      return;
    }

    flushActiveEditableInput();
    if (mode === "edit_roads") {
      if (!canOpenRoads || !roadStudio.active) return;
      if (roadStudio.points.length) {
        showToast("info", "กรุณาจบเส้นถนนด้วย Enter หรือยกเลิกด้วย Esc ก่อนบันทึก");
        return;
      }
      await handleSave3DOverrides();
      return;
    }
    const shouldSave3D = hasUnsaved3DRef.current || hasUnsaved3D;
    const shouldSavePath = canSaveDraftPath;
    if (!shouldSave3D && !shouldSavePath) return;

    isSavingAllPendingRef.current = true;
    setIsSavingAllPending(true);
    try {
      if (shouldSave3D && shouldSavePath) {
        const res3D = await handleSave3DOverrides({
          silent: false,
          suppressSuccessToast: true,
          suppressErrorToast: true,
        });
        const pathRes = await handleSaveDraftPath({
          suppressSuccessToast: true,
          suppressErrorToast: true,
        });

        if (res3D.ok && pathRes.ok) {
          showToast(
            "success",
            pathRes.kind === "point"
              ? "บันทึกงาน 3D และจุดใหม่แล้ว"
              : "บันทึกงาน 3D และเส้นทางแล้ว"
          );
        } else if (res3D.ok && !pathRes.ok) {
          showToast(
            "error",
            `บันทึกงาน 3D แล้ว แต่บันทึกเส้นทางไม่สำเร็จ: ${pathRes.errorMessage || "กรุณาลองใหม่อีกครั้ง"}`
          );
        } else if (!res3D.ok && pathRes.ok) {
          showToast(
            "error",
            `บันทึกเส้นทางแล้ว แต่บันทึกงาน 3D ไม่สำเร็จ: ${res3D.errorMessage || "กรุณาลองใหม่อีกครั้ง"}`
          );
        } else {
          showToast(
            "error",
            `บันทึกงาน 3D และเส้นทางไม่สำเร็จ: ${res3D.errorMessage || pathRes.errorMessage || "กรุณาลองใหม่อีกครั้ง"}`
          );
        }
        return;
      }

      if (shouldSave3D) {
        const res3D = await handleSave3DOverrides({
          silent: false,
          suppressSuccessToast: true,
          suppressErrorToast: true,
        });
        if (res3D.ok) {
          showToast("success", "บันทึกงาน 3D แล้ว");
        } else {
          showToast("error", res3D.errorMessage || "ไม่สามารถบันทึกโมเดล 3D ได้");
        }
        return;
      }

      if (shouldSavePath) {
        const pathRes = await handleSaveDraftPath({
          suppressSuccessToast: true,
          suppressErrorToast: true,
        });
        if (pathRes.ok) {
          showToast(
            "success",
            pathRes.kind === "point"
              ? "บันทึกจุดใหม่แล้ว (1 จุด)"
              : "บันทึกเส้นทางแล้ว"
          );
        } else {
          showToast("error", pathRes.errorMessage || "บันทึกเส้นทางไม่สำเร็จ");
        }
      }
    } finally {
      isSavingAllPendingRef.current = false;
      setIsSavingAllPending(false);
    }
  };

  // Revert all unsaved 3D edits back to the last server-saved snapshot
  const handleRevert3DToLastSaved = useCallback(async () => {
    if (isReadOnly || !hasUnsaved3D) return;
    const ok = await confirm({
      variant: "warning",
      title: "ยืนยันการคืนค่าเดิม",
      description:
        "ยกเลิกการแก้ไขโมเดล 3D ที่ยังไม่ได้บันทึกทั้งหมด และย้อนกลับไปใช้ข้อมูลล่าสุดที่บันทึกไว้บนเซิร์ฟเวอร์ใช่หรือไม่?",
      confirmLabel: "คืนค่าเดิม",
      cancelLabel: "ยกเลิก",
    });
    if (!ok) return;

    const restored = cloneOverridesSnapshot(lastSavedOverrides3DRef.current);
    setRoadUndo([]);
    setRoadRedo([]);
    commitOverrides3D(restored, { countMutation: false });
    setHasUnsaved3DState(false);
    setUndoStack([]);
    setRedoStack([]);
    selected3DRef.current = null;
    setSelected3D(null);
    setSelectedElementId(null);
    setSelectedGroupId(null);
    setEditingGroupChildId(null);
    commitMultiSelectedIds(new Set());
    setSelectedWalkway(null);
    setEditVertices3D(false);
    showToast("success", "คืนค่าแผนที่ 3D กลับเป็นสถานะที่บันทึกล่าสุดแล้ว");
  }, [
    isReadOnly,
    hasUnsaved3D,
    confirm,
    showToast,
    commitOverrides3D,
    setHasUnsaved3DState,
  ]);

  const selectedElement: CustomMapElement | null =
    (overrides3D.custom_elements || []).find(
      (el) => el.id === selectedElementId
    ) ?? null;

  const handleSelectCampusElement = useCallback(
    (element: CustomMapElement) => {
      selected3DRef.current = null;
      setSelected3D(null);
      setEditVertices3D(false);
      setSelectedElementId(element.id);
      commitOverrides3D(
        (curr) => {
          if (curr.custom_elements?.some((existing) => existing.id === element.id)) {
            return curr;
          }
          return {
            ...curr,
            custom_elements: [...(curr.custom_elements || []), element],
          };
        },
        { countMutation: false }
      );
    },
    [commitOverrides3D]
  );

  const handleAddCampusElement = useCallback(
    (kind: CustomMapElementKind, lat: number, lng: number, keepPlacing = false) => {
      pushUndoSnapshot();
      const meta = ELEMENT_PALETTE.find((p) => p.kind === kind);
      const id = `custom-el-${kind}-${Date.now()}`;
      const newEl: CustomMapElement = {
        id,
        kind,
        name: meta?.defaultName || kind,
        center_lat: Number(lat.toFixed(6)),
        center_lng: Number(lng.toFixed(6)),
        ...(kind === "parking"
          ? { width_m: 24, depth_m: 14, angle_deg: -24 }
          : kind === "green"
            ? { width_m: 20, depth_m: 20, angle_deg: -24 }
            : kind === "water"
              ? { width_m: 22, depth_m: 16, angle_deg: -24 }
              : kind === "walkway"
                ? { width_m: 20, depth_m: 4, angle_deg: -24, height: 6.5, base_height: 3.5 }
                : kind === "tree"
                  ? { radius_m: 3.5, height: 6, base_height: 1.5, color: "#22c55e" }
                  : {}),
      };
      commitOverrides3D(
        (curr) => ({
          ...curr,
          custom_elements: [...(curr.custom_elements || []), newEl],
        }),
        { markUnsaved: true }
      );
      if (!keepPlacing) {
        selected3DRef.current = null;
        setSelected3D(null);
        setEditVertices3D(false);
        setSelectedElementId(id);
        setPanel3DCollapsed(false);
        setInspectorTab("properties");
      }
      showToast(
        "success",
        keepPlacing
          ? `วาง "${newEl.name}" แล้ว — คลิกต่อเพื่อวางเพิ่ม (Esc ยกเลิก)`
          : `วาง "${newEl.name}" แล้ว (ลากย้ายหรือปรับแต่งได้ทันที)`
      );
    },
    [pushUndoSnapshot, showToast]
  );

  const updateSelectedElement = useCallback(
    (patch: Partial<CustomMapElement>, recordUndo = false) => {
      if (!selectedElementId) return;
      if (recordUndo) pushUndoSnapshot();
      commitOverrides3D(
        (curr) => ({
          ...curr,
          custom_elements: (curr.custom_elements || []).map((el) => {
            if (el.id !== selectedElementId) return el;
            const normalizedPatch: Partial<CustomMapElement> = { ...patch };
            const hasExplicitPolygonPatch = "polygon_ring" in patch;

            if (
              !hasExplicitPolygonPatch &&
              el.polygon_ring &&
              el.polygon_ring.length >= 3
            ) {
              let transformedRing = el.polygon_ring.map(
                ([lng, lat]) => [lng, lat] as [number, number]
              );
              let ringChanged = false;

              if (
                normalizedPatch.center_lat !== undefined ||
                normalizedPatch.center_lng !== undefined
              ) {
                const prevC = ringCentroid(transformedRing);
                const nextLat = normalizedPatch.center_lat ?? prevC.lat;
                const nextLng = normalizedPatch.center_lng ?? prevC.lng;
                const dLat = nextLat - prevC.lat;
                const dLng = nextLng - prevC.lng;
                if (Math.abs(dLat) > 1e-8 || Math.abs(dLng) > 1e-8) {
                  transformedRing = transformedRing.map(([lng, lat]) => [
                    Number((lng + dLng).toFixed(6)),
                    Number((lat + dLat).toFixed(6)),
                  ]);
                  ringChanged = true;
                }
              }

              if (
                normalizedPatch.width_m !== undefined ||
                normalizedPatch.depth_m !== undefined
              ) {
                const prevMetrics = computeElementAreaMetrics(el);
                const prevW = Math.max(1, prevMetrics.widthM || el.width_m || 20);
                const prevD = Math.max(1, prevMetrics.depthM || el.depth_m || 4);
                const nextW = Math.max(1, normalizedPatch.width_m ?? prevW);
                const nextD = Math.max(1, normalizedPatch.depth_m ?? prevD);
                const scaleX = nextW / prevW;
                const scaleY = nextD / prevD;
                if (Math.abs(scaleX - 1) > 1e-4 || Math.abs(scaleY - 1) > 1e-4) {
                  const c = ringCentroid(transformedRing);
                  transformedRing = scalePolygonRingAroundAnchor(
                    transformedRing,
                    c.lat,
                    c.lng,
                    scaleX,
                    scaleY,
                    prevMetrics.angleDeg
                  );
                  ringChanged = true;
                }
              }

              if (normalizedPatch.angle_deg !== undefined) {
                const prevAngle = Number.isFinite(el.angle_deg)
                  ? (el.angle_deg as number)
                  : -24;
                const deltaDeg = normalizedPatch.angle_deg - prevAngle;
                if (Math.abs(deltaDeg) > 1e-4) {
                  const c = ringCentroid(transformedRing);
                  transformedRing = rotatePolygonRingAroundCenter(
                    transformedRing,
                    c.lat,
                    c.lng,
                    deltaDeg
                  );
                  ringChanged = true;
                }
              }

              if (ringChanged) {
                normalizedPatch.polygon_ring = transformedRing;
                const nextC = ringCentroid(transformedRing);
                normalizedPatch.center_lat = nextC.lat;
                normalizedPatch.center_lng = nextC.lng;
              }
            } else if (
              normalizedPatch.polygon_ring &&
              normalizedPatch.polygon_ring.length >= 3
            ) {
              const c = ringCentroid(normalizedPatch.polygon_ring);
              if (normalizedPatch.center_lat === undefined) {
                normalizedPatch.center_lat = c.lat;
              }
              if (normalizedPatch.center_lng === undefined) {
                normalizedPatch.center_lng = c.lng;
              }
              const nextMetrics = computeElementAreaMetrics({
                ...el,
                ...normalizedPatch,
              });
              if (normalizedPatch.width_m === undefined) {
                normalizedPatch.width_m = nextMetrics.widthM;
              }
              if (normalizedPatch.depth_m === undefined) {
                normalizedPatch.depth_m = nextMetrics.depthM;
              }
            }

            return { ...el, ...normalizedPatch };
          }),
        }),
        { markUnsaved: true }
      );
    },
    [selectedElementId, pushUndoSnapshot, commitOverrides3D]
  );

  const handleDeleteSelectedElement = useCallback(async () => {
    if (!selectedElement) return;
    const ok = await confirm({
      variant: "danger",
      title: "ยืนยันการลบองค์ประกอบแผนที่",
      description: `ต้องการลบ "${selectedElement.name || selectedElement.kind}" ออกจากแผนที่ 3D ใช่หรือไม่?`,
      confirmLabel: "ลบองค์ประกอบ",
      cancelLabel: "ยกเลิก",
    });
    if (!ok) return;
    pushUndoSnapshot();
    const deletedParentGroupId = selectedElement.group_id || null;
    const nextPayload = commitOverrides3D(
      (curr) =>
        pruneEmptyGroups({
          ...curr,
          custom_elements: (curr.custom_elements || []).filter(
            (el) => el.id !== selectedElement.id
          ),
          hidden_element_ids: selectedElement.is_base
            ? Array.from(
              new Set([...(curr.hidden_element_ids || []), selectedElement.id])
            )
            : curr.hidden_element_ids,
        }),
      { markUnsaved: true }
    );
    setSelectedElementId(null);
    setEditVertices3D(false);
    if (deletedParentGroupId) {
      const stillExists = (nextPayload.groups || []).some(
        (g) => g.id === deletedParentGroupId
      );
      setEditingGroupChildId(null);
      setSelectedGroupId(stillExists ? deletedParentGroupId : null);
    }
    showToast("success", "ลบองค์ประกอบแล้ว (กดบันทึก 3D เพื่อยืนยัน)");
  }, [selectedElement, confirm, pushUndoSnapshot, showToast]);

  const handleToggleVertexEdit = useCallback(() => {
    if (editVertices3D) {
      setEditVertices3D(false);
      return;
    }
    if (selected3D) {
      setMapViewMode("3d");
      setMode("customize_3d");
      if (!selected3D.polygon_ring || selected3D.polygon_ring.length < 3) {
        const initRing = createRectBuildingRing(
          selected3D.center_lat,
          selected3D.center_lng,
          selected3D.width_m,
          selected3D.depth_m,
          selected3D.angle_deg
        )
          .slice(0, 4)
          .map(([lng, lat]) => [lng, lat] as [number, number]);
        updateSelected3DField({ polygon_ring: initRing }, undefined, true);
      }
      setEditVertices3D(true);
      return;
    }
    if (
      selectedElement &&
      ["parking", "green", "water", "walkway", "tree"].includes(selectedElement.kind)
    ) {
      setMapViewMode("3d");
      setMode("customize_3d");
      if (
        !selectedElement.polygon_ring ||
        selectedElement.polygon_ring.length < 3
      ) {
        const initRing = createRectBuildingRing(
          selectedElement.center_lat,
          selectedElement.center_lng,
          selectedElement.width_m ?? 26,
          selectedElement.depth_m ?? 16,
          selectedElement.angle_deg ?? -24
        )
          .slice(0, 4)
          .map(([lng, lat]) => [lng, lat] as [number, number]);
        updateSelectedElement({ polygon_ring: initRing }, true);
      }
      setEditVertices3D(true);
    }
  }, [
    editVertices3D,
    selected3D,
    selectedElement,
    updateSelected3DField,
    updateSelectedElement,
  ]);

  const activeVertexRing: [number, number][] | null = useMemo(() => {
    if (!editVertices3D) return null;
    if (selected3D) {
      if (selected3D.polygon_ring && selected3D.polygon_ring.length >= 3) {
        return selected3D.polygon_ring;
      }
      return createRectBuildingRing(
        selected3D.center_lat,
        selected3D.center_lng,
        selected3D.width_m,
        selected3D.depth_m,
        selected3D.angle_deg
      )
        .slice(0, 4)
        .map(([lng, lat]) => [lng, lat] as [number, number]);
    }
    if (selectedElement?.polygon_ring && selectedElement.polygon_ring.length >= 3) {
      return selectedElement.polygon_ring;
    }
    return null;
  }, [editVertices3D, selected3D, selectedElement]);

  const handleLiveVertexRingChange = useCallback(
    (nextRing: [number, number][]) => {
      const c = ringCentroid(nextRing);
      if (selected3D) {
        const angleDeg = Number.isFinite(selected3D.angle_deg)
          ? selected3D.angle_deg
          : -24;
        const rad = (-angleDeg * Math.PI) / 180;
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);
        const cosLat = Math.cos((c.lat * Math.PI) / 180);
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const [vLng, vLat] of nextRing) {
          const dx = (vLng - c.lng) * 111320 * cosLat;
          const dy = (vLat - c.lat) * 111320;
          const lx = dx * cosA - dy * sinA;
          const ly = dx * sinA + dy * cosA;
          if (lx < minX) minX = lx;
          if (lx > maxX) maxX = lx;
          if (ly < minY) minY = ly;
          if (ly > maxY) maxY = ly;
        }
        const nextW = Math.max(
          1,
          Math.min(160, Number((maxX - minX).toFixed(1)))
        );
        const nextD = Math.max(
          1,
          Math.min(160, Number((maxY - minY).toFixed(1)))
        );
        updateSelected3DField({
          polygon_ring: nextRing,
          center_lat: c.lat,
          center_lng: c.lng,
          width_m: nextW,
          depth_m: nextD,
        });
      } else if (selectedElement) {
        updateSelectedElement({
          polygon_ring: nextRing,
          center_lat: c.lat,
          center_lng: c.lng,
        });
      }
    },
    [selected3D, selectedElement, updateSelected3DField, updateSelectedElement]
  );

  // Toggle a DB-linked building Active/Disabled (cascades to linked Orange arrival points cleanly)
  const handleToggleBuildingActive = useCallback(
    async (buildingId: number, buildingLabel: string, nextActive: boolean) => {
      if (isReadOnly || isTogglingBuildingActive) return;
      setIsTogglingBuildingActive(true);
      try {
        const res = await api.patch<{
          node: MapNode;
          affected_arrival_ids?: number[];
        }>(`/api/admin/nodes/${buildingId}/active`, {
          is_active: nextActive,
        });
        const updatedNode = res.data.node;
        const affectedSet = new Set<number>(res.data.affected_arrival_ids ?? []);
        setNodes((prev) =>
          prev.map((n) => {
            if (n.id === buildingId) {
              return { ...n, ...updatedNode, is_active: nextActive };
            }
            if (
              affectedSet.has(n.id) ||
              (!n.is_building &&
                n.node_type === "building_entrance" &&
                n.building_node_id === buildingId)
            ) {
              return { ...n, is_active: nextActive };
            }
            return n;
          })
        );
        showToast(
          "success",
          nextActive
            ? `เปิดใช้งานตึก "${buildingLabel}" แล้ว (จุดหมายสีส้มและทางเข้ากลับมาใช้งานได้ทันที)`
            : `ปิดใช้งานตึก "${buildingLabel}" ชั่วคราวแล้ว (จุดหมายสีส้มและทางเข้าปิดตามอัตโนมัติ)`
        );
      } catch (err) {
        showToast(
          "error",
          extractApiError(err, "ไม่สามารถเปลี่ยนสถานะการเปิด/ปิดตึกได้")
        );
      } finally {
        setIsTogglingBuildingActive(false);
      }
    },
    [isReadOnly, isTogglingBuildingActive, showToast]
  );

  // Place an Orange Building Arrival Point (building_entrance) linked to a Green building center,
  // and optionally auto-connect to the closest nearby Blue walkway node (<= 18m) for convenience.
  const handlePlaceArrivalPoint = useCallback(
    async (
      buildingId: number,
      buildingName: string,
      lat: number,
      lng: number
    ) => {
      if (isReadOnly) {
        showToast("error", "เวอร์ชัน LIVE อยู่ในโหมดดูอย่างเดียว กรุณาสลับเป็น Draft ก่อน");
        setPlacingArrivalBuilding(null);
        return;
      }
      const cleanLat = Number(lat.toFixed(7));
      const cleanLng = Number(lng.toFixed(7));
      try {
        const res = await api.post<MapNode>(
          "/api/admin/nodes",
          {
            name: `จุดถึง: ${buildingName}`,
            is_building: false,
            node_type: "building_entrance",
            floor: "",
            building_node_id: buildingId,
            keywords: "",
            indoor_guide: "",
            image_url: "",
            lat: cleanLat,
            lng: cleanLng,
          },
          {
            params: activeVersionId ? { version_id: activeVersionId } : undefined,
          }
        );
        const createdArrival = res.data;
        setNodes((prev) => [...prev, createdArrival]);
        setPlacingArrivalBuilding(null);

        // Find nearest existing Blue path node within 18 meters to auto-connect
        let nearestPathNode: MapNode | null = null;
        let nearestDistM = Infinity;
        for (const n of nodes) {
          if (n.is_building || n.node_type === "building_entrance") continue;
          const d = calculateDistanceMeters(cleanLat, cleanLng, n.lat, n.lng);
          if (d <= 18 && d < nearestDistM) {
            nearestDistM = d;
            nearestPathNode = n;
          }
        }

        if (nearestPathNode) {
          try {
            const edgeRes = await api.post<MapEdge>("/api/admin/edges", {
              from_node: nearestPathNode.id,
              to_node: createdArrival.id,
              instruction: "",
              is_wheelchair_friendly: true,
              is_covered: false,
              is_indoor_passthrough: false,
            });
            setEdges((prev) => [...prev, edgeRes.data]);
            pushMapUndo({
              kind: "batch_path",
              edgeIds: [edgeRes.data.id],
              createdNodeIds: [createdArrival.id],
            });
            showToast(
              "success",
              `วางจุดถึง (สีส้ม) สำหรับ "${buildingName}" และเชื่อมกับเส้นทางสีฟ้าที่ใกล้ที่สุดแล้ว (${Math.round(nearestDistM)} ม.)`
            );
            return;
          } catch {
            // If auto-connect fails, keep the created Orange arrival node cleanly
          }
        }

        pushMapUndo({ kind: "create_node", nodeId: createdArrival.id });
        showToast(
          "success",
          `วางจุดถึง (สีส้ม) สำหรับ "${buildingName}" แล้ว — ใช้เครื่องมือวาด/เชื่อมเส้นทางเพื่อต่อกับจุดสีฟ้า`
        );
      } catch (err) {
        showToast("error", extractApiError(err, "วางจุดถึงอาคารไม่สำเร็จ"));
      }
    },
    [isReadOnly, activeVersionId, nodes, pushMapUndo, showToast]
  );

  // Mode 1: Click empty map -> Open modal to create a new Node, draw_path -> append waypoint, OR place/move 3D model
  const handleMapClick = (
    lat: number,
    lng: number,
    options?: { shiftKey?: boolean }
  ) => {
    if (isReadOnly || selectToggleActive) return;
    if (isPlacingDBBuilding) {
      setPlaceBuildingModalCoord({
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
      });
      return;
    }
    if (placingArrivalBuilding) {
      void handlePlaceArrivalPoint(
        placingArrivalBuilding.id,
        placingArrivalBuilding.name,
        lat,
        lng
      );
      return;
    }
    if (mode === "draw_path") {
      setDraftPathPoints((prev) => [
        ...prev,
        {
          lat: Number(lat.toFixed(7)),
          lng: Number(lng.toFixed(7)),
          nodeId: null,
        },
      ]);
      return;
    }
    if (mode === "customize_3d" || mode === "select") {
      const keepPlacing = continuousPlaceMode || Boolean(options?.shiftKey);
      if (placingElementKind) {
        const kind = placingElementKind;
        if (!keepPlacing) {
          setPlacingElementKind(null);
          setContinuousPlaceMode(false);
        }
        handleAddCampusElement(kind, lat, lng, keepPlacing);
        return;
      }
      if (clickToPlace3D) {
        const keepBlockPlacing = keepPlacing && placingBuildingNodeId === null;
        setPlacePickerOpen(false);
        if (!keepBlockPlacing) {
          setClickToPlace3D(false);
          setContinuousPlaceMode(false);
        }
        handleAddBlock3D(false, lat, lng, keepBlockPlacing);
        return;
      }
      if (clickToMove3D && selected3D) {
        updateSelected3DField(
          {
            center_lat: Number(lat.toFixed(6)),
            center_lng: Number(lng.toFixed(6)),
          },
          undefined,
          true
        );
        setClickToMove3D(false);
        showToast("success", "ย้ายตำแหน่งโมเดล 3D ไปยังจุดที่คลิกแล้ว");
        return;
      }
      if (mode === "customize_3d") {
        // Genuine click on empty map background in 3D Model mode -> deselect active 3D block/element/walkway
        if (!editVertices3D && !isDrawingWalkway) {
          handleDeselectAll();
        }
        return;
      }
    }
    if (mode !== "add_node") return;
    setNodeModal({
      id: null,
      name: "",
      is_building: false,
      node_type: "junction",
      floor: "",
      building_node_id: 0,
      keywords: "",
      indoor_guide: "",
      image_url: "",
      lat: Number(lat.toFixed(7)),
      lng: Number(lng.toFixed(7)),
    });
  };

  // Drag & Drop existing MapNode on 3D map -> live edge distance recalc + PostGIS DB save + Undo support
  const handleDragNodeEnd = useCallback(
    async (node: MapNode, newLat: number, newLng: number): Promise<boolean> => {
      // Resolve latest pre-drag snapshot from nodesRef so rapid consecutive drags of the
      // same node record accurate Undo and rollback coordinates.
      const beforeNode =
        nodesRef.current.find((n) => n.id === node.id) ?? node;
      // Strictly lock Green building center dots to their 3D building centroid
      if (isReadOnly || beforeNode.is_building) return false;
      if (
        Math.abs(beforeNode.lat - newLat) < 1e-6 &&
        Math.abs(beforeNode.lng - newLng) < 1e-6
      ) {
        return true;
      }

      const movedNode: MapNode = { ...beforeNode, lat: newLat, lng: newLng };
      // 1. Optimistic local state update (functional updates, never nested, safe for rapid A -> B -> C drags)
      const nextNodesSnapshot = nodesRef.current.map((n) =>
        n.id === movedNode.id ? movedNode : n
      );
      nodesRef.current = nextNodesSnapshot;
      const byIdAfterMove = new Map(nextNodesSnapshot.map((n) => [n.id, n]));

      setNodes((prev) =>
        prev.map((n) =>
          n.id === movedNode.id ? { ...n, lat: newLat, lng: newLng } : n
        )
      );
      setEdges((prevEdges) =>
        prevEdges.map((e) => {
          if (e.from_node !== movedNode.id && e.to_node !== movedNode.id) {
            return e;
          }
          const a = byIdAfterMove.get(e.from_node);
          const b = byIdAfterMove.get(e.to_node);
          if (!a || !b) return e;
          return {
            ...e,
            distance_m: Number(
              calculateDistanceMeters(a.lat, a.lng, b.lat, b.lng).toFixed(2)
            ),
          };
        })
      );
      pushMapUndo({ kind: "update_node", before: beforeNode });

      try {
        await api.put(`/api/admin/nodes/${beforeNode.id}`, {
          name: beforeNode.name || "",
          is_building: beforeNode.is_building,
          node_type:
            beforeNode.node_type ||
            (beforeNode.is_building ? "building" : "junction"),
          floor: beforeNode.floor || "",
          building_node_id: beforeNode.building_node_id || 0,
          keywords: beforeNode.keywords || "",
          indoor_guide: beforeNode.indoor_guide || "",
          image_url: beforeNode.image_url || "",
          lat: newLat,
          lng: newLng,
        });
        showToast(
          "success",
          `ย้ายจุด #${beforeNode.id} เรียบร้อย (คำนวณระยะเส้นเชื่อมใหม่แล้ว)`
        );
        return true;
      } catch (err) {
        // Revert optimistic move ONLY if this node has not been dragged again to a newer position
        const currentNode = nodesRef.current.find((n) => n.id === beforeNode.id);
        const stillAtFailedCoord =
          !currentNode ||
          (Math.abs(currentNode.lat - newLat) < 1e-6 &&
            Math.abs(currentNode.lng - newLng) < 1e-6);
        if (stillAtFailedCoord) {
          const revertedNodes = nodesRef.current.map((n) =>
            n.id === beforeNode.id ? beforeNode : n
          );
          nodesRef.current = revertedNodes;
          const byIdAfterRevert = new Map(revertedNodes.map((n) => [n.id, n]));
          setNodes((prev) =>
            prev.map((n) =>
              n.id === beforeNode.id &&
              Math.abs(n.lat - newLat) < 1e-6 &&
              Math.abs(n.lng - newLng) < 1e-6
                ? beforeNode
                : n
            )
          );
          setEdges((prevEdges) =>
            prevEdges.map((e) => {
              if (e.from_node !== beforeNode.id && e.to_node !== beforeNode.id) {
                return e;
              }
              const a = byIdAfterRevert.get(e.from_node);
              const b = byIdAfterRevert.get(e.to_node);
              if (!a || !b) return e;
              return {
                ...e,
                distance_m: Number(
                  calculateDistanceMeters(a.lat, a.lng, b.lat, b.lng).toFixed(2)
                ),
              };
            })
          );
        }
        showToast("error", extractApiError(err, "บันทึกตำแหน่งหมุดใหม่ไม่สำเร็จ"));
        return false;
      }
    },
    [isReadOnly, pushMapUndo, showToast]
  );

  // Editable Orange Walkway (Covered Corridor) Handlers
  const upsertWalkwayLine = useCallback(
    (nextWl: WalkwayLineOverride, recordUndo = false) => {
      if (recordUndo) pushUndoSnapshot();
      setSelectedWalkway(nextWl);
      commitOverrides3D(
        (curr) => {
          const list = curr.walkway_lines || [];
          const exists = list.some((w) => w.id === nextWl.id);
          return {
            ...curr,
            walkway_lines: exists
              ? list.map((w) => (w.id === nextWl.id ? nextWl : w))
              : [...list, nextWl],
            hidden_walkway_line_ids: (curr.hidden_walkway_line_ids || []).filter(
              (id) => id !== nextWl.id
            ),
          };
        },
        { markUnsaved: true }
      );
    },
    [pushUndoSnapshot, commitOverrides3D]
  );

  const handleDeleteSelectedWalkway = useCallback(async () => {
    if (!selectedWalkway) return;
    const ok = await confirm({
      variant: "danger",
      title: "ยืนยันการลบเส้นทางเดินสีส้ม",
      description: `ต้องการลบ "${selectedWalkway.name || "ทางเชื่อมมีหลังคา"}" ออกจากแผนที่ 3D ใช่หรือไม่?`,
      confirmLabel: "ลบเส้นนี้",
      cancelLabel: "ยกเลิก",
    });
    if (!ok) return;
    pushUndoSnapshot();
    const targetId = selectedWalkway.id;
    commitOverrides3D(
      (curr) => ({
        ...curr,
        walkway_lines: (curr.walkway_lines || []).filter((w) => w.id !== targetId),
        hidden_walkway_line_ids: Array.from(
          new Set([...(curr.hidden_walkway_line_ids || []), targetId])
        ),
      }),
      { markUnsaved: true }
    );
    setSelectedWalkway(null);
    showToast("success", "ลบเส้นสีส้มแล้ว (กดบันทึกเพื่อยืนยันลงเซิร์ฟเวอร์)");
  }, [selectedWalkway, confirm, pushUndoSnapshot, showToast, commitOverrides3D]);

  const handleSaveDraftWalkway = useCallback(() => {
    if (draftWalkwayPoints.length < 2) {
      showToast("error", "กรุณาคลิกวางอย่างน้อย 2 จุดเพื่อสร้างเส้นส้ม");
      return;
    }
    const newWl: WalkwayLineOverride = {
      id: `cw-custom-${Date.now()}`,
      name: "ทางเชื่อมมีหลังคาใหม่",
      width_m: 4.5,
      coordinates: draftWalkwayPoints,
    };
    upsertWalkwayLine(newWl, true);
    setIsDrawingWalkway(false);
    setDraftWalkwayPoints([]);
    showToast("success", "สร้างเส้นส้มใหม่แล้ว — ปรับแต่งหรือกดบันทึกเส้นส้มได้เลย");
  }, [draftWalkwayPoints, upsertWalkwayLine, showToast]);

  // Click existing node -> behavior depends on active mode (Read-Only in LIVE)
  const handleNodeClick = async (node: MapNode) => {
    if (isReadOnly) {
      showToast(
        "success",
        `${node.name || "จุดแยกทางเดิน"} (#${node.id}) — โหมดดูอย่างเดียว (LIVE)`
      );
      return;
    }
    if (effectiveMapMode === "draw_path") {
      if (node.is_building) {
        showToast(
          "error",
          "จุดสีเขียวเป็นจุดกลางตึก กรุณาวางจุดสีฟ้าบนทางเดินแล้วเปลี่ยนเป็นจุดสีส้มเพื่อกำหนดจุดหมาย"
        );
        return;
      }
      setDraftPathPoints((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.nodeId === node.id) return prev;
        return [
          ...prev,
          {
            lat: node.lat,
            lng: node.lng,
            nodeId: node.id,
            label: node.name || `#${node.id}`,
          },
        ];
      });
      return;
    }
    if (
      effectiveMapMode === "select" ||
      effectiveMapMode === "add_node" ||
      effectiveMapMode === "place_node"
    ) {
      setPlaceNodePopover(null);
      setNodeModal({
        id: node.id,
        name: node.name || "",
        is_building: node.is_building,
        node_type: node.node_type || (node.is_building ? "building" : "junction"),
        floor: node.floor || "",
        building_node_id: node.building_node_id || 0,
        keywords: node.keywords || "",
        indoor_guide: node.indoor_guide || "",
        image_url: node.image_url || "",
        lat: node.lat,
        lng: node.lng,
      });
      return;
    }

    if (effectiveMapMode === "connect_edge") {
      if (node.is_building) {
        showToast(
          "error",
          "จุดสีเขียวเป็นจุดกลางตึก กรุณาวางจุดสีฟ้าบนทางเดินแล้วเปลี่ยนเป็นจุดสีส้มเพื่อกำหนดจุดหมาย"
        );
        return;
      }
      if (selectedSourceNodeId === null) {
        setSelectedSourceNodeId(node.id);
        showToast(
          "success",
          `เลือกจุดเริ่มต้น #${node.id} (${node.name || "จุดทางเดิน"}) แล้ว กรุณาคลิกจุดปลายทาง`
        );
        return;
      }

      if (selectedSourceNodeId === node.id) {
        setSelectedSourceNodeId(null);
        return;
      }

      try {
        const res = await api.post<MapEdge>("/api/admin/edges", {
          from_node: selectedSourceNodeId,
          to_node: node.id,
          instruction: edgeInstruction.trim(),
          is_wheelchair_friendly: edgeWheelchair,
          is_covered: edgeCovered,
          is_indoor_passthrough: edgeIndoor,
        });
        setEdges((prev) => [...prev, res.data]);
        pushMapUndo({ kind: "create_edge", edgeId: res.data.id });
        setSelectedSourceNodeId(null);
        setEdgeInstruction("");
        showToast("success", `เชื่อมเส้นทางแล้ว (${Math.round(res.data.distance_m)} ม.)`);
      } catch (err) {
        showToast("error", extractApiError(err, "ไม่สามารถเชื่อมเส้นทางได้"));
      }
      return;
    }

    if (effectiveMapMode === "delete") {
      if (node.is_building) {
        showToast(
          "error",
          "จุดสีเขียวเป็นจุดกลางตึก กรุณาวางจุดสีฟ้าบนทางเดินแล้วเปลี่ยนเป็นจุดสีส้มเพื่อกำหนดจุดหมาย"
        );
        return;
      }
      requestDeleteTarget({
        type: "node",
        id: node.id,
        label: `จุด #${node.id} ${node.name || "(จุดแยกทางเดิน)"}`,
      });
    }
  };

  // Click existing edge -> open edit modal or delete (Read-Only in LIVE)
  const handleEdgeClick = async (edge: MapEdge) => {
    if (isReadOnly) {
      showToast(
        "success",
        `เส้นทาง #${edge.id} (${Math.round(edge.distance_m)} ม.) — โหมดดูอย่างเดียว (LIVE)`
      );
      return;
    }
    if (effectiveMapMode === "select" || effectiveMapMode === "toggle_edge") {
      setEdgeModal({
        id: edge.id,
        from_node: edge.from_node,
        to_node: edge.to_node,
        distance_m: edge.distance_m,
        is_active: edge.is_active,
        is_wheelchair_friendly: edge.is_wheelchair_friendly,
        is_covered: Boolean(edge.is_covered),
        is_indoor_passthrough: Boolean(edge.is_indoor_passthrough),
        instruction: edge.instruction || "",
        closure_reason: edge.closure_reason || "",
      });
      return;
    }

    if (effectiveMapMode === "delete") {
      requestDeleteTarget({
        type: "edge",
        id: edge.id,
        label: `เส้นเชื่อม #${edge.id} (จุด ${edge.from_node} - ${edge.to_node}, ${Math.round(
          edge.distance_m
        )} ม.)`,
      });
    }
  };

  // Single-Point Placement Tool: Priority 2 — Split clicked blue route edge atomically
  const handleSplitEdgeAtPoint = useCallback(
    async (edge: MapEdge, lat: number, lng: number) => {
      if (isReadOnly || isPlacingSingleNode) return;
      setPlaceNodePopover(null);
      setIsPlacingSingleNode(true);
      try {
        const res = await api.post<{
          deleted_edge_id: number;
          node: MapNode;
          edges: MapEdge[];
        }>(`/api/admin/edges/${edge.id}/split`, { lat, lng });

        const createdNode = res.data.node;
        const createdEdges = Array.isArray(res.data.edges) ? res.data.edges : [];
        setNodes((prev) => [...prev, createdNode]);
        setEdges((prev) => [
          ...prev.filter((item) => item.id !== res.data.deleted_edge_id),
          ...createdEdges,
        ]);
        pushMapUndo({
          kind: "split_edge",
          originalEdge: edge,
          createdNodeId: createdNode.id,
          createdEdgeIds: createdEdges.map((e) => e.id),
        });
        showToast(
          "success",
          `แทรกจุดทางเดิน #${createdNode.id} และแบ่งเส้นทางแล้ว`
        );
      } catch (err) {
        showToast("error", extractApiError(err, "ไม่สามารถแบ่งเส้นทางได้"));
      } finally {
        setIsPlacingSingleNode(false);
      }
    },
    [isReadOnly, isPlacingSingleNode, pushMapUndo, showToast]
  );

  // Single-Point Placement Tool: Priority 3 — Open node-type picker popover on empty map click
  const handlePlaceNodeEmptyClick = useCallback(
    (lat: number, lng: number, screenPoint: { x: number; y: number }) => {
      if (isReadOnly || isPlacingSingleNode) return;
      setPlaceNodePopover({
        lat,
        lng,
        x: screenPoint.x,
        y: screenPoint.y,
      });
    },
    [isReadOnly, isPlacingSingleNode]
  );

  const handleSaveEdge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edgeModal) return;
    const beforeEdge = edges.find((item) => item.id === edgeModal.id);
    setIsSavingEdge(true);
    try {
      const res = await api.put<MapEdge>(`/api/admin/edges/${edgeModal.id}`, {
        is_active: edgeModal.is_active,
        is_wheelchair_friendly: edgeModal.is_wheelchair_friendly,
        is_covered: edgeModal.is_covered,
        is_indoor_passthrough: edgeModal.is_indoor_passthrough,
        instruction: edgeModal.instruction.trim(),
        closure_reason: edgeModal.is_active ? "" : edgeModal.closure_reason.trim(),
      });
      if (beforeEdge) {
        pushMapUndo({ kind: "update_edge", before: beforeEdge });
      }
      setEdges((prev) =>
        prev.map((item) => (item.id === edgeModal.id ? res.data : item))
      );
      setEdgeModal(null);
      showToast("success", `บันทึกเส้นทาง #${res.data.id} แล้ว`);
    } catch (err) {
      showToast("error", extractApiError(err, "บันทึกเส้นทางไม่สำเร็จ"));
    } finally {
      setIsSavingEdge(false);
    }
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !nodeModal) return;

    setIsUploadingImage(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await api.post<UploadResponse>("/api/admin/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setNodeModal((prev) =>
        prev ? { ...prev, image_url: res.data.image_url || res.data.url } : null
      );
      showToast("success", "อัปโหลดรูปภาพหน้าอาคารเรียบร้อยแล้ว");
    } catch (err) {
      showToast("error", extractApiError(err, "อัปโหลดรูปภาพไม่สำเร็จ"));
    } finally {
      setIsUploadingImage(false);
      e.target.value = "";
    }
  };

  // Find the nearest Green building center to auto-preselect when converting a Blue path node to Orange destination
  const findNearestBuildingNode = useCallback(
    (lat: number, lng: number, excludeId?: number | null): MapNode | null => {
      let nearest: MapNode | null = null;
      let bestDist = Infinity;
      for (const n of nodes) {
        if (!n.is_building || (excludeId != null && n.id === excludeId)) {
          continue;
        }
        const d = calculateDistanceMeters(lat, lng, n.lat, n.lng);
        if (d < bestDist) {
          bestDist = d;
          nearest = n;
        }
      }
      return nearest;
    },
    [nodes]
  );

  // Instant 1-click toggle between Blue (path) and Orange (building destination) preserving all connected map_edges
  const handleQuickSwitchPathNodeRole = useCallback(
    async (role: "blue" | "orange", overrideBuildingId?: number) => {
      if (!nodeModal || nodeModal.is_building) return;

      const nextNodeType = role === "orange" ? "building_entrance" : "junction";
      let nextBuildingId = 0;
      if (role === "orange") {
        if (overrideBuildingId !== undefined) {
          nextBuildingId = overrideBuildingId;
        } else if (nodeModal.building_node_id > 0) {
          nextBuildingId = nodeModal.building_node_id;
        } else {
          const nearest = findNearestBuildingNode(
            nodeModal.lat,
            nodeModal.lng,
            nodeModal.id
          );
          nextBuildingId = nearest ? nearest.id : 0;
        }
      }

      const updatedForm: NodeFormState = {
        ...nodeModal,
        is_building: false,
        node_type: nextNodeType,
        building_node_id: nextBuildingId,
      };
      setNodeModal(updatedForm);

      // For existing nodes, persist immediately so marker color & orange dashed link update live on the map
      if (nodeModal.id === null) return;

      const beforeNode = nodes.find((n) => n.id === nodeModal.id);
      setIsSavingNode(true);
      try {
        const res = await api.put<MapNode>(`/api/admin/nodes/${nodeModal.id}`, {
          name: updatedForm.name.trim(),
          is_building: false,
          node_type: nextNodeType,
          floor: updatedForm.floor.trim(),
          building_node_id: nextBuildingId,
          keywords: updatedForm.keywords.trim(),
          indoor_guide: updatedForm.indoor_guide.trim(),
          image_url: updatedForm.image_url.trim(),
          lat: Number(updatedForm.lat),
          lng: Number(updatedForm.lng),
        });
        if (beforeNode) {
          pushMapUndo({ kind: "update_node", before: beforeNode });
        }
        setNodes((prev) =>
          prev.map((n) => (n.id === res.data.id ? res.data : n))
        );
        if (role === "orange") {
          const bName =
            nodes.find((n) => n.id === nextBuildingId)?.name ||
            (nextBuildingId ? `อาคาร #${nextBuildingId}` : "ยังไม่ได้เลือกอาคาร");
          showToast("success", `เปลี่ยนเป็นจุดหมายสีส้ม (${bName}) แล้ว`);
        } else {
          showToast("success", "เปลี่ยนกลับเป็นจุดเส้นทางสีฟ้าแล้ว");
        }
      } catch (err) {
        showToast("error", extractApiError(err, "เปลี่ยนบทบาทจุดไม่สำเร็จ"));
      } finally {
        setIsSavingNode(false);
      }
    },
    [nodeModal, nodes, findNearestBuildingNode, pushMapUndo, showToast]
  );

  const handleSaveNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeModal) return;

    setIsSavingNode(true);
    try {
      const payload = {
        name: nodeModal.name.trim(),
        is_building: nodeModal.is_building,
        node_type: nodeModal.node_type,
        floor: nodeModal.floor.trim(),
        building_node_id: nodeModal.building_node_id,
        keywords: nodeModal.keywords.trim(),
        indoor_guide: nodeModal.indoor_guide.trim(),
        image_url: nodeModal.image_url.trim(),
        lat: Number(nodeModal.lat),
        lng: Number(nodeModal.lng),
      };

      if (nodeModal.id) {
        const beforeNode = nodes.find((n) => n.id === nodeModal.id);
        const res = await api.put<MapNode>(
          `/api/admin/nodes/${nodeModal.id}`,
          payload
        );
        if (beforeNode) {
          pushMapUndo({ kind: "update_node", before: beforeNode });
        }
        setNodes((prev) =>
          prev.map((n) => (n.id === res.data.id ? res.data : n))
        );
        const edgesRes = await api.get<MapEdge[]>("/api/admin/edges", {
          params: activeVersionId ? { version_id: activeVersionId } : undefined,
        });
        setEdges(Array.isArray(edgesRes.data) ? edgesRes.data : []);
        showToast("success", `บันทึกจุด #${res.data.id} แล้ว`);
      } else {
        const res = await api.post<MapNode>("/api/admin/nodes", payload, {
          params: activeVersionId ? { version_id: activeVersionId } : undefined,
        });
        setNodes((prev) => [...prev, res.data]);
        pushMapUndo({ kind: "create_node", nodeId: res.data.id });
        showToast("success", `เพิ่มจุด #${res.data.id} แล้ว`);
      }
      setNodeModal(null);
    } catch (err) {
      showToast("error", extractApiError(err, "บันทึกจุดไม่สำเร็จ"));
    } finally {
      setIsSavingNode(false);
    }
  };

  // Single-Point Placement Tool: Priority 3 — Create single node immediately from popover selection
  const handleCreateSingleNode = useCallback(
    async (nodeType: string) => {
      if (!placeNodePopover || isReadOnly || isPlacingSingleNode) return;
      setIsPlacingSingleNode(true);
      try {
        const nearestBuilding =
          nodeType === "building_entrance"
            ? findNearestBuildingNode(placeNodePopover.lat, placeNodePopover.lng)
            : null;
        const res = await api.post<MapNode>(
          "/api/admin/nodes",
          {
            name: "",
            is_building: false,
            node_type: nodeType,
            floor: "",
            building_node_id: nearestBuilding ? nearestBuilding.id : 0,
            keywords: "",
            indoor_guide: "",
            image_url: "",
            lat: placeNodePopover.lat,
            lng: placeNodePopover.lng,
          },
          {
            params: activeVersionId ? { version_id: activeVersionId } : undefined,
          }
        );
        setNodes((prev) => [...prev, res.data]);
        pushMapUndo({ kind: "create_node", nodeId: res.data.id });
        setPlaceNodePopover(null);
        const typeLabel =
          SINGLE_NODE_TYPE_OPTIONS.find((opt) => opt.nodeType === nodeType)
            ?.label || "จุดเส้นทาง";
        showToast("success", `วาง${typeLabel} #${res.data.id} แล้ว`);
      } catch (err) {
        showToast("error", extractApiError(err, "ไม่สามารถวางจุดใหม่ได้"));
      } finally {
        setIsPlacingSingleNode(false);
      }
    },
    [
      placeNodePopover,
      isReadOnly,
      isPlacingSingleNode,
      findNearestBuildingNode,
      activeVersionId,
      pushMapUndo,
      showToast,
    ]
  );

  const requestDeleteTarget = async (target: DeleteConfirmState) => {
    await confirm({
      variant: "danger",
      title: "ยืนยันการลบข้อมูล",
      description:
        target.type === "node"
          ? `ต้องการลบ ${target.label} ออกจากระบบใช่หรือไม่? เส้นเชื่อมทั้งหมดที่ต่อกับจุดนี้จะถูกลบออกด้วย`
          : `ต้องการลบ ${target.label} ออกจากระบบใช่หรือไม่?`,
      confirmLabel: "ยืนยันการลบ",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        try {
          if (target.type === "node") {
            const beforeNode = nodes.find((n) => n.id === target.id);
            await api.delete(`/api/admin/nodes/${target.id}`);
            if (beforeNode) {
              pushMapUndo({ kind: "delete_node", before: beforeNode });
            }
            setNodes((prev) => prev.filter((n) => n.id !== target.id));
            setEdges((prev) =>
              prev.filter(
                (e) => e.from_node !== target.id && e.to_node !== target.id
              )
            );
            showToast("success", "ลบจุดแล้ว");
          } else if (target.type === "edge") {
            const beforeEdge = edges.find((e) => e.id === target.id);
            await api.delete(`/api/admin/edges/${target.id}`);
            if (beforeEdge) {
              pushMapUndo({ kind: "delete_edge", before: beforeEdge });
            }
            setEdges((prev) => prev.filter((e) => e.id !== target.id));
            showToast("success", "ลบเส้นทางแล้ว");
          } else {
            await api.delete(`/api/admin/surveys/${target.id}`);
            setSurveys((prev) => prev.filter((s) => s.id !== target.id));
            showToast("success", "ลบรอยเดินแล้ว");
          }
        } catch (err) {
          showToast("error", extractApiError(err, "ลบข้อมูลไม่สำเร็จ"));
          throw err;
        }
      },
    });
  };

  useEffect(() => {
    if (!authChecked) return;
    updateTopBarScrollState();
    const t = window.setTimeout(updateTopBarScrollState, 160);
    window.addEventListener("resize", updateTopBarScrollState);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("resize", updateTopBarScrollState);
    };
  }, [authChecked, activeVersionId, mode, showSurveys, updateTopBarScrollState]);

  // Promote a clicked base campus element (tree, parking, water, lawn, label) into editable custom_elements
  const handleSelectBaseElement = useCallback(
    (baseEl: CustomMapElement, options?: { shiftKey?: boolean }) => {
      pushUndoSnapshot();
      const newId = `el-${baseEl.kind}-${Date.now()}`;
      const promoted: CustomMapElement = {
        ...baseEl,
        id: newId,
      };
      commitOverrides3D(
        (curr) => ({
          ...curr,
          custom_elements: [...(curr.custom_elements || []), promoted],
          hidden_element_ids: Array.from(
            new Set([...(curr.hidden_element_ids || []), baseEl.id])
          ),
        }),
        { markUnsaved: true }
      );
      if (options?.shiftKey) {
        const activeSingleId =
          selectedGroupId && !editingGroupChildId
            ? selectedGroupId
            : selected3DRef.current?.id || selectedElementId || null;
        const nextSet = commitMultiSelectedIds((prev) =>
          toggleMultiSelection(prev, newId, activeSingleId)
        );
        setSelectedGroupId(null);
        setEditingGroupChildId(null);
        if (nextSet.size >= 2) {
          selected3DRef.current = null;
          setSelected3D(null);
          setSelectedElementId(null);
          setSelectedWalkway(null);
          setEditVertices3D(false);
          setInspectorTab("properties");
        }
        setPanel3DCollapsed(false);
        setPanel3DForcedOpen(true);
        return;
      }
      commitMultiSelectedIds(new Set());
      setSelectedGroupId(null);
      setEditingGroupChildId(null);
      selected3DRef.current = null;
      setSelected3D(null);
      setSelectedWalkway(null);
      setEditVertices3D(false);
      setSelectedElementId(newId);
      if (!shouldPreserveUnderlyingPanelOn3DSelect(selectToggleActive, mode)) {
        setMode("customize_3d");
      } else {
        setPanel3DForcedOpen(true);
      }
      setPanel3DCollapsed(false);
      setInspectorTab("properties");
    },
    [pushUndoSnapshot, commitOverrides3D, selectedGroupId, editingGroupChildId, selectedElementId, selectToggleActive, mode]
  );

  // ==================== NON-DESTRUCTIVE 3D BLOCK GROUPING ACTIONS ====================
  const selectedGroup: Map3DGroup | null = useMemo(
    () =>
      selectedGroupId
        ? (overrides3D.groups || []).find((g) => g.id === selectedGroupId) ?? null
        : null,
    [overrides3D.groups, selectedGroupId]
  );

  const selectedGroupMembers = useMemo(
    () =>
      selectedGroup ? extractGroupMembers(overrides3D, selectedGroup.id) : [],
    [overrides3D, selectedGroup]
  );

  const selectedGroupBounds = useMemo(() => {
    if (!selectedGroup) return null;
    return computeGroupBounds(selectedGroupMembers, selectedGroup.angle_deg);
  }, [selectedGroupMembers, selectedGroup]);

  const selectedGroupColorableIds = useMemo(
    () =>
      selectedGroupMembers
        .filter((m) => isColorableGroupMember(m))
        .map((m) => m.id),
    [selectedGroupMembers]
  );

  const selectedGroupColorableIdsKey = selectedGroupColorableIds.join("\0");

  useEffect(() => {
    const activeGroupId = selectedGroup?.id ?? null;
    if (!activeGroupId) {
      prevCheckedGroupIdRef.current = null;
      setCheckedGroupMemberIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    const validIds = selectedGroupColorableIdsKey
      ? selectedGroupColorableIdsKey.split("\0")
      : [];
    if (prevCheckedGroupIdRef.current !== activeGroupId) {
      prevCheckedGroupIdRef.current = activeGroupId;
      setCheckedGroupMemberIds(new Set(validIds));
      return;
    }
    const validSet = new Set(validIds);
    setCheckedGroupMemberIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validSet.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [selectedGroup?.id, selectedGroupColorableIdsKey]);

  const activeCheckedGroupMemberIds = useMemo(() => {
    const next = new Set<string>();
    for (const id of selectedGroupColorableIds) {
      if (checkedGroupMemberIds.has(id)) {
        next.add(id);
      }
    }
    return next;
  }, [selectedGroupColorableIds, checkedGroupMemberIds]);

  const groupPaletteCurrentColor = useMemo(() => {
    if (!selectedGroup || activeCheckedGroupMemberIds.size === 0) return "";
    let sharedColor: string | null = null;
    for (const m of selectedGroupMembers) {
      if (!activeCheckedGroupMemberIds.has(m.id)) continue;
      let rawColor: string | undefined;
      if (m.kind === "custom_part") {
        rawColor = overrides3D.custom_parts.find((p) => p.id === m.id)?.color;
      } else if (m.kind === "override") {
        rawColor = overrides3D.overrides[m.id]?.color;
      } else if (m.kind === "element") {
        rawColor =
          (overrides3D.custom_elements || []).find((e) => e.id === m.id)
            ?.color || (m.elementKind === "tree" ? "#22C55E" : undefined);
      }
      const norm = normalizeHexColor(rawColor);
      if (!norm) return "";
      if (sharedColor === null) {
        sharedColor = norm;
      } else if (sharedColor !== norm) {
        return "";
      }
    }
    return sharedColor ?? "";
  }, [selectedGroup, selectedGroupMembers, activeCheckedGroupMemberIds, overrides3D]);

  const handleToggleGroupMemberChecked = useCallback((memberId: string) => {
    setCheckedGroupMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) {
        next.delete(memberId);
      } else {
        next.add(memberId);
      }
      return next;
    });
  }, []);

  const handleToggleAllGroupMembers = useCallback(() => {
    setCheckedGroupMemberIds((prev) => {
      const allSelected =
        selectedGroupColorableIds.length > 0 &&
        selectedGroupColorableIds.every((id) => prev.has(id));
      return allSelected ? new Set() : new Set(selectedGroupColorableIds);
    });
  }, [selectedGroupColorableIds]);

  const handleBeforePickGroupColor = useCallback(() => {
    if (isReadOnly || !selectedGroupId) return;
    if (activeCheckedGroupMemberIds.size === 0) return;
    const grp = (overrides3DRef.current.groups || []).find(
      (g) => g.id === selectedGroupId
    );
    if (!grp || grp.locked || lockedIds.has(grp.id)) return;
    pushUndoSnapshot();
  }, [
    isReadOnly,
    selectedGroupId,
    activeCheckedGroupMemberIds,
    lockedIds,
    pushUndoSnapshot,
  ]);

  const handlePreviewGroupColor = useCallback(
    (color: string) => {
      if (isReadOnly || !selectedGroupId) return;
      if (activeCheckedGroupMemberIds.size === 0) return;
      const grp = (overrides3DRef.current.groups || []).find(
        (g) => g.id === selectedGroupId
      );
      if (!grp || grp.locked || lockedIds.has(grp.id)) return;
      commitOverrides3D(
        (curr) =>
          applyColorToGroupMembers(
            curr,
            selectedGroupId,
            activeCheckedGroupMemberIds,
            color
          ),
        { markUnsaved: true }
      );
    },
    [
      isReadOnly,
      selectedGroupId,
      activeCheckedGroupMemberIds,
      lockedIds,
      commitOverrides3D,
    ]
  );

  const handleSelectGroupColorSwatch = useCallback(
    (color: string) => {
      if (isReadOnly || !selectedGroupId) return;
      if (activeCheckedGroupMemberIds.size === 0) return;
      const grp = (overrides3DRef.current.groups || []).find(
        (g) => g.id === selectedGroupId
      );
      if (!grp || grp.locked || lockedIds.has(grp.id)) return;
      const next = applyColorToGroupMembers(
        overrides3DRef.current,
        selectedGroupId,
        activeCheckedGroupMemberIds,
        color
      );
      if (next === overrides3DRef.current) return;
      pushUndoSnapshot();
      commitOverrides3D(next, { markUnsaved: true });
    },
    [
      isReadOnly,
      selectedGroupId,
      activeCheckedGroupMemberIds,
      lockedIds,
      pushUndoSnapshot,
      commitOverrides3D,
    ]
  );

  const activeChildParentGroup: Map3DGroup | null = useMemo(() => {
    const childGroupId =
      editingGroupChildId
        ? selected3D?.group_id || selectedElement?.group_id || selectedGroupId
        : null;
    if (!childGroupId) return null;
    return (
      (overrides3D.groups || []).find((g) => g.id === childGroupId) ?? null
    );
  }, [editingGroupChildId, selected3D, selectedElement, selectedGroupId, overrides3D.groups]);

  // Ensure any selected base OSM building is fully materialized into `overrides[id]` (including polygon_ring)
  // before grouping so dragging/rotating/scaling the group always moves the base building together with child tiers.
  const materializeBaseBuildingsInPayload = useCallback(
    (
      payload: Map3DOverridesPayload,
      ids: ReadonlySet<string>
    ): Map3DOverridesPayload => {
      if (!dataset3D?.buildings?.features?.length) return payload;
      let changed = false;
      const nextOverrides: Record<string, Building3DOverride> = {
        ...(payload.overrides || {}),
      };
      const customPartIds = new Set(
        (payload.custom_parts || []).map((p) => p.id)
      );
      const customElIds = new Set(
        (payload.custom_elements || []).map((el) => el.id)
      );

      for (const id of ids) {
        if (nextOverrides[id] || customPartIds.has(id) || customElIds.has(id)) {
          continue;
        }
        const feat = dataset3D.buildings.features.find(
          (f) => f.properties.id === id
        );
        if (!feat) continue;
        const p = feat.properties;
        let polygonRing: [number, number][] | undefined;
        const rawRing = feat.geometry?.coordinates?.[0];
        if (Array.isArray(rawRing) && rawRing.length >= 4) {
          polygonRing = rawRing
            .slice(0, -1)
            .map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
        }
        const c =
          polygonRing && polygonRing.length >= 3
            ? ringCentroid(polygonRing)
            : { lat: p.center_lat, lng: p.center_lng };
        nextOverrides[id] = {
          id: p.id,
          name: p.name,
          short_name: p.short_name,
          center_lat: c.lat,
          center_lng: c.lng,
          width_m: p.width_m ?? 28,
          depth_m: p.depth_m ?? 20,
          angle_deg: p.angle_deg ?? -24,
          height: p.height ?? 12,
          base_height: p.base_height ?? 0,
          color: p.color ?? "#E2E8F0",
          opacity: normalizeBuildingOpacity(p.opacity),
          is_blank: Boolean(p.is_blank),
          linked_node_id: p.linked_node_id ?? null,
          ...(polygonRing ? { polygon_ring: polygonRing } : {}),
        };
        changed = true;
      }

      return changed ? { ...payload, overrides: nextOverrides } : payload;
    },
    [dataset3D]
  );

  const handleGroupSelected = useCallback(() => {
    if (isReadOnly) {
      showToast(
        "error",
        "โหมดดูอย่างเดียว (LIVE) — กรุณากด 'แก้ไขแมพจริง' หรือสลับเป็นฉบับร่างก่อนรวมกลุ่ม"
      );
      return;
    }
    const currentSelection = multiSelectedIdsRef.current;
    if (currentSelection.size < 2) {
      showToast("error", "กรุณาเลือกอย่างน้อย 2 ชิ้นเพื่อรวมกลุ่ม (Shift+คลิก หรือติ๊กในแท็บเลเยอร์)");
      return;
    }
    const materialized = materializeBaseBuildingsInPayload(
      overrides3DRef.current,
      currentSelection
    );
    const result = createFlatGroupInPayload(materialized, currentSelection);
    if (!result) {
      showToast("error", "ไม่สามารถรวมกลุ่มได้ กรุณาเลือกชิ้นส่วน 3D อย่างน้อย 2 ชิ้น");
      return;
    }
    pushUndoSnapshot();
    commitOverrides3D(result.payload, { markUnsaved: true });
    selected3DRef.current = null;
    setSelected3D(null);
    setSelectedElementId(null);
    setSelectedWalkway(null);
    setEditVertices3D(false);
    commitMultiSelectedIds(new Set());
    setSelectedGroupId(result.group.id);
    setEditingGroupChildId(null);
    setMode("customize_3d");
    setPanel3DCollapsed(false);
    setPanel3DForcedOpen(true);
    setInspectorTab("properties");
    showToast("success", `รวมกลุ่ม "${result.group.name}" เรียบร้อยแล้ว`);
  }, [
    isReadOnly,
    materializeBaseBuildingsInPayload,
    pushUndoSnapshot,
    commitOverrides3D,
    commitMultiSelectedIds,
    showToast,
  ]);

  const handleUngroupById = useCallback(
    (targetGroupId: string) => {
      if (isReadOnly || !targetGroupId) return;
      const grp = (overrides3DRef.current.groups || []).find(
        (g) => g.id === targetGroupId
      );
      if (!grp) return;
      pushUndoSnapshot();
      const { payload: nextPayload, memberIds } = ungroupInPayload(
        overrides3DRef.current,
        targetGroupId
      );
      commitOverrides3D(nextPayload, { markUnsaved: true });
      setLockedIds((prev) => {
        if (!prev.has(targetGroupId)) return prev;
        const next = new Set(prev);
        next.delete(targetGroupId);
        return next;
      });
      setSelectedGroupId(null);
      setEditingGroupChildId(null);
      selected3DRef.current = null;
      setSelected3D(null);
      setSelectedElementId(null);
      commitMultiSelectedIds(new Set(memberIds));
      showToast(
        "success",
        `แยกกลุ่ม "${grp.name}" ออกเป็น ${memberIds.length} ชิ้นอิสระแล้ว (คงตำแหน่งและขนาดเดิมไว้ครบ)`
      );
    },
    [isReadOnly, pushUndoSnapshot, commitOverrides3D, showToast]
  );

  const handleUngroupSelected = useCallback(() => {
    if (!selectedGroupId) return;
    handleUngroupById(selectedGroupId);
  }, [selectedGroupId, handleUngroupById]);

  const handleUpdateSelectedGroup = useCallback(
    (patch: Partial<Map3DGroup>, recordUndo = false) => {
      if (isReadOnly || !selectedGroupId) return;
      if (recordUndo) pushUndoSnapshot();
      commitOverrides3D(
        (curr) => ({
          ...curr,
          groups: (curr.groups || []).map((g) =>
            g.id === selectedGroupId ? { ...g, ...patch } : g
          ),
        }),
        { markUnsaved: true }
      );
      if (patch.locked !== undefined) {
        setLockedIds((prev) => {
          const next = new Set(prev);
          if (patch.locked) next.add(selectedGroupId);
          else next.delete(selectedGroupId);
          return next;
        });
      }
    },
    [isReadOnly, selectedGroupId, pushUndoSnapshot, commitOverrides3D]
  );

  const handleToggleGroupHidden = useCallback(
    (groupId: string) => {
      if (isReadOnly) return;
      pushUndoSnapshot();
      commitOverrides3D(
        (curr) => ({
          ...curr,
          groups: (curr.groups || []).map((g) =>
            g.id === groupId ? { ...g, hidden: !g.hidden } : g
          ),
        }),
        { markUnsaved: true }
      );
    },
    [isReadOnly, pushUndoSnapshot, commitOverrides3D]
  );

  const handleToggleGroupLock = useCallback(
    (groupId: string) => {
      if (isReadOnly) return;
      const grp = (overrides3DRef.current.groups || []).find(
        (g) => g.id === groupId
      );
      const nextLocked = !(grp?.locked || lockedIds.has(groupId));
      pushUndoSnapshot();
      commitOverrides3D(
        (curr) => ({
          ...curr,
          groups: (curr.groups || []).map((g) =>
            g.id === groupId ? { ...g, locked: nextLocked } : g
          ),
        }),
        { markUnsaved: true }
      );
      setLockedIds((prev) => {
        const next = new Set(prev);
        if (nextLocked) next.add(groupId);
        else next.delete(groupId);
        return next;
      });
    },
    [isReadOnly, lockedIds, pushUndoSnapshot, commitOverrides3D]
  );

  const handleDuplicateSelectedGroup = useCallback(() => {
    if (isReadOnly || !selectedGroupId) return;
    const res = duplicateGroupInPayload(overrides3DRef.current, selectedGroupId);
    if (!res) return;
    pushUndoSnapshot();
    commitOverrides3D(res.payload, { markUnsaved: true });
    setSelectedGroupId(res.newGroup.id);
    setEditingGroupChildId(null);
    commitMultiSelectedIds(new Set());
    showToast("success", `คัดลอกกลุ่ม "${res.newGroup.name}" เรียบร้อยแล้ว`);
  }, [isReadOnly, selectedGroupId, pushUndoSnapshot, commitOverrides3D, showToast]);

  const handleDeleteSelectedGroup = useCallback(async () => {
    if (isReadOnly || !selectedGroupId) return;
    const grp = (overrides3DRef.current.groups || []).find(
      (g) => g.id === selectedGroupId
    );
    if (!grp) return;
    if (grp.locked || lockedIds.has(grp.id)) {
      showToast("error", "กลุ่มนี้ถูกล็อกอยู่ กรุณาปลดล็อกก่อนลบ");
      return;
    }
    const members = extractGroupMembers(overrides3DRef.current, grp.id);
    const ok = await confirm({
      variant: "danger",
      title: "ลบกลุ่ม 3D และชิ้นส่วนทั้งหมด?",
      description: `ต้องการลบกลุ่ม "${grp.name}" พร้อมชิ้นส่วนภายในทั้งหมด ${members.length} ชิ้น ออกจากแผนที่ฉบับร่างใช่หรือไม่? (สามารถกด Ctrl+Z ย้อนกลับได้ก่อนบันทึก)`,
      confirmLabel: "ลบทั้งกลุ่ม",
      cancelLabel: "ยกเลิก",
    });
    if (!ok) return;

    pushUndoSnapshot();
    commitOverrides3D(
      (curr) => {
        const nextOverrides = { ...(curr.overrides || {}) };
        for (const [k, ov] of Object.entries(nextOverrides)) {
          if (ov.group_id === grp.id) {
            nextOverrides[k] = { ...ov, hidden: true, group_id: undefined };
          }
        }
        const removedBaseEls = (curr.custom_elements || [])
          .filter((el) => el.group_id === grp.id && el.is_base)
          .map((el) => el.id);
        return {
          ...curr,
          overrides: nextOverrides,
          custom_parts: (curr.custom_parts || []).filter(
            (p) => p.group_id !== grp.id
          ),
          custom_elements: (curr.custom_elements || []).filter(
            (el) => el.group_id !== grp.id
          ),
          hidden_element_ids:
            removedBaseEls.length > 0
              ? Array.from(
                  new Set([...(curr.hidden_element_ids || []), ...removedBaseEls])
                )
              : curr.hidden_element_ids,
          groups: (curr.groups || []).filter((g) => g.id !== grp.id),
        };
      },
      { markUnsaved: true }
    );
    setSelectedGroupId(null);
    setEditingGroupChildId(null);
    selected3DRef.current = null;
    setSelected3D(null);
    setSelectedElementId(null);
    showToast("success", `ลบกลุ่ม "${grp.name}" แล้ว (กดบันทึก 3D หรือ Ctrl+Z เพื่อย้อนกลับ)`);
  }, [
    isReadOnly,
    selectedGroupId,
    lockedIds,
    confirm,
    pushUndoSnapshot,
    commitOverrides3D,
    showToast,
  ]);

  const handleNudgeSelectedGroup = useCallback(
    (dNorthMeters: number, dEastMeters: number) => {
      if (isReadOnly || !selectedGroupId) return;
      const grp = (overrides3DRef.current.groups || []).find(
        (g) => g.id === selectedGroupId
      );
      if (!grp || grp.locked || lockedIds.has(grp.id)) return;
      const bounds = computeGroupBounds(
        extractGroupMembers(overrides3DRef.current, selectedGroupId),
        grp.angle_deg
      );
      if (!bounds) return;
      const cosLat = Math.cos((bounds.centerLat * Math.PI) / 180);
      const dLat = dNorthMeters / 111320;
      const dLng = dEastMeters / Math.max(1, 111320 * cosLat);
      pushUndoSnapshot();
      commitOverrides3D(
        (curr) => translateGroupPayload(curr, selectedGroupId, dLat, dLng),
        { markUnsaved: true }
      );
    },
    [isReadOnly, selectedGroupId, lockedIds, pushUndoSnapshot, commitOverrides3D]
  );

  const handleRotateSelectedGroupBy = useCallback(
    (deltaDeg: number) => {
      if (isReadOnly || !selectedGroupId || !Number.isFinite(deltaDeg)) return;
      const grp = (overrides3DRef.current.groups || []).find(
        (g) => g.id === selectedGroupId
      );
      if (!grp || grp.locked || lockedIds.has(grp.id)) return;
      const bounds = computeGroupBounds(
        extractGroupMembers(overrides3DRef.current, selectedGroupId),
        grp.angle_deg
      );
      if (!bounds) return;
      pushUndoSnapshot();
      commitOverrides3D(
        (curr) =>
          rotateGroupPayload(
            curr,
            selectedGroupId,
            bounds.centerLat,
            bounds.centerLng,
            deltaDeg
          ),
        { markUnsaved: true }
      );
    },
    [isReadOnly, selectedGroupId, lockedIds, pushUndoSnapshot, commitOverrides3D]
  );

  const handleScaleSelectedGroupBy = useCallback(
    (factor: number) => {
      if (isReadOnly || !selectedGroupId || !Number.isFinite(factor) || factor <= 0)
        return;
      const grp = (overrides3DRef.current.groups || []).find(
        (g) => g.id === selectedGroupId
      );
      if (!grp || grp.locked || lockedIds.has(grp.id)) return;
      const bounds = computeGroupBounds(
        extractGroupMembers(overrides3DRef.current, selectedGroupId),
        grp.angle_deg
      );
      if (!bounds) return;
      pushUndoSnapshot();
      commitOverrides3D(
        (curr) =>
          scaleGroupPayload(
            curr,
            selectedGroupId,
            bounds.centerLat,
            bounds.centerLng,
            factor,
            factor,
            bounds.angleDeg
          ),
        { markUnsaved: true }
      );
    },
    [isReadOnly, selectedGroupId, lockedIds, pushUndoSnapshot, commitOverrides3D]
  );

  const handleAdjustSelectedGroupVertical = useCallback(
    (opts: { deltaBaseM?: number; heightScale?: number }) => {
      if (isReadOnly || !selectedGroupId) return;
      const grp = (overrides3DRef.current.groups || []).find(
        (g) => g.id === selectedGroupId
      );
      if (!grp || grp.locked || lockedIds.has(grp.id)) return;
      pushUndoSnapshot();
      commitOverrides3D(
        (curr) => adjustGroupVerticalPayload(curr, selectedGroupId, opts),
        { markUnsaved: true }
      );
    },
    [isReadOnly, selectedGroupId, lockedIds, pushUndoSnapshot, commitOverrides3D]
  );

  const handleEnterChildDrillDown = useCallback(
    (memberId: string, kind: "override" | "custom_part" | "element") => {
      commitMultiSelectedIds(new Set());
      setEditVertices3D(false);
      setMode("customize_3d");
      setPanel3DCollapsed(false);
      setPanel3DForcedOpen(true);
      setInspectorTab("properties");

      if (kind === "element") {
        const el = (overrides3DRef.current.custom_elements || []).find(
          (item) => item.id === memberId
        );
        if (!el) return;
        selected3DRef.current = null;
        setSelected3D(null);
        setSelectedElementId(el.id);
        setSelectedGroupId(el.group_id || selectedGroupId);
        setEditingGroupChildId(el.id);
        return;
      }

      setSelectedElementId(null);
      if (kind === "custom_part") {
        const part = (overrides3DRef.current.custom_parts || []).find(
          (p) => p.id === memberId
        );
        if (!part) return;
        setSelectedGroupId(part.group_id || selectedGroupId);
        setEditingGroupChildId(part.id);
        setSelected3DIsCustom(true);
        setSelected3DIsWing(Boolean(part.is_wing));
        const nextSel: Building3DOverride = {
          id: part.id,
          name: part.name,
          short_name: part.short_name,
          center_lat: part.center_lat,
          center_lng: part.center_lng,
          width_m: part.width_m,
          depth_m: part.depth_m,
          angle_deg: part.angle_deg,
          height: part.height,
          base_height: part.base_height,
          color: part.color,
          opacity: normalizeBuildingOpacity(part.opacity),
          is_blank: Boolean(part.is_blank),
          linked_node_id: part.linked_node_id ?? null,
          polygon_ring: part.polygon_ring
            ? part.polygon_ring.map(([lng, lat]) => [lng, lat])
            : undefined,
          group_id: part.group_id,
        };
        selected3DRef.current = nextSel;
        setSelected3D(nextSel);
        return;
      }

      const ov = overrides3DRef.current.overrides?.[memberId];
      const baseFeat = dataset3D?.buildings?.features?.find(
        (f) => f.properties.id === memberId
      );
      if (baseFeat?.properties) {
        handleSelectBuilding3D(baseFeat.properties, {
          forceChildDrillDown: true,
        });
      } else if (ov) {
        setSelectedGroupId(ov.group_id || selectedGroupId);
        setEditingGroupChildId(ov.id);
        setSelected3DIsCustom(false);
        setSelected3DIsWing(false);
        selected3DRef.current = { ...ov };
        setSelected3D({ ...ov });
      }
    },
    [dataset3D, selectedGroupId, handleSelectBuilding3D]
  );

  const handleReturnToParentGroup = useCallback(() => {
    const parentId =
      activeChildParentGroup?.id ||
      selected3D?.group_id ||
      selectedElement?.group_id ||
      selectedGroupId;
    if (!parentId) return;
    selected3DRef.current = null;
    setSelected3D(null);
    setSelectedElementId(null);
    setEditVertices3D(false);
    setEditingGroupChildId(null);
    setSelectedGroupId(parentId);
  }, [activeChildParentGroup, selected3D, selectedElement, selectedGroupId]);

  const handleDeselectAll = useCallback(() => {
    selected3DRef.current = null;
    setSelected3D(null);
    setSelectedElementId(null);
    setSelectedGroupId(null);
    setEditingGroupChildId(null);
    commitMultiSelectedIds(new Set());
    setSelectedWalkway(null);
    setEditVertices3D(false);
    setSelectedSourceNodeId(null);
  }, [commitMultiSelectedIds]);

  const selectOverridePanelState = useMemo<SelectOverridePanelState>(
    () => ({
      mode,
      isPlacingDBBuilding,
      isDrawingWalkway,
      clickToPlace3D,
      clickToMove3D,
      placingElementKind,
      placingArrivalBuilding: placingArrivalBuilding !== null,
    }),
    [
      mode,
      isPlacingDBBuilding,
      isDrawingWalkway,
      clickToPlace3D,
      clickToMove3D,
      placingElementKind,
      placingArrivalBuilding,
    ]
  );

  const handleClearSelectOverride = useCallback(() => {
    setSelectToggleActive((prev) =>
      prev ? resolveSelectOverrideOnSubToolAction() : false
    );
    if (mode === "edit_roads") {
      handleDeselectAll();
      setInspectorTab("properties");
    }
  }, [mode, handleDeselectAll]);

  const handleToggleSelectOverride = useCallback(() => {
    const { nextSelectToggleActive } = toggleSelectOverride(
      selectToggleActive,
      selectOverridePanelState
    );
    setSelectToggleActive(nextSelectToggleActive);
    if (nextSelectToggleActive) {
      setPlaceNodePopover(null);
    } else if (mode === "edit_roads") {
      handleDeselectAll();
      setInspectorTab("properties");
    }
  }, [selectToggleActive, selectOverridePanelState, mode, handleDeselectAll]);

  const handleExitToolPanel = useCallback(() => {
    setSelectToggleActive(false);
    setPlacingArrivalBuilding(null);
    if (isPlacingDBBuilding) {
      setIsPlacingDBBuilding(false);
      setPlaceBuildingModalCoord(null);
    }
    clearAllPlacementTools();
    setIsDrawingWalkway(false);
    setDraftWalkwayPoints([]);
    handleModeChange("select");
  }, [isPlacingDBBuilding, clearAllPlacementTools]);

  const editingRoads = mode === "edit_roads";
  const canOpenRoads = workspaceMode === "edit" && !isReadOnly && !!dataset3D &&
    !!activeVersionId && activeVersion?.id === activeVersionId && !activeVersion.is_live &&
    loaded3DVersion === activeVersionId && !isLoadingData && !isSavingDraftPath;
  const roadStatus = useMemo(() => editingRoads
    ? roadSaveState(lastSavedOverrides3DRef.current, overrides3D) : null,
    [editingRoads, overrides3D, isSaving3D]);

  function commitRoads(update: (prev: RoadEdits) => RoadEdits, action: "edit" | "undo" | "redo" = "edit") {
    if (!canOpenRoads || activeVersionIdRef.current !== activeVersionId || routeOnlyModeRef.current) return;
    const current = overrides3DRef.current;
    const before = roadFields(current);
    const next = { ...current, ...roadFields(update(before)) };
    if (sameRoads(current, next)) return;
    setRoadUndo(prev => action === "undo" ? prev.slice(0, -1) : [...prev.slice(-39), before]);
    setRoadRedo(prev => action === "undo" ? [...prev.slice(-39), before]
      : action === "redo" ? prev.slice(0, -1) : []);
    commitOverrides3D(next);
    const pending = roadSaveState(lastSavedOverrides3DRef.current, next);
    setHasUnsaved3DState(pending.roadsDirty || pending.otherDirty);
  }
  const selectOverrideScope = resolveSelectOverrideScope(
    mode,
    selectToggleActive,
    selectOverridePanelState
  );
  const isRoadSelectOverride = selectOverrideScope === "roads";

  const roadStudio = useRoadStudio(dataset3D?.roads, overrides3D,
    canOpenRoads && editingRoads && !routeOnlyMode && mapViewMode === "3d",
    commitRoads,
    () => handleModeChange("select"),
    message => showToast("error", message),
    isRoadSelectOverride
  );
  const draftRoadCount = roadStudio.points.length;
  useEffect(() => setHasRoadDraft(draftRoadCount > 0), [draftRoadCount]);
  function openRoads(id?: string, showInspector = !!id) {
    if (!canOpenRoads) return;
    setSelectToggleActive(false);
    routeOnlyModeRef.current = false;
    setRouteOnlyMode(false);
    setPathPaused(draftPathPoints.length > 0);
    clearAllPlacementTools();
    handleDeselectAll();
    setPlaceNodePopover(null);
    setNodeModal(null);
    setEdgeModal(null);
    setSplitTrackId(null);
    setIsDrawingWalkway(false);
    setDraftWalkwayPoints([]);
    setShowSurveys(false);
    setMapViewMode("3d");
    setPanel3DForcedOpen(showInspector);
    setPanel3DCollapsed(!showInspector);
    if (showInspector) setInspectorTab("properties");
    setMode("edit_roads");
    roadStudio.open(id ? "place_point" : "draw", id ?? null);
  }

  function stepRoadHistory(direction: "undo" | "redo") {
    if (!roadStudio.active) return;
    if (!isRoadSelectOverride && (roadStudio.points.length || roadStudio.redoPoints.length)) {
      return direction === "undo" ? roadStudio.back() : roadStudio.redoPoint();
    }
    const snapshot = (direction === "undo" ? roadUndo : roadRedo).at(-1);
    if (!snapshot) return;
    roadStudio.setVertex(null);
    commitRoads(() => snapshot, direction);
  }
  const drawingRoad =
    !isRoadSelectOverride && (roadStudio.points.length > 0 || roadStudio.redoPoints.length > 0);
  const canUndoRoad = drawingRoad ? roadStudio.points.length > 0 : roadUndo.length > 0;
  const canRedoRoad = drawingRoad ? roadStudio.redoPoints.length > 0 : roadRedo.length > 0;
  const activeRoadEditing = editingRoads;
  const undoStudioAction = activeRoadEditing ? () => stepRoadHistory("undo") : handleGlobalUndo;
  const redoStudioAction = activeRoadEditing ? () => stepRoadHistory("redo") : handleRedo3D;

  // Unified layout-independent keyboard shortcuts using `e.code` + `useRef` (works 100% on BOTH Thai & English keyboards with ZERO stale closures!)
  const shortcutsStateRef = useRef({
    isReadOnly,
    isViewerMode,
    editConfirmModalOpen,
    isVersionBusy,
    mode,
    effectiveMapMode,
    selectToggleActive,
    selectOverridePanelState,
    handleToggleSelectOverride,
    handleClearSelectOverride,
    selected3D,
    selectedElement,
    selectedElementId,
    selectedGroupId,
    editingGroupChildId,
    multiSelectedCount: multiSelectedIds.size,
    selectedGroup,
    selectedWalkway,
    selectedSourceNodeId,
    splitTrackId,
    nodeModal,
    edgeModal,
    placeNodePopover,
    isDrawingWalkway,
    isPlacingDBBuilding,
    clickToPlace3D,
    clickToMove3D,
    placingElementKind,
    placingArrivalBuilding,
    shortcutsHelpOpen,
    placePickerOpen,
    panel3DCollapsed,
    panel3DForcedOpen,
    lockedIds,
    redoCount: redoStack.length,
    buildingOpacity,
    routeOnlyMode,
    handleToggleRouteOnlyMode,
    handleToggleHideAllNodes,
    handleModeChange,
    handleDeselectAll,
    handleDeleteSelected3D,
    handleDeleteSelectedElement,
    handleDeleteSelectedWalkway,
    requestDeleteTarget,
    handleSave3DOverrides,
    handleSaveAllPending,
    hasAnyPendingSave,
    isSavingAnyPending,
    handleGlobalUndo: undoStudioAction,
    handleRedo3D: redoStudioAction,
    handleDuplicateSelected3D,
    handleGroupSelected,
    handleUngroupSelected,
    handleDuplicateSelectedGroup,
    handleDeleteSelectedGroup,
    handleNudgeSelectedGroup,
    handleRotateSelectedGroupBy,
    handleReturnToParentGroup,
    handleToggleVertexEdit,
    nudgeSelected3D,
    updateSelected3DField,
    canSaveDraftPath,
    isSavingDraftPath,
    handleSaveDraftPath,
    showToast,
  });
  shortcutsStateRef.current = {
    isReadOnly,
    isViewerMode,
    editConfirmModalOpen,
    isVersionBusy,
    mode,
    effectiveMapMode,
    selectToggleActive,
    selectOverridePanelState,
    handleToggleSelectOverride,
    handleClearSelectOverride,
    selected3D,
    selectedElement,
    selectedElementId,
    selectedGroupId,
    editingGroupChildId,
    multiSelectedCount: multiSelectedIds.size,
    selectedGroup,
    selectedWalkway,
    selectedSourceNodeId,
    splitTrackId,
    nodeModal,
    edgeModal,
    placeNodePopover,
    isDrawingWalkway,
    isPlacingDBBuilding,
    clickToPlace3D,
    clickToMove3D,
    placingElementKind,
    placingArrivalBuilding,
    shortcutsHelpOpen,
    placePickerOpen,
    panel3DCollapsed,
    panel3DForcedOpen,
    lockedIds,
    redoCount: redoStack.length,
    buildingOpacity,
    routeOnlyMode,
    handleToggleRouteOnlyMode,
    handleToggleHideAllNodes,
    handleModeChange,
    handleDeselectAll,
    handleDeleteSelected3D,
    handleDeleteSelectedElement,
    handleDeleteSelectedWalkway,
    requestDeleteTarget,
    handleSave3DOverrides,
    handleSaveAllPending,
    hasAnyPendingSave,
    isSavingAnyPending,
    handleGlobalUndo: undoStudioAction,
    handleRedo3D: redoStudioAction,
    handleDuplicateSelected3D,
    handleGroupSelected,
    handleUngroupSelected,
    handleDuplicateSelectedGroup,
    handleDeleteSelectedGroup,
    handleNudgeSelectedGroup,
    handleRotateSelectedGroupBy,
    handleReturnToParentGroup,
    handleToggleVertexEdit,
    nudgeSelected3D,
    updateSelected3DField,
    canSaveDraftPath,
    isSavingDraftPath,
    handleSaveDraftPath,
    showToast,
  };

  useEffect(() => {
    const isEditableElement = (el: Element | null): boolean => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        el.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const s = shortcutsStateRef.current;
      const target = e.target as Element | null;
      const activeEl =
        typeof document !== "undefined" ? document.activeElement : null;
      const isTyping =
        isEditableElement(target) || isEditableElement(activeEl);

      const hasCtrl = e.ctrlKey || e.metaKey;

      // Ctrl/Cmd + S (e.code === 'KeyS') works in Thai & English even inside inputs! (Draft only)
      if (hasCtrl && e.code === "KeyS") {
        e.preventDefault();
        if (!s.isReadOnly && !s.isSavingAnyPending) {
          flushActiveEditableInput();
          if (s.mode === "edit_roads" || hasUnsaved3DRef.current || s.hasAnyPendingSave) {
            void s.handleSaveAllPending();
          }
        }
        return;
      }

      if (isTyping) return;

      // Ctrl/Cmd + Y or Ctrl/Cmd + Shift + Z -> Redo (Draft only)
      if (hasCtrl && (e.code === "KeyY" || (e.shiftKey && e.code === "KeyZ"))) {
        e.preventDefault();
        if (!s.isReadOnly && (s.effectiveMapMode === "edit_roads" || s.redoCount > 0)) s.handleRedo3D();
        return;
      }

      // Ctrl/Cmd + Z -> Undo (Draft only)
      if (hasCtrl && !e.shiftKey && e.code === "KeyZ") {
        e.preventDefault();
        if (!s.isReadOnly) s.handleGlobalUndo();
        return;
      }

      // Road vertex shortcuts are handled in RoadStudio. Never fall through to graph deletion.
      if (s.effectiveMapMode === "edit_roads" && (hasCtrl || e.code === "Delete" || e.code === "Backspace")) return;
      // Ctrl/Cmd + G -> Group selected items (works in BOTH Thai & English via e.code === 'KeyG')
      if (hasCtrl && !e.shiftKey && e.code === "KeyG") {
        e.preventDefault();
        if (s.isReadOnly) {
          s.showToast(
            "error",
            "โหมดดูอย่างเดียว (LIVE) — กรุณากด 'แก้ไขแมพจริง' หรือสลับเป็นฉบับร่างก่อนรวมกลุ่ม"
          );
          return;
        }
        s.handleGroupSelected();
        return;
      }

      // Ctrl/Cmd + Shift + G -> Ungroup selected group (Thai & English safe)
      if (hasCtrl && e.shiftKey && e.code === "KeyG") {
        e.preventDefault();
        if (!s.isReadOnly && s.selectedGroupId) {
          s.handleUngroupSelected();
        }
        return;
      }

      // Ctrl/Cmd + D -> Duplicate selected 3D group or single 3D block (Draft only, Thai & English safe)
      if (hasCtrl && e.code === "KeyD") {
        e.preventDefault();
        if (!s.isReadOnly) {
          if (s.selectedGroupId && !s.editingGroupChildId) {
            s.handleDuplicateSelectedGroup();
          } else if (s.selected3D) {
            s.handleDuplicateSelected3D();
          }
        }
        return;
      }

      if (hasCtrl || e.altKey) return;

      // Tab -> Toggle Adobe-style Docked Right Inspector Panel (Edit Mode only)
      if (e.code === "Tab") {
        if (s.isViewerMode) return;
        e.preventDefault();
        const currentlyOpen =
          (s.mode === "customize_3d" ||
            s.panel3DForcedOpen ||
            s.selected3D !== null ||
            s.selectedElement !== null) &&
          !s.panel3DCollapsed;
        if (currentlyOpen) {
          setPanel3DCollapsed(true);
          setPanel3DForcedOpen(false);
        } else {
          setPanel3DCollapsed(false);
          setPanel3DForcedOpen(true);
        }
        return;
      }

      // Shift + / (?) -> Shortcuts Help Modal
      if (e.code === "Slash" && e.shiftKey) {
        e.preventDefault();
        setShortcutsHelpOpen((prev) => !prev);
        return;
      }

      if (e.code === "Escape") {
        if (s.editConfirmModalOpen) {
          e.preventDefault();
          if (!s.isVersionBusy) {
            setEditConfirmModalOpen(false);
          }
          return;
        }
        if (s.shortcutsHelpOpen) {
          e.preventDefault();
          setShortcutsHelpOpen((prev) => !prev);
          return;
        }
        if (s.placePickerOpen) {
          e.preventDefault();
          setPlacePickerOpen(false);
          return;
        }
        if (s.placeNodePopover) {
          e.preventDefault();
          setPlaceNodePopover(null);
          return;
        }
        if (s.splitTrackId !== null) {
          e.preventDefault();
          setSplitTrackId(null);
          return;
        }
        if (s.nodeModal || s.edgeModal) {
          e.preventDefault();
          setNodeModal(null);
          setEdgeModal(null);
          return;
        }
        if (
          resolveSelectOverrideOnEscape(
            s.selectToggleActive,
            s.selectOverridePanelState
          ).handled
        ) {
          e.preventDefault();
          s.handleClearSelectOverride();
          return;
        }
        if (
          s.isDrawingWalkway ||
          s.isPlacingDBBuilding ||
          s.clickToPlace3D ||
          s.clickToMove3D ||
          s.placingElementKind ||
          s.placingArrivalBuilding
        ) {
          e.preventDefault();
          setIsDrawingWalkway(false);
          setDraftWalkwayPoints([]);
          setIsPlacingDBBuilding(false);
          setPlaceBuildingModalCoord(null);
          setClickToPlace3D(false);
          setPlacingBuildingNodeId(null);
          setClickToMove3D(false);
          setPlacingElementKind(null);
          setPlacingArrivalBuilding(null);
          setContinuousPlaceMode(false);
          s.handleModeChange("select");
          return;
        }
        if (s.editingGroupChildId && s.selectedGroupId) {
          e.preventDefault();
          s.handleReturnToParentGroup();
          return;
        }
        if (
          s.selected3D ||
          s.selectedElementId ||
          s.selectedGroupId ||
          s.multiSelectedCount > 0 ||
          s.selectedWalkway ||
          s.selectedSourceNodeId !== null ||
          s.nodeModal ||
          s.edgeModal
        ) {
          e.preventDefault();
          s.handleDeselectAll();
          setNodeModal(null);
          setEdgeModal(null);
          return;
        }
        if (s.mode !== "select") {
          e.preventDefault();
          s.handleModeChange("select");
        }
        return;
      }

      if (e.code === "KeyS") {
        e.preventDefault();
        setShowSatelliteUnderlay((prev) => {
          const next = !prev;
          if (next && s.buildingOpacity > 0.75) setBuildingOpacity(0.55);
          else if (!next && s.buildingOpacity < 0.75) setBuildingOpacity(0.92);
          return next;
        });
        return;
      }
      if (e.code === "KeyF") {
        e.preventDefault();
        handleToggleFullscreen();
        return;
      }
      if (e.code === "KeyR") {
        if (s.isViewerMode) return;
        e.preventDefault();
        s.handleToggleRouteOnlyMode();
        return;
      }
      if (e.code === "KeyH") {
        if (s.isViewerMode) return;
        e.preventDefault();
        s.handleToggleHideAllNodes();
        return;
      }

      // Block all remaining editing/creation/delete shortcuts in Viewer Mode / LIVE Read-Only mode
      if (s.isReadOnly) return;

      // Enter -> Save draft path (1 new point or 2+ points) in draw_path mode
      if (e.code === "Enter" || e.code === "NumpadEnter") {
        if (
          s.effectiveMapMode === "draw_path" &&
          !s.placingArrivalBuilding &&
          !s.nodeModal &&
          !s.edgeModal &&
          s.canSaveDraftPath &&
          !s.isSavingDraftPath &&
          !s.isSavingAnyPending
        ) {
          e.preventDefault();
          void s.handleSaveDraftPath();
          return;
        }
      }

      // Layout-independent Tool & Workspace shortcuts (work identically in Thai & English!)
      if (e.code === "KeyV") {
        e.preventDefault();
        s.handleToggleSelectOverride();
        return;
      }
      if (e.code === "KeyN") {
        e.preventDefault();
        s.handleModeChange("add_node");
        return;
      }
      if (e.code === "KeyL") {
        e.preventDefault();
        s.handleModeChange("connect_edge");
        return;
      }
      if (e.code === "KeyW") {
        e.preventDefault();
        setRouteOnlyMode((prev) =>
          resolveRouteOnlyNextState(prev, { activatingDrawWalkway: true })
        );
        s.handleModeChange("select");
        setIsDrawingWalkway(true);
        setDraftWalkwayPoints([]);
        return;
      }
      if (e.code === "KeyB") {
        e.preventDefault();
        setRouteOnlyMode((prev) =>
          resolveRouteOnlyNextState(prev, { activating3DPlacement: true })
        );
        setMapViewMode("3d");
        s.handleModeChange("customize_3d");
        setClickToPlace3D(true);
        setPlacingBuildingNodeId(null);
        setPanel3DCollapsed(false);
        setPanel3DForcedOpen(true);
        setInspectorTab("properties");
        setPlacePickerSearch("");
        setPlacePickerOpen(true);
        return;
      }
      if (e.code === "KeyP") {
        if (!s.routeOnlyMode && (s.selected3D || s.selectedElement)) {
          e.preventDefault();
          s.handleToggleVertexEdit();
        }
        return;
      }

      // Selected 3D Group micro-adjustments (respects lockedIds & group.locked!)
      if (
        s.selectedGroupId &&
        !s.editingGroupChildId &&
        !s.nodeModal &&
        !s.edgeModal &&
        !s.selectedGroup?.locked &&
        !s.lockedIds.has(s.selectedGroupId)
      ) {
        const stepM = e.shiftKey ? 2 : 0.5;
        if (e.code === "ArrowUp") {
          e.preventDefault();
          s.handleNudgeSelectedGroup(stepM, 0);
          return;
        }
        if (e.code === "ArrowDown") {
          e.preventDefault();
          s.handleNudgeSelectedGroup(-stepM, 0);
          return;
        }
        if (e.code === "ArrowLeft") {
          e.preventDefault();
          s.handleNudgeSelectedGroup(0, -stepM);
          return;
        }
        if (e.code === "ArrowRight") {
          e.preventDefault();
          s.handleNudgeSelectedGroup(0, stepM);
          return;
        }
        if (e.code === "BracketLeft") {
          e.preventDefault();
          s.handleRotateSelectedGroupBy(e.shiftKey ? -5 : -1);
          return;
        }
        if (e.code === "BracketRight") {
          e.preventDefault();
          s.handleRotateSelectedGroupBy(e.shiftKey ? 5 : 1);
          return;
        }
      }

      // Selected 3D block micro-adjustments (respects lockedIds!)
      if (
        s.selected3D &&
        !s.nodeModal &&
        !s.edgeModal &&
        !s.lockedIds.has(s.selected3D.id)
      ) {
        const stepM = e.shiftKey ? 2 : 0.5;
        if (e.code === "ArrowUp") {
          e.preventDefault();
          s.nudgeSelected3D(stepM, 0);
          return;
        }
        if (e.code === "ArrowDown") {
          e.preventDefault();
          s.nudgeSelected3D(-stepM, 0);
          return;
        }
        if (e.code === "ArrowLeft") {
          e.preventDefault();
          s.nudgeSelected3D(0, -stepM);
          return;
        }
        if (e.code === "ArrowRight") {
          e.preventDefault();
          s.nudgeSelected3D(0, stepM);
          return;
        }
        if (e.code === "BracketLeft") {
          e.preventDefault();
          const degStep = e.shiftKey ? 5 : 1;
          s.updateSelected3DField(
            { angle_deg: Number((s.selected3D.angle_deg - degStep).toFixed(1)) },
            undefined,
            true
          );
          return;
        }
        if (e.code === "BracketRight") {
          e.preventDefault();
          const degStep = e.shiftKey ? 5 : 1;
          s.updateSelected3DField(
            { angle_deg: Number((s.selected3D.angle_deg + degStep).toFixed(1)) },
            undefined,
            true
          );
          return;
        }
        if (e.code === "Equal" || e.code === "NumpadAdd") {
          e.preventDefault();
          s.updateSelected3DField(
            { height: Math.min(60, Math.round(s.selected3D.height + 1)) },
            undefined,
            true
          );
          return;
        }
        if (e.code === "Minus" || e.code === "NumpadSubtract") {
          e.preventDefault();
          s.updateSelected3DField(
            { height: Math.max(4, Math.round(s.selected3D.height - 1)) },
            undefined,
            true
          );
          return;
        }
      }

      if (e.code === "Delete" || e.code === "Backspace") {
        // Already strictly ignored when isTyping (target or document.activeElement is input/textarea/select/contentEditable)
        if (s.nodeModal && s.nodeModal.id !== null && !s.nodeModal.is_building) {
          e.preventDefault();
          const nodeId = s.nodeModal.id;
          const nodeName = s.nodeModal.name;
          setNodeModal(null);
          void s.requestDeleteTarget({
            type: "node",
            id: nodeId,
            label: `จุด #${nodeId} ${nodeName || "(จุดแยกทางเดิน)"}`,
          });
          return;
        }
        if (s.edgeModal) {
          e.preventDefault();
          const modalEdge = s.edgeModal;
          setEdgeModal(null);
          void s.requestDeleteTarget({
            type: "edge",
            id: modalEdge.id,
            label: `เส้นเชื่อม #${modalEdge.id} (จุด ${modalEdge.from_node} - ${modalEdge.to_node}, ${Math.round(
              modalEdge.distance_m
            )} ม.)`,
          });
          return;
        }
        if (!getSelectClickTargetPolicy(s.routeOnlyMode).allow3DDeleteShortcuts) {
          return;
        }
        if (s.selectedGroupId && !s.editingGroupChildId) {
          if (s.selectedGroup?.locked || s.lockedIds.has(s.selectedGroupId)) return;
          e.preventDefault();
          void s.handleDeleteSelectedGroup();
        } else if (s.selected3D) {
          if (s.lockedIds.has(s.selected3D.id)) return;
          e.preventDefault();
          s.handleDeleteSelected3D();
        } else if (s.selectedElement) {
          if (s.lockedIds.has(s.selectedElement.id)) return;
          e.preventDefault();
          s.handleDeleteSelectedElement();
        } else if (s.selectedWalkway) {
          e.preventDefault();
          s.handleDeleteSelectedWalkway();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const buildingCount = nodes.filter((n) => n.is_building).length;
  const closedEdgeCount = edges.filter((e) => !e.is_active).length;

  const modeHint: Record<AdminEditorMode, string> = {
    edit_roads: "แก้ถนนสีขาวขอบเทาเท่านั้น เส้นนำทางสีฟ้าจะไม่เปลี่ยน",
    select:
      "คลิกเลือกเพื่อแก้ไขได้ทุกวัตถุ (หมุด, เส้นเชื่อม, เส้นส้ม, อาคาร 3D, ต้นไม้, ลานจอดรถ, บ่อน้ำ) · ลากหมุดเพื่อย้าย · กด Delete เพื่อลบ · กด Esc เพื่อยกเลิก",
    add_node:
      "คลิกพื้นที่ว่างบนแผนที่เพื่อเพิ่มตึก/จุดแยกใหม่ หรือคลิกจุดเดิมเพื่อแก้ไขข้อมูล",
    place_node:
      "คลิกจุดเดิมเพื่อแก้ไขประเภทหรือสี · คลิกเส้นทางสีฟ้าเพื่อแทรกจุดและแบ่งเส้น · คลิกพื้นที่ว่างเพื่อเลือกประเภทจุดใหม่",
    connect_edge: selectedSourceNodeId
      ? `เลือกจุดเริ่มต้น #${selectedSourceNodeId} แล้ว — คลิกจุดที่ 2 เพื่อเชื่อมเส้นทาง (คำนวณระยะทาง PostGIS อัตโนมัติ)`
      : "คลิกจุดที่ 1 จากนั้นคลิกจุดที่ 2 เพื่อสร้างเส้นเชื่อมทางเดิน",
    draw_path:
      "คลิกต่อเนื่องตามแนวทางเดิน (หรือคลิกจุดตึกสีเขียวเพื่อเชื่อมต่อ) แล้วกด 'บันทึกเส้นทาง' ได้อิสระ",
    toggle_edge:
      "คลิกที่เส้นทางใดก็ได้เพื่อเปิดหน้าต่างแก้ไขคุณสมบัติเส้นทาง (เปิด/ปิดปรับปรุง, ระบุเหตุผล, ทางมีหลังคา, เดินทะลุอาคาร)",
    delete: "คลิกที่จุด (Node) หรือเส้นเชื่อม (Edge) ที่ต้องการลบออกจากแผนที่",
    customize_3d: clickToPlace3D
      ? "คลิกตำแหน่งใดก็ได้บนแผนที่ 3D เพื่อวางบล็อก 3D ใหม่ตรงจุดนั้น"
      : clickToMove3D
        ? "คลิกตำแหน่งใหม่บนแผนที่ 3D เพื่อย้ายบล็อกที่เลือกไปวางตรงจุดนั้น"
        : "คลิกเลือกบล็อก 3D แล้วลากจุดสีฟ้า (ย้าย), จุดสี่เหลี่ยมขอบข้าง (ยืด-หด), หรือจุดสีเขียว (หมุน) ได้อิสระบนแผนที่",
  };

  const modeLabel: Record<AdminEditorMode, string> = {
    edit_roads: "เส้นถนน",
    select: "เลือก / แก้ไข",
    add_node: "เพิ่ม/แก้ไขจุด",
    place_node: "วางจุด",
    draw_path: "วาดเส้นอิสระ",
    connect_edge: "เชื่อมเส้นทาง",
    toggle_edge: "เปิด/ปิดเส้นทาง",
    delete: "ลบจุด/เส้น",
    customize_3d: "โมเดล 3D",
  };

  const visibleSurveys = surveys.filter((s) => visibleSurveyIds.includes(s.id));
  const splittingTrack =
    splitTrackId !== null
      ? surveys.find((s) => s.id === splitTrackId) ?? null
      : null;

  // Memoized list of all 3D Groups, Buildings & Campus Elements for Adobe-style Layers Tab
  const studioLayers = useMemo<StudioLayerItem[]>(() => {
    const groupsById = new Map<string, Map3DGroup>();
    const groupChildren = new Map<string, StudioLayerItem[]>();
    for (const g of overrides3D.groups || []) {
      if (!g?.id) continue;
      groupsById.set(g.id, g);
      groupChildren.set(g.id, []);
    }

    const standaloneItems: StudioLayerItem[] = [];
    const seen = new Set<string>();

    for (const part of overrides3D.custom_parts || []) {
      seen.add(part.id);
      const linkedNode = part.linked_node_id
        ? dbBuildings.find((b) => b.id === part.linked_node_id)
        : null;
      const item: StudioLayerItem = {
        id: part.id,
        name:
          linkedNode?.name ||
          part.short_name ||
          part.name ||
          (part.is_blank ? "บล็อกเปล่า" : part.id),
        kind: "custom_building",
        subLabel: part.group_id
          ? `ฐาน ${part.base_height}ม. · สูง ${part.height}ม.`
          : part.is_wing
            ? "ปีกยื่น 3D"
            : part.is_blank
              ? "บล็อกเปล่า"
              : "บล็อก 3D สร้างเอง",
        color: part.color || "#0EA5E9",
        hidden: false,
        groupId: part.group_id,
      };
      if (part.group_id && groupChildren.has(part.group_id)) {
        groupChildren.get(part.group_id)!.push(item);
      } else {
        standaloneItems.push(item);
      }
    }

    for (const feat of dataset3D?.buildings?.features || []) {
      const p = feat.properties;
      if (!p?.id || seen.has(p.id)) continue;
      seen.add(p.id);
      const ov = overrides3D.overrides?.[p.id];
      const linkedId = ov?.linked_node_id ?? p.linked_node_id ?? null;
      const linkedNode = linkedId
        ? dbBuildings.find((b) => b.id === linkedId)
        : null;
      const gid = ov?.group_id;
      const item: StudioLayerItem = {
        id: p.id,
        name:
          linkedNode?.name ||
          ov?.short_name ||
          ov?.name ||
          p.short_name ||
          p.name ||
          p.id,
        kind: "building",
        subLabel: gid
          ? `ฐาน ${ov?.base_height ?? p.base_height ?? 0}ม. · สูง ${ov?.height ?? p.height ?? 12}ม.`
          : p.is_wing
            ? "ส่วนยื่นอาคาร"
            : (ov?.is_blank ?? p.is_blank)
              ? "บล็อกเปล่า"
              : "อาคาร 3D หลัก",
        color: ov?.color || p.color || "#94A3B8",
        hidden: Boolean(ov?.hidden),
        groupId: gid,
      };
      if (gid && groupChildren.has(gid) && !ov?.hidden) {
        groupChildren.get(gid)!.push(item);
      } else {
        standaloneItems.push(item);
      }
    }

    const hiddenElSet = new Set(overrides3D.hidden_element_ids || []);
    for (const el of overrides3D.custom_elements || []) {
      if (!el?.id || seen.has(el.id)) continue;
      seen.add(el.id);
      const pal = ELEMENT_PALETTE.find((x) => x.kind === el.kind);
      const item: StudioLayerItem = {
        id: el.id,
        name: el.name || pal?.label || el.kind,
        kind: "element",
        subLabel: pal?.label || el.kind,
        color: el.color || "#0F766E",
        hidden: hiddenElSet.has(el.id),
        groupId: el.group_id,
      };
      if (el.group_id && groupChildren.has(el.group_id)) {
        groupChildren.get(el.group_id)!.push(item);
      } else {
        standaloneItems.push(item);
      }
    }

    const groupItems: StudioLayerItem[] = [];
    for (const g of overrides3D.groups || []) {
      if (!g?.id) continue;
      const children = groupChildren.get(g.id) || [];
      const linkedNode = g.linked_node_id
        ? dbBuildings.find((b) => b.id === g.linked_node_id)
        : null;
      groupItems.push({
        id: g.id,
        name: linkedNode?.name || g.name || "กลุ่ม 3D",
        kind: "group",
        subLabel: `กลุ่ม ${children.length} ชิ้น${linkedNode ? " · เชื่อมอาคารแล้ว" : ""}`,
        color: children[0]?.color || "#0F766E",
        hidden: Boolean(g.hidden),
        memberCount: children.length,
        children,
      });
    }

    return [...groupItems, ...standaloneItems];
  }, [dataset3D, overrides3D, dbBuildings]);

  const handleToggleLayerHidden = useCallback(
    (layer: StudioLayerItem) => {
      if (layer.kind === "group") {
        handleToggleGroupHidden(layer.id);
        return;
      }
      pushUndoSnapshot();
      if (layer.kind === "element") {
        commitOverrides3D(
          (curr) => {
            const prevHidden = curr.hidden_element_ids || [];
            const exists = prevHidden.includes(layer.id);
            return {
              ...curr,
              hidden_element_ids: exists
                ? prevHidden.filter((id) => id !== layer.id)
                : [...prevHidden, layer.id],
            };
          },
          { markUnsaved: true }
        );
        return;
      }

      if (layer.kind === "building") {
        const baseFeat = dataset3D?.buildings?.features?.find(
          (f) => f.properties.id === layer.id
        );
        const bp = baseFeat?.properties;
        commitOverrides3D(
          (curr) => {
            const existing = curr.overrides?.[layer.id];
            const nextOv: Building3DOverride = existing
              ? { ...existing, hidden: !existing.hidden }
              : {
                id: layer.id,
                name: bp?.name || layer.name,
                short_name: bp?.short_name || layer.name,
                center_lat: bp?.center_lat ?? 17.1633,
                center_lng: bp?.center_lng ?? 104.1581,
                width_m: bp?.width_m ?? 24,
                depth_m: bp?.depth_m ?? 18,
                angle_deg: bp?.angle_deg ?? -24,
                height: bp?.height ?? 14,
                base_height: bp?.base_height ?? 0,
                color: bp?.color ?? "#94A3B8",
                linked_node_id: bp?.linked_node_id ?? null,
                hidden: true,
              };
            return {
              ...curr,
              overrides: {
                ...curr.overrides,
                [layer.id]: nextOv,
              },
            };
          },
          { markUnsaved: true }
        );
      }
    },
    [dataset3D, pushUndoSnapshot, commitOverrides3D, handleToggleGroupHidden]
  );

  const handleToggleLayerMultiSelect = useCallback(
    (layer: StudioLayerItem) => {
      const nextSet = commitMultiSelectedIds((prev) =>
        toggleMultiSelection(prev, layer.id, null)
      );
      if (nextSet.size >= 1) {
        setSelectedGroupId(null);
        setEditingGroupChildId(null);
      }
      if (nextSet.size >= 2) {
        selected3DRef.current = null;
        setSelected3D(null);
        setSelectedElementId(null);
        setSelectedWalkway(null);
        setEditVertices3D(false);
      }
    },
    [commitMultiSelectedIds]
  );

  const handleToggleLayerLock = useCallback(
    (id: string) => {
      const isGroup = (overrides3DRef.current.groups || []).some(
        (g) => g.id === id
      );
      if (isGroup) {
        handleToggleGroupLock(id);
      } else {
        toggleLockId(id);
      }
    },
    [handleToggleGroupLock, toggleLockId]
  );

  const handleSelectLayerItem = useCallback(
    (layer: StudioLayerItem, options?: { additive?: boolean }) => {
      if (options?.additive && !isReadOnly) {
        const activeSingleId =
          selectedGroupId && !editingGroupChildId
            ? selectedGroupId
            : selected3DRef.current?.id || selectedElementId || null;
        const nextSet = commitMultiSelectedIds((prev) =>
          toggleMultiSelection(prev, layer.id, activeSingleId)
        );
        setSelectedGroupId(null);
        setEditingGroupChildId(null);
        if (nextSet.size >= 2) {
          selected3DRef.current = null;
          setSelected3D(null);
          setSelectedElementId(null);
          setSelectedWalkway(null);
          setEditVertices3D(false);
        }
        return;
      }

      commitMultiSelectedIds(new Set());
      setSelectedWalkway(null);
      setEditVertices3D(false);
      setMode("customize_3d");
      setPanel3DCollapsed(false);
      setPanel3DForcedOpen(true);
      setInspectorTab("properties");

      if (layer.kind === "group") {
        selected3DRef.current = null;
        setSelected3D(null);
        setSelectedElementId(null);
        setSelectedGroupId(layer.id);
        setEditingGroupChildId(null);
        return;
      }

      // Clicking a child inside an expanded group folder enters Child Drill-Down directly!
      if (layer.groupId) {
        handleEnterChildDrillDown(
          layer.id,
          layer.kind === "element"
            ? "element"
            : layer.kind === "custom_building"
              ? "custom_part"
              : "override"
        );
        return;
      }

      setSelectedGroupId(null);
      setEditingGroupChildId(null);

      if (layer.kind === "element") {
        selected3DRef.current = null;
        setSelected3D(null);
        setSelectedElementId(layer.id);
        return;
      }

      setSelectedElementId(null);
      if (layer.kind === "custom_building") {
        const part = (overrides3D.custom_parts || []).find(
          (p) => p.id === layer.id
        );
        if (part) {
          setSelected3DIsCustom(true);
          setSelected3DIsWing(Boolean(part.is_wing));
          const nextSel: Building3DOverride = {
            id: part.id,
            name: part.name,
            short_name: part.short_name,
            center_lat: part.center_lat,
            center_lng: part.center_lng,
            width_m: part.width_m,
            depth_m: part.depth_m,
            angle_deg: part.angle_deg,
            height: part.height,
            base_height: part.base_height,
            color: part.color,
            opacity: normalizeBuildingOpacity(part.opacity),
            is_blank: Boolean(part.is_blank),
            linked_node_id: part.linked_node_id ?? null,
            polygon_ring: part.polygon_ring
              ? part.polygon_ring.map(([lng, lat]) => [lng, lat])
              : undefined,
            group_id: part.group_id,
          };
          selected3DRef.current = nextSel;
          setSelected3D(nextSel);
        }
        return;
      }

      const baseFeat = dataset3D?.buildings?.features?.find(
        (f) => f.properties.id === layer.id
      );
      if (baseFeat?.properties) {
        handleSelectBuilding3D(baseFeat.properties);
      }
    },
    [
      isReadOnly,
      selectedGroupId,
      editingGroupChildId,
      selectedElementId,
      overrides3D.custom_parts,
      dataset3D,
      handleSelectBuilding3D,
      handleEnterChildDrillDown,
    ]
  );

  if (!authChecked) {
    return (
      <div className="flex-1 min-h-0 h-full bg-[#F8FAFC] flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
      </div>
    );
  }

  const isDockedInspectorOpen =
    !isViewerMode &&
    mapViewMode === "3d" &&
    (mode === "customize_3d" ||
      panel3DForcedOpen ||
      selected3D !== null ||
      selectedElement !== null ||
      selectedGroupId !== null ||
      multiSelectedIds.size > 0) &&
    !panel3DCollapsed;

  return (
    <div className="relative flex-1 min-h-0 h-full w-full flex overflow-hidden bg-[#E6EDF4]">
      {/* ==================== LEFT / MAIN MAP WORKSPACE ==================== */}
      <div
        ref={mapWorkspaceRef}
        className="relative flex-1 min-w-0 h-full overflow-hidden"
      >
        {/* 100% Full-Viewport Map Canvas */}
        <div className="absolute inset-0">
          {mapViewMode === "3d" ? (
            <Admin3DMapEditor
              mapVersionKey={activeVersionId}
              roadStudio={roadStudio.active ? roadStudio : undefined}
              isSelectOverride={selectToggleActive}
              readOnly={isReadOnly}
              workspaceMode={workspaceMode}
              hideAllNodes={hideAllNodes}
              mapViewMode={mapViewMode}
              onChangeMapViewMode={next => {
                if (editingRoads && next !== "3d") handleModeChange("select");
                setMapViewMode(next);
              }}
              mode={effectiveMapMode}
              routeOnlyMode={routeOnlyMode}
              nodes={nodes}
              edges={edges}
              surveys={visibleSurveys}
              showSurveys={showSurveys}
              selectedSourceNodeId={selectedSourceNodeId}
              draftPathPoints={pausedPath ? undefined : draftPathPoints}
              overrides3D={overrides3D}
              selectedBuilding3DId={selected3D?.id ?? null}
              selected3D={selected3D}
              selectedGroupId={selectedGroupId}
              editingGroupChildId={editingGroupChildId}
              multiSelectedIds={multiSelectedIds}
              lockedIds={lockedIds}
              editVertices3D={editVertices3D}
              activeVertexRing={activeVertexRing}
              onLiveVertexRingChange={handleLiveVertexRingChange}
              selectedElement={selectedElement}
              onLiveTransformElement={(patch) => updateSelectedElement(patch)}
              onDoubleClickElement={() => {
                if (!editVertices3D) {
                  handleToggleVertexEdit();
                }
              }}
              isPlacingBlock3D={
                !selectToggleActive &&
                (clickToPlace3D || placingElementKind !== null || isPlacingDBBuilding)
              }
              linkedBuildingNodeIds={placed3DNodeIds}
              placingArrivalBuilding={selectToggleActive ? null : placingArrivalBuilding}
              onCancelPlacementArrival={() => setPlacingArrivalBuilding(null)}
              ghostBlockTemplate={
                placingElementKind === "tree"
                  ? {
                    tool: "tree",
                    width_m: 7,
                    depth_m: 7,
                    radius_m: 3.5,
                    angle_deg: 0,
                    height: 6,
                    base_height: 1.5,
                    color: "#22c55e",
                    outline_color: "#15803d",
                  }
                  : placingElementKind === "walkway"
                    ? {
                      tool: "walkway",
                      width_m: 20,
                      depth_m: 4,
                      angle_deg: -24,
                      height: 6.5,
                      base_height: 3.5,
                      color: "#e0f2fe",
                      outline_color: "#38bdf8",
                    }
                    : placingElementKind === "parking"
                      ? {
                        tool: "parking",
                        width_m: 24,
                        depth_m: 14,
                        angle_deg: -24,
                        height: 0,
                        base_height: 0,
                        color: "#64748b",
                        outline_color: "#334155",
                        fill_opacity: 0.5,
                      }
                      : placingElementKind === "green"
                        ? {
                          tool: "green",
                          width_m: 20,
                          depth_m: 20,
                          angle_deg: -24,
                          height: 0,
                          base_height: 0,
                          color: "#4ade80",
                          outline_color: "#16a34a",
                          fill_opacity: 0.5,
                        }
                        : placingElementKind === "water"
                          ? {
                            tool: "water",
                            width_m: 22,
                            depth_m: 16,
                            angle_deg: -24,
                            height: 0,
                            base_height: 0,
                            color: "#0284c7",
                            outline_color: "#0369a1",
                            fill_opacity: 0.45,
                          }
                          : placingElementKind === "label"
                            ? {
                              tool: "label",
                              width_m: 6,
                              depth_m: 6,
                              radius_m: 3,
                              angle_deg: 0,
                              height: 0,
                              base_height: 0,
                              color: "#64748b",
                              outline_color: "#334155",
                              fill_opacity: 0.35,
                            }
                            : {
                              tool: "block3d",
                              width_m: 24,
                              depth_m: 16,
                              angle_deg: selected3D?.angle_deg ?? -24,
                              height: placingBuilding
                                ? inferHeightFromBuilding(placingBuilding, 14)
                                : 12,
                              base_height: 0,
                              color: "#38bdf8",
                              outline_color: "#0284c7",
                            }
              }
              onCancelPlacement3D={() => {
                clearAllPlacementTools();
                setMode("select");
              }}
              showSatelliteUnderlay={showSatelliteUnderlay}
              buildingOpacity={buildingOpacity}
              focusTarget={mapFocusTarget}
              onSelectBuilding3D={(b, opts) => {
                if (opts?.shiftKey) {
                  handleSelectBuilding3D(b, { shiftKey: true });
                  return;
                }
                setSelectedElementId(null);
                setSelectedWalkway(null);
                setEditVertices3D(false);
                if (!shouldPreserveUnderlyingPanelOn3DSelect(selectToggleActive, mode)) {
                  setMode("customize_3d");
                } else {
                  setPanel3DForcedOpen(true);
                }
                setPanel3DCollapsed(false);
                setInspectorTab("properties");
                handleSelectBuilding3D(b);
              }}
              onDoubleClickGroupMember={(b) => {
                setSelectedElementId(null);
                setSelectedWalkway(null);
                setEditVertices3D(false);
                if (!shouldPreserveUnderlyingPanelOn3DSelect(selectToggleActive, mode)) {
                  setMode("customize_3d");
                }
                setPanel3DCollapsed(false);
                setPanel3DForcedOpen(true);
                setInspectorTab("properties");
                handleSelectBuilding3D(b, { forceChildDrillDown: true });
              }}
              onSelectElement={(elId, opts) => {
                const elObj = (overrides3DRef.current.custom_elements || []).find(
                  (e) => e.id === elId
                );
                const elGroup = elObj?.group_id
                  ? (overrides3DRef.current.groups || []).find(
                      (g) => g.id === elObj.group_id
                    ) ?? null
                  : null;
                if (opts?.shiftKey) {
                  if (isReadOnly) {
                    showToast(
                      "error",
                      "โหมดดูอย่างเดียว (LIVE) — กรุณากด 'แก้ไขแมพจริง' หรือสลับเป็นฉบับร่างก่อนเลือกหลายชิ้นเพื่อรวมกลุ่ม"
                    );
                    return;
                  }
                  const targetId = elGroup ? elGroup.id : elId;
                  const activeSingleId =
                    selectedGroupId && !editingGroupChildId
                      ? selectedGroupId
                      : selected3DRef.current?.id || selectedElementId || null;
                  const nextSet = commitMultiSelectedIds((prev) =>
                    toggleMultiSelection(prev, targetId, activeSingleId)
                  );
                  setSelectedGroupId(null);
                  setEditingGroupChildId(null);
                  if (nextSet.size >= 2) {
                    selected3DRef.current = null;
                    setSelected3D(null);
                    setSelectedElementId(null);
                    setSelectedWalkway(null);
                    setEditVertices3D(false);
                    setInspectorTab("properties");
                  }
                  setPanel3DCollapsed(false);
                  setPanel3DForcedOpen(true);
                  return;
                }
                if (elGroup) {
                  commitMultiSelectedIds(new Set());
                  selected3DRef.current = null;
                  setSelected3D(null);
                  setSelectedElementId(null);
                  setSelectedWalkway(null);
                  setEditVertices3D(false);
                  setSelectedGroupId(elGroup.id);
                  setEditingGroupChildId(null);
                  if (!shouldPreserveUnderlyingPanelOn3DSelect(selectToggleActive, mode)) {
                    setMode("customize_3d");
                  } else {
                    setPanel3DForcedOpen(true);
                  }
                  setPanel3DCollapsed(false);
                  setInspectorTab("properties");
                  return;
                }
                commitMultiSelectedIds(new Set());
                setSelectedGroupId(null);
                setEditingGroupChildId(null);
                selected3DRef.current = null;
                setSelected3D(null);
                setSelectedWalkway(null);
                setEditVertices3D(false);
                if (!shouldPreserveUnderlyingPanelOn3DSelect(selectToggleActive, mode)) {
                  setMode("customize_3d");
                } else {
                  setPanel3DForcedOpen(true);
                }
                setSelectedElementId(elId);
                setPanel3DCollapsed(false);
                setInspectorTab("properties");
              }}
              onSelectBaseElement={handleSelectBaseElement}
              onDeselectAll={handleDeselectAll}
              onBeginTransform3D={pushUndoSnapshot}
              onLiveTransform3D={(patch) => updateSelected3DField(patch)}
              onLiveTransformGroup={(nextPayload) =>
                commitOverrides3D(nextPayload, { markUnsaved: true })
              }
              onMapCenterChange={(lat, lng) => setMapViewportCenter([lat, lng])}
              onMapClick={handleMapClick}
              onNodeClick={handleNodeClick}
              onDragNodeEnd={handleDragNodeEnd}
              onEdgeClick={handleEdgeClick}
              onSplitEdgeClick={handleSplitEdgeAtPoint}
              onPlaceNodeEmptyClick={handlePlaceNodeEmptyClick}
              selectedWalkway={selectedWalkway}
              onSelectWalkway={(wl) => {
                setSelected3D(null);
                setSelectedElementId(null);
                setEditVertices3D(false);
                setSelectedWalkway(wl);
              }}
              onLiveWalkwayCoordsChange={(coords) => {
                if (!selectedWalkway) return;
                upsertWalkwayLine({ ...selectedWalkway, coordinates: coords });
              }}
              isDrawingWalkway={!selectToggleActive && isDrawingWalkway}
              draftWalkwayPoints={draftWalkwayPoints}
              pausedDraftWalkwayPoints={
                selectToggleActive && isDrawingWalkway ? draftWalkwayPoints : undefined
              }
              onWalkwayDrawClick={(lat, lng) => {
                setDraftWalkwayPoints((prev) => [
                  ...prev,
                  [Number(lng.toFixed(6)), Number(lat.toFixed(6))],
                ]);
              }}
              splitTrackId={selectToggleActive ? null : splitTrackId}
              onSplitTrackClick={handleSplitSurveyTrack}
              onRefresh={loadAllMapData}
              isRefreshing={isLoadingData}
            />
          ) : (
            <AdminMapEditor
              workspaceMode={workspaceMode}
              hideAllNodes={hideAllNodes}
              mapViewMode={mapViewMode}
              onChangeMapViewMode={setMapViewMode}
              mode={effectiveMapMode}
              nodes={nodes}
              edges={edges}
              surveys={visibleSurveys}
              showSurveys={showSurveys}
              selectedSourceNodeId={selectedSourceNodeId}
              draftPathPoints={pausedPath ? undefined : draftPathPoints}
              onMapClick={handleMapClick}
              onNodeClick={handleNodeClick}
              onEdgeClick={handleEdgeClick}
              onSplitEdgeClick={handleSplitEdgeAtPoint}
              onPlaceNodeEmptyClick={handlePlaceNodeEmptyClick}
              splitTrackId={selectToggleActive ? null : splitTrackId}
              onSplitTrackClick={handleSplitSurveyTrack}
              onRefresh={loadAllMapData}
              isRefreshing={isLoadingData}
            />
          )}
        </div>

        {/* Single-Point Placement Tool: Empty-Space Node-Type Picker Popover */}
        {!isReadOnly && effectiveMapMode === "place_node" && placeNodePopover && (() => {
          const rect = mapWorkspaceRef.current?.getBoundingClientRect();
          const maxW = rect?.width ?? 960;
          const maxH = rect?.height ?? 640;
          const popoverW = 248;
          const popoverH = 296;
          const clampedLeft = Math.max(
            12,
            Math.min(placeNodePopover.x + 12, maxW - popoverW - 12)
          );
          const clampedTop = Math.max(
            76,
            Math.min(placeNodePopover.y + 12, maxH - popoverH - 12)
          );
          return (
            <>
              <div
                aria-hidden="true"
                onClick={() => setPlaceNodePopover(null)}
                className="absolute inset-0 z-[440]"
              />
              <div
                role="dialog"
                aria-label="เลือกประเภทจุดที่ต้องการวาง"
                style={{ left: clampedLeft, top: clampedTop, width: popoverW }}
                className="absolute z-[445] rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-xl overflow-hidden"
              >
                <div className="px-3 py-2 border-b border-slate-100 bg-sky-50/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <MapPinPlus className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    <span className="text-xs font-bold text-slate-800 truncate">
                      เลือกประเภทจุดใหม่
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPlaceNodePopover(null)}
                    aria-label="ปิดตัวเลือกประเภทจุด"
                    className="w-6 h-6 rounded-lg hover:bg-slate-200/70 text-slate-500 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="p-1.5 space-y-1">
                  {SINGLE_NODE_TYPE_OPTIONS.map((opt) => {
                    const IconComp = opt.icon;
                    return (
                      <button
                        key={opt.nodeType}
                        type="button"
                        disabled={isPlacingSingleNode}
                        onClick={() => void handleCreateSingleNode(opt.nodeType)}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 text-left flex items-center gap-2.5 transition-colors cursor-pointer"
                      >
                        <span
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs"
                          style={{ backgroundColor: opt.dotColor }}
                        >
                          <IconComp className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="block text-xs font-bold text-[#0F172A] leading-tight">
                            {opt.label}
                          </span>
                          <span className="block text-[11px] text-slate-500 leading-snug truncate">
                            {opt.description}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          );
        })()}

        {/* Unified 3-Mode Floating Top Bar + Contextual Sub-bar */}
        <div className="absolute top-3 left-3 right-3 z-[450] pointer-events-none flex flex-col gap-1.5">
          <MapEditorToolbar
            workspaceMode={workspaceMode}
            onRequestWorkspaceModeChange={handleRequestWorkspaceModeChange}
            hideAllNodes={hideAllNodes}
            onToggleHideAllNodes={handleToggleHideAllNodes}
            hasPausedUnsavedEdits={hasPausedUnsavedEdits}
            versions={versions}
            activeVersion={activeVersion}
            activeVersionId={activeVersionId}
            isReadOnly={isReadOnly}
            isVersionBusy={isVersionBusy}
            graphHealthIssueCount={graphHealthIssueCount}
            hasUnsaved3D={hasUnsaved3D}
            isSaving3D={isSaving3D}
            hasAnyPendingSave={hasAnyPendingSave}
            isSavingAnyPending={isSavingAnyPending}
            onSwitchVersion={(id) => void handleSwitchVersion(id)}
            onOpenCloneModal={() => void handleOpenCloneModal()}
            onOpenEditVersionModal={() => {
              if (!activeVersion) return;
              setEditVersionModal({
                id: activeVersion.id,
                name: activeVersion.name,
                description: activeVersion.description || "",
                is_live: activeVersion.is_live,
              });
            }}
            onOpenGraphHealth={() => setGraphHealthOpen(true)}
            onPublishVersion={(v) => void handlePublishVersion(v)}
            onSaveAllPending={() => void handleSaveAllPending()}
            onRevert3D={handleRevert3DToLastSaved}
            mode={mode}
            selectToggleActive={selectToggleActive}
            onToggleSelectOverride={handleToggleSelectOverride}
            onClearSelectOverride={handleClearSelectOverride}
            onExitToolPanel={handleExitToolPanel}
            routeOnlyMode={routeOnlyMode}
            onToggleRouteOnlyMode={handleToggleRouteOnlyMode}
            isDrawingWalkway={isDrawingWalkway}
            isPlacingDBBuilding={isPlacingDBBuilding}
            clickToPlace3D={clickToPlace3D}
            placingElementKind={placingElementKind}
            placingArrivalBuilding={placingArrivalBuilding}
            panel3DCollapsed={panel3DCollapsed}
            onModeChange={handleModeChange}
            roadStudio={roadStudio}
            canOpenRoads={canOpenRoads}
            roadsDirty={!!roadStatus?.roadsDirty}
            otherEditsPending={!!roadStatus?.otherDirty}
            onTogglePlaceDBBuilding={() => {
              if (isPlacingDBBuilding) {
                setIsPlacingDBBuilding(false);
                setPlaceBuildingModalCoord(null);
                setMode("select");
                return;
              }
              setRouteOnlyMode((prev) =>
                resolveRouteOnlyNextState(prev, {
                  activatingPlaceDBBuilding: true,
                })
              );
              clearAllGraphTools();
              clearAllPlacementTools();
              setMapViewMode("3d");
              setShowSurveys(false);
              setMode("customize_3d");
              setIsPlacingDBBuilding(true);
            }}
            onToggleDrawCoveredWalkway={handleToggleDrawCoveredWalkway}
            onActivateFreeformBlock3D={() =>
              activate3DPlacementTool({
                type: "block3d",
                buildingNodeId: null,
                openPicker: false,
              })
            }
            onToggle3DPanel={() => {
              setPanel3DCollapsed((prev) => {
                const next = !prev;
                if (!next) setPanel3DForcedOpen(true);
                return next;
              });
            }}
            onCancelPlacingArrival={() => setPlacingArrivalBuilding(null)}
            multiSelectedCount={multiSelectedIds.size}
            selectedGroupId={selectedGroupId}
            selectedGroupName={selectedGroup?.name || activeChildParentGroup?.name || null}
            editingGroupChild={Boolean(editingGroupChildId)}
            onGroupSelected={handleGroupSelected}
            onUngroupSelected={handleUngroupSelected}
            onReturnToParentGroup={handleReturnToParentGroup}
            nodes={nodes}
            draftPathPointsCount={draftPathPoints.length}
            canSaveDraftPath={canSaveDraftPath}
            isSingleNewDraftPoint={isSingleNewDraftPoint}
            isSavingDraftPath={isSavingDraftPath}
            selectedSourceNodeId={selectedSourceNodeId}
            edgeInstruction={edgeInstruction}
            edgeWheelchair={edgeWheelchair}
            edgeCovered={edgeCovered}
            edgeIndoor={edgeIndoor}
            draftPathArrivalBuildingId={draftPathArrivalBuildingId}
            onEdgeInstructionChange={setEdgeInstruction}
            onEdgeWheelchairChange={setEdgeWheelchair}
            onEdgeCoveredChange={setEdgeCovered}
            onEdgeIndoorChange={setEdgeIndoor}
            onDraftPathArrivalBuildingIdChange={setDraftPathArrivalBuildingId}
            onUndoDraftPoint={() =>
              setDraftPathPoints((prev) => prev.slice(0, -1))
            }
            onClearDraftPoints={() => setDraftPathPoints([])}
            onSaveDraftPath={() => void handleSaveDraftPath()}
            showSurveys={showSurveys}
            surveyCount={surveys.length}
            onToggleSurveys={() => setShowSurveys((prev) => !prev)}
            canUndo={activeRoadEditing ? canUndoRoad :
              (effectiveMapMode === "draw_path" && !pausedPath && draftPathPoints.length > 0) ||
              undoStack.length > 0 ||
              mapUndoStack.length > 0
            }
            isUndoingMap={isUndoingMap}
            canRedo={activeRoadEditing ? canRedoRoad : redoStack.length > 0}
            onUndo={undoStudioAction}
            onRedo={redoStudioAction}
            shortcutsHelpOpen={shortcutsHelpOpen}
            onToggleShortcutsHelp={() =>
              setShortcutsHelpOpen((prev) => !prev)
            }
            modeInfoOpen={modeInfoOpen}
            onToggleModeInfo={() => setModeInfoOpen((prev) => !prev)}
            sidebarHidden={sidebarHidden}
            onToggleFullscreen={handleToggleFullscreen}
            topBarRef={topBarRef}
            canScrollTopLeft={canScrollTopLeft}
            canScrollTopRight={canScrollTopRight}
            onTopBarScroll={updateTopBarScrollState}
            onScrollTopBarBy={scrollTopBarBy}
          />

            {/* Active Live-Editing Warning Banner (only when explicitly editing LIVE in Edit Mode) */}
            {isLiveEditing && activeVersion && (
              <div
                role="status"
                className="pointer-events-auto self-start bg-white/95 backdrop-blur-md border border-amber-300/90 shadow-sm rounded-lg py-1.5 px-3 inline-flex items-center gap-2.5 text-xs"
              >
                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                <span className="font-medium text-slate-800">
                  กำลังแก้ไขแมพใช้งานจริง (LIVE)
                </span>
                <span className="w-px h-3.5 bg-slate-200" />
                <button
                  type="button"
                  onClick={() => {
                    setLiveEditUnlocked(false);
                    setWorkspaceMode("viewer");
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  ล็อกกลับ (ผู้ชม)
                </button>
              </div>
            )}

            {/* Optimistic Lock Conflict Banner (409 Conflict when another admin saved newer 3D changes) */}
            {map3DConflictMessage && (
              <div
                role="alert"
                className="pointer-events-auto self-start max-w-xl bg-white/98 border border-rose-300 shadow-md rounded-xl py-2 px-3 inline-flex flex-wrap items-center gap-2.5 text-xs text-slate-800"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="font-medium leading-snug">
                  {map3DConflictMessage}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (activeVersionId) {
                      void loadVersionData(activeVersionId);
                    }
                  }}
                  className="h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                >
                  <span>โหลดข้อมูลล่าสุด</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMap3DConflictMessage(null)}
                  aria-label="ปิดการแจ้งเตือน"
                  className="w-6 h-6 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Mode Usage Info Popover */}
            {modeInfoOpen && (
              <div className="pointer-events-auto self-center max-w-md bg-white/98 backdrop-blur border border-slate-200 shadow-xl rounded-2xl p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#0F172A]">
                    {modeLabel[mode]}
                  </span>
                  <button
                    type="button"
                    onClick={() => setModeInfoOpen(false)}
                    aria-label="ปิด"
                    className="w-6 h-6 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-slate-600 leading-relaxed">{modeHint[mode]}</p>
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-500">
                  <span>{nodes.length} จุด ({buildingCount} ตึก)</span>
                  <span>•</span>
                  <span>{edges.length} เส้น ({closedEdgeCount} ปิด)</span>
                  <span>•</span>
                  <span>{surveys.length} รอยเดิน</span>
                </div>
              </div>
            )}

            {/* Placement Mode Active Banner */}
            {!selectToggleActive &&
              (mode === "customize_3d" || mode === "select") &&
              (clickToPlace3D || placingElementKind) && (
                <div className="pointer-events-auto self-center bg-sky-600 text-white shadow-lg rounded-xl px-3.5 py-2 flex flex-wrap items-center gap-2.5 text-xs font-bold">
                  <Box className="w-4 h-4 shrink-0" />
                  <span>
                    {placingElementKind
                      ? `คลิกวาง "${ELEMENT_PALETTE.find((p) => p.kind === placingElementKind)?.label || placingElementKind}" บนแผนที่`
                      : placingBuilding
                        ? `คลิกวางบล็อก 3D "${placingBuilding.name}" บนแผนที่`
                        : "คลิกวางบล็อก 3D บนแผนที่"}
                  </span>
                  {(!clickToPlace3D || placingBuildingNodeId === null) && (
                    <button
                      type="button"
                      onClick={() => setContinuousPlaceMode((prev) => !prev)}
                      title="วางต่อเนื่องโดยไม่ต้องกดเครื่องมือใหม่ทุกครั้ง (หรือกด Shift ค้างไว้ขณะคลิก)"
                      className={`px-2 py-0.5 rounded-lg text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer ${continuousPlaceMode
                        ? "bg-white text-sky-700 shadow-xs"
                        : "bg-white/15 hover:bg-white/25 text-white"
                        }`}
                    >
                      <Repeat className="w-3 h-3 shrink-0" />
                      <span>{continuousPlaceMode ? "วางต่อเนื่อง: เปิด" : "วางต่อเนื่อง"}</span>
                    </button>
                  )}
                  <span className="hidden sm:inline text-[11px] font-medium text-sky-100">
                    (Shift ค้าง / คลิกขวาหรือ Esc ยกเลิก)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      clearAllPlacementTools();
                      setMode("select");
                    }}
                    className="px-2 py-0.5 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                </div>
              )}

            {/* Split Track Mode Active Banner */}
            {splittingTrack && (
              <div className="pointer-events-auto self-center bg-sky-600 text-white shadow-lg rounded-xl px-3.5 py-2 flex items-center gap-2.5 text-xs font-bold">
                <Scissors className="w-4 h-4 shrink-0" />
                <span>
                  โหมดตัดแบ่ง: คลิกจุดกลางเส้น &ldquo;{splittingTrack.name}&rdquo; บนแผนที่เพื่อแบ่งเป็น 2 ท่อน
                </span>
                <button
                  type="button"
                  onClick={() => setSplitTrackId(null)}
                  className="px-2 py-0.5 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] cursor-pointer"
                >
                  ยกเลิก
                </button>
              </div>
            )}

        </div>

        {/* Re-open button when 3D Studio panel is closed (Edit Mode only) */}
        {!isViewerMode &&
          mapViewMode === "3d" &&
          (mode === "select" || mode === "customize_3d") &&
          !(
            (mode === "customize_3d" ||
              panel3DForcedOpen ||
              selected3D !== null ||
              selectedElement !== null) &&
            !panel3DCollapsed
          ) && (
            <button
              type="button"
              onClick={() => {
                setPanel3DCollapsed(false);
                setPanel3DForcedOpen(true);
              }}
              className="absolute bottom-4 right-3 z-[430] h-10 px-3.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold shadow-lg inline-flex items-center gap-2 cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>เปิดแผง 3D Studio{hasUnsaved3D ? " *" : ""}</span>
            </button>
          )}

      </div>{/* End Left/Main Map Canvas Flex Child */}

      {/* ==================== ADOBE-STYLE VERTICAL TOOL RAIL (Edit Mode only) ==================== */}
      {!isViewerMode && (
      <div className="w-12 shrink-0 h-full bg-white border-l border-slate-200 flex flex-col items-center py-2.5 gap-1.5 z-[430] shadow-xs overflow-y-auto no-scrollbar">
        <button
          type="button"
          onClick={() => {
            if (mapViewMode !== "3d") {
              setMapViewMode("3d");
              setPanel3DCollapsed(false);
              setPanel3DForcedOpen(true);
              return;
            }
            if (isDockedInspectorOpen) {
              setPanel3DCollapsed(true);
              setPanel3DForcedOpen(false);
            } else {
              setPanel3DCollapsed(false);
              setPanel3DForcedOpen(true);
            }
          }}
          title={
            isDockedInspectorOpen
              ? "พับแผง Inspector (Tab)"
              : "เปิดแผง 3D Studio Inspector (Tab)"
          }
          aria-label="ซ่อนหรือแสดงแผง 3D Studio"
          className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${isDockedInspectorOpen
            ? "bg-[#0F766E] border-[#0F766E] text-white shadow-xs"
            : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-teal-50 hover:text-[#0F766E]"
            }`}
        >
          {isDockedInspectorOpen ? (
            <PanelRightClose className="w-4 h-4" />
          ) : (
            <PanelRightOpen className="w-4 h-4" />
          )}
        </button>

        <div className="w-6 h-px bg-slate-200 my-0.5 shrink-0" />

        {/* Add 3D Block (B) */}
        <button
          type="button"
          disabled={isReadOnly}
          onClick={handleActivateBlock3DPicker}
          title={
            isReadOnly
              ? "โหมดดูอย่างเดียว (LIVE) — กรุณาสร้างฉบับร่างเพื่อแก้ไข"
              : "เพิ่มบล็อกอาคาร 3D (B)"
          }
          aria-label="เพิ่มบล็อกอาคาร 3D"
          className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${clickToPlace3D || placePickerOpen
            ? "bg-sky-600 border-sky-700 text-white shadow-xs"
            : "bg-teal-50 border-teal-200 text-[#0F766E] hover:bg-teal-100"
            }`}
        >
          <Box className="w-4 h-4" />
        </button>

        <button type="button" title="วาดถนน" aria-label="วาดถนน"
          aria-pressed={roadStudio.active} disabled={!canOpenRoads}
          onClick={() => roadStudio.active ? roadStudio.open(null, null) : openRoads(undefined, true)}
          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${roadStudio.active
            ? "bg-blue-600 border-blue-700 text-white"
            : "bg-white border-slate-200 text-blue-700 hover:bg-blue-50"}`}>
          <Road className="w-4 h-4" />
        </button>

        {/* Campus Element Creation Tools */}
        {ELEMENT_PALETTE.map((item) => {
          const Icon = item.icon;
          const active = placingElementKind === item.kind;
          return (
            <button
              key={`rail-${item.kind}`}
              type="button"
              disabled={isReadOnly}
              onClick={() => handleActivatePlacementElement(item.kind)}
              title={
                isReadOnly
                  ? "โหมดดูอย่างเดียว (LIVE) — กรุณาสร้างฉบับร่างเพื่อแก้ไข"
                  : `เพิ่ม${item.label}`
              }
              aria-label={`เพิ่ม${item.label}`}
              className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${active
                ? "bg-sky-600 border-sky-700 text-white shadow-xs"
                : "bg-white border-slate-200 hover:bg-slate-50"
                }`}
            >
              <Icon
                className={`w-4 h-4 ${active ? "text-white" : item.accent}`}
              />
            </button>
          );
        })}

        <div className="w-6 h-px bg-slate-200 my-0.5 shrink-0" />

        {/* Polygon Vertex Editor (P) */}
        <button
          type="button"
          onClick={handleToggleVertexEdit}
          disabled={
            isReadOnly ||
            (!selected3D &&
              !(
                selectedElement &&
                ["parking", "green", "water", "walkway", "tree"].includes(
                  selectedElement.kind
                )
              ))
          }
          title={
            isReadOnly
              ? "โหมดดูอย่างเดียว (LIVE) — กรุณาสร้างฉบับร่างเพื่อแก้ไข"
              : "ดัดจุดมุมรูปทรง Polygon (P)"
          }
          aria-label="ดัดจุดมุม Polygon"
          className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${editVertices3D
            ? "bg-sky-600 border-sky-700 text-white shadow-xs"
            : "bg-white border-slate-200 text-slate-700 hover:bg-sky-50 hover:text-sky-700"
            }`}
        >
          <Pentagon className="w-4 h-4" />
        </button>

        {/* Quick Satellite Toggle (S) */}
        <button
          type="button"
          onClick={() =>
            setShowSatelliteUnderlay((prev) => {
              const next = !prev;
              if (next && buildingOpacity > 0.75) setBuildingOpacity(0.55);
              else if (!next && buildingOpacity < 0.75) setBuildingOpacity(0.92);
              return next;
            })
          }
          title="เปิด/ปิด ภาพถ่ายดาวเทียม (S)"
          aria-label="เปิดหรือปิดภาพถ่ายดาวเทียม"
          className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${showSatelliteUnderlay
            ? "bg-[#0F766E] border-[#0F766E] text-white shadow-xs"
            : "bg-white border-slate-200 text-slate-600 hover:bg-teal-50 hover:text-[#0F766E]"
            }`}
        >
          <Globe className="w-4 h-4" />
        </button>
      </div>
      )}

      {/* ==================== ADOBE-STYLE DOCKED RIGHT INSPECTOR PANEL (Resizable + Collapsible via Tab) ==================== */}
      {isDockedInspectorOpen && (
        <aside
          style={{ width: inspectorWidth }}
          className="relative shrink-0 h-full max-w-[85vw] bg-white border-l border-slate-200 shadow-xl flex flex-col overflow-hidden z-[430]"
        >
          {/* Resizable Left Edge Drag Handle */}
          <div
            onPointerDown={startResizeInspector}
            title="ลากขอบซ้ายเพื่อปรับความกว้างแผง"
            className="hidden md:block absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#0F766E]/40 active:bg-[#0F766E]/70 z-30 transition-colors"
          />

          {/* Compact Adobe Studio Header (Undo/Redo lives strictly on the main Top Bar) */}
          <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/90 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Box className="w-4 h-4 text-[#0F766E] shrink-0" />
              <h2 className="font-heading text-sm font-bold text-[#0F172A] truncate">
                3D Studio{hasUnsaved3D ? " *" : ""}
              </h2>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setPanel3DCollapsed(true);
                  setPanel3DForcedOpen(false);
                }}
                title="พับแผง Inspector (Tab)"
                aria-label="พับแผง 3D Studio"
                className="w-8 h-8 rounded-lg hover:bg-slate-200/70 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <PanelRightClose className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 3-Tab Adobe Segmented Navigation: Properties | Layers | Scene */}
          <div className="px-2.5 py-2 border-b border-slate-200 bg-slate-50/60 shrink-0">
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-slate-200/70">
              <button
                type="button"
                onClick={() => setInspectorTab("properties")}
                className={`h-8 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 transition-all cursor-pointer ${inspectorTab === "properties"
                  ? "bg-white text-[#0F766E] shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
                  }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>คุณสมบัติ</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab("layers")}
                className={`h-8 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 transition-all cursor-pointer ${inspectorTab === "layers"
                  ? "bg-white text-[#0F766E] shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
                  }`}
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span>เลเยอร์ ({studioLayers.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab("scene")}
                className={`h-8 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 transition-all cursor-pointer ${inspectorTab === "scene"
                  ? "bg-white text-[#0F766E] shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
                  }`}
              >
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span>ฉาก</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
            {/* TAB: SCENE (Satellite Underlay, Building Opacity, Auto-save) */}
            {inspectorTab === "scene" && (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-800">
                        ภาพถ่ายดาวเทียมอ้างอิง (S)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        ซ้อนภาพดาวเทียมใต้โมเดล 3D เพื่อเทียบตำแหน่งจริง
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setShowSatelliteUnderlay((prev) => {
                          const next = !prev;
                          if (next && buildingOpacity > 0.75) {
                            setBuildingOpacity(0.55);
                          } else if (!next && buildingOpacity < 0.75) {
                            setBuildingOpacity(0.92);
                          }
                          return next;
                        })
                      }
                      className={`min-h-[34px] px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${showSatelliteUnderlay
                        ? "bg-[#0F766E] border-[#0F766E] text-white"
                        : "bg-white border-slate-200 text-slate-700 hover:bg-teal-50"
                        }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>{showSatelliteUnderlay ? "เปิดอยู่" : "ปิดอยู่"}</span>
                    </button>
                  </div>

                  <div className="space-y-1.5 pt-1 border-t border-slate-200/70">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                      <span>ความทึบแสงอาคาร 3D</span>
                      <span className="tabular-nums font-bold text-slate-800">
                        {Math.round(buildingOpacity * 100)}%
                      </span>
                    </div>

                    <input
                      type="range"
                      min={20}
                      max={100}
                      step={5}
                      value={Math.round(buildingOpacity * 100)}
                      onChange={(e) =>
                        setBuildingOpacity(Number(e.target.value) / 100)
                      }
                      className="w-full accent-[#0F766E] cursor-pointer"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[11px] text-slate-600 space-y-1.5">
                  <p className="font-bold text-slate-700">คีย์ลัดมุมมอง (รองรับแป้นพิมพ์ไทย/อังกฤษ)</p>
                  <p>• กด <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">Tab</kbd> ซ่อน/แสดงแผงนี้</p>
                  <p>• กด <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">S</kbd> สลับดาวเทียม · <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">Q / E</kbd> หมุนกล้อง</p>
                  <p>• กด <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">Ctrl + G</kbd> รวมกลุ่ม · <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">Ctrl + Shift + G</kbd> แยกกลุ่ม</p>
                  <p>• กด <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">Ctrl + S</kbd> บันทึกทันที · <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">?</kbd> ดูคีย์ลัดทั้งหมด</p>
                </div>
              </div>
            )}

            {/* TAB: LAYERS (Isolated React.memo List with Group Folders, Multi-Select, Visibility & Lock Controls) */}
            {inspectorTab === "layers" && (
              <StudioLayersTab
                roadLayers={<RoadLayers studio={roadStudio} disabled={!canOpenRoads || routeOnlyMode}
                  search={layerSearch} select={openRoads} toggle={id => {
                    if (!roadStudio.active) {
                      openRoads(undefined, true);
                      roadStudio.open("remove");
                      setInspectorTab("layers");
                    }
                    roadStudio.toggle(id);
                  }} />}
                layers={studioLayers}
                selectedId={selected3D?.id || selectedElement?.id || null}
                selectedGroupId={editingGroupChildId ? null : selectedGroupId}
                multiSelectedIds={multiSelectedIds}
                lockedIds={lockedIds}
                search={layerSearch}
                readOnly={isReadOnly}
                onSearchChange={setLayerSearch}
                onSelect={handleSelectLayerItem}
                onToggleMultiSelect={handleToggleLayerMultiSelect}
                onGroupSelected={handleGroupSelected}
                onUngroup={handleUngroupById}
                onClearMultiSelect={() => commitMultiSelectedIds(new Set())}
                onToggleHidden={handleToggleLayerHidden}
                onToggleLock={handleToggleLayerLock}
              />
            )}

            {/* TAB: PROPERTIES (Selected Building / Element / Building Picker) */}
            {inspectorTab === "properties" && roadStudio.active && (
              <RoadProperties
                studio={roadStudio}
                onResumeFromSelectOverride={handleClearSelectOverride}
              />
            )}
            {inspectorTab === "properties" && !roadStudio.active && (
              <div className="space-y-4">
                {isReadOnly && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200/90 p-3 space-y-2.5 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                      <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span>โหมดดูอย่างเดียว (LIVE)</span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      ล็อกกันแก้ไขโดยไม่ตั้งใจ กดยืนยันเพื่อแก้ไขแมพจริงหรือคัดลอกเป็นฉบับร่าง
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleRequestUnlockLiveEdit}
                        className="flex-1 h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <span>แก้ไขแมพจริง</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleQuickCreateDraftFromLive}
                        disabled={isVersionBusy}
                        className="h-8 px-2.5 rounded-lg text-slate-600 hover:bg-slate-200/70 disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      >
                        {isVersionBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>ฉบับร่าง</span>
                      </button>
                    </div>
                  </div>
                )}

                {isLiveEditing && (
                  <div className="rounded-lg bg-amber-50/70 border border-amber-200/80 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 font-medium text-amber-950">
                      <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                      <span>กำลังแก้ไขแมพใช้งานจริง</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setLiveEditUnlocked(false)}
                      className="text-[11px] font-medium text-amber-800 hover:text-amber-950 underline underline-offset-2 shrink-0 cursor-pointer"
                    >
                      ล็อกกลับ
                    </button>
                  </div>
                )}

                <div className={isReadOnly ? "pointer-events-none opacity-65 space-y-4" : "space-y-4"}>
                  {/* Child Drill-Down Banner Pill when editing a single tier inside a group */}
                  {editingGroupChildId && activeChildParentGroup && (
                    <div className="rounded-xl border border-sky-300 bg-sky-50/90 p-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-sky-700 inline-flex items-center gap-1">
                          <Group className="w-3 h-3 shrink-0" />
                          <span>โหมดแก้ชิ้นส่วนย่อยในกลุ่ม</span>
                        </p>
                        <p className="text-xs font-bold text-slate-800 truncate">
                          {activeChildParentGroup.name}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleReturnToParentGroup}
                        className="h-8 px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                      >
                        <ArrowLeft className="w-3 h-3" />
                        <span>กลับไปทั้งกลุ่ม</span>
                      </button>
                    </div>
                  )}

                  {/* Multi-Select Grouping Card when >= 1 item selected */}
                  {multiSelectedIds.size === 1 && (
                    <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F766E]">
                          <Group className="w-4 h-4 shrink-0" />
                          <span>เลือกแล้ว 1 ชิ้น</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => commitMultiSelectedIds(new Set())}
                          className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          ล้างการเลือก
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        กด <kbd className="px-1 py-0.5 rounded bg-white border border-teal-200 font-mono text-[10px]">Shift</kbd> + คลิก บล็อกชิ้นที่ 2 ขึ้นไป (หรือติ๊กในแท็บเลเยอร์) แล้วกดรวมกลุ่ม (<kbd className="px-1 py-0.5 rounded bg-white border border-teal-200 font-mono text-[10px]">Ctrl+G</kbd>)
                      </p>
                    </div>
                  )}
                  {multiSelectedIds.size >= 2 && (
                    <div className="rounded-xl border border-teal-300 bg-teal-50/80 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F766E]">
                          <Group className="w-4 h-4 shrink-0" />
                          <span>เลือกหลายรายการ ({multiSelectedIds.size} ชิ้น)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => commitMultiSelectedIds(new Set())}
                          className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          ล้างการเลือก
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        รวมบล็อกหลายชั้นเป็นกลุ่มเดียวเพื่อย้าย หมุน ย่อ-ขยาย ทำสำเนา และเชื่อมอาคารในฐานข้อมูลร่วมกันได้
                      </p>
                      <button
                        type="button"
                        onClick={handleGroupSelected}
                        className="w-full h-9 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                      >
                        <Group className="w-4 h-4 shrink-0" />
                        <span>รวมกลุ่ม {multiSelectedIds.size} ชิ้น (Ctrl+G)</span>
                      </button>
                    </div>
                  )}

                  {/* Unified Group Properties Panel (when a Group is selected and NOT in Child Drill-Down) */}
                  {selectedGroup && !editingGroupChildId && (() => {
                    const grpLocked = Boolean(
                      selectedGroup.locked || lockedIds.has(selectedGroup.id)
                    );
                    const grpMembers = selectedGroupMembers;
                    const totalColorableCount = selectedGroupColorableIds.length;
                    const checkedCount = activeCheckedGroupMemberIds.size;
                    const allColorableChecked =
                      totalColorableCount > 0 &&
                      checkedCount === totalColorableCount;
                    const isPartialChecked =
                      checkedCount > 0 && checkedCount < totalColorableCount;
                    const colorControlsDisabled =
                      isReadOnly || grpLocked || checkedCount === 0;
                    return (
                      <div className="rounded-xl border border-teal-200 bg-white shadow-xs p-3 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F766E]">
                            <Group className="w-4 h-4 shrink-0" />
                            <span>กลุ่ม 3D ({grpMembers.length} ชิ้น)</span>
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleToggleGroupHidden(selectedGroup.id)}
                              title={selectedGroup.hidden ? "แสดงทั้งกลุ่ม" : "ซ่อนทั้งกลุ่ม"}
                              className={`w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                                selectedGroup.hidden
                                  ? "bg-slate-200 border-slate-300 text-slate-600"
                                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                              }`}
                            >
                              {selectedGroup.hidden ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleGroupLock(selectedGroup.id)}
                              title={grpLocked ? "ปลดล็อกกลุ่ม" : "ล็อกกลุ่มกันเผลอลาก/ลบ"}
                              className={`w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                                grpLocked
                                  ? "bg-amber-100 border-amber-300 text-amber-800"
                                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                              }`}
                            >
                              {grpLocked ? (
                                <Lock className="w-3.5 h-3.5" />
                              ) : (
                                <Unlock className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedGroupId(null)}
                              className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {grpLocked && (
                          <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] font-bold text-amber-900">
                            <span className="inline-flex items-center gap-1.5">
                              <Lock className="w-3 h-3 text-amber-700" />
                              <span>กลุ่มนี้ถูกล็อกอยู่</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleToggleGroupLock(selectedGroup.id)}
                              className="px-2 py-0.5 rounded bg-white border border-amber-300 text-amber-800 hover:bg-amber-100 cursor-pointer"
                            >
                              ปลดล็อก
                            </button>
                          </div>
                        )}

                        {/* Group Name (In-Place Rename preserves linked_node_id) */}
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-600">
                            ชื่อกลุ่ม / อาคาร
                          </label>
                          <input
                            type="text"
                            value={selectedGroup.name}
                            onChange={(e) =>
                              handleUpdateSelectedGroup({ name: e.target.value })
                            }
                            placeholder="เช่น โบสถ์หลวงพ่อเลไลย์"
                            className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white focus:border-[#0F766E] text-xs font-bold text-slate-900 focus:outline-none"
                          />
                        </div>

                        {/* Single Linked Database Building */}
                        <div className="space-y-1.5 pt-1 border-t border-slate-100">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-600 inline-flex items-center gap-1">
                              <Link2 className="w-3.5 h-3.5 text-[#0F766E]" />
                              <span>เชื่อมข้อมูลอาคาร (1 จุดต่อกลุ่ม)</span>
                            </span>
                            {selectedGroup.linked_node_id ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateSelectedGroup(
                                    { linked_node_id: null },
                                    true
                                  )
                                }
                                className="text-[10px] font-semibold text-rose-600 hover:underline cursor-pointer"
                              >
                                ยกเลิกเชื่อม
                              </button>
                            ) : null}
                          </div>
                          <SearchableBuildingSelect
                            buildings={dbBuildings}
                            value={selectedGroup.linked_node_id ?? 0}
                            disabled={isReadOnly}
                            referenceLat={selectedGroupBounds?.centerLat}
                            referenceLng={selectedGroupBounds?.centerLng}
                            placeholder="เลือกอาคารในฐานข้อมูล (ไม่บังคับ)"
                            canSyncFromLive={Boolean(
                              activeVersion && !activeVersion.is_live
                            )}
                            isSyncingFromLive={isSyncingBuildings}
                            onSyncFromLive={handleManualSyncBuildingsFromLive}
                            onChange={(bId) => {
                              if (!bId) {
                                handleUpdateSelectedGroup(
                                  { linked_node_id: null },
                                  true
                                );
                                return;
                              }
                              const matchedNode = dbBuildings.find(
                                (n) => n.id === bId
                              );
                              handleUpdateSelectedGroup(
                                {
                                  linked_node_id: bId,
                                  ...(matchedNode?.name
                                    ? { name: matchedNode.name }
                                    : {}),
                                },
                                true
                              );
                            }}
                          />
                        </div>

                        {/* Group Primary Actions: Ungroup / Duplicate / Delete */}
                        <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={handleUngroupSelected}
                            title="แยกกลุ่ม (Ctrl+Shift+G)"
                            className="h-8 px-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                          >
                            <Ungroup className="w-3.5 h-3.5 shrink-0" />
                            <span>แยกกลุ่ม</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleDuplicateSelectedGroup}
                            title="คัดลอกทั้งกลุ่ม (Ctrl+D)"
                            className="h-8 px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                          >
                            <Copy className="w-3.5 h-3.5 shrink-0" />
                            <span>คัดลอก</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSelectedGroup()}
                            disabled={grpLocked}
                            title="ลบทั้งกลุ่ม"
                            className="h-8 px-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-rose-700 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>ลบกลุ่ม</span>
                          </button>
                        </div>

                        {/* Group Transform Controls (Nudge / Rotate / Scale / Vertical) */}
                        {selectedGroupBounds && (
                          <div
                            className={`space-y-2.5 pt-2 border-t border-slate-100 ${
                              grpLocked ? "pointer-events-none opacity-50" : ""
                            }`}
                          >
                            <div className="grid grid-cols-3 gap-1.5 text-center bg-slate-50 rounded-lg p-2 border border-slate-200/70">
                              <div>
                                <p className="text-[10px] text-slate-500">กว้าง × ลึก</p>
                                <p className="text-[11px] font-bold text-slate-800 tabular-nums">
                                  {selectedGroupBounds.widthM.toFixed(1)}×{selectedGroupBounds.depthM.toFixed(1)} ม.
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] text-slate-500">มุมกลุ่ม</p>
                                <p className="text-[11px] font-bold text-slate-800 tabular-nums">
                                  {selectedGroupBounds.angleDeg}°
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] text-slate-500">สูงรวม</p>
                                <p className="text-[11px] font-bold text-slate-800 tabular-nums">
                                  {selectedGroupBounds.minBaseHeight}–{selectedGroupBounds.maxHeight} ม.
                                </p>
                              </div>
                            </div>

                            {/* Position Nudge */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-bold text-slate-600">
                                  ขยับทั้งกลุ่ม ({nudgeStepM} ม.)
                                </span>
                                <div className="flex items-center gap-1">
                                  {[0.5, 1, 5].map((step) => (
                                    <button
                                      key={step}
                                      type="button"
                                      onClick={() => setNudgeStepM(step)}
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                                        nudgeStepM === step
                                          ? "bg-[#0F766E] text-white"
                                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                                      }`}
                                    >
                                      {step}ม.
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="grid grid-cols-4 gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleNudgeSelectedGroup(nudgeStepM, 0)}
                                  className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                                  title="เลื่อนขึ้นเหนือ"
                                >
                                  <ArrowUp className="w-3.5 h-3.5 text-slate-700" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleNudgeSelectedGroup(-nudgeStepM, 0)}
                                  className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                                  title="เลื่อนลงใต้"
                                >
                                  <ArrowDown className="w-3.5 h-3.5 text-slate-700" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleNudgeSelectedGroup(0, -nudgeStepM)}
                                  className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                                  title="เลื่อนซ้ายตะวันตก"
                                >
                                  <ArrowLeft className="w-3.5 h-3.5 text-slate-700" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleNudgeSelectedGroup(0, nudgeStepM)}
                                  className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                                  title="เลื่อนขวาตะวันออก"
                                >
                                  <ArrowRight className="w-3.5 h-3.5 text-slate-700" />
                                </button>
                              </div>
                            </div>

                            {/* Rotate & Uniform Footprint Scale */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <span className="text-[10px] font-bold text-slate-500">
                                  หมุนทั้งกลุ่ม
                                </span>
                                <div className="grid grid-cols-2 gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleRotateSelectedGroupBy(-15)}
                                    className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center justify-center gap-0.5 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>-15°</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRotateSelectedGroupBy(15)}
                                    className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center justify-center gap-0.5 cursor-pointer"
                                  >
                                    <RotateCw className="w-3 h-3" />
                                    <span>+15°</span>
                                  </button>
                                </div>
                              </div>
                              <div className="space-y-1">
                                <span className="text-[10px] font-bold text-slate-500">
                                  สเกลขนาดฐาน
                                </span>
                                <div className="grid grid-cols-2 gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleScaleSelectedGroupBy(0.9)}
                                    className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center justify-center gap-0.5 cursor-pointer"
                                  >
                                    <Minimize2 className="w-3 h-3" />
                                    <span>-10%</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleScaleSelectedGroupBy(1.1)}
                                    className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center justify-center gap-0.5 cursor-pointer"
                                  >
                                    <Maximize2 className="w-3 h-3" />
                                    <span>+10%</span>
                                  </button>
                                </div>
                              </div>
                            </div>

                            {/* Vertical Base Offset & Height Scale */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <span className="text-[10px] font-bold text-slate-500">
                                  ยก/ลดฐานทั้งกลุ่ม
                                </span>
                                <div className="grid grid-cols-2 gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAdjustSelectedGroupVertical({
                                        deltaBaseM: -1,
                                      })
                                    }
                                    className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center justify-center gap-0.5 cursor-pointer"
                                  >
                                    <ArrowDownToLine className="w-3 h-3" />
                                    <span>-1ม.</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAdjustSelectedGroupVertical({
                                        deltaBaseM: 1,
                                      })
                                    }
                                    className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center justify-center gap-0.5 cursor-pointer"
                                  >
                                    <ArrowUpFromLine className="w-3 h-3" />
                                    <span>+1ม.</span>
                                  </button>
                                </div>
                              </div>
                              <div className="space-y-1">
                                <span className="text-[10px] font-bold text-slate-500">
                                  สเกลความสูงรวม
                                </span>
                                <div className="grid grid-cols-2 gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAdjustSelectedGroupVertical({
                                        heightScale: 0.9,
                                      })
                                    }
                                    className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                                  >
                                    90%
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAdjustSelectedGroupVertical({
                                        heightScale: 1.1,
                                      })
                                    }
                                    className="h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                                  >
                                    110%
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Member Tiers Checklist + Pencil Drill-Down */}
                        <div className="space-y-1.5 pt-2 border-t border-slate-100">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-bold text-slate-600 tabular-nums">
                              ชิ้นส่วนในกลุ่ม (เลือก {checkedCount}/{totalColorableCount})
                            </p>
                            <button
                              type="button"
                              disabled={
                                totalColorableCount === 0 ||
                                grpLocked ||
                                isReadOnly
                              }
                              onClick={handleToggleAllGroupMembers}
                              className="text-[11px] font-bold text-[#0F766E] hover:text-[#115E59] hover:underline disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed cursor-pointer transition-colors"
                            >
                              {allColorableChecked ? "ล้างทั้งหมด" : "เลือกทั้งหมด"}
                            </button>
                          </div>
                          <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
                            {grpMembers.map((m, idx) => {
                              const part =
                                m.kind === "custom_part"
                                  ? overrides3D.custom_parts.find((p) => p.id === m.id)
                                  : undefined;
                              const ov =
                                m.kind === "override"
                                  ? overrides3D.overrides[m.id]
                                  : undefined;
                              const el =
                                m.kind === "element"
                                  ? (overrides3D.custom_elements || []).find(
                                      (e) => e.id === m.id
                                    )
                                  : undefined;
                              const label =
                                part?.name ||
                                ov?.name ||
                                el?.name ||
                                `ชั้นที่ ${idx + 1}`;
                              const color =
                                part?.color ||
                                ov?.color ||
                                el?.color ||
                                (m.elementKind === "tree" ? "#22C55E" : "#64748B");
                              const isColorable = isColorableGroupMember(m);
                              const isChecked =
                                isColorable &&
                                activeCheckedGroupMemberIds.has(m.id);
                              return (
                                <div
                                  key={m.id}
                                  className={`w-full px-2.5 py-1.5 flex items-center gap-2 transition-colors ${
                                    isChecked && isPartialChecked
                                      ? "bg-teal-50/70 hover:bg-teal-50"
                                      : "hover:bg-sky-50"
                                  }`}
                                >
                                  <label
                                    onClick={(e) => e.stopPropagation()}
                                    title={
                                      isColorable
                                        ? undefined
                                        : "องค์ประกอบประเภทนี้ไม่รองรับการเปลี่ยนสี"
                                    }
                                    className={`flex items-center gap-2 min-w-0 flex-1 ${
                                      isColorable && !grpLocked && !isReadOnly
                                        ? "cursor-pointer"
                                        : "cursor-not-allowed opacity-70"
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      disabled={
                                        !isColorable || grpLocked || isReadOnly
                                      }
                                      onChange={() =>
                                        handleToggleGroupMemberChecked(m.id)
                                      }
                                      onClick={(e) => e.stopPropagation()}
                                      aria-label={`เลือก ${label} สำหรับเปลี่ยนสี`}
                                      className="w-3.5 h-3.5 rounded border-slate-300 text-[#0F766E] accent-[#0F766E] cursor-pointer disabled:cursor-not-allowed shrink-0"
                                    />
                                    <span
                                      className="w-2.5 h-2.5 rounded-sm shrink-0 border border-black/15"
                                      style={{ backgroundColor: color }}
                                    />
                                    <div className="min-w-0 flex-1 text-left">
                                      <p className="text-[11px] font-bold text-slate-800 truncate">
                                        {label}
                                      </p>
                                      <p className="text-[10px] text-slate-500 tabular-nums">
                                        ฐาน {m.base_height ?? 0} ม. · สูง {m.height ?? 0} ม.
                                      </p>
                                    </div>
                                  </label>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleEnterChildDrillDown(m.id, m.kind);
                                    }}
                                    title={`แก้ไขเฉพาะชิ้น: ${label}`}
                                    aria-label={`แก้ไขเฉพาะชิ้น ${label}`}
                                    className="w-6 h-6 rounded-md hover:bg-sky-100 text-slate-400 hover:text-sky-700 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Batch Color Picker Using Shared MRU StudioColorPalette */}
                        <div className="space-y-1.5 pt-2 border-t border-slate-100">
                          <StudioColorPalette
                            title={`เปลี่ยนสีบล็อกที่เลือก (${checkedCount} ชิ้น)`}
                            currentColor={groupPaletteCurrentColor}
                            recentColors={recentColors3D}
                            presetLabels={WALL_MAP_COLOR_LABELS}
                            disabled={colorControlsDisabled}
                            onBeforePick={handleBeforePickGroupColor}
                            onPreviewColor={handlePreviewGroupColor}
                            onSelectSwatch={handleSelectGroupColorSwatch}
                            onCommitRecentColor={recordRecentColor3D}
                          />
                          {checkedCount === 0 && !grpLocked && !isReadOnly && (
                            <p className="text-[10.5px] font-medium text-slate-500">
                              ติ๊กเลือกบล็อกอย่างน้อย 1 ชิ้นเพื่อเปลี่ยนสี
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Lock Status Warning Banner if selected item is locked */}
                  {((selected3D && lockedIds.has(selected3D.id)) ||
                    (selectedElement && lockedIds.has(selectedElement.id))) && (
                      <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-center justify-between gap-2 text-xs font-bold text-amber-900">
                        <span className="inline-flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-amber-700" />
                          <span>วัตถุนี้ถูกล็อกกันลาก/ลบอยู่</span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            toggleLockId(
                              selected3D?.id || selectedElement?.id || ""
                            )
                          }
                          className="px-2 py-0.5 rounded-md bg-white border border-amber-300 text-amber-800 hover:bg-amber-100 text-[11px] cursor-pointer"
                        >
                          ปลดล็อก
                        </button>
                      </div>
                    )}

                  {/* Building Picker when admin triggered Add 3D Block (B) */}
                  {placePickerOpen && (
                    <div className="rounded-xl border border-teal-200 bg-white shadow-md overflow-hidden">
                      <div className="p-2 border-b border-slate-100 bg-teal-50/50 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-[#0F766E]">
                            เลือกตึกที่จะวางบนแผนที่ 3D
                          </span>
                          <button
                            type="button"
                            onClick={() => setPlacePickerOpen(false)}
                            className="w-5 h-5 rounded hover:bg-teal-100 text-slate-500 flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={placePickerSearch}
                          onChange={(e) => setPlacePickerSearch(e.target.value)}
                          placeholder="ค้นหาชื่อตึก..."
                          autoFocus
                          className="w-full h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-[#0F766E]"
                        />
                        <button
                          type="button"
                          onClick={() => handleStartBlock3DPlacement(null)}
                          className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Box className="w-3.5 h-3.5 text-slate-500" />
                          <span>วางบล็อกเปล่า (ไม่ผูกข้อมูลตึก)</span>
                        </button>
                      </div>
                      <div className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                        {dbBuildings
                          .filter((b) => {
                            const q = placePickerSearch.trim().toLowerCase();
                            if (!q) return true;
                            return `${b.name} ${b.badge_label || ""} ${b.keywords || ""}`
                              .toLowerCase()
                              .includes(q);
                          })
                          .sort((a, b) => {
                            const aPlaced = placed3DNodeIds.has(a.id) ? 1 : 0;
                            const bPlaced = placed3DNodeIds.has(b.id) ? 1 : 0;
                            if (aPlaced !== bPlaced) return aPlaced - bPlaced;
                            return a.name.localeCompare(b.name, "th");
                          })
                          .map((b) => {
                            const isPlaced = placed3DNodeIds.has(b.id);
                            const cat = b.category_id
                              ? categories.find((c) => c.id === b.category_id)
                              : null;
                            return (
                              <button
                                key={`place-bldg-${b.id}`}
                                type="button"
                                onClick={() => handleStartBlock3DPlacement(b.id)}
                                className="w-full px-3 py-2 text-left hover:bg-teal-50/70 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{
                                      backgroundColor: cat?.color_hex || "#0F766E",
                                    }}
                                  />
                                  <span className="text-xs font-bold text-slate-800 truncate">
                                    {b.name}
                                  </span>
                                </div>
                                <span
                                  className={`shrink-0 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold ${isPlaced
                                    ? "bg-emerald-50 text-emerald-700"
                                    : "bg-amber-100 text-amber-800"
                                    }`}
                                >
                                  {isPlaced ? "วางแล้ว" : "ยังไม่วาง 3D"}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {/* Polygon Vertex Editor Toggle for Selected Building or Polygon Element */}
                  {(selected3D ||
                    (selectedElement &&
                      ["parking", "green", "water", "walkway", "tree"].includes(
                        selectedElement.kind
                      ))) && (
                      <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-2.5 space-y-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleToggleVertexEdit}
                            className={`flex-1 min-h-[36px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${editVertices3D
                              ? "bg-sky-600 text-white shadow-xs"
                              : "bg-white border border-sky-200 text-sky-800 hover:bg-sky-100"
                              }`}
                          >
                            <Pentagon className="w-3.5 h-3.5" />
                            <span>
                              {editVertices3D
                                ? "กำลังดัดจุดมุม (กดเพื่อออก)"
                                : "ดัดจุดมุม (Polygon)"}
                            </span>
                          </button>
                          {(selected3D?.polygon_ring || selectedElement?.polygon_ring) && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditVertices3D(false);
                                if (selected3D) {
                                  updateSelected3DField(
                                    { polygon_ring: undefined },
                                    undefined,
                                    true
                                  );
                                } else if (selectedElement) {
                                  updateSelectedElement({ polygon_ring: undefined }, true);
                                }
                              }}
                              title="กลับเป็นทรงสี่เหลี่ยม"
                              className="min-h-[36px] px-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-bold text-slate-600 cursor-pointer"
                            >
                              สี่เหลี่ยม
                            </button>
                          )}
                        </div>
                        {editVertices3D && (
                          <p className="text-[11px] text-sky-900/80 leading-snug">
                            ลากจุดขาวเพื่อดัดมุม • กดจุดเขียว + เพื่อเพิ่มมุม • คลิกขวาที่มุมเพื่อลบ
                          </p>
                        )}
                      </div>
                    )}

                  {/* Selected Custom Campus Element Inspector */}
                  {selectedElement && !selected3D && (
                    <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#0F766E]">
                          {ELEMENT_PALETTE.find((p) => p.kind === selectedElement.kind)
                            ?.label || selectedElement.kind}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedElementId(null);
                            setEditVertices3D(false);
                          }}
                          className="w-6 h-6 rounded-md hover:bg-teal-100 text-slate-500 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={selectedElement.name}
                        onChange={(e) =>
                          updateSelectedElement({ name: e.target.value })
                        }
                        placeholder="ชื่อป้าย / คำอธิบาย"
                        className="w-full min-h-[36px] px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-[#0F172A]"
                      />

                      {/* Live Dimensions, Area (sq.m) & Quick Scale/Rotate Controls for Area Elements */}
                      {["parking", "green", "water", "walkway", "tree"].includes(
                        selectedElement.kind
                      ) && (() => {
                        const metrics = computeElementAreaMetrics(selectedElement);
                        return (
                          <div className="rounded-lg bg-white/90 border border-teal-100 px-2.5 py-2 space-y-2">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                              <span>
                                ขนาด ~{metrics.widthM} × {metrics.depthM} ม.
                              </span>
                              <span className="font-bold text-[#0F766E] tabular-nums">
                                ~{metrics.areaSqM.toLocaleString("th-TH")} ตร.ม.
                              </span>
                            </div>
                            {selectedElement.polygon_ring &&
                              selectedElement.polygon_ring.length >= 3 && (
                                <div className="grid grid-cols-4 gap-1">
                                  {[
                                    {
                                      label: "-10%",
                                      title: "ย่อขนาดลง 10%",
                                      action: () => {
                                        const scaled = scalePolygonRingAroundAnchor(
                                          selectedElement.polygon_ring!,
                                          metrics.boxCenterLat,
                                          metrics.boxCenterLng,
                                          0.9,
                                          0.9,
                                          0
                                        );
                                        const c = ringCentroid(scaled);
                                        updateSelectedElement(
                                          {
                                            polygon_ring: scaled,
                                            center_lat: c.lat,
                                            center_lng: c.lng,
                                          },
                                          true
                                        );
                                      },
                                    },
                                    {
                                      label: "+10%",
                                      title: "ขยายขนาดขึ้น 10%",
                                      action: () => {
                                        const scaled = scalePolygonRingAroundAnchor(
                                          selectedElement.polygon_ring!,
                                          metrics.boxCenterLat,
                                          metrics.boxCenterLng,
                                          1.1,
                                          1.1,
                                          0
                                        );
                                        const c = ringCentroid(scaled);
                                        updateSelectedElement(
                                          {
                                            polygon_ring: scaled,
                                            center_lat: c.lat,
                                            center_lng: c.lng,
                                          },
                                          true
                                        );
                                      },
                                    },
                                    {
                                      label: "-15°",
                                      title: "หมุนทวนเข็ม 15°",
                                      action: () => {
                                        const rotated = rotatePolygonRingAroundCenter(
                                          selectedElement.polygon_ring!,
                                          metrics.boxCenterLat,
                                          metrics.boxCenterLng,
                                          -15
                                        );
                                        const c = ringCentroid(rotated);
                                        updateSelectedElement(
                                          {
                                            polygon_ring: rotated,
                                            center_lat: c.lat,
                                            center_lng: c.lng,
                                          },
                                          true
                                        );
                                      },
                                    },
                                    {
                                      label: "+15°",
                                      title: "หมุนตามเข็ม 15°",
                                      action: () => {
                                        const rotated = rotatePolygonRingAroundCenter(
                                          selectedElement.polygon_ring!,
                                          metrics.boxCenterLat,
                                          metrics.boxCenterLng,
                                          15
                                        );
                                        const c = ringCentroid(rotated);
                                        updateSelectedElement(
                                          {
                                            polygon_ring: rotated,
                                            center_lat: c.lat,
                                            center_lng: c.lng,
                                          },
                                          true
                                        );
                                      },
                                    },
                                  ].map((btn) => (
                                    <button
                                      key={btn.label}
                                      type="button"
                                      title={btn.title}
                                      onClick={btn.action}
                                      className="h-7 rounded-md border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-300 hover:text-[#0F766E] text-[11px] font-bold text-slate-700 transition-colors cursor-pointer"
                                    >
                                      {btn.label}
                                    </button>
                                  ))}
                                </div>
                              )}
                            <p className="text-[10.5px] text-slate-500 leading-snug">
                              ลากมุม/ขอบบนแผนที่เพื่อย่อ-ขยายอิสระ (กด Shift ล็อกสัดส่วน) · ดับเบิลคลิกเพื่อดัดจุดมุม
                            </p>
                          </div>
                        );
                      })()}

                      {["parking", "green", "water", "walkway", "tree"].includes(
                        selectedElement.kind
                      ) &&
                        !selectedElement.polygon_ring && (
                          <div className="grid grid-cols-3 gap-1.5">
                            <label className="text-[10.5px] font-semibold text-slate-600">
                              กว้าง (ม.)
                              <input
                                type="number"
                                min={2}
                                max={200}
                                value={Math.round(selectedElement.width_m ?? 26)}
                                onChange={(e) =>
                                  updateSelectedElement({
                                    width_m: Math.max(2, Number(e.target.value) || 2),
                                  })
                                }
                                className="mt-0.5 w-full h-8 px-2 rounded-lg bg-white border border-slate-200 text-xs font-bold"
                              />
                            </label>
                            <label className="text-[10.5px] font-semibold text-slate-600">
                              ยาว (ม.)
                              <input
                                type="number"
                                min={2}
                                max={200}
                                value={Math.round(selectedElement.depth_m ?? 16)}
                                onChange={(e) =>
                                  updateSelectedElement({
                                    depth_m: Math.max(2, Number(e.target.value) || 2),
                                  })
                                }
                                className="mt-0.5 w-full h-8 px-2 rounded-lg bg-white border border-slate-200 text-xs font-bold"
                              />
                            </label>
                            <label className="text-[10.5px] font-semibold text-slate-600">
                              หมุน (°)
                              <input
                                type="number"
                                min={-180}
                                max={180}
                                value={Math.round(selectedElement.angle_deg ?? -24)}
                                onChange={(e) =>
                                  updateSelectedElement({
                                    angle_deg: Number(e.target.value) || 0,
                                  })
                                }
                                className="mt-0.5 w-full h-8 px-2 rounded-lg bg-white border border-slate-200 text-xs font-bold"
                              />
                            </label>
                          </div>
                        )}

                      {selectedElement.kind === "tree" && (
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="text-[10.5px] font-semibold text-slate-600">
                            รัศมีพุ่ม (ม.)
                            <input
                              type="number"
                              min={1}
                              max={20}
                              step={0.5}
                              value={selectedElement.radius_m ?? 3.5}
                              onChange={(e) =>
                                updateSelectedElement({
                                  radius_m: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="mt-0.5 w-full h-8 px-2 rounded-lg bg-white border border-slate-200 text-xs font-bold"
                            />
                          </label>
                          <label className="text-[10.5px] font-semibold text-slate-600">
                            ความสูง (ม.)
                            <input
                              type="number"
                              min={2}
                              max={25}
                              value={selectedElement.height ?? 6.5}
                              onChange={(e) =>
                                updateSelectedElement({
                                  height: Math.max(2, Number(e.target.value) || 2),
                                })
                              }
                              className="mt-0.5 w-full h-8 px-2 rounded-lg bg-white border border-slate-200 text-xs font-bold"
                            />
                          </label>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={handleDeleteSelectedElement}
                        className="w-full min-h-[36px] px-3 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-[#BE123C] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>ลบองค์ประกอบนี้</span>
                      </button>
                    </div>
                  )}

                  {!selected3D &&
                  !selectedElement &&
                  !selectedGroup &&
                  multiSelectedIds.size < 2 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center space-y-1.5">
                      <Box className="w-7 h-7 text-slate-400 mx-auto" />
                      <p className="text-xs font-bold text-slate-600">
                        คลิกเลือกบล็อกหรือองค์ประกอบบนแผนที่เพื่อแก้ไข
                      </p>
                    </div>
                  ) : selected3D ? (
                    <div className="space-y-4">
                      <div
                        className={`rounded-xl border p-3 space-y-2.5 ${selected3D.is_blank
                          ? "bg-slate-50 border-slate-200"
                          : "bg-sky-50/70 border-sky-200"
                          }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[11px] font-bold uppercase tracking-wide ${selected3D.is_blank
                              ? "text-slate-600"
                              : "text-sky-700"
                              }`}
                          >
                            {selected3D.is_blank
                              ? "ไม่มีข้อมูล (ไม่อิงจากตึก)"
                              : selected3DIsCustom
                                ? "บล็อก 3D ที่สร้างเอง"
                                : "บล็อก 3D ที่เลือก"}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 truncate max-w-[140px]">
                            {selected3D.id}
                          </span>
                        </div>

                        {/* Rename Existing Linked Building In-Place (distinct from Re-linking) */}
                        {selected3D.linked_node_id && !selected3DIsWing && (() => {
                          const linkedBuilding = dbBuildings.find(
                            (b) => b.id === selected3D.linked_node_id
                          );
                          const currentNameValue =
                            selected3D.name ?? linkedBuilding?.name ?? "";
                          const trimmedName = currentNameValue.trim().toLowerCase();
                          const duplicateOtherBuilding = trimmedName
                            ? dbBuildings.find(
                                (b) =>
                                  b.id !== selected3D.linked_node_id &&
                                  b.name.trim().toLowerCase() === trimmedName
                              ) ?? null
                            : null;
                          return (
                            <div className="rounded-lg bg-white/95 border border-sky-200 p-2.5 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                                  <Pencil className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                                  <span>แก้ชื่ออาคารที่ผูกอยู่</span>
                                </label>
                                <span className="text-[10px] font-mono font-bold text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded">
                                  อาคาร #{selected3D.linked_node_id}
                                </span>
                              </div>
                              <input
                                type="text"
                                value={currentNameValue}
                                onChange={(e) => {
                                  const nextName = e.target.value;
                                  updateSelected3DField({
                                    name: nextName,
                                    short_name: nextName,
                                  });
                                }}
                                placeholder="พิมพ์ชื่ออาคารที่ต้องการเปลี่ยน..."
                                className="w-full min-h-[36px] px-3 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-sky-500"
                              />
                              <p className="text-[10.5px] leading-snug text-slate-600">
                                กำลังผูกกับอาคาร #{selected3D.linked_node_id} · การแก้ชื่อจะเปลี่ยนชื่ออาคารเดิมในฐานข้อมูล ไม่สร้างรายการใหม่
                              </p>
                              {duplicateOtherBuilding && (
                                <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 space-y-1.5">
                                  <div className="flex items-start gap-1.5 text-[10.5px] text-amber-900 leading-snug">
                                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                                    <span>
                                      มีอาคารชื่อ &ldquo;{duplicateOtherBuilding.name}&rdquo; (#
                                      {duplicateOtherBuilding.id}) อยู่ในเวอร์ชันนี้แล้ว
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const dupCat = duplicateOtherBuilding.category_id
                                        ? categories.find(
                                            (c) =>
                                              c.id === duplicateOtherBuilding.category_id
                                          )
                                        : null;
                                      const patch: Partial<Building3DOverride> = {
                                        linked_node_id: duplicateOtherBuilding.id,
                                        is_blank: false,
                                        name: duplicateOtherBuilding.name,
                                        short_name: duplicateOtherBuilding.name,
                                      };
                                      if (dupCat?.color_hex) {
                                        patch.color = dupCat.color_hex;
                                      }
                                      updateSelected3DField(patch, undefined, true);
                                      showToast(
                                        "success",
                                        `เปลี่ยนไปผูกกับอาคาร "${duplicateOtherBuilding.name}" (#${duplicateOtherBuilding.id}) แล้ว`
                                      );
                                    }}
                                    className="w-full min-h-[30px] px-2.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <Link2 className="w-3 h-3" />
                                    <span>
                                      เปลี่ยนไปผูกอาคาร #{duplicateOtherBuilding.id} แทน
                                    </span>
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {selected3D.linked_node_id && selected3DIsWing && (
                          <div className="rounded-lg bg-white/80 border border-slate-200 px-2.5 py-2 text-[10.5px] text-slate-600">
                            ปีกยื่นของอาคาร #{selected3D.linked_node_id} · หากต้องการเปลี่ยนชื่ออาคารหลัก กรุณาเลือกที่ตัวอาคารหลัก
                          </div>
                        )}

                        <BuildingPicker3D
                          buildings={dbBuildings}
                          categories={categories}
                          placed3DNodeIds={placed3DNodeIds}
                          linkedNodeId={selected3D.linked_node_id ?? null}
                          isBlank={Boolean(selected3D.is_blank)}
                          blockCenter={{
                            lat: selected3D.center_lat,
                            lng: selected3D.center_lng,
                          }}
                          versionId={activeVersionId}
                          canSyncFromLive={Boolean(
                            activeVersion && !activeVersion.is_live
                          )}
                          isSyncingFromLive={isSyncingBuildings}
                          onSyncFromLive={handleManualSyncBuildingsFromLive}
                          showToast={showToast}
                          onSelectBuilding={(building, categoryColor) => {
                            if (!building) {
                              updateSelected3DField(
                                {
                                  linked_node_id: null,
                                  is_blank: true,
                                  short_name: "",
                                  name: "บล็อกเปล่า",
                                },
                                undefined,
                                true
                              );
                              showToast(
                                "success",
                                "เปลี่ยนเป็นบล็อกเปล่าแล้ว (ไม่ผูกข้อมูลตึก)"
                              );
                              return;
                            }
                            const patch: Partial<Building3DOverride> = {
                              linked_node_id: building.id,
                              is_blank: false,
                              name: building.name,
                              short_name: selected3DIsWing ? "" : building.name,
                            };
                            if (categoryColor) {
                              patch.color = categoryColor;
                            }
                            const inferredHeight = inferHeightFromBuilding(
                              building,
                              selected3D.height
                            );
                            if (inferredHeight > 0) {
                              patch.height = inferredHeight;
                            }
                            updateSelected3DField(patch, undefined, true);
                            showToast(
                              "success",
                              `ผูกข้อมูลตึก "${building.name}" แล้ว (แสดงจุดกึ่งกลางสีเขียว)`
                            );
                          }}
                          onBuildingCreated={(created, categoryColor) => {
                            setNodes((prev) => [...prev, created]);
                            const patch: Partial<Building3DOverride> = {
                              linked_node_id: created.id,
                              is_blank: false,
                              name: created.name,
                              short_name: selected3DIsWing ? "" : created.name,
                              height: inferHeightFromBuilding(
                                created,
                                selected3D.height
                              ),
                            };
                            if (categoryColor) {
                              patch.color = categoryColor;
                            }
                            updateSelected3DField(patch, undefined, true);
                          }}
                        />

                        {!selected3D.linked_node_id && (
                          <input
                            type="text"
                            value={selected3D.short_name ?? ""}
                            onChange={(e) =>
                              updateSelected3DField({
                                short_name: e.target.value,
                                name:
                                  e.target.value ||
                                  (selected3D.is_blank
                                    ? "บล็อกเปล่า"
                                    : selected3D.name),
                              })
                            }
                            placeholder="ชื่อป้ายแสดงบนแผนที่ (เว้นว่างได้)"
                            className="w-full min-h-[36px] px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-sky-500"
                          />
                        )}

                        {/* Building Active / Temporarily Closed Toggle + Orange Arrival Points Section */}
                        {selected3D.linked_node_id ? (() => {
                          const linkedBuilding = dbBuildings.find(
                            (b) => b.id === selected3D.linked_node_id
                          );
                          const isBuildingActive = linkedBuilding?.is_active !== false;
                          const buildingLabel =
                            linkedBuilding?.name ||
                            selected3D.name ||
                            `อาคาร #${selected3D.linked_node_id}`;
                          const linkedArrivals = nodes.filter(
                            (n) =>
                              !n.is_building &&
                              n.node_type === "building_entrance" &&
                              n.building_node_id === selected3D.linked_node_id
                          );
                          const isPlacingForThis =
                            placingArrivalBuilding?.id === selected3D.linked_node_id;

                          return (
                            <div className="space-y-2.5">
                              {/* Building Active / Disabled Toggle Card */}
                              <div
                                className={`rounded-xl border p-2.5 space-y-1.5 transition-colors ${
                                  isBuildingActive
                                    ? "border-teal-200 bg-teal-50/60"
                                    : "border-amber-300 bg-amber-50/75"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <Power
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        isBuildingActive
                                          ? "text-[#0F766E]"
                                          : "text-amber-700"
                                      }`}
                                    />
                                    <span className="text-[11px] font-bold text-[#0F172A] truncate">
                                      เปิดใช้งานตึกนี้
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none shrink-0 ${
                                        isBuildingActive
                                          ? "bg-teal-100 text-[#0F766E]"
                                          : "bg-slate-200 text-slate-700"
                                      }`}
                                    >
                                      {isBuildingActive ? "เปิดใช้งาน" : "ปิดใช้งานชั่วคราว"}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={isBuildingActive}
                                    aria-label={`เปิดหรือปิดใช้งานตึก ${buildingLabel}`}
                                    disabled={isReadOnly || isTogglingBuildingActive}
                                    onClick={() =>
                                      void handleToggleBuildingActive(
                                        selected3D.linked_node_id!,
                                        buildingLabel,
                                        !isBuildingActive
                                      )
                                    }
                                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors cursor-pointer disabled:opacity-50 ${
                                      isBuildingActive
                                        ? "bg-[#0F766E]"
                                        : "bg-slate-400"
                                    }`}
                                  >
                                    <span
                                      className={`pointer-events-none inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transform transition-transform ${
                                        isBuildingActive
                                          ? "translate-x-5"
                                          : "translate-x-0.5"
                                      }`}
                                    />
                                  </button>
                                </div>
                                <p className="text-[10.5px] leading-snug text-slate-600">
                                  หากปิดใช้งาน จุดหมายสีส้มและเส้นทางเข้าอาคารนี้จะถูกปิดชั่วคราว และจะกลับมาทันทีเมื่อเปิดใหม่
                                </p>
                              </div>

                              {/* Orange Building Arrival / Destination Points Card */}
                              <div
                                className={`rounded-xl border p-2.5 space-y-2 ${
                                  isBuildingActive
                                    ? "border-orange-200 bg-orange-50/70"
                                    : "border-slate-200 bg-slate-100/80"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`text-[11px] font-bold inline-flex items-center gap-1.5 ${
                                      isBuildingActive
                                        ? "text-orange-900"
                                        : "text-slate-600"
                                    }`}
                                  >
                                    <span
                                      className={`w-2.5 h-2.5 rounded-full border border-white inline-block shrink-0 ${
                                        isBuildingActive
                                          ? "bg-[#F97316] ring-1 ring-orange-400"
                                          : "bg-slate-400"
                                      }`}
                                    />
                                    จุดถึงอาคาร (สีส้ม)
                                  </span>
                                  <span
                                    className={`text-[10px] font-semibold bg-white px-1.5 py-0.5 rounded-full border tabular-nums ${
                                      isBuildingActive
                                        ? "text-orange-700 border-orange-200"
                                        : "text-slate-500 border-slate-200"
                                    }`}
                                  >
                                    {linkedArrivals.length} จุด
                                  </span>
                                </div>

                                {linkedArrivals.length > 0 ? (
                                  <div className="space-y-1">
                                    {linkedArrivals.map((arrNode) => {
                                      const hasActiveEdge = edges.some(
                                        (e) =>
                                          e.is_active &&
                                          (e.from_node === arrNode.id ||
                                            e.to_node === arrNode.id)
                                      );
                                      const arrivalDisabled =
                                        !isBuildingActive || arrNode.is_active === false;
                                      return (
                                        <div
                                          key={arrNode.id}
                                          className="flex items-center justify-between gap-1.5 rounded-lg bg-white border border-orange-200/80 px-2 py-1.5"
                                        >
                                          <div className="min-w-0">
                                            <p className="text-[11px] font-semibold text-slate-800 truncate">
                                              {arrNode.name || `จุดถึง #${arrNode.id}`}
                                            </p>
                                            <p
                                              className={`text-[10px] font-medium ${
                                                arrivalDisabled
                                                  ? "text-slate-500"
                                                  : hasActiveEdge
                                                    ? "text-emerald-700"
                                                    : "text-amber-700"
                                              }`}
                                            >
                                              #{arrNode.id} ·{" "}
                                              {arrivalDisabled
                                                ? "ปิดใช้งานชั่วคราว (ตึกปิด)"
                                                : hasActiveEdge
                                                  ? "เชื่อมเส้นทางสีฟ้าแล้ว"
                                                  : "ยังไม่เชื่อมเส้นทางสีฟ้า"}
                                            </p>
                                          </div>
                                          <div className="flex items-center gap-1 shrink-0">
                                          <button
                                            type="button"
                                            title="เลื่อนกล้องไปยังจุดถึงสีส้มนี้"
                                            onClick={() =>
                                              setMapFocusTarget({
                                                lat: arrNode.lat,
                                                lng: arrNode.lng,
                                                seq: Date.now(),
                                              })
                                            }
                                            className="w-6 h-6 rounded-md bg-orange-50 hover:bg-orange-100 text-orange-700 flex items-center justify-center cursor-pointer"
                                          >
                                            <Crosshair className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            title="แก้ไขจุดถึงสีส้มนี้"
                                            onClick={() =>
                                              setNodeModal({
                                                id: arrNode.id,
                                                name: arrNode.name || "",
                                                is_building: arrNode.is_building,
                                                node_type:
                                                  arrNode.node_type ||
                                                  "building_entrance",
                                                floor: arrNode.floor || "",
                                                building_node_id:
                                                  arrNode.building_node_id || 0,
                                                keywords: arrNode.keywords || "",
                                                indoor_guide:
                                                  arrNode.indoor_guide || "",
                                                image_url:
                                                  arrNode.image_url || "",
                                                lat: arrNode.lat,
                                                lng: arrNode.lng,
                                              })
                                            }
                                            className="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
                                          >
                                            <Pencil className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="text-[11px] text-orange-800/80 leading-snug">
                                  ยังไม่มีจุดถึงสีส้ม (ระบบจะนำทางไปยังจุดกลางตึกสีเขียวแทน)
                                </p>
                              )}

                              <button
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => {
                                  if (isPlacingForThis) {
                                    setPlacingArrivalBuilding(null);
                                  } else {
                                    clearAllPlacementTools();
                                    setPlacingArrivalBuilding({
                                      id: selected3D.linked_node_id!,
                                      name: buildingLabel,
                                    });
                                    showToast(
                                      "success",
                                      `คลิกบนแผนที่ตรงทางเข้าของ "${buildingLabel}" เพื่อวางจุดถึง (สีส้ม)`
                                    );
                                  }
                                }}
                                className={`w-full min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                  isPlacingForThis
                                    ? "bg-orange-600 hover:bg-orange-700 text-white shadow-xs"
                                    : "bg-white hover:bg-orange-100 border border-orange-300 text-orange-800"
                                }`}
                              >
                                <MapPin className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {isPlacingForThis
                                    ? "กำลังวางจุดถึง (คลิกบนแผนที่ / กดเพื่อยกเลิก)"
                                    : "วางจุดถึงอาคาร (สีส้ม)"}
                                </span>
                              </button>
                              </div>
                            </div>
                          );
                        })() : null}

                        {/* Quick Duplicate / Add Wing / Skybridge */}
                        <div className="grid grid-cols-3 gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={handleDuplicateSelected3D}
                            className="min-h-[34px] px-2 rounded-lg bg-white border border-sky-200 hover:bg-sky-100 text-sky-800 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5 shrink-0" />
                            <span>คัดลอก</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAddBlock3D(true)}
                            className="min-h-[34px] px-2 rounded-lg bg-white border border-sky-200 hover:bg-sky-100 text-sky-800 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <CopyPlus className="w-3.5 h-3.5 shrink-0" />
                            <span>เพิ่มปีกยื่น</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateSelected3DField(
                                { base_height: 4, height: 8 },
                                undefined,
                                true
                              )
                            }
                            title="ตั้งค่าระดับฐานยกลอยจากพื้น 4 ม. สำหรับทำทางเชื่อมลอยฟ้า"
                            className="min-h-[34px] px-2 rounded-lg bg-white border border-amber-200 hover:bg-amber-50 text-amber-800 text-[11px] font-bold inline-flex items-center justify-center cursor-pointer"
                          >
                            <span>ทางเชื่อมลอยฟ้า</span>
                          </button>
                        </div>
                      </div>

                      {/* Width (Stretch X) */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                          <span>ความกว้าง (ซ้าย-ขวา)</span>
                          <InlineNumberInput
                            value={selected3D.width_m}
                            min={1}
                            max={160}
                            precision={1}
                            unit=" ม."
                            ariaLabel="ความกว้าง (เมตร)"
                            onCommit={(nextVal) =>
                              updateSelected3DField({ width_m: nextVal }, undefined, true)
                            }
                          />
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={160}
                          step={0.5}
                          value={selected3D.width_m}
                          onPointerDown={pushUndoSnapshot}
                          onChange={(e) =>
                            updateSelected3DField({ width_m: Number(e.target.value) })
                          }
                          className="w-full accent-teal-700 cursor-pointer"
                        />
                      </div>

                      {/* Depth (Stretch Y / Extrude Wing) */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                          <span>ความยาว / ลึก (หน้า-หลัง)</span>
                          <InlineNumberInput
                            value={selected3D.depth_m}
                            min={1}
                            max={160}
                            precision={1}
                            unit=" ม."
                            ariaLabel="ความยาว (เมตร)"
                            onCommit={(nextVal) =>
                              updateSelected3DField({ depth_m: nextVal }, undefined, true)
                            }
                          />
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={160}
                          step={0.5}
                          value={selected3D.depth_m}
                          onPointerDown={pushUndoSnapshot}
                          onChange={(e) =>
                            updateSelected3DField({ depth_m: Number(e.target.value) })
                          }
                          className="w-full accent-teal-700 cursor-pointer"
                        />
                      </div>

                      {/* Height & Base Height */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                            <span>ความสูง</span>
                            <InlineNumberInput
                              value={selected3D.height}
                              min={Math.max(1, Number((selected3D.base_height + 0.5).toFixed(1)))}
                              max={80}
                              precision={1}
                              unit=" ม."
                              ariaLabel="ความสูงยอด (เมตร)"
                              onCommit={(nextVal) =>
                                updateSelected3DField({ height: nextVal }, undefined, true)
                              }
                            />
                          </div>
                          <input
                            type="range"
                            min={1}
                            max={60}
                            step={0.5}
                            value={Math.min(60, selected3D.height)}
                            onPointerDown={pushUndoSnapshot}
                            onChange={(e) => {
                              const nextH = Number(e.target.value);
                              updateSelected3DField({
                                height: Math.max(selected3D.base_height + 0.5, nextH),
                              });
                            }}
                            className="w-full accent-teal-700 cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                            <span>ระดับฐาน</span>
                            <InlineNumberInput
                              value={selected3D.base_height}
                              min={0}
                              max={60}
                              precision={1}
                              unit=" ม."
                              ariaLabel="ระดับฐาน (เมตร)"
                              onCommit={(nextBase) => {
                                const patch: Partial<Building3DOverride> = {
                                  base_height: nextBase,
                                };
                                if (nextBase >= selected3D.height) {
                                  patch.height = Number((nextBase + 1).toFixed(1));
                                }
                                updateSelected3DField(patch, undefined, true);
                              }}
                            />
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={45}
                            step={0.5}
                            value={Math.min(45, selected3D.base_height)}
                            onPointerDown={pushUndoSnapshot}
                            onChange={(e) => {
                              const nextBase = Number(e.target.value);
                              const patch: Partial<Building3DOverride> = {
                                base_height: nextBase,
                              };
                              if (nextBase >= selected3D.height) {
                                patch.height = Number((nextBase + 1).toFixed(1));
                              }
                              updateSelected3DField(patch);
                            }}
                            className="w-full accent-teal-700 cursor-pointer"
                          />
                        </div>
                      </div>

                      {/* Rotation Angle */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                          <span>มุมหมุนอาคาร</span>
                          <InlineNumberInput
                            value={selected3D.angle_deg}
                            min={-180}
                            max={180}
                            precision={1}
                            unit="°"
                            ariaLabel="มุมหมุนอาคาร (องศา)"
                            onCommit={(nextVal) =>
                              updateSelected3DField({ angle_deg: nextVal }, undefined, true)
                            }
                          />
                        </div>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={1}
                          value={Math.round(selected3D.angle_deg)}
                          onPointerDown={pushUndoSnapshot}
                          onChange={(e) =>
                            updateSelected3DField({ angle_deg: Number(e.target.value) })
                          }
                          className="w-full accent-teal-700 cursor-pointer"
                        />
                      </div>

                      {/* Per-Block Opacity / Transparency (10% - 100%) */}
                      {(() => {
                        const currentOpacityPct = Math.round(
                          normalizeBuildingOpacity(selected3D.opacity) * 100
                        );
                        return (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                              <span>ความทึบแสง</span>
                              <InlineNumberInput
                                value={currentOpacityPct}
                                min={10}
                                max={100}
                                precision={0}
                                unit="%"
                                ariaLabel="ความทึบแสง (เปอร์เซ็นต์)"
                                onCommit={(nextPct) =>
                                  updateSelected3DField(
                                    {
                                      opacity: normalizeBuildingOpacity(
                                        nextPct / 100
                                      ),
                                    },
                                    undefined,
                                    true
                                  )
                                }
                              />
                            </div>
                            <input
                              type="range"
                              min={10}
                              max={100}
                              step={10}
                              value={currentOpacityPct}
                              onPointerDown={pushUndoSnapshot}
                              onChange={(e) =>
                                updateSelected3DField({
                                  opacity: normalizeBuildingOpacity(
                                    Number(e.target.value) / 100
                                  ),
                                })
                              }
                              className="w-full accent-teal-700 cursor-pointer"
                            />
                            <div className="grid grid-cols-4 gap-1">
                              {[100, 70, 50, 30].map((pct) => {
                                const active = currentOpacityPct === pct;
                                return (
                                  <button
                                    key={`op-preset-${pct}`}
                                    type="button"
                                    onClick={() =>
                                      updateSelected3DField(
                                        { opacity: pct / 100 },
                                        undefined,
                                        true
                                      )
                                    }
                                    className={`h-6 rounded-md border text-[11px] font-medium tabular-nums transition-colors cursor-pointer ${active
                                      ? "bg-slate-900 border-slate-900 text-white"
                                      : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                                      }`}
                                  >
                                    {pct}%
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Complete 6-Way Precision Nudge (4 Horizontal + Vertical Up/Down) & Click-to-Move */}
                      <div className="space-y-2 pt-1 border-t border-slate-100">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-700">
                            ขยับตำแหน่งละเอียด
                          </span>
                          <div className="inline-flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
                            {[0.5, 1, 2].map((step) => (
                              <button
                                key={`nudge-${step}`}
                                type="button"
                                onClick={() => setNudgeStepM(step)}
                                className={`px-2 py-0.5 rounded-md text-[11px] font-medium tabular-nums transition-colors cursor-pointer ${nudgeStepM === step
                                  ? "bg-white text-slate-900 shadow-2xs"
                                  : "text-slate-600 hover:text-slate-900"
                                  }`}
                              >
                                {step} ม.
                              </button>
                            ))}
                            <InlineNumberInput
                              value={nudgeStepM}
                              min={0.1}
                              max={20}
                              precision={1}
                              unit=" ม."
                              ariaLabel="ระยะขยับ (เมตร)"
                              onCommit={(val) => setNudgeStepM(val)}
                              className="text-[11px] px-1"
                            />
                          </div>
                        </div>

                        {/* Horizontal 4-Way Nudge */}
                        <div className="grid grid-cols-4 gap-1.5">
                          <button
                            type="button"
                            onClick={() => nudgeSelected3D(nudgeStepM, 0)}
                            className="h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                            title={`เลื่อนขึ้นเหนือ ${nudgeStepM} ม.`}
                            aria-label={`เลื่อนขึ้นเหนือ ${nudgeStepM} เมตร`}
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeSelected3D(-nudgeStepM, 0)}
                            className="h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                            title={`เลื่อนลงใต้ ${nudgeStepM} ม.`}
                            aria-label={`เลื่อนลงใต้ ${nudgeStepM} เมตร`}
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeSelected3D(0, -nudgeStepM)}
                            className="h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                            title={`เลื่อนซ้ายตะวันตก ${nudgeStepM} ม.`}
                            aria-label={`เลื่อนซ้ายตะวันตก ${nudgeStepM} เมตร`}
                          >
                            <ArrowLeft className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeSelected3D(0, nudgeStepM)}
                            className="h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                            title={`เลื่อนขวาตะวันออก ${nudgeStepM} ม.`}
                            aria-label={`เลื่อนขวาตะวันออก ${nudgeStepM} เมตร`}
                          >
                            <ArrowRight className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Vertical Elevation Nudge (Up / Down preserving exact thickness) */}
                        <div className="space-y-1">
                          <span className="block text-[11px] font-medium text-slate-400">
                            แนวตั้ง (สูง / ต่ำ)
                          </span>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => nudgeSelected3DVertical(nudgeStepM)}
                              title={`ยกสูงขึ้น +${nudgeStepM} ม. (คงความหนาบล็อก)`}
                              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <ArrowUpFromLine className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span>สูงขึ้น</span>
                            </button>
                            <button
                              type="button"
                              disabled={(selected3D.base_height ?? 0) <= 0}
                              onClick={() => nudgeSelected3DVertical(-nudgeStepM)}
                              title={`ลดระดับลง -${nudgeStepM} ม. (คงความหนาบล็อก)`}
                              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
                            >
                              <ArrowDownToLine className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span>ต่ำลง</span>
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setClickToPlace3D(false);
                            setClickToMove3D((prev) => !prev);
                          }}
                          className={`w-full h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${clickToMove3D
                            ? "bg-amber-500 border-amber-600 text-white"
                            : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                            }`}
                        >
                          {clickToMove3D
                            ? "คลิกบนแผนที่เพื่อย้ายมาวางจุดนั้น..."
                            : "คลิกบนแผนที่เพื่อย้ายจุดกึ่งกลาง"}
                        </button>
                      </div>

                      {/* Wall Map MRU Color Swatch Palette + Color Picker */}
                      <StudioColorPalette
                        currentColor={selected3D.color || "#E2E8F0"}
                        recentColors={recentColors3D}
                        presetLabels={WALL_MAP_COLOR_LABELS}
                        onBeforePick={pushUndoSnapshot}
                        onPreviewColor={(color) =>
                          updateSelected3DField({ color })
                        }
                        onSelectSwatch={(color) =>
                          updateSelected3DField({ color }, undefined, true)
                        }
                        onCommitRecentColor={recordRecentColor3D}
                      />

                      {/* Delete / Reset Selected Building */}
                      <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={handleDeleteSelected3D}
                          className="min-h-[38px] px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-[#BE123C] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>ลบบล็อกนี้</span>
                        </button>
                        {!selected3DIsCustom && (
                          <button
                            type="button"
                            onClick={handleResetSelected3D}
                            className="min-h-[38px] px-3 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>รีเซ็ตตึกนี้</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelected3D(null);
                            setEditVertices3D(false);
                          }}
                          className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer"
                        >
                          ปิด
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </aside>
      )
      }

      {/* Floating Draw New Covered Walkway 3D Bar (Teal Accent — distinct from Orange arrival points) */}
      {
        isDrawingWalkway && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-[460] rounded-2xl bg-white/98 backdrop-blur-md border border-teal-300 shadow-2xl px-4 py-2.5 flex items-center gap-2.5 flex-wrap max-w-[94vw]">
            <div className="flex items-center gap-2 text-xs font-bold text-teal-800">
              <Umbrella className="w-4 h-4 text-[#0F766E] shrink-0" />
              <span>
                กำลังวาดหลังคาทางเดิน 3D ({draftWalkwayPoints.length} จุด) — คลิกบนแผนที่เพื่อวางแนว
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDraftWalkwayPoints((prev) => prev.slice(0, -1))}
                disabled={draftWalkwayPoints.length === 0}
                className="h-8 px-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 disabled:opacity-40 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                ย้อนจุด
              </button>
              <button
                type="button"
                onClick={handleSaveDraftWalkway}
                disabled={draftWalkwayPoints.length < 2}
                className="h-8 px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>สร้างหลังคา 3D</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsDrawingWalkway(false);
                  setDraftWalkwayPoints([]);
                }}
                className="h-8 px-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        )
      }

      {/* Compact Floating Inspector for Selected Orange Walkway */}
      {
        selectedWalkway && !isDrawingWalkway && (
          <div className="absolute bottom-4 left-4 z-[460] w-80 max-w-[calc(100vw-24px)] rounded-2xl bg-white/98 backdrop-blur-md border border-orange-200 shadow-2xl p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-orange-100 text-orange-700 flex items-center justify-center shrink-0">
                  <Umbrella className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-heading text-xs font-bold text-[#0F172A] truncate">
                    แก้ไขเส้นทางเดินสีส้ม
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {selectedWalkway.coordinates.length} จุดควบคุม · ลากจุดเพื่อดัดเส้น
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedWalkway(null)}
                aria-label="ปิดหน้าต่างแก้ไขเส้นส้ม"
                className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">
                ชื่อ / ป้ายกำกับเส้นทาง
              </label>
              <input
                type="text"
                value={selectedWalkway.name}
                onChange={(e) =>
                  upsertWalkwayLine({ ...selectedWalkway, name: e.target.value })
                }
                placeholder="เช่น ทางเชื่อมอาคารมีหลังคา"
                className="w-full h-9 px-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-orange-500"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                <span>ความหนาเส้นส้ม</span>
                <span className="font-mono text-orange-700">
                  {(selectedWalkway.width_m ?? 4.5).toFixed(1)} px
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={10}
                step={0.5}
                value={selectedWalkway.width_m ?? 4.5}
                onChange={(e) =>
                  upsertWalkwayLine({
                    ...selectedWalkway,
                    width_m: Number(e.target.value),
                  })
                }
                className="w-full accent-orange-600 cursor-pointer"
              />
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed bg-orange-50/70 border border-orange-100 rounded-xl px-2.5 py-1.5">
              ลากจุดสีส้มเพื่อย้าย · คลิกปุ่ม <strong>+</strong> กึ่งกลางเส้นเพื่อเพิ่มมุม · คลิกขวาที่จุดเพื่อลบมุม
            </p>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={handleDeleteSelectedWalkway}
                className="h-9 px-2.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>ลบเส้นนี้</span>
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedWalkway(null)}
                  className="h-9 px-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={() => handleSave3DOverrides()}
                  disabled={isSaving3D}
                  className="h-9 px-3 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  {isSaving3D ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>บันทึกเส้นส้ม</span>
                </button>
              </div>
            </div>
          </div>
        )
      }

      {/* Floating Collapsible Survey Tracks Panel when Mode 5 is active */}
      {
        showSurveys && (
          <aside className="absolute top-[70px] right-14 bottom-3 z-[425] w-80 max-w-[calc(100vw-24px)] rounded-2xl bg-white/97 backdrop-blur-md border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Route className="w-4 h-4 text-orange-500" />
                <h2 className="font-heading text-sm font-bold text-[#0F172A]">
                  รอยเดินสำรวจ ({surveys.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowSurveys(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                aria-label="ปิดแผง Survey Tracks"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70 text-[11px] font-bold">
              <span className="text-slate-600">
                แสดงอยู่ {visibleSurveyIds.length}/{surveys.length} เส้น
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleSurveyIds(surveys.map((s) => s.id))}
                  className="text-[#0F766E] hover:underline cursor-pointer"
                >
                  เลือกทั้งหมด
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setVisibleSurveyIds([])}
                  className="text-slate-500 hover:underline cursor-pointer"
                >
                  ซ่อนทั้งหมด
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {surveys.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  ยังไม่มีรอยเดินสำรวจในระบบ สามารถบันทึกได้จากหน้า
                  &ldquo;เก็บพิกัดภาคสนาม&rdquo;
                </p>
              ) : (
                surveys.map((track) => {
                  const checked = visibleSurveyIds.includes(track.id);
                  const isCompleted = track.status === "completed";
                  const isSplitting = splitTrackId === track.id;
                  const ptCount = Array.isArray(track.points_json)
                    ? track.points_json.length
                    : 0;
                  return (
                    <div
                      key={track.id}
                      className={`rounded-xl border p-2.5 space-y-1.5 transition-colors ${isSplitting
                        ? "border-sky-400 bg-sky-50/80 ring-2 ring-sky-400/20"
                        : checked
                          ? "border-slate-200 bg-white"
                          : "border-slate-100 bg-slate-50/60 opacity-70"
                        }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleSurveyVisible(track.id)}
                          aria-label={`แสดงรอยเดิน ${track.name}`}
                          className="w-4 h-4 mt-0.5 accent-[#0F766E] shrink-0 cursor-pointer"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                              style={{
                                backgroundColor: track.color_hex || "#F97316",
                              }}
                            />
                            <p className="text-xs font-bold text-[#0F172A] truncate">
                              {track.name}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${isCompleted
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-amber-100 text-amber-800"
                                }`}
                            >
                              {isCompleted ? "เสร็จแล้ว" : "กำลังทำ"}
                            </span>
                            {track.zone && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                {track.zone}
                              </span>
                            )}
                            <span className="text-[11px] text-slate-500">
                              {ptCount} จุด
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={ptCount < 3 || isSurveyBusy}
                            onClick={() => {
                              if (!checked) {
                                setVisibleSurveyIds((prev) => [...prev, track.id]);
                              }
                              setSplitTrackId((prev) =>
                                prev === track.id ? null : track.id
                              );
                            }}
                            title="ตัดแบ่งรอยเดินนี้เป็น 2 ท่อน"
                            aria-label={`ตัดแบ่งรอยเดิน ${track.name}`}
                            className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer disabled:opacity-35 ${isSplitting
                              ? "bg-sky-600 text-white"
                              : "hover:bg-sky-50 text-sky-700"
                              }`}
                          >
                            <Scissors className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              requestDeleteTarget({
                                type: "survey",
                                id: track.id,
                                label: `รอยเดินสำรวจ "${track.name}"`,
                              })
                            }
                            className="w-7 h-7 rounded-lg hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                            aria-label={`ลบรอยเดิน ${track.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {surveys.length >= 2 && (
              <div className="p-3 border-t border-slate-200 bg-slate-50/90">
                <button
                  type="button"
                  onClick={handleOpenMergeModal}
                  disabled={visibleSurveyIds.length < 2 || isSurveyBusy}
                  className="w-full min-h-[38px] px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-45 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <GitMerge className="w-4 h-4" />
                  <span>
                    รวมรอยเดินที่ติ๊กเลือก ({visibleSurveyIds.length} เส้น)
                  </span>
                </button>
              </div>
            )}
          </aside>
        )
      }

      {/* Merge Survey Tracks Modal */}
      {
        mergeModalOpen && (
          <div className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <GitMerge className="w-4 h-4 text-[#0F766E]" />
                  <h2 className="font-heading text-base font-bold text-[#0F172A]">
                    รวมรอยเดินสำรวจ ({visibleSurveyIds.length} เส้น)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setMergeModalOpen(false)}
                  className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form onSubmit={handleMergeSurveys} className="p-5 space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  ระบบจะเรียงต่อรอยเดินทั้ง {visibleSurveyIds.length} เส้นโดยจับคู่จุดปลายที่ใกล้กันที่สุดให้อัตโนมัติ
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ชื่อรอยเดินที่รวมแล้ว *
                  </label>
                  <input
                    type="text"
                    required
                    value={mergeName}
                    onChange={(e) => setMergeName(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    โซนพื้นที่ (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    value={mergeZone}
                    onChange={(e) => setMergeZone(e.target.value)}
                    placeholder="เช่น โซนแกนกลาง รพ."
                    className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mergeDeleteOriginals}
                    onChange={(e) => setMergeDeleteOriginals(e.target.checked)}
                    className="w-4 h-4 accent-[#0F766E]"
                  />
                  <span>ลบรอยเดินต้นฉบับทั้ง {visibleSurveyIds.length} เส้นหลังรวมสำเร็จ</span>
                </label>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setMergeModalOpen(false)}
                    className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={isSurveyBusy}
                    className="min-h-[40px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {isSurveyBusy && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    <span>รวมเป็นเส้นเดียว</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )
      }

      {/* Clone Draft Version Modal */}
      {
        cloneModalOpen && (
          <div className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-heading text-base font-bold text-[#0F172A]">
                  คัดลอกแผนที่เป็นฉบับร่างใหม่ (Clone Draft)
                </h2>
                <button
                  type="button"
                  onClick={() => setCloneModalOpen(false)}
                  className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form onSubmit={handleCloneVersion} className="p-5 space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  ระบบจะคัดลอกจุดอาคาร เส้นเชื่อม และโมเดล 3D ทั้งหมดจาก{" "}
                  <strong className="text-[#0F172A]">
                    {activeVersion?.name}
                  </strong>{" "}
                  ไปสร้างเป็นฉบับร่างใหม่ เพื่อให้แก้ไขและดูตัวอย่างได้โดยไม่กระทบผู้ใช้จริง
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ชื่อเวอร์ชันฉบับร่าง *
                  </label>
                  <input
                    type="text"
                    required
                    value={cloneName}
                    onChange={(e) => setCloneName(e.target.value)}
                    placeholder="เช่น ปรับปรุงเส้นทางอาคารใหม่ (v2)"
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    คำอธิบาย (ไม่บังคับ)
                  </label>
                  <textarea
                    rows={2}
                    value={cloneDesc}
                    onChange={(e) => setCloneDesc(e.target.value)}
                    placeholder="บันทึกเหตุผลการแก้ไข เช่น ชุดเส้นทางสำหรับผู้สูงอายุ"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-teal-50/70 border border-teal-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cloneKeepBuildingsOnly}
                    onChange={(e) => setCloneKeepBuildingsOnly(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#0F766E]"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-[#0F766E] block">
                      เก็บเฉพาะตึกสีเขียว (เริ่มวาดเส้นทางใหม่ทั้งหมด)
                    </span>
                    <span className="text-slate-600 block mt-0.5">
                      ข้อมูลตึกสีเขียว แผนก รูปภาพ และโมเดล 3D อยู่ครบทั้งหมด แต่จะไม่คัดลอกเส้นทางและจุดทางแยกเดิม เพื่อให้วาดชุดเส้นทางใหม่ได้อิสระ
                    </span>
                  </div>
                </label>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCloneModalOpen(false)}
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={isVersionBusy}
                    className="min-h-[42px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    {isVersionBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>สร้างฉบับร่าง</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )
      }

      {/* Edit / Delete Version Modal */}
      {
        editVersionModal && (
          <div className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-heading text-base font-bold text-[#0F172A]">
                  จัดการเวอร์ชัน #{editVersionModal.id}
                </h2>
                <button
                  type="button"
                  onClick={() => setEditVersionModal(null)}
                  className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form onSubmit={handleUpdateVersionMeta} className="p-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ชื่อเวอร์ชัน
                  </label>
                  <input
                    type="text"
                    required
                    value={editVersionModal.name}
                    onChange={(e) =>
                      setEditVersionModal((prev) =>
                        prev ? { ...prev, name: e.target.value } : null
                      )
                    }
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    คำอธิบาย
                  </label>
                  <textarea
                    rows={2}
                    value={editVersionModal.description}
                    onChange={(e) =>
                      setEditVersionModal((prev) =>
                        prev ? { ...prev, description: e.target.value } : null
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  {!editVersionModal.is_live ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isVersionBusy}
                        onClick={() =>
                          handleClearVersionPaths(editVersionModal.id)
                        }
                        title="ลบเฉพาะเส้นทางและจุดแยกสีน้ำเงิน โดยเก็บตึกสีเขียวไว้ครบทั้งหมด"
                        className="min-h-[38px] px-2.5 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-800 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>ล้างเส้นเดิม</span>
                      </button>
                      <button
                        type="button"
                        disabled={isVersionBusy}
                        onClick={() =>
                          handleDeleteDraftVersion(editVersionModal.id)
                        }
                        className="min-h-[38px] px-2.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>ลบฉบับร่าง</span>
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] font-semibold text-emerald-700">
                      เวอร์ชันใช้งานจริง (ลบไม่ได้)
                    </span>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditVersionModal(null)}
                      className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="submit"
                      disabled={isVersionBusy}
                      className="min-h-[40px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {isVersionBusy && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>บันทึก</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )
      }

      {/* Top-Bar "+ วางตึก 3D" Modal (Select DB Building or Quick-Create by Name) */}
      {placeBuildingModalCoord && (
        <PlaceBuildingModal
          lat={placeBuildingModalCoord.lat}
          lng={placeBuildingModalCoord.lng}
          versionId={activeVersionId}
          buildings={dbBuildings}
          categories={categories}
          placed3DNodeIds={placed3DNodeIds}
          showToast={showToast}
          onClose={() => {
            setPlaceBuildingModalCoord(null);
            setIsPlacingDBBuilding(false);
            setMode("select");
          }}
          onPlaceExisting={(building) => {
            handleAddBlock3D(
              false,
              placeBuildingModalCoord.lat,
              placeBuildingModalCoord.lng,
              false,
              building
            );
            setPlaceBuildingModalCoord(null);
            setIsPlacingDBBuilding(false);
            setMode("select");
          }}
          onCreateAndPlace={(created) => {
            setNodes((prev) => [...prev, created]);
            handleAddBlock3D(
              false,
              placeBuildingModalCoord.lat,
              placeBuildingModalCoord.lng,
              false,
              created
            );
            setPlaceBuildingModalCoord(null);
            setIsPlacingDBBuilding(false);
            setMode("select");
          }}
        />
      )}

      {/* Add / Edit Node Modal */}
      {
        nodeModal && (
          <div className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden">
              {/* Sticky Header */}
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0 bg-white">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-3.5 h-3.5 rounded-full border-2 border-white shadow-xs shrink-0 ${
                      nodeModal.is_building
                        ? "bg-[#0F766E]"
                        : nodeModal.node_type === "building_entrance"
                          ? "bg-[#F97316] ring-1 ring-orange-400"
                          : "bg-[#2563EB]"
                    }`}
                  />
                  <div className="min-w-0">
                    <h2 className="font-heading text-base font-bold text-[#0F172A] truncate">
                      {nodeModal.id
                        ? nodeModal.is_building
                          ? `ข้อมูลอาคาร #${nodeModal.id}`
                          : nodeModal.node_type === "building_entrance"
                            ? `แก้ไขจุดหมาย #${nodeModal.id}`
                            : `แก้ไขจุดเส้นทาง #${nodeModal.id}`
                        : "เพิ่มจุดเส้นทางใหม่"}
                    </h2>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setNodeModal(null)}
                  aria-label="ปิดหน้าต่าง"
                  className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form
                onSubmit={handleSaveNode}
                className="flex flex-col flex-1 min-h-0"
              >
                <div className="p-5 space-y-4 overflow-y-auto flex-1">
                  {/* Green Building Center: Strictly Locked Indicator (No Blue/Orange Role Switcher) */}
                  {nodeModal.is_building ? (
                    <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-teal-50/80 border border-teal-200 text-xs font-semibold text-teal-900">
                      <Lock className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                      <span>จุดกึ่งกลางอาคาร (ล็อกตำแหน่งตามบล็อก 3D)</span>
                    </div>
                  ) : (
                    /* Blue / Orange Path Node: Prominent 1-Click 2-Color Role Switcher */
                    <div className="space-y-3">
                      <div>
                        <div className="text-xs font-bold text-slate-600 mb-2">
                          บทบาทของจุดบนเส้นทาง (คลิกสลับได้ทันที)
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            disabled={isSavingNode}
                            onClick={() => void handleQuickSwitchPathNodeRole("blue")}
                            className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                              nodeModal.node_type !== "building_entrance"
                                ? "border-[#2563EB] bg-blue-50/80 shadow-xs"
                                : "border-slate-200 bg-white hover:bg-slate-50"
                            }`}
                          >
                            <span className="w-3.5 h-3.5 mt-0.5 rounded-full bg-[#2563EB] border-2 border-white shadow-xs shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-bold text-[#0F172A]">
                                สีฟ้า — จุดเส้นทางเดิน
                              </span>
                              <span className="block text-[11px] text-slate-500 mt-0.5 leading-snug">
                                ทางเดินหรือทางแยกปกติ
                              </span>
                            </div>
                          </button>

                          <button
                            type="button"
                            disabled={isSavingNode}
                            onClick={() => void handleQuickSwitchPathNodeRole("orange")}
                            className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                              nodeModal.node_type === "building_entrance"
                                ? "border-[#F97316] bg-orange-50/85 shadow-xs"
                                : "border-slate-200 bg-white hover:bg-orange-50/40"
                            }`}
                          >
                            <span className="w-3.5 h-3.5 mt-0.5 rounded-full bg-[#F97316] border-2 border-white ring-1 ring-orange-400 shrink-0" />
                            <div className="min-w-0">
                              <span className="block text-xs font-bold text-[#0F172A]">
                                สีส้ม — จุดหมาย (จุดถึงอาคาร)
                              </span>
                              <span className="block text-[11px] text-slate-500 mt-0.5 leading-snug">
                                จุดสิ้นสุดเส้นทางหน้าประตูตึก
                              </span>
                            </div>
                          </button>
                        </div>
                      </div>

                      {nodeModal.node_type === "building_entrance" && (
                        <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-3.5 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-orange-950">
                              เลือกอาคารปลายทาง
                            </span>
                            <span className="text-[11px] font-medium text-orange-800/80">
                              พิมพ์ชื่อเพื่อค้นหาได้ทันที
                            </span>
                          </div>
                          <SearchableBuildingSelect
                            buildings={nodes.filter(
                              (node) =>
                                node.is_building && node.id !== nodeModal.id
                            )}
                            value={nodeModal.building_node_id}
                            disabled={isSavingNode}
                            referenceLat={nodeModal.lat}
                            referenceLng={nodeModal.lng}
                            placeholder="พิมพ์ชื่ออาคาร เช่น ตึก 8 ชั้น, ฉุกเฉิน, รังสี..."
                            canSyncFromLive={Boolean(
                              activeVersion && !activeVersion.is_live
                            )}
                            isSyncingFromLive={isSyncingBuildings}
                            onSyncFromLive={handleManualSyncBuildingsFromLive}
                            onChange={(nextId) => {
                              void handleQuickSwitchPathNodeRole("orange", nextId);
                            }}
                          />
                          <p className="text-[11px] text-orange-900/80 leading-relaxed">
                            ระบบจะเชื่อมเส้นประสีส้มไปยังจุดกึ่งกลางอาคารที่เลือกโดยอัตโนมัติ และรักษาเส้นทางเดินสีฟ้าเดิมทั้งหมดไว้
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Name */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      {nodeModal.is_building
                        ? "ชื่ออาคาร"
                        : "ชื่อจุด (ไม่บังคับ)"}
                    </label>
                    <input
                      type="text"
                      value={nodeModal.name}
                      onChange={(e) =>
                        setNodeModal((prev) =>
                          prev ? { ...prev, name: e.target.value } : null
                        )
                      }
                      placeholder={
                        nodeModal.is_building
                          ? "เช่น ตึก 8 ชั้น (อาคารหลักกลาง)"
                          : nodeModal.node_type === "building_entrance"
                            ? "เช่น ประตูหน้าอาคาร, ทางเข้าฝั่งตะวันออก (เว้นว่างได้)"
                            : "เช่น ทางแยกหน้าป้อม รปภ. (เว้นว่างได้)"
                      }
                      className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>

                  {/* Lat / Lng (Compact row; locked for Green Building Centers) */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                        Latitude
                      </label>
                      <input
                        type="number"
                        step="any"
                        required
                        disabled={nodeModal.is_building}
                        value={nodeModal.lat}
                        onChange={(e) =>
                          setNodeModal((prev) =>
                            prev ? { ...prev, lat: Number(e.target.value) } : null
                          )
                        }
                        className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-700 disabled:opacity-65 disabled:cursor-not-allowed focus:bg-white focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                        Longitude
                      </label>
                      <input
                        type="number"
                        step="any"
                        required
                        disabled={nodeModal.is_building}
                        value={nodeModal.lng}
                        onChange={(e) =>
                          setNodeModal((prev) =>
                            prev ? { ...prev, lng: Number(e.target.value) } : null
                          )
                        }
                        className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-700 disabled:opacity-65 disabled:cursor-not-allowed focus:bg-white focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                  </div>

                  {/* Building-only fields (Indoor Guide & Building Photo) — hidden for simple Blue/Orange path nodes */}
                  {nodeModal.is_building && (
                    <>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1.5">
                          คำแนะนำการเดินภายในอาคาร (Indoor Guide)
                        </label>
                        <textarea
                          rows={3}
                          value={nodeModal.indoor_guide}
                          onChange={(e) =>
                            setNodeModal((prev) =>
                              prev
                                ? { ...prev, indoor_guide: e.target.value }
                                : null
                            )
                          }
                          placeholder="เช่น เข้าประตูหลักแล้วขึ้นลิฟต์ด้านขวา ชั้น 1 ห้องยา, ชั้น 2 MICU"
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="block text-xs font-bold text-slate-700">
                          รูปภาพหน้าอาคาร
                        </label>
                        <div className="flex items-center gap-2">
                          <label className="h-10 px-3.5 rounded-xl bg-slate-100 hover:bg-teal-50 border border-slate-200 hover:border-teal-300 text-xs font-semibold text-slate-800 inline-flex items-center gap-2 cursor-pointer transition-colors">
                            {isUploadingImage ? (
                              <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
                            ) : (
                              <Upload className="w-4 h-4 text-[#0F766E]" />
                            )}
                            <span>
                              {isUploadingImage ? "กำลังอัปโหลด..." : "อัปโหลดรูปภาพ"}
                            </span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/gif"
                              onChange={handleUploadImage}
                              disabled={isUploadingImage}
                              className="hidden"
                            />
                          </label>
                          {nodeModal.image_url && (
                            <button
                              type="button"
                              onClick={() =>
                                setNodeModal((prev) =>
                                  prev ? { ...prev, image_url: "" } : null
                                )
                              }
                              className="h-10 px-3 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              ลบรูปภาพ
                            </button>
                          )}
                        </div>

                        {nodeModal.image_url && (
                          <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={nodeModal.image_url}
                              alt="ตัวอย่างภาพหน้าอาคาร"
                              className="w-full h-36 object-cover"
                            />
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Sticky Footer */}
                <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
                  <div>
                    {nodeModal.id !== null && !nodeModal.is_building && (
                      <button
                        type="button"
                        disabled={isSavingNode}
                        onClick={() => {
                          const nodeId = nodeModal.id;
                          const nodeName = nodeModal.name;
                          if (nodeId === null) return;
                          setNodeModal(null);
                          void requestDeleteTarget({
                            type: "node",
                            id: nodeId,
                            label: `จุด #${nodeId} ${nodeName || "(จุดเส้นทาง)"}`,
                          });
                        }}
                        className="h-10 px-3 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>ลบจุดนี้</span>
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setNodeModal(null)}
                      className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      ปิด
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingNode}
                      className="h-10 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {isSavingNode && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>บันทึกข้อมูล</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )
      }

      {/* Edit Edge Attributes & Closure Modal (Mode 3) */}
      {
        edgeModal && (
          <div className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h2 className="font-heading text-base font-bold text-[#0F172A]">
                    แก้ไขคุณสมบัติเส้นทาง #{edgeModal.id}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    จุด #{edgeModal.from_node} ↔ จุด #{edgeModal.to_node} (ระยะทาง{" "}
                    {Math.round(edgeModal.distance_m)} ม.)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEdgeModal(null)}
                  className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveEdge} className="p-5 space-y-4">
                {/* Active / Closed Status */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setEdgeModal((prev) =>
                        prev ? { ...prev, is_active: true } : null
                      )
                    }
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${edgeModal.is_active
                      ? "bg-[#0F766E] border-[#0F766E] text-white"
                      : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-teal-50"
                      }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>เปิดใช้งานปกติ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEdgeModal((prev) =>
                        prev ? { ...prev, is_active: false } : null
                      )
                    }
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${!edgeModal.is_active
                      ? "bg-[#BE123C] border-[#BE123C] text-white"
                      : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-rose-50"
                      }`}
                  >
                    <ShieldAlert className="w-4 h-4" />
                    <span>ปิดปรับปรุงชั่วคราว</span>
                  </button>
                </div>

                {/* Closure reason when closed */}
                {!edgeModal.is_active && (
                  <div>
                    <label className="block text-xs font-bold text-[#BE123C] mb-1">
                      เหตุผลที่ปิดเส้นทาง (closure_reason)
                    </label>
                    <input
                      type="text"
                      value={edgeModal.closure_reason}
                      onChange={(e) =>
                        setEdgeModal((prev) =>
                          prev ? { ...prev, closure_reason: e.target.value } : null
                        )
                      }
                      placeholder="เช่น ซ่อมแซมทางเดิน / ก่อสร้างหลังคาเชื่อมอาคาร"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-rose-50/50 border border-rose-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#BE123C]"
                    />
                  </div>
                )}

                {/* Edge Attributes */}
                <div className="space-y-2 rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={edgeModal.is_wheelchair_friendly}
                      onChange={(e) =>
                        setEdgeModal((prev) =>
                          prev
                            ? { ...prev, is_wheelchair_friendly: e.target.checked }
                            : null
                        )
                      }
                      className="w-4 h-4 accent-[#0F766E]"
                    />
                    <Accessibility className="w-4 h-4 text-[#0F766E]" />
                    <span>รองรับรถเข็นผู้ป่วย (Wheelchair Friendly)</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={edgeModal.is_covered}
                      onChange={(e) =>
                        setEdgeModal((prev) =>
                          prev ? { ...prev, is_covered: e.target.checked } : null
                        )
                      }
                      className="w-4 h-4 accent-sky-600"
                    />
                    <Umbrella className="w-4 h-4 text-sky-600" />
                    <span>ทางเชื่อมมีหลังคา(is_covered)</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={edgeModal.is_indoor_passthrough}
                      onChange={(e) =>
                        setEdgeModal((prev) =>
                          prev
                            ? { ...prev, is_indoor_passthrough: e.target.checked }
                            : null
                        )
                      }
                      className="w-4 h-4 accent-violet-600"
                    />
                    <Building2 className="w-4 h-4 text-violet-600" />
                    <span>เดินทะลุภายในอาคาร (is_indoor_passthrough)</span>
                  </label>
                </div>

                {/* Instruction */}
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    คำอธิบายทางเดิน (Instruction)
                  </label>
                  <input
                    type="text"
                    value={edgeModal.instruction}
                    onChange={(e) =>
                      setEdgeModal((prev) =>
                        prev ? { ...prev, instruction: e.target.value } : null
                      )
                    }
                    placeholder="เช่น เดินตรงตามทางเชื่อมมีหลังคา ผ่านร้านกาแฟ"
                    className="w-full min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEdgeModal(null)}
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingEdge}
                    className="min-h-[42px] px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    {isSavingEdge && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>บันทึกเส้นทาง</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )
      }

      {/* Keyboard Shortcuts Cheat Sheet Modal (?) */}
      {
        shortcutsHelpOpen && (
          <div
            className="fixed inset-0 z-[920] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShortcutsHelpOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label="คีย์ลัดการแก้ไขแผนที่ 3D"
          >
            <div
              className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Keyboard className="w-4 h-4 text-[#0F766E]" />
                  <h3 className="font-heading text-sm font-bold text-[#0F172A]">
                    คีย์ลัดหน้าแก้ไขแผนที่ 3D
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShortcutsHelpOpen(false)}
                  className="w-8 h-8 rounded-lg hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer"
                  aria-label="ปิดหน้าต่างคีย์ลัด"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs max-h-[75vh] overflow-y-auto">
                <div className="space-y-2">
                  <p className="font-bold text-[#0F766E] uppercase tracking-wide text-[11px]">
                    จัดการงาน
                  </p>
                  {[
                    ["Ctrl + S", "บันทึกงาน 3D และเส้นที่วาดค้างไว้"],
                    ["Ctrl + Z", "เลิกทำ (Undo)"],
                    ["Ctrl + Y", "ทำซ้ำ (Redo)"],
                    ["Ctrl + D", "คัดลอกกลุ่ม / บล็อก 3D ที่เลือก"],
                    ["Ctrl + G", "รวมกลุ่มชิ้นส่วนที่เลือก (>= 2 ชิ้น)"],
                    ["Ctrl + Shift + G", "แยกกลุ่มที่เลือกเป็นชิ้นอิสระ"],
                    ["Delete", "ลบวัตถุ / กลุ่มที่เลือก"],
                    ["Esc", "ยกเลิกการเลือก / กลับโหมดเมาส์"],
                  ].map(([key, desc]) => (
                    <div key={key} className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">{desc}</span>
                      <kbd className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-[11px] font-bold text-slate-800 shrink-0">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <p className="font-bold text-[#0F766E] uppercase tracking-wide text-[11px]">
                    สลับเครื่องมือ & มุมมอง
                  </p>
                  {[
                    ["V", "โหมดเมาส์ (เลือก / แก้ไข)"],
                    ["R", "เปิด/ปิด โหมดเฉพาะเส้นทาง (ทะลุบล็อก 3D)"],
                    ["H", "ปิด/แสดงจุดทั้งหมด (คงเส้นทางไว้)"],
                    ["N", "เพิ่มหมุดโหนด (+)"],
                    ["L", "เชื่อมเส้นทางเดิน"],
                    ["W", "วาดเส้นทางเดินสีส้ม"],
                    ["B", "เลือกตึกวางบล็อก 3D"],
                    ["P", "ดัดจุดมุม Polygon"],
                    ["S", "เปิด/ปิด ดาวเทียม"],
                    ["Tab", "ซ่อน / แสดงแผง 3D Studio"],
                    ["F", "เต็มจอ / ซ่อนแถบเมนูซ้าย"],
                    ["Q / E", "หมุนมุมกล้องซ้าย / ขวา"],
                  ].map(([key, desc]) => (
                    <div key={key} className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">{desc}</span>
                      <kbd className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-[11px] font-bold text-slate-800 shrink-0">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>

                <div className="sm:col-span-2 pt-2 border-t border-slate-100 space-y-2">
                  <p className="font-bold text-[#0F766E] uppercase tracking-wide text-[11px]">
                    ปรับแต่งบล็อก 3D ที่กำลังเลือก
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {[
                      ["↑ ↓ ← →", "ขยับตำแหน่ง 0.5 ม. (กด Shift = 2 ม.)"],
                      ["[ / ]", "หมุนองศา 1° (กด Shift = 5°)"],
                      ["+ / -", "เพิ่ม / ลดความสูงตึกทีละ 1 ม."],
                      ["?", "เปิด / ปิดหน้าต่างคีย์ลัดนี้"],
                    ].map(([key, desc]) => (
                      <div key={key} className="flex items-center justify-between gap-2">
                        <span className="text-slate-600">{desc}</span>
                        <kbd className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-[11px] font-bold text-slate-800 shrink-0">
                          {key}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      }
      {/* Unified Viewer -> Edit Confirmation Modal (LIVE & DRAFT) */}
      {editConfirmModalOpen && activeVersion && (
        <div
          className={`fixed inset-0 z-[930] ${CONFIRM_DIALOG_CLASSES.backdrop} flex items-center justify-center p-4`}
          onClick={() => {
            if (!isVersionBusy) setEditConfirmModalOpen(false);
          }}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="edit-confirm-modal-title"
        >
          <div
            className={`relative ${CONFIRM_DIALOG_CLASSES.panel} max-h-[90vh] overflow-y-auto`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={isVersionBusy}
              onClick={() => {
                if (!isVersionBusy) setEditConfirmModalOpen(false);
              }}
              aria-label="ปิดหน้าต่าง"
              className="absolute top-4 right-4 w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {isLiveLocked ? (
              <div>
                <div className={`${CONFIRM_DIALOG_CLASSES.headerRow} pr-8`}>
                  <div
                    className={`${CONFIRM_DIALOG_CLASSES.iconBox} bg-amber-50 border-amber-200 text-amber-600`}
                  >
                    <ShieldAlert className="w-5 h-5" strokeWidth={2} />
                  </div>

                  <h3
                    id="edit-confirm-modal-title"
                    className={CONFIRM_DIALOG_CLASSES.title}
                  >
                    แก้ไขแผนที่ใช้งานจริง?
                  </h3>
                </div>

                <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 shrink-0" />
                  <span
                    className="min-w-0 truncate text-[15px] leading-normal font-semibold text-[#15221E]"
                    title={activeVersion.name}
                  >
                    {formatLiveVersionDisplayName(activeVersion.name)}
                  </span>
                  <span className="text-slate-300 shrink-0">•</span>
                  <span className="shrink-0 text-[13px] font-medium text-[#475569]">
                    กำลังแสดงหน้าผู้ใช้
                  </span>
                </div>

                <div className="mt-5 space-y-2.5">
                  <button
                    type="button"
                    disabled={isVersionBusy}
                    onClick={() => void handleQuickCreateDraftFromLive()}
                    className="w-full min-h-[42px] px-5 py-2.5 rounded-xl bg-[#0D665F] hover:bg-[#0A524C] disabled:opacity-60 disabled:pointer-events-none text-white text-[15px] font-semibold shadow-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    {isVersionBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Copy className="w-4 h-4 shrink-0" />
                    )}
                    <span>สร้างฉบับร่างเพื่อแก้ไข</span>
                    <span className="bg-white/20 text-[12px] font-semibold px-2 py-0.5 rounded-full">
                      แนะนำ
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isVersionBusy}
                    onClick={() => {
                      setEditConfirmModalOpen(false);
                      setLiveEditUnlocked(true);
                      setLiveWarningDismissed(false);
                      setWorkspaceMode("edit");
                    }}
                    className="w-full min-h-[42px] px-5 py-2.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100/80 disabled:opacity-60 disabled:pointer-events-none text-amber-800 text-[15px] font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Unlock className="w-4 h-4 shrink-0" />
                    <span>แก้ไขแมพจริง (LIVE)</span>
                  </button>

                  <button
                    type="button"
                    disabled={isVersionBusy}
                    onClick={() => setEditConfirmModalOpen(false)}
                    className={`w-full ${CONFIRM_DIALOG_CLASSES.cancelButton}`}
                  >
                    ยกเลิก
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <div className={`${CONFIRM_DIALOG_CLASSES.headerRow} pr-8`}>
                  <div
                    className={`${CONFIRM_DIALOG_CLASSES.iconBox} bg-[#E6F3EF] border-[#BFE0D7] text-[#0D665F]`}
                  >
                    <Pencil className="w-5 h-5" strokeWidth={2} />
                  </div>

                  <h3
                    id="edit-confirm-modal-title"
                    className={CONFIRM_DIALOG_CLASSES.title}
                  >
                    เข้าสู่โหมดแก้ไข?
                  </h3>
                </div>

                <div className="mt-4 flex items-center gap-2.5 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 min-w-0">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[12.5px] font-semibold shrink-0 ${
                      activeVersion.is_live
                        ? "bg-emerald-100/80 text-emerald-900 border border-emerald-200"
                        : "bg-amber-100/80 text-amber-900 border border-amber-200"
                    }`}
                  >
                    {activeVersion.is_live ? "LIVE" : "ฉบับร่าง"}
                  </span>
                  <span
                    className="min-w-0 truncate text-[15px] leading-normal font-semibold text-[#15221E]"
                    title={activeVersion.name}
                  >
                    {formatLiveVersionDisplayName(activeVersion.name)}
                  </span>
                </div>

                <div className={CONFIRM_DIALOG_CLASSES.footer}>
                  <button
                    type="button"
                    disabled={isVersionBusy}
                    onClick={() => setEditConfirmModalOpen(false)}
                    className={CONFIRM_DIALOG_CLASSES.cancelButton}
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    disabled={isVersionBusy}
                    onClick={() => {
                      setEditConfirmModalOpen(false);
                      setWorkspaceMode("edit");
                    }}
                    className={`${CONFIRM_DIALOG_CLASSES.confirmButtonBase} bg-[#0D665F] hover:bg-[#0A524C]`}
                  >
                    ยืนยันเข้าแก้ไข
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <GraphHealthModal
        open={graphHealthOpen}
        onClose={() => setGraphHealthOpen(false)}
        nodes={nodes}
        edges={edges}
        report={graphHealthReport}
        versionName={activeVersion?.name}
        onFocusLocation={({ lat, lng }) => {
          setMapFocusTarget({ lat, lng, seq: Date.now() });
        }}
      />
    </div >
  );
}
