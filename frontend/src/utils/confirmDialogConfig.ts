export type ConfirmVariant = "danger" | "warning" | "primary" | "info";

export type NormalizedConfirmVariant = "danger" | "warning" | "primary";

export type ConfirmIconKey = "trash" | "alert" | "logout" | "check" | "help";

export interface ConfirmVariantConfig {
  normalizedVariant: NormalizedConfirmVariant;
  iconKey: ConfirmIconKey;
  iconWrapClass: string;
  confirmButtonClass: string;
  defaultConfirmLabel: string;
}

export const CONFIRM_DIALOG_CLASSES = {
  backdrop: "bg-slate-900/45 backdrop-blur-xs",
  panel:
    "w-full max-w-[440px] rounded-2xl bg-white border border-[#D4DDD8] p-6 shadow-[0_20px_50px_rgba(15,23,42,0.18)]",
  headerRow: "flex items-start gap-3.5",
  iconBox:
    "w-10 h-10 rounded-xl border flex items-center justify-center shrink-0",
  title:
    "min-w-0 flex-1 text-[19px] font-bold text-[#15221E] leading-snug pt-1.5",
  description:
    "mt-3 text-[15px] text-[#475569] leading-relaxed whitespace-pre-line",
  footer: "mt-6 flex items-center justify-end gap-2.5",
  cancelButton:
    "min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[15px] font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-50",
  confirmButtonBase:
    "min-h-[42px] px-5 py-2.5 rounded-xl text-[15px] font-semibold text-white shadow-xs transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60",
} as const;

const VARIANT_CONFIG_MAP: Record<
  NormalizedConfirmVariant,
  Omit<ConfirmVariantConfig, "normalizedVariant">
> = {
  danger: {
    iconKey: "trash",
    iconWrapClass: "bg-rose-50 border-rose-200 text-rose-600",
    confirmButtonClass: "bg-rose-600 hover:bg-rose-700",
    defaultConfirmLabel: "ยืนยันการลบ",
  },
  warning: {
    iconKey: "alert",
    iconWrapClass: "bg-amber-50 border-amber-200 text-amber-600",
    confirmButtonClass: "bg-amber-600 hover:bg-amber-700",
    defaultConfirmLabel: "ยืนยันดำเนินการ",
  },
  primary: {
    iconKey: "check",
    iconWrapClass: "bg-[#E6F3EF] border-[#BFE0D7] text-[#0D665F]",
    confirmButtonClass: "bg-[#0D665F] hover:bg-[#0A524C]",
    defaultConfirmLabel: "ยืนยัน",
  },
};

export function resolveConfirmVariant(
  variant?: ConfirmVariant
): NormalizedConfirmVariant {
  if (!variant) return "danger";
  if (variant === "info") return "primary";
  return variant;
}

export function getConfirmVariantConfig(
  variant?: ConfirmVariant,
  icon?: ConfirmIconKey
): ConfirmVariantConfig {
  const normalizedVariant = resolveConfirmVariant(variant);
  const base = VARIANT_CONFIG_MAP[normalizedVariant];
  return {
    normalizedVariant,
    ...base,
    iconKey: icon ?? base.iconKey,
  };
}
