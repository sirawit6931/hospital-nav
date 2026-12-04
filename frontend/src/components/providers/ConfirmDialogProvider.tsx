"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Trash2,
} from "lucide-react";

export type ConfirmVariant = "danger" | "warning" | "primary";

export interface ConfirmOptions {
  title: string;
  description: ReactNode;
  variant?: ConfirmVariant;
  confirmLabel?: string;
  cancelLabel?: string;
  /**
   * Optional async action executed while the confirm button shows a loading
   * spinner. The modal stays open until the promise settles.
   */
  onConfirm?: () => Promise<void> | void;
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

const VARIANT_STYLES: Record<
  ConfirmVariant,
  {
    iconWrap: string;
    confirmBtn: string;
    Icon: typeof Trash2;
    defaultConfirmLabel: string;
  }
> = {
  danger: {
    iconWrap: "bg-red-50 border border-red-100 text-red-600",
    confirmBtn: "bg-red-600 hover:bg-red-700 text-white shadow-sm",
    Icon: Trash2,
    defaultConfirmLabel: "ยืนยันการลบ",
  },
  warning: {
    iconWrap: "bg-amber-50 border border-amber-100 text-amber-600",
    confirmBtn: "bg-amber-600 hover:bg-amber-700 text-white shadow-sm",
    Icon: AlertTriangle,
    defaultConfirmLabel: "ยืนยันดำเนินการ",
  },
  primary: {
    iconWrap: "bg-teal-50 border border-teal-100 text-teal-600",
    confirmBtn: "bg-[#0F766E] hover:bg-[#115E59] text-white shadow-sm",
    Icon: CheckCircle2,
    defaultConfirmLabel: "ยืนยัน",
  },
};

export function ConfirmDialogProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const resolverRef = useRef<((accepted: boolean) => void) | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const closeWithResult = useCallback((accepted: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOptions(null);
    setIsLoading(false);
    resolve?.(accepted);
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && typeof prev.focus === "function") {
      requestAnimationFrame(() => prev.focus());
    }
  }, []);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    // If another dialog was somehow open, cancel it cleanly first
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setOptions(opts);
    setIsLoading(false);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  // Auto-focus cancel button for safety, handle Escape & Tab focus trapping
  useEffect(() => {
    if (!options) return;
    requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isLoading) {
        e.preventDefault();
        closeWithResult(false);
        return;
      }

      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (
            document.activeElement === first ||
            !dialogRef.current.contains(document.activeElement)
          ) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (
            document.activeElement === last ||
            !dialogRef.current.contains(document.activeElement)
          ) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [options, isLoading, closeWithResult]);

  const handleConfirmClick = async () => {
    if (!options || isLoading) return;
    if (options.onConfirm) {
      setIsLoading(true);
      try {
        await options.onConfirm();
        closeWithResult(true);
      } catch {
        // Caller handles error toast; close dialog cleanly
        closeWithResult(false);
      }
      return;
    }
    closeWithResult(true);
  };

  const variant: ConfirmVariant = options?.variant ?? "danger";
  const style = VARIANT_STYLES[variant];
  const Icon = style.Icon;

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}

      {options && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          aria-describedby="confirm-dialog-desc"
          className="fixed inset-0 z-[1400] bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => {
            if (!isLoading) closeWithResult(false);
          }}
        >
          <div
            ref={dialogRef}
            className="bg-white border border-slate-200/90 shadow-2xl rounded-2xl p-6 max-w-[420px] w-full animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center mb-4 ${style.iconWrap}`}
            >
              <Icon size={18} strokeWidth={2} />
            </div>

            <h3
              id="confirm-dialog-title"
              className="text-base font-semibold text-slate-900 leading-none"
            >
              {options.title}
            </h3>

            <div
              id="confirm-dialog-desc"
              className="text-sm text-slate-500 mt-2 leading-relaxed whitespace-pre-line"
            >
              {options.description}
            </div>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                ref={cancelBtnRef}
                type="button"
                disabled={isLoading}
                onClick={() => closeWithResult(false)}
                className="h-9 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-sm font-medium transition shadow-none cursor-pointer"
              >
                {options.cancelLabel || "ยกเลิก"}
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={handleConfirmClick}
                className={`h-9 px-4 rounded-lg text-sm font-medium shadow-sm transition flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer ${style.confirmBtn}`}
              >
                {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{options.confirmLabel || style.defaultConfirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used within ConfirmDialogProvider");
  }
  return ctx.confirm;
}
