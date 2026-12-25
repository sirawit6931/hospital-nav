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
  HelpCircle,
  Loader2,
  LogOut,
  Trash2,
} from "lucide-react";
import {
  CONFIRM_DIALOG_CLASSES,
  getConfirmVariantConfig,
  type ConfirmIconKey,
  type ConfirmVariant,
} from "@/utils/confirmDialogConfig";

export type { ConfirmIconKey, ConfirmVariant };

export interface ConfirmOptions {
  title: string;
  description: ReactNode;
  variant?: ConfirmVariant;
  icon?: ConfirmIconKey;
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

const CONFIRM_ICON_MAP: Record<ConfirmIconKey, typeof Trash2> = {
  trash: Trash2,
  alert: AlertTriangle,
  logout: LogOut,
  check: CheckCircle2,
  help: HelpCircle,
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

  const style = getConfirmVariantConfig(options?.variant, options?.icon);
  const Icon = CONFIRM_ICON_MAP[style.iconKey];

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}

      {options && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          aria-describedby="confirm-dialog-desc"
          className={`fixed inset-0 z-[1400] ${CONFIRM_DIALOG_CLASSES.backdrop} flex items-center justify-center p-4 animate-in fade-in duration-150`}
          onClick={() => {
            if (!isLoading) closeWithResult(false);
          }}
        >
          <div
            ref={dialogRef}
            className={`${CONFIRM_DIALOG_CLASSES.panel} max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={CONFIRM_DIALOG_CLASSES.headerRow}>
              <div
                className={`${CONFIRM_DIALOG_CLASSES.iconBox} ${style.iconWrapClass}`}
              >
                <Icon className="w-5 h-5" strokeWidth={2} />
              </div>

              <h3
                id="confirm-dialog-title"
                className={CONFIRM_DIALOG_CLASSES.title}
              >
                {options.title}
              </h3>
            </div>

            <div
              id="confirm-dialog-desc"
              className={CONFIRM_DIALOG_CLASSES.description}
            >
              {options.description}
            </div>

            <div className={CONFIRM_DIALOG_CLASSES.footer}>
              <button
                ref={cancelBtnRef}
                type="button"
                disabled={isLoading}
                onClick={() => closeWithResult(false)}
                className={CONFIRM_DIALOG_CLASSES.cancelButton}
              >
                {options.cancelLabel || "ยกเลิก"}
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={handleConfirmClick}
                className={`${CONFIRM_DIALOG_CLASSES.confirmButtonBase} ${style.confirmButtonClass}`}
              >
                {isLoading && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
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
