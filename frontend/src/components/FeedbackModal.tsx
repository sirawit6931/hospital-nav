"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import axios from "axios";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MessageSquarePlus,
  Send,
  X,
} from "lucide-react";
import { extractApiError } from "@/lib/api";
import { submitPublicFeedback } from "@/lib/feedback";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  countUnicodeChars,
  FEEDBACK_MAX_MESSAGE_LENGTH,
  getFeedbackRateLimitMessage,
  validateFeedbackForm,
  type FeedbackFormValidationErrors,
} from "@/utils/feedbackHelpers";

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
}

export default function FeedbackModal({ open, onClose }: FeedbackModalProps) {
  const { lang, t } = useLanguage();
  const [mounted, setMounted] = useState(false);

  const [message, setMessage] = useState("");
  const [honeypot, setHoneypot] = useState("");

  const [fieldErrors, setFieldErrors] = useState<FeedbackFormValidationErrors>(
    {}
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const resetForm = useCallback(() => {
    setMessage("");
    setHoneypot("");
    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(false);
    setSubmitted(false);
  }, []);

  // Always reset form, errors, and success view whenever the modal closes or re-opens
  useEffect(() => {
    if (!open) {
      resetForm();
    }
  }, [open, resetForm]);

  const handleRequestClose = useCallback(() => {
    if (submitting) return;
    resetForm();
    onClose();
  }, [submitting, resetForm, onClose]);

  // Lock background scroll while open
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Support Escape key to close (blocked while submitting)
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (!submitting) {
          handleRequestClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, submitting, handleRequestClose]);

  const charCount = useMemo(() => countUnicodeChars(message), [message]);
  const isOverLimit = charCount > FEEDBACK_MAX_MESSAGE_LENGTH;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setSubmitError(null);
    const validation = validateFeedbackForm({ message }, lang);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      await submitPublicFeedback({
        message: validation.trimmedMessage,
        category: "suggestion",
        lang,
        website: honeypot,
      });

      setSubmitted(true);
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 429) {
        setSubmitError(getFeedbackRateLimitMessage(lang));
      } else {
        setSubmitError(
          extractApiError(
            err,
            t(
              "ไม่สามารถส่งข้อเสนอแนะได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง",
              "Unable to submit feedback right now. Please try again."
            ),
            lang
          )
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!mounted || !open || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("ข้อเสนอแนะและแจ้งปัญหา", "Feedback & Issue Report")}
      className="fixed inset-0 z-[870] flex items-center justify-center p-3 sm:p-4"
    >
      {/* Backdrop */}
      <div
        onClick={handleRequestClose}
        className="absolute inset-0 bg-slate-900/45 md:backdrop-blur-[2px]"
      />

      {/* Modal Panel */}
      <div className="relative w-full max-w-[460px] max-h-[92dvh] rounded-2xl bg-[#F9FAF8] border border-slate-200/90 shadow-[0_20px_56px_rgba(15,23,42,0.2)] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-white border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-100 text-[#0D665F] flex items-center justify-center shrink-0">
              <MessageSquarePlus className="w-[18px] h-[18px]" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-slate-900 leading-tight truncate">
                {t("ข้อเสนอแนะและแจ้งปัญหา", "Feedback & Issue Report")}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {t(
                  "ช่วยพัฒนาแผนที่นำทาง รพ.สกลนคร ให้แม่นยำยิ่งขึ้น",
                  "Help us improve Sakon Nakhon Hospital wayfinding"
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRequestClose}
            disabled={submitting}
            aria-label={t("ปิดหน้าต่าง", "Close modal")}
            className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </button>
        </div>

        {/* Success View */}
        {submitted ? (
          <div className="px-6 py-8 bg-white flex flex-col items-center text-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" strokeWidth={2} />
            </div>
            <div className="space-y-1 max-w-xs">
              <h3 className="text-base font-semibold text-slate-900">
                {t("ขอบคุณสำหรับข้อเสนอแนะ", "Thank you for your feedback")}
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                {t(
                  "ระบบได้รับข้อมูลเรียบร้อยแล้ว เจ้าหน้าที่จะนำไปตรวจสอบและปรับปรุงแผนที่นำทางต่อไป",
                  "Your report has been received. Our team will review it to keep the hospital map accurate."
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={handleRequestClose}
              className="mt-3 h-10 px-6 rounded-xl bg-[#0D665F] hover:bg-[#0A524C] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {t("ปิดหน้าต่าง", "Close")}
            </button>
          </div>
        ) : (
          /* Form Body */
          <form
            onSubmit={handleSubmit}
            noValidate
            className="flex flex-col min-h-0"
          >
            <div className="overflow-y-auto px-5 py-4 space-y-3.5">
              {/* Honeypot Field (hidden from real users & screen readers) */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="feedback-website-hp">Website</label>
                <input
                  id="feedback-website-hp"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                />
              </div>

              {/* Error Banner */}
              {submitError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-rose-800"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{submitError}</span>
                </div>
              )}

              {/* Details Textarea */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="feedback-message-input"
                    className="text-xs font-semibold text-slate-700"
                  >
                    {t("รายละเอียด", "Details")}{" "}
                    <span className="text-rose-500">*</span>
                  </label>
                  <span
                    className={`text-[11px] tabular-nums font-medium ${
                      isOverLimit ? "text-rose-600" : "text-slate-400"
                    }`}
                  >
                    {charCount}/{FEEDBACK_MAX_MESSAGE_LENGTH}
                  </span>
                </div>
                <textarea
                  id="feedback-message-input"
                  rows={5}
                  disabled={submitting}
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    if (fieldErrors.message) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        message: undefined,
                      }));
                    }
                  }}
                  placeholder={t(
                    "ระบุรายละเอียด เช่น ชื่อคลินิกที่ย้ายชั้น จุดทางเดินที่ปิดชั่วคราว หรือข้อเสนอแนะเพิ่มเติม (อย่างน้อย 5 ตัวอักษร)",
                    "Describe the issue or suggestion, e.g. relocated clinic, blocked walkway, or idea (at least 5 characters)"
                  )}
                  className={`w-full px-3.5 py-2.5 rounded-xl border bg-white text-xs sm:text-[13px] text-slate-800 placeholder:text-slate-400 leading-relaxed resize-y min-h-[120px] focus:outline-none focus:ring-2 transition-colors ${
                    fieldErrors.message || isOverLimit
                      ? "border-rose-300 focus:border-rose-500 focus:ring-rose-500/15"
                      : "border-slate-200 focus:border-[#0D665F] focus:ring-[#0D665F]/15"
                  }`}
                />
                {fieldErrors.message && (
                  <p className="text-[11px] text-rose-600 font-medium">
                    {fieldErrors.message}
                  </p>
                )}
              </div>
            </div>

            {/* Footer Action Bar */}
            <div className="px-5 py-3.5 bg-white border-t border-slate-100 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={handleRequestClose}
                className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs sm:text-[13px] font-medium text-slate-700 transition-colors cursor-pointer"
              >
                {t("ยกเลิก", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={submitting || isOverLimit}
                className="h-10 px-5 rounded-xl bg-[#0D665F] hover:bg-[#0A524C] disabled:opacity-60 text-white text-xs sm:text-[13px] font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer shadow-xs"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t("กำลังส่ง...", "Submitting...")}</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>{t("ส่งข้อเสนอแนะ", "Submit Feedback")}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
