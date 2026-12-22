"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useUnsavedChanges } from "@/components/providers/UnsavedChangesProvider";
import {
  AlertTriangle,
  Box,
  Building2,
  Check,
  ChevronDown,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Unlink,
  X,
} from "lucide-react";
import {
  api,
  extractApiError,
  type Category,
  type MapNode,
} from "@/lib/api";

interface BuildingPicker3DProps {
  buildings: MapNode[];
  categories: Category[];
  placed3DNodeIds: Set<number>;
  linkedNodeId: number | null;
  isBlank?: boolean;
  blockCenter: { lat: number; lng: number };
  versionId?: number | null;
  canSyncFromLive?: boolean;
  isSyncingFromLive?: boolean;
  onSyncFromLive?: () => Promise<void> | void;
  onSelectBuilding: (building: MapNode | null, categoryColor?: string) => void;
  onBuildingCreated: (created: MapNode, categoryColor?: string) => void;
  showToast: (type: "success" | "error", text: string) => void;
}

export default function BuildingPicker3D({
  buildings,
  categories,
  placed3DNodeIds,
  linkedNodeId,
  isBlank = false,
  blockCenter,
  versionId,
  canSyncFromLive = false,
  isSyncingFromLive = false,
  onSyncFromLive,
  onSelectBuilding,
  onBuildingCreated,
  showToast,
}: BuildingPicker3DProps) {
  const router = useRouter();
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newFloorRange, setNewFloorRange] = useState("");
  const [newCategoryId, setNewCategoryId] = useState<number | null>(
    categories[0]?.id ?? null
  );
  const [isCreating, setIsCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const categoryById = useMemo(() => {
    const map = new Map<number, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const linkedBuilding = useMemo(
    () =>
      linkedNodeId
        ? buildings.find((b) => b.id === linkedNodeId) ?? null
        : null,
    [buildings, linkedNodeId]
  );

  const unplacedCount = useMemo(
    () => buildings.filter((b) => !placed3DNodeIds.has(b.id)).length,
    [buildings, placed3DNodeIds]
  );

  // Sort unplaced buildings first so admins immediately see buildings waiting to be placed on 3D
  const filteredBuildings = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = buildings.filter((b) => {
      if (!q) return true;
      const catName = b.category_id
        ? categoryById.get(b.category_id)?.name || ""
        : "";
      const hay = `${b.name} ${b.badge_label || ""} ${catName}`.toLowerCase();
      return hay.includes(q);
    });
    return list.sort((a, b) => {
      const aPlaced = placed3DNodeIds.has(a.id) ? 1 : 0;
      const bPlaced = placed3DNodeIds.has(b.id) ? 1 : 0;
      if (aPlaced !== bPlaced) return aPlaced - bPlaced;
      return a.name.localeCompare(b.name, "th");
    });
  }, [buildings, search, placed3DNodeIds, categoryById]);

  const duplicateNameBuilding = useMemo(() => {
    const trimmed = newName.trim().toLowerCase();
    if (!trimmed) return null;
    return (
      buildings.find((b) => b.name.trim().toLowerCase() === trimmed) ?? null
    );
  }, [buildings, newName]);

  const handleCreateQuickBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      showToast("error", "กรุณากรอกชื่ออาคาร");
      return;
    }
    if (duplicateNameBuilding) {
      showToast(
        "error",
        `มีอาคารชื่อ "${duplicateNameBuilding.name}" (#${duplicateNameBuilding.id}) อยู่ในเวอร์ชันนี้แล้ว กรุณาผูกกับอาคารเดิมแทน`
      );
      return;
    }
    setIsCreating(true);
    try {
      const res = await api.post<MapNode>(
        "/api/admin/nodes",
        {
          name: trimmed,
          is_building: true,
          node_type: "building",
          badge_label: "",
          floor_range: newFloorRange.trim(),
          service_status: "open",
          category_id: newCategoryId,
          keywords: "",
          indoor_guide: "",
          image_url: "",
          image_urls: [],
          lat: Number(blockCenter.lat.toFixed(6)),
          lng: Number(blockCenter.lng.toFixed(6)),
        },
        {
          params: versionId ? { version_id: versionId } : undefined,
        }
      );
      const created = res.data;
      const catColor = created.category_id
        ? categoryById.get(created.category_id)?.color_hex
        : undefined;
      onBuildingCreated(created, catColor);
      setCreateOpen(false);
      setOpen(false);
      setNewName("");
      setNewFloorRange("");
      showToast(
        "success",
        `สร้างตึก "${created.name}" และผูกกับบล็อก 3D เรียบร้อยแล้ว`
      );
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถสร้างข้อมูลตึกใหม่ได้")
      );
    } finally {
      setIsCreating(false);
    }
  };

  const linkedCategory = linkedBuilding?.category_id
    ? categoryById.get(linkedBuilding.category_id)
    : null;

  return (
    <div ref={containerRef} className="space-y-1.5 relative">
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-1 text-[11px] font-bold text-slate-700">
          <Link2 className="w-3.5 h-3.5 text-[#0F766E]" />
          <span>
            {linkedNodeId
              ? "เปลี่ยนไปผูกอาคารอื่น (จากฐานข้อมูล)"
              : "เลือกตึกจากฐานข้อมูล (ข้อมูลตึก)"}
          </span>
        </label>
        {unplacedCount > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
            ยังไม่วาง {unplacedCount} ตึก
          </span>
        )}
      </div>

      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-sky-500 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {linkedCategory ? (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
              style={{ backgroundColor: linkedCategory.color_hex }}
            />
          ) : (
            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
          <span className="text-xs font-semibold text-slate-800 truncate">
            {linkedBuilding
              ? linkedBuilding.name
              : linkedNodeId
                ? `อาคาร #${linkedNodeId}`
                : "ไม่มีข้อมูล (ไม่อิงจากตึก)"}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {linkedNodeId && (
            <span className="text-[10px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded-md">
              เปลี่ยนอาคารที่ผูก
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? "rotate-180" : ""
              }`}
          />
        </div>
      </button>

      {/* Quick Actions Row under trigger */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-3">
          {!linkedNodeId ? (
            <button
              type="button"
              onClick={() => {
                setNewCategoryId(categories[0]?.id ?? null);
                setCreateOpen(true);
                setOpen(false);
              }}
              className="text-[11px] font-bold text-[#0F766E] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>สร้างข้อมูลตึกใหม่</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onSelectBuilding(null);
                setOpen(false);
              }}
              className="text-[11px] font-bold text-slate-600 hover:text-rose-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Unlink className="w-3 h-3" />
              <span>ยกเลิกการผูก</span>
            </button>
          )}

          {canSyncFromLive && onSyncFromLive && (
            <button
              type="button"
              disabled={isSyncingFromLive}
              onClick={() => void onSyncFromLive()}
              className="text-[11px] font-bold text-amber-700 hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3 h-3 ${isSyncingFromLive ? "animate-spin" : ""}`}
              />
              <span>
                {isSyncingFromLive ? "กำลังดึงตึก..." : "ดึงตึกใหม่จาก LIVE"}
              </span>
            </button>
          )}
        </div>

        {linkedBuilding && (
          <Link
            href="/admin"
            onClick={async (e) => {
              e.preventDefault();
              const canLeave = await confirmLeaveIfDirty();
              if (!canLeave) return;
              router.push("/admin");
            }}
            className="text-[11px] font-semibold text-sky-700 hover:underline inline-flex items-center gap-1"
          >
            <span>แก้รายละเอียดตึก</span>
            <ExternalLink className="w-3 h-3" />
          </Link>
        )}
      </div>

      {/* Searchable Dropdown Popover */}
      {open && (
        <div className="absolute left-0 right-0 top-[62px] z-[600] rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 bg-slate-50">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ค้นหาชื่อตึก..."
                autoFocus
                className="w-full h-8 pl-8 pr-7 rounded-lg bg-white border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-sky-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            <button
              type="button"
              onClick={() => {
                onSelectBuilding(null);
                setOpen(false);
              }}
              className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer ${!linkedNodeId ? "bg-slate-100 text-slate-900" : "text-slate-700"
                }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                <Box className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">
                    ไม่มีข้อมูล (ไม่อิงจากตึก)
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    บล็อก 3D อิสระ · พิมพ์ชื่อป้ายเองได้หรือเว้นว่าง
                  </div>
                </div>
              </div>
              {!linkedNodeId && <Check className="w-3.5 h-3.5 text-teal-700 shrink-0" />}
            </button>

            {filteredBuildings.length === 0 ? (
              <div className="px-3 py-4 text-center space-y-2">
                <p className="text-xs text-slate-500">
                  ไม่พบอาคารที่ตรงกับคำค้นหา
                </p>
                {canSyncFromLive && onSyncFromLive && (
                  <button
                    type="button"
                    disabled={isSyncingFromLive}
                    onClick={() => void onSyncFromLive()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-xs font-bold text-[#0F766E] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isSyncingFromLive ? "animate-spin" : ""}`}
                    />
                    <span>
                      {isSyncingFromLive
                        ? "กำลังดึงตึกใหม่จาก LIVE..."
                        : "ดึงตึกใหม่จาก LIVE"}
                    </span>
                  </button>
                )}
              </div>
            ) : (
              filteredBuildings.map((b) => {
                const isSelected = linkedNodeId === b.id;
                const isPlaced = placed3DNodeIds.has(b.id);
                const cat = b.category_id
                  ? categoryById.get(b.category_id)
                  : null;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      onSelectBuilding(b, cat?.color_hex);
                      setOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left flex items-start justify-between gap-2 transition-colors cursor-pointer ${isSelected ? "bg-teal-50" : "hover:bg-slate-50"
                      }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor: cat?.color_hex || "#64748B",
                          }}
                        />
                        <span className="text-xs font-bold text-slate-800 truncate">
                          {b.name}
                        </span>
                        {b.is_active === false && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[9.5px] font-bold shrink-0">
                            ปิดชั่วคราว
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500 pl-3.5">
                        {b.floor_range && <span>ชั้น {b.floor_range}</span>}
                        {cat && <span className="truncate">{cat.name}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold inline-flex items-center gap-0.5 ${isPlaced
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-100 text-amber-800"
                          }`}
                      >
                        <Box className="w-2.5 h-2.5" />
                        <span>{isPlaced ? "วางแล้ว" : "ยังไม่วาง 3D"}</span>
                      </span>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-[#0F766E]" />
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Quick Create Building Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-[950] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="สร้างข้อมูลตึกใหม่ลงฐานข้อมูลกลาง"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#0F766E]" />
                <h3 className="font-heading text-sm font-bold text-[#0F172A]">
                  สร้างข้อมูลตึกใหม่และผูกกับบล็อก 3D
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateQuickBuilding} className="p-4 space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  ชื่ออาคาร <span className="text-[#BE123C]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="เช่น อาคารผู้ป่วยนอกแห่งใหม่"
                  autoFocus
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#0F766E]"
                />
                {duplicateNameBuilding && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-2.5 space-y-2">
                    <div className="flex items-start gap-2 text-xs text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        พบอาคารชื่อ &ldquo;{duplicateNameBuilding.name}&rdquo; (#
                        {duplicateNameBuilding.id}) อยู่ในเวอร์ชันนี้แล้ว
                        เพื่อป้องกันข้อมูลซ้ำสามารถผูกกับอาคารเดิมได้ทันที
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const catColor = duplicateNameBuilding.category_id
                          ? categoryById.get(duplicateNameBuilding.category_id)
                              ?.color_hex
                          : undefined;
                        onSelectBuilding(duplicateNameBuilding, catColor);
                        setCreateOpen(false);
                        setOpen(false);
                        setNewName("");
                        setNewFloorRange("");
                      }}
                      className="w-full h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>
                        ผูกกับอาคารเดิม &ldquo;{duplicateNameBuilding.name}&rdquo; แทน
                      </span>
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">
                    หมวดหมู่ตึก
                  </label>
                  <select
                    value={newCategoryId ? String(newCategoryId) : ""}
                    onChange={(e) =>
                      setNewCategoryId(
                        e.target.value ? Number(e.target.value) : null
                      )
                    }
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white focus:outline-none focus:border-[#0F766E]"
                  >
                    <option value="">-- ไม่ระบุ --</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={String(cat.id)}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">
                    จำนวนชั้น / ช่วงชั้น
                  </label>
                  <input
                    type="text"
                    value={newFloorRange}
                    onChange={(e) => setNewFloorRange(e.target.value)}
                    placeholder="เช่น 1 - 4"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  disabled={isCreating}
                  className="h-9 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isCreating || Boolean(duplicateNameBuilding)}
                  className="h-9 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isCreating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>สร้างและผูกกับบล็อก 3D</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
