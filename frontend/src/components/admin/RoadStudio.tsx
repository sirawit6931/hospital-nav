"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Eye,
  EyeOff,
  MapPinPlus,
  MousePointer2,
  PenTool,
  Road,
  Save,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  ROAD_TYPE_DEFAULT_WIDTH,
  changeRoad,
  insertRoadBendPoint,
  mergeVisualRoads,
  toggleRoad,
  validRoadLine,
  type RoadCollection,
  type RoadEdits,
  type RoadOverride,
  type RoadPoint,
  type RoadType,
} from "@/lib/visualRoads";

export type RoadTool = "draw" | "select" | "add_bend" | "remove" | null;

export const ROAD_TYPE_LABELS: Record<RoadType, string> = {
  main: "ถนนหลัก",
  internal: "ถนนภายใน",
  walkway: "ทางเดิน",
};

const button =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";
const field =
  "mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-xs";

export function useRoadStudio(
  base: RoadCollection | undefined,
  edits: RoadEdits,
  enabled: boolean,
  commit: (update: (prev: RoadEdits) => RoadEdits) => void,
  exit: () => void,
  warn: (message: string) => void
) {
  const [tool, setTool] = useState<RoadTool>(null);
  const [id, setId] = useState<string | null>(null);
  const [vertex, setVertex] = useState<number | null>(null);
  const [points, setPoints] = useState<RoadPoint[]>([]);
  const draft = useRef<RoadPoint[]>([]);
  const [redoPoints, setRedoPoints] = useState<RoadPoint[]>([]);
  const [draftRoadType, setDraftRoadTypeState] = useState<RoadType>("internal");
  const [draftRoadWidth, setDraftRoadWidth] = useState<number>(
    ROAD_TYPE_DEFAULT_WIDTH.internal
  );

  const active = enabled && !!tool;
  const all = useMemo(
    () =>
      base
        ? mergeVisualRoads(base, { ...edits, hidden_road_ids: [] }).features
        : [],
    [base, edits]
  );
  const hidden = new Set(edits.hidden_road_ids);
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

  function draftPoints(next: RoadPoint[]) {
    setRedoPoints([]);
    draft.current = next;
    setPoints(next);
  }

  function clearDraft() {
    draftPoints([]);
  }

  function open(next: RoadTool, selectedId?: string | null) {
    draftPoints([]);
    setTool(next);
    if (selectedId !== undefined) {
      setId(selectedId);
    } else if (next === "draw" || next === null) {
      setId(null);
    }
    setVertex(null);
    if (!next) exit();
  }

  useEffect(() => {
    if (!enabled && tool) {
      draft.current = [];
      setPoints([]);
      setRedoPoints([]);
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

  function click(point: RoadPoint, hit: string | null) {
    if (!active) return;
    if (tool === "select") return open("select", hit);
    if (tool === "add_bend") {
      if (hit && !hidden.has(hit)) addBendPoint(hit, point);
      return;
    }
    if (tool === "remove") {
      if (hit && !hidden.has(hit)) toggle(hit);
      return;
    }
    const prev = draft.current;
    const last = prev.at(-1);
    if (!last || last[0] !== point[0] || last[1] !== point[1]) {
      draftPoints([...prev, point]);
    }
  }

  function finish() {
    if (!active || tool !== "draw") return;
    const coordinates = draft.current;
    if (!validRoadLine(coordinates)) {
      return warn("กรุณาวางอย่างน้อย 2 จุดที่ต่างกัน");
    }
    const width =
      Number.isFinite(draftRoadWidth) && draftRoadWidth > 0
        ? draftRoadWidth
        : ROAD_TYPE_DEFAULT_WIDTH[draftRoadType];
    const newId =
      "custom-road-" +
      (crypto.randomUUID?.() ??
        crypto.getRandomValues(new Uint32Array(4)).join("-"));
    commit((prev) => ({
      ...prev,
      custom_roads: [
        ...(prev.custom_roads ?? []),
        {
          id: newId,
          name: "ถนนใหม่",
          width,
          coordinates,
          road_type: draftRoadType,
        },
      ],
    }));
    open("select", newId);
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
    if (!active || !selected || !id || !coords) return;
    if (coords.length <= 2) {
      warn("ไม่สามารถลบจุดได้ ถนนต้องมีอย่างน้อย 2 จุด");
      return;
    }
    if (index < 0 || index >= coords.length) return;
    update({ coordinates: coords.filter((_, i) => i !== index) });
    setVertex(null);
  }

  function removeVertex() {
    if (vertex === null) return;
    removeVertexAt(vertex);
  }

  function back() {
    const last = draft.current.at(-1);
    if (!last) return;
    setRedoPoints((prev) => [...prev, last]);
    draft.current = draft.current.slice(0, -1);
    setPoints(draft.current);
  }

  function redoPoint() {
    const next = redoPoints.at(-1);
    if (!next) return;
    setRedoPoints(redoPoints.slice(0, -1));
    draft.current = [...draft.current, next];
    setPoints(draft.current);
  }

  useEffect(() => {
    if (!active) return;
    const handle = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) {
        return;
      }
      if (e.key === "Escape") open(tool === "draw" ? "select" : null, null);
      else if (e.key === "Enter" && tool === "draw") finish();
      else if (e.key === "Delete" || e.key === "Backspace") removeVertex();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  });

  return {
    active,
    tool,
    open,
    click,
    finish,
    update,
    toggle,
    selected,
    custom,
    originalScope,
    coords,
    vertex,
    setVertex,
    removeVertex,
    removeVertexAt,
    addBendPoint,
    points,
    back,
    clearDraft,
    redoPoint,
    redoPoints,
    draftRoadType,
    setDraftRoadType,
    draftRoadWidth,
    setDraftRoadWidth,
    all,
    hidden,
  };
}

export type RoadStudio = ReturnType<typeof useRoadStudio>;

export function RoadControls({ studio: s }: { studio: RoadStudio }) {
  const p = s.selected?.properties;
  const control =
    "h-8 rounded-lg bg-white border border-slate-200 px-2 text-xs text-[#0F172A] focus:outline-none focus:border-blue-500";
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-100 text-xs text-slate-700">
      {s.tool === "draw" && (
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

      {s.tool === "select" &&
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
            <span className="px-2 py-1 rounded-md bg-slate-100 text-[11px] font-semibold text-slate-600 tabular-nums">
              {s.coords?.length ?? 0} จุดหักเลี้ยว
            </span>
            <button
              type="button"
              className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-xs font-bold text-[#BE123C] inline-flex items-center gap-1 cursor-pointer ml-auto"
              disabled={s.vertex === null || (s.coords?.length ?? 0) <= 2}
              onClick={s.removeVertex}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>ลบจุดที่เลือก</span>
            </button>
          </>
        ) : (
          <span className="text-slate-500">
            คลิกเลือกเส้นถนนบนแผนที่เพื่อดัดแนว ปรับประเภทถนน หรือความกว้าง
          </span>
        ))}

      {s.tool === "add_bend" && (
        <div className="flex flex-wrap items-center gap-2 w-full">
          {p ? (
            <span className="px-2 py-1 rounded-md bg-sky-100/80 border border-sky-200 text-[11px] font-bold text-sky-900 tabular-nums">
              {p.name || p.id} • {s.coords?.length ?? 0} จุดหักเลี้ยว
            </span>
          ) : null}
          <span className="text-sky-900/90 font-medium">
            {p
              ? "ลากจุดที่เพิ่งเพิ่มเพื่อดัดแนวได้ทันที หรือคลิกเส้นถนนอื่นเพื่อเพิ่มจุดหักเลี้ยวต่อ"
              : "เลื่อนเมาส์ชี้บนเส้นถนนเพื่อดูพรีวิว แล้วคลิกเพื่อแทรกจุดหักเลี้ยวทันที (ไม่มีข้อมูลโหนด)"}
          </span>
        </div>
      )}

      {s.tool === "remove" && (
        <div className="flex flex-wrap items-center gap-2 w-full">
          {p ? (
            <span className="px-2 py-1 rounded-md bg-rose-100/80 border border-rose-200 text-[11px] font-bold text-rose-900 tabular-nums">
              เส้นที่เลือก: {p.name || p.id} ({s.coords?.length ?? 0} จุด)
              {(s.coords?.length ?? 0) <= 2 ? " • ขั้นต่ำ 2 จุด" : " • คลิกจุดสีแดงเพื่อลบจุด"}
            </span>
          ) : (
            <span className="text-rose-800/90 font-medium">
              คลิกเส้นถนนเพื่อลบ/ซ่อน หรือเลือกเส้นก่อนเพื่อลบเฉพาะจุดหักเลี้ยว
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

export function RoadProperties({ studio: s }: { studio: RoadStudio }) {
  const p = s.selected?.properties;
  const drawing = s.tool === "draw";
  return (
    <section className="space-y-3 text-xs text-slate-700">
      <div className="flex items-center gap-2 text-sm font-bold">
        <Road size={18} className="text-blue-600" /> เส้นถนน
        <button
          type="button"
          title="ออกจากเครื่องมือถนน"
          className="ml-auto cursor-pointer p-1"
          onClick={() => s.open(null, null)}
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
          onClick={() => s.open("draw", null)}
        >
          <PenTool size={14} />
          วาดต่อเนื่อง
        </button>
        <button
          type="button"
          className={
            button +
            (s.tool === "select"
              ? " border-blue-600 bg-blue-600 text-white"
              : " border-slate-200 hover:bg-slate-50")
          }
          onClick={() => s.open("select")}
        >
          <MousePointer2 size={14} />
          เลือก/ดัดแนว
        </button>
        <button
          type="button"
          className={
            button +
            (s.tool === "add_bend"
              ? " border-sky-600 bg-sky-600 text-white"
              : " border-slate-200 hover:bg-slate-50")
          }
          onClick={() => s.open("add_bend")}
        >
          <MapPinPlus size={14} />
          เพิ่มจุดหักเลี้ยว
        </button>
        <button
          type="button"
          className={
            button +
            (s.tool === "remove"
              ? " border-[#BE123C] bg-[#BE123C] text-white"
              : " border-slate-200 hover:bg-rose-50 hover:text-[#BE123C]")
          }
          onClick={() => s.open("remove")}
        >
          <Trash2 size={14} />
          ลบ/ซ่อนถนน
        </button>
      </div>
      {drawing ? (
        <>
          <p className="leading-relaxed">
            คลิกวางจุดหักเลี้ยวบนแผนที่ · วางแล้ว {s.points.length} จุด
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
              onClick={() => s.open("select")}
            >
              ยกเลิก
            </button>
          </div>
        </>
      ) : s.tool === "remove" ? (
        <p className="leading-relaxed">
          คลิกถนนเพื่อซ่อนถนนฐานหรือลบถนนที่วาดเพิ่ม หรือคลิกจุดหักเลี้ยวสีแดงของเส้นที่เลือกเพื่อลบจุด (ต้องเหลืออย่างน้อย 2 จุด)
        </p>
      ) : s.tool === "add_bend" && !p ? (
        <p className="leading-relaxed">
          คลิกลงบนเส้นถนนใดก็ได้เพื่อแทรกจุดหักเลี้ยวทันที (ไม่มีข้อมูลโหนด) แล้วลากดัดตำแหน่งได้ทันที
        </p>
      ) : !p ? (
        <p>คลิกถนนบนแผนที่ หรือเลือกจากแท็บเลเยอร์</p>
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
            ลากจุดเพื่อดัดแนว คลิกจุดกลางหรือใช้ &ldquo;เพิ่มจุดหักเลี้ยว&rdquo; เพื่อแทรกจุด
            <br />
            เลือกจุดแล้วกด Delete เพื่อลบ · {s.coords?.length} จุด
          </p>
          <button
            type="button"
            className={button + " border-slate-200"}
            disabled={s.vertex === null || (s.coords?.length ?? 0) <= 2}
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
