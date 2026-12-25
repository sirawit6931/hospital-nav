"use client";

import React, { useMemo, useState } from "react";
import {
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Group,
  Lock,
  Search,
  Sparkles,
  Ungroup,
  Unlock,
  X,
} from "lucide-react";

export interface StudioLayerItem {
  id: string;
  name: string;
  kind: "group" | "building" | "custom_building" | "element";
  subLabel: string;
  color: string;
  hidden: boolean;
  groupId?: string;
  memberCount?: number;
  children?: StudioLayerItem[];
}

interface StudioLayersTabProps {
  roadLayers?: React.ReactNode;
  layers: StudioLayerItem[];
  selectedId: string | null;
  selectedGroupId?: string | null;
  multiSelectedIds?: ReadonlySet<string>;
  lockedIds: Set<string>;
  search: string;
  readOnly?: boolean;
  onSearchChange: (q: string) => void;
  onSelect: (
    layer: StudioLayerItem,
    options?: { additive?: boolean }
  ) => void;
  onToggleMultiSelect?: (layer: StudioLayerItem) => void;
  onGroupSelected?: () => void;
  onUngroup?: (groupId: string) => void;
  onClearMultiSelect?: () => void;
  onToggleHidden: (layer: StudioLayerItem) => void;
  onToggleLock: (id: string) => void;
}

const StudioLayersTab = React.memo(function StudioLayersTab({
  roadLayers,
  layers,
  selectedId,
  selectedGroupId = null,
  multiSelectedIds,
  lockedIds,
  search,
  readOnly = false,
  onSearchChange,
  onSelect,
  onToggleMultiSelect,
  onGroupSelected,
  onUngroup,
  onClearMultiSelect,
  onToggleHidden,
  onToggleLock,
}: StudioLayersTabProps) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    {}
  );

  const toggleExpand = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return layers;
    return layers
      .map((item) => {
        const selfMatches =
          item.name.toLowerCase().includes(q) ||
          item.subLabel.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q);
        if (item.kind === "group" && item.children) {
          const matchedChildren = item.children.filter(
            (c) =>
              c.name.toLowerCase().includes(q) ||
              c.subLabel.toLowerCase().includes(q) ||
              c.id.toLowerCase().includes(q)
          );
          if (selfMatches) return item;
          if (matchedChildren.length > 0) {
            return { ...item, children: matchedChildren };
          }
          return null;
        }
        return selfMatches ? item : null;
      })
      .filter((x): x is StudioLayerItem => x !== null);
  }, [layers, search]);

  const multiCount = multiSelectedIds?.size ?? 0;

  const renderCheckbox = (layer: StudioLayerItem, isChecked: boolean) => {
    if (readOnly || !onToggleMultiSelect) return null;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleMultiSelect(layer);
        }}
        title={isChecked ? "ยกเลิกเลือกชิ้นนี้" : "เลือกเพิ่มเพื่อรวมกลุ่ม"}
        aria-label={isChecked ? "ยกเลิกเลือกชิ้นนี้" : "เลือกเพิ่มเพื่อรวมกลุ่ม"}
        aria-pressed={isChecked}
        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
          isChecked
            ? "bg-[#0F766E] border-[#0F766E] text-white"
            : "bg-white border-slate-300 hover:border-[#0F766E]"
        }`}
      >
        {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
      </button>
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="ค้นหาเลเยอร์ตึก / กลุ่ม / องค์ประกอบ..."
          className="w-full h-8 pl-8 pr-7 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white focus:border-[#0F766E] text-xs text-slate-800 focus:outline-none"
        />
        {search && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded hover:bg-slate-200 text-slate-400 flex items-center justify-center cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {!readOnly && multiCount >= 1 && (
        <div className="rounded-xl border border-teal-200 bg-teal-50/90 px-2.5 py-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-[#0F766E] truncate">
            เลือกอยู่ {multiCount} รายการ
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {multiCount >= 2 && onGroupSelected && (
              <button
                type="button"
                onClick={onGroupSelected}
                title="รวมรายการที่เลือกเป็นกลุ่มเดียว (Ctrl+G)"
                className="h-7 px-2.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Group className="w-3 h-3 shrink-0" />
                <span>รวมกลุ่ม (Ctrl+G)</span>
              </button>
            )}
            {onClearMultiSelect && (
              <button
                type="button"
                onClick={onClearMultiSelect}
                title="ล้างการเลือกหลายรายการ"
                aria-label="ล้างการเลือกหลายรายการ"
                className="w-7 h-7 rounded-lg border border-teal-200 bg-white hover:bg-teal-100 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {roadLayers}
      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 px-0.5">
        <span>ทั้งหมด {filtered.length} รายการ</span>
        <span>ล็อกไว้ {lockedIds.size}</span>
      </div>

      {!readOnly && (
        <p className="text-[10px] text-slate-400 px-0.5 leading-snug">
          ติ๊กถูกหรือกด Shift/Ctrl + คลิกหลายชิ้นเพื่อรวมกลุ่ม (Ctrl+G) · คลิกชิ้นย่อยในกลุ่มเพื่อแก้เฉพาะชั้น
        </p>
      )}

      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            ไม่พบเลเยอร์ที่ตรงกับคำค้นหา
          </div>
        ) : (
          filtered.map((layer) => {
            const isGroup = layer.kind === "group";
            const isGroupSelected = isGroup && selectedGroupId === layer.id;
            const isSelected = isGroup
              ? isGroupSelected
              : selectedId === layer.id;
            const isMultiChecked = Boolean(multiSelectedIds?.has(layer.id));
            const isLocked = lockedIds.has(layer.id);
            const hasSearch = search.trim().length > 0;
            const isExpanded =
              isGroup &&
              (hasSearch ||
                expandedGroups[layer.id] ||
                isGroupSelected ||
                Boolean(
                  layer.children?.some((child) => child.id === selectedId)
                ));

            return (
              <div key={layer.id}>
                <div
                  className={`flex items-center gap-1.5 px-2.5 py-2 transition-colors ${
                    isSelected || isMultiChecked
                      ? "bg-teal-50/90"
                      : layer.hidden
                        ? "bg-slate-50/80 opacity-65"
                        : "hover:bg-slate-50"
                  }`}
                >
                  {renderCheckbox(layer, isMultiChecked)}

                  {isGroup && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleExpand(layer.id);
                      }}
                      title={isExpanded ? "ย่อรายการในกลุ่ม" : "ขยายรายการในกลุ่ม"}
                      aria-label={isExpanded ? "ย่อรายการในกลุ่ม" : "ขยายรายการในกลุ่ม"}
                      className="w-5 h-5 rounded hover:bg-slate-200/70 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) =>
                      onSelect(layer, {
                        additive: Boolean(e.shiftKey || e.ctrlKey || e.metaKey),
                      })
                    }
                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    {isGroup ? (
                      <span className="w-5 h-5 rounded-md bg-teal-100 text-[#0F766E] flex items-center justify-center shrink-0">
                        <Group className="w-3 h-3" />
                      </span>
                    ) : (
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0 border border-black/15"
                        style={{ backgroundColor: layer.color || "#64748B" }}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs font-bold truncate ${
                          isSelected || isMultiChecked
                            ? "text-[#0F766E]"
                            : layer.hidden
                              ? "text-slate-400 line-through"
                              : "text-slate-800"
                        }`}
                      >
                        {layer.name}
                      </p>
                      <p className="text-[10px] text-slate-500 truncate inline-flex items-center gap-1">
                        {isGroup ? (
                          <Group className="w-2.5 h-2.5 shrink-0 text-[#0F766E]" />
                        ) : layer.kind === "element" ? (
                          <Sparkles className="w-2.5 h-2.5 shrink-0" />
                        ) : (
                          <Box className="w-2.5 h-2.5 shrink-0" />
                        )}
                        <span>{layer.subLabel}</span>
                      </p>
                    </div>
                  </button>

                  {isGroup && !readOnly && onUngroup && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUngroup(layer.id);
                      }}
                      title="แยกกลุ่ม (Ctrl+Shift+G)"
                      aria-label="แยกกลุ่ม"
                      className="w-7 h-7 rounded-lg text-slate-400 hover:bg-amber-50 hover:text-amber-700 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    >
                      <Ungroup className="w-3.5 h-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onToggleHidden(layer)}
                    title={layer.hidden ? "แสดงเลเยอร์นี้" : "ซ่อนเลเยอร์นี้"}
                    aria-label={layer.hidden ? "แสดงเลเยอร์นี้" : "ซ่อนเลเยอร์นี้"}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      layer.hidden
                        ? "bg-slate-200/80 text-slate-500 hover:bg-slate-300"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                    }`}
                  >
                    {layer.hidden ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleLock(layer.id)}
                    title={
                      isLocked
                        ? "ปลดล็อก (ให้ลากและแก้ไขได้)"
                        : "ล็อกกันเผลอลาก / กันลบ"
                    }
                    aria-label={isLocked ? "ปลดล็อก" : "ล็อก"}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      isLocked
                        ? "bg-amber-100 text-amber-800 hover:bg-amber-200"
                        : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    }`}
                  >
                    {isLocked ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {/* Expandable Group Children for direct Child Drill-Down editing */}
                {isGroup && isExpanded && layer.children && layer.children.length > 0 && (
                  <div className="bg-slate-50/70 border-t border-slate-100 divide-y divide-slate-100/80">
                    {layer.children.map((child) => {
                      const isChildSelected = selectedId === child.id;
                      const isChildLocked =
                        lockedIds.has(child.id) || lockedIds.has(layer.id);
                      return (
                        <div
                          key={child.id}
                          className={`flex items-center gap-1.5 pl-8 pr-2.5 py-1.5 transition-colors ${
                            isChildSelected
                              ? "bg-sky-50/90"
                              : child.hidden
                                ? "opacity-60"
                                : "hover:bg-white/80"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelect(child)}
                            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0 border border-black/15"
                              style={{ backgroundColor: child.color || "#64748B" }}
                            />
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-[11px] font-semibold truncate ${
                                  isChildSelected
                                    ? "text-sky-700"
                                    : "text-slate-700"
                                }`}
                              >
                                {child.name}
                              </p>
                              <p className="text-[10px] text-slate-400 truncate">
                                {child.subLabel}
                              </p>
                            </div>
                          </button>
                          {isChildLocked && (
                            <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
});

export default StudioLayersTab;
