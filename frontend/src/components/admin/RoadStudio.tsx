"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Eye,
  EyeOff,
  GitBranch,
  MapPinPlus,
  PenTool,
  Road,
  Save,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  ROAD_TYPE_DEFAULT_WIDTH,
  approxRoadDistanceMeters,
  changeRoad,
  connectRoadsWithJunctions,
  createDrawnRoadWithJunctions,
  deleteRoadSegment,
  deleteRoadVertexOrJunction,
  findNearestRoadSegment,
  insertRoadBendPoint,
  mergeVisualRoads,
  moveSharedJunctionInEdits,
  toggleRoad,
  validRoadLine,
  type RoadCollection,
  type RoadDraftPoint,
  type RoadEdits,
  type RoadOverride,
  type RoadPoint,
  type RoadSnapTarget,
  type RoadType,
  type RoadVertexRef,
} from "@/lib/visualRoads";

export type RoadTool = "draw" | "connect" | "place_point" | "remove" | null;
export type EffectiveRoadTool = RoadTool | "select";

export interface RoadConnectAnchor {
  point: RoadPoint;
  roadId?: string;
  vertexIndex?: number;
  kind: "vertex" | "segment";
  snap: Extract<RoadSnapTarget, { kind: "vertex" | "segment" }>;
}

export const ROAD_TYPE_LABELS: Record<RoadType, string> = {
  main: "ถนนหลัก",
  internal: "ถนนภายใน",
  walkway: "ทางเดิน",
};

const button =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";
const field =
  "mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-xs";

function makeCustomRoadId(): string {
  return (
    "custom-road-" +
    (crypto.randomUUID?.() ??
      crypto.getRandomValues(new Uint32Array(4)).join("-"))
  );
}

export function useRoadStudio(
  base: RoadCollection | undefined,
  edits: RoadEdits,
  enabled: boolean,
  commit: (update: (prev: RoadEdits) => RoadEdits) => void,
  exit: () => void,
  warn: (message: string) => void,
  selectOverride = false
) {
  const [tool, setTool] = useState<RoadTool>(null);
  const [id, setId] = useState<string | null>(null);
  const [vertex, setVertex] = useState<number | null>(null);
  const [draftEntries, setDraftEntries] = useState<RoadDraftPoint[]>([]);
  const draft = useRef<RoadDraftPoint[]>([]);
  const [redoEntries, setRedoEntries] = useState<RoadDraftPoint[]>([]);
  const points = useMemo(() => draftEntries.map((d) => d.point), [draftEntries]);
  const redoPoints = useMemo(() => redoEntries.map((d) => d.point), [redoEntries]);
  const [connectSource, setConnectSource] = useState<RoadConnectAnchor | null>(
    null
  );
  const [draftRoadType, setDraftRoadTypeState] = useState<RoadType>("internal");
  const [draftRoadWidth, setDraftRoadWidth] = useState<number>(
    ROAD_TYPE_DEFAULT_WIDTH.internal
  );

  const active = enabled && !!tool;
  const effectiveTool: EffectiveRoadTool =
    active && selectOverride ? "select" : tool;
  const prevSelectOverrideRef = useRef(selectOverride);
  useEffect(() => {
    const wasOverride = prevSelectOverrideRef.current;
    prevSelectOverrideRef.current = selectOverride;
    if (wasOverride && !selectOverride && (tool === "draw" || tool === "connect")) {
      setId(null);
      setVertex(null);
    }
  }, [selectOverride, tool]);
  const all = useMemo(
    () =>
      base
        ? mergeVisualRoads(base, { ...edits, hidden_road_ids: [] }).features
        : [],
    [base, edits]
  );
  const hidden = useMemo(
    () => new Set(edits.hidden_road_ids),
    [edits.hidden_road_ids]
  );
  const visibleRoads = useMemo(
    () => all.filter((f) => !hidden.has(f.properties.id)),
    [all, hidden]
  );
  const selected =
    active && id && !hidden.has(id)
      ? all.find((f) => f.properties.id === id)
      : undefined;
  const originalScope = base?.features.find((f) => f.properties.id === id)
    ?.properties.scope;
  const custom = edits.custom_roads?.find((r) => r.id === id);
  const coords = selected?.geometry.coordinates as RoadPoint[] | undefined;

  function setDraftRoadType(nextType: RoadType) {
    setDraftRoadTypeState(nextType);
    setDraftRoadWidth(ROAD_TYPE_DEFAULT_WIDTH[nextType]);
  }

  function setDraftList(next: RoadDraftPoint[]) {
    setRedoEntries([]);
    draft.current = next;
    setDraftEntries(next);
  }

  function clearDraft() {
    setDraftList([]);
  }

  function clearConnectSource() {
    setConnectSource(null);
  }

  function clearSelection() {
    setId(null);
    setVertex(null);
  }

  function selectRoadVertex(roadId: string | null, vertexIndex: number | null) {
    setId(roadId);
    setVertex(vertexIndex);
  }

  function open(next: RoadTool, selectedId?: string | null) {
    setDraftList([]);
    setConnectSource(null);
    setTool(next);
    if (selectedId !== undefined) {
      setId(selectedId);
    } else if (next === "draw" || next === "connect" || next === null) {
      setId(null);
    }
    setVertex(null);
    if (!next) exit();
  }

  useEffect(() => {
    if (!enabled && tool) {
      draft.current = [];
      setDraftEntries([]);
      setRedoEntries([]);
      setConnectSource(null);
      setTool(null);
      setId(null);
      setVertex(null);
    }
  }, [enabled, tool]);

  function addBendPoint(targetId: string, point: RoadPoint): boolean {
    if (!active || hidden.has(targetId)) return false;
    const target = all.find((f) => f.properties.id === targetId);
    if (!target) return false;
    const targetCoords = target.geometry.coordinates as RoadPoint[];
    const result = insertRoadBendPoint(targetCoords, point);
    if (!result.inserted) {
      if (result.reason === "duplicate_vertex") {
        warn("ตำแหน่งใกล้จุดหักเลี้ยวเดิมเกินไป");
      }
      setId(targetId);
      setVertex(null);
      return false;
    }
    commit((prev) => changeRoad(prev, targetId, { coordinates: result.coordinates }));
    setId(targetId);
    setVertex(result.insertedIndex);
    return true;
  }

  function moveSharedJunction(
    attachedRefs: readonly RoadVertexRef[],
    nextPoint: RoadPoint,
    dropSnap?: RoadSnapTarget | null
  ): boolean {
    if (!active || !base || !attachedRefs.length) return false;
    let movedOk = false;
    let collapseBlocked = false;
    commit((prev) => {
      const res = moveSharedJunctionInEdits(
        prev,
        base,
        attachedRefs,
        nextPoint,
        dropSnap
      );
      if (!res.moved) {
        if (res.reason === "collapse_prevented") collapseBlocked = true;
        return prev;
      }
      movedOk = true;
      return res.edits;
    });
    if (collapseBlocked) {
      warn("ไม่สามารถลากจุดทับจุดข้างเคียงของเส้นถนนเดิมได้");
    }
    return movedOk;
  }

  function deleteSegment(roadId: string, segmentIndex: number) {
    if (!active || !base || hidden.has(roadId)) return;
    let removedId: string | null = null;
    commit((prev) => {
      const res = deleteRoadSegment(
        prev,
        base,
        roadId,
        segmentIndex,
        makeCustomRoadId
      );
      if (!res.deleted) return prev;
      removedId = res.removedRoadId;
      return res.edits;
    });
    if (roadId === id) {
      setVertex(null);
      if (removedId === id) setId(null);
    }
  }

  function deleteVertexOrJunction(originPoint: RoadPoint) {
    if (!active || !base) return;
    let removedIds: string[] = [];
    commit((prev) => {
      const res = deleteRoadVertexOrJunction(
        prev,
        base,
        originPoint,
        makeCustomRoadId
      );
      if (!res.deleted) return prev;
      removedIds = res.removedRoadIds;
      return res.edits;
    });
    setVertex(null);
    if (id && removedIds.includes(id)) {
      setId(null);
    }
  }

  function removeVertexFromRoad(targetId: string, index: number) {
    if (!active || hidden.has(targetId)) return;
    const target = all.find((f) => f.properties.id === targetId);
    if (!target) return;
    const targetCoords = target.geometry.coordinates as RoadPoint[];
    if (index < 0 || index >= targetCoords.length) return;
    deleteVertexOrJunction(targetCoords[index]);
  }

  function click(
    point: RoadPoint,
    hit: string | null,
    snap?: RoadSnapTarget | null
  ) {
    if (!active) return;

    if (effectiveTool === "select") {
      if (snap?.kind === "vertex" && !hidden.has(snap.roadId)) {
        setId(snap.roadId);
        setVertex(snap.vertexIndex);
        return;
      }
      if (hit && !hidden.has(hit)) {
        setId(hit);
        setVertex(null);
        return;
      }
      if (snap?.kind === "segment" && !hidden.has(snap.roadId)) {
        setId(snap.roadId);
        setVertex(null);
        return;
      }
      setId(null);
      setVertex(null);
      return;
    }

    if (effectiveTool === "connect") {
      if (!snap || snap.kind === "free") {
        return;
      }
      if (!connectSource) {
        setConnectSource({
          point: snap.point,
          roadId: snap.roadId,
          vertexIndex: snap.kind === "vertex" ? snap.vertexIndex : undefined,
          kind: snap.kind,
          snap,
        });
        return;
      }
      if (approxRoadDistanceMeters(connectSource.point, snap.point) < 0.25) {
        setConnectSource(null);
        return;
      }
      if (!base) {
        setConnectSource(null);
        return;
      }
      const width =
        Number.isFinite(draftRoadWidth) && draftRoadWidth > 0
          ? draftRoadWidth
          : ROAD_TYPE_DEFAULT_WIDTH[draftRoadType];
      const newId = makeCustomRoadId();
      const sourceSnap = connectSource.snap;
      commit((prev) => {
        const res = connectRoadsWithJunctions(prev, base, sourceSnap, snap, {
          id: newId,
          road_type: draftRoadType,
          width,
          name: "ถนนเชื่อมต่อ",
        });
        return res.created ? res.edits : prev;
      });
      setConnectSource(null);
      return;
    }

    if (effectiveTool === "place_point") {
      if (snap?.kind === "vertex" && !hidden.has(snap.roadId)) {
        setId(snap.roadId);
        setVertex(snap.vertexIndex);
        return;
      }
      if (hit && !hidden.has(hit)) {
        addBendPoint(hit, snap?.kind === "segment" ? snap.point : point);
        return;
      }
      if (snap?.kind === "segment" && !hidden.has(snap.roadId)) {
        addBendPoint(snap.roadId, snap.point);
        return;
      }
      setId(null);
      setVertex(null);
      return;
    }

    if (effectiveTool === "remove") {
      if (snap?.kind === "vertex" && !hidden.has(snap.roadId)) {
        deleteVertexOrJunction(snap.point);
        return;
      }
      if (snap?.kind === "segment" && !hidden.has(snap.roadId)) {
        deleteSegment(snap.roadId, snap.segmentIndex);
        return;
      }
      if (hit && !hidden.has(hit)) {
        const feature = visibleRoads.find((f) => f.properties.id === hit);
        const roadCoords = feature?.geometry.coordinates as
          | RoadPoint[]
          | undefined;
        const match = roadCoords
          ? findNearestRoadSegment(roadCoords, point)
          : null;
        if (match) {
          deleteSegment(hit, match.segmentIndex);
        } else {
          toggle(hit);
        }
      }
      return;
    }

    // tool === "draw" (supports snapping to existing road vertices/segments for real shared junctions)
    const targetPoint = snap ? snap.point : point;
    const prev = draft.current;
    const last = prev.at(-1)?.point;
    if (!last || last[0] !== targetPoint[0] || last[1] !== targetPoint[1]) {
      setDraftList([
        ...prev,
        {
          point: targetPoint,
          snap: snap && snap.kind !== "free" ? snap : null,
        },
      ]);
    }
  }

  function finish() {
    if (!active || effectiveTool !== "draw") return;
    const entries = draft.current;
    const coordinates = entries.map((d) => d.point);
    if (!validRoadLine(coordinates)) {
      return warn("กรุณาวางอย่างน้อย 2 จุดที่ต่างกัน");
    }
    if (!base) return;
    const width =
      Number.isFinite(draftRoadWidth) && draftRoadWidth > 0
        ? draftRoadWidth
        : ROAD_TYPE_DEFAULT_WIDTH[draftRoadType];
    const newId = makeCustomRoadId();
    let created = false;
    commit((prev) => {
      const res = createDrawnRoadWithJunctions(prev, base, entries, {
        id: newId,
        road_type: draftRoadType,
        width,
        name: "ถนนใหม่",
      });
      if (!res.created) return prev;
      created = true;
      return res.edits;
    });
    if (!created) {
      return warn("ความยาวถนนสั้นเกินไป กรุณาวางจุดให้ห่างกันมากขึ้น");
    }
    open("place_point", newId);
  }

  function update(change: RoadOverride) {
    if (!active || !selected || !id) return;
    if (change.coordinates && !validRoadLine(change.coordinates)) {
      return warn("ต้องมีจุดที่ต่างกันอย่างน้อย 2 จุด");
    }
    if (
      change.width !== undefined &&
      (!Number.isFinite(change.width) || change.width <= 0)
    ) {
      return;
    }
    commit((prev) => changeRoad(prev, id, change));
  }

  function toggle(target: string) {
    commit((prev) => toggleRoad(prev, target));
    if (target === id) {
      setId(null);
      setVertex(null);
    }
  }

  function removeVertexAt(index: number) {
    if (!active || !selected || !id) return;
    removeVertexFromRoad(id, index);
  }

  function removeVertex() {
    if (vertex === null) return;
    removeVertexAt(vertex);
  }

  function back() {
    const last = draft.current.at(-1);
    if (!last) return;
    setRedoEntries((prev) => [...prev, last]);
    draft.current = draft.current.slice(0, -1);
    setDraftEntries(draft.current);
  }

  function redoPoint() {
    const next = redoEntries.at(-1);
    if (!next) return;
    setRedoEntries(redoEntries.slice(0, -1));
    draft.current = [...draft.current, next];
    setDraftEntries(draft.current);
  }

  useEffect(() => {
    if (!active) return;
    const handle = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) {
        return;
      }
      if (selectOverride) {
        if (e.key === "Escape") {
          if (id !== null) {
            clearSelection();
            e.preventDefault();
            e.stopImmediatePropagation();
          }
          return;
        }
        if (e.key === "Delete" || e.key === "Backspace") {
          if (selected && vertex !== null) {
            removeVertex();
            e.preventDefault();
            e.stopImmediatePropagation();
          }
          return;
        }
        return;
      }
      if (e.key === "Escape") {
        if (tool === "connect" && connectSource) {
          setConnectSource(null);
        } else if (tool === "draw" && draft.current.length > 0) {
          clearDraft();
        } else {
          open(null, null);
        }
      } else if (e.key === "Enter" && tool === "draw") {
        finish();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        removeVertex();
      } else {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  });

  return {
    active,
    tool,
    effectiveTool,
    selectOverride,
    clearSelection,
    selectRoadVertex,
    open,
    click,
    finish,
    update,
    moveSharedJunction,
    deleteSegment,
    deleteVertexOrJunction,
    toggle,
    selected,
    custom,
    originalScope,
    coords,
    vertex,
    setVertex,
    removeVertex,
    removeVertexAt,
    removeVertexFromRoad,
    addBendPoint,
    points,
    back,
    clearDraft,
    redoPoint,
    redoPoints,
    connectSource,
    clearConnectSource,
    draftRoadType,
    setDraftRoadType,
    draftRoadWidth,
    setDraftRoadWidth,
    all,
    visibleRoads,
    hidden,
  };
}

export type RoadStudio = ReturnType<typeof useRoadStudio>;

export function RoadControls({ studio: s }: { studio: RoadStudio }) {
  const p = s.selected?.properties;
  const activeTool = s.effectiveTool;
  const control =
    "h-8 rounded-lg bg-white border border-slate-200 px-2 text-xs text-[#0F172A] focus:outline-none focus:border-blue-500";
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-100 text-xs text-slate-700">
      {activeTool === "draw" && (
        <>
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <span>ประเภทถนน</span>
            <select
              aria-label="ประเภทถนน"
              className={control}
              value={s.draftRoadType}
              onChange={(e) => s.setDraftRoadType(e.target.value as RoadType)}
            >
              {Object.entries(ROAD_TYPE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <span>ความกว้าง (px)</span>
            <input
              aria-label="ความกว้างถนน (px)"
              key={`draft-w-${s.draftRoadType}-${s.draftRoadWidth}`}
              type="number"
              min="1"
              max="30"
              step="0.5"
              className={control + " w-20"}
              defaultValue={s.draftRoadWidth}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={(e) => {
                const width = e.currentTarget.valueAsNumber;
                if (Number.isFinite(width) && width > 0) {
                  s.setDraftRoadWidth(width);
                } else {
                  e.currentTarget.value = String(s.draftRoadWidth);
                }
              }}
            />
          </label>
          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              disabled={!s.points.length}
              onClick={s.back}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-xs font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>ย้อน 1 จุด</span>
            </button>
            <button
              type="button"
              disabled={!s.points.length}
              onClick={s.clearDraft}
              className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-xs font-bold text-[#BE123C] cursor-pointer"
            >
              ล้าง
            </button>
            <button
              type="button"
              disabled={s.points.length < 2}
              onClick={s.finish}
              className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>บันทึกเส้นถนน</span>
            </button>
          </div>
        </>
      )}

      {activeTool === "connect" && (
        <>
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <span>ประเภทถนน</span>
            <select
              aria-label="ประเภทถนนเชื่อม"
              className={control}
              value={s.draftRoadType}
              onChange={(e) => s.setDraftRoadType(e.target.value as RoadType)}
            >
              {Object.entries(ROAD_TYPE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <span>ความกว้าง (px)</span>
            <input
              aria-label="ความกว้างถนนเชื่อม (px)"
              key={`connect-w-${s.draftRoadType}-${s.draftRoadWidth}`}
              type="number"
              min="1"
              max="30"
              step="0.5"
              className={control + " w-20"}
              defaultValue={s.draftRoadWidth}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={(e) => {
                const width = e.currentTarget.valueAsNumber;
                if (Number.isFinite(width) && width > 0) {
                  s.setDraftRoadWidth(width);
                } else {
                  e.currentTarget.value = String(s.draftRoadWidth);
                }
              }}
            />
          </label>
          {s.connectSource && (
            <button
              type="button"
              onClick={s.clearConnectSource}
              className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-[#BE123C] inline-flex items-center gap-1 cursor-pointer ml-auto"
            >
              <X className="w-3.5 h-3.5" />
              <span>ยกเลิกจุดต้นทาง</span>
            </button>
          )}
        </>
      )}

      {(activeTool === "place_point" || activeTool === "select") &&
        (p ? (
          <>
            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <span>ประเภทถนน</span>
              <select
                aria-label="ประเภทถนนที่เลือก"
                className={control}
                value={
                  p.road_type ??
                  (p.scope === "major"
                    ? "main"
                    : p.scope === "external"
                      ? ""
                      : "internal")
                }
                onChange={(e) =>
                  s.update({ road_type: e.target.value as RoadType })
                }
              >
                {p.scope === "external" && (
                  <option value="" disabled>
                    ถนนภายนอกเดิม
                  </option>
                )}
                {Object.entries(ROAD_TYPE_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <span>ความกว้าง (px)</span>
              <input
                aria-label="ความกว้างถนนที่เลือก (px)"
                key={p.id + "-" + p.width}
                type="number"
                min="0.1"
                step="0.5"
                className={control + " w-20"}
                defaultValue={p.width}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const width = e.currentTarget.valueAsNumber;
                  if (Number.isFinite(width) && width > 0 && width !== p.width) {
                    s.update({ width });
                  } else {
                    e.currentTarget.value = String(p.width);
                  }
                }}
              />
            </label>
            <span className="px-2 py-1 rounded-md bg-sky-100/80 border border-sky-200 text-[11px] font-bold text-sky-900 tabular-nums">
              {p.name || p.id} • {s.coords?.length ?? 0} จุด
            </span>
            <button
              type="button"
              className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-xs font-bold text-[#BE123C] inline-flex items-center gap-1 cursor-pointer ml-auto"
              disabled={s.vertex === null}
              onClick={s.removeVertex}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{activeTool === "select" ? "ลบจุดที่เลือก" : "ลบจุดที่เลือก"}</span>
            </button>
          </>
        ) : (
          <span className="text-sky-900/90 font-medium">
            {activeTool === "select"
              ? "คลิกเส้นถนนเพื่อเลือก หรือลากจุดเชื่อมสีเขียวเพื่อดัดทุกเส้นที่ติดกันพร้อมกัน"
              : "ลากจุดเดิมเพื่อดัดแนว (จุดเชื่อมสีเขียวขยับทุกเส้นพร้อมกัน) • คลิกบนแนวเส้นถนนเพื่อแทรกจุดใหม่ทันที"}
          </span>
        ))}

      {activeTool === "remove" && (
        <div className="flex flex-wrap items-center gap-2 w-full">
          {p ? (
            <span className="px-2 py-1 rounded-md bg-rose-100/80 border border-rose-200 text-[11px] font-bold text-rose-900 tabular-nums">
              เส้นที่เลือก: {p.name || p.id} ({s.coords?.length ?? 0} จุด) • คลิกจุดสีแดงเพื่อลบจุด/จุดเชื่อม หรือคลิกช่วงเส้นเพื่อลบเฉพาะช่วง
            </span>
          ) : (
            <span className="text-rose-800/90 font-medium">
              ชี้จุดสีแดงเพื่อลบจุด/จุดเชื่อมร่วม หรือชี้ช่วงเส้นถนนสีแดงเพื่อลบเฉพาะช่วงนั้น (Ctrl+Z กู้คืนได้ทันที)
            </span>
          )}
          <label className="inline-flex items-center gap-1.5 ml-auto font-semibold text-slate-700">
            <Eye className="w-3.5 h-3.5 text-slate-500" />
            <select
              aria-label="คืนถนนที่ซ่อน"
              className={control + " max-w-60 cursor-pointer"}
              value=""
              disabled={!s.hidden.size}
              onChange={(e) => {
                if (s.hidden.has(e.target.value)) s.toggle(e.target.value);
              }}
            >
              <option value="" disabled>
                คืนถนนที่ซ่อน ({s.hidden.size})
              </option>
              {[...s.hidden].map((roadId) => (
                <option key={roadId} value={roadId}>
                  {s.all.find((f) => f.properties.id === roadId)?.properties.name}{" "}
                  {roadId}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}

export function RoadLayers({
  studio,
  disabled,
  search,
  select,
  toggle,
}: {
  studio: RoadStudio;
  disabled: boolean;
  search: string;
  select: (id: string) => void;
  toggle: (id: string) => void;
}) {
  const rows = studio.all.filter(({ properties: p }) =>
    (p.name + " " + p.id).toLowerCase().includes(search.trim().toLowerCase())
  );
  return (
    <details className="rounded-xl border border-slate-200 bg-white text-xs">
      <summary className="cursor-pointer p-3 font-semibold text-blue-700">
        ถนน ({rows.length}) · ซ่อน {studio.hidden.size}
      </summary>
      <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
        {rows.map(({ properties: p }) => {
          const isHidden = studio.hidden.has(p.id);
          const custom = !/^road-\d+$/.test(p.id);
          const label = custom ? "ลบถนน" : isHidden ? "แสดงคืน" : "ซ่อนถนน";
          return (
            <div key={p.id} className="flex items-center gap-2 px-3 py-1">
              <button
                type="button"
                disabled={disabled || isHidden}
                className="min-w-0 flex-1 text-left truncate py-1 cursor-pointer disabled:opacity-50"
                title={p.id}
                onClick={() => select(p.id)}
              >
                {p.name || p.id}
                {p.name && (
                  <small className="block truncate text-slate-500">{p.id}</small>
                )}
              </button>
              <button
                type="button"
                disabled={disabled}
                title={label}
                aria-label={label + " " + p.id}
                onClick={() => toggle(p.id)}
                className="cursor-pointer p-2 disabled:opacity-40"
              >
                {custom ? (
                  <Trash2 size={15} />
                ) : isHidden ? (
                  <EyeOff size={15} />
                ) : (
                  <Eye size={15} />
                )}
              </button>
            </div>
          );
        })}
      </div>
    </details>
  );
}

export function RoadProperties({
  studio: s,
  onResumeFromSelectOverride,
}: {
  studio: RoadStudio;
  onResumeFromSelectOverride?: () => void;
}) {
  const p = s.selected?.properties;
  const activeTool = s.effectiveTool;
  const drawing = activeTool === "draw";
  return (
    <section className="space-y-3 text-xs text-slate-700">
      <div className="flex items-center gap-2 text-sm font-bold">
        <Road size={18} className="text-blue-600" /> เส้นถนน
        <button
          type="button"
          title="ออกจากเครื่องมือถนน"
          className="ml-auto cursor-pointer p-1"
          onClick={() => {
            onResumeFromSelectOverride?.();
            s.open(null, null);
          }}
        >
          <X size={16} />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          className={
            button +
            (drawing
              ? " border-blue-600 bg-blue-600 text-white"
              : " border-slate-200 hover:bg-slate-50")
          }
          onClick={() => {
            onResumeFromSelectOverride?.();
            if (s.tool !== "draw") s.open("draw", null);
          }}
        >
          <PenTool size={14} />
          วาดเส้นต่อเนื่อง
        </button>
        <button
          type="button"
          className={
            button +
            (s.tool === "connect"
              ? " border-blue-600 bg-blue-600 text-white"
              : " border-slate-200 hover:bg-slate-50")
          }
          onClick={() => {
            onResumeFromSelectOverride?.();
            if (s.tool !== "connect") s.open("connect", null);
          }}
        >
          <GitBranch size={14} />
          เชื่อม 2 จุด
        </button>
        <button
          type="button"
          className={
            button +
            (s.tool === "place_point"
              ? " border-sky-600 bg-sky-600 text-white"
              : " border-slate-200 hover:bg-slate-50")
          }
          onClick={() => {
            onResumeFromSelectOverride?.();
            if (s.tool !== "place_point") s.open("place_point");
          }}
        >
          <MapPinPlus size={14} />
          วางจุด
        </button>
        <button
          type="button"
          className={
            button +
            (s.tool === "remove"
              ? " border-[#BE123C] bg-[#BE123C] text-white"
              : " border-slate-200 hover:bg-rose-50 hover:text-[#BE123C]")
          }
          onClick={() => {
            onResumeFromSelectOverride?.();
            if (s.tool !== "remove") s.open("remove");
          }}
        >
          <Trash2 size={14} />
          ลบจุด/เส้น
        </button>
      </div>
      {drawing ? (
        <>
          <p className="leading-relaxed">
            คลิกวางจุดบนแผนที่ หรือชี้ใกล้จุด/แนวถนนเดิมเพื่อต่อเส้น · วางแล้ว {s.points.length} จุด
            <br />
            ดับเบิลคลิกหรือกด Enter เพื่อบันทึกเส้นถนน กด Esc เพื่อยกเลิก
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className={button + " border-blue-600 bg-blue-600 text-white"}
              disabled={s.points.length < 2}
              onClick={s.finish}
            >
              <Check size={14} />
              บันทึกเส้นถนน
            </button>
            <button
              type="button"
              className={button + " border-slate-200"}
              disabled={!s.points.length}
              onClick={s.back}
            >
              <Undo2 size={14} />
              ย้อน 1 จุด
            </button>
            <button
              type="button"
              className={button + " border-slate-200"}
              onClick={() => s.open("place_point")}
            >
              ยกเลิก
            </button>
          </div>
        </>
      ) : activeTool === "connect" ? (
        <p className="leading-relaxed">
          {s.connectSource
            ? "เลือกจุดต้นทางแล้ว · คลิกจุดหรือแนวถนนปลายทางเพื่อสร้างเส้นเชื่อม (กด Esc เพื่อยกเลิกจุดต้นทาง)"
            : "คลิกจุดหรือแนวเส้นถนนที่ 1 → คลิกจุดหรือแนวเส้นถนนที่ 2 เพื่อเชื่อม/ต่อเส้นถนน"}
        </p>
      ) : activeTool === "remove" ? (
        <p className="leading-relaxed">
          ชี้ที่จุดสีแดงเพื่อลบจุดหักเลี้ยวหรือจุดเชื่อมร่วม (พร้อมช่วงที่ต่ออยู่) หรือชี้ที่ช่วงเส้นสีแดงเพื่อลบเฉพาะช่วงเส้นนั้น (Ctrl+Z กู้คืนได้ทันที)
        </p>
      ) : !p ? (
        <p className="leading-relaxed">
          {activeTool === "select"
            ? "คลิกเส้นถนนเพื่อเลือก หรือลากจุดเชื่อมสีเขียวเพื่อยืดทุกเส้นที่ติดกันพร้อมกัน (กดปุ่ม 'เลือก' อีกครั้งเพื่อกลับไปทำต่อ)"
            : "ลากจุดเพื่อดัดแนว (จุดเชื่อมสีเขียวขยับทุกเส้นที่ติดกันพร้อมกัน) หรือคลิกลงบนแนวเส้นถนนเพื่อแทรกจุดใหม่ทันที"}
        </p>
      ) : (
        <div key={p.id} className="space-y-3">
          <p className="truncate text-slate-500" title={p.id}>
            {p.id}
          </p>
          <label className="block">
            ชื่อถนน
            <input
              className={field}
              key={p.name}
              defaultValue={p.name}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={(e) => {
                if (e.target.value !== p.name) s.update({ name: e.target.value });
              }}
            />
          </label>
          <label className="block">
            ประเภทถนน
            <select
              className={field}
              value={p.road_type ?? (s.custom ? "internal" : "")}
              onChange={(e) =>
                s.update({
                  road_type: (e.target.value || undefined) as RoadType | undefined,
                })
              }
            >
              {!s.custom && (
                <option value="">
                  ตามข้อมูลเดิม (
                  {s.originalScope === "major"
                    ? "ถนนหลัก"
                    : s.originalScope === "external"
                      ? "ถนนภายนอก"
                      : "ถนนภายใน"}
                  )
                </option>
              )}
              {Object.entries(ROAD_TYPE_LABELS).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <label className="flex-1">
              ความกว้างพื้น (px)
              <input
                key={p.width}
                type="number"
                min="0.1"
                step="0.5"
                className={field}
                defaultValue={p.width}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const width = e.target.valueAsNumber;
                  if (width > 0 && Number.isFinite(width) && width !== p.width) {
                    s.update({ width });
                  } else {
                    e.currentTarget.value = String(p.width);
                  }
                }}
              />
            </label>
            {!s.custom && (
              <button
                type="button"
                className={button + " border-slate-200"}
                onClick={() => s.update({ width: undefined })}
              >
                คืนความกว้าง
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {(["color", "casing_color"] as const).map((k) => (
              <label key={k}>
                {k === "color" ? "สีพื้น" : "สีขอบ"}
                <input
                  type="color"
                  value={p[k]}
                  className="mt-1 block h-8 w-full cursor-pointer rounded border border-slate-200"
                  onChange={(e) => s.update({ [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <p className="leading-relaxed">
            ลากจุดเพื่อดัดแนว คลิกจุดกลางหรือคลิกบนแนวเส้นถนนเพื่อแทรกจุดใหม่
            <br />
            เลือกจุดแล้วกด Delete เพื่อลบ · {s.coords?.length} จุด
          </p>
          <button
            type="button"
            className={button + " border-slate-200"}
            disabled={s.vertex === null}
            onClick={s.removeVertex}
          >
            <Trash2 size={14} />
            ลบจุดที่เลือก
          </button>
          <button
            type="button"
            className={button + " w-full border-rose-200 text-rose-700"}
            onClick={() => s.toggle(p.id)}
          >
            {s.custom ? <Trash2 size={15} /> : <EyeOff size={15} />}
            {s.custom ? "ลบถนน" : "ซ่อนถนน"}
          </button>
        </div>
      )}
    </section>
  );
}
