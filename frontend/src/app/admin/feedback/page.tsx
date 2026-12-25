"use client";

import { useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import type { AnalyticsRangeKey } from "@/lib/analytics";
import AdminFeedbackSection from "@/components/admin/AdminFeedbackSection";

const RANGE_OPTIONS: { value: AnalyticsRangeKey; label: string }[] = [
  { value: "today", label: "วันนี้" },
  { value: "7d", label: "7 วันล่าสุด" },
  { value: "30d", label: "30 วันล่าสุด" },
  { value: "all", label: "ทั้งหมด" },
];

export default function AdminFeedbackPage() {
  const [range, setRange] = useState<AnalyticsRangeKey>("all");
  const [refreshSignal, setRefreshSignal] = useState<number>(0);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50/70">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        {/* Header Bar */}
        <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-bold text-slate-900 tracking-tight">
              ข้อเสนอแนะและรายงานจากผู้ใช้
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
                PDPA-Safe • ไม่เก็บ IP และพิกัด GPS
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Range Filter */}
            <div
              role="group"
              aria-label="เลือกช่วงเวลาข้อเสนอแนะ"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 border border-slate-200/80"
            >
              {RANGE_OPTIONS.map((opt) => {
                const active = range === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setRange(opt.value)}
                    aria-pressed={active}
                    className={`h-8 px-2.5 sm:px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-white text-teal-800 shadow-2xs font-semibold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setRefreshSignal((n) => n + 1)}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
              <span>รีเฟรช</span>
            </button>
          </div>
        </header>

        {/* Feedback Management Section */}
        <AdminFeedbackSection range={range} refreshSignal={refreshSignal} />
      </div>
    </div>
  );
}
