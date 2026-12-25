"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Filter,
  Inbox,
  Loader2,
  MessageSquareText,
  RefreshCw,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { extractApiError } from "@/lib/api";
import type { AnalyticsRangeKey } from "@/lib/analytics";
import {
  deleteAdminFeedback,
  fetchAdminFeedback,
  updateAdminFeedback,
  type UserFeedbackItem,
  type UserFeedbackSummary,
} from "@/lib/feedback";
import { useAdminToast } from "@/components/providers/AdminToastProvider";
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import {
  ADMIN_FEEDBACK_CHECKED_EVENT,
  countUnicodeChars,
  FEEDBACK_MAX_ADMIN_NOTE_LENGTH,
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_META,
  formatFeedbackThaiDateTime,
  validateAdminNote,
  type FeedbackStatus,
} from "@/utils/feedbackHelpers";

interface AdminFeedbackSectionProps {
  range: AnalyticsRangeKey;
  refreshSignal: number;
}

const DEFAULT_SUMMARY: UserFeedbackSummary = {
  total: 0,
  new_count: 0,
  in_progress_count: 0,
  resolved_count: 0,
  avg_rating: null,
  rated_count: 0,
};

const PAGE_LIMIT = 50;

const STATUS_BADGE_STYLES: Record<FeedbackStatus, string> = {
  new: "bg-amber-50 text-amber-800 border-amber-200",
  in_progress: "bg-sky-50 text-sky-800 border-sky-200",
  resolved: "bg-emerald-50 text-emerald-800 border-emerald-200",
};

function formatCount(n: number): string {
  return new Intl.NumberFormat("th-TH").format(n);
}

export default function AdminFeedbackSection({
  range,
  refreshSignal,
}: AdminFeedbackSectionProps) {
  const { showToast } = useAdminToast();
  const confirm = useConfirm();

  const [statusFilter, setStatusFilter] = useState<FeedbackStatus | "all">(
    "all"
  );
  const [limit, setLimit] = useState<number>(PAGE_LIMIT);

  const [items, setItems] = useState<UserFeedbackItem[]>([]);
  const [totalFiltered, setTotalFiltered] = useState<number>(0);
  const [summary, setSummary] = useState<UserFeedbackSummary>(DEFAULT_SUMMARY);
  const [loading, setLoading] = useState<boolean>(true);
  const [reloading, setReloading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [busyStatusIds, setBusyStatusIds] = useState<Record<number, boolean>>(
    {}
  );
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState<string>("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState<boolean>(false);

  const loadFeedbacks = useCallback(
    async (options?: { silent?: boolean; nextLimit?: number }) => {
      const silent = options?.silent ?? false;
      const effectiveLimit = options?.nextLimit ?? limit;
      if (silent) {
        setReloading(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await fetchAdminFeedback({
          range,
          status: statusFilter,
          limit: effectiveLimit,
          offset: 0,
        });
        const loadedItems = Array.isArray(res.items) ? res.items : [];
        setItems(loadedItems);
        setTotalFiltered(
          typeof res.total_filtered === "number" ? res.total_filtered : 0
        );
        setSummary(res.summary ?? DEFAULT_SUMMARY);

        const maxNewId = loadedItems.reduce(
          (max, row) => (row.status === "new" && row.id > max ? row.id : max),
          0
        );
        window.dispatchEvent(
          new CustomEvent(ADMIN_FEEDBACK_CHECKED_EVENT, {
            detail: { latestNewId: maxNewId },
          })
        );
      } catch (err) {
        setError(
          extractApiError(
            err,
            "ไม่สามารถโหลดรายการข้อเสนอแนะจากผู้ใช้ได้ กรุณาลองใหม่อีกครั้ง"
          )
        );
      } finally {
        setLoading(false);
        setReloading(false);
      }
    },
    [range, statusFilter, limit]
  );

  useEffect(() => {
    void loadFeedbacks({ silent: false });
  }, [loadFeedbacks, refreshSignal]);

  const handleStatusChange = async (
    item: UserFeedbackItem,
    nextStatus: FeedbackStatus
  ) => {
    if (item.status === nextStatus || busyStatusIds[item.id]) return;

    setBusyStatusIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      await updateAdminFeedback(item.id, { status: nextStatus });
      showToast(
        "success",
        `เปลี่ยนสถานะเป็น "${FEEDBACK_STATUS_META[nextStatus].labelTh}" แล้ว`
      );
      await loadFeedbacks({ silent: true });
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถเปลี่ยนสถานะรายการนี้ได้")
      );
    } finally {
      setBusyStatusIds((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const openNoteEditor = (item: UserFeedbackItem) => {
    setEditingNoteId(item.id);
    setNoteDraft(item.admin_note ?? "");
    setNoteError(null);
  };

  const closeNoteEditor = () => {
    if (savingNote) return;
    setEditingNoteId(null);
    setNoteDraft("");
    setNoteError(null);
  };

  const handleSaveNote = async (item: UserFeedbackItem) => {
    const validationError = validateAdminNote(noteDraft);
    if (validationError) {
      setNoteError(validationError);
      return;
    }

    setSavingNote(true);
    setNoteError(null);
    try {
      const updated = await updateAdminFeedback(item.id, {
        admin_note: noteDraft.trim(),
      });
      setItems((prev) =>
        prev.map((row) => (row.id === updated.id ? updated : row))
      );
      setEditingNoteId(null);
      setNoteDraft("");
      showToast("success", "บันทึกหมายเหตุผู้ดูแลระบบเรียบร้อยแล้ว");
    } catch (err) {
      setNoteError(
        extractApiError(err, "ไม่สามารถบันทึกหมายเหตุได้ กรุณาลองใหม่อีกครั้ง")
      );
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteClick = async (item: UserFeedbackItem) => {
    const preview =
      item.message.length > 80
        ? `${item.message.slice(0, 80)}...`
        : item.message;

    await confirm({
      variant: "danger",
      title: "ยืนยันการลบข้อเสนอแนะ",
      description: `ต้องการลบรายการข้อเสนอแนะ #${item.id} ใช่หรือไม่?\n"${preview}"\n\nการลบนี้ไม่สามารถย้อนคืนได้`,
      confirmLabel: "ลบรายการ",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        try {
          await deleteAdminFeedback(item.id);
          if (editingNoteId === item.id) {
            setEditingNoteId(null);
            setNoteDraft("");
          }
          showToast("success", "ลบรายการข้อเสนอแนะเรียบร้อยแล้ว");
          await loadFeedbacks({ silent: true });
        } catch (err) {
          showToast(
            "error",
            extractApiError(err, "ไม่สามารถลบรายการข้อเสนอแนะได้")
          );
          throw err;
        }
      },
    });
  };

  const hasActiveFilter = statusFilter !== "all";
  const noteCharCount = countUnicodeChars(noteDraft);

  return (
    <section
      aria-label="ข้อเสนอแนะและรายงานจากผู้ใช้"
      className="bg-white border border-slate-200/80 rounded-xl p-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center shrink-0">
            <MessageSquareText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                รายการข้อเสนอแนะและรายงาน
              </h2>
              {summary.new_count > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-200 text-[11px] font-semibold text-amber-800 tabular-nums">
                  รอตรวจสอบ {formatCount(summary.new_count)}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              รับแจ้งปัญหาและข้อเสนอแนะแบบไม่ระบุตัวตน (PDPA-Safe) เชื่อมกับช่วงเวลาที่เลือกด้านบน
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {reloading && (
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              กำลังอัปเดต...
            </span>
          )}
        </div>
      </div>

      {/* Summary Metric Strip (4 balanced cards) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">ทั้งหมด</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
            {formatCount(summary.total)}
          </p>
        </div>

        <div
          className={`rounded-xl border px-3.5 py-2.5 ${
            summary.new_count > 0
              ? "border-amber-200 bg-amber-50/80"
              : "border-slate-200/80 bg-slate-50/70"
          }`}
        >
          <p
            className={`text-[11px] font-medium ${
              summary.new_count > 0 ? "text-amber-800" : "text-slate-500"
            }`}
          >
            รอตรวจสอบ
          </p>
          <p
            className={`text-lg font-bold tabular-nums mt-0.5 ${
              summary.new_count > 0 ? "text-amber-900" : "text-slate-900"
            }`}
          >
            {formatCount(summary.new_count)}
          </p>
        </div>

        <div className="rounded-xl border border-sky-200/70 bg-sky-50/50 px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-sky-800">กำลังดำเนินการ</p>
          <p className="text-lg font-bold text-sky-900 tabular-nums mt-0.5">
            {formatCount(summary.in_progress_count)}
          </p>
        </div>

        <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/50 px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-emerald-800">แก้ไขแล้ว</p>
          <p className="text-lg font-bold text-emerald-900 tabular-nums mt-0.5">
            {formatCount(summary.resolved_count)}
          </p>
        </div>
      </div>

      {/* Quick Filters Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-slate-100">
        {/* Status Filter Pills */}
        <div
          role="group"
          aria-label="กรองตามสถานะข้อเสนอแนะ"
          className="flex flex-wrap items-center gap-1.5"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 mr-1">
            <Filter className="w-3.5 h-3.5" />
            สถานะ:
          </span>
          {(
            [
              { value: "all", label: "ทั้งหมด" },
              ...FEEDBACK_STATUSES.map((s) => ({
                value: s,
                label: FEEDBACK_STATUS_META[s].labelTh,
              })),
            ] as const
          ).map((opt) => {
            const active = statusFilter === opt.value;
            const showAlertDot =
              (opt.value === "new" && summary.new_count > 0) ||
              (opt.value === "in_progress" && summary.in_progress_count > 0);
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setLimit(PAGE_LIMIT);
                  setStatusFilter(opt.value);
                }}
                aria-pressed={active}
                className={`relative h-7 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-[#0F766E] text-white shadow-2xs"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                }`}
              >
                {opt.label}
                {showAlertDot && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white"
                  />
                )}
              </button>
            );
          })}
        </div>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setLimit(PAGE_LIMIT);
              setStatusFilter("all");
            }}
            className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 cursor-pointer"
          >
            ล้างตัวกรอง
          </button>
        )}
      </div>

      {/* Error State */}
      {error && !loading && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2 text-rose-800">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span className="text-xs">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadFeedbacks({ silent: false })}
            className="h-8 px-3 rounded-lg bg-white border border-rose-200 hover:bg-rose-100/60 text-xs font-semibold text-rose-800 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>ลองใหม่</span>
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="space-y-2.5 animate-pulse">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="rounded-xl border border-slate-200/80 p-4 space-y-2.5"
            >
              <div className="flex items-center gap-2">
                <div className="h-5 w-20 bg-slate-200 rounded-md" />
                <div className="h-5 w-8 bg-slate-100 rounded-md" />
              </div>
              <div className="h-4 w-3/4 bg-slate-100 rounded" />
              <div className="h-3 w-40 bg-slate-100 rounded" />
            </div>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && items.length === 0 && (
        <div className="py-10 px-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/40 flex flex-col items-center justify-center text-center gap-2">
          <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 text-slate-400 flex items-center justify-center">
            <Inbox className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-slate-700">
            {hasActiveFilter
              ? "ไม่พบรายการข้อเสนอแนะที่ตรงกับตัวกรอง"
              : "ยังไม่มีข้อเสนอแนะหรือรายงานปัญหาในช่วงเวลานี้"}
          </p>
          <p className="text-xs text-slate-400 max-w-sm">
            {hasActiveFilter
              ? "ลองปรับสถานะ หรือเปลี่ยนช่วงเวลาด้านบนเพื่อดูรายการอื่น"
              : "เมื่อผู้ใช้งานส่งข้อเสนอแนะจากเมนูด้านซ้ายของหน้าแผนที่ รายการจะแสดงที่นี่ทันที"}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setLimit(PAGE_LIMIT);
                setStatusFilter("all");
              }}
              className="mt-1 h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              แสดงรายการทั้งหมดในช่วงเวลานี้
            </button>
          )}
        </div>
      )}

      {/* Feedback Cards List */}
      {!loading && !error && items.length > 0 && (
        <div className="space-y-3">
          {items.map((item) => {
            const statusMeta = FEEDBACK_STATUS_META[item.status];
            const isUpdatingStatus = Boolean(busyStatusIds[item.id]);
            const isEditingThisNote = editingNoteId === item.id;

            return (
              <article
                key={item.id}
                className="rounded-xl border border-slate-200/80 bg-white hover:border-slate-300/90 transition-colors p-4 space-y-3"
              >
                {/* Top Metadata + Actions Row */}
                <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* Status Badge */}
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                        STATUS_BADGE_STYLES[item.status]
                      }`}
                    >
                      {item.status === "resolved" ? (
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                      ) : (
                        <Clock className="w-3 h-3 shrink-0" />
                      )}
                      <span>{statusMeta?.labelTh ?? item.status}</span>
                    </span>

                    {/* Language Tag */}
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-500 uppercase">
                      {item.lang || "th"}
                    </span>
                  </div>

                  {/* Quick Controls: Status Select + Note + Delete Button */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <div className="relative inline-flex items-center">
                      <select
                        aria-label={`เปลี่ยนสถานะรายการ #${item.id}`}
                        disabled={isUpdatingStatus}
                        value={item.status}
                        onChange={(e) =>
                          void handleStatusChange(
                            item,
                            e.target.value as FeedbackStatus
                          )
                        }
                        className="h-8 pl-2.5 pr-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-white disabled:opacity-60 text-xs font-medium text-slate-800 focus:outline-none focus:border-teal-600 cursor-pointer"
                      >
                        {FEEDBACK_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {FEEDBACK_STATUS_META[s].labelTh}
                          </option>
                        ))}
                      </select>
                      {isUpdatingStatus && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600 absolute right-2 pointer-events-none" />
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => openNoteEditor(item)}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <StickyNote className="w-3.5 h-3.5 text-slate-400" />
                      <span>
                        {item.admin_note ? "แก้ไขหมายเหตุ" : "หมายเหตุ"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDeleteClick(item)}
                      aria-label={`ลบข้อเสนอแนะ #${item.id}`}
                      title="ลบรายการนี้"
                      className="h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-slate-400 inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Feedback Message Body */}
                <p className="text-[13px] text-slate-800 leading-relaxed whitespace-pre-wrap break-words">
                  {item.message}
                </p>

                {/* Existing Admin Note Preview */}
                {item.admin_note && !isEditingThisNote && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 flex items-start gap-2 text-xs text-slate-600">
                    <StickyNote className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-700">
                        หมายเหตุผู้ดูแล:{" "}
                      </span>
                      <span className="whitespace-pre-wrap break-words">
                        {item.admin_note}
                      </span>
                    </div>
                  </div>
                )}

                {/* Inline Admin Note Editor */}
                {isEditingThisNote && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`admin-note-input-${item.id}`}
                        className="text-xs font-semibold text-slate-700"
                      >
                        หมายเหตุผู้ดูแลระบบ (บันทึกภายใน)
                      </label>
                      <span
                        className={`text-[11px] tabular-nums ${
                          noteCharCount > FEEDBACK_MAX_ADMIN_NOTE_LENGTH
                            ? "text-rose-600 font-semibold"
                            : "text-slate-400"
                        }`}
                      >
                        {noteCharCount}/{FEEDBACK_MAX_ADMIN_NOTE_LENGTH}
                      </span>
                    </div>
                    <textarea
                      id={`admin-note-input-${item.id}`}
                      rows={2}
                      disabled={savingNote}
                      value={noteDraft}
                      onChange={(e) => {
                        setNoteDraft(e.target.value);
                        if (noteError) setNoteError(null);
                      }}
                      placeholder="เช่น อัปเดตชื่อคลินิกแล้วเมื่อ 24 ธ.ค. หรือส่งต่อทีมแผนที่ 3D"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-teal-600"
                    />
                    {noteError && (
                      <p className="text-[11px] text-rose-600 font-medium">
                        {noteError}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={savingNote}
                        onClick={closeNoteEditor}
                        className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-600 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>ยกเลิก</span>
                      </button>
                      <button
                        type="button"
                        disabled={
                          savingNote ||
                          noteCharCount > FEEDBACK_MAX_ADMIN_NOTE_LENGTH
                        }
                        onClick={() => void handleSaveNote(item)}
                        className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-xs font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        {savingNote ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>บันทึกหมายเหตุ</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Footer Timestamp */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1 border-t border-slate-100">
                  <span className="tabular-nums">
                    ส่งเมื่อ {formatFeedbackThaiDateTime(item.created_at)}
                  </span>
                  <span className="tabular-nums">#{item.id}</span>
                </div>
              </article>
            );
          })}

          {/* Load More Footer */}
          {items.length < totalFiltered && (
            <div className="pt-1 flex justify-center">
              <button
                type="button"
                disabled={reloading}
                onClick={() => setLimit((prev) => Math.min(prev + PAGE_LIMIT, 200))}
                className="h-9 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {reloading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  โหลดเพิ่มเติม ({formatCount(items.length)} /{" "}
                  {formatCount(totalFiltered)})
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
