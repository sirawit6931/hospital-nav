"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import { useAdminToast } from "@/components/providers/AdminToastProvider";
import { useUnsavedGuard } from "@/components/providers/UnsavedChangesProvider";
import {
  Accessibility,
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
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
  ExternalLink,
  Footprints,
  GitBranch,
  GitMerge,
  Globe,
  Info,
  Keyboard,
  Layers,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  MousePointer2,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  Pencil,
  Pentagon,
  Plus,
  Redo2,
  Repeat,
  RotateCcw,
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
import InlineNumberInput from "@/components/admin/InlineNumberInput";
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
  type Map3DOverridesPayload,
  type MapViewMode,
  type SakonHospital3DDataset,
  type WalkwayLineOverride,
} from "@/lib/hospital3d";
import { calculateDistanceMeters } from "@/lib/hospital";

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
  | { kind: "create_edge"; edgeId: number }
  | { kind: "update_edge"; before: MapEdge }
  | { kind: "delete_edge"; before: MapEdge }
  | { kind: "create_node"; nodeId: number }
  | { kind: "update_node"; before: MapNode }
  | { kind: "delete_node"; before: MapNode };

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

  const [mode, setMode] = useState<AdminEditorMode>("select");
  const [showSurveys, setShowSurveys] = useState(false);

  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [edges, setEdges] = useState<MapEdge[]>([]);
  const [surveys, setSurveys] = useState<SurveyTrack[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);

  // Map Versioning state (Live / Clone Draft / Switch Live)
  const [versions, setVersions] = useState<MapVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<number | null>(null);
  const activeVersion = useMemo(
    () => versions.find((v) => v.id === activeVersionId) ?? versions[0] ?? null,
    [versions, activeVersionId]
  );
  // LIVE versions default to Read-Only until admin explicitly confirms live editing
  const [liveEditUnlocked, setLiveEditUnlocked] = useState(false);
  const isLiveEditing = Boolean(activeVersion?.is_live && liveEditUnlocked);
  const isReadOnly = Boolean(activeVersion?.is_live && !liveEditUnlocked);

  // Re-lock LIVE editing whenever switching map versions
  useEffect(() => {
    setLiveEditUnlocked(false);
  }, [activeVersionId]);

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
    if (typeof window === "undefined") return 340;
    try {
      const saved = Number(
        window.localStorage.getItem("sakon_admin_3d_inspector_w_v1")
      );
      return Number.isFinite(saved) && saved >= 280 && saved <= 540
        ? saved
        : 340;
    } catch {
      return 340;
    }
  });
  const [lockedIds, setLockedIds] = useState<Set<string>>(() => new Set());
  const [layerSearch, setLayerSearch] = useState("");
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
    const onMove = (me: PointerEvent) => {
      const delta = startX - me.clientX;
      const clamped = Math.max(280, Math.min(540, Math.round(startW + delta)));
      setInspectorWidth(clamped);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      try {
        window.localStorage.setItem(
          "sakon_admin_3d_inspector_w_v1",
          String(inspectorWidth)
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

  // Node add/edit modal state
  const [nodeModal, setNodeModal] = useState<NodeFormState | null>(null);
  const [focusNodeApplied, setFocusNodeApplied] = useState(false);
  const [isSavingNode, setIsSavingNode] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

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
  }, [nodes, focusNodeApplied]);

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
  const dbBuildings = useMemo(
    () => nodes.filter((n) => n.is_building),
    [nodes]
  );
  const placed3DNodeIds = useMemo(
    () => computePlaced3DBuildingNodeIds(dataset3D, overrides3D, dbBuildings),
    [dataset3D, overrides3D, dbBuildings]
  );
  const [selected3D, setSelected3D] = useState<Building3DOverride | null>(null);
  const [selected3DIsCustom, setSelected3DIsCustom] = useState(false);
  const [selected3DIsWing, setSelected3DIsWing] = useState(false);
  const [isSaving3D, setIsSaving3D] = useState(false);
  const [hasUnsaved3D, setHasUnsaved3D] = useState(false);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const saveSeqRef = useRef(0);
  const lastSavedOverrides3DRef = useRef<Map3DOverridesPayload>(
    EMPTY_MAP_3D_OVERRIDES
  );
  const overrides3DRef = useRef(overrides3D);
  useEffect(() => {
    overrides3DRef.current = overrides3D;
  }, [overrides3D]);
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
    }[]
  >([]);
  const [redoStack, setRedoStack] = useState<
    {
      overrides3D: Map3DOverridesPayload;
      selected3D: Building3DOverride | null;
      selected3DIsCustom: boolean;
      selected3DIsWing: boolean;
    }[]
  >([]);

  // Toast feedback (shared enterprise bottom-right stack)
  const { showToast } = useAdminToast();

  const loadVersionData = useCallback(
    async (versionId: number) => {
      setIsLoadingData(true);
      try {
        const [nodesRes, edgesRes, surveysRes, overridesRes] = await Promise.all([
          api.get<MapNode[]>("/api/admin/nodes", {
            params: { version_id: versionId },
          }),
          api.get<MapEdge[]>("/api/admin/edges", {
            params: { version_id: versionId },
          }),
          api.get<SurveyTrack[]>("/api/admin/surveys"),
          api
            .get<Map3DOverridesPayload>("/api/map-3d-overrides", {
              params: { version_id: versionId },
            })
            .catch(() => ({ data: EMPTY_MAP_3D_OVERRIDES })),
        ]);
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
        setSelected3D(null);
        setSelectedElementId(null);
        setSelectedWalkway(null);
        setIsDrawingWalkway(false);
        setDraftWalkwayPoints([]);
        setEditVertices3D(false);
        setPlacingElementKind(null);
        setSelectedSourceNodeId(null);
        setUndoStack([]);
        if (overridesRes.data) {
          const loadedPayload: Map3DOverridesPayload = {
            overrides: overridesRes.data.overrides || {},
            custom_parts: overridesRes.data.custom_parts || [],
            custom_elements: overridesRes.data.custom_elements || [],
            hidden_element_ids: overridesRes.data.hidden_element_ids || [],
            walkway_lines: overridesRes.data.walkway_lines || [],
            hidden_walkway_line_ids:
              overridesRes.data.hidden_walkway_line_ids || [],
          };
          lastSavedOverrides3DRef.current =
            cloneOverridesSnapshot(loadedPayload);
          setOverrides3D(loadedPayload);
          setHasUnsaved3D(false);
        }
      } catch (err) {
        showToast("error", extractApiError(err, "ไม่สามารถโหลดข้อมูลแผนที่ได้"));
      } finally {
        setIsLoadingData(false);
      }
    },
    [showToast]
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
          setActiveVersionId(targetVer.id);
          await loadVersionData(targetVer.id);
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

  // Guard browser refresh/close and Admin Sidebar navigation when 3D model has unsaved edits (Draft only)
  const is3DSavePendingOrActive = !isReadOnly && (hasUnsaved3D || isSaving3D);

  // Immediately clear any in-progress drawing, vertex handles, modals, or editing modes when switching to a LIVE (Read-Only) version
  useEffect(() => {
    if (!isReadOnly) return;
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
    setHasUnsaved3D(false);
  }, [isReadOnly]);

  useUnsavedGuard("admin-map-3d", {
    isDirty: is3DSavePendingOrActive,
    title: "ยังไม่ได้บันทึกการแก้ไขแผนที่ 3D",
    description:
      "มีการปรับแต่งแผนที่ 3D ที่ยังไม่ได้บันทึก หากออกจากหน้านี้การแก้ไขที่ยังไม่บันทึกจะหายไป",
    confirmLabel: "ออกโดยไม่บันทึก",
    cancelLabel: "อยู่ต่อเพื่อบันทึก",
  });

  useEffect(() => {
    if (!is3DSavePendingOrActive) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [is3DSavePendingOrActive]);

  const handleToggleFullscreen = () => {
    window.dispatchEvent(new Event("admin-sidebar-toggle"));
  };

  const handleSwitchVersion = async (nextVersionId: number) => {
    if (nextVersionId === activeVersionId) return;
    const hasPendingEdits =
      !isReadOnly &&
      (hasUnsaved3D || draftPathPoints.length > 0 || isDrawingWalkway);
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
    setActiveVersionId(nextVersionId);
    setLiveWarningDismissed(false);
    await loadVersionData(nextVersionId);
  };

  // One-click "สร้างฉบับร่างเพื่อแก้ไข" directly from the LIVE Read-Only banner
  const handleQuickCreateDraftFromLive = async () => {
    if (!activeVersionId || !activeVersion || isVersionBusy) return;
    setIsVersionBusy(true);
    try {
      const nowStamp = new Date().toLocaleString("th-TH", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      const autoName = `ฉบับร่างจาก ${activeVersion.name} (${nowStamp})`;
      const res = await api.post<MapVersion>(
        `/api/admin/map-versions/${activeVersionId}/clone`,
        {
          name: autoName,
          description: `คัดลอกจากเวอร์ชันใช้งานจริง #${activeVersion.id} (${activeVersion.name})`,
          keep_buildings_only: false,
        }
      );
      setLiveWarningDismissed(false);
      setDraftPathPoints([]);
      await loadVersionsAndMap(res.data.id);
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

  const handleOpenCloneModal = () => {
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

  const handleSaveDraftPath = async () => {
    if (draftPathPoints.length < 2) {
      showToast("error", "คลิกอย่างน้อย 2 จุดเพื่อสร้างเส้นทาง");
      return;
    }
    setIsSavingDraftPath(true);
    try {
      const resolvedNodeIds: number[] = [];
      const createdNodeIds: number[] = [];
      for (let i = 0; i < draftPathPoints.length; i++) {
        const pt = draftPathPoints[i];
        if (pt.nodeId && pt.nodeId > 0) {
          resolvedNodeIds.push(pt.nodeId);
        } else {
          const res = await api.post<MapNode>(
            "/api/admin/nodes",
            {
              name: "",
              is_building: false,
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
      setEdgeInstruction("");
      if (activeVersionId) {
        await loadVersionData(activeVersionId);
      }
      showToast("success", `บันทึกเส้นทางแล้ว (${createdEdgeIds.length} ช่วง)`);
    } catch (err) {
      showToast("error", extractApiError(err, "บันทึกเส้นทางไม่สำเร็จ"));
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
    await confirm({
      variant: "primary",
      title: "ยืนยันการตั้งเป็นแผนที่ใช้งานจริง (Live)",
      description: `ต้องการเผยแพร่ "${targetVer.name}" ให้ผู้ป่วยและญาติเห็นบนหน้าหลักทันทีใช่หรือไม่? (เวอร์ชันเดิมจะถูกเก็บไว้เป็นฉบับสำรอง สามารถสลับกลับได้ตลอดเวลา)`,
      confirmLabel: "เผยแพร่ทันที",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        setIsVersionBusy(true);
        try {
          const res = await api.post<MapVersion>(
            `/api/admin/map-versions/${targetVer.id}/publish`
          );
          await loadVersionsAndMap(res.data.id);
          showToast(
            "success",
            `ตั้ง "${res.data.name}" เป็นแผนที่ใช้งานจริง (Live) เรียบร้อยแล้ว`
          );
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
    setPlacePickerOpen(false);
    setContinuousPlaceMode(false);
  }, []);

  const clearAllGraphTools = useCallback(() => {
    setIsDrawingWalkway(false);
    setDraftWalkwayPoints([]);
    setDraftPathPoints([]);
    setSelectedSourceNodeId(null);
    setSplitTrackId(null);
  }, []);

  const handleModeChange = (nextMode: AdminEditorMode) => {
    setSelectedSourceNodeId(null);
    setSplitTrackId(null);
    setIsDrawingWalkway(false);
    setDraftWalkwayPoints([]);
    if (nextMode !== "draw_path") {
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

  const activate3DPlacementTool = useCallback(
    (
      tool:
        | { type: "element"; kind: CustomMapElementKind }
        | { type: "block3d"; buildingNodeId?: number | null; openPicker?: boolean }
    ) => {
      if (isReadOnly) return;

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
    setSelectedWalkway(null);
    setDraftWalkwayPoints([]);
    if (isDrawingWalkway) {
      setIsDrawingWalkway(false);
      return;
    }
    clearAllPlacementTools();
    setDraftPathPoints([]);
    setSelectedSourceNodeId(null);
    setSplitTrackId(null);
    setEditVertices3D(false);
    setMode("select");
    setIsDrawingWalkway(true);
  }, [isReadOnly, isDrawingWalkway, clearAllPlacementTools]);

  const cloneOverridesSnapshot = useCallback(
    (src: Map3DOverridesPayload): Map3DOverridesPayload => ({
      overrides: JSON.parse(JSON.stringify(src.overrides || {})),
      custom_parts: JSON.parse(JSON.stringify(src.custom_parts || [])),
      custom_elements: JSON.parse(JSON.stringify(src.custom_elements || [])),
      hidden_element_ids: [...(src.hidden_element_ids || [])],
      walkway_lines: JSON.parse(JSON.stringify(src.walkway_lines || [])),
      hidden_walkway_line_ids: [...(src.hidden_walkway_line_ids || [])],
    }),
    []
  );

  const pushUndoSnapshot = useCallback(() => {
    setRedoStack([]);
    setUndoStack((prev) => {
      const cloned = cloneOverridesSnapshot(overrides3D);
      const next = [
        ...prev,
        {
          overrides3D: cloned,
          selected3D: selected3D ? { ...selected3D } : null,
          selected3DIsCustom,
          selected3DIsWing,
        },
      ];
      return next.length > 40 ? next.slice(next.length - 40) : next;
    });
  }, [
    overrides3D,
    selected3D,
    selected3DIsCustom,
    selected3DIsWing,
    cloneOverridesSnapshot,
  ]);

  const handleUndo3D = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((rPrev) => [
        ...rPrev.slice(-29),
        {
          overrides3D: cloneOverridesSnapshot(overrides3DRef.current),
          selected3D: selected3D ? { ...selected3D } : null,
          selected3DIsCustom,
          selected3DIsWing,
        },
      ]);
      setOverrides3D(last.overrides3D);
      setSelected3D(last.selected3D);
      setSelected3DIsCustom(last.selected3DIsCustom);
      setSelected3DIsWing(last.selected3DIsWing);
      setHasUnsaved3D(true);
      showToast("success", "ย้อนกลับการปรับแต่งล่าสุดแล้ว (Undo)");
      return prev.slice(0, -1);
    });
  }, [
    showToast,
    cloneOverridesSnapshot,
    selected3D,
    selected3DIsCustom,
    selected3DIsWing,
  ]);

  const handleRedo3D = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const nextSnap = prev[prev.length - 1];
      setUndoStack((uPrev) => [
        ...uPrev.slice(-29),
        {
          overrides3D: cloneOverridesSnapshot(overrides3DRef.current),
          selected3D: selected3D ? { ...selected3D } : null,
          selected3DIsCustom,
          selected3DIsWing,
        },
      ]);
      setOverrides3D(nextSnap.overrides3D);
      setSelected3D(nextSnap.selected3D);
      setSelected3DIsCustom(nextSnap.selected3DIsCustom);
      setSelected3DIsWing(nextSnap.selected3DIsWing);
      setHasUnsaved3D(true);
      showToast("success", "ทำซ้ำการปรับแต่งแล้ว (Redo)");
      return prev.slice(0, -1);
    });
  }, [
    showToast,
    cloneOverridesSnapshot,
    selected3D,
    selected3DIsCustom,
    selected3DIsWing,
  ]);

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
        await loadVersionData(activeVersionId);
      }
      showToast("success", "ย้อนกลับแล้ว");
    } catch (err) {
      showToast("error", extractApiError(err, "ย้อนกลับไม่สำเร็จ"));
    } finally {
      setIsUndoingMap(false);
    }
  }, [isUndoingMap, mapUndoStack, activeVersionId, loadVersionData, showToast]);

  const handleGlobalUndo = useCallback(() => {
    if (mode === "draw_path" && draftPathPoints.length > 0) {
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
    mode,
    draftPathPoints.length,
    undoStack.length,
    handleUndo3D,
    mapUndoStack.length,
    handleUndoMapAction,
  ]);

  // Global Ctrl+Z (Undo across all modes: draw path, edges, nodes, 3D blocks) and Esc cancel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (clickToPlace3D || clickToMove3D) {
          e.preventDefault();
          setClickToPlace3D(false);
          setClickToMove3D(false);
        } else if (selectedSourceNodeId !== null) {
          setSelectedSourceNodeId(null);
        } else if (splitTrackId !== null) {
          setSplitTrackId(null);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        e.preventDefault();
        handleGlobalUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleGlobalUndo,
    clickToPlace3D,
    clickToMove3D,
    selectedSourceNodeId,
    splitTrackId,
  ]);

  const handleSelectBuilding3D = useCallback(
    (b: Building3DProps | null) => {
      setClickToMove3D(false);
      setClickToPlace3D(false);
      if (!b) {
        setSelected3D(null);
        return;
      }
      const existingCustom = overrides3D.custom_parts.find((p) => p.id === b.id);
      if (existingCustom) {
        setSelected3DIsCustom(true);
        setSelected3DIsWing(existingCustom.is_wing);
        setSelected3D({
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
        });
        return;
      }

      const existingOv = overrides3D.overrides[b.id];
      setSelected3DIsCustom(false);
      setSelected3DIsWing(Boolean(b.is_wing));
      setSelected3D({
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
      });
    },
    [overrides3D]
  );

  const updateSelected3DField = useCallback(
    (
      patch: Partial<Building3DOverride>,
      nextIsWing?: boolean,
      recordUndo = false
    ) => {
      if (recordUndo) {
        pushUndoSnapshot();
      }
      setSelected3D((prev) => {
        if (!prev) return prev;
        const updated: Building3DOverride = { ...prev, ...patch };
        setHasUnsaved3D(true);
        setOverrides3D((curr) => {
          const idx = curr.custom_parts.findIndex((p) => p.id === updated.id);
          if (idx >= 0) {
            const nextParts = [...curr.custom_parts];
            nextParts[idx] = {
              ...nextParts[idx],
              name: updated.name || nextParts[idx].name,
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
        });
        return updated;
      });
      if (nextIsWing !== undefined) {
        setSelected3DIsWing(nextIsWing);
      }
    },
    [pushUndoSnapshot]
  );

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
    (asWing = false, customLat?: number, customLng?: number, keepPlacing = false) => {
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

      const chosenBldg = !asWing ? placingBuilding : null;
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
      setOverrides3D((curr) => ({
        ...curr,
        custom_parts: [...curr.custom_parts, newPart],
      }));
      if (!keepPlacing) {
        setSelected3DIsCustom(true);
        setSelected3DIsWing(newPart.is_wing);
        setSelected3D({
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
        });
      }
      setHasUnsaved3D(true);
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

    setOverrides3D((curr) => ({
      ...curr,
      custom_parts: [...curr.custom_parts, dupPart],
    }));
    setSelected3DIsCustom(true);
    setSelected3DIsWing(dupPart.is_wing);
    setSelected3D({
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
    });
    setHasUnsaved3D(true);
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
    if (selected3DIsCustom) {
      setOverrides3D((curr) => ({
        ...curr,
        custom_parts: curr.custom_parts.filter((p) => p.id !== selected3D.id),
      }));
      setSelected3D(null);
      setHasUnsaved3D(true);
      showToast("success", "ลบบล็อก 3D ที่สร้างเองแล้ว (กดบันทึก 3D เพื่อยืนยัน)");
      return;
    }
    setOverrides3D((curr) => ({
      ...curr,
      overrides: {
        ...curr.overrides,
        [selected3D.id]: { ...selected3D, hidden: true },
      },
    }));
    setSelected3D(null);
    setHasUnsaved3D(true);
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
    setOverrides3D((curr) => {
      const nextOv = { ...curr.overrides };
      delete nextOv[selected3D.id];
      return { ...curr, overrides: nextOv };
    });
    setSelected3D(null);
    setHasUnsaved3D(true);
    showToast("success", "รีเซ็ตทรงตึกกลับค่าตั้งต้นแล้ว (กดบันทึก 3D เพื่อยืนยัน)");
  }, [selected3D, selected3DIsCustom, pushUndoSnapshot, showToast, confirm]);

  const handleSave3DOverrides = useCallback(
    async (options?: { silent?: boolean }) => {
      if (isReadOnly) return;
      const silent = Boolean(options?.silent);
      const seq = ++saveSeqRef.current;
      const payload = overrides3DRef.current;
      setIsSaving3D(true);
      try {
        const res = await api.put<Map3DOverridesPayload>(
          "/api/admin/map-3d-overrides",
          payload,
          {
            params: activeVersionId
              ? { version_id: activeVersionId }
              : undefined,
          }
        );
        if (seq === saveSeqRef.current) {
          const savedPayload: Map3DOverridesPayload = {
            overrides: res.data.overrides || {},
            custom_parts: res.data.custom_parts || [],
            custom_elements: res.data.custom_elements || [],
            hidden_element_ids: res.data.hidden_element_ids || [],
            walkway_lines: res.data.walkway_lines || [],
            hidden_walkway_line_ids: res.data.hidden_walkway_line_ids || [],
          };
          lastSavedOverrides3DRef.current =
            cloneOverridesSnapshot(savedPayload);
          if (!silent) {
            setOverrides3D(savedPayload);
            setSelected3D((prev) => {
              if (!prev) return prev;
              const savedPart = res.data.custom_parts?.find(
                (part) => part.id === prev.id
              );
              if (savedPart) {
                return {
                  ...prev,
                  linked_node_id: savedPart.linked_node_id ?? null,
                };
              }
              const savedOverride = res.data.overrides?.[prev.id];
              return savedOverride
                ? {
                  ...prev,
                  linked_node_id: savedOverride.linked_node_id ?? null,
                }
                : prev;
            });
          }
          setHasUnsaved3D(false);
        }

        if (!silent) {
          try {
            const [nodesRes, edgesRes] = await Promise.all([
              api.get<MapNode[]>("/api/admin/nodes", {
                params: activeVersionId
                  ? { version_id: activeVersionId }
                  : undefined,
              }),
              api.get<MapEdge[]>("/api/admin/edges", {
                params: activeVersionId
                  ? { version_id: activeVersionId }
                  : undefined,
              }),
            ]);
            setNodes(Array.isArray(nodesRes.data) ? nodesRes.data : []);
            setEdges(Array.isArray(edgesRes.data) ? edgesRes.data : []);
            showToast(
              "success",
              "บันทึกโมเดล 3D และข้อมูลอาคารเรียบร้อยแล้ว"
            );
          } catch (refreshErr) {
            showToast(
              "error",
              `บันทึกโมเดล 3D แล้ว แต่โหลดข้อมูลอาคารล่าสุดไม่สำเร็จ: ${extractApiError(
                refreshErr,
                "กรุณารีเฟรชหน้าเพื่อดูข้อมูลล่าสุด"
              )}`
            );
          }
        }
      } catch (err) {
        showToast("error", extractApiError(err, "ไม่สามารถบันทึกโมเดล 3D ได้"));
      } finally {
        if (seq === saveSeqRef.current) {
          setIsSaving3D(false);
        }
      }
    },
    [activeVersionId, isReadOnly, showToast]
  );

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
    setOverrides3D(restored);
    setHasUnsaved3D(false);
    setUndoStack([]);
    setRedoStack([]);
    setSelected3D(null);
    setSelectedElementId(null);
    setSelectedWalkway(null);
    setEditVertices3D(false);
    showToast("success", "คืนค่าแผนที่ 3D กลับเป็นสถานะที่บันทึกล่าสุดแล้ว");
  }, [isReadOnly, hasUnsaved3D, confirm, showToast]);

  const selectedElement: CustomMapElement | null =
    (overrides3D.custom_elements || []).find(
      (el) => el.id === selectedElementId
    ) ?? null;

  const handleSelectCampusElement = useCallback((element: CustomMapElement) => {
    setSelected3D(null);
    setEditVertices3D(false);
    setSelectedElementId(element.id);
    setOverrides3D((curr) => {
      if (curr.custom_elements?.some((existing) => existing.id === element.id)) {
        return curr;
      }
      return {
        ...curr,
        custom_elements: [...(curr.custom_elements || []), element],
      };
    });
  }, []);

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
      setOverrides3D((curr) => ({
        ...curr,
        custom_elements: [...(curr.custom_elements || []), newEl],
      }));
      if (!keepPlacing) {
        setSelected3D(null);
        setEditVertices3D(false);
        setSelectedElementId(id);
        setPanel3DCollapsed(false);
        setInspectorTab("properties");
      }
      setHasUnsaved3D(true);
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
      setOverrides3D((curr) => ({
        ...curr,
        custom_elements: (curr.custom_elements || []).map((el) =>
          el.id === selectedElementId ? { ...el, ...patch } : el
        ),
      }));
      setHasUnsaved3D(true);
    },
    [selectedElementId, pushUndoSnapshot]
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
    setOverrides3D((curr) => ({
      ...curr,
      custom_elements: (curr.custom_elements || []).filter(
        (el) => el.id !== selectedElement.id
      ),
      hidden_element_ids: selectedElement.is_base
        ? Array.from(
          new Set([...(curr.hidden_element_ids || []), selectedElement.id])
        )
        : curr.hidden_element_ids,
    }));
    setSelectedElementId(null);
    setEditVertices3D(false);
    setHasUnsaved3D(true);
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

  const activeVertexRing: [number, number][] | null = editVertices3D
    ? selected3D?.polygon_ring ?? selectedElement?.polygon_ring ?? null
    : null;

  const handleLiveVertexRingChange = useCallback(
    (nextRing: [number, number][]) => {
      const c = ringCentroid(nextRing);
      if (selected3D) {
        updateSelected3DField({
          polygon_ring: nextRing,
          center_lat: c.lat,
          center_lng: c.lng,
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

  // Mode 1: Click empty map -> Open modal to create a new Node, draw_path -> append waypoint, OR place/move 3D model
  const handleMapClick = (
    lat: number,
    lng: number,
    options?: { shiftKey?: boolean }
  ) => {
    if (isReadOnly) return;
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
      if (mode === "customize_3d") return;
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
    async (node: MapNode, newLat: number, newLng: number) => {
      if (isReadOnly) return;
      if (
        Math.abs(node.lat - newLat) < 1e-6 &&
        Math.abs(node.lng - newLng) < 1e-6
      ) {
        return;
      }
      const movedNode: MapNode = { ...node, lat: newLat, lng: newLng };
      // 1. Optimistic local state update for node & connected edge distances
      setNodes((prev) => {
        const nextNodes = prev.map((n) => (n.id === node.id ? movedNode : n));
        const byId = new Map(nextNodes.map((n) => [n.id, n]));
        setEdges((prevEdges) =>
          prevEdges.map((e) => {
            if (e.from_node !== node.id && e.to_node !== node.id) return e;
            const a = byId.get(e.from_node);
            const b = byId.get(e.to_node);
            if (!a || !b) return e;
            return {
              ...e,
              distance_m: Number(
                calculateDistanceMeters(a.lat, a.lng, b.lat, b.lng).toFixed(2)
              ),
            };
          })
        );
        return nextNodes;
      });
      pushMapUndo({ kind: "update_node", before: node });

      try {
        await api.put(`/api/admin/nodes/${node.id}`, {
          name: node.name || "",
          is_building: node.is_building,
          keywords: node.keywords || "",
          indoor_guide: node.indoor_guide || "",
          image_url: node.image_url || "",
          lat: newLat,
          lng: newLng,
        });
        showToast(
          "success",
          `ย้ายจุด #${node.id} เรียบร้อย (คำนวณระยะเส้นเชื่อมใหม่แล้ว)`
        );
      } catch (err) {
        // Revert optimistic move on API failure
        setNodes((prev) => prev.map((n) => (n.id === node.id ? node : n)));
        showToast("error", extractApiError(err, "บันทึกตำแหน่งหมุดใหม่ไม่สำเร็จ"));
      }
    },
    [pushMapUndo, showToast]
  );

  // Editable Orange Walkway (Covered Corridor) Handlers
  const upsertWalkwayLine = useCallback(
    (nextWl: WalkwayLineOverride, recordUndo = false) => {
      if (recordUndo) pushUndoSnapshot();
      setSelectedWalkway(nextWl);
      setOverrides3D((curr) => {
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
      });
      setHasUnsaved3D(true);
    },
    [pushUndoSnapshot]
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
    setOverrides3D((curr) => ({
      ...curr,
      walkway_lines: (curr.walkway_lines || []).filter((w) => w.id !== targetId),
      hidden_walkway_line_ids: Array.from(
        new Set([...(curr.hidden_walkway_line_ids || []), targetId])
      ),
    }));
    setSelectedWalkway(null);
    setHasUnsaved3D(true);
    showToast("success", "ลบเส้นสีส้มแล้ว (กดบันทึกเพื่อยืนยันลงเซิร์ฟเวอร์)");
  }, [selectedWalkway, confirm, pushUndoSnapshot, showToast]);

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
    if (mode === "draw_path") {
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
    if (mode === "select" || mode === "add_node") {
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

    if (mode === "connect_edge") {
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

    if (mode === "delete") {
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
    if (mode === "select" || mode === "toggle_edge") {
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

    if (mode === "delete") {
      requestDeleteTarget({
        type: "edge",
        id: edge.id,
        label: `เส้นเชื่อม #${edge.id} (จุด ${edge.from_node} - ${edge.to_node}, ${Math.round(
          edge.distance_m
        )} ม.)`,
      });
    }
  };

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
    (baseEl: CustomMapElement) => {
      pushUndoSnapshot();
      const newId = `el-${baseEl.kind}-${Date.now()}`;
      const promoted: CustomMapElement = {
        ...baseEl,
        id: newId,
      };
      setOverrides3D((curr) => ({
        ...curr,
        custom_elements: [...(curr.custom_elements || []), promoted],
        hidden_element_ids: Array.from(
          new Set([...(curr.hidden_element_ids || []), baseEl.id])
        ),
      }));
      setSelected3D(null);
      setSelectedWalkway(null);
      setEditVertices3D(false);
      setSelectedElementId(newId);
      setMode("customize_3d");
      setPanel3DCollapsed(false);
      setInspectorTab("properties");
      setHasUnsaved3D(true);
    },
    [pushUndoSnapshot]
  );

  const handleDeselectAll = useCallback(() => {
    setSelected3D(null);
    setSelectedElementId(null);
    setSelectedWalkway(null);
    setEditVertices3D(false);
    setSelectedSourceNodeId(null);
  }, []);

  // Unified layout-independent keyboard shortcuts using `e.code` + `useRef` (works 100% on BOTH Thai & English keyboards with ZERO stale closures!)
  const shortcutsStateRef = useRef({
    isReadOnly,
    mode,
    selected3D,
    selectedElement,
    selectedElementId,
    selectedWalkway,
    selectedSourceNodeId,
    splitTrackId,
    nodeModal,
    edgeModal,
    isDrawingWalkway,
    clickToPlace3D,
    clickToMove3D,
    placingElementKind,
    shortcutsHelpOpen,
    placePickerOpen,
    panel3DCollapsed,
    panel3DForcedOpen,
    lockedIds,
    redoCount: redoStack.length,
    buildingOpacity,
    handleModeChange,
    handleDeselectAll,
    handleDeleteSelected3D,
    handleDeleteSelectedElement,
    handleDeleteSelectedWalkway,
    handleSave3DOverrides,
    handleGlobalUndo,
    handleRedo3D,
    handleDuplicateSelected3D,
    handleToggleVertexEdit,
    nudgeSelected3D,
    updateSelected3DField,
  });
  shortcutsStateRef.current = {
    isReadOnly,
    mode,
    selected3D,
    selectedElement,
    selectedElementId,
    selectedWalkway,
    selectedSourceNodeId,
    splitTrackId,
    nodeModal,
    edgeModal,
    isDrawingWalkway,
    clickToPlace3D,
    clickToMove3D,
    placingElementKind,
    shortcutsHelpOpen,
    placePickerOpen,
    panel3DCollapsed,
    panel3DForcedOpen,
    lockedIds,
    redoCount: redoStack.length,
    buildingOpacity,
    handleModeChange,
    handleDeselectAll,
    handleDeleteSelected3D,
    handleDeleteSelectedElement,
    handleDeleteSelectedWalkway,
    handleSave3DOverrides,
    handleGlobalUndo,
    handleRedo3D,
    handleDuplicateSelected3D,
    handleToggleVertexEdit,
    nudgeSelected3D,
    updateSelected3DField,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = shortcutsStateRef.current;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isTyping =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        Boolean(target?.isContentEditable);

      const hasCtrl = e.ctrlKey || e.metaKey;

      // Ctrl/Cmd + S (e.code === 'KeyS') works in Thai & English even inside inputs! (Draft only)
      if (hasCtrl && e.code === "KeyS") {
        e.preventDefault();
        if (!s.isReadOnly) {
          void s.handleSave3DOverrides({ silent: false });
        }
        return;
      }

      if (isTyping) return;

      // Ctrl/Cmd + Y or Ctrl/Cmd + Shift + Z -> Redo (Draft only)
      if (hasCtrl && (e.code === "KeyY" || (e.shiftKey && e.code === "KeyZ"))) {
        e.preventDefault();
        if (!s.isReadOnly && s.redoCount > 0) s.handleRedo3D();
        return;
      }

      // Ctrl/Cmd + Z -> Undo (Draft only)
      if (hasCtrl && !e.shiftKey && e.code === "KeyZ") {
        e.preventDefault();
        if (!s.isReadOnly) s.handleGlobalUndo();
        return;
      }

      // Ctrl/Cmd + D -> Duplicate selected 3D block (Draft only)
      if (hasCtrl && e.code === "KeyD") {
        e.preventDefault();
        if (!s.isReadOnly && s.selected3D) s.handleDuplicateSelected3D();
        return;
      }

      if (hasCtrl || e.altKey) return;

      // Tab -> Toggle Adobe-style Docked Right Inspector Panel
      if (e.code === "Tab") {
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
        if (s.splitTrackId !== null) {
          e.preventDefault();
          setSplitTrackId(null);
          return;
        }
        if (
          s.isDrawingWalkway ||
          s.clickToPlace3D ||
          s.clickToMove3D ||
          s.placingElementKind
        ) {
          e.preventDefault();
          setIsDrawingWalkway(false);
          setDraftWalkwayPoints([]);
          setClickToPlace3D(false);
          setPlacingBuildingNodeId(null);
          setClickToMove3D(false);
          setPlacingElementKind(null);
          setContinuousPlaceMode(false);
          s.handleModeChange("select");
          return;
        }
        if (
          s.selected3D ||
          s.selectedElementId ||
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

      // Block all remaining editing/creation/delete shortcuts in LIVE Read-Only mode
      if (s.isReadOnly) return;

      // Layout-independent Tool & Workspace shortcuts (work identically in Thai & English!)
      if (e.code === "KeyV") {
        e.preventDefault();
        s.handleModeChange("select");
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
        s.handleModeChange("select");
        setIsDrawingWalkway(true);
        setDraftWalkwayPoints([]);
        return;
      }
      if (e.code === "KeyB") {
        e.preventDefault();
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
        if (s.selected3D || s.selectedElement) {
          e.preventDefault();
          s.handleToggleVertexEdit();
        }
        return;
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
        if (s.nodeModal || s.edgeModal) return;
        if (s.selected3D) {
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
    select:
      "คลิกเลือกเพื่อแก้ไขได้ทุกวัตถุ (หมุด, เส้นเชื่อม, เส้นส้ม, อาคาร 3D, ต้นไม้, ลานจอดรถ, บ่อน้ำ) · ลากหมุดเพื่อย้าย · กด Delete เพื่อลบ · กด Esc เพื่อยกเลิก",
    add_node:
      "คลิกพื้นที่ว่างบนแผนที่เพื่อเพิ่มตึก/จุดแยกใหม่ หรือคลิกจุดเดิมเพื่อแก้ไขข้อมูล",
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
    select: "เลือก / แก้ไข",
    add_node: "เพิ่ม/แก้ไขจุด",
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

  // Memoized list of all 3D Buildings & Campus Elements for Adobe-style Layers Tab
  const studioLayers = useMemo<StudioLayerItem[]>(() => {
    const items: StudioLayerItem[] = [];
    const seen = new Set<string>();

    for (const part of overrides3D.custom_parts || []) {
      seen.add(part.id);
      const linkedNode = part.linked_node_id
        ? dbBuildings.find((b) => b.id === part.linked_node_id)
        : null;
      items.push({
        id: part.id,
        name:
          linkedNode?.name ||
          part.short_name ||
          part.name ||
          (part.is_blank ? "บล็อกเปล่า" : part.id),
        kind: "custom_building",
        subLabel: part.is_wing
          ? "ปีกยื่น 3D"
          : part.is_blank
            ? "บล็อกเปล่า"
            : "บล็อก 3D สร้างเอง",
        color: part.color || "#0EA5E9",
        hidden: false,
      });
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
      items.push({
        id: p.id,
        name:
          linkedNode?.name ||
          ov?.short_name ||
          ov?.name ||
          p.short_name ||
          p.name ||
          p.id,
        kind: "building",
        subLabel: p.is_wing
          ? "ส่วนยื่นอาคาร"
          : (ov?.is_blank ?? p.is_blank)
            ? "บล็อกเปล่า"
            : "อาคาร 3D หลัก",
        color: ov?.color || p.color || "#94A3B8",
        hidden: Boolean(ov?.hidden),
      });
    }

    const hiddenElSet = new Set(overrides3D.hidden_element_ids || []);
    for (const el of overrides3D.custom_elements || []) {
      if (!el?.id || seen.has(el.id)) continue;
      seen.add(el.id);
      const pal = ELEMENT_PALETTE.find((x) => x.kind === el.kind);
      items.push({
        id: el.id,
        name: el.name || pal?.label || el.kind,
        kind: "element",
        subLabel: pal?.label || el.kind,
        color: el.color || "#0F766E",
        hidden: hiddenElSet.has(el.id),
      });
    }

    return items;
  }, [dataset3D, overrides3D, dbBuildings]);

  const handleToggleLayerHidden = useCallback(
    (layer: StudioLayerItem) => {
      pushUndoSnapshot();
      if (layer.kind === "element") {
        setOverrides3D((curr) => {
          const prevHidden = curr.hidden_element_ids || [];
          const exists = prevHidden.includes(layer.id);
          return {
            ...curr,
            hidden_element_ids: exists
              ? prevHidden.filter((id) => id !== layer.id)
              : [...prevHidden, layer.id],
          };
        });
        setHasUnsaved3D(true);
        return;
      }

      if (layer.kind === "building") {
        const baseFeat = dataset3D?.buildings?.features?.find(
          (f) => f.properties.id === layer.id
        );
        const bp = baseFeat?.properties;
        setOverrides3D((curr) => {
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
        });
        setHasUnsaved3D(true);
      }
    },
    [dataset3D, pushUndoSnapshot]
  );

  const handleSelectLayerItem = useCallback(
    (layer: StudioLayerItem) => {
      setSelectedWalkway(null);
      setEditVertices3D(false);
      setPanel3DCollapsed(false);
      setPanel3DForcedOpen(true);
      setInspectorTab("properties");

      if (layer.kind === "element") {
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
          setSelected3D({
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
            linked_node_id: part.linked_node_id ?? null,
            polygon_ring: part.polygon_ring,
          });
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
    [overrides3D.custom_parts, dataset3D, handleSelectBuilding3D]
  );

  if (!authChecked) {
    return (
      <div className="flex-1 min-h-0 h-full bg-[#F8FAFC] flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
      </div>
    );
  }

  const isDockedInspectorOpen =
    mapViewMode === "3d" &&
    (mode === "customize_3d" ||
      panel3DForcedOpen ||
      selected3D !== null ||
      selectedElement !== null) &&
    !panel3DCollapsed;

  return (
    <div className="relative flex-1 min-h-0 h-full w-full flex overflow-hidden bg-[#E6EDF4]">
      {/* ==================== LEFT / MAIN MAP WORKSPACE ==================== */}
      <div className="relative flex-1 min-w-0 h-full overflow-hidden">
        {/* 100% Full-Viewport Map Canvas */}
        <div className="absolute inset-0">
          {mapViewMode === "3d" ? (
            <Admin3DMapEditor
              readOnly={isReadOnly}
              mapViewMode={mapViewMode}
              onChangeMapViewMode={setMapViewMode}
              mode={mode}
              nodes={nodes}
              edges={edges}
              surveys={visibleSurveys}
              showSurveys={showSurveys}
              selectedSourceNodeId={selectedSourceNodeId}
              draftPathPoints={draftPathPoints}
              overrides3D={overrides3D}
              selectedBuilding3DId={selected3D?.id ?? null}
              selected3D={selected3D}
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
              isPlacingBlock3D={clickToPlace3D || placingElementKind !== null}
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
              onSelectBuilding3D={(b) => {
                setSelectedElementId(null);
                setSelectedWalkway(null);
                setEditVertices3D(false);
                setMode("customize_3d");
                setPanel3DCollapsed(false);
                setInspectorTab("properties");
                handleSelectBuilding3D(b);
              }}
              onSelectElement={(elId) => {
                setSelected3D(null);
                setSelectedWalkway(null);
                setEditVertices3D(false);
                setMode("customize_3d");
                setSelectedElementId(elId);
                setPanel3DCollapsed(false);
                setInspectorTab("properties");
              }}
              onSelectBaseElement={handleSelectBaseElement}
              onDeselectAll={handleDeselectAll}
              onBeginTransform3D={pushUndoSnapshot}
              onLiveTransform3D={(patch) => updateSelected3DField(patch)}
              onMapCenterChange={(lat, lng) => setMapViewportCenter([lat, lng])}
              onMapClick={handleMapClick}
              onNodeClick={handleNodeClick}
              onDragNodeEnd={handleDragNodeEnd}
              onEdgeClick={handleEdgeClick}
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
              isDrawingWalkway={isDrawingWalkway}
              draftWalkwayPoints={draftWalkwayPoints}
              onWalkwayDrawClick={(lat, lng) => {
                setDraftWalkwayPoints((prev) => [
                  ...prev,
                  [Number(lng.toFixed(6)), Number(lat.toFixed(6))],
                ]);
              }}
              splitTrackId={splitTrackId}
              onSplitTrackClick={handleSplitSurveyTrack}
              onRefresh={loadAllMapData}
              isRefreshing={isLoadingData}
            />
          ) : (
            <AdminMapEditor
              mapViewMode={mapViewMode}
              onChangeMapViewMode={setMapViewMode}
              mode={mode}
              nodes={nodes}
              edges={edges}
              surveys={visibleSurveys}
              showSurveys={showSurveys}
              selectedSourceNodeId={selectedSourceNodeId}
              draftPathPoints={draftPathPoints}
              onMapClick={handleMapClick}
              onNodeClick={handleNodeClick}
              onEdgeClick={handleEdgeClick}
              splitTrackId={splitTrackId}
              onSplitTrackClick={handleSplitSurveyTrack}
              onRefresh={loadAllMapData}
              isRefreshing={isLoadingData}
            />
          )}
        </div>

        {/* Compact Single-Row Floating Top Bar (with desktop wheel & arrow horizontal scroll) */}
        <div className="absolute top-3 left-3 right-3 z-[450] pointer-events-none flex flex-col gap-1.5">
          <div className="relative pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg rounded-2xl overflow-hidden flex items-center">
            {canScrollTopLeft && (
              <button
                type="button"
                onClick={() => scrollTopBarBy(-240)}
                aria-label="เลื่อนแถบเครื่องมือไปทางซ้าย"
                className="hidden md:flex absolute left-1 z-20 w-7 h-7 rounded-full bg-white/95 hover:bg-slate-100 border border-slate-200 shadow-md text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Compact Single-Row Floating Top Bar (with desktop wheel & arrow horizontal scroll) */}
          <div className="absolute top-3 left-3 right-3 z-[450] pointer-events-none flex flex-col gap-1.5">
            <div className="relative pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg rounded-2xl overflow-hidden flex items-center">
              {canScrollTopLeft && (
                <button
                  type="button"
                  onClick={() => scrollTopBarBy(-240)}
                  aria-label="เลื่อนแถบเครื่องมือไปทางซ้าย"
                  className="hidden md:flex shrink-0 w-7 self-stretch bg-white hover:bg-slate-100 border-r border-slate-200 text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}

              <div
                ref={topBarRef}
                onScroll={updateTopBarScrollState}
                onWheel={(e) => {
                  const el = topBarRef.current;
                  if (!el || el.scrollWidth <= el.clientWidth) return;
                  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    el.scrollLeft += e.deltaY;
                  }
                }}
                className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 overflow-x-auto no-scrollbar scroll-smooth"
              >
                {/* Left: Map Version Selector & Actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeVersion && (
                    <span
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 shrink-0 ${activeVersion.is_live
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : "bg-amber-50 text-amber-800 border border-amber-200"
                        }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${activeVersion.is_live ? "bg-emerald-600" : "bg-amber-500"
                          }`}
                      />
                      <span>{activeVersion.is_live ? "ใช้งานจริง" : "ฉบับร่าง"}</span>
                    </span>
                  )}

                  <select
                    aria-label="เลือกเวอร์ชันแผนที่"
                    value={activeVersionId ? String(activeVersionId) : ""}
                    onChange={(e) => handleSwitchVersion(Number(e.target.value))}
                    disabled={isVersionBusy || versions.length === 0}
                    className="h-9 max-w-[200px] sm:max-w-[230px] px-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-[#0F172A] focus:outline-none focus:border-[#0F766E] cursor-pointer"
                  >
                    {versions.map((v) => (
                      <option key={`ver-${v.id}`} value={String(v.id)}>
                        {v.is_live ? "[LIVE] " : "[DRAFT] "}
                        {v.name} ({v.node_count} จุด)
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={handleOpenCloneModal}
                    disabled={isVersionBusy || !activeVersion}
                    title="คัดลอกเวอร์ชันนี้เป็นฉบับร่าง (Copy Draft)"
                    aria-label="คัดลอกเพื่อแก้"
                    className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-teal-50 hover:border-teal-300 text-slate-700 hover:text-[#0F766E] text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">คัดลอก</span>
                  </button>

                  {activeVersion && !isReadOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditVersionModal({
                          id: activeVersion.id,
                          name: activeVersion.name,
                          description: activeVersion.description || "",
                          is_live: activeVersion.is_live,
                        })
                      }
                      disabled={isVersionBusy}
                      title="แก้ไขชื่อ / จัดการเวอร์ชันนี้"
                      aria-label="แก้ไขชื่อเวอร์ชัน"
                      className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {activeVersion && !activeVersion.is_live && (
                    <button
                      type="button"
                      onClick={() => handlePublishVersion(activeVersion)}
                      disabled={isVersionBusy}
                      title="เผยแพร่เวอร์ชันฉบับร่างนี้เป็นแผนที่ใช้งานจริง (Publish LIVE)"
                      className="h-9 px-2.5 rounded-xl bg-[#047857] hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs shrink-0 cursor-pointer transition-colors"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">เผยแพร่เป็น LIVE</span>
                    </button>
                  )}

                  {/* Manual Save & Revert Controls (Draft only; hidden in LIVE Read-Only mode) */}
                  {!isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleSave3DOverrides({ silent: false })}
                        disabled={isSaving3D || !hasUnsaved3D}
                        title={
                          hasUnsaved3D
                            ? "มีการแก้ไขที่ยังไม่บันทึก — คลิกเพื่อบันทึกทันที (Ctrl+S)"
                            : "บันทึกข้อมูลล่าสุดเรียบร้อยแล้ว"
                        }
                        aria-label="บันทึกแผนที่ 3D"
                        className={`h-9 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-all ${isSaving3D
                          ? "bg-sky-600 border-sky-600 text-white shadow-xs cursor-wait"
                          : hasUnsaved3D
                            ? "bg-teal-600 hover:bg-teal-700 border-teal-700 text-white shadow-sm ring-2 ring-teal-500/30 cursor-pointer"
                            : "bg-slate-50 border-slate-200 text-slate-400 cursor-default"
                          }`}
                      >
                        {isSaving3D ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span>กำลังบันทึก...</span>
                          </>
                        ) : hasUnsaved3D ? (
                          <>
                            <span className="w-2 h-2 rounded-full bg-amber-300 shrink-0" />
                            <Save className="w-3.5 h-3.5 shrink-0" />
                            <span>บันทึก</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                            <span className="text-slate-500">บันทึกแล้ว</span>
                          </>
                        )}
                      </button>

                      {hasUnsaved3D && !isSaving3D && (
                        <button
                          type="button"
                          onClick={handleRevert3DToLastSaved}
                          title="คืนค่าเดิมทั้งหมดกลับไปยังจุดที่บันทึกล่าสุดบนเซิร์ฟเวอร์"
                          aria-label="คืนค่าเดิม"
                          className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-700 text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden lg:inline">คืนค่าเดิม</span>
                        </button>
                      )}
                    </>
                  )}
                </div>

                <div className="h-5 w-px bg-slate-200 shrink-0" />

                {/* Center: Unified Select & Inspect Tool + Editing Mode Icon Strip */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleModeChange("select")}
                    title="เลือก / แก้ไขวัตถุและอาคาร 3D ทั้งหมด (V)"
                    aria-label="เลือก / แก้ไขวัตถุและอาคาร 3D ทั้งหมด (V)"
                    className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${mode === "select" && !isDrawingWalkway && !clickToPlace3D && placingElementKind === null
                      ? "bg-[#0F766E] text-white shadow-xs"
                      : "text-slate-600 hover:bg-slate-100"
                      }`}
                  >
                    <MousePointer2 className="w-4 h-4 shrink-0" />
                    {mode === "select" && !isDrawingWalkway && !clickToPlace3D && placingElementKind === null && (
                      <span className="hidden xl:inline">{modeLabel.select}</span>
                    )}
                  </button>

                  {!isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleModeChange("add_node")}
                        title="1. เพิ่ม/แก้ไขตึกและจุด"
                        aria-label="1. เพิ่ม/แก้ไขตึกและจุด"
                        className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${mode === "add_node"
                          ? "bg-[#0F766E] text-white shadow-xs"
                          : "text-slate-600 hover:bg-slate-100"
                          }`}
                      >
                        <Plus className="w-4 h-4 shrink-0" />
                        {mode === "add_node" && (
                          <span className="hidden xl:inline">{modeLabel.add_node}</span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleModeChange("draw_path")}
                        title="วาดเส้นทางอิสระ (คลิกต่อเนื่องแล้วบันทึก)"
                        aria-label="วาดเส้นทางอิสระ"
                        className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${mode === "draw_path"
                          ? "bg-orange-500 text-white shadow-xs"
                          : "text-slate-600 hover:bg-slate-100"
                          }`}
                      >
                        <PenTool className="w-4 h-4 shrink-0" />
                        {mode === "draw_path" && (
                          <span className="hidden xl:inline">{modeLabel.draw_path}</span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleModeChange("connect_edge")}
                        title="2. เชื่อมเส้นทาง"
                        aria-label="2. เชื่อมเส้นทาง"
                        className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${mode === "connect_edge"
                          ? "bg-[#0F766E] text-white shadow-xs"
                          : "text-slate-600 hover:bg-slate-100"
                          }`}
                      >
                        <GitBranch className="w-4 h-4 shrink-0" />
                        {mode === "connect_edge" && (
                          <span className="hidden xl:inline">
                            {modeLabel.connect_edge}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleModeChange("toggle_edge")}
                        title="3. เปิด/ปิด และแก้ไขคุณสมบัติเส้นทาง"
                        aria-label="3. เปิด/ปิดเส้นทาง"
                        className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${mode === "toggle_edge"
                          ? "bg-[#1D4ED8] text-white shadow-xs"
                          : "text-slate-600 hover:bg-slate-100"
                          }`}
                      >
                        <ToggleLeft className="w-4 h-4 shrink-0" />
                        {mode === "toggle_edge" && (
                          <span className="hidden xl:inline">{modeLabel.toggle_edge}</span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleModeChange("delete")}
                        title="4. ลบจุด / เส้นเชื่อม"
                        aria-label="4. ลบจุด / เส้นเชื่อม"
                        className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${mode === "delete"
                          ? "bg-[#BE123C] text-white shadow-xs"
                          : "text-slate-600 hover:bg-slate-100"
                          }`}
                      >
                        <Trash2 className="w-4 h-4 shrink-0" />
                        {mode === "delete" && (
                          <span className="hidden xl:inline">{modeLabel.delete}</span>
                        )}
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowSurveys((prev) => !prev)}
                    title={`5. แสดง Survey Tracks (${surveys.length})`}
                    aria-label="5. แสดง Survey Tracks"
                    className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${showSurveys
                      ? "bg-orange-500 text-white shadow-xs"
                      : "text-slate-600 hover:bg-slate-100"
                      }`}
                  >
                    <Route className="w-4 h-4 shrink-0" />
                    {showSurveys && (
                      <span className="hidden xl:inline">
                        Survey ({surveys.length})
                      </span>
                    )}
                  </button>

                  {!isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={handleToggleDrawCoveredWalkway}
                        title="วาดเส้นทางเดินมีหลังคา (W)"
                        aria-label="วาดเส้นทางเดินมีหลังคา"
                        className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${isDrawingWalkway
                          ? "bg-orange-600 text-white shadow-xs"
                          : "text-orange-700 hover:bg-orange-50"
                          }`}
                      >
                        <span className="relative inline-flex items-center shrink-0">
                          <Footprints className="w-4 h-4" />
                          <Umbrella className="w-2.5 h-2.5 -ml-1 -mt-2" />
                        </span>
                        <span className="hidden xl:inline">วาดเส้นทางเดินมีหลังคา</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (mode === "customize_3d") {
                            setPanel3DCollapsed((prev) => !prev);
                          } else {
                            handleModeChange("customize_3d");
                          }
                        }}
                        title="ปรับแต่งและวางโมเดล 3D"
                        aria-label="โมเดล 3D"
                        className={`h-9 px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${mode === "customize_3d"
                          ? "bg-sky-600 text-white shadow-xs"
                          : "text-slate-600 hover:bg-slate-100"
                          }`}
                      >
                        <Box className="w-4 h-4 shrink-0" />
                        {mode === "customize_3d" && (
                          <span className="hidden xl:inline">
                            {modeLabel.customize_3d}
                            {hasUnsaved3D ? " *" : ""}
                          </span>
                        )}
                      </button>
                    </>
                  )}

                  <div className="h-5 w-px bg-slate-200 shrink-0" />

                  {/* Right: Preview Link + Undo / Redo / Shortcuts / Info */}
                  {activeVersion && (
                    <a
                      href={`/?preview_version_id=${activeVersion.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="ดูตัวอย่างหน้าผู้ใช้สำหรับเวอร์ชันนี้ (Preview)"
                      aria-label="ดูตัวอย่างหน้าผู้ใช้"
                      className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-sky-50 hover:border-sky-300 text-slate-600 hover:text-sky-700 flex items-center justify-center shrink-0 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                  {!isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={handleGlobalUndo}
                        disabled={
                          isUndoingMap ||
                          (draftPathPoints.length === 0 &&
                            undoStack.length === 0 &&
                            mapUndoStack.length === 0)
                        }
                        title="ย้อนกลับ (Ctrl+Z)"
                        aria-label="ย้อนกลับ"
                        className="w-9 h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-35 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        {isUndoingMap ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Undo2 className="w-4 h-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleRedo3D}
                        disabled={redoStack.length === 0}
                        title="ทำซ้ำ (Ctrl+Y / Ctrl+Shift+Z)"
                        aria-label="ทำซ้ำ"
                        className="w-9 h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-35 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Redo2 className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setShortcutsHelpOpen((prev) => !prev)}
                    title="คีย์ลัดทั้งหมด (?)"
                    aria-label="คีย์ลัดทั้งหมด"
                    className={`w-9 h-9 rounded-xl border text-xs font-bold flex items-center justify-center transition-colors cursor-pointer ${shortcutsHelpOpen
                      ? "bg-[#0F766E] border-[#0F766E] text-white"
                      : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600"
                      }`}
                  >
                    <Keyboard className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setModeInfoOpen((prev) => !prev)}
                    title="วิธีใช้งาน"
                    aria-label="วิธีใช้งาน"
                    aria-expanded={modeInfoOpen}
                    className={`w-9 h-9 rounded-xl border text-xs font-bold flex items-center justify-center transition-colors cursor-pointer ${modeInfoOpen
                      ? "bg-[#0F766E] border-[#0F766E] text-white"
                      : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600"
                      }`}
                  >
                    <Info className="w-4 h-4" />
                  </button>
                </div>

                <div className="h-5 w-px bg-slate-200 shrink-0" />

                {/* Right: Fullscreen / Hide Left Admin Sidebar */}
                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  title={sidebarHidden ? "แสดงเมนู" : "เต็มจอ"}
                  aria-label={sidebarHidden ? "แสดงเมนู" : "เต็มจอ"}
                  className={`h-9 px-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${sidebarHidden
                    ? "bg-[#0F766E] border-[#0F766E] text-white"
                    : "border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
                    }`}
                >
                  {sidebarHidden ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                  <span className="hidden 2xl:inline">
                    {sidebarHidden ? "แสดงเมนู" : "เต็มจอ"}
                  </span>
                </button>
              </div>

              {canScrollTopRight && (
                <button
                  type="button"
                  onClick={() => scrollTopBarBy(240)}
                  aria-label="เลื่อนแถบเครื่องมือไปทางขวา"
                  className="hidden md:flex shrink-0 w-7 self-stretch bg-white hover:bg-slate-100 border-l border-slate-200 text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* LIVE Version Status Bar — Read-Only Lock or Active Live-Editing Warning */}
            {isReadOnly && activeVersion && !liveWarningDismissed && (
              <div className="pointer-events-auto self-start bg-white/95 backdrop-blur-md border border-slate-200 shadow-sm rounded-lg py-1.5 px-3 inline-flex items-center gap-2 text-xs text-slate-700">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>โหมดดูอย่างเดียว (LIVE)</span>
                </span>
                <span className="w-px h-3.5 bg-slate-200" />
                <button
                  type="button"
                  onClick={handleRequestUnlockLiveEdit}
                  className="h-7 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                >
                  <span>แก้ไขแมพจริง</span>
                </button>
                <button
                  type="button"
                  onClick={handleQuickCreateDraftFromLive}
                  disabled={isVersionBusy}
                  className="h-7 px-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-60 text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                >
                  {isVersionBusy && (
                    <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  )}
                  <span>สร้างฉบับร่าง</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLiveWarningDismissed(true)}
                  title="ซ่อนแถบแจ้งเตือนนี้"
                  aria-label="ปิดแถบแจ้งเตือนโหมดดูอย่างเดียว"
                  className="w-6 h-6 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {isLiveEditing && activeVersion && (
              <div
                role="status"
                className="pointer-events-auto self-start bg-white/95 backdrop-blur-md border border-amber-300/90 shadow-sm rounded-lg py-1.5 px-3 inline-flex items-center gap-2.5 text-xs"
              >
                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                <span className="font-medium text-slate-800">
                  กำลังแก้ไขแมพใช้งานจริง
                </span>
                <span className="w-px h-3.5 bg-slate-200" />
                <button
                  type="button"
                  onClick={() => setLiveEditUnlocked(false)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  ล็อกกลับ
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
            {(mode === "customize_3d" || mode === "select") &&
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

            {/* Floating Freeform Draw Path Bar */}
            {mode === "draw_path" && (
              <div className="pointer-events-auto self-start bg-white/95 backdrop-blur border border-orange-200 shadow-md rounded-xl px-3 py-2 flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-bold text-orange-600 inline-flex items-center gap-1.5">
                  <PenTool className="w-3.5 h-3.5" />
                  <span>
                    วาดเส้นอิสระ ({draftPathPoints.length} จุด)
                  </span>
                </span>
                <input
                  type="text"
                  value={edgeInstruction}
                  onChange={(e) => setEdgeInstruction(e.target.value)}
                  placeholder="คำอธิบายทางเดิน (ไม่บังคับ)"
                  className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-[#0F172A] w-40 focus:outline-none focus:border-orange-500"
                />
                <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={edgeWheelchair}
                    onChange={(e) => setEdgeWheelchair(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#0F766E]"
                  />
                  <Accessibility className="w-3.5 h-3.5 text-[#0F766E]" />
                  <span>รถเข็น</span>
                </label>
                <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={edgeCovered}
                    onChange={(e) => setEdgeCovered(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-600"
                  />
                  <Umbrella className="w-3.5 h-3.5 text-sky-600" />
                  <span>มีหลังคา</span>
                </label>
                <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={edgeIndoor}
                    onChange={(e) => setEdgeIndoor(e.target.checked)}
                    className="w-3.5 h-3.5 accent-violet-600"
                  />
                  <Building2 className="w-3.5 h-3.5 text-violet-600" />
                  <span>ทะลุอาคาร</span>
                </label>

                <div className="flex items-center gap-1.5 ml-auto">
                  <button
                    type="button"
                    disabled={draftPathPoints.length === 0 || isSavingDraftPath}
                    onClick={() =>
                      setDraftPathPoints((prev) => prev.slice(0, -1))
                    }
                    className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-xs font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    <span>ย้อน 1 จุด</span>
                  </button>
                  <button
                    type="button"
                    disabled={draftPathPoints.length === 0 || isSavingDraftPath}
                    onClick={() => setDraftPathPoints([])}
                    className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-xs font-bold text-[#BE123C] cursor-pointer"
                  >
                    ล้าง
                  </button>
                  <button
                    type="button"
                    disabled={draftPathPoints.length < 2 || isSavingDraftPath}
                    onClick={handleSaveDraftPath}
                    className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {isSavingDraftPath ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>บันทึกเส้นทาง</span>
                  </button>
                </div>
              </div>
            )}

            {/* Compact Floating Options Bar for Mode 2 (Connect Edge) */}
            {mode === "connect_edge" && (
              <div className="pointer-events-auto self-start bg-white/95 backdrop-blur border border-slate-200 shadow-md rounded-xl px-3 py-2 flex flex-wrap items-center gap-3">
                <span className="text-xs font-bold text-[#0F766E]">
                  {selectedSourceNodeId
                    ? `ต้นทาง #${selectedSourceNodeId} → คลิกจุดปลายทาง`
                    : "คลิกจุดที่ 1 → จุดที่ 2"}
                </span>
                <input
                  type="text"
                  value={edgeInstruction}
                  onChange={(e) => setEdgeInstruction(e.target.value)}
                  placeholder="คำอธิบายทางเดิน (ไม่บังคับ)"
                  className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-[#0F172A] w-44 focus:outline-none focus:border-[#0F766E]"
                />
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={edgeWheelchair}
                    onChange={(e) => setEdgeWheelchair(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#0F766E]"
                  />
                  <Accessibility className="w-3.5 h-3.5 text-[#0F766E]" />
                  <span>รถเข็น</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={edgeCovered}
                    onChange={(e) => setEdgeCovered(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-600"
                  />
                  <Umbrella className="w-3.5 h-3.5 text-sky-600" />
                  <span>มีหลังคา</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={edgeIndoor}
                    onChange={(e) => setEdgeIndoor(e.target.checked)}
                    className="w-3.5 h-3.5 accent-violet-600"
                  />
                  <Building2 className="w-3.5 h-3.5 text-violet-600" />
                  <span>ทะลุอาคาร</span>
                </label>
              </div>
            )}
          </div>

          {/* Re-open button when 3D Studio panel is closed (available in both Select and 3D Studio modes) */}
          {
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
                className="absolute bottom-4 right-3 z-[430] h-10 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-lg inline-flex items-center gap-2 cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>เปิดแผง 3D Studio{hasUnsaved3D ? " *" : ""}</span>
              </button>
            )
          }

          {/* Floating Freeform Draw Path Bar */}
          {mode === "draw_path" && (
            <div className="pointer-events-auto self-start bg-white/95 backdrop-blur border border-orange-200 shadow-md rounded-xl px-3 py-2 flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-bold text-orange-600 inline-flex items-center gap-1.5">
                <PenTool className="w-3.5 h-3.5" />
                <span>
                  วาดเส้นอิสระ ({draftPathPoints.length} จุด)
                </span>
              </span>
              <input
                type="text"
                value={edgeInstruction}
                onChange={(e) => setEdgeInstruction(e.target.value)}
                placeholder="คำอธิบายทางเดิน (ไม่บังคับ)"
                className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-[#0F172A] w-40 focus:outline-none focus:border-orange-500"
              />
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeWheelchair}
                  onChange={(e) => setEdgeWheelchair(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#0F766E]"
                />
                <Accessibility className="w-3.5 h-3.5 text-[#0F766E]" />
                <span>รถเข็น</span>
              </label>
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeCovered}
                  onChange={(e) => setEdgeCovered(e.target.checked)}
                  className="w-3.5 h-3.5 accent-sky-600"
                />
                <Umbrella className="w-3.5 h-3.5 text-sky-600" />
                <span>มีหลังคา</span>
              </label>
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeIndoor}
                  onChange={(e) => setEdgeIndoor(e.target.checked)}
                  className="w-3.5 h-3.5 accent-violet-600"
                />
                <Building2 className="w-3.5 h-3.5 text-violet-600" />
                <span>ทะลุอาคาร</span>
              </label>

              <div className="flex items-center gap-1.5 ml-auto">
                <button
                  type="button"
                  disabled={draftPathPoints.length === 0 || isSavingDraftPath}
                  onClick={() =>
                    setDraftPathPoints((prev) => prev.slice(0, -1))
                  }
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-xs font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>ย้อน 1 จุด</span>
                </button>
                <button
                  type="button"
                  disabled={draftPathPoints.length === 0 || isSavingDraftPath}
                  onClick={() => setDraftPathPoints([])}
                  className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-xs font-bold text-[#BE123C] cursor-pointer"
                >
                  ล้าง
                </button>
                <button
                  type="button"
                  disabled={draftPathPoints.length < 2 || isSavingDraftPath}
                  onClick={handleSaveDraftPath}
                  className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingDraftPath ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>บันทึกเส้นทาง</span>
                </button>
              </div>
            </div>
          )}

          {/* Compact Floating Options Bar for Mode 2 (Connect Edge) */}
          {mode === "connect_edge" && (
            <div className="pointer-events-auto self-start bg-white/95 backdrop-blur border border-slate-200 shadow-md rounded-xl px-3 py-2 flex flex-wrap items-center gap-3">
              <span className="text-xs font-bold text-[#0F766E]">
                {selectedSourceNodeId
                  ? `ต้นทาง #${selectedSourceNodeId} → คลิกจุดปลายทาง`
                  : "คลิกจุดที่ 1 → จุดที่ 2"}
              </span>
              <input
                type="text"
                value={edgeInstruction}
                onChange={(e) => setEdgeInstruction(e.target.value)}
                placeholder="คำอธิบายทางเดิน (ไม่บังคับ)"
                className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-[#0F172A] w-44 focus:outline-none focus:border-[#0F766E]"
              />
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeWheelchair}
                  onChange={(e) => setEdgeWheelchair(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#0F766E]"
                />
                <Accessibility className="w-3.5 h-3.5 text-[#0F766E]" />
                <span>รถเข็น</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeCovered}
                  onChange={(e) => setEdgeCovered(e.target.checked)}
                  className="w-3.5 h-3.5 accent-sky-600"
                />
                <Umbrella className="w-3.5 h-3.5 text-sky-600" />
                <span>มีหลังคา</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeIndoor}
                  onChange={(e) => setEdgeIndoor(e.target.checked)}
                  className="w-3.5 h-3.5 accent-violet-600"
                />
                <Building2 className="w-3.5 h-3.5 text-violet-600" />
                <span>ทะลุอาคาร</span>
              </label>
            </div>
          )}
        </div>

      </div>{/* End Left/Main Map Canvas Flex Child */}

      {/* ==================== ADOBE-STYLE VERTICAL TOOL RAIL (Creation Tools + Shortcuts) ==================== */}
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
                  <p>• กด <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">Ctrl + S</kbd> บันทึกทันที · <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">?</kbd> ดูคีย์ลัดทั้งหมด</p>
                </div>
              </div>
            )}

            {/* TAB: LAYERS (Isolated React.memo List with Visibility & Lock Controls) */}
            {inspectorTab === "layers" && (
              <StudioLayersTab
                layers={studioLayers}
                selectedId={selected3D?.id || selectedElement?.id || null}
                lockedIds={lockedIds}
                search={layerSearch}
                onSearchChange={setLayerSearch}
                onSelect={handleSelectLayerItem}
                onToggleHidden={handleToggleLayerHidden}
                onToggleLock={toggleLockId}
              />
            )}

            {/* TAB: PROPERTIES (Selected Building / Element / Building Picker) */}
            {inspectorTab === "properties" && (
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

                  {!selected3D && !selectedElement ? (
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
                              "ตั้งเป็นไม่มีข้อมูลแล้ว (พิมพ์ชื่อป้ายเองได้อิสระ)"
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
                          placeholder={
                            selected3D.is_blank
                              ? "ชื่อป้ายบนแผนที่ (เว้นว่างได้ถ้าไม่ต้องการแสดงชื่อ)"
                              : "ชื่อป้ายแสดงบนแผนที่ (ซิงค์อัตโนมัติเมื่อผูกตึก)"
                          }
                          className="w-full min-h-[36px] px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-sky-500"
                        />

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
                          placeholder={
                            selected3D.is_blank
                              ? "พิมพ์ชื่อป้ายอิสระ (เช่น ป้อมยาม, โรงจอดรถ) หรือเว้นว่าง"
                              : "ชื่อป้ายแสดงบนแผนที่ (ซิงค์อัตโนมัติเมื่อผูกตึก)"
                          }
                          className="w-full min-h-[36px] px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-sky-500"
                        />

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
                                    className={`h-6 rounded-md border text-[11px] font-medium tabular-nums transition-colors cursor-pointer ${
                                      active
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
                                className={`px-2 py-0.5 rounded-md text-[11px] font-medium tabular-nums transition-colors cursor-pointer ${
                                  nudgeStepM === step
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
                          className={`w-full h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                            clickToMove3D
                              ? "bg-amber-500 border-amber-600 text-white"
                              : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          {clickToMove3D
                            ? "คลิกบนแผนที่เพื่อย้ายมาวางจุดนั้น..."
                            : "คลิกบนแผนที่เพื่อย้ายจุดกึ่งกลาง"}
                        </button>
                      </div>

                      {/* Wall Map Color Presets + Color Picker */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                          <span>สีบล็อก (โทนสีแผนผัง รพ.)</span>
                          <input
                            type="color"
                            value={selected3D.color || "#E2E8F0"}
                            onClick={pushUndoSnapshot}
                            onChange={(e) =>
                              updateSelected3DField({ color: e.target.value })
                            }
                            className="w-7 h-6 rounded border border-slate-200 cursor-pointer"
                            aria-label="เลือกสีบล็อกอิสระ"
                          />
                        </div>
                        <div className="grid grid-cols-6 gap-1.5">
                          {WALL_MAP_COLOR_PRESETS.map((preset) => (
                            <button
                              key={preset.color}
                              type="button"
                              onClick={() =>
                                updateSelected3DField(
                                  { color: preset.color },
                                  undefined,
                                  true
                                )
                              }
                              title={preset.label}
                              className={`h-7 rounded-lg border-2 cursor-pointer transition-transform ${selected3D.color?.toLowerCase() ===
                                preset.color.toLowerCase()
                                ? "border-sky-600 scale-105"
                                : "border-slate-200 hover:scale-105"
                                }`}
                              style={{ backgroundColor: preset.color }}
                            />
                          ))}
                        </div>
                      </div>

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

      {/* Floating Draw New Orange Walkway Bar */}
      {
        isDrawingWalkway && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-[460] rounded-2xl bg-white/98 backdrop-blur-md border border-orange-300 shadow-2xl px-4 py-2.5 flex items-center gap-2.5 flex-wrap max-w-[94vw]">
            <div className="flex items-center gap-2 text-xs font-bold text-orange-800">
              <Umbrella className="w-4 h-4 text-orange-600 shrink-0" />
              <span>
                กำลังวาดเส้นส้ม ({draftWalkwayPoints.length} จุด) — คลิกบนแผนที่เพื่อวางแนว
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
                className="h-8 px-3 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>สร้างเส้นส้ม</span>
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

      {/* Add / Edit Node Modal */}
      {
        nodeModal && (
          <div className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-heading text-base font-bold text-[#0F172A]">
                  {nodeModal.id
                    ? `แก้ไขข้อมูลจุด #${nodeModal.id}`
                    : "เพิ่มตึกหรือจุดแยกทางเดินใหม่"}
                </h2>
                <button
                  type="button"
                  onClick={() => setNodeModal(null)}
                  className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveNode} className="p-5 space-y-4">
                {/* Lat / Lng */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Latitude
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      value={nodeModal.lat}
                      onChange={(e) =>
                        setNodeModal((prev) =>
                          prev ? { ...prev, lat: Number(e.target.value) } : null
                        )
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Longitude
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      value={nodeModal.lng}
                      onChange={(e) =>
                        setNodeModal((prev) =>
                          prev ? { ...prev, lng: Number(e.target.value) } : null
                        )
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                </div>

                {/* Is Building checkbox */}
                <label className="flex items-center gap-3 p-3.5 rounded-xl bg-teal-50/70 border border-teal-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={nodeModal.is_building}
                    onChange={(e) =>
                      setNodeModal((prev) =>
                        prev
                          ? {
                            ...prev,
                            is_building: e.target.checked,
                            node_type: e.target.checked ? "building" : "junction",
                          }
                          : null
                      )
                    }
                    className="w-5 h-5 accent-[#0F766E]"
                  />
                  <div>
                    <span className="block text-sm font-bold text-[#0F172A]">
                      เป็นอาคาร / จุดหมายปลายทาง (is_building)
                    </span>
                    <span className="block text-xs text-slate-600">
                      ติ๊กเลือกเพื่อให้แสดงในช่องค้นหาอาคารสำหรับผู้ป่วยทั่วไป
                    </span>
                  </div>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-violet-200 bg-violet-50/60 p-3">
                  <label className="block text-xs font-semibold text-slate-700">
                    ประเภทจุด
                    <select
                      value={nodeModal.node_type}
                      onChange={(e) =>
                        setNodeModal((prev) =>
                          prev ? { ...prev, node_type: e.target.value } : null
                        )
                      }
                      className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 text-sm"
                    >
                      <option value="building">อาคาร / จุดหมาย</option>
                      <option value="junction">ทางแยก</option>
                      <option value="building_entrance">ทางเข้า-ออกอาคาร</option>
                      <option value="indoor_walkway">ทางเดินในอาคาร</option>
                      <option value="elevator">ลิฟต์</option>
                      <option value="stairs">บันได</option>
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    ชั้น
                    <input
                      type="text"
                      value={nodeModal.floor}
                      onChange={(e) =>
                        setNodeModal((prev) =>
                          prev ? { ...prev, floor: e.target.value } : null
                        )
                      }
                      placeholder="เช่น 1, 2, G, B1"
                      className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 text-sm"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    สังกัดอาคาร
                    <select
                      value={nodeModal.building_node_id}
                      onChange={(e) =>
                        setNodeModal((prev) =>
                          prev
                            ? { ...prev, building_node_id: Number(e.target.value) }
                            : null
                        )
                      }
                      className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 text-sm"
                    >
                      <option value={0}>ไม่ระบุ / ภายนอกอาคาร</option>
                      {nodes
                        .filter(
                          (node) => node.is_building && node.id !== nodeModal.id
                        )
                        .map((node) => (
                          <option key={node.id} value={node.id}>
                            {node.name || `อาคาร #${node.id}`}
                          </option>
                        ))}
                    </select>
                  </label>
                  <p className="sm:col-span-3 text-[11px] leading-relaxed text-violet-900/80">
                    เลือกอาคารและชั้นให้กับจุดภายใน เพื่อให้ผู้ใช้เปิดดูเส้นทางย่อยและสลับชั้นได้
                  </p>
                </div>

                {/* Name */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">
                    ชื่ออาคารหรือชื่อจุด
                  </label>
                  <input
                    type="text"
                    value={nodeModal.name}
                    onChange={(e) =>
                      setNodeModal((prev) =>
                        prev ? { ...prev, name: e.target.value } : null
                      )
                    }
                    placeholder="เช่น ตึก 8 ชั้น (อาคารหลักกลาง) หรือ ทางแยกหน้าป้อม รปภ."
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>

                {/* Indoor Guide */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">
                    คำแนะนำการเดินภายในอาคาร (Indoor Guide)
                  </label>
                  <textarea
                    rows={3}
                    value={nodeModal.indoor_guide}
                    onChange={(e) =>
                      setNodeModal((prev) =>
                        prev ? { ...prev, indoor_guide: e.target.value } : null
                      )
                    }
                    placeholder="เช่น เข้าประตูหลักแล้วขึ้นลิฟต์ด้านขวา ชั้น 1 ห้องยา, ชั้น 2 MICU"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#0F766E]"
                  />
                </div>

                {/* Building Photo Upload */}
                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-slate-700">
                    รูปภาพหน้าอาคาร
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="min-h-[44px] px-4 rounded-xl bg-slate-100 hover:bg-teal-50 border border-slate-200 hover:border-teal-300 text-sm font-semibold text-slate-800 inline-flex items-center gap-2 cursor-pointer transition-colors">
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
                        className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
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

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setNodeModal(null)}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingNode}
                    className="min-h-[44px] px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    {isSavingNode && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>บันทึกข้อมูล</span>
                  </button>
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
                    <span>ทางเชื่อมมีหลังคา กันแดด/กันฝน (is_covered)</span>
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
                    ["Ctrl + S", "บันทึก 3D ทันที"],
                    ["Ctrl + Z", "เลิกทำ (Undo)"],
                    ["Ctrl + Y", "ทำซ้ำ (Redo)"],
                    ["Ctrl + D", "คัดลอกบล็อก 3D ที่เลือก"],
                    ["Delete", "ลบวัตถุที่เลือก"],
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
    </div >
  );
}
