"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ImagePlus,
  Images,
  Info,
  Loader2,
  MapPin,
  Megaphone,
  Pencil,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  renderQrSignagePosterDataUrl,
  renderStyledQrDataUrl,
} from "@/lib/qrSignage";
import {
  api,
  extractApiError,
  getAnnouncementImages,
  type Announcement,
  type MapNode,
} from "@/lib/api";
import { uploadCompressedImages } from "@/lib/imageUpload";
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import { useAdminToast } from "@/components/providers/AdminToastProvider";
import { useUnsavedGuard } from "@/components/providers/UnsavedChangesProvider";
import SearchableNodeSelect from "@/components/admin/SearchableNodeSelect";

type SettingsTab = "announcements" | "qrcode";

const MAX_ANNOUNCEMENT_IMAGES = 5;

const DURATION_PRESETS: { label: string; hours: number }[] = [
  { label: "24 ชม.", hours: 24 },
  { label: "3 วัน", hours: 72 },
  { label: "7 วัน", hours: 168 },
  { label: "30 วัน", hours: 720 },
];

interface AnnouncementForm {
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
}

function toDateTimeLocalValue(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const localDate = new Date(
    date.getTime() - date.getTimezoneOffset() * 60_000
  );
  return localDate.toISOString().slice(0, 16);
}

function formatThaiShortDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("th-TH", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

interface SeverityMeta {
  value: "info" | "warning" | "urgent";
  label: string;
  publicLabel: string;
  hint: string;
  dotCls: string;
  barCls: string;
  textCls: string;
  tintBgCls: string;
  borderCls: string;
}

const SEVERITY_OPTIONS: SeverityMeta[] = [
  {
    value: "info",
    label: "ข้อมูลทั่วไป",
    publicLabel: "ข้อมูลทั่วไป",
    hint: "ประชาสัมพันธ์ทั่วไป",
    dotCls: "bg-[#0284C7]",
    barCls: "bg-[#0284C7]",
    textCls: "text-[#0369A1]",
    tintBgCls: "bg-[#F0F9FF]",
    borderCls: "border-[#BAE6FD]",
  },
  {
    value: "warning",
    label: "แจ้งเตือน / ปรับปรุง",
    publicLabel: "แจ้งเตือน",
    hint: "แจ้งย้ายจุดหรือปรับปรุง",
    dotCls: "bg-[#D97706]",
    barCls: "bg-[#D97706]",
    textCls: "text-[#B45309]",
    tintBgCls: "bg-[#FFFBEB]",
    borderCls: "border-[#FDE68A]",
  },
  {
    value: "urgent",
    label: "ประกาศด่วน",
    publicLabel: "ประกาศด่วน",
    hint: "แจ้งเหตุหรือเปลี่ยนเส้นทางด่วน",
    dotCls: "bg-[#DC2626]",
    barCls: "bg-[#DC2626]",
    textCls: "text-[#B91C1C]",
    tintBgCls: "bg-[#FEF2F2]",
    borderCls: "border-[#FECACA]",
  },
];

const LEVEL_META: Record<string, SeverityMeta> = Object.fromEntries(
  SEVERITY_OPTIONS.map((opt) => [opt.value, opt])
);

export default function AdminSettingsPage() {
  const router = useRouter();
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState<SettingsTab>("announcements");
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [annModal, setAnnModal] = useState<AnnouncementForm | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingAnnImages, setIsUploadingAnnImages] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState("");
  const annFileInputRef = useRef<HTMLInputElement | null>(null);

  // QR Code Generator state
  const [qrNodeId, setQrNodeId] = useState<string>("");
  const [qrBaseUrl, setQrBaseUrl] = useState<string>("");
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [isExportingQr, setIsExportingQr] = useState(false);
  const [copiedQrLink, setCopiedQrLink] = useState(false);

  const { showToast } = useAdminToast();

  // Warn before closing tab or navigating away while announcement editor modal is open
  useUnsavedGuard("admin-settings-announcement", {
    isDirty: Boolean(annModal),
    title: "มีประกาศที่กำลังแก้ไขค้างอยู่",
    description:
      "หากออกจากหน้านี้ตอนนี้ ข้อมูลประกาศและรูปภาพที่ยังไม่ได้บันทึกจะสูญหาย",
  });

  // Redirect legacy ?tab=backup or ?tab=security URLs cleanly to /admin/system
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = (params.get("tab") || "").toLowerCase();
    if (tabParam === "backup" || tabParam === "security") {
      router.replace(`/admin/system?tab=${tabParam}`);
      return;
    }
    if (tabParam === "qrcode") {
      setActiveTab("qrcode");
    }
  }, [router]);

  const loadSettingsData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [annRes, nodesRes] = await Promise.all([
        api.get<Announcement[]>("/api/admin/announcements"),
        api.get<MapNode[]>("/api/admin/nodes"),
      ]);
      const anns = Array.isArray(annRes.data) ? annRes.data : [];
      const nodeList = Array.isArray(nodesRes.data) ? nodesRes.data : [];
      setAnnouncements(anns);
      setNodes(nodeList);
      if (nodeList.length > 0 && !qrNodeId) {
        setQrNodeId(String(nodeList[0].id));
      }
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถโหลดข้อมูลการตั้งค่าได้")
      );
    } finally {
      setIsLoading(false);
    }
  }, [showToast, qrNodeId]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setQrBaseUrl(window.location.origin);
    }
    loadSettingsData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const buildingNodes = useMemo(
    () =>
      nodes
        .filter((n) => n.is_building && (n.name || "").trim() !== "")
        .sort((a, b) => (a.name || "").localeCompare(b.name || "", "th")),
    [nodes]
  );

  const buildingNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of buildingNodes) {
      map.set(String(b.id), b.name);
    }
    return map;
  }, [buildingNodes]);

  const selectedQrNode = useMemo(
    () => nodes.find((n) => String(n.id) === qrNodeId) ?? null,
    [nodes, qrNodeId]
  );

  const qrTargetUrl = useMemo(() => {
    const base = (qrBaseUrl || "http://localhost:3000").replace(/\/+$/, "");
    if (!qrNodeId) return `${base}/`;
    return `${base}/?start_node=${qrNodeId}`;
  }, [qrBaseUrl, qrNodeId]);

  const isNonProductionQrUrl = useMemo(() => {
    try {
      const parsed = new URL(qrTargetUrl);
      const host = parsed.hostname.toLowerCase();
      if (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "::1" ||
        host === "[::1]" ||
        host.endsWith(".trycloudflare.com") ||
        host.startsWith("10.") ||
        host.startsWith("192.168.") ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      ) {
        return true;
      }
      return false;
    } catch {
      return true;
    }
  }, [qrTargetUrl]);

  useEffect(() => {
    if (!qrTargetUrl) return;
    let cancelled = false;

    const generateStyledQr = async () => {
      try {
        const dataUrl = await renderStyledQrDataUrl(qrTargetUrl, {
          size: 720,
          quietZoneModules: 4,
          logoUrl: "/sakon-hospital-logo.png",
        });
        if (!cancelled) {
          setQrDataUrl(dataUrl);
        }
      } catch {
        if (!cancelled) setQrDataUrl("");
      }
    };

    generateStyledQr();

    return () => {
      cancelled = true;
    };
  }, [qrTargetUrl]);

  const qrDisplayNodeName =
    selectedQrNode?.name?.trim() || (qrNodeId ? `จุด #${qrNodeId}` : "เลือกจุดเริ่มต้น");

  const handleDownloadQrPng = async () => {
    if (!qrTargetUrl || isExportingQr) return;
    setIsExportingQr(true);
    try {
      const posterDataUrl = await renderQrSignagePosterDataUrl({
        url: qrTargetUrl,
        nodeName: qrDisplayNodeName,
        logoUrl: "/sakon-hospital-logo.png",
        scale: 3,
      });
      if (!posterDataUrl) {
        showToast("error", "ไม่สามารถสร้างไฟล์ภาพป้าย QR Code ได้");
        return;
      }
      const link = document.createElement("a");
      link.href = posterDataUrl;
      const safeName = (selectedQrNode?.name || `node-${qrNodeId}`)
        .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]+/g, "_")
        .slice(0, 40);
      link.download = `QR-signage-node-${qrNodeId}-${safeName}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast("success", "ดาวน์โหลดไฟล์ป้าย QR Code ความละเอียดสูงเรียบร้อยแล้ว");
    } catch {
      showToast("error", "ไม่สามารถสร้างไฟล์ภาพป้าย QR Code ได้");
    } finally {
      setIsExportingQr(false);
    }
  };

  const handleCopyQrLink = async () => {
    try {
      await navigator.clipboard.writeText(qrTargetUrl);
      setCopiedQrLink(true);
      showToast("success", "คัดลอกลิงก์จุดเริ่มต้นแล้ว");
      window.setTimeout(() => setCopiedQrLink(false), 2000);
    } catch {
      showToast("error", "ไม่สามารถคัดลอกลิงก์ได้");
    }
  };

  const handleAnnouncementFilesSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || !annModal) return;

    const remaining = MAX_ANNOUNCEMENT_IMAGES - annModal.images.length;
    if (remaining <= 0) {
      showToast(
        "error",
        `แนบรูปได้สูงสุด ${MAX_ANNOUNCEMENT_IMAGES} รูปต่อประกาศ`
      );
      e.target.value = "";
      return;
    }

    const selected = Array.from(fileList).slice(0, remaining);
    if (fileList.length > remaining) {
      showToast(
        "info",
        `เลือกไว้เกินจำนวน ระบบจะอัปโหลดเฉพาะ ${remaining} รูปแรก`
      );
    }

    setIsUploadingAnnImages(true);
    setUploadProgressText(`0/${selected.length}`);
    try {
      const urls = await uploadCompressedImages(
        selected,
        (done, total) => setUploadProgressText(`${done}/${total}`),
        {
          endpoint: "/api/admin/announcements/upload",
          maxDimension: 1400,
          quality: 0.82,
        }
      );
      if (urls.length > 0) {
        setAnnModal((prev) => {
          if (!prev) return prev;
          const merged = Array.from(new Set([...prev.images, ...urls])).slice(
            0,
            MAX_ANNOUNCEMENT_IMAGES
          );
          return { ...prev, images: merged };
        });
        showToast("success", `อัปโหลดรูปภาพ ${urls.length} รูปเรียบร้อย`);
      }
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถอัปโหลดรูปภาพประกาศได้")
      );
    } finally {
      setIsUploadingAnnImages(false);
      setUploadProgressText("");
      e.target.value = "";
    }
  };

  const handleSetCoverImage = (idx: number) => {
    if (idx <= 0) return;
    setAnnModal((prev) => {
      if (!prev || idx >= prev.images.length) return prev;
      const next = [...prev.images];
      const [picked] = next.splice(idx, 1);
      next.unshift(picked);
      return { ...prev, images: next };
    });
  };

  const handleMoveAnnouncementImage = (idx: number, delta: -1 | 1) => {
    setAnnModal((prev) => {
      if (!prev) return prev;
      const target = idx + delta;
      if (target < 0 || target >= prev.images.length) return prev;
      const next = [...prev.images];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, images: next };
    });
  };

  const handleRemoveAnnouncementImage = (idx: number) => {
    setAnnModal((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        images: prev.images.filter((_, i) => i !== idx),
      };
    });
  };

  const handleApplyDurationPreset = (hours: number) => {
    setAnnModal((prev) => {
      if (!prev) return prev;
      const baseMs = prev.starts_at ? Date.parse(prev.starts_at) : Date.now();
      const safeBaseMs = Number.isNaN(baseMs) ? Date.now() : baseMs;
      const target = new Date(safeBaseMs + hours * 3600_000);
      return {
        ...prev,
        schedule_mode: "timed",
        expires_at: toDateTimeLocalValue(target),
      };
    });
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annModal) return;

    const trimmedTitle = annModal.title.trim();
    const trimmedMessage = annModal.message.trim();
    if (!trimmedTitle && !trimmedMessage && annModal.images.length === 0) {
      showToast(
        "error",
        "กรุณาใส่หัวข้อ ข้อความ หรือแนบรูปภาพอย่างน้อย 1 อย่าง"
      );
      return;
    }

    const isTimed = annModal.schedule_mode === "timed";
    if (isTimed && !annModal.expires_at) {
      showToast("error", "กรุณาระบุวันเวลาหมดอายุอัตโนมัติ");
      return;
    }
    if (isTimed && annModal.starts_at && annModal.expires_at) {
      const startMs = Date.parse(annModal.starts_at);
      const expMs = Date.parse(annModal.expires_at);
      if (!Number.isNaN(startMs) && !Number.isNaN(expMs) && expMs <= startMs) {
        showToast("error", "เวลาหมดอายุต้องอยู่หลังเวลาเริ่มแสดง");
        return;
      }
    }

    setIsSaving(true);
    try {
      const payload = {
        title: trimmedTitle,
        message: trimmedMessage,
        level: annModal.level,
        is_active: annModal.is_active,
        images: annModal.images.slice(0, MAX_ANNOUNCEMENT_IMAGES),
        target_building_id: annModal.target_building_id.trim(),
        starts_at:
          isTimed && annModal.starts_at
            ? new Date(annModal.starts_at).toISOString()
            : null,
        expires_at:
          isTimed && annModal.expires_at
            ? new Date(annModal.expires_at).toISOString()
            : null,
      };
      if (annModal.id) {
        const res = await api.put<Announcement>(
          `/api/admin/announcements/${annModal.id}`,
          payload
        );
        setAnnouncements((prev) =>
          prev.map((a) => (a.id === res.data.id ? res.data : a))
        );
        showToast(
          "success",
          `อัปเดตประกาศ "${res.data.title || "ประกาศรูปภาพ"}" เรียบร้อยแล้ว`
        );
      } else {
        const res = await api.post<Announcement>(
          "/api/admin/announcements",
          payload
        );
        setAnnouncements((prev) => [res.data, ...prev]);
        showToast(
          "success",
          `เพิ่มประกาศ "${res.data.title || "ประกาศรูปภาพ"}" เรียบร้อยแล้ว`
        );
      }
      setAnnModal(null);
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถบันทึกประกาศได้"));
    } finally {
      setIsSaving(false);
    }
  };

  const requestDeleteAnnouncement = async (ann: Announcement) => {
    await confirm({
      variant: "danger",
      title: "ยืนยันการลบประกาศ",
      description: `ต้องการลบประกาศ "${ann.title}" ออกจากระบบใช่หรือไม่?`,
      confirmLabel: "ยืนยันการลบ",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        try {
          await api.delete(`/api/admin/announcements/${ann.id}`);
          setAnnouncements((prev) => prev.filter((a) => a.id !== ann.id));
          showToast("success", `ลบ "${ann.title}" เรียบร้อยแล้ว`);
        } catch (err) {
          showToast("error", extractApiError(err, "ไม่สามารถลบข้อมูลได้"));
          throw err;
        }
      },
    });
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto bg-[#F8FAFC] pb-20 md:pb-10">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5">
        {/* Compact Page Header (matches /admin/history) */}
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-semibold text-slate-900 tracking-tight">
              ประกาศ & QR Code
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              จัดการประกาศหน้าแผนที่ และสร้างป้าย QR Code จุดเริ่มต้น
            </p>
          </div>

          <button
            type="button"
            onClick={loadSettingsData}
            disabled={isLoading}
            aria-label="รีเฟรชข้อมูล"
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              size={13}
              className={`text-slate-500 ${isLoading ? "animate-spin" : ""}`}
            />
            <span>รีเฟรช</span>
          </button>
        </header>

        {/* Single-Row Compact Segmented Tab Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 mt-4 mb-4">
          <div
            role="tablist"
            aria-label="หมวดการตั้งค่า"
            className="inline-flex items-center h-9 p-0.5 rounded-lg border border-slate-200 bg-slate-100/70"
          >
            {(
              [
                {
                  id: "announcements",
                  label: `ประกาศหน้าเว็บ (${announcements.length})`,
                  Icon: Megaphone,
                },
                {
                  id: "qrcode",
                  label: "สร้าง QR Code จุดเริ่มต้น",
                  Icon: QrCode,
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

          {activeTab === "announcements" && (
            <button
              type="button"
              onClick={() =>
                setAnnModal({
                  id: null,
                  title: "",
                  message: "",
                  level: "info",
                  is_active: true,
                  images: [],
                  target_building_id: "",
                  schedule_mode: "permanent",
                  starts_at: "",
                  expires_at: "",
                })
              }
              className="h-9 px-3.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus size={14} />
              <span>เพิ่มประกาศใหม่</span>
            </button>
          )}
        </div>

        {/* Tab 1: Announcements */}
        {activeTab === "announcements" && (
          <section className="bg-white border border-slate-200/80 rounded-xl overflow-hidden">
            <div className="px-4 py-2 bg-slate-50/90 border-b border-slate-200/70 text-[11px] font-semibold text-slate-500 tracking-wide flex items-center justify-between">
              <span>แถบประกาศประชาสัมพันธ์หน้าเว็บ</span>
              <span className="tabular-nums font-normal text-slate-400">
                {isLoading ? "กำลังโหลด..." : `${announcements.length} รายการ`}
              </span>
            </div>

            {isLoading ? (
              <div className="divide-y divide-slate-100">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="px-4 py-3.5 flex items-center justify-between gap-4"
                  >
                    <div className="flex-1 space-y-2 min-w-0">
                      <div className="h-3.5 w-48 max-w-full bg-slate-100 rounded animate-pulse" />
                      <div className="h-3 w-80 max-w-full bg-slate-100/70 rounded animate-pulse" />
                    </div>
                    <div className="w-16 h-7 bg-slate-100 rounded-md animate-pulse shrink-0" />
                  </div>
                ))}
              </div>
            ) : announcements.length === 0 ? (
              <div className="py-12 px-4 text-center text-xs text-slate-500 space-y-1">
                <p className="font-medium text-slate-700">
                  ยังไม่มีประกาศในระบบ
                </p>
                <p className="text-slate-400">
                  กดปุ่ม &ldquo;เพิ่มประกาศใหม่&rdquo; เพื่อแสดงข้อความแจ้งเตือนบนหน้าแผนที่ผู้ใช้
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {announcements.map((ann) => {
                  const meta = LEVEL_META[ann.level] || LEVEL_META.info;
                  const annImages = getAnnouncementImages(ann);
                  const linkedBuildingName = ann.target_building_id
                    ? buildingNameById.get(String(ann.target_building_id))
                    : null;
                  return (
                    <div
                      key={ann.id}
                      className="px-4 py-3.5 flex items-start justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                    >
                      {annImages.length > 0 && (
                        <div className="relative w-14 h-14 rounded-lg border border-slate-200 bg-slate-100 overflow-hidden shrink-0 mt-0.5">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={annImages[0]}
                            alt={ann.title}
                            className="w-full h-full object-cover"
                          />
                          {annImages.length > 1 && (
                            <span className="absolute bottom-0.5 right-0.5 px-1 py-0.5 rounded bg-slate-900/75 text-white text-[9px] font-medium tabular-nums leading-none">
                              +{annImages.length - 1}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1.5 font-medium ${meta.textCls}`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotCls}`}
                            />
                            <span>{meta.label}</span>
                          </span>

                          <span className="text-slate-300">·</span>

                          <span
                            className={
                              ann.is_active
                                ? "text-teal-700 font-medium"
                                : "text-slate-400"
                            }
                          >
                            {ann.is_active ? "กำลังแสดง" : "ปิดไว้"}
                          </span>

                          {annImages.length > 0 && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="inline-flex items-center gap-1 text-slate-500 tabular-nums">
                                <Images size={11} className="text-slate-400" />
                                <span>{annImages.length} รูป</span>
                              </span>
                            </>
                          )}

                          {linkedBuildingName && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="inline-flex items-center gap-1 text-slate-600 max-w-[200px]">
                                <MapPin
                                  size={11}
                                  className="text-teal-700 shrink-0"
                                />
                                <span className="truncate">
                                  {linkedBuildingName}
                                </span>
                              </span>
                            </>
                          )}

                          {(() => {
                            const nowMs = Date.now();
                            const startMs = ann.starts_at
                              ? Date.parse(ann.starts_at)
                              : NaN;
                            const isScheduledFuture =
                              !Number.isNaN(startMs) && startMs > nowMs;

                            if (isScheduledFuture && ann.starts_at) {
                              return (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="inline-flex items-center gap-1 text-sky-700 font-medium tabular-nums">
                                    <Clock size={11} className="shrink-0" />
                                    <span>
                                      รอแสดง · {formatThaiShortDateTime(ann.starts_at)}
                                    </span>
                                  </span>
                                  {ann.expires_at && (
                                    <span className="text-slate-400 tabular-nums">
                                      (ลบ {formatThaiShortDateTime(ann.expires_at)})
                                    </span>
                                  )}
                                </>
                              );
                            }

                            if (ann.expires_at) {
                              return (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="inline-flex items-center gap-1 text-amber-700 font-medium tabular-nums">
                                    <Clock size={11} className="shrink-0" />
                                    <span>
                                      หมดอายุ {formatThaiShortDateTime(ann.expires_at)} · ลบอัตโนมัติ
                                    </span>
                                  </span>
                                </>
                              );
                            }

                            return (
                              <>
                                <span className="text-slate-300">·</span>
                                <span className="inline-flex items-center gap-1 text-slate-500">
                                  <Pin size={11} className="text-slate-400 shrink-0" />
                                  <span>แสดงตลอด</span>
                                </span>
                              </>
                            );
                          })()}
                        </div>

                        <h3 className="text-[13.5px] font-semibold text-slate-900 leading-snug">
                          {ann.title?.trim() ? (
                            ann.title
                          ) : (
                            <span className="text-slate-500 font-medium">
                              ประกาศรูปภาพ
                            </span>
                          )}
                        </h3>
                        {ann.message?.trim() && (
                          <p className="text-xs text-slate-500 leading-relaxed max-w-3xl line-clamp-2">
                            {ann.message}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setAnnModal({
                              id: ann.id,
                              title: ann.title,
                              message: ann.message,
                              level: ann.level,
                              is_active: ann.is_active,
                              images: annImages,
                              target_building_id: ann.target_building_id || "",
                              schedule_mode:
                                ann.expires_at || ann.starts_at
                                  ? "timed"
                                  : "permanent",
                              starts_at: ann.starts_at
                                ? toDateTimeLocalValue(ann.starts_at)
                                : "",
                              expires_at: ann.expires_at
                                ? toDateTimeLocalValue(ann.expires_at)
                                : "",
                            })
                          }
                          title="แก้ไขประกาศ"
                          aria-label={`แก้ไขประกาศ ${ann.title}`}
                          className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => requestDeleteAnnouncement(ann)}
                          title="ลบประกาศ"
                          aria-label={`ลบประกาศ ${ann.title}`}
                          className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Tab 2: QR Code Generator */}
        {activeTab === "qrcode" && (
          <section className="bg-white border border-slate-200/80 rounded-xl overflow-visible grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-100">
            <div className="p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  สร้าง QR Code ป้ายจุดเริ่มต้น
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  พิมพ์ติดตามประตูทางเข้าหรือโถงอาคาร เมื่อผู้ป่วยสแกน ระบบจะตั้งจุดเริ่มต้นที่จุดนี้ทันที
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="qr-start-node-select"
                  className="block text-xs font-medium text-slate-700"
                >
                  เลือกอาคารหรือจุดทางเข้า
                </label>
                <SearchableNodeSelect
                  id="qr-start-node-select"
                  nodes={nodes}
                  value={qrNodeId}
                  onChange={setQrNodeId}
                  disabled={isLoading || nodes.length === 0}
                  placeholder={
                    isLoading
                      ? "กำลังโหลดรายการจุดเริ่มต้น..."
                      : "เลือกอาคารหรือจุดทางเข้า"
                  }
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  ที่อยู่เว็บไซต์หลัก
                </label>
                <input
                  type="url"
                  value={qrBaseUrl}
                  onChange={(e) => setQrBaseUrl(e.target.value)}
                  placeholder="https://nav.sakonhospital.go.th"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:border-slate-400 transition-colors"
                />
                {isNonProductionQrUrl && (
                  <div
                    role="status"
                    className="rounded-lg bg-amber-50 border border-amber-200/90 px-2.5 py-2 flex items-start gap-2 text-[11.5px] text-amber-800 leading-snug"
                  >
                    <AlertTriangle
                      size={14}
                      className="text-amber-600 shrink-0 mt-0.5"
                    />
                    <span>
                      URL นี้เป็นลิงก์สำหรับทดสอบ ไม่ควรนำไปพิมพ์ติดป้ายถาวรในโรงพยาบาล
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-1 space-y-2">
                <button
                  type="button"
                  onClick={handleDownloadQrPng}
                  disabled={!qrDataUrl || isExportingQr}
                  className="w-full h-10 px-4 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-2xs"
                >
                  {isExportingQr ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )}
                  <span>
                    {isExportingQr
                      ? "กำลังสร้างไฟล์ภาพความละเอียดสูง..."
                      : "ดาวน์โหลดป้าย QR Code"}
                  </span>
                </button>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  ไฟล์ภาพที่ดาวน์โหลดเป็นความละเอียดสูงระดับพร้อมพิมพ์ มีขนาดและรูปแบบตรงกับตัวอย่างด้านข้างทุกประการ
                </p>
              </div>
            </div>

            <div className="p-6 flex flex-col items-center justify-center gap-3.5 bg-slate-50/50 rounded-b-xl lg:rounded-bl-none lg:rounded-r-xl">
              {/* Printable Hospital Wayfinding Signage Card */}
              <div className="w-full max-w-[360px] mx-auto bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
                {/* Top Brand Header */}
                <div className="relative bg-gradient-to-r from-[#0F766E] to-[#115E59] px-5 py-3.5 text-center">
                  <div className="absolute inset-x-0 top-0 h-[3px] bg-white/15" />
                  <p className="font-heading text-base font-semibold text-white tracking-tight leading-snug">
                    โรงพยาบาลสกลนคร
                  </p>
                  <p className="text-[11.5px] font-medium text-teal-50/90 mt-0.5">
                    ระบบนำทางแผนที่ 3 มิติ
                  </p>
                </div>

                {/* Starting Point Title & QR Frame */}
                <div className="px-6 pt-5 pb-4 flex flex-col items-center text-center">
                  <span className="inline-flex items-center px-3 py-0.5 rounded-full bg-teal-50 border border-teal-100 text-[11px] font-semibold text-[#0F766E] font-heading">
                    จุดเริ่มต้น
                  </span>

                  <h3 className="font-heading text-[18px] font-semibold text-slate-900 mt-2.5 text-center leading-snug break-words w-full">
                    {qrDisplayNodeName}
                  </h3>

                  {/* Centered QR Frame with subtle teal corner scan-guide accents */}
                  <div className="relative mt-4 w-[248px] h-[248px] max-w-full aspect-square rounded-[20px] border border-slate-200 bg-white p-2.5 flex items-center justify-center">
                    {/* Subtle Teal Corner Scan-Guide Brackets */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1.5 left-1.5 w-4 h-4 border-t-[2.5px] border-l-[2.5px] border-teal-500 rounded-tl-[13px]"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1.5 right-1.5 w-4 h-4 border-t-[2.5px] border-r-[2.5px] border-teal-500 rounded-tr-[13px]"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-1.5 right-1.5 w-4 h-4 border-b-[2.5px] border-r-[2.5px] border-teal-500 rounded-br-[13px]"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-1.5 left-1.5 w-4 h-4 border-b-[2.5px] border-l-[2.5px] border-teal-500 rounded-bl-[13px]"
                    />

                    {qrDataUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={qrDataUrl}
                        alt={`QR Code จุดเริ่มต้น ${qrDisplayNodeName}`}
                        className="w-full h-full object-contain rounded-xl"
                      />
                    ) : (
                      <div className="w-full h-full rounded-xl bg-slate-50 flex items-center justify-center">
                        <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                      </div>
                    )}
                  </div>
                </div>

                {/* Bottom Scan Guide */}
                <div className="bg-slate-50 border-t border-slate-100 px-4 py-3 flex items-center justify-center gap-2 text-[12.5px] font-medium text-slate-600">
                  <ScanLine size={15} className="text-[#0F766E] shrink-0" />
                  <span>ใช้กล้องมือถือสแกนเพื่อเริ่มนำทาง</span>
                </div>
              </div>

              {/* Read-only URL Verification & Copy Bar (kept outside printable signage) */}
              <div className="w-full max-w-[360px] mx-auto rounded-xl bg-white border border-slate-200/90 px-3 py-2 flex items-center justify-between gap-2.5 shadow-2xs">
                <code
                  title={qrTargetUrl}
                  className="text-[11px] text-slate-500 font-mono truncate select-all min-w-0"
                >
                  {qrTargetUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyQrLink}
                  className="h-7 px-2.5 rounded-lg bg-slate-50 border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                >
                  {copiedQrLink ? (
                    <>
                      <Check size={12} className="text-[#0F766E]" />
                      <span className="text-[#0F766E]">คัดลอกแล้ว</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} className="text-slate-500" />
                      <span>คัดลอกลิงก์</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Announcement Modal */}
      {annModal && (
        <div className="fixed inset-0 z-[1100] bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200/80 shadow-xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900">
                {annModal.id ? "แก้ไขประกาศ" : "สร้างประกาศใหม่"}
              </h2>
              <button
                type="button"
                onClick={() => setAnnModal(null)}
                aria-label="ปิดหน้าต่าง"
                className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form
              onSubmit={handleSaveAnnouncement}
              className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0"
            >
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  หัวข้อประกาศ (ไม่บังคับหากแนบรูป)
                </label>
                <input
                  type="text"
                  value={annModal.title}
                  onChange={(e) =>
                    setAnnModal({ ...annModal, title: e.target.value })
                  }
                  placeholder="เช่น แจ้งย้ายแผนก, กำหนดการอบรม..."
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400 transition-colors"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  ข้อความประกาศ (ไม่บังคับ)
                </label>
                <textarea
                  rows={3}
                  value={annModal.message}
                  onChange={(e) =>
                    setAnnModal({ ...annModal, message: e.target.value })
                  }
                  placeholder="เว้นว่างได้หากต้องการแสดงเฉพาะโปสเตอร์รูปภาพ"
                  className="w-full p-2.5 rounded-lg border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400 transition-colors"
                />
              </div>

              {/* Optional Multi-Image Attachment (0-5 images) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-700">
                    รูปภาพประกอบ (ไม่บังคับ · สูงสุด {MAX_ANNOUNCEMENT_IMAGES} รูป)
                  </label>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {annModal.images.length}/{MAX_ANNOUNCEMENT_IMAGES}
                  </span>
                </div>

                <input
                  ref={annFileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  onChange={handleAnnouncementFilesSelected}
                  className="hidden"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      isUploadingAnnImages ||
                      annModal.images.length >= MAX_ANNOUNCEMENT_IMAGES
                    }
                    onClick={() => annFileInputRef.current?.click()}
                    className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {isUploadingAnnImages ? (
                      <Loader2 size={13} className="animate-spin text-teal-700" />
                    ) : (
                      <ImagePlus size={13} className="text-slate-500" />
                    )}
                    <span>
                      {isUploadingAnnImages
                        ? `กำลังอัปโหลด (${uploadProgressText})...`
                        : "เลือกรูปภาพ"}
                    </span>
                  </button>
                  <span className="text-[11px] text-slate-400">
                    JPG / PNG / WebP · ย่อขนาดอัตโนมัติ (สูงสุด 1400px)
                  </span>
                </div>

                {annModal.images.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 pt-1">
                    {annModal.images.map((url, idx) => (
                      <div
                        key={`${url}-${idx}`}
                        className="group relative rounded-lg border border-slate-200 bg-slate-50 overflow-hidden"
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
                          <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-slate-900/80 text-white text-[10px] font-medium leading-none">
                            ภาพปก
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => handleRemoveAnnouncementImage(idx)}
                          aria-label={`ลบรูปที่ ${idx + 1}`}
                          title="ลบรูปนี้"
                          className="absolute top-1 right-1 w-5 h-5 rounded-md bg-slate-900/75 hover:bg-rose-600 text-white flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <X size={11} />
                        </button>

                        <div className="flex items-center justify-between border-t border-slate-200/80 bg-white px-1 py-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveAnnouncementImage(idx, -1)}
                            title="เลื่อนไปซ้าย"
                            aria-label="เลื่อนรูปไปซ้าย"
                            className="w-5 h-5 rounded hover:bg-slate-100 disabled:opacity-30 text-slate-600 flex items-center justify-center cursor-pointer disabled:cursor-default"
                          >
                            <ChevronLeft size={12} />
                          </button>

                          {idx > 0 ? (
                            <button
                              type="button"
                              onClick={() => handleSetCoverImage(idx)}
                              title="ตั้งเป็นภาพปก"
                              aria-label="ตั้งเป็นภาพปก"
                              className="w-5 h-5 rounded hover:bg-slate-100 text-slate-500 hover:text-amber-600 flex items-center justify-center cursor-pointer"
                            >
                              <Star size={11} />
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400 font-medium tabular-nums">
                              #1
                            </span>
                          )}

                          <button
                            type="button"
                            disabled={idx === annModal.images.length - 1}
                            onClick={() => handleMoveAnnouncementImage(idx, 1)}
                            title="เลื่อนไปขวา"
                            aria-label="เลื่อนรูปไปขวา"
                            className="w-5 h-5 rounded hover:bg-slate-100 disabled:opacity-30 text-slate-600 flex items-center justify-center cursor-pointer disabled:cursor-default"
                          >
                            <ChevronRight size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Target Building Link */}
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  ผูกกับอาคารปลายทาง (ไม่บังคับ)
                </label>
                <select
                  value={annModal.target_building_id}
                  onChange={(e) =>
                    setAnnModal({
                      ...annModal,
                      target_building_id: e.target.value,
                    })
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400 transition-colors"
                >
                  <option value="">-- ไม่ผูกอาคาร --</option>
                  {buildingNodes.map((b) => (
                    <option key={`ann-bldg-${b.id}`} value={String(b.id)}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-400">
                  ผู้ป่วยสามารถกดปุ่มจากประกาศเพื่อพาไปยังตำแหน่งอาคารบนแผนที่ 3D ได้ทันที
                </p>
              </div>

              {/* Visual Severity Picker & Live Public Preview */}
              {(() => {
                const selectedSeverity =
                  LEVEL_META[annModal.level] || LEVEL_META.info;
                const previewTitle =
                  annModal.title.trim() || "หัวข้อประกาศโรงพยาบาล";
                const previewMessage = annModal.message.trim();

                return (
                  <div className="space-y-2.5">
                    <label className="block text-xs font-medium text-slate-700">
                      ระดับความสำคัญ
                    </label>

                    <div
                      role="radiogroup"
                      aria-label="ระดับความสำคัญ"
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                    >
                      {SEVERITY_OPTIONS.map((opt) => {
                        const isSelected = annModal.level === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            onClick={() =>
                              setAnnModal({ ...annModal, level: opt.value })
                            }
                            className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              isSelected
                                ? `${opt.tintBgCls} ${opt.borderCls}`
                                : "bg-white border-slate-200/80 hover:border-slate-300 hover:bg-slate-50/70"
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${opt.dotCls}`}
                              />
                              <span
                                className={`text-xs font-semibold leading-tight ${
                                  isSelected ? opt.textCls : "text-slate-800"
                                }`}
                              >
                                {opt.label}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                              {opt.hint}
                            </p>
                          </button>
                        );
                      })}
                    </div>

                    {/* Compact Live Preview matching Public Announcement Card */}
                    <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-600">
                          ตัวอย่างการแสดงผลหน้าผู้ใช้
                        </span>
                        <span className="text-slate-400">
                          อัปเดตตามระดับและข้อความที่พิมพ์
                        </span>
                      </div>

                      <div className="rounded-xl bg-white border border-slate-200/80 shadow-[0_2px_10px_rgba(15,23,42,0.06)] overflow-hidden">
                        <div
                          className={`h-[3px] w-full ${selectedSeverity.barCls}`}
                        />
                        <div className="px-3 pt-2 pb-1 flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium leading-tight ${selectedSeverity.tintBgCls} ${selectedSeverity.borderCls} ${selectedSeverity.textCls}`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${selectedSeverity.dotCls}`}
                            />
                            <span>{selectedSeverity.publicLabel}</span>
                          </span>
                          <X size={13} className="text-slate-300 shrink-0" />
                        </div>
                        <div className="px-3 pb-2.5 space-y-0.5">
                          <p
                            className={`text-[13px] font-semibold leading-snug truncate ${
                              annModal.title.trim()
                                ? "text-slate-900"
                                : "text-slate-400"
                            }`}
                          >
                            {previewTitle}
                          </p>
                          {previewMessage ? (
                            <p className="text-xs text-slate-600 leading-relaxed line-clamp-2 whitespace-pre-line">
                              {previewMessage}
                            </p>
                          ) : (
                            <p className="text-xs text-slate-400 leading-relaxed truncate">
                              ข้อความรายละเอียดประกาศจะแสดงในส่วนนี้
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Permanent vs. Auto-Expiring Schedule Selector */}
              <div className="space-y-2.5 pt-1 border-t border-slate-100">
                <label className="block text-xs font-medium text-slate-700">
                  ระยะเวลาการแสดงผล
                </label>

                <div
                  role="radiogroup"
                  aria-label="ระยะเวลาการแสดงผล"
                  className="grid grid-cols-1 sm:grid-cols-2 gap-1 p-0.5 rounded-lg border border-slate-200 bg-slate-100/80"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={annModal.schedule_mode === "permanent"}
                    onClick={() =>
                      setAnnModal({
                        ...annModal,
                        schedule_mode: "permanent",
                        starts_at: "",
                        expires_at: "",
                      })
                    }
                    className={`h-8 px-2.5 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      annModal.schedule_mode === "permanent"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Pin size={14} className="shrink-0" />
                    <span>แสดงตลอด (จนกว่าจะลบเอง)</span>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={annModal.schedule_mode === "timed"}
                    onClick={() =>
                      setAnnModal((prev) => {
                        if (!prev) return prev;
                        const defaultExp =
                          prev.expires_at ||
                          toDateTimeLocalValue(
                            new Date(Date.now() + 24 * 3600_000)
                          );
                        return {
                          ...prev,
                          schedule_mode: "timed",
                          expires_at: defaultExp,
                        };
                      })
                    }
                    className={`h-8 px-2.5 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      annModal.schedule_mode === "timed"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Clock size={14} className="shrink-0" />
                    <span>ตั้งเวลาหมดอายุอัตโนมัติ</span>
                  </button>
                </div>

                {annModal.schedule_mode === "timed" && (
                  <div className="space-y-2.5 rounded-lg border border-slate-200/80 bg-slate-50/60 p-3">
                    {/* Quick Duration Preset Chips */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 mr-0.5">
                        ตั้งด่วน:
                      </span>
                      {DURATION_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => handleApplyDurationPreset(preset.hours)}
                          className="h-7 px-2.5 rounded-md border border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-[11px] font-medium text-slate-700 transition-colors cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    {/* Start & Expiry Datetime Inputs */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600">
                          เริ่มแสดง (ไม่บังคับ · เว้นว่างเพื่อแสดงทันที)
                        </label>
                        <input
                          type="datetime-local"
                          step={60}
                          value={annModal.starts_at}
                          onChange={(e) =>
                            setAnnModal({
                              ...annModal,
                              starts_at: e.target.value,
                            })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400 transition-colors"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600">
                          หมดอายุและลบอัตโนมัติ *
                        </label>
                        <input
                          type="datetime-local"
                          step={60}
                          required
                          value={annModal.expires_at}
                          onChange={(e) =>
                            setAnnModal({
                              ...annModal,
                              expires_at: e.target.value,
                            })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400 transition-colors"
                        />
                      </div>
                    </div>

                    <p className="flex items-start gap-1.5 text-[11px] text-slate-500 leading-snug">
                      <Info size={12} className="text-slate-400 shrink-0 mt-0.5" />
                      <span>
                        เมื่อถึงเวลาหมดอายุ ประกาศและรูปภาพที่แนบจะถูกลบออกจากระบบอัตโนมัติ
                      </span>
                    </p>
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={annModal.is_active}
                  onChange={(e) =>
                    setAnnModal({ ...annModal, is_active: e.target.checked })
                  }
                  className="w-3.5 h-3.5 accent-[#0F766E]"
                />
                <span>เปิดแสดงประกาศทันที</span>
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAnnModal(null)}
                  className="h-8 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 transition-colors cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSaving || isUploadingAnnImages}
                  className="h-8 px-4 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {isSaving && <Loader2 size={13} className="animate-spin" />}
                  <span>บันทึกประกาศ</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
