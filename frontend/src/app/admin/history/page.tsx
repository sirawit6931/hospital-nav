"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  User,
  X,
} from "lucide-react";
import { api, extractApiError, type AuditLog } from "@/lib/api";
import { canRollbackAuditLog } from "@/utils/adminHelpers";

interface PaginatedAuditLogsResponse {
  items: AuditLog[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

const AUDIT_PAGE_SIZE = 50;
const AUDIT_SCOPED_PAGE_SIZE = 200;
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import { useAdminToast } from "@/components/providers/AdminToastProvider";

type QuickScopeFilter = "all" | "building" | "map3d";

function isMap3DAction(item: AuditLog): boolean {
  const t = (item.action_type || "").toLowerCase();
  const e = (item.entity_type || "").toLowerCase();
  return (
    t.startsWith("edge_") ||
    t.startsWith("map_") ||
    t.startsWith("version_") ||
    t.includes("3d") ||
    t.includes("walkway") ||
    e === "edge" ||
    e === "map_edge" ||
    e === "map_3d" ||
    e === "map_version"
  );
}

function getActionDotClass(item: AuditLog): string {
  const t = (item.action_type || "").toLowerCase();
  if (t === "rollback" || t === "status_change") {
    return "bg-amber-500";
  }
  if (isMap3DAction(item)) {
    return "bg-sky-600";
  }
  return "bg-teal-600";
}

function getDateGroupKeyAndLabel(iso: string): { key: string; label: string } {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return { key: "unknown", label: "ไม่ระบุวันที่" };
  }

  const now = new Date();
  const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;

  if (isSameDay(dt, now)) {
    return { key, label: "วันนี้" };
  }
  if (isSameDay(dt, yesterday)) {
    return { key, label: "เมื่อวาน" };
  }
  const label = dt.toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return { key, label };
}

function formatThaiTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const timeStr = dt.toLocaleTimeString("th-TH", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${timeStr} น.`;
}

export default function AdminHistoryPage() {
  const confirm = useConfirm();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [totalLogs, setTotalLogs] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [scopeFilter, setScopeFilter] = useState<QuickScopeFilter>("all");
  const { showToast } = useAdminToast();

  const fetchLogs = useCallback(
    async (options?: { append?: boolean; offset?: number }) => {
      const append = Boolean(options?.append);
      const nextOffset = options?.offset ?? 0;
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      try {
        const pageSize =
          scopeFilter === "all" ? AUDIT_PAGE_SIZE : AUDIT_SCOPED_PAGE_SIZE;
        const params: Record<string, string> = {
          paginate: "1",
          limit: String(pageSize),
          offset: String(nextOffset),
        };
        if (searchText.trim()) params.q = searchText.trim();
        if (selectedDate) params.date = selectedDate;
        const res = await api.get<PaginatedAuditLogsResponse | AuditLog[]>(
          "/api/admin/audit-logs",
          { params }
        );
        if (Array.isArray(res.data)) {
          setLogs(res.data);
          setTotalLogs(res.data.length);
          setHasMore(false);
        } else {
          const nextItems = Array.isArray(res.data?.items) ? res.data.items : [];
          setLogs((prev) => {
            if (!append) return nextItems;
            const seen = new Set(prev.map((row) => row.id));
            return [...prev, ...nextItems.filter((row) => !seen.has(row.id))];
          });
          setTotalLogs(
            typeof res.data?.total === "number" ? res.data.total : nextItems.length
          );
          setHasMore(Boolean(res.data?.has_more));
        }
      } catch (err) {
        showToast("error", extractApiError(err, "ไม่สามารถโหลดประวัติการแก้ไขได้"));
      } finally {
        if (append) {
          setIsLoadingMore(false);
        } else {
          setIsLoading(false);
        }
      }
    },
    [searchText, selectedDate, scopeFilter, showToast]
  );

  const handleLoadMore = useCallback(() => {
    if (isLoading || isLoadingMore || !hasMore) return;
    void fetchLogs({ append: true, offset: logs.length });
  }, [fetchLogs, hasMore, isLoading, isLoadingMore, logs.length]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchLogs();
    }, 220);
    return () => clearTimeout(timer);
  }, [fetchLogs]);

  const filteredLogs = useMemo(() => {
    if (scopeFilter === "all") return logs;
    if (scopeFilter === "map3d") {
      return logs.filter((item) => isMap3DAction(item));
    }
    return logs.filter((item) => !isMap3DAction(item));
  }, [logs, scopeFilter]);

  const groupedLogs = useMemo(() => {
    const groups: { key: string; label: string; items: AuditLog[] }[] = [];
    const byKey = new Map<
      string,
      { key: string; label: string; items: AuditLog[] }
    >();
    for (const item of filteredLogs) {
      const { key, label } = getDateGroupKeyAndLabel(item.created_at);
      let group = byKey.get(key);
      if (!group) {
        group = { key, label, items: [] };
        byKey.set(key, group);
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }, [filteredLogs]);

  const handleRequestRollback = async (item: AuditLog) => {
    await confirm({
      variant: "danger",
      icon: "alert",
      title: "ยืนยันการย้อนกลับค่าเดิม (Rollback)",
      description: `ต้องการย้อนกลับรายการ "${item.action_label}" ของ "${item.target_title}" กลับไปยังสถานะก่อนหน้าใช่หรือไม่? การเปลี่ยนแปลงล่าสุดของรายการนี้จะถูกแทนที่ด้วยค่าเดิม`,
      confirmLabel: "ยืนยันย้อนกลับ",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        try {
          await api.post(`/api/admin/audit-logs/${item.id}/rollback`);
          showToast("success", "ย้อนกลับค่าเดิมเรียบร้อยแล้ว");
          await fetchLogs();
        } catch (err) {
          showToast("error", extractApiError(err, "ไม่สามารถย้อนกลับค่าเดิมได้"));
          throw err;
        }
      },
    });
  };

  const hasActiveFilters = Boolean(
    searchText.trim() || selectedDate || scopeFilter !== "all"
  );

  return (
    <div className="h-full min-h-0 overflow-y-auto bg-[#F8FAFC] pb-20 md:pb-10">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5">
        {/* Compact Page Header */}
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-semibold text-slate-900 tracking-tight">
              ประวัติการแก้ไข
            </h1>
            <p className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5 flex-wrap">
              <Info size={13} className="text-slate-400 shrink-0" />
              <span>ระบบจัดเก็บประวัติย้อนหลัง 7 วัน เพื่อประสิทธิภาพของระบบ</span>
              {!isLoading && totalLogs > 0 && (
                <span className="text-slate-400 tabular-nums">
                  · แสดง {logs.length} จาก {totalLogs} รายการ
                </span>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void fetchLogs({ append: false, offset: 0 })}
            disabled={isLoading}
            aria-label="รีเฟรชประวัติ"
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              size={13}
              className={`text-slate-500 ${isLoading ? "animate-spin" : ""}`}
            />
            <span>รีเฟรช</span>
          </button>
        </header>

        {/* Single-Row Compact Filter Toolbar */}
        <div className="flex flex-wrap items-center gap-2.5 mt-4 mb-4">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search
              size={14}
              className="text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="ค้นหาชื่อตึก, ผู้แก้ไข หรือรายการ..."
              className="w-full h-9 rounded-lg border border-slate-200 bg-white pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400 transition-colors"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText("")}
                aria-label="ล้างคำค้นหา"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            aria-label="เลือกวันที่"
            className="w-[155px] h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:outline-none focus:border-slate-400 transition-colors"
          />

          <div
            role="tablist"
            aria-label="กรองประเภทประวัติ"
            className="inline-flex items-center h-9 p-0.5 rounded-lg border border-slate-200 bg-slate-100/70"
          >
            {(
              [
                { id: "all", label: "ทั้งหมด" },
                { id: "building", label: "ข้อมูลตึก" },
                { id: "map3d", label: "แผนที่ 3D" },
              ] as const
            ).map((tab) => {
              const active = scopeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setScopeFilter(tab.id)}
                  className={`h-8 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchText("");
                setSelectedDate("");
                setScopeFilter("all");
              }}
              className="h-9 px-2.5 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
            >
              ล้างตัวกรอง
            </button>
          )}

          <span className="text-xs text-slate-400 tabular-nums ml-auto">
            {isLoading
              ? "กำลังโหลด..."
              : scopeFilter !== "all" && hasMore
                ? `กรองพบ ${filteredLogs.length} รายการ (จากที่โหลดแล้ว ${logs.length} / ${totalLogs})`
                : `แสดง ${filteredLogs.length} รายการ`}
          </span>
        </div>

        {/* High-Density Unified Audit Log Surface */}
        <div className="bg-white border border-slate-200/80 rounded-xl overflow-hidden">
          {isLoading ? (
            <div className="divide-y divide-slate-100">
              {[0, 1, 2, 3, 4, 5, 6].map((idx) => (
                <div
                  key={idx}
                  className="px-4 py-3 flex items-center justify-between gap-4"
                >
                  <div className="hidden md:block w-16 h-3 bg-slate-100 rounded animate-pulse shrink-0" />
                  <div className="flex-1 space-y-1.5 min-w-0">
                    <div className="h-3.5 w-60 max-w-full bg-slate-100 rounded animate-pulse" />
                    <div className="h-3 w-80 max-w-full bg-slate-100/70 rounded animate-pulse" />
                  </div>
                  <div className="hidden md:block w-20 h-3 bg-slate-100 rounded animate-pulse shrink-0" />
                  <div className="w-16 h-7 bg-slate-100 rounded-md animate-pulse shrink-0" />
                </div>
              ))}
            </div>
          ) : groupedLogs.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-slate-500 space-y-2">
              <p className="font-medium text-slate-700">
                {scopeFilter !== "all" && hasMore
                  ? `ยังไม่พบรายการที่ตรงกับตัวกรองใน ${logs.length} รายการล่าสุด`
                  : "ไม่พบประวัติการแก้ไขที่ตรงกับเงื่อนไข"}
              </p>
              <p className="text-slate-400">
                {scopeFilter !== "all" && hasMore
                  ? `ยังมีประวัติบนเซิร์ฟเวอร์อีก ${totalLogs - logs.length} รายการ กดปุ่มด้านล่างเพื่อโหลดเพิ่มและกรองต่อ`
                  : "รายการแก้ไขข้อมูลตึก แผนก หมวดหมู่ และแผนที่ 3D จะแสดงที่นี่โดยอัตโนมัติ"}
              </p>
              {scopeFilter !== "all" && hasMore && (
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                  className="mt-1 h-8 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isLoadingMore ? (
                    <Loader2 size={13} className="animate-spin text-teal-700" />
                  ) : (
                    <ChevronDown size={13} className="text-slate-500" />
                  )}
                  <span>
                    {isLoadingMore
                      ? "กำลังโหลดเพิ่มเติม..."
                      : "โหลดเพิ่มเพื่อกรองต่อ"}
                  </span>
                </button>
              )}
            </div>
          ) : (
            groupedLogs.map((group, groupIdx) => (
              <section key={group.key}>
                <div
                  className={`px-4 py-1.5 bg-slate-50/90 border-b border-slate-200/70 ${
                    groupIdx > 0 ? "border-t" : ""
                  } text-[11px] font-semibold text-slate-500 uppercase tracking-wide flex items-center justify-between`}
                >
                  <span>{group.label}</span>
                  <span className="font-normal text-slate-400 tabular-nums normal-case">
                    {group.items.length} รายการ
                  </span>
                </div>

                <div>
                  {group.items.map((item) => {
                    const canRollback = canRollbackAuditLog(item);
                    return (
                      <article
                        key={item.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-50/80 transition-colors border-b border-slate-100 last:border-b-0"
                      >
                        {/* Time Column (Desktop) */}
                        <time
                          dateTime={item.created_at}
                          className="hidden md:block w-16 shrink-0 text-xs font-mono text-slate-400 tabular-nums"
                        >
                          {formatThaiTime(item.created_at)}
                        </time>

                        {/* Primary Details (Tight 2-Line Hierarchy) */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              aria-hidden="true"
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${getActionDotClass(
                                item
                              )}`}
                            />
                            <span className="text-xs font-medium text-slate-600 shrink-0">
                              {item.action_label}
                            </span>
                            <span className="text-[13px] font-semibold text-slate-900 truncate max-w-full">
                              {item.target_title}
                            </span>
                            {item.badge_text && (
                              <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                                {item.badge_text}
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {item.summary}
                          </p>

                          {/* Compact Mobile Metadata Row */}
                          <div className="flex md:hidden items-center gap-2 mt-1 text-[11px] text-slate-400 tabular-nums">
                            <span className="font-mono">
                              {formatThaiTime(item.created_at)}
                            </span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 truncate">
                              <User size={11} className="text-slate-400 shrink-0" />
                              <span className="truncate">{item.actor_name}</span>
                            </span>
                          </div>
                        </div>

                        {/* Actor Column (Desktop) */}
                        <div className="hidden md:flex items-center gap-1.5 w-24 shrink-0 text-xs text-slate-500">
                          <User size={13} className="text-slate-400 shrink-0" />
                          <span className="truncate">{item.actor_name}</span>
                        </div>

                        {/* Rollback Action */}
                        <div className="shrink-0">
                          {canRollback ? (
                            <button
                              type="button"
                              onClick={() => handleRequestRollback(item)}
                              className="h-7 px-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 hover:text-slate-900 text-slate-600 text-xs font-medium flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                            >
                              <RotateCcw size={12} />
                              <span>ย้อนกลับ</span>
                            </button>
                          ) : item.is_rolled_back ? (
                            <span className="text-[11px] text-slate-400 whitespace-nowrap">
                              ย้อนกลับแล้ว
                            </span>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>

        {/* Load More Pagination Bar */}
        {!isLoading && hasMore && (
          <div className="mt-4 flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={isLoadingMore}
              className="h-9 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
            >
              {isLoadingMore ? (
                <Loader2 size={14} className="animate-spin text-teal-700" />
              ) : (
                <ChevronDown size={14} className="text-slate-500" />
              )}
              <span>
                {isLoadingMore ? "กำลังโหลดเพิ่มเติม..." : "โหลดประวัติเพิ่มเติม"}
              </span>
            </button>
            <span className="text-[11px] text-slate-400 tabular-nums">
              แสดงแล้ว {logs.length} จากทั้งหมด {totalLogs} รายการ
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
