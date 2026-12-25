"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  Building2,
  ChevronRight,
  Globe,
  HelpCircle,
  Megaphone,
  MessageSquarePlus,
  Navigation,
  Palette,
  PhoneCall,
  QrCode,
  Search,
  Shield,
  X,
} from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";

interface HospitalMenuDrawerProps {
  open: boolean;
  activeAnnouncementsCount: number;
  onClose: () => void;
  onOpenBuildings: () => void;
  onOpenServices: () => void;
  onOpenAnnouncements: () => void;
  onOpenColorLegend: () => void;
  onOpenFeedback: () => void;
}

export default function HospitalMenuDrawer({
  open,
  activeAnnouncementsCount,
  onClose,
  onOpenBuildings,
  onOpenServices,
  onOpenAnnouncements,
  onOpenColorLegend,
  onOpenFeedback,
}: HospitalMenuDrawerProps) {
  const { lang, setLang, t } = useLanguage();
  const [mounted, setMounted] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Lock background scroll while drawer or quick guide modal is open, restoring cleanly on close/unmount
  useEffect(() => {
    if (!open && !guideOpen) return;
    if (typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open, guideOpen]);

  // Close drawer or quick guide modal on Escape key
  useEffect(() => {
    if (!open && !guideOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (guideOpen) {
          setGuideOpen(false);
        } else if (open) {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, guideOpen, onClose]);

  if (!mounted || typeof document === "undefined") {
    return null;
  }

  const rowClassName =
    "group w-full px-3 py-2.5 rounded-lg flex items-center justify-between text-left text-[13.5px] font-medium text-slate-700 hover:bg-slate-100/80 hover:text-slate-950 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30";
  const iconClassName =
    "w-[18px] h-[18px] text-slate-500 group-hover:text-teal-700 transition-colors shrink-0";

  return createPortal(
    <>
      {/* Slide-Over Left Drawer */}
      <div
        aria-hidden={!open}
        className={`fixed inset-0 z-[850] transition-opacity duration-200 ease-out ${open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          }`}
      >
        {/* Subtle Translucent Backdrop */}
        <div
          onClick={onClose}
          className="absolute inset-0 bg-slate-900/35 md:bg-slate-900/30 md:backdrop-blur-[2px]"
        />

        {/* Drawer Panel */}
        <aside
          role="dialog"
          aria-modal="true"
          aria-label={t("เมนูหลักโรงพยาบาลสกลนคร", "Sakon Nakhon Hospital Menu")}
          className={`fixed inset-y-0 left-0 w-[300px] sm:w-[320px] max-w-[86vw] bg-white shadow-[0_12px_40px_rgba(15,23,42,0.14)] border-r border-slate-200/80 flex flex-col transition-transform duration-200 ease-out ${open ? "translate-x-0" : "-translate-x-full"
            }`}
        >
          {/* Minimal White Brand Header */}
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/sakon-hospital-logo.png"
                alt={t("รพ.สกลนคร", "Sakon Nakhon Hospital")}
                className="w-7 h-7 object-contain shrink-0"
              />
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-slate-900 leading-tight truncate">
                  {t("รพ.สกลนคร", "Sakon Nakhon Hospital")}
                </div>
                <div className="text-xs text-slate-500 leading-snug truncate mt-0.5">
                  {t("แผนที่นำทางโรงพยาบาล สกลนคร", "3D Wayfinding Map")}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={t("ปิดเมนู", "Close menu")}
              className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <X className="w-[18px] h-[18px]" strokeWidth={1.75} />
            </button>
          </div>

          {/* Scrollable Menu Groups */}
          <nav
            aria-label={t("รายการเมนู", "Navigation menu")}
            className="flex-1 overflow-y-auto px-3 py-3.5"
          >
            {/* Group 1: Hospital Directory & Services */}
            <div className="text-[11px] font-semibold text-slate-400 tracking-wide px-3 mb-1.5 mt-0">
              {t("ข้อมูลและบริการโรงพยาบาล", "Hospital & Services")}
            </div>

            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBuildings();
                }}
                className={rowClassName}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Building2 className={iconClassName} strokeWidth={1.75} />
                  <span className="truncate">
                    {t("อาคารและแผนกทั้งหมด", "All Buildings & Departments")}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenServices();
                }}
                className={rowClassName}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <PhoneCall className={iconClassName} strokeWidth={1.75} />
                  <span className="truncate">
                    {t("จุดบริการและสายด่วน", "Services & Hotlines")}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAnnouncements();
                }}
                className={rowClassName}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Megaphone className={iconClassName} strokeWidth={1.75} />
                  <span className="truncate">
                    {t("ประกาศจากโรงพยาบาล", "Hospital Announcements")}
                  </span>
                </span>
                {activeAnnouncementsCount > 0 && (
                  <span className="text-[11px] font-medium tabular-nums bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded-md shrink-0">
                    {activeAnnouncementsCount}
                  </span>
                )}
              </button>
            </div>

            {/* Subtle Divider */}
            <div className="border-t border-slate-100 my-3" />

            {/* Group 2: Map & Help */}
            <div className="text-[11px] font-semibold text-slate-400 tracking-wide px-3 mb-1.5">
              {t("แผนที่และการช่วยเหลือ", "Map & Help")}
            </div>

            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenColorLegend();
                }}
                className={rowClassName}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Palette className={iconClassName} strokeWidth={1.75} />
                  <span className="truncate">
                    {t("คำอธิบายสีอาคาร", "Building Color Legend")}
                  </span>
                </span>
              </button>

              {/* Inline Language Switcher Row */}
              <div className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-[13.5px] font-medium text-slate-700">
                <span className="flex items-center gap-3 min-w-0">
                  <Globe
                    className="w-[18px] h-[18px] text-slate-500 shrink-0"
                    strokeWidth={1.75}
                  />
                  <span className="truncate">
                    {t("ภาษา / Language", "Language / ภาษา")}
                  </span>
                </span>

                <div
                  role="group"
                  aria-label={t("เลือกภาษา", "Select language")}
                  className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setLang("th")}
                    aria-pressed={lang === "th"}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${lang === "th"
                        ? "bg-teal-700 text-white shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    ไทย
                  </button>
                  <button
                    type="button"
                    onClick={() => setLang("en")}
                    aria-pressed={lang === "en"}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${lang === "en"
                        ? "bg-teal-700 text-white shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    EN
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  setGuideOpen(true);
                }}
                className={rowClassName}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <HelpCircle className={iconClassName} strokeWidth={1.75} />
                  <span className="truncate">
                    {t("วิธีใช้งานเบื้องต้น", "Quick Start Guide")}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFeedback();
                }}
                className={rowClassName}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <MessageSquarePlus
                    className={iconClassName}
                    strokeWidth={1.75}
                  />
                  <span className="truncate">
                    {t("ข้อเสนอแนะ", "Feedback & Report")}
                  </span>
                </span>
              </button>
            </div>
          </nav>

          {/* Group 3: Pinned Subtle Footer */}
          <div className="mt-auto px-4 py-3.5 border-t border-slate-100 bg-slate-50/50 shrink-0">
            <Link
              href="/admin"
              onClick={onClose}
              className="text-xs font-medium text-slate-500 hover:text-teal-700 flex items-center justify-between py-1 transition-colors"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Shield className="w-[15px] h-[15px] shrink-0" strokeWidth={1.75} />
                <span className="truncate">
                  {t("สำหรับเจ้าหน้าที่ (ผู้ดูแลระบบ)", "Staff Portal (Admin)")}
                </span>
              </span>
              <ChevronRight className="w-[14px] h-[14px] shrink-0" strokeWidth={1.75} />
            </Link>
          </div>
        </aside>
      </div>

      {/* Lightweight 3-Step Quick Guide Modal */}
      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("วิธีใช้งานเบื้องต้น", "Quick Start Guide")}
          className="fixed inset-0 z-[860] flex items-center justify-center p-4"
        >
          <div
            onClick={() => setGuideOpen(false)}
            className="absolute inset-0 bg-slate-900/40 md:bg-slate-900/35 md:backdrop-blur-[2px]"
          />

          <div className="relative w-full max-w-[380px] rounded-2xl bg-white border border-slate-200/80 shadow-[0_16px_48px_rgba(15,23,42,0.18)] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900 leading-tight">
                  {t("วิธีใช้งานเบื้องต้น", "Quick Start Guide")}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    "นำทางภายในโรงพยาบาลสกลนครได้ใน 3 ขั้นตอน",
                    "Navigate Sakon Nakhon Hospital in 3 simple steps"
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label={t("ปิดคู่มือ", "Close guide")}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <X className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </button>
            </div>

            <ol className="px-5 py-4 space-y-4">
              <li className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-full border border-slate-200 bg-slate-50 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <Search className="w-3.5 h-3.5" strokeWidth={1.9} />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-slate-900">
                    {t("1. ค้นหาตึกหรือแผนก", "1. Search a building or department")}
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed mt-0.5">
                    {t(
                      "พิมพ์ชื่ออาคาร ชื่อคลินิก ในช่องค้นหา หรือแตะปุ่มลัดด้านบนเพื่อดูตำแหน่งบนแผนที่ 3D",
                      "Type a building or clinic name in the search bar, or tap the quick pills above."
                    )}
                  </p>
                </div>
              </li>

              <li className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-full border border-slate-200 bg-slate-50 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <Navigation className="w-3.5 h-3.5" strokeWidth={1.9} />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-slate-900">
                    {t(
                      "2. ดูเส้นทางหรือจำลองเดิน 3D",
                      "2. Preview route or 3D walkthrough"
                    )}
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed mt-0.5">
                    {t(
                      "ตรวจสอบระยะทาง เวลาเดิน และจุดสังเกตระหว่างทาง หรือกดจำลองเดิน 3D เพื่อดูภาพรวมก่อนออกเดิน",
                      "Review distance, walking time, and landmarks, or play the 3D tour before walking."
                    )}
                  </p>
                </div>
              </li>

              <li className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-full border border-slate-200 bg-slate-50 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <QrCode className="w-3.5 h-3.5" strokeWidth={1.9} />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-slate-900">
                    {t(
                      "3. กดเริ่มนำทางจริง / สแกน QR",
                      "3. Start live navigation or scan QR"
                    )}
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed mt-0.5">
                    {t(
                      "กดเริ่มนำทางตามเส้นสีฟ้า หรือสแกนป้าย QR ประจำจุดใต้อาคารเพื่อตั้งจุดเริ่มต้นได้แม่นยำ",
                      "Follow the blue path with live guidance, or scan a hospital QR sign to lock your starting point."
                    )}
                  </p>
                </div>
              </li>
            </ol>

            <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/50 flex justify-end">
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {t("เข้าใจแล้ว", "Got it")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body
  );
}
