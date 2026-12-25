"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  ImagePlus,
  Info,
  Loader2,
  MapPin,
  Pin,
  Star,
  X,
} from "lucide-react";
import type { MapNode } from "@/lib/api";
import {
  DURATION_PRESET_OPTIONS,
  computeExpiryFromPreset,
  detectMatchingDurationPreset,
  formatThaiAnnouncementScheduleSummary,
  isScheduleRangeInvalid,
  parseLocalDateTimeInput,
  toDateTimeLocalValue,
  type AnnouncementDurationPreset,
} from "@/utils/announcementSchedule";

export const MAX_ANNOUNCEMENT_IMAGES = 5;

export interface AnnouncementFormState {
  id: number | null;
  title: string;
  message: string;
  level: string;
  is_active: boolean;
  images: string[];
  target_building_id: string;
  schedule_mode: "permanent" | "timed";
  starts_at: string;
  expires_at: string;
  active_preset: AnnouncementDurationPreset;
}

export interface AnnouncementSeverityMeta {
  value: "info" | "warning" | "urgent";
  label: string;
  publicLabel: string;
  hint: string;
  dotCls: string;
  overlayDotCls: string;
  barCls: string;
  textCls: string;
  ambientGlow: string;
}

export const ANNOUNCEMENT_SEVERITY_OPTIONS: readonly AnnouncementSeverityMeta[] =
  [
    {
      value: "info",
      label: "ข้อมูลทั่วไป",
      publicLabel: "ข้อมูลทั่วไป",
      hint: "ประชาสัมพันธ์ทั่วไป",
      dotCls: "bg-[#0284C7]",
      overlayDotCls: "bg-sky-400",
      barCls: "bg-[#0284C7]",
      textCls: "text-[#0369A1]",
      ambientGlow:
        "radial-gradient(circle at 0% 0%, rgba(56, 189, 248, 0.14), transparent 60%)",
    },
    {
      value: "warning",
      label: "แจ้งเตือน / ปรับปรุง",
      publicLabel: "แจ้งเตือน",
      hint: "แจ้งย้ายจุดหรือปรับปรุง",
      dotCls: "bg-[#D97706]",
      overlayDotCls: "bg-amber-400",
      barCls: "bg-[#D97706]",
      textCls: "text-[#B45309]",
      ambientGlow:
        "radial-gradient(circle at 0% 0%, rgba(245, 158, 11, 0.14), transparent 60%)",
    },
    {
      value: "urgent",
      label: "ประกาศด่วน",
      publicLabel: "ประกาศด่วน",
      hint: "แจ้งเหตุหรือเปลี่ยนเส้นทางด่วน",
      dotCls: "bg-[#DC2626]",
      overlayDotCls: "bg-red-500",
      barCls: "bg-[#DC2626]",
      textCls: "text-[#B91C1C]",
      ambientGlow:
        "radial-gradient(circle at 0% 0%, rgba(239, 68, 68, 0.16), transparent 60%)",
    },
  ] as const;

export const ANNOUNCEMENT_LEVEL_META: Record<string, AnnouncementSeverityMeta> =
  Object.fromEntries(
    ANNOUNCEMENT_SEVERITY_OPTIONS.map((opt) => [opt.value, opt])
  );

interface AnnouncementEditorModalProps {
  form: AnnouncementFormState;
  buildingNodes: MapNode[];
  isSaving: boolean;
  isUploadingImages: boolean;
  uploadProgressText: string;
  onChange: (
    updater:
      | AnnouncementFormState
      | ((prev: AnnouncementFormState) => AnnouncementFormState)
  ) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onFilesSelected: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSetCoverImage: (idx: number) => void;
  onMoveImage: (idx: number, delta: -1 | 1) => void;
  onRemoveImage: (idx: number) => void;
}

export default function AnnouncementEditorModal({
  form,
  buildingNodes,
  isSaving,
  isUploadingImages,
  uploadProgressText,
  onChange,
  onClose,
  onSubmit,
  onFilesSelected,
  onSetCoverImage,
  onMoveImage,
  onRemoveImage,
}: AnnouncementEditorModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSaving && !isUploadingImages) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSaving, isUploadingImages, onClose]);

  const selectedSeverity =
    ANNOUNCEMENT_LEVEL_META[form.level] || ANNOUNCEMENT_LEVEL_META.info;

  const linkedBuilding = useMemo(
    () =>
      form.target_building_id
        ? buildingNodes.find(
            (b) => String(b.id) === String(form.target_building_id)
          ) ?? null
        : null,
    [buildingNodes, form.target_building_id]
  );

  const scheduleModeForSummary =
    form.schedule_mode === "timed" ? "scheduled" : "always";

  const isRangeInvalid = isScheduleRangeInvalid(
    scheduleModeForSummary,
    form.starts_at,
    form.expires_at
  );

  const scheduleSummary = useMemo(
    () =>
      formatThaiAnnouncementScheduleSummary(
        scheduleModeForSummary,
        form.starts_at,
        form.expires_at,
        form.active_preset
      ),
    [scheduleModeForSummary, form.starts_at, form.expires_at, form.active_preset]
  );

  const handleSelectScheduleMode = (nextMode: "permanent" | "timed") => {
    if (nextMode === "permanent") {
      onChange((prev) => ({
        ...prev,
        schedule_mode: "permanent",
        starts_at: "",
        expires_at: "",
        active_preset: "24h",
      }));
      return;
    }

    onChange((prev) => {
      if (prev.expires_at) {
        const detected = detectMatchingDurationPreset(
          prev.starts_at || null,
          prev.expires_at
        );
        return {
          ...prev,
          schedule_mode: "timed",
          active_preset: detected,
        };
      }

      const baseDate = parseLocalDateTimeInput(prev.starts_at) ?? new Date();
      const target = computeExpiryFromPreset("24h", baseDate);
      return {
        ...prev,
        schedule_mode: "timed",
        expires_at: toDateTimeLocalValue(target),
        active_preset: "24h",
      };
    });
  };

  const handleApplyDurationPreset = (
    preset: Exclude<AnnouncementDurationPreset, "custom">
  ) => {
    onChange((prev) => {
      const baseDate = parseLocalDateTimeInput(prev.starts_at) ?? new Date();
      const target = computeExpiryFromPreset(preset, baseDate);
      return {
        ...prev,
        schedule_mode: "timed",
        expires_at: toDateTimeLocalValue(target),
        active_preset: preset,
      };
    });
  };

  const previewTitle = form.title.trim() || "หัวข้อประกาศโรงพยาบาล";
  const previewMessage = form.message.trim();
  const coverImage = form.images[0] || null;
  const isEditing = Boolean(form.id);

  return (
    <div
      className="fixed inset-0 z-[1100] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving && !isUploadingImages) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="announcement-modal-title"
        className="bg-white rounded-2xl border border-slate-200/80 shadow-2xl w-full md:max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden"
      >
        {/* Sticky Calm Header */}
        <div className="px-6 py-4 border-b border-slate-200/70 bg-white flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="announcement-modal-title"
              className="font-heading text-lg font-semibold text-slate-900 tracking-tight"
            >
              {isEditing ? "แก้ไขประกาศ" : "สร้างประกาศใหม่"}
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              กำหนดเนื้อหา ระดับความสำคัญ และช่วงเวลาแสดงผลบนแผนที่หน้าผู้ใช้
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving || isUploadingImages}
            aria-label="ปิดหน้าต่าง"
            className="w-9 h-9 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 disabled:opacity-50 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body + Sticky Footer */}
        <form
          onSubmit={onSubmit}
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          {/* Responsive 2-Column Desktop / Single-Scroll Mobile Body */}
          <div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden grid grid-cols-1 md:grid-cols-12">
            {/* Left Column: Clean Typographic Form */}
            <div className="md:col-span-7 md:min-h-0 md:overflow-y-auto px-6 py-6 space-y-7">
              {/* Section 1: เนื้อหาประกาศ */}
              <section className="space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  เนื้อหาประกาศ
                </h3>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ann-title-input"
                      className="text-sm font-medium text-slate-700"
                    >
                      หัวข้อประกาศ
                    </label>
                    <span className="text-xs text-slate-400">
                      ไม่บังคับหากแนบรูป
                    </span>
                  </div>
                  <input
                    id="ann-title-input"
                    type="text"
                    value={form.title}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="เช่น แจ้งย้ายแผนกผู้ป่วยนอก, กำหนดการปรับปรุงเส้นทาง..."
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ann-message-input"
                      className="text-sm font-medium text-slate-700"
                    >
                      ข้อความรายละเอียด
                    </label>
                    <span className="text-xs text-slate-400">ไม่บังคับ</span>
                  </div>
                  <textarea
                    id="ann-message-input"
                    rows={3}
                    value={form.message}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, message: e.target.value }))
                    }
                    placeholder="รายละเอียดเพิ่มเติม หรือเว้นว่างหากต้องการแสดงเฉพาะโปสเตอร์รูปภาพ"
                    className="w-full p-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15 transition-all leading-relaxed"
                  />
                </div>

                {/* Image Upload Strip */}
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-700">
                      รูปภาพประกอบ
                    </span>
                    <span className="text-xs font-medium text-slate-500 tabular-nums">
                      {form.images.length}/{MAX_ANNOUNCEMENT_IMAGES} รูป
                    </span>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    onChange={onFilesSelected}
                    className="hidden"
                  />

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={
                        isUploadingImages ||
                        form.images.length >= MAX_ANNOUNCEMENT_IMAGES
                      }
                      onClick={() => fileInputRef.current?.click()}
                      className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 text-sm font-medium text-slate-700 inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      {isUploadingImages ? (
                        <Loader2
                          size={15}
                          className="animate-spin text-[#0F766E]"
                        />
                      ) : (
                        <ImagePlus size={15} className="text-slate-500" />
                      )}
                      <span>
                        {isUploadingImages
                          ? `กำลังอัปโหลด (${uploadProgressText})...`
                          : "เลือกรูปภาพ"}
                      </span>
                    </button>
                    <span className="text-xs text-slate-400">
                      JPG / PNG / WebP · ย่อขนาดอัตโนมัติ (สูงสุด 1400px)
                    </span>
                  </div>

                  {form.images.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5 pt-1">
                      {form.images.map((url, idx) => (
                        <div
                          key={`${url}-${idx}`}
                          className="group relative rounded-xl border border-slate-200 bg-slate-50 overflow-hidden"
                        >
                          <div className="aspect-square w-full overflow-hidden bg-slate-100">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={url}
                              alt={`รูปประกาศ ${idx + 1}`}
                              className="w-full h-full object-cover"
                            />
                          </div>

                          {idx === 0 && (
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-slate-900/80 text-white text-[10px] font-medium leading-none">
                              ภาพปก
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => onRemoveImage(idx)}
                            aria-label={`ลบรูปที่ ${idx + 1}`}
                            title="ลบรูปนี้"
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-lg bg-slate-900/75 hover:bg-rose-600 text-white flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <X size={12} />
                          </button>

                          <div className="flex items-center justify-between border-t border-slate-200/80 bg-white px-1 py-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => onMoveImage(idx, -1)}
                              title="เลื่อนไปซ้าย"
                              aria-label="เลื่อนรูปไปซ้าย"
                              className="w-6 h-6 rounded-md hover:bg-slate-100 disabled:opacity-30 text-slate-600 flex items-center justify-center cursor-pointer disabled:cursor-default"
                            >
                              <ChevronLeft size={13} />
                            </button>

                            {idx > 0 ? (
                              <button
                                type="button"
                                onClick={() => onSetCoverImage(idx)}
                                title="ตั้งเป็นภาพปก"
                                aria-label="ตั้งเป็นภาพปก"
                                className="w-6 h-6 rounded-md hover:bg-slate-100 text-slate-500 hover:text-amber-600 flex items-center justify-center cursor-pointer"
                              >
                                <Star size={12} />
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400 font-medium tabular-nums">
                                #1
                              </span>
                            )}

                            <button
                              type="button"
                              disabled={idx === form.images.length - 1}
                              onClick={() => onMoveImage(idx, 1)}
                              title="เลื่อนไปขวา"
                              aria-label="เลื่อนรูปไปขวา"
                              className="w-6 h-6 rounded-md hover:bg-slate-100 disabled:opacity-30 text-slate-600 flex items-center justify-center cursor-pointer disabled:cursor-default"
                            >
                              <ChevronRight size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* Section 2: การแสดงผลและตำแหน่ง */}
              <section className="pt-6 border-t border-slate-200/70 space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  การแสดงผลและตำแหน่ง
                </h3>

                {/* Severity Segmented Strip */}
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-slate-700">
                    ระดับความสำคัญ
                  </label>
                  <div
                    role="radiogroup"
                    aria-label="ระดับความสำคัญ"
                    className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                  >
                    {ANNOUNCEMENT_SEVERITY_OPTIONS.map((opt) => {
                      const isSelected = form.level === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() =>
                            onChange((prev) => ({ ...prev, level: opt.value }))
                          }
                          className={`h-11 px-3.5 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                            isSelected
                              ? "bg-white border-[#0F766E] ring-2 ring-[#0F766E]/15 text-slate-900 font-semibold shadow-2xs"
                              : "bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900 font-medium"
                          }`}
                        >
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${opt.dotCls}`}
                          />
                          <span className="text-sm truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Linked Building Selector */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ann-building-select"
                      className="text-sm font-medium text-slate-700"
                    >
                      ผูกกับอาคารปลายทาง
                    </label>
                    <span className="text-xs text-slate-400">ไม่บังคับ</span>
                  </div>
                  <select
                    id="ann-building-select"
                    value={form.target_building_id}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        target_building_id: e.target.value,
                      }))
                    }
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15 transition-all"
                  >
                    <option value="">-- ไม่ผูกอาคาร --</option>
                    {buildingNodes.map((b) => (
                      <option key={`ann-bldg-${b.id}`} value={String(b.id)}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-slate-500">
                    ผู้ป่วยสามารถกดปุ่มจากประกาศเพื่อพาไปยังตำแหน่งอาคารบนแผนที่ 3 มิติได้ทันที
                  </p>
                </div>
              </section>

              {/* Section 3: ระยะเวลาและสถานะ */}
              <section className="pt-6 border-t border-slate-200/70 space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  ระยะเวลาและสถานะ
                </h3>

                {/* Upgraded Segmented Control */}
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-slate-700">
                    รูปแบบการแสดงผล
                  </label>
                  <div
                    role="radiogroup"
                    aria-label="ระยะเวลาการแสดงผล"
                    className="bg-slate-100 p-1 rounded-xl grid grid-cols-2 gap-1"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={form.schedule_mode === "permanent"}
                      onClick={() => handleSelectScheduleMode("permanent")}
                      className={`h-10 px-3 rounded-lg text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        form.schedule_mode === "permanent"
                          ? "bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80 font-semibold"
                          : "text-slate-500 hover:text-slate-700 font-medium"
                      }`}
                    >
                      <Pin
                        size={15}
                        className={
                          form.schedule_mode === "permanent"
                            ? "text-[#0F766E] shrink-0"
                            : "text-slate-400 shrink-0"
                        }
                      />
                      <span>แสดงตลอด</span>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={form.schedule_mode === "timed"}
                      onClick={() => handleSelectScheduleMode("timed")}
                      className={`h-10 px-3 rounded-lg text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        form.schedule_mode === "timed"
                          ? "bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80 font-semibold"
                          : "text-slate-500 hover:text-slate-700 font-medium"
                      }`}
                    >
                      <Clock
                        size={15}
                        className={
                          form.schedule_mode === "timed"
                            ? "text-[#0F766E] shrink-0"
                            : "text-slate-400 shrink-0"
                        }
                      />
                      <span>ตั้งเวลาหมดอายุอัตโนมัติ</span>
                    </button>
                  </div>
                </div>

                {form.schedule_mode === "timed" && (
                  <div className="space-y-4 pt-1">
                    {/* Highlighted Quick Duration Presets */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-medium text-slate-500 mr-1">
                          ตั้งด่วน:
                        </span>
                        {DURATION_PRESET_OPTIONS.map((preset) => {
                          const isActive = form.active_preset === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              aria-pressed={isActive}
                              onClick={() =>
                                handleApplyDurationPreset(preset.id)
                              }
                              className={`h-9 px-3.5 rounded-lg border text-sm transition-all cursor-pointer ${
                                isActive
                                  ? "bg-[#0F766E] text-white border-[#0F766E] shadow-2xs font-medium"
                                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900"
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}

                        {form.active_preset === "custom" && (
                          <span className="inline-flex items-center h-7 px-2.5 rounded-md bg-slate-100 text-slate-600 text-xs font-medium">
                            กำหนดเอง
                          </span>
                        )}
                      </div>

                      {/* Live Thai Buddhist-era Schedule Summary */}
                      <div
                        role={isRangeInvalid ? "alert" : "status"}
                        className={`flex items-start gap-2 text-sm leading-relaxed ${
                          isRangeInvalid
                            ? "text-rose-700 font-medium"
                            : "text-slate-700"
                        }`}
                      >
                        {isRangeInvalid ? (
                          <AlertCircle
                            size={16}
                            className="text-rose-600 shrink-0 mt-0.5"
                          />
                        ) : (
                          <CalendarClock
                            size={16}
                            className="text-[#0F766E] shrink-0 mt-0.5"
                          />
                        )}
                        <span>{scheduleSummary}</span>
                      </div>
                    </div>

                    {/* Start & Expiry Datetime Inputs */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="ann-starts-at-input"
                            className="text-sm font-medium text-slate-700"
                          >
                            เริ่มแสดง
                          </label>
                          <span className="text-xs text-slate-400">
                            เว้นว่างเพื่อแสดงทันที
                          </span>
                        </div>
                        <input
                          id="ann-starts-at-input"
                          type="datetime-local"
                          step={60}
                          value={form.starts_at}
                          onChange={(e) =>
                            onChange((prev) => ({
                              ...prev,
                              starts_at: e.target.value,
                              active_preset: "custom",
                            }))
                          }
                          className={`w-full h-11 px-3.5 rounded-xl border bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 transition-all ${
                            isRangeInvalid
                              ? "border-rose-300 focus:border-rose-500 focus:ring-rose-500/15"
                              : "border-slate-200 focus:border-[#0F766E] focus:ring-[#0F766E]/15"
                          }`}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="ann-expires-at-input"
                          className="block text-sm font-medium text-slate-700"
                        >
                          หมดอายุและลบอัตโนมัติ{" "}
                          <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id="ann-expires-at-input"
                          type="datetime-local"
                          step={60}
                          required
                          value={form.expires_at}
                          onChange={(e) =>
                            onChange((prev) => ({
                              ...prev,
                              expires_at: e.target.value,
                              active_preset: "custom",
                            }))
                          }
                          className={`w-full h-11 px-3.5 rounded-xl border bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 transition-all ${
                            isRangeInvalid
                              ? "border-rose-300 focus:border-rose-500 focus:ring-rose-500/15"
                              : "border-slate-200 focus:border-[#0F766E] focus:ring-[#0F766E]/15"
                          }`}
                        />
                      </div>
                    </div>

                    <p className="flex items-start gap-2 text-xs text-slate-500 leading-relaxed">
                      <Info
                        size={14}
                        className="text-slate-400 shrink-0 mt-0.5"
                      />
                      <span>
                        เมื่อถึงเวลาหมดอายุ ประกาศและรูปภาพที่แนบจะถูกลบออกจากระบบอัตโนมัติ
                      </span>
                    </p>
                  </div>
                )}

                {/* Clean Toggle Switch for Publish Status */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">
                      เปิดแสดงประกาศทันที
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {form.is_active
                        ? "ประกาศจะแสดงบนหน้าแผนที่ตามช่วงเวลาที่กำหนด"
                        : "บันทึกเก็บไว้เป็นฉบับร่าง โดยยังไม่แสดงให้ผู้ป่วยเห็น"}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-xs font-medium ${
                        form.is_active ? "text-[#0F766E]" : "text-slate-500"
                      }`}
                    >
                      {form.is_active ? "เผยแพร่ทันที" : "ซ่อนไว้เป็นฉบับร่าง"}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.is_active}
                      aria-label="เปิดแสดงประกาศทันที"
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          is_active: !prev.is_active,
                        }))
                      }
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2 ${
                        form.is_active ? "bg-[#0F766E]" : "bg-slate-300"
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                          form.is_active ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </section>
            </div>

            {/* Right Column: Live Patient Preview + Publish Summary */}
            <aside className="md:col-span-5 md:min-h-0 md:overflow-y-auto bg-slate-50/70 border-t md:border-t-0 md:border-l border-slate-200/70 px-6 py-6 space-y-6">
              {/* Live Patient-Facing Card Preview */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    ตัวอย่างหน้าผู้ใช้
                  </h3>
                  <span className="text-xs text-slate-400">
                    อัปเดตอัตโนมัติ
                  </span>
                </div>

                {coverImage ? (
                  /* Photo-Present Mode matching AnnouncementBanner */
                  <div className="relative w-full h-[216px] rounded-2xl overflow-hidden bg-slate-900 border border-slate-900/10 shadow-lg select-none">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={coverImage}
                      alt={previewTitle}
                      className="w-full h-full object-cover object-center"
                    />
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-slate-950/50 to-transparent" />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/50 via-45% to-transparent" />

                    {/* Top Controls Row */}
                    <div className="absolute inset-x-0 top-0 p-3 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/40 backdrop-blur-md text-white border border-white/15 text-xs font-medium leading-none">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${selectedSeverity.overlayDotCls}`}
                        />
                        <span>{selectedSeverity.publicLabel}</span>
                      </span>
                      <span className="w-7 h-7 rounded-full bg-black/35 backdrop-blur-md border border-white/15 text-white/90 flex items-center justify-center">
                        <X size={14} />
                      </span>
                    </div>

                    {/* Bottom Content Overlay */}
                    <div className="absolute inset-x-0 bottom-0 px-3.5 pb-3.5 pt-4 flex flex-col items-start">
                      <p
                        className={`text-[15px] font-semibold leading-snug line-clamp-2 ${
                          form.title.trim() ? "text-white" : "text-white/75"
                        }`}
                      >
                        {previewTitle}
                      </p>

                      {previewMessage && (
                        <p className="mt-1 text-white/85 text-xs leading-relaxed line-clamp-2">
                          {previewMessage}
                        </p>
                      )}

                      {(linkedBuilding || form.images.length > 1) && (
                        <div className="mt-2 w-full flex items-center justify-between gap-2">
                          {linkedBuilding ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 backdrop-blur-md border border-white/15 text-white text-xs font-medium min-w-0 max-w-full">
                              <MapPin
                                size={12}
                                className="shrink-0 text-white/90"
                              />
                              <span className="truncate">
                                {linkedBuilding.name}
                              </span>
                              <ArrowUpRight
                                size={12}
                                className="shrink-0 text-white/80"
                              />
                            </span>
                          ) : (
                            <span />
                          )}

                          {form.images.length > 1 && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {form.images.map((_, idx) => (
                                <span
                                  key={`preview-dot-${idx}`}
                                  className={`h-1.5 rounded-full ${
                                    idx === 0
                                      ? "w-4 bg-white"
                                      : "w-1.5 bg-white/45"
                                  }`}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* Text-Only Mode matching AnnouncementBanner Dark Frosted-Glass Card */
                  <div className="relative w-full rounded-2xl overflow-hidden bg-slate-900/90 backdrop-blur-xl text-white border border-white/12 shadow-lg p-4 select-none flex flex-col">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                      style={{ background: selectedSeverity.ambientGlow }}
                    />

                    <div className="relative z-10 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 text-white border border-white/10 text-xs font-medium leading-none">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${selectedSeverity.overlayDotCls}`}
                        />
                        <span>{selectedSeverity.publicLabel}</span>
                      </span>
                      <span className="w-7 h-7 rounded-full bg-white/10 border border-white/10 text-white/85 flex items-center justify-center">
                        <X size={14} />
                      </span>
                    </div>

                    <div className="relative z-10 mt-2.5 space-y-1">
                      <p
                        className={`text-sm font-bold leading-snug line-clamp-2 ${
                          form.title.trim() ? "text-white" : "text-white/55"
                        }`}
                      >
                        {previewTitle}
                      </p>
                      {previewMessage ? (
                        <p className="text-xs text-slate-300 leading-relaxed line-clamp-3 whitespace-pre-line">
                          {previewMessage}
                        </p>
                      ) : (
                        <p className="text-xs text-white/45 leading-relaxed">
                          ข้อความรายละเอียดประกาศจะแสดงในส่วนนี้
                        </p>
                      )}

                      {linkedBuilding && (
                        <div className="pt-1.5">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/12 border border-white/15 text-white text-xs font-medium max-w-full">
                            <MapPin
                              size={12}
                              className="shrink-0 text-white/90"
                            />
                            <span className="truncate">
                              {linkedBuilding.name}
                            </span>
                            <ArrowUpRight
                              size={12}
                              className="shrink-0 text-white/80"
                            />
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Publish Summary */}
              <div className="pt-5 border-t border-slate-200/70 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  สรุปก่อนเผยแพร่
                </h3>

                <dl className="divide-y divide-slate-200/70 text-sm">
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-slate-500 shrink-0">สถานะ</dt>
                    <dd className="font-medium text-right flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          form.is_active ? "bg-[#0F766E]" : "bg-slate-400"
                        }`}
                      />
                      <span
                        className={
                          form.is_active ? "text-[#0F766E]" : "text-slate-600"
                        }
                      >
                        {form.is_active ? "เผยแพร่ทันที" : "ซ่อนไว้เป็นฉบับร่าง"}
                      </span>
                    </dd>
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-slate-500 shrink-0">ระดับความสำคัญ</dt>
                    <dd className="font-medium text-slate-900 text-right flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${selectedSeverity.dotCls}`}
                      />
                      <span>{selectedSeverity.label}</span>
                    </dd>
                  </div>

                  <div className="py-2.5 space-y-1">
                    <dt className="text-slate-500">ระยะเวลาแสดงผล</dt>
                    <dd
                      className={`font-medium leading-relaxed ${
                        isRangeInvalid ? "text-rose-700" : "text-slate-900"
                      }`}
                    >
                      {scheduleSummary}
                    </dd>
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-slate-500 shrink-0">อาคารปลายทาง</dt>
                    <dd className="font-medium text-slate-900 text-right truncate max-w-[210px]">
                      {linkedBuilding ? linkedBuilding.name : "ไม่ได้ผูกอาคาร"}
                    </dd>
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-slate-500 shrink-0">รูปภาพแนบ</dt>
                    <dd className="font-medium text-slate-900 tabular-nums">
                      {form.images.length > 0
                        ? `${form.images.length} รูป`
                        : "ไม่มีรูปภาพ"}
                    </dd>
                  </div>
                </dl>
              </div>
            </aside>
          </div>

          {/* Sticky Footer */}
          <div className="px-6 py-4 border-t border-slate-200/70 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              {isRangeInvalid && (
                <p className="text-xs font-medium text-rose-600 flex items-center gap-1.5">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>กรุณาแก้ไขเวลาหมดอายุให้อยู่หลังเวลาเริ่มแสดง</span>
                </p>
              )}
            </div>

            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="h-10 px-5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-sm font-medium text-slate-700 transition-colors cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSaving || isUploadingImages || isRangeInvalid}
                className="h-10 px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer shadow-2xs"
              >
                {isSaving && <Loader2 size={15} className="animate-spin" />}
                <span>{isEditing ? "อัปเดตประกาศ" : "บันทึกประกาศ"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
