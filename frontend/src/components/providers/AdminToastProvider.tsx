"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type AdminToastType = "success" | "error" | "info";

interface ToastEntry {
  id: string;
  type: AdminToastType;
  text: string;
  durationMs: number;
}

interface AdminToastContextValue {
  showToast: (type: AdminToastType, text: string) => void;
  dismissToast: (id: string) => void;
}

const AdminToastContext = createContext<AdminToastContextValue>({
  showToast: () => {},
  dismissToast: () => {},
});

export function useAdminToast() {
  return useContext(AdminToastContext);
}

const MAX_VISIBLE_TOASTS = 3;
const SUCCESS_DURATION_MS = 3000;
const ERROR_DURATION_MS = 5000;
const EXIT_ANIMATION_MS = 180;

function AdminToastItem({
  toast,
  onRemove,
}: {
  toast: ToastEntry;
  onRemove: (id: string) => void;
}) {
  const [entered, setEntered] = useState(false);
  const [exiting, setExiting] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remainingRef = useRef<number>(toast.durationMs);
  const startedAtRef = useRef<number>(0);
  const hoveredRef = useRef<boolean>(false);
  const exitingRef = useRef<boolean>(false);

  const triggerExit = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setExiting(true);
    setTimeout(() => {
      onRemove(toast.id);
    }, EXIT_ANIMATION_MS);
  }, [onRemove, toast.id]);

  const startTimer = useCallback(() => {
    if (exitingRef.current || hoveredRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(() => {
      triggerExit();
    }, Math.max(120, remainingRef.current));
  }, [triggerExit]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    startTimer();
    return () => {
      cancelAnimationFrame(raf);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [startTimer]);

  const handleMouseEnter = () => {
    hoveredRef.current = true;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(250, remainingRef.current - elapsed);
  };

  const handleMouseLeave = () => {
    hoveredRef.current = false;
    startTimer();
  };

  const isVisible = entered && !exiting;

  return (
    <div
      role={toast.type === "error" ? "alert" : "status"}
      aria-live={toast.type === "error" ? "assertive" : "polite"}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200/90 shadow-[0_8px_24px_rgba(15,23,42,0.10)] rounded-xl px-3.5 py-2.5 max-w-[360px] w-fit min-w-[240px] flex items-center gap-2.5 transition-all duration-[180ms] ease-out ${
        isVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2"
      }`}
    >
      {toast.type === "success" ? (
        <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0" />
      ) : toast.type === "error" ? (
        <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
      ) : (
        <Info className="w-4 h-4 text-slate-600 shrink-0" />
      )}

      <span className="text-[13px] font-medium text-slate-800 leading-snug flex-1">
        {toast.text}
      </span>

      <button
        type="button"
        onClick={triggerExit}
        aria-label="ปิดการแจ้งเตือน"
        className="w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function AdminToastProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback((type: AdminToastType, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const durationMs =
      type === "error" ? ERROR_DURATION_MS : SUCCESS_DURATION_MS;
    setToasts((prev) => [
      ...prev.slice(-(MAX_VISIBLE_TOASTS - 1)),
      { id, type, text: trimmed, durationMs },
    ]);
  }, []);

  return (
    <AdminToastContext.Provider
      value={{ showToast, dismissToast: removeToast }}
    >
      {children}

      {/* Enterprise Bottom-Right (Desktop) / Bottom-Center (Mobile) Toast Stack */}
      <div
        aria-label="การแจ้งเตือนระบบ"
        className="fixed bottom-20 inset-x-4 md:inset-x-auto md:bottom-5 md:right-5 z-[1500] flex flex-col gap-2 items-center md:items-end pointer-events-none"
      >
        {toasts.map((toast) => (
          <AdminToastItem
            key={toast.id}
            toast={toast}
            onRemove={removeToast}
          />
        ))}
      </div>
    </AdminToastContext.Provider>
  );
}
