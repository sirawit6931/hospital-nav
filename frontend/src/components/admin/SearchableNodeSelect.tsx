"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Building2,
  Check,
  ChevronDown,
  DoorOpen,
  Search,
  X,
} from "lucide-react";
import type { MapNode } from "@/lib/api";
import { getNodeTypeLabel } from "@/utils/adminHelpers";

type NodeTypeFilter = "all" | "building" | "entrance";

export interface SearchableNodeSelectProps {
  nodes: MapNode[];
  value: string;
  onChange: (nodeId: string) => void;
  disabled?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  id?: string;
  ariaLabel?: string;
}

function normalizeSearchText(value?: string | null): string {
  return (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function getNodeDisplayName(node: MapNode): string {
  const trimmed = (node.name || "").trim();
  if (trimmed) return trimmed;
  return node.is_building ? `อาคาร #${node.id}` : `(${getNodeTypeLabel(node)})`;
}

export default function SearchableNodeSelect({
  nodes,
  value,
  onChange,
  disabled = false,
  placeholder = "เลือกอาคารหรือจุดทางเข้า",
  searchPlaceholder = "ค้นหาชื่ออาคาร จุดทางเข้า หรือรหัส...",
  id,
  ariaLabel = "เลือกอาคารหรือจุดทางเข้า",
}: SearchableNodeSelectProps) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<NodeTypeFilter>("all");
  const [highlightIndex, setHighlightIndex] = useState(0);

  const selectedNode = useMemo(
    () => nodes.find((n) => String(n.id) === value) ?? null,
    [nodes, value]
  );

  const typeCounts = useMemo(() => {
    let buildings = 0;
    let entrances = 0;
    for (const node of nodes) {
      if (node.is_building) {
        buildings += 1;
      } else {
        entrances += 1;
      }
    }
    return {
      all: nodes.length,
      building: buildings,
      entrance: entrances,
    };
  }, [nodes]);

  const hasMultipleTypes = typeCounts.building > 0 && typeCounts.entrance > 0;

  const preparedNodes = useMemo(
    () =>
      nodes.map((node) => {
        const displayName = getNodeDisplayName(node);
        const typeLabel = getNodeTypeLabel(node);
        const searchableText = normalizeSearchText(
          [
            displayName,
            node.name_en,
            node.keywords,
            node.keywords_en,
            node.node_type,
            typeLabel,
            node.is_building
              ? "building ตึก"
              : "entrance waypoint junction elevator stairs ทางเข้า จุดแยก ทางแยก ลิฟต์ บันได ทางเดิน",
          ]
            .filter(Boolean)
            .join(" ")
        );
        return {
          node,
          displayName,
          typeLabel,
          searchableText,
          idStr: String(node.id),
          hashIdStr: `#${node.id}`,
        };
      }),
    [nodes]
  );

  const filteredNodes = useMemo(() => {
    const normalizedQuery = normalizeSearchText(query);
    const compactQuery = normalizedQuery.replace(/\s+/g, "");
    const numericQuery = compactQuery.startsWith("#")
      ? compactQuery.slice(1)
      : compactQuery;

    return preparedNodes.filter((item) => {
      if (typeFilter === "building" && !item.node.is_building) return false;
      if (typeFilter === "entrance" && item.node.is_building) return false;

      if (!normalizedQuery) return true;

      if (item.searchableText.includes(normalizedQuery)) return true;
      if (item.hashIdStr.includes(compactQuery)) return true;
      if (numericQuery && item.idStr.includes(numericQuery)) return true;

      return false;
    });
  }, [preparedNodes, query, typeFilter]);

  // Close popover when clicking outside
  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
        setQuery("");
        setTypeFilter("all");
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  // Auto-focus search input when opening
  useEffect(() => {
    if (!open) return;
    const frameId = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [open]);

  // Sync highlighted option when list changes
  useEffect(() => {
    if (!open) return;
    if (!query.trim() && typeFilter === "all") {
      const activeIdx = filteredNodes.findIndex((item) => item.idStr === value);
      setHighlightIndex(activeIdx >= 0 ? activeIdx : 0);
    } else {
      setHighlightIndex(0);
    }
  }, [open, query, typeFilter, filteredNodes, value]);

  // Keep highlighted option visible while navigating with arrow keys
  useEffect(() => {
    if (!open) return;
    const el = optionRefs.current[highlightIndex];
    if (el) {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, highlightIndex]);

  const closePopover = (restoreTriggerFocus = false) => {
    setOpen(false);
    setQuery("");
    setTypeFilter("all");
    if (restoreTriggerFocus) {
      window.requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  };

  const handleSelect = (nodeId: string) => {
    onChange(nodeId);
    closePopover(true);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen((prev) => !prev);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      closePopover(false);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closePopover(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filteredNodes.length > 0 ? (prev + 1) % filteredNodes.length : 0
      );
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filteredNodes.length > 0
          ? (prev - 1 + filteredNodes.length) % filteredNodes.length
          : 0
      );
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const target = filteredNodes[highlightIndex];
      if (target) {
        handleSelect(target.idStr);
      }
    }
  };

  const activeOptionId =
    open && filteredNodes[highlightIndex]
      ? `${listboxId}-opt-${filteredNodes[highlightIndex].idStr}`
      : undefined;

  return (
    <div ref={containerRef} className="relative w-full">
      {/* Combobox Trigger Button */}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => {
            if (prev) {
              setQuery("");
              setTypeFilter("all");
            }
            return !prev;
          });
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border bg-white text-left flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
          open
            ? "border-[#0F766E] ring-2 ring-[#0F766E]/15"
            : "border-slate-200 hover:border-slate-300 focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15"
        }`}
      >
        {selectedNode ? (
          <>
            <span
              className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                selectedNode.is_building
                  ? "bg-teal-50 text-[#0F766E]"
                  : "bg-sky-50 text-sky-700"
              }`}
            >
              {selectedNode.is_building ? (
                <Building2 className="w-3.5 h-3.5" />
              ) : (
                <DoorOpen className="w-3.5 h-3.5" />
              )}
            </span>

            <div className="flex-1 min-w-0 flex items-center gap-1.5">
              <span className="text-xs font-medium text-slate-900 truncate">
                {getNodeDisplayName(selectedNode)}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono font-medium text-slate-500 tabular-nums shrink-0">
                #{selectedNode.id}
              </span>
              <span
                className={`hidden sm:inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                  selectedNode.is_building
                    ? "bg-teal-50 text-teal-700"
                    : "bg-sky-50 text-sky-700"
                }`}
              >
                {getNodeTypeLabel(selectedNode)}
              </span>
            </div>
          </>
        ) : (
          <span className="flex-1 min-w-0 text-xs text-slate-400 truncate">
            {placeholder}
          </span>
        )}

        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
            open ? "rotate-180 text-[#0F766E]" : ""
          }`}
        />
      </button>

      {/* Searchable Popover */}
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
          {/* Search Input Bar */}
          <div className="p-2 border-b border-slate-100 bg-slate-50/70 space-y-2">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                aria-autocomplete="list"
                aria-controls={listboxId}
                aria-activedescendant={activeOptionId}
                className="w-full h-8 pl-8 pr-7 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15 transition-all"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    searchInputRef.current?.focus();
                  }}
                  aria-label="ล้างคำค้นหา"
                  className="absolute right-1.5 w-5 h-5 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Quick Type Filter Pills */}
            {hasMultipleTypes && (
              <div
                role="group"
                aria-label="กรองประเภทจุดเริ่มต้น"
                className="flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-1 flex-wrap">
                  {(
                    [
                      { id: "all", label: "ทั้งหมด", count: typeCounts.all },
                      {
                        id: "building",
                        label: "อาคาร",
                        count: typeCounts.building,
                      },
                      {
                        id: "entrance",
                        label: "จุดทางเข้า / ทางแยก",
                        count: typeCounts.entrance,
                      },
                    ] as const
                  ).map((pill) => {
                    const active = typeFilter === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => {
                          setTypeFilter(pill.id);
                          searchInputRef.current?.focus();
                        }}
                        className={`h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                          active
                            ? "bg-[#0F766E] text-white"
                            : "bg-white border border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900"
                        }`}
                      >
                        <span>{pill.label}</span>
                        <span
                          className={`text-[10px] tabular-nums ${
                            active ? "text-teal-100" : "text-slate-400"
                          }`}
                        >
                          {pill.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <span className="text-[10.5px] text-slate-400 tabular-nums shrink-0">
                  {filteredNodes.length} รายการ
                </span>
              </div>
            )}
          </div>

          {/* Options List */}
          <div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            className="max-h-64 overflow-y-auto divide-y divide-slate-100"
          >
            {filteredNodes.length === 0 ? (
              <div className="px-4 py-7 text-center space-y-2">
                <p className="text-xs font-medium text-slate-600">
                  ไม่พบอาคารหรือจุดทางเข้าที่ค้นหา
                </p>
                {(query.trim() || typeFilter !== "all") && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setTypeFilter("all");
                      searchInputRef.current?.focus();
                    }}
                    className="text-[11px] font-medium text-[#0F766E] hover:underline cursor-pointer"
                  >
                    ล้างตัวกรองและแสดงทั้งหมด
                  </button>
                )}
              </div>
            ) : (
              filteredNodes.map((item, idx) => {
                const { node, displayName, typeLabel, idStr } = item;
                const isSelected = idStr === value;
                const isHighlighted = idx === highlightIndex;

                return (
                  <button
                    key={`node-opt-${node.id}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    id={`${listboxId}-opt-${idStr}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightIndex(idx)}
                    onClick={() => handleSelect(idStr)}
                    className={`w-full px-3 py-2 text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-teal-50/80"
                        : isHighlighted
                          ? "bg-slate-50"
                          : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected
                          ? "bg-[#0F766E] text-white"
                          : node.is_building
                            ? "bg-teal-50 text-[#0F766E]"
                            : "bg-sky-50 text-sky-700"
                      }`}
                    >
                      {node.is_building ? (
                        <Building2 className="w-3.5 h-3.5" />
                      ) : (
                        <DoorOpen className="w-3.5 h-3.5" />
                      )}
                    </span>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-xs truncate ${
                            isSelected
                              ? "font-semibold text-teal-950"
                              : "font-medium text-slate-900"
                          }`}
                        >
                          {displayName}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-500 tabular-nums shrink-0">
                          #{node.id}
                        </span>
                      </div>
                      {node.name_en && (
                        <p className="text-[10.5px] text-slate-400 truncate mt-0.5">
                          {node.name_en}
                        </p>
                      )}
                    </div>

                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                        node.is_building
                          ? "bg-teal-50 text-teal-700 border border-teal-100"
                          : "bg-sky-50 text-sky-700 border border-sky-100"
                      }`}
                    >
                      {typeLabel}
                    </span>

                    <span className="w-4 flex items-center justify-center shrink-0">
                      {isSelected && (
                        <Check className="w-4 h-4 text-[#0F766E]" />
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
