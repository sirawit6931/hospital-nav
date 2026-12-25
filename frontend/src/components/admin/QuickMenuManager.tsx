"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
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
import { useUnsavedGuard } from "@/components/providers/UnsavedChangesProvider";
import { partitionQuickMenuBuildingIds } from "@/utils/adminHelpers";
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
  isLoadingBuildings?: boolean;
  quickMenus: QuickMenuButton[];
  onQuickMenusChange?: (
    updater: (prev: QuickMenuButton[]) => QuickMenuButton[]
  ) => void;
  onReload: () => Promise<void> | void;
  showToast: (type: "success" | "error", text: string) => void;
}

export default function QuickMenuManager({
  buildings,
  isLoadingBuildings = false,
  quickMenus,
  onQuickMenusChange,
  onReload,
  showToast,
}: QuickMenuManagerProps) {
  const confirm = useConfirm();
  const [modal, setModal] = useState<QuickMenuFormState | null>(null);
  const [initialModalSnapshot, setInitialModalSnapshot] = useState<
    string | null
  >(null);
  const [staleBuildingIds, setStaleBuildingIds] = useState<number[]>([]);
  const [buildingSearch, setBuildingSearch] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const isModalDirty = useMemo(
    () =>
      Boolean(
        modal &&
          initialModalSnapshot !== null &&
          JSON.stringify(modal) !== initialModalSnapshot
      ),
    [modal, initialModalSnapshot]
  );

  useUnsavedGuard("admin-quick-menu-modal", {
    isDirty: isModalDirty,
    title: "ยังไม่ได้บันทึกหมวดหมู่",
    description: modal
      ? `หมวดหมู่${modal.id !== null ? "ที่กำลังแก้ไข" : "ใหม่"}: ${modal.label.trim() || "ยังไม่ระบุชื่อ"}`
      : "มีการแก้ไขหมวดหมู่ค้างอยู่ ต้องการออกโดยไม่บันทึกใช่หรือไม่?",
    confirmLabel: "ออกโดยไม่บันทึก",
    cancelLabel: "อยู่ต่อเพื่อบันทึก",
  });

  const handleCloseModal = async () => {
    if (isSaving) return;
    if (isModalDirty) {
      const ok = await confirm({
        variant: "warning",
        title: "ยังไม่ได้บันทึกหมวดหมู่",
        description:
          "มีการแก้ไขข้อมูลหมวดหมู่ค้างอยู่ ต้องการปิดหน้าต่างโดยไม่บันทึกใช่หรือไม่?",
        confirmLabel: "ปิดโดยไม่บันทึก",
        cancelLabel: "แก้ไขต่อ",
      });
      if (!ok) return;
    }
    setModal(null);
    setInitialModalSnapshot(null);
    setStaleBuildingIds([]);
  };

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
    const nextModal: QuickMenuFormState = {
      id: null,
      label: "",
      label_en: "",
      icon: "Building2",
      icon_color: "#0F766E",
      building_ids: [],
      sort_order: maxOrder + 1,
      is_active: true,
    };
    setBuildingSearch("");
    setStaleBuildingIds([]);
    setModal(nextModal);
    setInitialModalSnapshot(JSON.stringify(nextModal));
  };

  const openEditModal = (item: QuickMenuButton) => {
    setBuildingSearch("");
    const { validIds, staleIds } = partitionQuickMenuBuildingIds(
      item.building_ids,
      buildingById
    );
    const nextModal: QuickMenuFormState = {
      id: item.id,
      label: item.label || "",
      label_en: item.label_en || "",
      icon: item.icon || "Building2",
      icon_color: item.icon_color || "#0F766E",
      building_ids: validIds,
      sort_order: item.sort_order ?? 0,
      is_active: item.is_active !== false,
    };
    setStaleBuildingIds(isLoadingBuildings ? [] : staleIds);
    setModal(nextModal);
    setInitialModalSnapshot(JSON.stringify(nextModal));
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
      showToast("error", "กรุณากรอกชื่อหมวดหมู่ภาษาไทย");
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
        const res = await api.post<QuickMenuButton>(
          "/api/admin/quick-menus",
          payload
        );
        if (res.data) {
          onQuickMenusChange?.((prev) => [...prev, res.data]);
        }
        showToast("success", `เพิ่มหมวดหมู่ "${trimmedLabel}" เรียบร้อยแล้ว`);
      } else {
        const editingId = modal.id;
        const res = await api.put<QuickMenuButton>(
          `/api/admin/quick-menus/${editingId}`,
          payload
        );
        if (res.data) {
          onQuickMenusChange?.((prev) =>
            prev.map((m) => (m.id === editingId ? res.data : m))
          );
        }
        showToast("success", `บันทึกการแก้ไขหมวดหมู่ "${trimmedLabel}" เรียบร้อยแล้ว`);
      }
      setModal(null);
      setInitialModalSnapshot(null);
      setStaleBuildingIds([]);
      await onReload();
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถบันทึกหมวดหมู่ได้")
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (item: QuickMenuButton) => {
    setBusyId(item.id);
    try {
      const res = await api.put<QuickMenuButton>(
        `/api/admin/quick-menus/${item.id}`,
        {
          label: item.label,
          label_en: item.label_en || "",
          icon: item.icon || "Building2",
          icon_color: item.icon_color || "#0F766E",
          building_ids: Array.isArray(item.building_ids)
            ? item.building_ids
            : [],
          sort_order: item.sort_order,
          is_active: !item.is_active,
        }
      );
      if (res.data) {
        onQuickMenusChange?.((prev) =>
          prev.map((m) => (m.id === item.id ? res.data : m))
        );
      }
      showToast(
        "success",
        !item.is_active
          ? `เปิดแสดงหมวดหมู่ "${item.label}" บนหน้าแผนที่ผู้ใช้แล้ว`
          : `ซ่อนหมวดหมู่ "${item.label}" จากหน้าแผนที่ผู้ใช้แล้ว (ยังใช้กรองในแอดมินได้)`
      );
      await onReload();
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถเปลี่ยนสถานะการแสดงหมวดหมู่ได้")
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
      const [currentRes, neighborRes] = await Promise.all([
        api.put<QuickMenuButton>(`/api/admin/quick-menus/${current.id}`, {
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
        api.put<QuickMenuButton>(`/api/admin/quick-menus/${neighbor.id}`, {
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
      onQuickMenusChange?.((prev) =>
        prev.map((m) => {
          if (m.id === current.id && currentRes.data) return currentRes.data;
          if (m.id === neighbor.id && neighborRes.data) return neighborRes.data;
          return m;
        })
      );
      await onReload();
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถสลับลำดับหมวดหมู่ได้")
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: QuickMenuButton) => {
    const confirmed = await confirm({
      title: `ลบหมวดหมู่ "${item.label}"?`,
      description:
        "หมวดหมู่นี้จะหายไปจากแถบกรองในหน้าจัดการตึกและหน้าแผนที่ผู้ใช้ทันที (ข้อมูลอาคารและแผนกจะไม่ถูกลบ)",
      confirmLabel: "ลบหมวดหมู่นี้",
      cancelLabel: "ยกเลิก",
      variant: "danger",
    });
    if (!confirmed) return;

    setBusyId(item.id);
    try {
      await api.delete(`/api/admin/quick-menus/${item.id}`);
      onQuickMenusChange?.((prev) => prev.filter((m) => m.id !== item.id));
      showToast("success", `ลบหมวดหมู่ "${item.label}" เรียบร้อยแล้ว`);
      await onReload();
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถลบหมวดหมู่ได้"));
    } finally {
      setBusyId(null);
    }
  };

  const ModalPreviewIcon = modal ? getQuickMenuIcon(modal.icon) : Building2;

  return (
    <section className="space-y-4 lg:flex-1 lg:min-h-0 lg:overflow-y-auto pb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
        <div className="space-y-0.5 min-w-0">
          <h2 className="font-heading text-sm font-bold text-[#0F172A]">
            หมวดหมู่อาคาร (ใช้ร่วมกันทั้งหน้าจัดการตึกและหน้าแผนที่ผู้ใช้)
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            จัดกลุ่มอาคารทั้งหมดในระบบไว้ที่นี่ (1 ตึกอยู่ได้หลายหมวด) ตัวเลขและรายชื่อตึกจะตรงกับแถบกรองในแท็บ
            &ldquo;รายชื่อตึก&rdquo; 100% — และเลือกเปิด/ปิดสวิตช์{" "}
            <strong className="text-slate-800">&ldquo;แสดงบนหน้าแผนที่ผู้ใช้&rdquo;</strong>{" "}
            แยกทีละหมวดได้ตามต้องการ
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="w-full sm:w-auto justify-center min-h-[40px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 shadow-xs"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>เพิ่มหมวดหมู่ใหม่</span>
        </button>
      </div>

      {sortedMenus.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700">
            ยังไม่มีหมวดหมู่ในระบบ
          </p>
          <p className="text-xs text-slate-500">
            กดปุ่ม &ldquo;เพิ่มหมวดหมู่ใหม่&rdquo; เพื่อสร้างหมวดหมู่และเลือกอาคารที่ต้องการจัดกลุ่ม
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {sortedMenus.map((item, idx) => {
            const Icon = getQuickMenuIcon(item.icon);
            const { validIds, staleIds } = partitionQuickMenuBuildingIds(
              item.building_ids,
              buildingById
            );
            const boundBuildings = validIds
              .map((id) => buildingById.get(id))
              .filter((b): b is MapNode => Boolean(b));
            const visibleStaleCount = isLoadingBuildings ? 0 : staleIds.length;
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
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                  {/* Desktop: Far-left vertical sort controls */}
                  <div className="hidden sm:flex flex-col gap-0.5 shrink-0">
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

                  {/* Center / Mobile Top + Middle Content */}
                  <div className="w-full min-w-0 flex-1 space-y-2">
                    {/* Mobile Top Row (Pill + Count on left, Reorder on right) / Desktop Header Row */}
                    <div className="flex items-start justify-between gap-2 sm:items-center">
                      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
                        {/* Live Public Chip Preview */}
                        <span className="h-9 px-3.5 rounded-full bg-white border border-slate-200/90 shadow-xs text-[12.5px] font-semibold text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                          <Icon
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: item.icon_color || "#0F766E" }}
                          />
                          <span>{item.label}</span>
                        </span>

                        {/* Desktop inline EN label */}
                        <span className="hidden sm:inline">
                          {item.label_en ? (
                            <span className="text-xs font-medium text-slate-500">
                              EN: {item.label_en}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">
                              EN: แปลอัตโนมัติ
                            </span>
                          )}
                        </span>

                        <span
                          className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold whitespace-nowrap shrink-0 ${
                            boundBuildings.length > 0
                              ? "bg-teal-50 text-[#0F766E] border-teal-200/70"
                              : "bg-slate-100 text-slate-600 border-slate-200"
                          }`}
                        >
                          เลือกไว้ {boundBuildings.length} ตึก
                        </span>

                        {item.is_active && boundBuildings.length === 0 && (
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                            <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" />
                            <span>แสดงบนแผนที่อยู่แต่ยังไม่ผูกตึก</span>
                          </span>
                        )}

                        {visibleStaleCount > 0 && (
                          <span
                            title={`ไม่พบรหัสอาคารในเวอร์ชันปัจจุบัน: ${staleIds.map((id) => `#${id}`).join(", ")}`}
                            className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" />
                            <span>รหัสเก่าไม่พบ {visibleStaleCount} รายการ</span>
                          </span>
                        )}
                      </div>

                      {/* Mobile-only top-right compact horizontal sort controls */}
                      <div className="flex sm:hidden flex-row items-center gap-1 shrink-0 pt-0.5">
                        <button
                          type="button"
                          onClick={() => handleMoveOrder(idx, -1)}
                          disabled={idx === 0 || isBusy}
                          title="เลื่อนขึ้น"
                          aria-label={`เลื่อนปุ่ม ${item.label} ขึ้น`}
                          className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-35 text-slate-600 flex items-center justify-center cursor-pointer"
                        >
                          <ChevronUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveOrder(idx, 1)}
                          disabled={idx === sortedMenus.length - 1 || isBusy}
                          title="เลื่อนลง"
                          aria-label={`เลื่อนปุ่ม ${item.label} ลง`}
                          className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-35 text-slate-600 flex items-center justify-center cursor-pointer"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Mobile full-width EN label */}
                    <div className="sm:hidden w-full min-w-0">
                      {item.label_en ? (
                        <p className="text-xs font-medium text-slate-500 break-words">
                          EN: {item.label_en}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400 italic">
                          EN: แปลอัตโนมัติ
                        </p>
                      )}
                    </div>

                    {/* Full-width selected buildings / empty state helper */}
                    <div className="w-full min-w-0">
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
                            <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-semibold whitespace-nowrap">
                              +{boundBuildings.length - 6} ตึก
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-amber-700 leading-relaxed inline-flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                          <span>
                            {item.is_active
                              ? "ยังไม่ได้ผูกตึกแต่เปิดแสดงบนหน้าแผนที่ผู้ใช้ — กด \"แก้ไข\" เพื่อเลือกตึก หรือปิดแสดงชั่วคราว"
                              : "ยังไม่ได้เลือกตึก — กด \"แก้ไข\" เพื่อเลือกอาคารที่อยู่ในหมวดหมู่นี้"}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Mobile Bottom Action Bar / Desktop Right Actions */}
                  <div className="grid grid-cols-3 sm:flex sm:items-center gap-2 pt-3 border-t border-slate-100 sm:pt-0 sm:border-t-0 sm:shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleActive(item)}
                      disabled={isBusy}
                      title={
                        item.is_active
                          ? "กำลังแสดงบนหน้าแผนที่ผู้ใช้ (คลิกเพื่อซ่อนจากหน้าผู้ใช้)"
                          : "ซ่อนจากหน้าแผนที่ผู้ใช้ (คลิกเพื่อเปิดแสดงบนหน้าผู้ใช้)"
                      }
                      aria-label={
                        item.is_active
                          ? `ปิดแสดงหมวดหมู่ ${item.label} บนหน้าแผนที่ผู้ใช้`
                          : `เปิดแสดงหมวดหมู่ ${item.label} บนหน้าแผนที่ผู้ใช้`
                      }
                      className={`h-9 px-2.5 sm:px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                        item.is_active
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                          : "bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200"
                      }`}
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                      ) : item.is_active ? (
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {item.is_active ? "แสดงบนแผนที่" : "เฉพาะแอดมิน"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      disabled={isBusy}
                      className="h-9 px-2.5 sm:px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      <span>แก้ไข</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      disabled={isBusy}
                      className="h-9 px-2.5 sm:px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[#BE123C] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>ลบ</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* ==================== ADD / EDIT CATEGORY MODAL ==================== */}
      {modal && (
        <div
          className="fixed inset-0 z-[800] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={
            modal.id === null ? "เพิ่มหมวดหมู่ใหม่" : "แก้ไขหมวดหมู่"
          }
        >
          <div className="w-full max-w-2xl max-h-[90dvh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/80 shrink-0">
              <div className="min-w-0">
                <h3 className="font-heading text-base font-bold text-[#0F172A]">
                  {modal.id === null ? "เพิ่มหมวดหมู่ใหม่" : "แก้ไขหมวดหมู่"}
                </h3>
                <p className="text-xs text-slate-500">
                  ตั้งชื่อหมวดหมู่ เลือกไอคอน/สี และเลือกอาคารในหมวดนี้ (ซิงก์ตรงกับแท็บรายชื่อตึกและหน้าแผนที่ผู้ใช้)
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCloseModal()}
                className="w-9 h-9 rounded-xl hover:bg-slate-200/70 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-5">
                {/* Live Preview */}
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
                  <span className="text-xs font-bold text-slate-600">
                    ตัวอย่างป้ายหมวดหมู่:
                  </span>
                  <span className="h-9 px-3.5 rounded-full bg-white border border-black/[0.08] shadow-sm text-[12.5px] font-semibold text-slate-800 inline-flex items-center gap-1.5">
                    <ModalPreviewIcon
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: modal.icon_color }}
                    />
                    <span>{modal.label.trim() || "ชื่อหมวดหมู่"}</span>
                  </span>
                </div>

                {/* Thai & English Labels */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">
                      ชื่อหมวดหมู่ (ไทย) <span className="text-[#BE123C]">*</span>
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
                      ชื่อหมวดหมู่ (อังกฤษ - ไม่บังคับ)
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
                    เลือกไอคอน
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
                    <div className="flex items-center gap-2 min-w-0">
                      <label
                        aria-label="เลือกสีไอคอนแบบกำหนดเอง"
                        className="relative w-10 h-10 shrink-0 rounded-xl border border-slate-300 shadow-sm cursor-pointer overflow-hidden"
                        style={{
                          backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(
                            modal.icon_color
                          )
                            ? modal.icon_color
                            : "#0F766E",
                        }}
                      >
                        <input
                          type="color"
                          value={
                            /^#[0-9A-Fa-f]{6}$/.test(modal.icon_color)
                              ? modal.icon_color
                              : "#0F766E"
                          }
                          onChange={(e) =>
                            setModal((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    icon_color: e.target.value.toUpperCase(),
                                  }
                                : prev
                            )
                          }
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        />
                      </label>
                      <input
                        type="text"
                        value={modal.icon_color}
                        onChange={(e) =>
                          setModal((prev) =>
                            prev ? { ...prev, icon_color: e.target.value } : prev
                          )
                        }
                        maxLength={7}
                        placeholder="#0F766E"
                        aria-label="รหัสสีไอคอน"
                        className="min-w-0 flex-1 w-24 h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-mono uppercase tabular-nums text-slate-700 focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                  </div>
                </div>

                {/* Multi-Select Buildings */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-slate-700">
                      เลือกตึกในหมวดหมู่นี้ (เลือกไว้{" "}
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

                  {/* Stale Building IDs Warning */}
                  {!isLoadingBuildings && staleBuildingIds.length > 0 && (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[11.5px] text-amber-900 leading-relaxed"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                      <span>
                        พบรหัสอาคารเก่าที่ไม่พบในเวอร์ชันปัจจุบัน{" "}
                        <strong>{staleBuildingIds.length} รายการ</strong> (
                        {staleBuildingIds.map((id) => `#${id}`).join(", ")})
                        และจะถูกนำออกเมื่อบันทึก
                      </span>
                    </div>
                  )}

                  {/* Selected Building Pills or Empty-Selection Notice */}
                  {modal.building_ids.length > 0 ? (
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
                  ) : (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-[11px] text-amber-800 leading-relaxed">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                      <span>
                        หากบันทึกแบบ <strong>0 ตึก</strong> เมื่อกดหมวดหมู่นี้จะไม่แสดงรายการตึก
                        — แนะนำให้เลือกอย่างน้อย 1 ตึก หรือปิดสวิตช์{" "}
                        <strong>&ldquo;แสดงบนหน้าแผนที่ผู้ใช้&rdquo;</strong>{" "}
                        ด้านล่างเพื่อซ่อนจากหน้าแผนที่ผู้ป่วย
                      </span>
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
                      แสดงบนหน้าแผนที่ผู้ใช้
                    </p>
                    <p className="text-[11px] text-slate-500">
                      หากปิดไว้ หมวดหมู่นี้จะยังใช้จัดกลุ่มและกรองในหน้าจัดการตึกได้ แต่จะไม่แสดงเป็นปุ่มลัดบนหน้าแผนที่ผู้ป่วย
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
              <div className="px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] border-t border-slate-200 bg-slate-50/80 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCloseModal()}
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
                    {modal.id === null ? "สร้างหมวดหมู่" : "บันทึกการเปลี่ยนแปลง"}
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
