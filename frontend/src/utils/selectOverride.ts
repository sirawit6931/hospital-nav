/**
 * Pure state-transition helpers for the Context-Aware Non-Destructive Select
 * Toggle Override (`เลือก`) in `/admin/map`.
 *
 * Kept free of React, DOM, MapLibre, and Next.js imports so `npm test`
 * (`node --test`) can import and verify every rule directly.
 */

import type { AdminEditorMode } from "@/components/maps/AdminMapEditor";

export type SelectOverrideScope = "roads" | "walkways" | "3d" | "none";

export type RoadToolLike = "draw" | "connect" | "place_point" | "remove" | null;
export type EffectiveRoadToolLike = RoadToolLike | "select";

export interface SelectOverridePanelState {
  mode: AdminEditorMode;
  isPlacingDBBuilding: boolean;
  isDrawingWalkway: boolean;
  clickToPlace3D: boolean;
  clickToMove3D?: boolean;
  placingElementKind: string | null;
  placingArrivalBuilding: boolean;
}

export interface ToggleSelectOverrideResult {
  nextSelectToggleActive: boolean;
}

export interface EscapeSelectOverrideResult {
  handled: boolean;
  nextSelectToggleActive: boolean;
}

const WALKWAY_MODES: ReadonlySet<AdminEditorMode> = new Set([
  "draw_path",
  "connect_edge",
  "place_node",
  "delete",
  "toggle_edge",
  "add_node",
]);

/**
 * Returns true whenever any tool panel or active placement/drawing mode is open
 * underneath the temporary Select Override.
 */
export function hasOpenUnderlyingToolPanel(
  panelState: SelectOverridePanelState
): boolean {
  return (
    panelState.mode !== "select" ||
    panelState.isPlacingDBBuilding ||
    panelState.isDrawingWalkway ||
    panelState.clickToPlace3D ||
    Boolean(panelState.clickToMove3D) ||
    panelState.placingElementKind !== null ||
    panelState.placingArrivalBuilding
  );
}

/**
 * Resolves the active Select Override scope based on the currently open tab/tool:
 * - `"roads"` when `mode === "edit_roads"` (keeps Road Focus Mode + locks walkways/nodes)
 * - `"walkways"` when in any walkway/routing sub-mode or placing an arrival point
 * - `"3d"` when in `customize_3d` or any 3D building/model/walkway placement tool
 * - `"none"` when `selectToggleActive` is false or no tool panel is open
 */
export function resolveSelectOverrideScope(
  mode: AdminEditorMode,
  selectToggleActive: boolean,
  panelState?: Partial<SelectOverridePanelState>
): SelectOverrideScope {
  if (!selectToggleActive) return "none";
  if (mode === "edit_roads") return "roads";
  if (WALKWAY_MODES.has(mode) || Boolean(panelState?.placingArrivalBuilding)) {
    return "walkways";
  }
  if (
    mode === "customize_3d" ||
    Boolean(panelState?.isPlacingDBBuilding) ||
    Boolean(panelState?.isDrawingWalkway) ||
    Boolean(panelState?.clickToPlace3D) ||
    Boolean(panelState?.clickToMove3D) ||
    (panelState?.placingElementKind ?? null) !== null
  ) {
    return "3d";
  }
  return "none";
}

/**
 * Computes the effective map interaction mode sent to map editors and click handlers.
 * - While `selectToggleActive` is true in `edit_roads`: stays `"edit_roads"` so
 *   Road Focus Mode stays active, walkways & nodes stay dimmed gray and 100% locked,
 *   and clicks target Visual Roads only (never 3D buildings or walkways).
 * - While `selectToggleActive` is true in any other tool (`walkways` / `3d`):
 *   switches to `"select"` while preserving the underlying panel & drafts.
 */
export function computeEffectiveMapMode(
  mode: AdminEditorMode,
  selectToggleActive: boolean
): AdminEditorMode {
  if (!selectToggleActive) return mode;
  if (mode === "edit_roads") return "edit_roads";
  return "select";
}

/**
 * Resolves the effective RoadStudio interaction tool:
 * - In `"roads"` Select Override scope, switches interaction to `"select"` while
 *   preserving the underlying `tool`, `points`, and `connectSource`.
 * - Otherwise restores the underlying `tool` immediately.
 */
export function resolveEffectiveRoadTool(
  underlyingTool: RoadToolLike,
  selectOverrideScope: SelectOverrideScope
): EffectiveRoadToolLike {
  if (selectOverrideScope === "roads" && underlyingTool !== null) {
    return "select";
  }
  return underlyingTool;
}

/**
 * Non-destructive toggle for clicking the `เลือก` button (or pressing `V`).
 * - When no other tool panel is open (`mode === "select"` and no placement/draw flags):
 *   stays `false` so the button never gets stuck in an override state over base Select.
 * - When another tool panel is open:
 *   flips `selectToggleActive` without mutating `mode` or clearing drafts.
 */
export function toggleSelectOverride(
  currentSelectToggleActive: boolean,
  panelState: SelectOverridePanelState
): ToggleSelectOverrideResult {
  if (!hasOpenUnderlyingToolPanel(panelState)) {
    return { nextSelectToggleActive: false };
  }
  return { nextSelectToggleActive: !currentSelectToggleActive };
}

/**
 * Auto-resume helper invoked when the user intentionally clicks a sub-tool
 * inside an open panel or switches to another main tool tab.
 */
export function resolveSelectOverrideOnSubToolAction(): boolean {
  return false;
}

/**
 * Handles `Escape` priority for Select Override:
 * - If `selectToggleActive === true` over an open panel, clears `selectToggleActive`
 *   first (`handled: true`) so the underlying tool resumes without closing the panel
 *   or clearing drafts.
 * - Otherwise returns `handled: false` so the existing `Esc` chain (cancel drafts,
 *   deselect, close panel) executes unchanged.
 */
export function resolveSelectOverrideOnEscape(
  currentSelectToggleActive: boolean,
  panelState: SelectOverridePanelState
): EscapeSelectOverrideResult {
  if (currentSelectToggleActive && hasOpenUnderlyingToolPanel(panelState)) {
    return { handled: true, nextSelectToggleActive: false };
  }
  return { handled: false, nextSelectToggleActive: false };
}

/**
 * While Select Override is active over another open panel (e.g., `draw_path`,
 * `place_node`), clicking a 3D building/element should open the 3D Inspector
 * without overwriting the underlying `mode` to `"customize_3d"`.
 */
export function shouldPreserveUnderlyingPanelOn3DSelect(
  selectToggleActive: boolean,
  mode: AdminEditorMode
): boolean {
  return selectToggleActive && mode !== "select";
}
