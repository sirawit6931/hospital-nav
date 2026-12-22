"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Check,
  ChevronDown,
  MapPin,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type { MapNode } from "@/lib/api";
import { summarizeBuildingCounts } from "@/utils/adminHelpers";

export interface SearchableBuildingSelectProps {
  buildings: MapNode[];
  value: number;
  onChange: (buildingId: number) => void;
  disabled?: boolean;
  referenceLat?: number;
  referenceLng?: number;
  placeholder?: string;
  canSyncFromLive?: boolean;
  isSyncingFromLive?: boolean;
  onSyncFromLive?: () => Promise<void> | void;
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function SearchableBuildingSelect({
  buildings,
  value,
  onChange,
  disabled = false,
  referenceLat,
  referenceLng,
  placeholder = "พิมพ์ชื่ออาคารหรือคำค้นหา...",
  canSyncFromLive = false,
  isSyncingFromLive = false,
  onSyncFromLive,
}: SearchableBuildingSelectProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIndex, setHighlightIndex] = useState(0);

  const selectedBuilding = useMemo(
    () => buildings.find((b) => b.id === value) ?? null,
    [buildings, value]
  );

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const handleOutside = (ev: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(ev.target as Node)
      ) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const enrichedBuildings = useMemo(() => {
    const hasRef =
      typeof referenceLat === "number" &&
      typeof referenceLng === "number" &&
      Number.isFinite(referenceLat) &&
      Number.isFinite(referenceLng);

    const list = buildings.map((b) => ({
      node: b,
      displayName: b.name?.trim() || `อาคาร #${b.id}`,
      distanceM: hasRef
        ? Math.round(haversineMeters(referenceLat, referenceLng, b.lat, b.lng))
        : null,
    }));

    if (hasRef) {
      list.sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity));
    } else {
      list.sort((a, b) => a.displayName.localeCompare(b.displayName, "th"));
    }
    return list;
  }, [buildings, referenceLat, referenceLng]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return enrichedBuildings;
    return enrichedBuildings.filter(({ node, displayName }) => {
      if (displayName.toLowerCase().includes(q)) return true;
      if (node.name_en && node.name_en.toLowerCase().includes(q)) return true;
      if (node.keywords && node.keywords.toLowerCase().includes(q)) return true;
      if (`#${node.id}`.includes(q) || String(node.id) === q) return true;
      return false;
    });
  }, [enrichedBuildings, query]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query, open]);

  const handleSelect = (buildingId: number) => {
    onChange(buildingId);
    setOpen(false);
    setQuery("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery("");
      return;
    }
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
      e.preventDefault();
      setOpen(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filtered.length > 0 ? (prev + 1) % filtered.length : 0
      );
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filtered.length > 0
          ? (prev - 1 + filtered.length) % filtered.length
          : 0
      );
      return;
    }
    if (e.key === "Enter" && open) {
      e.preventDefault();
      const target = filtered[highlightIndex];
      if (target) {
        handleSelect(target.node.id);
      }
    }
  };

  const buildingCounts = useMemo(
    () => summarizeBuildingCounts(buildings),
    [buildings]
  );

  const nearestId = enrichedBuildings[0]?.node.id ?? null;

  return (
    <div ref={containerRef} className="relative w-full">
      {/* Searchable Trigger / Input */}
      <div
        className={`flex items-center gap-2 min-h-[42px] px-3 rounded-xl bg-white border transition-all ${
          open
            ? "border-orange-500 ring-2 ring-orange-500/20"
            : "border-orange-200 hover:border-orange-300"
        } ${disabled ? "opacity-60 pointer-events-none" : ""}`}
        onClick={() => {
          if (disabled) return;
          if (!open) {
            setOpen(true);
            setTimeout(() => inputRef.current?.focus(), 0);
          }
        }}
      >
        <Search className="w-4 h-4 text-orange-500 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          disabled={disabled}
          value={
            open
              ? query
              : selectedBuilding
                ? selectedBuilding.name?.trim() || `อาคาร #${selectedBuilding.id}`
                : ""
          }
          onFocus={() => {
            if (!disabled) setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            open && selectedBuilding
              ? `เลือกอยู่: ${selectedBuilding.name?.trim() || `อาคาร #${selectedBuilding.id}`} (พิมพ์เพื่อเปลี่ยน)`
              : placeholder
          }
          aria-label="ค้นหาและเลือกอาคารปลายทาง"
          aria-expanded={open}
          role="combobox"
          aria-autocomplete="list"
          className="flex-1 min-w-0 bg-transparent text-sm font-semibold text-slate-800 placeholder:font-normal placeholder:text-slate-400 focus:outline-none py-2"
        />
        {open && query ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setQuery("");
              inputRef.current?.focus();
            }}
            aria-label="ล้างคำค้นหา"
            className="w-6 h-6 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <ChevronDown
            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
              open ? "rotate-180 text-orange-500" : ""
            }`}
          />
        )}
      </div>

      {/* Live Suggestions Dropdown */}
      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden"
        >
          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500">
            <span>
              {query.trim()
                ? `พบ ${filtered.length} อาคาร`
                : `อาคารทั้งหมด (${filtered.length})${buildingCounts.inactive > 0 ? ` · ปิดชั่วคราว ${buildingCounts.inactive}` : ""} — เรียงจากใกล้จุดนี้ที่สุด`}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {canSyncFromLive && onSyncFromLive && (
                <button
                  type="button"
                  disabled={isSyncingFromLive}
                  onClick={() => void onSyncFromLive()}
                  className="text-[#0F766E] hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${isSyncingFromLive ? "animate-spin" : ""}`}
                  />
                  <span>ดึงตึกใหม่จาก LIVE</span>
                </button>
              )}
              {value > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelect(0)}
                  className="text-rose-600 hover:underline cursor-pointer"
                >
                  ล้างการเลือก
                </button>
              )}
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <div className="px-4 py-6 text-center space-y-2.5">
                <p className="text-xs font-semibold text-slate-600">
                  ไม่พบอาคารที่ตรงกับ &ldquo;{query}&rdquo;
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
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
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      inputRef.current?.focus();
                    }}
                    className="text-xs font-bold text-orange-600 hover:underline cursor-pointer px-2 py-1"
                  >
                    แสดงอาคารทั้งหมด
                  </button>
                </div>
              </div>
            ) : (
              filtered.map(({ node, displayName, distanceM }, idx) => {
                const isSelected = node.id === value;
                const isHighlighted = idx === highlightIndex;
                const isNearest = !query.trim() && node.id === nearestId;
                return (
                  <button
                    key={node.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightIndex(idx)}
                    onClick={() => handleSelect(node.id)}
                    className={`w-full px-3 py-2.5 text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-orange-50/90"
                        : isHighlighted
                          ? "bg-slate-50"
                          : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected
                          ? "bg-orange-500 text-white"
                          : "bg-teal-50 text-[#0F766E]"
                      }`}
                    >
                      {isSelected ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <Building2 className="w-3.5 h-3.5" />
                      )}
                    </span>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-[#0F172A] truncate">
                          {displayName}
                        </span>
                        {node.is_active === false && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                            ปิดชั่วคราว
                          </span>
                        )}
                        {isNearest && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0">
                            ใกล้สุด
                          </span>
                        )}
                      </div>
                      {node.keywords && (
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {node.keywords}
                        </p>
                      )}
                    </div>

                    {distanceM !== null && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-slate-500 tabular-nums shrink-0">
                        <MapPin className="w-3 h-3 text-slate-400" />
                        <span>~{distanceM} ม.</span>
                      </span>
                    )}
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
