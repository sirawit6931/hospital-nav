import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeEffectiveMapMode,
  hasOpenUnderlyingToolPanel,
  resolveEffectiveRoadTool,
  resolveSelectOverrideOnEscape,
  resolveSelectOverrideOnSubToolAction,
  resolveSelectOverrideScope,
  shouldPreserveUnderlyingPanelOn3DSelect,
  toggleSelectOverride,
  type SelectOverridePanelState,
} from "./selectOverride";

function makePanelState(
  overrides: Partial<SelectOverridePanelState> = {}
): SelectOverridePanelState {
  return {
    mode: "select",
    isPlacingDBBuilding: false,
    isDrawingWalkway: false,
    clickToPlace3D: false,
    clickToMove3D: false,
    placingElementKind: null,
    placingArrivalBuilding: false,
    ...overrides,
  };
}

describe("selectOverride — context-aware scope & effectiveMapMode", () => {
  it("keeps effectiveMapMode as edit_roads and switches road tool to select when Select Override is active in edit_roads", () => {
    const roadState = makePanelState({ mode: "edit_roads" });
    assert.equal(hasOpenUnderlyingToolPanel(roadState), true);

    // First click on `เลือก` while inside `เส้นถนน`
    const firstClick = toggleSelectOverride(false, roadState);
    assert.equal(firstClick.nextSelectToggleActive, true);
    const scope = resolveSelectOverrideScope(
      roadState.mode,
      firstClick.nextSelectToggleActive,
      roadState
    );
    assert.equal(scope, "roads");
    assert.equal(
      computeEffectiveMapMode(roadState.mode, firstClick.nextSelectToggleActive),
      "edit_roads"
    );
    assert.equal(resolveEffectiveRoadTool("draw", scope), "select");
    assert.equal(resolveEffectiveRoadTool("connect", scope), "select");
    assert.equal(resolveEffectiveRoadTool("place_point", scope), "select");
    assert.equal(resolveEffectiveRoadTool("remove", scope), "select");
    assert.equal(resolveEffectiveRoadTool(null, scope), null);

    // Clicking `เลือก` a second time restores underlying tool without clearing drafts
    const secondClick = toggleSelectOverride(
      firstClick.nextSelectToggleActive,
      roadState
    );
    assert.equal(secondClick.nextSelectToggleActive, false);
    const resumedScope = resolveSelectOverrideScope(
      roadState.mode,
      secondClick.nextSelectToggleActive,
      roadState
    );
    assert.equal(resumedScope, "none");
    assert.equal(resolveEffectiveRoadTool("draw", resumedScope), "draw");
    assert.equal(resolveEffectiveRoadTool("connect", resumedScope), "connect");
  });

  it("activates walkways scope and switches effectiveMapMode to select for walkway tools", () => {
    const walkwayCases: SelectOverridePanelState[] = [
      makePanelState({ mode: "draw_path" }),
      makePanelState({ mode: "connect_edge" }),
      makePanelState({ mode: "place_node" }),
      makePanelState({ mode: "delete" }),
      makePanelState({ mode: "select", placingArrivalBuilding: true }),
    ];

    for (const state of walkwayCases) {
      assert.equal(hasOpenUnderlyingToolPanel(state), true);

      const firstClick = toggleSelectOverride(false, state);
      assert.equal(firstClick.nextSelectToggleActive, true);
      assert.equal(
        resolveSelectOverrideScope(
          state.mode,
          firstClick.nextSelectToggleActive,
          state
        ),
        "walkways"
      );
      assert.equal(
        computeEffectiveMapMode(state.mode, firstClick.nextSelectToggleActive),
        "select"
      );

      const secondClick = toggleSelectOverride(
        firstClick.nextSelectToggleActive,
        state
      );
      assert.equal(secondClick.nextSelectToggleActive, false);
      assert.equal(
        computeEffectiveMapMode(state.mode, secondClick.nextSelectToggleActive),
        state.mode
      );
    }
  });

  it("activates 3d scope and switches effectiveMapMode to select for 3D building/model placement tools", () => {
    const model3DCases: SelectOverridePanelState[] = [
      makePanelState({ mode: "customize_3d" }),
      makePanelState({ mode: "customize_3d", isPlacingDBBuilding: true }),
      makePanelState({ mode: "customize_3d", clickToPlace3D: true }),
      makePanelState({ mode: "customize_3d", isDrawingWalkway: true }),
      makePanelState({ mode: "customize_3d", placingElementKind: "tree" }),
    ];

    for (const state of model3DCases) {
      const firstClick = toggleSelectOverride(false, state);
      assert.equal(firstClick.nextSelectToggleActive, true);
      assert.equal(
        resolveSelectOverrideScope(
          state.mode,
          firstClick.nextSelectToggleActive,
          state
        ),
        "3d"
      );
      assert.equal(
        computeEffectiveMapMode(state.mode, firstClick.nextSelectToggleActive),
        "select"
      );
    }
  });

  it("stays false and never gets stuck when no other tool panel is open (base select mode)", () => {
    const baseSelect = makePanelState({ mode: "select" });
    assert.equal(hasOpenUnderlyingToolPanel(baseSelect), false);
    assert.equal(resolveSelectOverrideScope("select", false, baseSelect), "none");
    assert.equal(resolveSelectOverrideScope("select", true, baseSelect), "none");

    const first = toggleSelectOverride(false, baseSelect);
    assert.equal(first.nextSelectToggleActive, false);
    assert.equal(
      computeEffectiveMapMode(baseSelect.mode, first.nextSelectToggleActive),
      "select"
    );

    const recovery = toggleSelectOverride(true, baseSelect);
    assert.equal(recovery.nextSelectToggleActive, false);
  });

  it("auto-clears selectToggleActive when clicking a sub-tool or switching main tools", () => {
    const next = resolveSelectOverrideOnSubToolAction();
    assert.equal(next, false);
    assert.equal(resolveSelectOverrideScope("edit_roads", next), "none");
    assert.equal(resolveEffectiveRoadTool("draw", "none"), "draw");
    assert.equal(computeEffectiveMapMode("draw_path", next), "draw_path");
    assert.equal(computeEffectiveMapMode("connect_edge", next), "connect_edge");
    assert.equal(computeEffectiveMapMode("edit_roads", next), "edit_roads");
    assert.equal(computeEffectiveMapMode("customize_3d", next), "customize_3d");
  });

  it("handles Esc by clearing selectToggleActive first without closing the open panel, then falls through on second Esc", () => {
    const roadPanel = makePanelState({ mode: "edit_roads" });

    const firstEsc = resolveSelectOverrideOnEscape(true, roadPanel);
    assert.deepEqual(firstEsc, {
      handled: true,
      nextSelectToggleActive: false,
    });
    assert.equal(
      computeEffectiveMapMode(roadPanel.mode, firstEsc.nextSelectToggleActive),
      "edit_roads"
    );

    const secondEsc = resolveSelectOverrideOnEscape(false, roadPanel);
    assert.deepEqual(secondEsc, {
      handled: false,
      nextSelectToggleActive: false,
    });

    const baseEsc = resolveSelectOverrideOnEscape(
      true,
      makePanelState({ mode: "select" })
    );
    assert.deepEqual(baseEsc, {
      handled: false,
      nextSelectToggleActive: false,
    });
  });

  it("preserves underlying panel mode when selecting a 3D object during Select Override", () => {
    assert.equal(
      shouldPreserveUnderlyingPanelOn3DSelect(true, "draw_path"),
      true
    );
    assert.equal(
      shouldPreserveUnderlyingPanelOn3DSelect(true, "edit_roads"),
      true
    );
    assert.equal(
      shouldPreserveUnderlyingPanelOn3DSelect(true, "customize_3d"),
      true
    );
    assert.equal(
      shouldPreserveUnderlyingPanelOn3DSelect(true, "select"),
      false
    );
    assert.equal(
      shouldPreserveUnderlyingPanelOn3DSelect(false, "draw_path"),
      false
    );
  });
});
