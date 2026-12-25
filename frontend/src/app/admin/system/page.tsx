"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Info,
  KeyRound,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { api, extractApiError } from "@/lib/api";
import { useAdminToast } from "@/components/providers/AdminToastProvider";
import { CONFIRM_DIALOG_CLASSES } from "@/utils/confirmDialogConfig";

type SystemTab = "backup" | "security";

// Allow enough headroom above the backend 60s WriteTimeout for large JSON restores
const RESTORE_BACKUP_TIMEOUT_MS = 90_000;

const REQUIRED_BACKUP_ARRAY_KEYS = [
  "map_nodes",
  "map_edges",
  "categories",
  "departments",
  "service_points",
  "announcements",
  "survey_tracks",
] as const;

interface ParsedBackupPreview {
  fileName: string;
  fileSizeBytes: number;
  exportedAt: string | null;
  schemaVersion: number | null;
  counts: {
    map_nodes: number;
    map_edges: number;
    categories: number;
    departments: number;
    service_points: number;
    map_legend_items: number | null;
    quick_menus: number | null;
    announcements: number;
    survey_tracks: number;
    map_versions: number | null;
    map_3d_versions: number | null;
  };
  payload: Record<string, unknown>;
}

interface RestoreBackupResponse {
  message?: string;
  restored_counts?: Record<string, number>;
  skipped_tables?: string[];
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatThaiDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function parseClientBackupFile(
  file: File,
  text: string
): { preview?: ParsedBackupPreview; error?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      error: "ไฟล์นี้ไม่ใช่ไฟล์ JSON ที่ถูกต้อง ไม่สามารถอ่านข้อมูลได้",
    };
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      error: "โครงสร้างไฟล์สำรองไม่ถูกต้อง ต้องเป็นข้อมูล JSON แบบออบเจกต์",
    };
  }

  const obj = raw as Record<string, unknown>;
  for (const key of REQUIRED_BACKUP_ARRAY_KEYS) {
    if (!Array.isArray(obj[key])) {
      return {
        error: `ไฟล์สำรองข้อมูลไม่ครบถ้วน ไม่พบชุดข้อมูล ${key} หรือรูปแบบไม่ถูกต้อง`,
      };
    }
  }

  const exportedAt =
    typeof obj.exported_at === "string" && obj.exported_at.trim() !== ""
      ? obj.exported_at.trim()
      : null;

  const schemaVersion =
    typeof obj.schema_version === "number" ? obj.schema_version : null;

  const legendCount = Array.isArray(obj.map_legend_items)
    ? obj.map_legend_items.length
    : null;

  const quickMenuRaw = Array.isArray(obj.quick_menu_buttons)
    ? obj.quick_menu_buttons
    : Array.isArray(obj.quick_menus)
      ? obj.quick_menus
      : null;

  const versionsCount = Array.isArray(obj.map_versions)
    ? obj.map_versions.length
    : null;

  const map3DVersionsCount =
    obj.map_3d_versions &&
    typeof obj.map_3d_versions === "object" &&
    !Array.isArray(obj.map_3d_versions)
      ? Object.keys(obj.map_3d_versions as Record<string, unknown>).length
      : null;

  return {
    preview: {
      fileName: file.name,
      fileSizeBytes: file.size,
      exportedAt,
      schemaVersion,
      counts: {
        map_nodes: (obj.map_nodes as unknown[]).length,
        map_edges: (obj.map_edges as unknown[]).length,
        categories: (obj.categories as unknown[]).length,
        departments: (obj.departments as unknown[]).length,
        service_points: (obj.service_points as unknown[]).length,
        map_legend_items: legendCount,
        quick_menus: quickMenuRaw ? quickMenuRaw.length : null,
        announcements: (obj.announcements as unknown[]).length,
        survey_tracks: (obj.survey_tracks as unknown[]).length,
        map_versions: versionsCount,
        map_3d_versions: map3DVersionsCount,
      },
      payload: obj,
    },
  };
}

export default function AdminSystemPage() {
  const { showToast } = useAdminToast();
  const [activeTab, setActiveTab] = useState<SystemTab>("backup");

  // Backup Export state
  const [isExporting, setIsExporting] = useState(false);

  // Backup Restore state
  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [restoreParseError, setRestoreParseError] = useState<string | null>(
    null
  );
  const [backupPreview, setBackupPreview] =
    useState<ParsedBackupPreview | null>(null);
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreConfirmText, setRestoreConfirmText] = useState("");
  const [restoreSubmitError, setRestoreSubmitError] = useState<string | null>(
    null
  );
  const [isRestoring, setIsRestoring] = useState(false);

  useEffect(() => {
    if (!restoreModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isRestoring) {
        e.preventDefault();
        setRestoreModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [restoreModalOpen, isRestoring]);

  // Account Security / Change Password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);
  const [isChangingPw, setIsChangingPw] = useState(false);

  // Read initial ?tab=backup or ?tab=security via window.location.search for clean static builds
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = (params.get("tab") || "").toLowerCase();
    if (tabParam === "security") {
      setActiveTab("security");
    } else if (tabParam === "backup") {
      setActiveTab("backup");
    }
  }, []);

  const handleExportBackup = async () => {
    setIsExporting(true);
    try {
      const res = await api.get("/api/admin/export");
      const blob = new Blob([JSON.stringify(res.data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(
        2,
        "0"
      )}${String(now.getDate()).padStart(2, "0")}-${String(
        now.getHours()
      ).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
      const link = document.createElement("a");
      link.href = url;
      link.download = `hospital-nav-backup-${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast("success", "ดาวน์โหลดไฟล์สำรองข้อมูลเรียบร้อยแล้ว");
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถส่งออกไฟล์สำรองข้อมูลได้")
      );
    } finally {
      setIsExporting(false);
    }
  };

  const processSelectedBackupFile = async (file: File | null) => {
    setRestoreParseError(null);
    setRestoreSubmitError(null);

    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".json")) {
      setBackupPreview(null);
      setRestoreParseError("กรุณาเลือกไฟล์นามสกุล .json เท่านั้น");
      return;
    }

    try {
      const text = await file.text();
      const { preview, error } = parseClientBackupFile(file, text);
      if (error || !preview) {
        setBackupPreview(null);
        setRestoreParseError(error || "ไม่สามารถตรวจสอบไฟล์สำรองได้");
        return;
      }
      setBackupPreview(preview);
    } catch {
      setBackupPreview(null);
      setRestoreParseError("ไม่สามารถอ่านไฟล์ที่เลือกได้ กรุณาลองใหม่อีกครั้ง");
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    void processSelectedBackupFile(file);
    e.target.value = "";
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    void processSelectedBackupFile(file);
  };

  const clearSelectedBackupFile = () => {
    setBackupPreview(null);
    setRestoreParseError(null);
    setRestoreSubmitError(null);
    setRestoreConfirmText("");
    if (restoreFileInputRef.current) {
      restoreFileInputRef.current.value = "";
    }
  };

  const handleOpenRestoreModal = () => {
    if (!backupPreview) return;
    setRestoreConfirmText("");
    setRestoreSubmitError(null);
    setRestoreModalOpen(true);
  };

  const handleConfirmRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backupPreview || isRestoring) return;
    if (restoreConfirmText.trim() !== "RESTORE") {
      setRestoreSubmitError("กรุณาพิมพ์คำว่า RESTORE ให้ถูกต้องเพื่อยืนยัน");
      return;
    }

    setIsRestoring(true);
    setRestoreSubmitError(null);
    try {
      const res = await api.post<RestoreBackupResponse>(
        "/api/admin/backup/restore",
        backupPreview.payload,
        { timeout: RESTORE_BACKUP_TIMEOUT_MS }
      );
      const counts = res.data?.restored_counts;
      const summaryText = counts
        ? `กู้คืนข้อมูลเรียบร้อยแล้ว (จุด ${counts.map_nodes ?? 0}, เส้นทาง ${counts.map_edges ?? 0}, แผนก ${counts.departments ?? 0}, คำอธิบายสี ${counts.map_legend_items ?? 0}, ประกาศ ${counts.announcements ?? 0})`
        : res.data?.message || "กู้คืนข้อมูลจากไฟล์สำรองเรียบร้อยแล้ว";

      showToast("success", summaryText);
      setRestoreModalOpen(false);
      clearSelectedBackupFile();
    } catch (err) {
      const msg = extractApiError(
        err,
        "ไม่สามารถกู้คืนข้อมูลได้ ระบบได้คงข้อมูลเดิมไว้ทั้งหมด"
      );
      setRestoreSubmitError(msg);
      showToast("error", msg);
    } finally {
      setIsRestoring(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPwError("กรุณากรอกข้อมูลรหัสผ่านให้ครบทุกช่อง");
      return;
    }
    if (newPassword.length < 8) {
      setPwError("รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 8 ตัวอักษร");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError("รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน");
      return;
    }
    if (newPassword === currentPassword) {
      setPwError("รหัสผ่านใหม่ต้องแตกต่างจากรหัสผ่านเดิม");
      return;
    }

    setIsChangingPw(true);
    try {
      const res = await api.post<{
        message?: string;
        revoked_other_sessions?: number;
      }>("/api/admin/change-password", {
        current_password: currentPassword,
        new_password: newPassword,
      });
      const revoked = res.data?.revoked_other_sessions ?? 0;
      const successMsg =
        revoked > 0
          ? `เปลี่ยนรหัสผ่านเรียบร้อยแล้ว และออกจากระบบอุปกรณ์อื่น ${revoked} รายการ`
          : "เปลี่ยนรหัสผ่านผู้ดูแลระบบเรียบร้อยแล้ว";
      setPwSuccess(successMsg);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      showToast("success", successMsg);
    } catch (err) {
      const msg = extractApiError(err, "ไม่สามารถเปลี่ยนรหัสผ่านได้");
      setPwError(msg);
      showToast("error", msg);
    } finally {
      setIsChangingPw(false);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto bg-[#F8FAFC] pb-20 md:pb-10">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5">
        {/* Compact Page Header */}
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-semibold text-slate-900 tracking-tight">
              ตั้งค่าระบบ
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              สำรองข้อมูล กู้คืนข้อมูลจากไฟล์สำรอง และจัดการความปลอดภัยบัญชีผู้ดูแลระบบ
            </p>
          </div>
        </header>

        {/* Compact Segmented Tab Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 mt-4 mb-4">
          <div
            role="tablist"
            aria-label="หมวดตั้งค่าระบบ"
            className="inline-flex items-center h-9 p-0.5 rounded-lg border border-slate-200 bg-slate-100/70"
          >
            {(
              [
                {
                  id: "backup",
                  label: "สำรองข้อมูล JSON",
                  Icon: Database,
                },
                {
                  id: "security",
                  label: "ความปลอดภัยบัญชี",
                  Icon: ShieldCheck,
                },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(id)}
                  className={`h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Icon
                    size={13}
                    className={active ? "text-teal-700" : "text-slate-400"}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab 1: JSON Backup & Restore */}
        {activeTab === "backup" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {/* Card 1: Export Backup */}
            <section className="bg-white border border-slate-200/80 rounded-xl p-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center shrink-0">
                    <Database size={16} />
                  </div>
                  <h2>สำรองข้อมูลระบบนำทาง</h2>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  ส่งออกข้อมูลทั้งหมดจากฐานข้อมูลและการตั้งค่าระบบเป็นไฟล์ JSON เดียว ครอบคลุมข้อมูลต่อไปนี้:
                </p>
              </div>

              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600 bg-slate-50/80 border border-slate-200/70 rounded-lg p-3">
                {[
                  "จุดและเส้นทางเดิน",
                  "หมวดหมู่และแผนก",
                  "จุดบริการ",
                  "คำอธิบายสีแผนที่",
                  "หมวดหมู่ (เมนูลัด)",
                  "ประกาศหน้าเว็บ",
                  "ข้อมูลเก็บพิกัดภาคสนาม",
                  "ค่าปรับแต่งอาคาร 3 มิติ",
                ].map((label) => (
                  <li key={label} className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-teal-600 shrink-0" />
                    <span>{label}</span>
                  </li>
                ))}
              </ul>

              <div>
                <button
                  type="button"
                  onClick={handleExportBackup}
                  disabled={isExporting}
                  className="h-9 px-4 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {isExporting ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )}
                  <span>
                    {isExporting
                      ? "กำลังเตรียมไฟล์สำรอง..."
                      : "ดาวน์โหลดไฟล์สำรองข้อมูล"}
                  </span>
                </button>
              </div>

              <div className="rounded-lg bg-sky-50/80 border border-sky-200/80 px-3 py-2.5 flex items-start gap-2.5 text-[11.5px] text-sky-900 leading-relaxed">
                <Info size={15} className="text-sky-600 shrink-0 mt-0.5" />
                <span>
                  ไฟล์ <code className="font-mono text-sky-950">.json</code>{" "}
                  จัดเก็บเฉพาะข้อมูลในฐานข้อมูลและการตั้งค่าระบบเท่านั้น ส่วนไฟล์รูปภาพอาคารและรูปประกาศที่อัปโหลดไว้ในโฟลเดอร์{" "}
                  <code className="font-mono text-sky-950">uploads</code>{" "}
                  ควรสำรองแยกต่างหาก
                </span>
              </div>
            </section>

            {/* Card 2: Restore Backup */}
            <section className="bg-white border border-slate-200/80 rounded-xl p-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/80 text-slate-700 flex items-center justify-center shrink-0">
                    <RotateCcw size={16} />
                  </div>
                  <h2>กู้คืนข้อมูลจากไฟล์สำรอง</h2>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  นำเข้าไฟล์สำรองข้อมูลนามสกุล .json เพื่อกู้คืนข้อมูลแผนที่และเนื้อหากลับไปยังจุดที่บันทึกไว้ โดยไม่กระทบต่อบัญชีผู้ดูแลระบบ
                </p>
              </div>

              <input
                ref={restoreFileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileInputChange}
                className="hidden"
              />

              {!backupPreview ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={handleDropFile}
                  onClick={() => restoreFileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      restoreFileInputRef.current?.click();
                    }
                  }}
                  className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors cursor-pointer ${
                    isDraggingFile
                      ? "border-teal-500 bg-teal-50/50"
                      : "border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <div className="w-10 h-10 rounded-xl bg-white border border-slate-200/80 text-slate-500 flex items-center justify-center mx-auto mb-2.5">
                    <Upload size={18} />
                  </div>
                  <p className="text-xs font-semibold text-slate-800">
                    คลิกเพื่อเลือกไฟล์สำรองข้อมูล หรือลากไฟล์มาวางที่นี่
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1">
                    รองรับเฉพาะไฟล์ .json ที่ส่งออกจากระบบนี้เท่านั้น
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200/90 bg-slate-50/60 p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200/70 text-teal-700 flex items-center justify-center shrink-0 mt-0.5">
                        <FileJson size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {backupPreview.fileName}
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          ขนาด {formatFileSize(backupPreview.fileSizeBytes)}
                          {backupPreview.exportedAt && (
                            <>
                              {" · "}
                              ส่งออกเมื่อ{" "}
                              {formatThaiDateTime(backupPreview.exportedAt)}
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={clearSelectedBackupFile}
                      title="ล้างไฟล์ที่เลือก"
                      aria-label="ล้างไฟล์ที่เลือก"
                      className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  {/* Preview Summary Grid */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-slate-600">
                      สรุปข้อมูลที่ตรวจสอบพบในไฟล์สำรอง
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {[
                        {
                          label: "จุดบนแผนที่",
                          value: backupPreview.counts.map_nodes,
                        },
                        {
                          label: "เส้นทางเดิน",
                          value: backupPreview.counts.map_edges,
                        },
                        {
                          label: "หมวดหมู่",
                          value: backupPreview.counts.categories,
                        },
                        {
                          label: "แผนกและคลินิก",
                          value: backupPreview.counts.departments,
                        },
                        {
                          label: "จุดบริการ",
                          value: backupPreview.counts.service_points,
                        },
                        {
                          label: "คำอธิบายสีแผนที่",
                          value: backupPreview.counts.map_legend_items,
                        },
                        {
                          label: "ประกาศหน้าเว็บ",
                          value: backupPreview.counts.announcements,
                        },
                        {
                          label: "พิกัดภาคสนาม",
                          value: backupPreview.counts.survey_tracks,
                        },
                        {
                          label: "หมวดหมู่ (เมนูลัด)",
                          value: backupPreview.counts.quick_menus,
                        },
                      ].map(({ label, value }) => (
                        <div
                          key={label}
                          className="rounded-lg bg-white border border-slate-200/70 px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <span className="text-[11px] text-slate-500 truncate">
                            {label}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                            {value === null ? "คงเดิม" : value.toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {(backupPreview.counts.map_legend_items === null ||
                    backupPreview.counts.quick_menus === null) && (
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      ไฟล์นี้เป็นไฟล์สำรองรุ่นก่อนหน้า รายการที่ระบุว่า &ldquo;คงเดิม&rdquo; จะไม่ถูกเขียนทับระหว่างกู้คืน
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleOpenRestoreModal}
                      disabled={isRestoring}
                      className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <RotateCcw size={14} />
                      <span>กู้คืนข้อมูล</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => restoreFileInputRef.current?.click()}
                      disabled={isRestoring}
                      className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium transition-colors cursor-pointer"
                    >
                      เปลี่ยนไฟล์อื่น
                    </button>
                  </div>
                </div>
              )}

              {restoreParseError && (
                <div
                  role="alert"
                  className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 flex items-start gap-2 text-xs text-rose-700"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>{restoreParseError}</span>
                </div>
              )}
            </section>
          </div>
        )}

        {/* Tab 2: Account Security / Change Password */}
        {activeTab === "security" && (
          <section className="bg-white border border-slate-200/80 rounded-xl p-5 max-w-lg space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <KeyRound size={16} className="text-teal-700 shrink-0" />
                <h2>เปลี่ยนรหัสผ่านผู้ดูแลระบบ</h2>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                เปลี่ยนรหัสผ่านผู้ดูแลระบบที่ใช้งานอยู่ เมื่อเปลี่ยนสำเร็จระบบจะยกเลิกเซสชันในอุปกรณ์อื่นทั้งหมดโดยอัตโนมัติ โดยเครื่องนี้ยังใช้งานต่อได้ตามปกติ
              </p>
            </div>

            {pwError && (
              <div
                role="alert"
                className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 flex items-start gap-2 text-xs text-rose-700"
              >
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span>{pwError}</span>
              </div>
            )}

            {pwSuccess && (
              <div
                role="status"
                className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-start gap-2 text-xs text-emerald-800"
              >
                <CheckCircle2
                  size={14}
                  className="shrink-0 mt-0.5 text-emerald-600"
                />
                <span>{pwSuccess}</span>
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="pw-current"
                  className="block text-xs font-medium text-slate-700"
                >
                  รหัสผ่านเดิม
                </label>
                <div className="relative">
                  <input
                    id="pw-current"
                    type={showCurrentPw ? "text" : "password"}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    placeholder="กรอกรหัสผ่านปัจจุบัน"
                    className="w-full h-9 pl-3 pr-9 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPw((v) => !v)}
                    aria-label={
                      showCurrentPw ? "ซ่อนรหัสผ่านเดิม" : "แสดงรหัสผ่านเดิม"
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
                  >
                    {showCurrentPw ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="pw-new"
                  className="block text-xs font-medium text-slate-700"
                >
                  รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)
                </label>
                <div className="relative">
                  <input
                    id="pw-new"
                    type={showNewPw ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="ตั้งรหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร"
                    className="w-full h-9 pl-3 pr-9 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw((v) => !v)}
                    aria-label={
                      showNewPw ? "ซ่อนรหัสผ่านใหม่" : "แสดงรหัสผ่านใหม่"
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
                  >
                    {showNewPw ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="pw-confirm"
                  className="block text-xs font-medium text-slate-700"
                >
                  ยืนยันรหัสผ่านใหม่
                </label>
                <div className="relative">
                  <input
                    id="pw-confirm"
                    type={showConfirmPw ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="กรอกรหัสผ่านใหม่อีกครั้ง"
                    className="w-full h-9 pl-3 pr-9 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPw((v) => !v)}
                    aria-label={
                      showConfirmPw
                        ? "ซ่อนยืนยันรหัสผ่าน"
                        : "แสดงยืนยันรหัสผ่าน"
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
                  >
                    {showConfirmPw ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={isChangingPw}
                  className="h-9 px-4 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {isChangingPw ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <ShieldCheck size={14} />
                  )}
                  <span>บันทึกรหัสผ่านใหม่</span>
                </button>
              </div>
            </form>
          </section>
        )}
      </div>

      {/* High-Safety Destructive Confirmation Modal for Restore */}
      {restoreModalOpen && backupPreview && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="restore-confirm-title"
          aria-describedby="restore-confirm-desc"
          className={`fixed inset-0 z-[1300] ${CONFIRM_DIALOG_CLASSES.backdrop} flex items-center justify-center p-4`}
          onClick={() => {
            if (!isRestoring) setRestoreModalOpen(false);
          }}
        >
          <div
            className={`relative ${CONFIRM_DIALOG_CLASSES.panel} max-h-[90vh] overflow-y-auto`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={isRestoring}
              onClick={() => {
                if (!isRestoring) setRestoreModalOpen(false);
              }}
              aria-label="ปิดหน้าต่าง"
              className="absolute top-4 right-4 w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center shrink-0 cursor-pointer transition-colors disabled:opacity-40 disabled:pointer-events-none"
            >
              <X className="w-4 h-4" />
            </button>

            <div className={`${CONFIRM_DIALOG_CLASSES.headerRow} pr-8`}>
              <div
                className={`${CONFIRM_DIALOG_CLASSES.iconBox} bg-rose-50 border-rose-200 text-rose-600`}
              >
                <AlertTriangle className="w-5 h-5" strokeWidth={2} />
              </div>
              <h3
                id="restore-confirm-title"
                className={CONFIRM_DIALOG_CLASSES.title}
              >
                ยืนยันการกู้คืนข้อมูลจากไฟล์สำรอง
              </h3>
            </div>

            <p className="mt-2.5 text-[14px] text-[#475569] break-all">
              ไฟล์: <span className="font-medium text-[#15221E]">{backupPreview.fileName}</span>
            </p>

            <form onSubmit={handleConfirmRestore} className="mt-4 space-y-4">
              <div
                id="restore-confirm-desc"
                className="rounded-xl bg-rose-50/80 border border-rose-200 p-3.5 text-[14px] text-rose-800 space-y-1.5 leading-relaxed"
              >
                <p className="font-semibold text-rose-900">
                  คำเตือน: ข้อมูลแผนที่และเนื้อหาปัจจุบันจะถูกแทนที่ทั้งหมด
                </p>
                <p>
                  จุดพิกัด เส้นทางเดิน หมวดหมู่ แผนก จุดบริการ คำอธิบายสีแผนที่ ประกาศหน้าเว็บ และค่าปรับแต่งอาคาร 3 มิติในระบบจะถูกแทนที่ด้วยข้อมูลจากไฟล์สำรองนี้
                </p>
                <p className="text-rose-700">
                  บัญชีผู้ดูแลระบบ เซสชันการใช้งานปัจจุบัน และประวัติการแก้ไขจะยังคงปลอดภัยไม่ถูกลบ
                </p>
              </div>

              {restoreSubmitError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex items-start gap-2 text-[14px] text-rose-700"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{restoreSubmitError}</span>
                </div>
              )}

              <div className="space-y-2">
                <label
                  htmlFor="restore-confirm-input"
                  className="block text-[15px] font-medium text-[#15221E]"
                >
                  พิมพ์คำว่า{" "}
                  <code className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-rose-700 font-semibold">
                    RESTORE
                  </code>{" "}
                  เพื่อยืนยันการแทนที่ข้อมูล
                </label>
                <input
                  id="restore-confirm-input"
                  type="text"
                  value={restoreConfirmText}
                  onChange={(e) => setRestoreConfirmText(e.target.value)}
                  autoComplete="off"
                  autoFocus
                  disabled={isRestoring}
                  placeholder="พิมพ์ RESTORE"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-300 bg-white text-[15px] font-mono text-[#15221E] focus:outline-none focus:border-rose-500 transition-colors disabled:opacity-50"
                />
              </div>

              <div className={CONFIRM_DIALOG_CLASSES.footer}>
                <button
                  type="button"
                  disabled={isRestoring}
                  onClick={() => {
                    if (!isRestoring) setRestoreModalOpen(false);
                  }}
                  className={CONFIRM_DIALOG_CLASSES.cancelButton}
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={
                    isRestoring || restoreConfirmText.trim() !== "RESTORE"
                  }
                  className={`${CONFIRM_DIALOG_CLASSES.confirmButtonBase} bg-rose-600 hover:bg-rose-700 disabled:cursor-not-allowed`}
                >
                  {isRestoring ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <RotateCcw className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {isRestoring ? "กำลังกู้คืนข้อมูล..." : "ยืนยันกู้คืนข้อมูล"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
