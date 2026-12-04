"use client";

import { Fragment } from "react";
import { useLanguage, type AppLanguage } from "@/contexts/LanguageContext";

const OPTIONS: { id: AppLanguage; label: string; aria: string }[] = [
  { id: "th", label: "ไทย", aria: "เปลี่ยนเป็นภาษาไทย" },
  { id: "en", label: "EN", aria: "Switch to English" },
];

interface LanguageToggleProps {
  className?: string;
  /** Switch to high-contrast white typography over dark backgrounds (e.g., satellite map). */
  isDarkBackground?: boolean;
}

/**
 * Minimalist pure-typographic TH / EN language switcher with no container pill.
 */
export default function LanguageToggle({
  className = "",
  isDarkBackground = false,
}: LanguageToggleProps) {
  const { lang, setLang, t } = useLanguage();

  return (
    <div
      role="group"
      aria-label={t("เลือกภาษา", "Select language")}
      className={`pointer-events-auto inline-flex items-center gap-1.5 bg-transparent select-none ${
        isDarkBackground
          ? "drop-shadow-[0_1px_3px_rgba(15,23,42,0.75)]"
          : "drop-shadow-[0_1px_2px_rgba(255,255,255,0.95)]"
      } ${className}`}
    >
      {OPTIONS.map((opt, idx) => {
        const active = lang === opt.id;
        return (
          <Fragment key={opt.id}>
            {idx > 0 && (
              <span
                aria-hidden="true"
                className={`text-xs font-light leading-none ${
                  isDarkBackground ? "text-white/40" : "text-slate-300"
                }`}
              >
                /
              </span>
            )}
            <button
              type="button"
              aria-pressed={active}
              aria-label={opt.aria}
              title={opt.aria}
              onClick={() => setLang(opt.id)}
              className={`px-1.5 py-1.5 text-[13px] leading-none transition-colors cursor-pointer rounded-sm focus:outline-none focus-visible:ring-2 ${
                isDarkBackground
                  ? "focus-visible:ring-white/80"
                  : "focus-visible:ring-teal-500/60"
              } ${
                active
                  ? isDarkBackground
                    ? "font-semibold text-white relative after:content-[''] after:absolute after:left-1.5 after:right-1.5 after:bottom-0.5 after:h-[2px] after:rounded-full after:bg-white"
                    : "font-semibold text-teal-700 relative after:content-[''] after:absolute after:left-1.5 after:right-1.5 after:bottom-0.5 after:h-[2px] after:rounded-full after:bg-teal-700"
                  : isDarkBackground
                    ? "font-medium text-white/65 hover:text-white"
                    : "font-medium text-slate-400 hover:text-slate-700"
              }`}
            >
              {opt.label}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}
