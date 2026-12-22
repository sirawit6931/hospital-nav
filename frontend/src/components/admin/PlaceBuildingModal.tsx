"use client";

import React, { useMemo, useState } from "react";
import { Building2, Check, Loader2, MapPin, Plus, Search, X } from "lucide-react";
import { api, extractApiError, type Category, type MapNode } from "@/lib/api";

export interface PlaceBuildingModalProps {
  lat: number;
  lng: number;
  versionId: number | null;
  buildings: MapNode[];
  categories: Category[];
  placed3DNodeIds: ReadonlySet<number>;
  onClose: () => void;
  onPlaceExisting: (building: MapNode) => void;
  onCreateAndPlace: (createdBuilding: MapNode) => void;
  showToast: (type: "success" | "error", text: string) => void;
}

export default function PlaceBuildingModal({
  lat,
  lng,
  versionId,
  buildings,
  categories,
  placed3DNodeIds,
  onClose,
  onPlaceExisting,
  onCreateAndPlace,
  showToast,
}: PlaceBuildingModalProps) {
  const [tab, setTab] = useState<"existing" | "new">("existing");
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const unplacedCount = useMemo(
    () => buildings.filter((b) => !placed3DNodeIds.has(b.id)).length,
    [buildings, placed3DNodeIds]
  );

  const filteredBuildings = useMemo(() => {
    const q = query.trim().toLowerCase();
    return buildings
      .filter((b) => {
        if (!q) return true;
        const name = (b.name || "").toLowerCase();
        const nameEn = (b.name_en || "").toLowerCase();
        const kw = (b.keywords || "").toLowerCase();
        return (
          name.includes(q) ||
          nameEn.includes(q) ||
          kw.includes(q) ||
          `#${b.id}`.includes(q)
        );
      })
      .sort((a, b) => {
        const aPlaced = placed3DNodeIds.has(a.id) ? 1 : 0;
        const bPlaced = placed3DNodeIds.has(b.id) ? 1 : 0;
        if (aPlaced !== bPlaced) return aPlaced - bPlaced;
        return (a.name || "").localeCompare(b.name || "", "th");
      });
  }, [buildings, placed3DNodeIds, query]);

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      showToast("error", "กรุณากรอกชื่อตึกก่อนสร้าง");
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
          floor: "",
          building_node_id: 0,
          keywords: "",
          indoor_guide: "",
          image_url: "",
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
        },
        {
          params: versionId ? { version_id: versionId } : undefined,
        }
      );
      onCreateAndPlace(res.data);
    } catch (err) {
      showToast("error", extractApiError(err, "สร้างข้อมูลตึกใหม่ไม่สำเร็จ"));
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1100] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full max-h-[85dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-heading text-sm font-bold text-[#0F172A]">
                วางตึก 3D (ผูกข้อมูลตึก)
              </h2>
              <p className="text-[11px] font-mono text-slate-500 inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-emerald-600" />
                <span>
                  {lat.toFixed(5)}, {lng.toFixed(5)}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2 Quick Tabs */}
        <div className="px-5 pt-3.5 pb-2 shrink-0">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
            <button
              type="button"
              onClick={() => setTab("existing")}
              className={`h-9 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                tab === "existing"
                  ? "bg-white text-emerald-800 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">เลือกจากข้อมูลตึก</span>
              {unplacedCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold leading-none tabular-nums">
                  {unplacedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab("new")}
              className={`h-9 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                tab === "new"
                  ? "bg-white text-emerald-800 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">เพิ่มตึกใหม่</span>
            </button>
          </div>
        </div>

        {/* Tab 1: Select from DB Buildings */}
        {tab === "existing" ? (
          <div className="px-5 pb-4 pt-1 flex flex-col gap-2.5 flex-1 min-h-0">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>เลือกตึกจากฐานข้อมูล (แสดงตึกที่ยังไม่วางก่อน)</span>
              {unplacedCount > 0 && (
                <span className="font-bold text-amber-700">
                  ยังไม่วาง {unplacedCount} ตึก
                </span>
              )}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="พิมพ์ชื่อตึกหรือคำค้นหา..."
                className="w-full h-10 pl-9 pr-8 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-emerald-600"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="ล้างคำค้นหา"
                  className="w-6 h-6 rounded-md hover:bg-slate-200/70 text-slate-400 flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex-1 min-h-[180px] max-h-64 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
              {filteredBuildings.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-xs font-semibold text-slate-500">
                    ไม่พบตึกที่ตรงกับ &ldquo;{query}&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setNewName(query.trim());
                      setTab("new");
                    }}
                    className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>สร้างตึก &ldquo;{query.trim() || "ใหม่"}&rdquo; เลย</span>
                  </button>
                </div>
              ) : (
                filteredBuildings.map((b) => {
                  const isPlaced = placed3DNodeIds.has(b.id);
                  const cat = b.category_id
                    ? categories.find((c) => c.id === b.category_id)
                    : null;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onPlaceExisting(b)}
                      className="w-full px-3 py-2.5 text-left hover:bg-emerald-50/70 flex items-center gap-2.5 transition-colors cursor-pointer"
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-white shadow-xs shrink-0"
                        style={{
                          backgroundColor: cat?.color_hex || "#0F766E",
                        }}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="block text-xs font-bold text-[#0F172A] truncate">
                            {b.name || `อาคาร #${b.id}`}
                          </span>
                          {b.is_active === false && (
                            <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                              ปิดชั่วคราว
                            </span>
                          )}
                        </div>
                        {b.keywords && (
                          <span className="block text-[11px] text-slate-500 truncate">
                            {b.keywords}
                          </span>
                        )}
                      </div>
                      {isPlaced ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-semibold inline-flex items-center gap-1 shrink-0">
                          <Check className="w-3 h-3" />
                          <span>วางแล้ว</span>
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                          ยังไม่วาง
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          /* Tab 2: Quick-Create New Building (Name Only) */
          <form
            onSubmit={handleQuickCreate}
            className="px-5 pb-5 pt-2 space-y-3.5"
          >
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                ชื่อตึก / อาคาร <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                autoFocus
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="เช่น อาคารผู้ป่วยนอก, ตึก 10 ชั้น, อาคารไตเทียม"
                className="w-full h-11 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-[#0F172A] focus:bg-white focus:outline-none focus:border-emerald-600"
              />
            </div>

            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900 leading-relaxed">
              กรอกแค่ชื่อตึกก่อนได้ สามารถไปเพิ่มแผนกและรายละเอียดภายหลังได้ที่เมนู{" "}
              <span className="font-bold">ข้อมูลตึก &amp; แผนก</span>
            </div>

            <div className="pt-1 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isCreating || !newName.trim()}
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isCreating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>สร้างและวางตึก 3D</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
