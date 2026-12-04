"use client";

import { useMemo, useState } from "react";
import {
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import {
  api,
  extractApiError,
  type MapNode,
  type QuickMenuButton,
} from "@/lib/api";
import {
  QUICK_MENU_COLOR_PRESETS,
  QUICK_MENU_ICON_OPTIONS,
  getQuickMenuIcon,
} from "@/lib/quickMenuIcons";

interface QuickMenuFormState {
  id: number | null;
  label: string;
  label_en: string;
  icon: string;
  icon_color: string;
  building_ids: number[];
  sort_order: number;
  is_active: boolean;
}

interface QuickMenuManagerProps {
  buildings: MapNode[];
  quickMenus: QuickMenuButton[];
  onReload: () => Promise<void> | void;
  showToast: (type: "success" | "error", text: string) => void;
}

export default function QuickMenuManager({
  buildings,
  quickMenus,
  onReload,
  showToast,
}: QuickMenuManagerProps) {
  const confirm = useConfirm();
  const [modal, setModal] = useState<QuickMenuFormState | null>(null);
  const [buildingSearch, setBuildingSearch] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const buildingById = useMemo(() => {
    const map = new Map<number, MapNode>();
    for (const b of buildings) map.set(b.id, b);
    return map;
  }, [buildings]);

  const sortedMenus = useMemo(
    () =>
      [...quickMenus].sort(
        (a, b) => a.sort_order - b.sort_order || a.id - b.id
      ),
    [quickMenus]
  );

  const filteredModalBuildings = useMemo(() => {
    const q = buildingSearch.trim().toLowerCase();
    if (!q) return buildings;
    return buildings.filter((b) => {
      const deptText = (b.departments || [])
        .map((d) => `${d.name} ${d.keywords || ""}`)
        .join(" ");
      const hay = `${b.name} ${b.badge_label || ""} ${
        b.keywords || ""
      } ${deptText}`.toLowerCase();
      return hay.includes(q);
    });
  }, [buildings, buildingSearch]);

  const openCreateModal = () => {
    const maxOrder = sortedMenus.reduce(
      (max, item) => Math.max(max, item.sort_order || 0),
      0
    );
    setBuildingSearch("");
    setModal({
      id: null,
      label: "",
      label_en: "",
      icon: "Building2",
      icon_color: "#0F766E",
      building_ids: [],
      sort_order: maxOrder + 1,
      is_active: true,
    });
  };

  const openEditModal = (item: QuickMenuButton) => {
    setBuildingSearch("");
    setModal({
      id: item.id,
      label: item.label || "",
      label_en: item.label_en || "",
      icon: item.icon || "Building2",
      icon_color: item.icon_color || "#0F766E",
      building_ids: Array.isArray(item.building_ids)
        ? item.building_ids.filter((id) => typeof id === "number")
        : [],
      sort_order: item.sort_order ?? 0,
      is_active: item.is_active !== false,
    });
  };

  const toggleBuildingId = (buildingId: number) => {
    setModal((prev) => {
      if (!prev) return prev;
      const exists = prev.building_ids.includes(buildingId);
      return {
        ...prev,
        building_ids: exists
          ? prev.building_ids.filter((id) => id !== buildingId)
          : [...prev.building_ids, buildingId],
      };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modal) return;
    const trimmedLabel = modal.label.trim();
    if (!trimmedLabel) {
      showToast("error", "กรุณากรอกชื่อปุ่มภาษาไทย");
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        label: trimmedLabel,
        label_en: modal.label_en.trim(),
        icon: modal.icon || "Building2",
        icon_color: modal.icon_color || "#0F766E",
        building_ids: modal.building_ids,
        sort_order: modal.sort_order,
        is_active: modal.is_active,
      };
      if (modal.id === null) {
        await api.post("/api/admin/quick-menus", payload);
        showToast("success", `เพิ่มปุ่มลัด "${trimmedLabel}" เรียบร้อยแล้ว`);
      } else {
        await api.put(`/api/admin/quick-menus/${modal.id}`, payload);
        showToast("success", `บันทึกการแก้ไข "${trimmedLabel}" เรียบร้อยแล้ว`);
      }
      setModal(null);
      await onReload();
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถบันทึกปุ่มเมนูลัดได้")
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (item: QuickMenuButton) => {
    setBusyId(item.id);
    try {
      await api.put(`/api/admin/quick-menus/${item.id}`, {
        label: item.label,
        label_en: item.label_en || "",
        icon: item.icon || "Building2",
        icon_color: item.icon_color || "#0F766E",
        building_ids: Array.isArray(item.building_ids) ? item.building_ids : [],
        sort_order: item.sort_order,
        is_active: !item.is_active,
      });
      showToast(
        "success",
        !item.is_active
          ? `เปิดแสดงปุ่ม "${item.label}" แล้ว`
          : `ซ่อนปุ่ม "${item.label}" ชั่วคราวแล้ว`
      );
      await onReload();
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถเปลี่ยนสถานะปุ่มเมนูลัดได้")
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMoveOrder = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= sortedMenus.length) return;
    const current = sortedMenus[index];
    const neighbor = sortedMenus[targetIdx];

    // Normalize sort orders if two adjacent items share the same value
    const nextCurrentOrder =
      neighbor.sort_order === current.sort_order
        ? targetIdx + 1
        : neighbor.sort_order;
    const nextNeighborOrder =
      neighbor.sort_order === current.sort_order
        ? index + 1
        : current.sort_order;

    setBusyId(current.id);
    try {
      await Promise.all([
        api.put(`/api/admin/quick-menus/${current.id}`, {
          label: current.label,
          label_en: current.label_en || "",
          icon: current.icon || "Building2",
          icon_color: current.icon_color || "#0F766E",
          building_ids: Array.isArray(current.building_ids)
            ? current.building_ids
            : [],
          sort_order: nextCurrentOrder,
          is_active: current.is_active,
        }),
        api.put(`/api/admin/quick-menus/${neighbor.id}`, {
          label: neighbor.label,
          label_en: neighbor.label_en || "",
          icon: neighbor.icon || "Building2",
          icon_color: neighbor.icon_color || "#0F766E",
          building_ids: Array.isArray(neighbor.building_ids)
            ? neighbor.building_ids
            : [],
          sort_order: nextNeighborOrder,
          is_active: neighbor.is_active,
        }),
      ]);
      await onReload();
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถสลับลำดับปุ่มเมนูลัดได้")
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: QuickMenuButton) => {
    const confirmed = await confirm({
      title: `ลบปุ่มลัด "${item.label}"?`,
      description:
        "ปุ่มนี้จะหายไปจากแถบเมนูลัดด้านบนของหน้าผู้ใช้ทันที (ข้อมูลอาคารและแผนกจะไม่ถูกลบ)",
      confirmLabel: "ลบปุ่มนี้",
      cancelLabel: "ยกเลิก",
      variant: "danger",
    });
    if (!confirmed) return;

    setBusyId(item.id);
    try {
      await api.delete(`/api/admin/quick-menus/${item.id}`);
      showToast("success", `ลบปุ่มลัด "${item.label}" เรียบร้อยแล้ว`);
      await onReload();
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถลบปุ่มเมนูลัดได้"));
    } finally {
      setBusyId(null);
    }
  };

  const ModalPreviewIcon = modal ? getQuickMenuIcon(modal.icon) : Building2;

  return (
    <section className="space-y-4 lg:flex-1 lg:min-h-0 lg:overflow-y-auto pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
        <div className="space-y-0.5">
          <h2 className="font-heading text-sm font-bold text-[#0F172A]">
            ปุ่มลัดด้านบน (Quick Menu)
          </h2>
          <p className="text-xs text-slate-600">
            กำหนดปุ่มหมวดหมู่ด่วนที่แสดงใต้ช่องค้นหาหน้าผู้ใช้ เลือกอาคารที่จะแสดงเมื่อกดปุ่ม
            และจัดลำดับได้ตามต้องการ (ปุ่ม &ldquo;ตึกทั้งหมด&rdquo; และ &ldquo;จุดบริการ&rdquo; เป็นปุ่มระบบ)
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="min-h-[40px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
        >
          <Plus className="w-4 h-4" />
          <span>เพิ่มปุ่มใหม่</span>
        </button>
      </div>

      {sortedMenus.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700">
            ยังไม่มีปุ่มเมนูลัดในระบบ
          </p>
          <p className="text-xs text-slate-500">
            กดปุ่ม &ldquo;เพิ่มปุ่มใหม่&rdquo; เพื่อสร้างปุ่มหมวดหมู่ลัดและเลือกอาคารที่ต้องการแสดง
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {sortedMenus.map((item, idx) => {
            const Icon = getQuickMenuIcon(item.icon);
            const ids = Array.isArray(item.building_ids)
              ? item.building_ids
              : [];
            const boundBuildings = ids
              .map((id) => buildingById.get(id))
              .filter((b): b is MapNode => Boolean(b));
            const isBusy = busyId === item.id;

            return (
              <article
                key={item.id}
                className={`rounded-2xl bg-white border p-4 transition-all ${
                  item.is_active
                    ? "border-slate-200 shadow-xs"
                    : "border-slate-200/70 bg-slate-50/70 opacity-80"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* Left: Sort controls + Chip Preview + Metadata */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="flex flex-col gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleMoveOrder(idx, -1)}
                        disabled={idx === 0 || isBusy}
                        title="เลื่อนขึ้น"
                        aria-label={`เลื่อนปุ่ม ${item.label} ขึ้น`}
                        className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-35 text-slate-600 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveOrder(idx, 1)}
                        disabled={idx === sortedMenus.length - 1 || isBusy}
                        title="เลื่อนลง"
                        aria-label={`เลื่อนปุ่ม ${item.label} ลง`}
                        className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-35 text-slate-600 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        {/* Live Public Chip Preview */}
                        <span className="h-9 px-3.5 rounded-full bg-white border border-slate-200/90 shadow-xs text-[12.5px] font-semibold text-slate-800 inline-flex items-center gap-1.5">
                          <Icon
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: item.icon_color || "#0F766E" }}
                          />
                          <span>{item.label}</span>
                        </span>

                        {item.label_en ? (
                          <span className="text-xs font-medium text-slate-500">
                            EN: {item.label_en}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">
                            EN: แปลอัตโนมัติ
                          </span>
                        )}

                        <span className="px-2.5 py-0.5 rounded-full bg-teal-50 text-[#0F766E] border border-teal-200/70 text-[11px] font-bold">
                          เลือกไว้ {boundBuildings.length} ตึก
                        </span>
                      </div>

                      {boundBuildings.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {boundBuildings.slice(0, 6).map((b) => (
                            <span
                              key={b.id}
                              className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium inline-flex items-center gap-1 max-w-[220px]"
                            >
                              <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{b.name}</span>
                            </span>
                          ))}
                          {boundBuildings.length > 6 && (
                            <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-semibold">
                              +{boundBuildings.length - 6} ตึก
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-amber-700">
                          ยังไม่ได้เลือกตึก — กด &ldquo;แก้ไข&rdquo; เพื่อเลือกอาคารที่จะให้แสดงเมื่อกดปุ่มนี้
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: Active toggle + Edit + Delete */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleActive(item)}
                      disabled={isBusy}
                      aria-label={
                        item.is_active
                          ? `ปิดแสดงปุ่ม ${item.label}`
                          : `เปิดแสดงปุ่ม ${item.label}`
                      }
                      className={`h-9 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        item.is_active
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                          : "bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200"
                      }`}
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : item.is_active ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                      <span>{item.is_active ? "แสดงอยู่" : "ซ่อนไว้"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      disabled={isBusy}
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>แก้ไข</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      disabled={isBusy}
                      className="h-9 px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[#BE123C] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>ลบ</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* ==================== ADD / EDIT QUICK MENU MODAL ==================== */}
      {modal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={
            modal.id === null ? "เพิ่มปุ่มเมนูลัดใหม่" : "แก้ไขปุ่มเมนูลัด"
          }
        >
          <div className="w-full max-w-2xl max-h-[92vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/80 shrink-0">
              <div className="min-w-0">
                <h3 className="font-heading text-base font-bold text-[#0F172A]">
                  {modal.id === null
                    ? "เพิ่มปุ่มเมนูลัดใหม่"
                    : "แก้ไขปุ่มเมนูลัด"}
                </h3>
                <p className="text-xs text-slate-500">
                  ตั้งชื่อปุ่ม เลือกไอคอน/สี และเลือกอาคารที่จะให้แสดงบนหน้าผู้ใช้
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="w-9 h-9 rounded-xl hover:bg-slate-200/70 text-slate-500 flex items-center justify-center cursor-pointer"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {/* Live Preview */}
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
                  <span className="text-xs font-bold text-slate-600">
                    ตัวอย่างปุ่มบนหน้าผู้ใช้:
                  </span>
                  <span className="h-9 px-3.5 rounded-full bg-white border border-black/[0.08] shadow-sm text-[12.5px] font-semibold text-slate-800 inline-flex items-center gap-1.5">
                    <ModalPreviewIcon
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: modal.icon_color }}
                    />
                    <span>{modal.label.trim() || "ชื่อปุ่มเมนูลัด"}</span>
                  </span>
                </div>

                {/* Thai & English Labels */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">
                      ชื่อปุ่ม (ไทย) <span className="text-[#BE123C]">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={modal.label}
                      onChange={(e) =>
                        setModal((prev) =>
                          prev ? { ...prev, label: e.target.value } : prev
                        )
                      }
                      placeholder="เช่น ฉุกเฉิน ER, ตรวจ / รังสี"
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">
                      ชื่อปุ่ม (อังกฤษ - ไม่บังคับ)
                    </label>
                    <input
                      type="text"
                      value={modal.label_en}
                      onChange={(e) =>
                        setModal((prev) =>
                          prev ? { ...prev, label_en: e.target.value } : prev
                        )
                      }
                      placeholder="เว้นว่างไว้เพื่อแปลอัตโนมัติ"
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                    />
                  </div>
                </div>

                {/* Icon Picker */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    เลือกไอคอน (lucide-react)
                  </label>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {QUICK_MENU_ICON_OPTIONS.map((opt) => {
                      const OptIcon = opt.icon;
                      const selected = modal.icon === opt.name;
                      return (
                        <button
                          key={opt.name}
                          type="button"
                          onClick={() =>
                            setModal((prev) =>
                              prev ? { ...prev, icon: opt.name } : prev
                            )
                          }
                          className={`p-2 rounded-xl border text-left flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                            selected
                              ? "border-[#0F766E] bg-teal-50 ring-2 ring-[#0F766E]/20"
                              : "border-slate-200 bg-white hover:bg-slate-50"
                          }`}
                        >
                          <OptIcon
                            className="w-4 h-4"
                            style={{
                              color: selected ? modal.icon_color : "#475569",
                            }}
                          />
                          <span className="text-[10.5px] font-semibold text-slate-700 text-center leading-tight line-clamp-1">
                            {opt.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Icon Color Picker */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    สีของไอคอน
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {QUICK_MENU_COLOR_PRESETS.map((preset) => {
                      const active =
                        modal.icon_color.toLowerCase() ===
                        preset.hex.toLowerCase();
                      return (
                        <button
                          key={preset.hex}
                          type="button"
                          onClick={() =>
                            setModal((prev) =>
                              prev ? { ...prev, icon_color: preset.hex } : prev
                            )
                          }
                          title={preset.label}
                          className={`w-8 h-8 rounded-full border-2 flex items-center justify-center transition-transform cursor-pointer ${
                            active
                              ? "border-slate-900 scale-110"
                              : "border-white shadow-sm hover:scale-105"
                          }`}
                          style={{ backgroundColor: preset.hex }}
                        >
                          {active && <Check className="w-4 h-4 text-white" />}
                        </button>
                      );
                    })}
                    <label className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer">
                      <input
                        type="color"
                        value={modal.icon_color}
                        onChange={(e) =>
                          setModal((prev) =>
                            prev ? { ...prev, icon_color: e.target.value } : prev
                          )
                        }
                        className="w-5 h-5 rounded border-0 cursor-pointer bg-transparent"
                      />
                      <span className="uppercase tabular-nums text-[11px]">
                        {modal.icon_color}
                      </span>
                    </label>
                  </div>
                </div>

                {/* Multi-Select Buildings */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-slate-700">
                      เลือกตึกที่จะให้แสดงเมื่อกดปุ่มนี้ (เลือกไว้{" "}
                      {modal.building_ids.length} ตึก)
                    </label>
                    {modal.building_ids.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setModal((prev) =>
                            prev ? { ...prev, building_ids: [] } : prev
                          )
                        }
                        className="text-[11px] font-bold text-[#BE123C] hover:underline cursor-pointer"
                      >
                        ล้างที่เลือกทั้งหมด
                      </button>
                    )}
                  </div>

                  {/* Selected Building Pills */}
                  {modal.building_ids.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl bg-teal-50/70 border border-teal-200/80">
                      {modal.building_ids.map((id) => {
                        const b = buildingById.get(id);
                        return (
                          <span
                            key={id}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-teal-200 text-[#0F766E] text-xs font-semibold shadow-2xs"
                          >
                            <span className="truncate max-w-[200px]">
                              {b ? b.name : `อาคาร #${id}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleBuildingId(id)}
                              className="w-4 h-4 rounded-full hover:bg-teal-100 flex items-center justify-center cursor-pointer"
                              aria-label={`เอา ${b?.name || id} ออก`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* Building Search Input */}
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={buildingSearch}
                      onChange={(e) => setBuildingSearch(e.target.value)}
                      placeholder="ค้นหาชื่อตึก หรือแผนก..."
                      className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 focus:border-[#0F766E]"
                    />
                  </div>

                  {/* Scrollable Checkbox List */}
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100 bg-white">
                    {filteredModalBuildings.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        ไม่พบอาคารที่ตรงกับคำค้นหา
                      </div>
                    ) : (
                      filteredModalBuildings.map((b) => {
                        const checked = modal.building_ids.includes(b.id);
                        return (
                          <label
                            key={b.id}
                            className={`flex items-start gap-2.5 px-3 py-2.5 cursor-pointer transition-colors ${
                              checked ? "bg-teal-50/50" : "hover:bg-slate-50"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleBuildingId(b.id)}
                              className="mt-0.5 w-4 h-4 accent-[#0F766E] rounded cursor-pointer shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-slate-800 truncate">
                                {b.name}
                              </p>
                              {b.badge_label && (
                                <p className="text-[11px] text-slate-500 truncate">
                                  {b.badge_label}
                                </p>
                              )}
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Visibility Switch */}
                <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      เปิดแสดงปุ่มนี้บนหน้าผู้ใช้
                    </p>
                    <p className="text-[11px] text-slate-500">
                      หากปิดไว้ ปุ่มจะถูกซ่อนชั่วคราวโดยไม่ลบข้อมูลที่ตั้งค่าไว้
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={modal.is_active}
                    onChange={(e) =>
                      setModal((prev) =>
                        prev ? { ...prev, is_active: e.target.checked } : prev
                      )
                    }
                    className="w-4 h-4 accent-[#0F766E] cursor-pointer"
                  />
                </label>
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/80 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  disabled={isSaving}
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="h-10 px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {modal.id === null ? "สร้างปุ่มลัด" : "บันทึกการเปลี่ยนแปลง"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
