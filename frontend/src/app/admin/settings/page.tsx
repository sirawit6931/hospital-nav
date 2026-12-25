"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Download,
  Images,
  Loader2,
  MapPin,
  Megaphone,
  Pencil,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  Trash2,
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
import AnnouncementEditorModal, {
  ANNOUNCEMENT_LEVEL_META,
  MAX_ANNOUNCEMENT_IMAGES,
  type AnnouncementFormState,
} from "@/components/admin/AnnouncementEditorModal";
import {
  detectMatchingDurationPreset,
  parseLocalDateTimeInput,
  toDateTimeLocalValue,
} from "@/utils/announcementSchedule";

type SettingsTab = "announcements" | "qrcode";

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

export default function AdminSettingsPage() {
  const router = useRouter();
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState<SettingsTab>("announcements");
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [annModal, setAnnModal] = useState<AnnouncementFormState | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingAnnImages, setIsUploadingAnnImages] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState("");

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
    const parsedStart = isTimed
      ? parseLocalDateTimeInput(annModal.starts_at)
      : null;
    const parsedExpiry = isTimed
      ? parseLocalDateTimeInput(annModal.expires_at)
      : null;

    if (isTimed && !parsedExpiry) {
      showToast("error", "กรุณาระบุวันเวลาหมดอายุอัตโนมัติ");
      return;
    }
    if (
      isTimed &&
      parsedStart &&
      parsedExpiry &&
      parsedExpiry.getTime() <= parsedStart.getTime()
    ) {
      showToast("error", "เวลาหมดอายุต้องอยู่หลังเวลาเริ่มแสดง");
      return;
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
        starts_at: isTimed && parsedStart ? parsedStart.toISOString() : null,
        expires_at: isTimed && parsedExpiry ? parsedExpiry.toISOString() : null,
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
                  active_preset: "24h",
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
                  const meta =
                    ANNOUNCEMENT_LEVEL_META[ann.level] ||
                    ANNOUNCEMENT_LEVEL_META.info;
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
                              active_preset:
                                ann.expires_at || ann.starts_at
                                  ? detectMatchingDurationPreset(
                                      ann.starts_at ?? null,
                                      ann.expires_at ?? null
                                    )
                                  : "24h",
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
        <AnnouncementEditorModal
          form={annModal}
          buildingNodes={buildingNodes}
          isSaving={isSaving}
          isUploadingImages={isUploadingAnnImages}
          uploadProgressText={uploadProgressText}
          onChange={(updater) =>
            setAnnModal((prev) => {
              if (!prev) return prev;
              return typeof updater === "function" ? updater(prev) : updater;
            })
          }
          onClose={() => setAnnModal(null)}
          onSubmit={handleSaveAnnouncement}
          onFilesSelected={handleAnnouncementFilesSelected}
          onSetCoverImage={handleSetCoverImage}
          onMoveImage={handleMoveAnnouncementImage}
          onRemoveImage={handleRemoveAnnouncementImage}
        />
      )}
    </div>
  );
}
