"use client";

import React from "react";
import { RoadControls, type RoadStudio } from "./RoadStudio";
import {
  Accessibility,
  Activity,
  Box,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  Group,
  Info,
  Keyboard,
  Layers,
  Loader2,
  Lock,
  MapPin,
  MapPinPlus,
  Maximize2,
  Minimize2,
  MousePointer2,
  PenTool,
  Pencil,
  Plus,
  Redo2,
  Road,
  RotateCcw,
  Route,
  Save,
  SlidersHorizontal,
  Trash2,
  Umbrella,
  Undo2,
  Ungroup,
  UploadCloud,
  Waypoints,
  X,
} from "lucide-react";
import type { MapNode, MapVersion } from "@/lib/api";
import type { AdminEditorMode } from "@/components/maps/AdminMapEditor";
import { formatLiveVersionDisplayName } from "@/utils/adminHelpers";
import type { WorkspaceMode } from "@/utils/adminMapHitTest";

export type PrimaryEditorMode =
  | "select"
  | "routing"
  | "place_building"
  | "model_3d";

export interface MapEditorToolbarProps {
  // Workspace mode & visibility
  workspaceMode: WorkspaceMode;
  onRequestWorkspaceModeChange: (nextMode: WorkspaceMode) => void;
  hideAllNodes: boolean;
  onToggleHideAllNodes: () => void;
  hasPausedUnsavedEdits?: boolean;

  // Version & persistence
  versions: MapVersion[];
  activeVersion: MapVersion | null;
  activeVersionId: number | null;
  isReadOnly: boolean;
  isVersionBusy: boolean;
  graphHealthIssueCount: number;
  hasUnsaved3D: boolean;
  isSaving3D: boolean;
  hasAnyPendingSave: boolean;
  isSavingAnyPending: boolean;
  onSwitchVersion: (versionId: number) => void;
  onOpenCloneModal: () => void;
  onOpenEditVersionModal: () => void;
  onOpenGraphHealth: () => void;
  onPublishVersion: (version: MapVersion) => void;
  onSaveAllPending: () => void;
  onRevert3D: () => void;

  // Mode & tool states
  mode: AdminEditorMode;
  selectToggleActive: boolean;
  onToggleSelectOverride: () => void;
  onClearSelectOverride: () => void;
  onExitToolPanel: () => void;
  routeOnlyMode: boolean;
  onToggleRouteOnlyMode: () => void;
  isDrawingWalkway: boolean;
  isPlacingDBBuilding: boolean;
  clickToPlace3D: boolean;
  placingElementKind: string | null;
  placingArrivalBuilding: { id: number; name: string } | null;
  panel3DCollapsed: boolean;
  onModeChange: (nextMode: AdminEditorMode) => void;
  roadStudio: RoadStudio;
  canOpenRoads: boolean;
  roadsDirty: boolean;
  otherEditsPending: boolean;
  onTogglePlaceDBBuilding: () => void;
  onToggleDrawCoveredWalkway: () => void;
  onActivateFreeformBlock3D: () => void;
  onToggle3DPanel: () => void;
  onCancelPlacingArrival: () => void;

  // 3D Grouping controls
  multiSelectedCount?: number;
  selectedGroupId?: string | null;
  selectedGroupName?: string | null;
  editingGroupChild?: boolean;
  onGroupSelected?: () => void;
  onUngroupSelected?: () => void;
  onReturnToParentGroup?: () => void;

  // Routing sub-bar states
  nodes: MapNode[];
  draftPathPointsCount: number;
  canSaveDraftPath: boolean;
  isSingleNewDraftPoint: boolean;
  isSavingDraftPath: boolean;
  selectedSourceNodeId: number | null;
  edgeInstruction: string;
  edgeWheelchair: boolean;
  edgeCovered: boolean;
  edgeIndoor: boolean;
  draftPathArrivalBuildingId: number;
  onEdgeInstructionChange: (val: string) => void;
  onEdgeWheelchairChange: (val: boolean) => void;
  onEdgeCoveredChange: (val: boolean) => void;
  onEdgeIndoorChange: (val: boolean) => void;
  onDraftPathArrivalBuildingIdChange: (id: number) => void;
  onUndoDraftPoint: () => void;
  onClearDraftPoints: () => void;
  onSaveDraftPath: () => void;

  // Secondary layer & utility controls
  showSurveys: boolean;
  surveyCount: number;
  onToggleSurveys: () => void;
  canUndo: boolean;
  isUndoingMap: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  shortcutsHelpOpen: boolean;
  onToggleShortcutsHelp: () => void;
  modeInfoOpen: boolean;
  onToggleModeInfo: () => void;
  sidebarHidden: boolean;
  onToggleFullscreen: () => void;

  // Horizontal scroll support for narrow screens
  topBarRef: React.RefObject<HTMLDivElement | null>;
  canScrollTopLeft: boolean;
  canScrollTopRight: boolean;
  onTopBarScroll: () => void;
  onScrollTopBarBy: (delta: number) => void;
}

const ROUTING_SUB_MODES: ReadonlySet<AdminEditorMode> = new Set([
  "edit_roads",
  "draw_path",
  "connect_edge",
  "place_node",
  "delete",
  "toggle_edge",
]);

export function resolvePrimaryEditorMode(
  mode: AdminEditorMode,
  isDrawingWalkway: boolean,
  isPlacingDBBuilding: boolean,
  clickToPlace3D: boolean,
  placingElementKind: string | null,
  placingArrivalBuilding: { id: number; name: string } | null
): PrimaryEditorMode {
  if (isPlacingDBBuilding) {
    return "place_building";
  }
  if (
    mode === "customize_3d" ||
    isDrawingWalkway ||
    clickToPlace3D ||
    placingElementKind !== null
  ) {
    return "model_3d";
  }
  if (ROUTING_SUB_MODES.has(mode) || placingArrivalBuilding !== null) {
    return "routing";
  }
  return "select";
}

export default function MapEditorToolbar({
  workspaceMode,
  onRequestWorkspaceModeChange,
  hideAllNodes,
  onToggleHideAllNodes,
  hasPausedUnsavedEdits = false,
  versions,
  activeVersion,
  activeVersionId,
  isReadOnly,
  isVersionBusy,
  graphHealthIssueCount,
  hasUnsaved3D,
  isSaving3D,
  hasAnyPendingSave,
  isSavingAnyPending,
  onSwitchVersion,
  onOpenCloneModal,
  onOpenEditVersionModal,
  onOpenGraphHealth,
  onPublishVersion,
  onSaveAllPending,
  onRevert3D,
  mode,
  selectToggleActive,
  onToggleSelectOverride,
  onClearSelectOverride,
  onExitToolPanel,
  routeOnlyMode,
  onToggleRouteOnlyMode,
  isDrawingWalkway,
  isPlacingDBBuilding,
  clickToPlace3D,
  placingElementKind,
  placingArrivalBuilding,
  panel3DCollapsed,
  onModeChange,
  roadStudio,
  canOpenRoads,
  roadsDirty,
  otherEditsPending,
  onTogglePlaceDBBuilding,
  onToggleDrawCoveredWalkway,
  onActivateFreeformBlock3D,
  onToggle3DPanel,
  onCancelPlacingArrival,
  multiSelectedCount = 0,
  selectedGroupId = null,
  selectedGroupName = null,
  editingGroupChild = false,
  onGroupSelected,
  onUngroupSelected,
  onReturnToParentGroup,
  nodes,
  draftPathPointsCount,
  canSaveDraftPath,
  isSingleNewDraftPoint,
  isSavingDraftPath,
  selectedSourceNodeId,
  edgeInstruction,
  edgeWheelchair,
  edgeCovered,
  edgeIndoor,
  draftPathArrivalBuildingId,
  onEdgeInstructionChange,
  onEdgeWheelchairChange,
  onEdgeCoveredChange,
  onEdgeIndoorChange,
  onDraftPathArrivalBuildingIdChange,
  onUndoDraftPoint,
  onClearDraftPoints,
  onSaveDraftPath,
  showSurveys,
  surveyCount,
  onToggleSurveys,
  canUndo,
  isUndoingMap,
  canRedo,
  onUndo,
  onRedo,
  shortcutsHelpOpen,
  onToggleShortcutsHelp,
  modeInfoOpen,
  onToggleModeInfo,
  sidebarHidden,
  onToggleFullscreen,
  topBarRef,
  canScrollTopLeft,
  canScrollTopRight,
  onTopBarScroll,
  onScrollTopBarBy,
}: MapEditorToolbarProps) {
  const primaryMode = resolvePrimaryEditorMode(
    mode,
    isDrawingWalkway,
    isPlacingDBBuilding,
    clickToPlace3D,
    placingElementKind,
    placingArrivalBuilding
  );

  const isViewerMode = workspaceMode === "viewer";

  const buildingNodes = React.useMemo(
    () => nodes.filter((n) => n.is_building),
    [nodes]
  );

  const isSavingTop = isSavingAnyPending || isSaving3D;
  const editingRoads = mode === "edit_roads";
  const editingWalkingPath =
    mode === "draw_path" || mode === "connect_edge" || mode === "place_node" || mode === "delete";
  const lastWalkingMode = React.useRef<AdminEditorMode>("draw_path");
  React.useEffect(() => {
    if (editingWalkingPath) lastWalkingMode.current = mode;
  }, [editingWalkingPath, mode]);

  const canSave = editingRoads ? roadsDirty && canOpenRoads && !roadStudio.points.length : hasAnyPendingSave;

  const saveButtonTooltip = (() => {
    if (editingRoads && roadStudio.points.length) return "จบเส้นถนนด้วย Enter หรือยกเลิกด้วย Esc ก่อนบันทึก";
    if (editingRoads) return "บันทึกเฉพาะถนนในฉบับร่าง (Ctrl+S) งานอื่นจะยังคงค้างอยู่";
    if (!hasAnyPendingSave) {
      return "ตึกและเส้นทางที่แก้ไขจะบันทึกลงฉบับร่างอัตโนมัติ • กด Ctrl+S เพื่อบันทึกงาน 3D และเส้นที่กำลังวาดค้างไว้";
    }
    if (hasUnsaved3D && canSaveDraftPath) {
      return isSingleNewDraftPoint
        ? "บันทึกงาน 3D และจุดที่วางค้างไว้ (Ctrl+S)"
        : "บันทึกงาน 3D และเส้นทางที่วาดค้างไว้ (Ctrl+S)";
    }
    if (hasUnsaved3D) {
      return "บันทึกงาน 3D ที่แก้ไขค้างไว้ (Ctrl+S)";
    }
    return isSingleNewDraftPoint
      ? "บันทึกจุดที่วางค้างไว้ (Ctrl+S)"
      : "บันทึกเส้นทางที่วาดค้างไว้ (Ctrl+S)";
  })();

  const handleSelectPrimaryMode = (next: PrimaryEditorMode) => {
    if (next === "select") {
      onToggleSelectOverride();
      return;
    }
    if (next === "place_building") {
      if (isPlacingDBBuilding && selectToggleActive) {
        onClearSelectOverride();
        return;
      }
      onClearSelectOverride();
      onCancelPlacingArrival();
      onTogglePlaceDBBuilding();
      return;
    }
    if (isPlacingDBBuilding) {
      onTogglePlaceDBBuilding();
    }
    if (next === "routing") {
      onClearSelectOverride();
      onCancelPlacingArrival();
      if (!ROUTING_SUB_MODES.has(mode) || mode === "toggle_edge") {
        onModeChange("draw_path");
      }
      return;
    }
    if (next === "model_3d") {
      if (primaryMode === "model_3d" && selectToggleActive) {
        onClearSelectOverride();
        return;
      }
      onClearSelectOverride();
      onCancelPlacingArrival();
      if (mode === "customize_3d" && !isDrawingWalkway) {
        onToggle3DPanel();
      } else {
        onModeChange("customize_3d");
      }
    }
  };

  const selectOverrideNotice = selectToggleActive ? (
    <div
      role="status"
      aria-live="polite"
      className="w-full rounded-lg bg-blue-50 border border-blue-200 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900"
    >
      <span className="inline-flex items-center gap-1.5 font-bold">
        <MousePointer2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
        <span>
          {editingRoads
            ? "กำลังใช้โหมดเลือกเส้นถนน — คลิกเส้นถนนเพื่อเลือก/ดัดแนว หรือกด 'เลือก' อีกครั้งเพื่อกลับไปทำต่อ"
            : "กำลังใช้โหมดเลือก — กดปุ่ม 'เลือก' อีกครั้งเพื่อกลับไปทำต่อ"}
        </span>
      </span>
      <button
        type="button"
        onClick={onClearSelectOverride}
        className="h-6 px-2 rounded-md border border-blue-300 bg-white hover:bg-blue-100 text-blue-700 text-[11px] font-bold cursor-pointer shrink-0 transition-colors"
      >
        กลับไปทำต่อ
      </button>
    </div>
  ) : null;

  return (
    <div className="flex flex-col gap-1.5 w-full pointer-events-none">
      {/* ==================== PRIMARY TOP BAR ==================== */}
      <div className="relative pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg rounded-2xl overflow-hidden flex items-center">
        {canScrollTopLeft && (
          <button
            type="button"
            onClick={() => onScrollTopBarBy(-240)}
            aria-label="เลื่อนแถบเครื่องมือไปทางซ้าย"
            className="hidden md:flex shrink-0 w-7 self-stretch bg-white hover:bg-slate-100 border-r border-slate-200 text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}

        <div
          ref={topBarRef}
          onScroll={onTopBarScroll}
          onWheel={(e) => {
            const el = topBarRef.current;
            if (!el || el.scrollWidth <= el.clientWidth) return;
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
              el.scrollLeft += e.deltaY;
            }
          }}
          className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 overflow-x-auto no-scrollbar scroll-smooth"
        >
          {/* Left: Map Version Selector & Save/Publish */}
          <div className="flex items-center gap-1.5 shrink-0">
            {activeVersion && (
              <span
                className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 shrink-0 ${
                  activeVersion.is_live
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-amber-50 text-amber-800 border border-amber-200"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    activeVersion.is_live ? "bg-emerald-600" : "bg-amber-500"
                  }`}
                />
                <span>{activeVersion.is_live ? "LIVE" : "ฉบับร่าง"}</span>
              </span>
            )}

            <select
              aria-label="เลือกเวอร์ชันแผนที่"
              value={activeVersionId ? String(activeVersionId) : ""}
              onChange={(e) => onSwitchVersion(Number(e.target.value))}
              disabled={isVersionBusy || versions.length === 0}
              className="h-9 max-w-[9.5rem] xl:max-w-[12.5rem] px-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-[#0F172A] focus:outline-none focus:border-[#0F766E] cursor-pointer"
            >
              {versions.map((v) => (
                <option key={`ver-${v.id}`} value={String(v.id)}>
                  {v.is_live ? "[LIVE] " : "[DRAFT] "}
                  {formatLiveVersionDisplayName(v.name)} ({v.node_count} จุด)
                </option>
              ))}
            </select>

            {/* Unified Workspace Segmented Switch: ผู้ชม (Viewer) | แก้ไข (Edit) */}
            <div
              role="group"
              aria-label="สลับโหมดผู้ชมและโหมดแก้ไข"
              className="flex items-center gap-0.5 p-0.5 rounded-xl bg-slate-100 border border-slate-200/90 shrink-0"
            >
              <button
                type="button"
                aria-pressed={isViewerMode}
                onClick={() => onRequestWorkspaceModeChange("viewer")}
                title="โหมดผู้ชม: ดูแผนที่ 3D สะอาดแบบหน้าผู้ใช้จริง (ซ่อนจุดและเส้นทางแอดมิน)"
                className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                  isViewerMode
                    ? "bg-[#0F766E] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/80"
                }`}
              >
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span>ผู้ชม</span>
              </button>
              <button
                type="button"
                aria-pressed={!isViewerMode}
                onClick={() => onRequestWorkspaceModeChange("edit")}
                title="โหมดแก้ไข: เปิดเครื่องมือแก้ไขแผนที่ 3D เส้นทาง และจุดโหนด"
                className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                  !isViewerMode
                    ? "bg-slate-900 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/80"
                }`}
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" />
                <span>แก้ไข</span>
                {isViewerMode && hasPausedUnsavedEdits && (
                  <span
                    title="มีงานค้างที่ยังไม่ได้บันทึกในฉบับร่าง"
                    className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
                  />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenCloneModal}
              disabled={isVersionBusy || !activeVersion}
              title="คัดลอกเวอร์ชันนี้เป็นฉบับร่าง (Copy Draft)"
              aria-label="คัดลอกเพื่อแก้"
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-teal-50 hover:border-teal-300 text-slate-700 hover:text-[#0F766E] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>

            {!isViewerMode && activeVersion && !isReadOnly && (
              <button
                type="button"
                onClick={onOpenEditVersionModal}
                disabled={isVersionBusy}
                title="แก้ไขชื่อ / จัดการเวอร์ชันนี้"
                aria-label="แก้ไขชื่อเวอร์ชัน"
                className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenGraphHealth}
              title="ตรวจสอบสุขภาพกราฟเส้นทาง (เฉพาะแจ้งเตือน ไม่บล็อกการบันทึก)"
              aria-label="ตรวจสอบสุขภาพกราฟเส้นทาง"
              className={`h-9 px-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                graphHealthIssueCount > 0
                  ? "border-amber-200 bg-amber-50/80 hover:bg-amber-100/80 text-amber-800"
                  : "border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              {graphHealthIssueCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-bold leading-none tabular-nums">
                  {graphHealthIssueCount}
                </span>
              )}
            </button>

            {!isViewerMode && activeVersion && !activeVersion.is_live && (
              <button
                type="button"
                onClick={() => onPublishVersion(activeVersion)}
                disabled={isVersionBusy}
                title="เผยแพร่เวอร์ชันฉบับร่างนี้เป็นแผนที่ใช้งานจริง (Publish LIVE)"
                className="h-9 px-2.5 rounded-xl bg-[#047857] hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs shrink-0 cursor-pointer transition-colors"
              >
                <UploadCloud className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">เผยแพร่</span>
              </button>
            )}

            {!isViewerMode && !isReadOnly && (
              <>
                <button
                  type="button"
                  onClick={onSaveAllPending}
                  disabled={isSavingTop || !canSave}
                  title={saveButtonTooltip}
                  aria-label={editingRoads ? "บันทึกถนน" : "บันทึกการแก้ไขที่ค้างไว้"}
                  className={`h-9 px-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-all ${
                    isSavingTop
                      ? "bg-sky-600 border-sky-600 text-white shadow-xs cursor-wait"
                      : canSave
                        ? "bg-emerald-600 hover:bg-emerald-700 border-emerald-700 text-white shadow-sm ring-2 ring-emerald-500/25 cursor-pointer"
                        : "bg-slate-50 border-slate-200 text-slate-400 cursor-default"
                  }`}
                >
                  {isSavingTop ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="hidden sm:inline">บันทึก...</span>
                    </>
                  ) : canSave ? (
                    <>
                      <span className="w-2 h-2 rounded-full bg-amber-300 shrink-0" />
                      <Save className="w-3.5 h-3.5 shrink-0" />
                      <span>{editingRoads ? "บันทึกถนน" : "บันทึก"}</span>
                    </>
                  ) : editingRoads && roadStudio.points.length ? (
                    <span>รอจบเส้นถนน</span>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                      <span className="hidden lg:inline text-slate-500">
                        {editingRoads ? "บันทึกถนนแล้ว" : draftPathPointsCount && mode !== "draw_path" ? "พักเส้นนำทางไว้" : "บันทึกแล้ว"}
                      </span>
                    </>
                  )}
                </button>

                {editingRoads && otherEditsPending && (
                  <span className="text-xs font-semibold text-amber-700">งาน 3D ค้างบันทึก</span>
                )}
                {hasUnsaved3D && !editingRoads && !isSavingTop && (
                  <button
                    type="button"
                    onClick={onRevert3D}
                    title="คืนค่าเดิมทั้งหมดกลับไปยังจุดที่บันทึกล่าสุดบนเซิร์ฟเวอร์"
                    aria-label="คืนค่าเดิม"
                    className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-700 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
              </>
            )}
          </div>

          {!isViewerMode && (
            <>
              <div className="h-5 w-px bg-slate-200 shrink-0" />

              {/* Center: Unified Main Modes (Edit Mode only) */}
              <div
                role="tablist"
                aria-label="โหมดการทำงานหลัก"
                className="flex items-center gap-1 p-0.5 rounded-xl bg-slate-100/90 border border-slate-200/80 shrink-0"
              >
                {/* Mode 1: เลือก (Non-Destructive Toggle Override) */}
                <button
                  type="button"
                  aria-pressed={selectToggleActive || primaryMode === "select"}
                  onClick={() => handleSelectPrimaryMode("select")}
                  title={
                    primaryMode !== "select"
                      ? "เปิดโหมดเลือก (ไม่ปิดแผงอื่น) — กดซ้ำเพื่อหยุดใช้งาน"
                      : "โหมดเลือก: คลิกเลือก/แก้ไขได้ทั้งอาคาร 3D จุด และเส้นทาง (V)"
                  }
                  className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                    selectToggleActive
                      ? "bg-blue-600 text-white shadow-sm ring-2 ring-blue-500/35 border border-blue-700"
                      : primaryMode === "select"
                        ? "bg-slate-800 text-white shadow-xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-white/80"
                  }`}
                >
                  <MousePointer2 className="w-3.5 h-3.5 shrink-0" />
                  <span>เลือก</span>
                </button>

                {!isReadOnly && (
                  <>
                    {/* Mode 2: ทำเส้นทาง (Blue / Rose routing accent) */}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={primaryMode === "routing"}
                      onClick={() => handleSelectPrimaryMode("routing")}
                      title="วาดเส้นต่อเนื่อง เชื่อม 2 จุด วางจุด ลบจุด/เส้น และเส้นถนน"
                      className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                        primaryMode === "routing"
                          ? mode === "delete" ||
                            (editingRoads && roadStudio.tool === "remove")
                            ? "bg-[#BE123C] text-white shadow-xs"
                            : "bg-blue-600 text-white shadow-xs"
                          : "text-slate-600 hover:text-blue-700 hover:bg-white/80"
                      }`}
                    >
                      <Route className="w-3.5 h-3.5 shrink-0" />
                      <span>ทำเส้นทาง</span>
                    </button>

                    {/* Mode 3: วางตึก 3D (DB-linked 3D Building with Green center dot) */}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={primaryMode === "place_building"}
                      onClick={() => handleSelectPrimaryMode("place_building")}
                      title="วางตึก 3D ที่ผูกฐานข้อมูลตึก (มีจุดกึ่งกลางสีเขียว)"
                      className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                        primaryMode === "place_building"
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-slate-600 hover:text-emerald-700 hover:bg-white/80"
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>วางตึก 3D</span>
                    </button>

                    {/* Mode 4: โมเดล 3D (Freeform 3D blocks & walkways — Teal accent, NO Green dot) */}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={primaryMode === "model_3d"}
                      onClick={() => handleSelectPrimaryMode("model_3d")}
                      title="โหมดโมเดล 3D: วางบล็อก 3D อิสระ (ไม่มีจุดสีเขียว), ปรับแต่งโมเดล และวาดหลังคาทางเดิน 3D"
                      className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                        primaryMode === "model_3d"
                          ? "bg-[#0F766E] text-white shadow-xs"
                          : "text-slate-600 hover:text-[#0F766E] hover:bg-white/80"
                      }`}
                    >
                      <Box className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        โมเดล 3D{hasUnsaved3D ? " *" : ""}
                      </span>
                    </button>
                  </>
                )}
              </div>

              {/* Single Route-Only Isolation Mode Toggle (Edit Mode only, KeyR) */}
              <button
                type="button"
                onClick={onToggleRouteOnlyMode}
                aria-pressed={routeOnlyMode}
                title="กดได้เฉพาะจุดและเส้นทาง — ทะลุบล็อก 3D และหลังคา (คีย์ลัด R)"
                className={`h-9 px-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                  routeOnlyMode
                    ? "bg-cyan-600 hover:bg-cyan-700 border-cyan-700 text-white shadow-sm ring-2 ring-cyan-500/30"
                    : "border-slate-200 bg-white hover:bg-cyan-50 hover:border-cyan-300 text-slate-700 hover:text-cyan-800"
                }`}
              >
                <Waypoints className="w-3.5 h-3.5 shrink-0" />
                <span>เฉพาะเส้นทาง</span>
                <kbd
                  className={`hidden xl:inline-flex items-center justify-center px-1 py-0.5 rounded text-[10px] font-mono font-bold leading-none ${
                    routeOnlyMode
                      ? "bg-white/20 text-white"
                      : "bg-slate-100 text-slate-500 border border-slate-200/80"
                  }`}
                >
                  R
                </kbd>
              </button>

              {/* Hide All Nodes (Keep Routes Visible) Toggle (Edit Mode only, KeyH) */}
              <button
                type="button"
                onClick={onToggleHideAllNodes}
                aria-pressed={hideAllNodes}
                title={
                  hideAllNodes
                    ? "แสดงจุดทั้งหมดกลับมา (คีย์ลัด H)"
                    : "ปิดจุดทั้งหมดแต่คงเส้นทางเดินไว้ (คีย์ลัด H)"
                }
                className={`h-9 px-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                  hideAllNodes
                    ? "bg-slate-800 hover:bg-slate-900 border-slate-900 text-white shadow-sm ring-2 ring-slate-500/25"
                    : "border-slate-200 bg-white hover:bg-slate-100 hover:border-slate-300 text-slate-700"
                }`}
              >
                {hideAllNodes ? (
                  <CircleDot className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{hideAllNodes ? "แสดงจุด" : "ปิดจุด"}</span>
                <kbd
                  className={`hidden xl:inline-flex items-center justify-center px-1 py-0.5 rounded text-[10px] font-mono font-bold leading-none ${
                    hideAllNodes
                      ? "bg-white/20 text-white"
                      : "bg-slate-100 text-slate-500 border border-slate-200/80"
                  }`}
                >
                  H
                </kbd>
              </button>
            </>
          )}

          <div className="h-5 w-px bg-slate-200 shrink-0" />

          {/* Right: Secondary Layer Toggle (Survey Tracks) + Utilities */}
          <div className="flex items-center gap-1 shrink-0 ml-auto">
            {!isViewerMode && (
              <button
                type="button"
                onClick={onToggleSurveys}
                title={`เลเยอร์รอยเดิน Survey Tracks (${surveyCount} เส้น)`}
                aria-label="แสดงหรือซ่อนเลเยอร์รอยเดิน Survey Tracks"
                aria-pressed={showSurveys}
                className={`h-9 px-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                  showSurveys
                    ? "bg-indigo-600 border-indigo-600 text-white shadow-xs"
                    : "border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
                }`}
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden 2xl:inline">รอยเดิน</span>
                {surveyCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none tabular-nums ${
                      showSurveys
                        ? "bg-white/20 text-white"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {surveyCount}
                  </span>
                )}
              </button>
            )}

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

            {!isViewerMode && !isReadOnly && (
              <>
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={isUndoingMap || !canUndo}
                  title="ย้อนกลับ (Ctrl+Z)"
                  aria-label="ย้อนกลับ"
                  className="w-9 h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-35 text-slate-700 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  {isUndoingMap ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Undo2 className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onRedo}
                  disabled={!canRedo}
                  title="ทำซ้ำ (Ctrl+Y / Ctrl+Shift+Z)"
                  aria-label="ทำซ้ำ"
                  className="w-9 h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-35 text-slate-700 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onToggleShortcutsHelp}
              title="คีย์ลัดทั้งหมด (?)"
              aria-label="คีย์ลัดทั้งหมด"
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                shortcutsHelpOpen
                  ? "bg-[#0F766E] border-[#0F766E] text-white"
                  : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600"
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
            </button>

            {!isViewerMode && (
              <button
                type="button"
                onClick={onToggleModeInfo}
                title="วิธีใช้งาน"
                aria-label="วิธีใช้งาน"
                aria-expanded={modeInfoOpen}
                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  modeInfoOpen
                    ? "bg-[#0F766E] border-[#0F766E] text-white"
                    : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600"
                }`}
              >
                <Info className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFullscreen}
              title={sidebarHidden ? "แสดงเมนู" : "เต็มจอ (F)"}
              aria-label={sidebarHidden ? "แสดงเมนู" : "เต็มจอ"}
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                sidebarHidden
                  ? "bg-[#0F766E] border-[#0F766E] text-white"
                  : "border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
              }`}
            >
              {sidebarHidden ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {canScrollTopRight && (
          <button
            type="button"
            onClick={() => onScrollTopBarBy(240)}
            aria-label="เลื่อนแถบเครื่องมือไปทางขวา"
            className="hidden md:flex shrink-0 w-7 self-stretch bg-white hover:bg-slate-100 border-l border-slate-200 text-slate-700 hover:text-[#0F766E] items-center justify-center cursor-pointer transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* ==================== ACTIVE STATUS PILLS (EDIT MODE ONLY) ==================== */}
      {!isViewerMode && (routeOnlyMode || hideAllNodes) && (
        <div className="flex flex-wrap items-center gap-1.5 pointer-events-none">
          {routeOnlyMode && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto self-start max-w-full bg-cyan-50/95 backdrop-blur-md border border-cyan-300 shadow-sm rounded-xl px-3 py-1.5 inline-flex flex-wrap items-center gap-2 text-xs text-cyan-950"
            >
              <span className="inline-flex items-center gap-1.5 font-bold text-cyan-800">
                <Waypoints className="w-3.5 h-3.5 text-cyan-600 shrink-0" />
                <Lock className="w-3 h-3 text-cyan-600 shrink-0" />
                <span>โหมดเฉพาะเส้นทาง: ล็อกบล็อก 3D</span>
              </span>
              <span className="hidden md:inline text-[11px] font-medium text-cyan-800/85">
                กดได้เฉพาะจุดและเส้นทาง — ทะลุบล็อก 3D และหลังคา
              </span>
              <button
                type="button"
                onClick={onToggleRouteOnlyMode}
                title="ปิดโหมดเฉพาะเส้นทาง (คีย์ลัด R)"
                className="h-6 px-2 rounded-lg border border-cyan-300 bg-white hover:bg-cyan-100 text-cyan-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0"
              >
                <X className="w-3 h-3 shrink-0" />
                <span>ปิดโหมด (R)</span>
              </button>
            </div>
          )}

          {hideAllNodes && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto self-start max-w-full bg-slate-900/90 backdrop-blur-md border border-slate-700 shadow-sm rounded-xl px-3 py-1.5 inline-flex flex-wrap items-center gap-2 text-xs text-white"
            >
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-100">
                <EyeOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>ปิดจุดทั้งหมดอยู่ (คงเส้นทางไว้)</span>
              </span>
              <button
                type="button"
                onClick={onToggleHideAllNodes}
                title="แสดงจุดทั้งหมดกลับมา (คีย์ลัด H)"
                className="h-6 px-2 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0"
              >
                <CircleDot className="w-3 h-3 shrink-0" />
                <span>แสดงจุด (H)</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ==================== CONTEXTUAL SUB-BAR: MODE 2 (ทำเส้นทาง) ==================== */}
      {!isViewerMode && !isReadOnly && primaryMode === "routing" && (
        <div
          className={`pointer-events-auto self-start max-w-full backdrop-blur-md border shadow-md rounded-xl px-3 py-2 flex flex-col gap-2 transition-colors ${
            mode === "delete" || (editingRoads && roadStudio.tool === "remove")
              ? "bg-rose-50/95 border-rose-300"
              : placingArrivalBuilding
                ? "bg-orange-50/95 border-orange-300"
                : mode === "place_node" ||
                    (editingRoads && roadStudio.tool === "place_point")
                  ? "bg-sky-50/95 border-sky-300"
                  : "bg-white/95 border-blue-200"
          }`}
        >
          {selectOverrideNotice}

          {/* Routing and visual road tabs */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100/90 border border-slate-200/80">
              <button
                type="button"
                aria-pressed={editingWalkingPath}
                onClick={() => {
                  onClearSelectOverride();
                  if (!editingWalkingPath) {
                    onCancelPlacingArrival();
                    onModeChange(lastWalkingMode.current);
                  }
                }}
                className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  editingWalkingPath
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white"
                }`}
              >
                <Route className="w-3.5 h-3.5 shrink-0" />
                <span>เส้นทางเดิน</span>
              </button>
              <button
                type="button"
                disabled={!canOpenRoads}
                aria-pressed={editingRoads}
                onClick={() => {
                  onClearSelectOverride();
                  if (!editingRoads) onModeChange("edit_roads");
                }}
                title={
                  canOpenRoads
                    ? "แก้เส้นถนนสีขาวขอบเทาโดยไม่เปลี่ยนเส้นนำทาง"
                    : "ใช้ได้เมื่อโหลดฉบับร่างสำเร็จเท่านั้น"
                }
                className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  editingRoads
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white"
                }`}
              >
                <Road className="w-3.5 h-3.5 shrink-0" />
                <span>เส้นถนน</span>
              </button>
            </div>

            {editingRoads && draftPathPointsCount > 0 && (
              <span className="text-[11px] font-medium text-slate-500">
                พักเส้นทางเดินไว้ {draftPathPointsCount} จุด
              </span>
            )}

            <button
              type="button"
              onClick={onExitToolPanel}
              title="กลับไปโหมดเลือก (Esc)"
              className="ml-auto h-7 px-2 rounded-lg border border-slate-200 bg-white/80 hover:bg-slate-100 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
              <span>ออก (Esc)</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editingRoads ? (
              <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100/90 border border-slate-200/80">
                <button
                  type="button"
                  aria-pressed={roadStudio.tool === "draw"}
                  onClick={() => {
                    onClearSelectOverride();
                    if (roadStudio.tool !== "draw") roadStudio.open("draw", null);
                  }}
                  title="คลิกวางจุดเพื่อวาดเส้นถนนต่อเนื่อง หรือชี้ใกล้จุด/แนวถนนเดิมเพื่อต่อเส้น"
                  className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    roadStudio.tool === "draw"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white"
                  }`}
                >
                  <PenTool className="w-3.5 h-3.5 shrink-0" />
                  <span>วาดเส้นต่อเนื่อง</span>
                </button>

                <button
                  type="button"
                  aria-pressed={roadStudio.tool === "connect"}
                  onClick={() => {
                    onClearSelectOverride();
                    if (roadStudio.tool !== "connect") roadStudio.open("connect", null);
                  }}
                  title="คลิกจุดหรือกลางช่วงถนนที่ 1 แล้วคลิกจุดหรือกลางช่วงถนนที่ 2 เพื่อเชื่อมติดเป็นจุดเชื่อมร่วมอัตโนมัติ"
                  className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    roadStudio.tool === "connect"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white"
                  }`}
                >
                  <GitBranch className="w-3.5 h-3.5 shrink-0" />
                  <span>เชื่อม 2 จุด</span>
                </button>

                <button
                  type="button"
                  aria-pressed={roadStudio.tool === "place_point"}
                  onClick={() => {
                    onClearSelectOverride();
                    if (roadStudio.tool !== "place_point") roadStudio.open("place_point");
                  }}
                  title="ลากจุดเดิมเพื่อดัดแนว (จุดเชื่อมสีเขียวขยับทุกเส้นที่ติดกันพร้อมกัน) หรือคลิกบนแนวถนนเพื่อแทรกจุดใหม่"
                  className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    roadStudio.tool === "place_point"
                      ? "bg-sky-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-sky-700 hover:bg-white"
                  }`}
                >
                  <MapPinPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>วางจุด</span>
                </button>

                <button
                  type="button"
                  aria-pressed={roadStudio.tool === "remove"}
                  onClick={() => {
                    onClearSelectOverride();
                    if (roadStudio.tool !== "remove") roadStudio.open("remove");
                  }}
                  title="ชี้จุดเพื่อลบจุดหักเลี้ยว/จุดเชื่อมร่วม หรือชี้ช่วงเส้นเพื่อลบเฉพาะช่วง (Ctrl+Z ย้อนกลับได้)"
                  className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    roadStudio.tool === "remove"
                      ? "bg-[#BE123C] text-white shadow-xs"
                      : "text-slate-600 hover:text-[#BE123C] hover:bg-rose-50"
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>ลบจุด/เส้น</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100/90 border border-slate-200/80">
                <button
                  type="button"
                  onClick={() => {
                    onClearSelectOverride();
                    if (mode !== "draw_path" || placingArrivalBuilding) {
                      onCancelPlacingArrival();
                      onModeChange("draw_path");
                    }
                  }}
                  className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    mode === "draw_path" && !placingArrivalBuilding
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white"
                  }`}
                >
                  <PenTool className="w-3.5 h-3.5 shrink-0" />
                  <span>วาดเส้นต่อเนื่อง</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClearSelectOverride();
                    if (mode !== "connect_edge" || placingArrivalBuilding) {
                      onCancelPlacingArrival();
                      onModeChange("connect_edge");
                    }
                  }}
                  className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    mode === "connect_edge" && !placingArrivalBuilding
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white"
                  }`}
                >
                  <GitBranch className="w-3.5 h-3.5 shrink-0" />
                  <span>เชื่อม 2 จุด</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClearSelectOverride();
                    if (mode !== "place_node" || placingArrivalBuilding) {
                      onCancelPlacingArrival();
                      onModeChange("place_node");
                    }
                  }}
                  title="คลิกจุดเดิมเพื่อแก้ไข, คลิกเส้นทางสีฟ้าเพื่อแทรกจุดและแบ่งเส้น, คลิกพื้นที่ว่างเพื่อวางจุดใหม่"
                  className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    mode === "place_node" && !placingArrivalBuilding
                      ? "bg-sky-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-sky-700 hover:bg-white"
                  }`}
                >
                  <MapPinPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>วางจุด</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClearSelectOverride();
                    if (mode !== "delete" || placingArrivalBuilding) {
                      onCancelPlacingArrival();
                      onModeChange("delete");
                    }
                  }}
                  className={`h-7 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    mode === "delete"
                      ? "bg-[#BE123C] text-white shadow-xs"
                      : "text-slate-600 hover:text-[#BE123C] hover:bg-rose-50"
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>ลบจุด/เส้น</span>
                </button>
              </div>
            )}

            {/* Clear Step-by-Step Guidance */}
            <div className="flex items-center gap-2 text-xs min-w-0">
              {editingRoads ? (
                selectToggleActive ? (
                  <span className="font-medium text-blue-800">
                    {roadStudio.selected
                      ? "ลากจุดหักเลี้ยวหรือจุดเชื่อมสีเขียวเพื่อดัดทุกเส้นพร้อมกัน • คลิกจุดกลางเพื่อแทรกจุด • ปรับประเภท/ความกว้างด้านล่าง"
                      : "คลิกเส้นถนนเพื่อเลือก หรือลากจุดเชื่อมสีเขียวเพื่อยืดทุกเส้นพร้อมกัน (เส้นทางเดินและโหนดถูกล็อกเป็นสีเทา)"}
                  </span>
                ) : roadStudio.tool === "draw" ? (
                  <span className="font-medium text-slate-600">
                    คลิกแผนที่วางจุด หรือชี้ใกล้จุด/แนวถนนเดิมเพื่อต่อจุดเชื่อมร่วม ({roadStudio.points.length} จุด) • 2 จุดขึ้นไปบันทึกเป็นเส้นถนน • กด Enter เพื่อบันทึก
                  </span>
                ) : roadStudio.tool === "connect" ? (
                  <span className="font-semibold text-blue-700">
                    {roadStudio.connectSource
                      ? "เลือกจุดต้นทางแล้ว → คลิกจุดหรือกลางช่วงถนนปลายทางเพื่อสร้างจุดเชื่อมร่วม (Esc ยกเลิก)"
                      : "คลิกจุดหรือกลางช่วงถนนที่ 1 → คลิกจุดหรือกลางช่วงถนนที่ 2 เพื่อเชื่อมติดเป็นจุดเชื่อมร่วม"}
                  </span>
                ) : roadStudio.tool === "place_point" ? (
                  <span className="font-medium text-sky-950/90">
                    {roadStudio.selected
                      ? "ลากจุดเชื่อมสีเขียวเพื่อยืดทุกเส้นพร้อมกัน • คลิกจุดกลางหรือแนวถนนเพื่อแทรกจุด • กด Delete เพื่อลบจุดที่เลือก"
                      : "ลากจุดเดิมเพื่อดัดแนว (จุดเชื่อมสีเขียวขยับทุกเส้นพร้อมกัน) • คลิกบนแนวเส้นถนนเพื่อแทรกจุดใหม่ทันที"}
                  </span>
                ) : roadStudio.tool === "remove" ? (
                  <span className="font-semibold text-rose-800">
                    โหมดลบ: ชี้จุดเพื่อลบจุด/จุดเชื่อมร่วม หรือชี้ช่วงเส้นเพื่อลบเฉพาะช่วง (Ctrl+Z ย้อนกลับได้ • Esc ออก)
                  </span>
                ) : null
              ) : placingArrivalBuilding ? (
                <span className="font-semibold text-orange-800 inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                  <span>
                    คลิกหน้าประตูทางเข้าของ &ldquo;{placingArrivalBuilding.name}&rdquo; เพื่อวางจุดถึงอาคารสีส้ม (Esc ยกเลิก)
                  </span>
                </span>
              ) : mode === "draw_path" ? (
                <span className="font-medium text-slate-600">
                  คลิกแผนที่วางจุด ({draftPathPointsCount} จุด) • 1 จุดบันทึกเป็นจุดเดี่ยว • 2 จุดขึ้นไปบันทึกเป็นเส้นทาง • กด Enter เพื่อบันทึก
                </span>
              ) : mode === "connect_edge" ? (
                <span className="font-semibold text-blue-700">
                  {selectedSourceNodeId
                    ? `เลือกต้นทาง #${selectedSourceNodeId} แล้ว → คลิกจุดปลายทางเพื่อเชื่อมเส้น`
                    : "คลิกจุดที่ 1 → คลิกจุดที่ 2 เพื่อเชื่อมเส้นทาง"}
                </span>
              ) : mode === "place_node" ? (
                <span className="font-medium text-sky-950/90">
                  คลิกจุดเดิมเพื่อแก้ไขประเภทหรือสี • คลิกเส้นทางสีฟ้าเพื่อแทรกจุดและแบ่งเส้น • คลิกพื้นที่ว่างเพื่อเลือกประเภทจุดใหม่
                </span>
              ) : mode === "delete" ? (
                <span className="font-semibold text-rose-800">
                  โหมดลบ: คลิกที่จุดหรือเส้นเชื่อมบนแผนที่เพื่อลบ (กด Esc เพื่อออก)
                </span>
              ) : null}
            </div>
          </div>

          {editingRoads && <RoadControls studio={roadStudio} />}
          {/* Row 2A: Draw Path Options & Actions */}
          {mode === "draw_path" && !placingArrivalBuilding && (
            <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-100">
              <input
                type="text"
                value={edgeInstruction}
                onChange={(e) => onEdgeInstructionChange(e.target.value)}
                placeholder="คำอธิบายทางเดิน (ไม่บังคับ)"
                className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-[#0F172A] w-40 focus:outline-none focus:border-blue-500"
              />
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeWheelchair}
                  onChange={(e) => onEdgeWheelchairChange(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#0F766E]"
                />
                <Accessibility className="w-3.5 h-3.5 text-[#0F766E]" />
                <span>รถเข็น</span>
              </label>
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeCovered}
                  onChange={(e) => onEdgeCoveredChange(e.target.checked)}
                  className="w-3.5 h-3.5 accent-sky-600"
                />
                <Umbrella className="w-3.5 h-3.5 text-sky-600" />
                <span>มีหลังคา</span>
              </label>
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeIndoor}
                  onChange={(e) => onEdgeIndoorChange(e.target.checked)}
                  className="w-3.5 h-3.5 accent-violet-600"
                />
                <Building2 className="w-3.5 h-3.5 text-violet-600" />
                <span>ทะลุอาคาร</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-800 bg-orange-50 border border-orange-200 rounded-lg px-2 py-1">
                <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                <span className="whitespace-nowrap">จุดสุดท้าย:</span>
                <select
                  value={draftPathArrivalBuildingId}
                  onChange={(e) =>
                    onDraftPathArrivalBuildingIdChange(Number(e.target.value))
                  }
                  className="bg-white border border-orange-200 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-slate-800 max-w-[10rem] focus:outline-none focus:border-orange-500"
                >
                  <option value={0}>จุดเส้นทาง (สีฟ้า)</option>
                  {buildingNodes.map((b) => (
                    <option key={b.id} value={b.id}>
                      จุดถึงสีส้ม: {b.name || `อาคาร #${b.id}`}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-center gap-1.5 ml-auto">
                <button
                  type="button"
                  disabled={draftPathPointsCount === 0 || isSavingDraftPath}
                  onClick={onUndoDraftPoint}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-xs font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>ย้อน 1 จุด</span>
                </button>
                <button
                  type="button"
                  disabled={draftPathPointsCount === 0 || isSavingDraftPath}
                  onClick={onClearDraftPoints}
                  className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-xs font-bold text-[#BE123C] cursor-pointer"
                >
                  ล้าง
                </button>
                <button
                  type="button"
                  disabled={!canSaveDraftPath || isSavingDraftPath || isSavingTop}
                  onClick={onSaveDraftPath}
                  className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingDraftPath ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isSingleNewDraftPoint ? "บันทึกจุด" : "บันทึกเส้นทาง"}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Row 2B: Connect Edge Options */}
          {mode === "connect_edge" && !placingArrivalBuilding && (
            <div className="flex flex-wrap items-center gap-2.5 pt-1.5 border-t border-slate-100">
              <input
                type="text"
                value={edgeInstruction}
                onChange={(e) => onEdgeInstructionChange(e.target.value)}
                placeholder="คำอธิบายทางเดิน (ไม่บังคับ)"
                className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-[#0F172A] w-44 focus:outline-none focus:border-blue-500"
              />
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeWheelchair}
                  onChange={(e) => onEdgeWheelchairChange(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#0F766E]"
                />
                <Accessibility className="w-3.5 h-3.5 text-[#0F766E]" />
                <span>รถเข็น</span>
              </label>
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeCovered}
                  onChange={(e) => onEdgeCoveredChange(e.target.checked)}
                  className="w-3.5 h-3.5 accent-sky-600"
                />
                <Umbrella className="w-3.5 h-3.5 text-sky-600" />
                <span>มีหลังคา</span>
              </label>
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeIndoor}
                  onChange={(e) => onEdgeIndoorChange(e.target.checked)}
                  className="w-3.5 h-3.5 accent-violet-600"
                />
                <Building2 className="w-3.5 h-3.5 text-violet-600" />
                <span>ทะลุอาคาร</span>
              </label>
            </div>
          )}
        </div>
      )}

      {/* ==================== CONTEXTUAL SUB-BAR: MODE 3 (วางตึก 3D — DB Building) ==================== */}
      {!isViewerMode && !isReadOnly && primaryMode === "place_building" && (
        <div className="pointer-events-auto self-start max-w-full bg-emerald-50/95 backdrop-blur-md border border-emerald-300 shadow-md rounded-xl px-3 py-2 flex flex-col gap-2">
          {selectOverrideNotice}
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-bold text-emerald-800 inline-flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>โหมดวางตึก 3D (ผูกฐานข้อมูลตึก)</span>
            </span>
            <span className="w-px h-4 bg-emerald-200" />
            <span className="text-xs font-medium text-emerald-900">
              คลิกบนแผนที่เพื่อวางตำแหน่งตึก 3D (กด Esc เพื่อยกเลิก)
            </span>
            <button
              type="button"
              onClick={onExitToolPanel}
              className="ml-auto h-7 px-2 rounded-lg border border-emerald-200 bg-white hover:bg-emerald-100/70 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
              <span>ออก (Esc)</span>
            </button>
          </div>
        </div>
      )}

      {/* ==================== CONTEXTUAL SUB-BAR: MODE 4 (โมเดล 3D — Freeform Teal Accent) ==================== */}
      {!isViewerMode && !isReadOnly && primaryMode === "model_3d" && (
        <div className="pointer-events-auto self-start max-w-full bg-white/95 backdrop-blur-md border border-teal-200 shadow-md rounded-xl px-3 py-1.5 flex flex-col gap-1.5">
          {selectOverrideNotice}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[#0F766E] inline-flex items-center gap-1.5">
              <Box className="w-3.5 h-3.5 shrink-0" />
              <span>เครื่องมือโมเดล 3D</span>
            </span>

            <span className="w-px h-4 bg-slate-200" />

            <button
              type="button"
              onClick={() => {
                if (clickToPlace3D && selectToggleActive) {
                  onClearSelectOverride();
                  return;
                }
                onClearSelectOverride();
                onActivateFreeformBlock3D();
              }}
              title="วางบล็อก 3D อิสระแบบไม่ผูกฐานข้อมูลตึก (ไม่มีจุดสีเขียว)"
              className={`h-7 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                clickToPlace3D
                  ? "bg-[#0F766E] text-white shadow-xs"
                  : "border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-[#0F766E]"
              }`}
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span>วางบล็อก 3D อิสระ</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (isDrawingWalkway && selectToggleActive) {
                  onClearSelectOverride();
                  return;
                }
                onClearSelectOverride();
                onToggleDrawCoveredWalkway();
              }}
              title="วาดหลังคาทางเดิน 3D (โครงสร้างประดับแผนที่ — คีย์ลัด W)"
              className={`h-7 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                isDrawingWalkway
                  ? "bg-[#0F766E] text-white shadow-xs ring-2 ring-teal-500/30"
                  : "border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-[#0F766E]"
              }`}
            >
              <Umbrella className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isDrawingWalkway
                  ? "กำลังวาดหลังคาทางเดิน 3D..."
                  : "วาดหลังคาทางเดิน 3D"}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggle3DPanel}
              className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>{panel3DCollapsed ? "เปิดแผง 3D Studio" : "พับแผง 3D Studio"}</span>
            </button>

            {multiSelectedCount >= 2 && onGroupSelected && (
              <button
                type="button"
                onClick={onGroupSelected}
                title="รวมชิ้นส่วนที่เลือกเป็นกลุ่มเดียว (Ctrl+G)"
                className="h-7 px-2.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
              >
                <Group className="w-3.5 h-3.5 shrink-0" />
                <span>รวมกลุ่ม {multiSelectedCount} ชิ้น (Ctrl+G)</span>
              </button>
            )}

            {selectedGroupId && !editingGroupChild && onUngroupSelected && (
              <button
                type="button"
                onClick={onUngroupSelected}
                title="แยกกลุ่มกลับเป็นชิ้นอิสระโดยคงตำแหน่งล่าสุดไว้ (Ctrl+Shift+G)"
                className="h-7 px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Ungroup className="w-3.5 h-3.5 shrink-0" />
                <span>แยกกลุ่ม (Ctrl+Shift+G)</span>
              </button>
            )}

            {selectedGroupId && editingGroupChild && onReturnToParentGroup && (
              <button
                type="button"
                onClick={onReturnToParentGroup}
                title="ออกจากโหมดแก้ชิ้นส่วนย่อยเพื่อกลับไปควบคุมทั้งกลุ่ม (Esc)"
                className="h-7 px-2.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Group className="w-3.5 h-3.5 shrink-0" />
                <span>
                  กลับไปทั้งกลุ่ม{selectedGroupName ? `: ${selectedGroupName}` : ""} (Esc)
                </span>
              </button>
            )}

            <span className="text-[11px] font-medium text-slate-500 hidden lg:inline">
              {isDrawingWalkway
                ? "คลิกวางแนวหลังคา 3D บนแผนที่ (ไม่เกี่ยวกับเส้นนำทางสีฟ้า)"
                : "คลิกเลือกบล็อก · Shift+คลิก หลายชิ้นเพื่อรวมกลุ่ม (Ctrl+G) · ดับเบิลคลิกกลุ่มเพื่อแก้เฉพาะชั้น"}
            </span>

            <button
              type="button"
              onClick={onExitToolPanel}
              title="กลับไปโหมดเลือก (Esc)"
              className="ml-auto h-7 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
              <span>ออก (Esc)</span>
            </button>
          </div>
        </div>
      )}

      {/* Contextual Group Action Pill when in Select mode */}
      {!isViewerMode &&
        !isReadOnly &&
        primaryMode === "select" &&
        (multiSelectedCount >= 2 || selectedGroupId) && (
          <div className="pointer-events-auto self-start max-w-full bg-white/95 backdrop-blur-md border border-teal-200 shadow-md rounded-xl px-3 py-1.5 flex flex-wrap items-center gap-2">
            {multiSelectedCount >= 2 && onGroupSelected && (
              <button
                type="button"
                onClick={onGroupSelected}
                className="h-7 px-2.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
              >
                <Group className="w-3.5 h-3.5 shrink-0" />
                <span>รวมกลุ่ม {multiSelectedCount} ชิ้น (Ctrl+G)</span>
              </button>
            )}
            {selectedGroupId && !editingGroupChild && onUngroupSelected && (
              <button
                type="button"
                onClick={onUngroupSelected}
                className="h-7 px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Ungroup className="w-3.5 h-3.5 shrink-0" />
                <span>แยกกลุ่ม (Ctrl+Shift+G)</span>
              </button>
            )}
            {selectedGroupId && editingGroupChild && onReturnToParentGroup && (
              <button
                type="button"
                onClick={onReturnToParentGroup}
                className="h-7 px-2.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Group className="w-3.5 h-3.5 shrink-0" />
                <span>
                  กลับไปทั้งกลุ่ม{selectedGroupName ? `: ${selectedGroupName}` : ""} (Esc)
                </span>
              </button>
            )}
          </div>
        )}
    </div>
  );
}
