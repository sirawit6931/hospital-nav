"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Map as MapIcon,
  Navigation,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import { useUnsavedGuard } from "@/components/providers/UnsavedChangesProvider";
import {
  api,
  DEFAULT_MAP_LEGEND_ITEMS,
  extractApiError,
  type Category,
  type MapLegendItem,
} from "@/lib/api";
import type {
  Map3DOverridesPayload,
  SakonHospital3DDataset,
} from "@/lib/hospital3d";

interface DraftLegendItem {
  key: string;
  id?: number;
  label_th: string;
  label_en: string;
  color: string;
  is_visible: boolean;
}

interface ColorSwatchOption {
  hex: string;
  label: string;
}

interface MapLegendManagerProps {
  legendItems: MapLegendItem[];
  categories: Category[];
  dataset3D: SakonHospital3DDataset | null;
  overrides3D: Map3DOverridesPayload | null;
  onSaved: (items: MapLegendItem[]) => void;
  showToast: (type: "success" | "error", text: string) => void;
}

const HEX_COLOR_RE = /^#[0-9A-F]{6}$/;

function normalizeHexColor(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim().toUpperCase();
  if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  return null;
}

function toDraftItems(items: MapLegendItem[]): DraftLegendItem[] {
  return [...items]
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    .map((item, idx) => ({
      key: `legend-${item.id || "new"}-${idx}`,
      id: item.id,
      label_th: item.label_th || "",
      label_en: item.label_en || "",
      color: normalizeHexColor(item.color) || "#0F766E",
      is_visible: item.is_visible !== false,
    }));
}

function serializeDrafts(items: DraftLegendItem[]): string {
  return JSON.stringify(
    items.map((item) => ({
      label_th: item.label_th.trim(),
      label_en: item.label_en.trim(),
      color: item.color.trim().toUpperCase(),
      is_visible: item.is_visible,
    }))
  );
}

export default function MapLegendManager({
  legendItems,
  categories,
  dataset3D,
  overrides3D,
  onSaved,
  showToast,
}: MapLegendManagerProps) {
  const confirm = useConfirm();
  const [drafts, setDrafts] = useState<DraftLegendItem[]>(() =>
    toDraftItems(legendItems)
  );
  const [baselineSnapshot, setBaselineSnapshot] = useState<string>(() =>
    serializeDrafts(toDraftItems(legendItems))
  );
  const [isSaving, setIsSaving] = useState(false);
  const [previewMode, setPreviewMode] = useState<"normal" | "navigating">(
    "normal"
  );
  const [previewLang, setPreviewLang] = useState<"th" | "en">("th");
  const [activeSwatchKey, setActiveSwatchKey] = useState<string | null>(null);

  // Sync incoming server items when clean
  useEffect(() => {
    const incomingDrafts = toDraftItems(legendItems);
    const incomingSnap = serializeDrafts(incomingDrafts);
    setDrafts((prev) => {
      const currentSnap = serializeDrafts(prev);
      if (currentSnap === baselineSnapshot) {
        setBaselineSnapshot(incomingSnap);
        return incomingDrafts;
      }
      return prev;
    });
  }, [legendItems, baselineSnapshot]);

  const isDirty = useMemo(
    () => serializeDrafts(drafts) !== baselineSnapshot,
    [drafts, baselineSnapshot]
  );

  useUnsavedGuard("admin-map-legend", {
    isDirty,
    title: "ยังไม่ได้บันทึกคำอธิบายสีแผนที่",
    description:
      "มีการแก้ไขรายการคำอธิบายสีแผนที่ค้างอยู่ ต้องการออกโดยไม่บันทึกใช่หรือไม่?",
    confirmLabel: "ออกโดยไม่บันทึก",
    cancelLabel: "อยู่ต่อเพื่อบันทึก",
  });

  // Quick-pick swatches aggregated from building categories, 3D dataset, and 3D overrides
  // Normalized to uppercase #RRGGBB before deduplicating.
  const quickPickSwatches = useMemo<ColorSwatchOption[]>(() => {
    const colorMap = new Map<string, string>();
    const addColor = (rawColor: string | undefined | null, label: string) => {
      const hex = normalizeHexColor(rawColor);
      if (!hex) return;
      if (!colorMap.has(hex)) {
        colorMap.set(hex, label);
      }
    };

    for (const cat of categories) {
      addColor(cat.color_hex, cat.name || hexFallbackLabel(cat.color_hex));
    }
    if (overrides3D) {
      for (const ov of Object.values(overrides3D.overrides || {})) {
        if (ov && !ov.hidden) {
          addColor(ov.color, ov.name || ov.short_name || "สีอาคาร 3D");
        }
      }
      for (const part of overrides3D.custom_parts || []) {
        addColor(part.color, part.name || part.short_name || "สีอาคาร 3D");
      }
    }
    if (dataset3D?.buildings?.features) {
      for (const feat of dataset3D.buildings.features) {
        const props = feat.properties;
        if (props?.color) {
          addColor(props.color, props.name || props.short_name || "สีอาคาร 3D");
        }
      }
    }
    for (const def of DEFAULT_MAP_LEGEND_ITEMS) {
      addColor(def.color, def.label_th);
    }

    return Array.from(colorMap.entries()).map(([hex, label]) => ({
      hex,
      label,
    }));
  }, [categories, dataset3D, overrides3D]);

  const validationError = useMemo(() => {
    for (let i = 0; i < drafts.length; i++) {
      const row = drafts[i];
      if (!row.label_th.trim()) {
        return `รายการที่ ${i + 1}: กรุณากรอกชื่อคำอธิบายสีภาษาไทย`;
      }
      if (!normalizeHexColor(row.color)) {
        return `รายการที่ ${i + 1}: รหัสสีต้องอยู่ในรูปแบบ #RRGGBB เช่น #0F766E`;
      }
    }
    return null;
  }, [drafts]);

  const visibleDrafts = useMemo(
    () => drafts.filter((item) => item.is_visible),
    [drafts]
  );

  const handleAddRow = () => {
    const usedColors = new Set(
      drafts
        .map((d) => normalizeHexColor(d.color))
        .filter((c): c is string => Boolean(c))
    );
    const nextColor =
      quickPickSwatches.find((s) => !usedColors.has(s.hex))?.hex || "#0F766E";
    const key = `legend-new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDrafts((prev) => [
      ...prev,
      {
        key,
        label_th: "",
        label_en: "",
        color: nextColor,
        is_visible: true,
      },
    ]);
    setActiveSwatchKey(key);
  };

  const handleUpdateRow = (
    key: string,
    patch: Partial<Omit<DraftLegendItem, "key">>
  ) => {
    setDrafts((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...patch } : row))
    );
  };

  const handleMoveRow = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= drafts.length) return;
    setDrafts((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  const handleDeleteRow = (key: string) => {
    setDrafts((prev) => prev.filter((row) => row.key !== key));
    setActiveSwatchKey((prev) => (prev === key ? null : prev));
  };

  const handleResetDefaults = async () => {
    const ok = await confirm({
      variant: "warning",
      title: "คืนค่ารายการสีเริ่มต้น",
      description:
        "ระบบจะโหลดรายการสีอาคารเริ่มต้น 6 รายการลงในแบบร่าง เพื่อให้คุณตรวจสอบในตัวอย่างสดก่อนกดบันทึกการเปลี่ยนแปลง",
      confirmLabel: "โหลดค่าเริ่มต้น",
      cancelLabel: "ยกเลิก",
    });
    if (!ok) return;

    const defaultDrafts = DEFAULT_MAP_LEGEND_ITEMS.map((item, idx) => ({
      key: `legend-default-${idx}-${Date.now()}`,
      label_th: item.label_th,
      label_en: item.label_en,
      color: item.color.toUpperCase(),
      is_visible: item.is_visible,
    }));
    setDrafts(defaultDrafts);
    setActiveSwatchKey(null);
    showToast(
      "success",
      "โหลดค่าเริ่มต้นลงแบบร่างแล้ว ตรวจสอบตัวอย่างและกดบันทึกการเปลี่ยนแปลง"
    );
  };

  const handleDiscardChanges = () => {
    const resetDrafts = toDraftItems(legendItems);
    setDrafts(resetDrafts);
    setBaselineSnapshot(serializeDrafts(resetDrafts));
    setActiveSwatchKey(null);
  };

  const handleSave = async () => {
    if (validationError) {
      showToast("error", validationError);
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        items: drafts.map((row, idx) => ({
          label_th: row.label_th.trim(),
          label_en: row.label_en.trim(),
          color: row.color.trim().toUpperCase(),
          sort_order: idx + 1,
          is_visible: row.is_visible,
        })),
      };
      const res = await api.put<MapLegendItem[]>(
        "/api/admin/map-legend",
        payload
      );
      const savedItems = Array.isArray(res.data) ? res.data : [];
      const syncedDrafts = toDraftItems(savedItems);
      setDrafts(syncedDrafts);
      setBaselineSnapshot(serializeDrafts(syncedDrafts));
      setActiveSwatchKey(null);
      onSaved(savedItems);
      showToast("success", "บันทึกคำอธิบายสีแผนที่เรียบร้อยแล้ว");
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถบันทึกคำอธิบายสีแผนที่ได้")
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar & Dirty-State Save Bar */}
      <section className="rounded-xl bg-white border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              จัดการคำอธิบายสีแผนที่
            </h2>
            {isDirty && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                มีการแก้ไขที่ยังไม่บันทึก
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            กำหนดรายการสีอาคารและลำดับการแสดงผลในกล่องคำอธิบายสีบนแผนที่ฝั่งผู้ใช้
            โดยเส้นทางนำทางสีฟ้าจะแสดงอัตโนมัติเฉพาะขณะกำลังนำทาง
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={handleResetDefaults}
            disabled={isSaving}
            className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span>คืนค่าเริ่มต้น</span>
          </button>

          <button
            type="button"
            onClick={handleAddRow}
            disabled={isSaving}
            className="h-9 px-3 rounded-lg border border-teal-200 bg-teal-50/70 hover:bg-teal-50 text-teal-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>เพิ่มรายการสี</span>
          </button>

          {isDirty && (
            <button
              type="button"
              onClick={handleDiscardChanges}
              disabled={isSaving}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
            >
              <X className="w-3.5 h-3.5 shrink-0" />
              <span>ยกเลิกการแก้ไข</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || !isDirty || Boolean(validationError)}
            className={`${isDirty ? "" : "col-span-2 sm:col-span-1"} h-9 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shadow-2xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>บันทึกการเปลี่ยนแปลง</span>
          </button>
        </div>
      </section>

      {validationError && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex items-center gap-2 text-xs font-medium text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Main 2-Column Workspace: Editable List + Live Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Editable Legend List */}
        <section className="lg:col-span-8 rounded-xl bg-white border border-slate-200/80 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Palette className="w-4 h-4 text-teal-700" />
              <span>รายการสีอาคาร</span>
              <span className="text-slate-500 bg-white border border-slate-200 px-1.5 py-0.5 rounded-md tabular-nums">
                แสดง {visibleDrafts.length} / {drafts.length}
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              ใช้ปุ่มลูกศรเพื่อจัดลำดับการแสดงผล
            </span>
          </div>

          {drafts.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center">
                <Palette className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-700">
                  ยังไม่มีรายการคำอธิบายสี
                </p>
                <p className="text-xs text-slate-500">
                  กดเพิ่มรายการสีใหม่ หรือคืนค่ารายการสีเริ่มต้น 6 สีของโรงพยาบาล
                </p>
              </div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="h-8 px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่มรายการสี</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetDefaults}
                  className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>คืนค่าเริ่มต้น</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {drafts.map((row, idx) => {
                const validHex = normalizeHexColor(row.color);
                const swatchOpen = activeSwatchKey === row.key;
                return (
                  <div
                    key={row.key}
                    className={`p-3.5 transition-colors ${
                      row.is_visible ? "bg-white" : "bg-slate-50/70"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                      {/* Order Controls */}
                      <div className="flex sm:flex-col items-center gap-1 shrink-0 pt-0.5">
                        <span className="w-6 h-6 rounded-md bg-slate-100 text-slate-600 text-xs font-semibold tabular-nums flex items-center justify-center">
                          {idx + 1}
                        </span>
                        <div className="flex sm:flex-col gap-0.5">
                          <button
                            type="button"
                            onClick={() => handleMoveRow(idx, -1)}
                            disabled={idx === 0}
                            title="เลื่อนขึ้น"
                            aria-label="เลื่อนขึ้น"
                            className="w-6 h-6 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveRow(idx, 1)}
                            disabled={idx === drafts.length - 1}
                            title="เลื่อนลง"
                            aria-label="เลื่อนลง"
                            className="w-6 h-6 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Color & Labels Inputs */}
                      <div className="flex-1 min-w-0 space-y-2.5">
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                          {/* Color Picker + Hex */}
                          <div className="md:col-span-4 space-y-1">
                            <label className="block text-[11px] font-medium text-slate-500">
                              สีประจำกลุ่มอาคาร
                            </label>
                            <div className="flex items-center gap-2 min-w-0">
                              <label
                                aria-label="เลือกสี"
                                className="relative w-10 h-10 sm:w-9 sm:h-9 rounded-xl sm:rounded-lg border border-slate-300 sm:border-slate-200 overflow-hidden shrink-0 cursor-pointer shadow-sm sm:shadow-2xs"
                                style={{
                                  backgroundColor: validHex || "#0F766E",
                                }}
                              >
                                <input
                                  type="color"
                                  value={validHex || "#0F766E"}
                                  onChange={(e) =>
                                    handleUpdateRow(row.key, {
                                      color: e.target.value.toUpperCase(),
                                    })
                                  }
                                  aria-label="เลือกสี"
                                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                />
                              </label>
                              <input
                                type="text"
                                value={row.color}
                                onChange={(e) =>
                                  handleUpdateRow(row.key, {
                                    color: e.target.value.toUpperCase(),
                                  })
                                }
                                placeholder="#0F766E"
                                maxLength={7}
                                className={`h-10 sm:h-9 flex-1 min-w-0 px-2.5 rounded-lg border text-xs font-mono uppercase focus:outline-none focus:ring-2 focus:ring-teal-500/20 ${
                                  validHex
                                    ? "border-slate-200 focus:border-teal-600 text-slate-800"
                                    : "border-rose-300 bg-rose-50/40 text-rose-700 focus:border-rose-500"
                                }`}
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveSwatchKey(
                                    swatchOpen ? null : row.key
                                  )
                                }
                                title="เลือกจากสีอาคารในแผนที่"
                                className={`h-10 sm:h-9 px-2.5 sm:px-2 rounded-lg border text-xs font-medium shrink-0 inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                  swatchOpen
                                    ? "border-teal-600 bg-teal-50 text-teal-800"
                                    : "border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                                }`}
                              >
                                <Palette className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Thai Label */}
                          <div className="md:col-span-4 space-y-1">
                            <label className="block text-[11px] font-medium text-slate-500">
                              ชื่อภาษาไทย <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="text"
                              value={row.label_th}
                              onChange={(e) =>
                                handleUpdateRow(row.key, {
                                  label_th: e.target.value,
                                })
                              }
                              placeholder="เช่น ฉุกเฉิน / OPD"
                              className={`h-9 w-full px-2.5 rounded-lg border text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20 ${
                                row.label_th.trim()
                                  ? "border-slate-200 focus:border-teal-600 text-slate-900"
                                  : "border-rose-300 bg-rose-50/40 text-slate-900 focus:border-rose-500"
                              }`}
                            />
                          </div>

                          {/* English Label */}
                          <div className="md:col-span-4 space-y-1">
                            <label className="block text-[11px] font-medium text-slate-500">
                              ชื่อภาษาอังกฤษ
                            </label>
                            <input
                              type="text"
                              value={row.label_en}
                              onChange={(e) =>
                                handleUpdateRow(row.key, {
                                  label_en: e.target.value,
                                })
                              }
                              placeholder="ไม่บังคับ"
                              className="h-9 w-full px-2.5 rounded-lg border border-slate-200 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/20 text-xs text-slate-800"
                            />
                          </div>
                        </div>

                        {/* Quick-pick Swatches Drawer */}
                        {swatchOpen && quickPickSwatches.length > 0 && (
                          <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-slate-600">
                                สีที่ใช้อยู่ในอาคาร 3D และหมวดหมู่อาคาร
                              </span>
                              <button
                                type="button"
                                onClick={() => setActiveSwatchKey(null)}
                                className="text-slate-400 hover:text-slate-600 cursor-pointer"
                                aria-label="ปิดแถบสีด่วน"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {quickPickSwatches.map((swatch) => {
                                const isSelected = validHex === swatch.hex;
                                return (
                                  <button
                                    key={`${row.key}-swatch-${swatch.hex}`}
                                    type="button"
                                    onClick={() => {
                                      handleUpdateRow(row.key, {
                                        color: swatch.hex,
                                      });
                                      setActiveSwatchKey(null);
                                    }}
                                    title={`${swatch.label} (${swatch.hex})`}
                                    className={`h-7 px-2 rounded-md border bg-white text-[11px] font-mono inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                                      isSelected
                                        ? "border-teal-600 ring-2 ring-teal-500/20 text-teal-900 font-semibold"
                                        : "border-slate-200 hover:border-slate-300 text-slate-600"
                                    }`}
                                  >
                                    <span
                                      className="w-3.5 h-3.5 rounded-xs border border-black/15 shrink-0 inline-flex items-center justify-center"
                                      style={{ backgroundColor: swatch.hex }}
                                    >
                                      {isSelected && (
                                        <Check className="w-2.5 h-2.5 text-white drop-shadow-xs" />
                                      )}
                                    </span>
                                    <span>{swatch.hex}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Visibility Toggle & Delete */}
                      <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-1.5 pt-3 border-t border-slate-100 sm:pt-5 sm:border-t-0 sm:shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateRow(row.key, {
                              is_visible: !row.is_visible,
                            })
                          }
                          className={`h-9 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                            row.is_visible
                              ? "border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-50"
                              : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                          }`}
                        >
                          {row.is_visible ? (
                            <>
                              <Eye className="w-3.5 h-3.5 shrink-0" />
                              <span>แสดง</span>
                            </>
                          ) : (
                            <>
                              <EyeOff className="w-3.5 h-3.5 shrink-0" />
                              <span>ซ่อน</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row.key)}
                          title="ลบรายการสีนี้"
                          aria-label="ลบรายการสีนี้"
                          className="h-9 sm:w-9 px-2.5 sm:px-0 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-slate-500 inline-flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="sm:hidden">ลบ</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Compact Live Preview Card */}
        <aside className="lg:col-span-4 rounded-xl bg-white border border-slate-200/80 p-4 space-y-3 lg:sticky lg:top-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                ตัวอย่างบนหน้าแผนที่
              </h3>
              <p className="text-[11px] text-slate-500">
                แสดงผลตามรายการที่เปิดใช้งานจริง
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setPreviewLang("th")}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                  previewLang === "th"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-700"
                }`}
              >
                ไทย
              </button>
              <button
                type="button"
                onClick={() => setPreviewLang("en")}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                  previewLang === "en"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-700"
                }`}
              >
                EN
              </button>
            </div>
          </div>

          {/* Preview Mode Toggle: Normal vs Navigating */}
          <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100/80 p-1">
            <button
              type="button"
              onClick={() => setPreviewMode("normal")}
              className={`h-8 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                previewMode === "normal"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-800"
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>แผนที่ปกติ</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode("navigating")}
              className={`h-8 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                previewMode === "navigating"
                  ? "bg-white text-teal-800 shadow-2xs"
                  : "text-slate-600 hover:text-slate-800"
              }`}
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>ขณะกำลังนำทาง</span>
            </button>
          </div>

          {/* Simulated Map Canvas + Public Popover */}
          <div className="rounded-xl bg-gradient-to-br from-slate-100 via-slate-50 to-teal-50/40 border border-slate-200/80 p-4 flex flex-col items-end justify-end min-h-[250px]">
            {visibleDrafts.length === 0 && previewMode === "normal" ? (
              <div className="w-full my-auto text-center px-3 py-6 rounded-xl border border-dashed border-slate-300 bg-white/80 space-y-1.5">
                <EyeOff className="w-5 h-5 text-slate-400 mx-auto" />
                <p className="text-xs font-medium text-slate-700">
                  ซ่อนปุ่มคำอธิบายสีชั่วคราว
                </p>
                <p className="text-[11px] text-slate-500">
                  เมื่อไม่มีรายการสีที่เปิดแสดงและไม่ได้อยู่ในโหมดนำทาง
                  ปุ่มคำอธิบายสีจะถูกซ่อนอัตโนมัติ
                </p>
              </div>
            ) : (
              <>
                <div className="mb-2 w-full max-w-[260px] rounded-2xl bg-white/98 border border-black/[0.08] shadow-[0_12px_32px_rgba(15,23,42,0.12)] p-3 space-y-2 text-xs font-semibold text-slate-700">
                  <div className="flex items-center justify-between pb-1 border-b border-slate-100 gap-2">
                    <span className="text-[#0F172A] font-bold truncate">
                      {previewLang === "en"
                        ? "Map Color Legend"
                        : "คำอธิบายสีแผนที่"}
                    </span>
                    <span className="w-6 h-6 rounded-lg text-slate-400 flex items-center justify-center shrink-0">
                      <X className="w-3.5 h-3.5" />
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-1.5">
                    {visibleDrafts.map((item) => {
                      const displayLabel =
                        previewLang === "en" && item.label_en.trim()
                          ? item.label_en.trim()
                          : item.label_th.trim() || "ยังไม่ระบุชื่อ";
                      const validHex = normalizeHexColor(item.color) || "#0F766E";
                      return (
                        <span
                          key={`preview-${item.key}`}
                          className="flex items-center gap-2 min-w-0"
                        >
                          <span
                            className="w-3 h-3 rounded-xs inline-block shrink-0 border border-black/10"
                            style={{ backgroundColor: validHex }}
                          />
                          <span className="truncate">{displayLabel}</span>
                        </span>
                      );
                    })}

                    {previewMode === "navigating" && (
                      <span
                        className={`flex items-center gap-2 min-w-0 ${
                          visibleDrafts.length > 0
                            ? "pt-1.5 mt-0.5 border-t border-slate-100"
                            : ""
                        }`}
                      >
                        <span className="w-4 h-1.5 rounded-full bg-[#0EA5E9] inline-block shrink-0" />
                        <span className="truncate">
                          {previewLang === "en"
                            ? "Navigation Route"
                            : "เส้นทางนำทาง"}
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="h-9 px-3 rounded-xl border bg-[#0F766E] border-[#0F766E] text-white shadow-sm text-xs font-semibold inline-flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {previewLang === "en" ? "Color Legend" : "คำอธิบายสี"}
                  </span>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function hexFallbackLabel(hex?: string | null): string {
  return normalizeHexColor(hex) || "สีหมวดหมู่";
}
