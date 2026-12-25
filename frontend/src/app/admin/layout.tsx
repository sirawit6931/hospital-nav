"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Box,
  Building2,
  Compass,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  ShieldAlert,
  WifiOff,
  X,
} from "lucide-react";
import {
  ADMIN_SESSION_EXPIRED_EVENT,
  api,
  extractApiError,
  type AdminMeResponse,
  type LoginResponse,
} from "@/lib/api";
import { fetchAdminFeedback } from "@/lib/feedback";
import {
  ADMIN_FEEDBACK_CHECKED_EVENT,
  ADMIN_FEEDBACK_LAST_SEEN_ID_KEY,
  computeNextLastSeenFeedbackId,
  hasUnseenNewFeedback,
  parseLastSeenFeedbackId,
} from "@/utils/feedbackHelpers";
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import { AdminToastProvider } from "@/components/providers/AdminToastProvider";
import { useUnsavedChanges } from "@/components/providers/UnsavedChangesProvider";

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
const HEARTBEAT_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const HEARTBEAT_ACTIVE_WINDOW_MS = 20 * 60 * 1000; // 20 minutes

interface AdminNavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: typeof Building2;
  exact?: boolean;
}

const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  {
    href: "/admin/dashboard",
    label: "แดชบอร์ด",
    shortLabel: "แดชบอร์ด",
    icon: LayoutDashboard,
  },
  {
    href: "/admin",
    label: "ข้อมูลตึก & แผนก",
    shortLabel: "ข้อมูลตึก",
    icon: Building2,
    exact: true,
  },
  {
    href: "/admin/survey",
    label: "เก็บพิกัดภาคสนาม",
    shortLabel: "เก็บพิกัด",
    icon: Compass,
  },
  {
    href: "/admin/map",
    label: "แผนที่ 3D",
    shortLabel: "แผนที่ 3D",
    icon: Box,
  },
  {
    href: "/admin/settings",
    label: "ประกาศ & QR Code",
    shortLabel: "ประกาศ/QR",
    icon: Megaphone,
  },
  {
    href: "/admin/history",
    label: "ประวัติการแก้ไข",
    shortLabel: "ประวัติ",
    icon: History,
  },
  {
    href: "/admin/system",
    label: "ตั้งค่าระบบ",
    shortLabel: "ตั้งค่าระบบ",
    icon: Settings,
  },
  {
    href: "/admin/feedback",
    label: "ข้อเสนอแนะ",
    shortLabel: "ข้อเสนอแนะ",
    icon: MessageSquareText,
  },
];

const MOBILE_BOTTOM_TABS: AdminNavItem[] = [
  ADMIN_NAV_ITEMS[0], // แดชบอร์ด
  ADMIN_NAV_ITEMS[1], // ข้อมูลตึก
  ADMIN_NAV_ITEMS[2], // เก็บพิกัด
  ADMIN_NAV_ITEMS[3], // แผนที่ 3D
];

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const confirm = useConfirm();
  const { getUnsavedChangeDetails, confirmLeaveIfDirty } = useUnsavedChanges();
  const isLoginPage = pathname === "/admin/login";

  const [authStatus, setAuthStatus] = useState<
    "checking" | "authenticated" | "error"
  >("checking");
  const [authErrorMessage, setAuthErrorMessage] = useState<string | null>(null);
  const [authRetryTick, setAuthRetryTick] = useState(0);
  const [sessionExpiredOpen, setSessionExpiredOpen] = useState(false);
  const [reloginUsername, setReloginUsername] = useState("admin");
  const [reloginPassword, setReloginPassword] = useState("");
  const [reloginShowPassword, setReloginShowPassword] = useState(false);
  const [reloginError, setReloginError] = useState<string | null>(null);
  const [reloginSubmitting, setReloginSubmitting] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [hasUnseenFeedbackDot, setHasUnseenFeedbackDot] = useState(false);
  const latestNewFeedbackIdRef = useRef<number>(0);

  const authStatusRef = useRef<"checking" | "authenticated" | "error">(
    "checking"
  );
  const adminUsernameRef = useRef<string>("admin");
  const sessionExpiredOpenRef = useRef<boolean>(false);
  const lastActivityRef = useRef<number>(Date.now());
  const isSurveyRecordingRef = useRef<boolean>(false);

  const setAuthStatusSync = useCallback(
    (next: "checking" | "authenticated" | "error") => {
      authStatusRef.current = next;
      setAuthStatus(next);
    },
    []
  );

  const openSessionExpiredModal = useCallback(() => {
    if (sessionExpiredOpenRef.current) return;
    sessionExpiredOpenRef.current = true;
    setReloginUsername((prev) => prev || adminUsernameRef.current || "admin");
    setReloginPassword("");
    setReloginError(null);
    setSessionExpiredOpen(true);
  }, []);

  // Scope 90% desktop rem scaling strictly to /admin/* routes (cleaned up when navigating to public /)
  useEffect(() => {
    const htmlEl = document.documentElement;
    htmlEl.classList.add("admin-compact-90");
    const resizeTimer = window.setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
    }, 60);
    return () => {
      window.clearTimeout(resizeTimer);
      htmlEl.classList.remove("admin-compact-90");
    };
  }, []);

  const performLogout = useCallback(async () => {
    try {
      await api.post("/api/admin/logout");
    } catch {
      // Proceed to login screen even if network fails
    }
    sessionExpiredOpenRef.current = false;
    setSessionExpiredOpen(false);
    setAuthErrorMessage(null);
    setAuthStatusSync("checking");
    router.replace("/admin/login");
  }, [router, setAuthStatusSync]);

  const handleLogoutClick = useCallback(async () => {
    const unsavedDetails = getUnsavedChangeDetails();
    const description =
      unsavedDetails.length > 0
        ? [
          "มีรายการที่ยังไม่ได้บันทึก หากออกจากระบบข้อมูลเหล่านี้จะสูญหาย:",
          ...unsavedDetails.flatMap(({ title, description: detail }) => [
            `• ${title}`,
            `  ${detail}`,
          ]),
          "",
          "ต้องการออกจากระบบผู้ดูแลใช่หรือไม่?",
        ].join("\n")
        : "ต้องการออกจากระบบผู้ดูแลโรงพยาบาลสกลนครใช่หรือไม่?";

    await confirm({
      variant: "warning",
      icon: "logout",
      title: "ยืนยันการออกจากระบบ",
      description,
      confirmLabel:
        unsavedDetails.length > 0 ? "ออกโดยไม่บันทึก" : "ออกจากระบบ",
      cancelLabel:
        unsavedDetails.length > 0 ? "กลับไปบันทึก" : "ยกเลิก",
      onConfirm: performLogout,
    });
  }, [confirm, getUnsavedChangeDetails, performLogout]);

  const handleGuardedNavigate = useCallback(
    async (e: React.MouseEvent, href: string) => {
      if (href === pathname) return;
      e.preventDefault();
      const canLeave = await confirmLeaveIfDirty();
      if (!canLeave) return;
      setMobileMenuOpen(false);
      router.push(href);
    },
    [pathname, confirmLeaveIfDirty, router]
  );

  // Verify HttpOnly session cookie via GET /api/admin/me whenever entering /admin zone
  useEffect(() => {
    if (isLoginPage) {
      sessionExpiredOpenRef.current = false;
      setSessionExpiredOpen(false);
      setAuthErrorMessage(null);
      setAuthStatusSync("checking");
      return;
    }
    let cancelled = false;
    api
      .get<AdminMeResponse>("/api/admin/me")
      .then((res) => {
        if (!cancelled) {
          if (res.data?.admin) {
            const uname = res.data.admin.username || "admin";
            adminUsernameRef.current = uname;
            setReloginUsername((prev) =>
              sessionExpiredOpenRef.current ? prev : uname
            );
            setAuthErrorMessage(null);
            setAuthStatusSync("authenticated");
          } else {
            setAuthStatusSync("checking");
            router.replace("/admin/login");
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const status = (err as { response?: { status?: number } })?.response
          ?.status;
        if (status === 401 || status === 403) {
          setAuthErrorMessage(null);
          setAuthStatusSync("checking");
          router.replace("/admin/login");
          return;
        }
        const message = extractApiError(
          err,
          "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อตรวจสอบสิทธิ์ได้ชั่วคราว"
        );
        setAuthErrorMessage(message);
        if (authStatusRef.current !== "authenticated") {
          setAuthStatusSync("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isLoginPage, pathname, router, authRetryTick, setAuthStatusSync]);

  // Track active GPS recording state from /admin/survey so Idle Timeout never interrupts field recording
  useEffect(() => {
    const onRecordingState = (ev: Event) => {
      const custom = ev as CustomEvent<{ recording?: boolean }>;
      isSurveyRecordingRef.current = Boolean(custom.detail?.recording);
      if (isSurveyRecordingRef.current) {
        lastActivityRef.current = Date.now();
      }
    };
    window.addEventListener("admin-survey-recording-state", onRecordingState);
    return () => {
      window.removeEventListener(
        "admin-survey-recording-state",
        onRecordingState
      );
    };
  }, []);

  // 30-Minute Idle Timeout (paused while actively recording GPS on /admin/survey)
  useEffect(() => {
    if (isLoginPage || authStatus !== "authenticated") return;

    lastActivityRef.current = Date.now();
    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const events: (keyof WindowEventMap)[] = [
      "mousemove",
      "mousedown",
      "keydown",
      "touchstart",
      "scroll",
    ];
    events.forEach((evt) =>
      window.addEventListener(evt, markActivity, { passive: true })
    );

    const interval = setInterval(() => {
      if (isSurveyRecordingRef.current) {
        lastActivityRef.current = Date.now();
        return;
      }
      if (Date.now() - lastActivityRef.current >= IDLE_TIMEOUT_MS) {
        performLogout();
      }
    }, 30000);

    // Activity-aware 15-minute session keep-alive heartbeat (prevents silent 60-min expiry during long 3D Studio edits)
    const heartbeatInterval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      const recentlyActive =
        isSurveyRecordingRef.current ||
        Date.now() - lastActivityRef.current < HEARTBEAT_ACTIVE_WINDOW_MS;
      if (!recentlyActive) return;
      api
        .get<AdminMeResponse>("/api/admin/me")
        .then((res) => {
          if (res.data?.admin?.username) {
            adminUsernameRef.current = res.data.admin.username;
          }
          setAuthErrorMessage(null);
        })
        .catch((err) => {
          const status = err?.response?.status;
          if (status === 401 || status === 403) {
            openSessionExpiredModal();
          }
        });
    }, HEARTBEAT_INTERVAL_MS);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, markActivity));
      clearInterval(interval);
      clearInterval(heartbeatInterval);
    };
  }, [isLoginPage, authStatus, performLogout, openSessionExpiredModal]);

  // Zero-Loss 401 interception: open in-place Re-Login Modal instead of wiping unsaved React state
  useEffect(() => {
    if (isLoginPage || authStatus !== "authenticated") return;
    const handleSessionExpired = (ev: Event) => {
      ev.preventDefault();
      openSessionExpiredModal();
    };
    window.addEventListener(ADMIN_SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => {
      window.removeEventListener(
        ADMIN_SESSION_EXPIRED_EVENT,
        handleSessionExpired
      );
    };
  }, [isLoginPage, authStatus, openSessionExpiredModal]);

  const handleReloginSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setReloginError(null);
      if (!reloginUsername.trim() || !reloginPassword) {
        setReloginError("กรุณากรอกชื่อผู้ใช้และรหัสผ่าน");
        return;
      }
      setReloginSubmitting(true);
      try {
        const res = await api.post<LoginResponse>("/api/admin/login", {
          username: reloginUsername.trim(),
          password: reloginPassword,
        });
        if (res.data?.admin?.username) {
          adminUsernameRef.current = res.data.admin.username;
        }
        lastActivityRef.current = Date.now();
        sessionExpiredOpenRef.current = false;
        setReloginPassword("");
        setReloginError(null);
        setAuthErrorMessage(null);
        setSessionExpiredOpen(false);
      } catch (err) {
        setReloginError(
          extractApiError(err, "ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง")
        );
      } finally {
        setReloginSubmitting(false);
      }
    },
    [reloginUsername, reloginPassword]
  );

  const isFeedbackPage =
    pathname === "/admin/feedback" || pathname.startsWith("/admin/feedback/");

  const markFeedbackSeen = useCallback((seenId: number) => {
    try {
      const current = parseLastSeenFeedbackId(
        window.localStorage.getItem(ADMIN_FEEDBACK_LAST_SEEN_ID_KEY)
      );
      const next = computeNextLastSeenFeedbackId(current, seenId);
      if (next > 0) {
        window.localStorage.setItem(
          ADMIN_FEEDBACK_LAST_SEEN_ID_KEY,
          String(next)
        );
      }
    } catch {
      // Ignore storage access errors
    }
    setHasUnseenFeedbackDot(false);
  }, []);

  // Poll & sync unseen feedback notification dot on the sidebar `ข้อเสนอแนะ` menu item
  useEffect(() => {
    if (isLoginPage || authStatus !== "authenticated") return;
    let cancelled = false;

    const checkUnseenFeedback = async () => {
      try {
        const res = await fetchAdminFeedback({
          range: "all",
          status: "new",
          limit: 1,
          offset: 0,
        });
        if (cancelled) return;
        const latestNewId = res.items?.[0]?.id ?? 0;
        const newCount = res.summary?.new_count ?? 0;
        latestNewFeedbackIdRef.current = Math.max(
          latestNewFeedbackIdRef.current,
          latestNewId
        );

        if (isFeedbackPage) {
          markFeedbackSeen(latestNewFeedbackIdRef.current);
          return;
        }

        let lastSeenId = 0;
        try {
          lastSeenId = parseLastSeenFeedbackId(
            window.localStorage.getItem(ADMIN_FEEDBACK_LAST_SEEN_ID_KEY)
          );
        } catch {
          lastSeenId = 0;
        }
        setHasUnseenFeedbackDot(
          hasUnseenNewFeedback(latestNewId, newCount, lastSeenId)
        );
      } catch {
        // Ignore transient network errors for background badge polling
      }
    };

    if (isFeedbackPage) {
      markFeedbackSeen(latestNewFeedbackIdRef.current);
    }
    void checkUnseenFeedback();

    const onFeedbackChecked = (ev: Event) => {
      const custom = ev as CustomEvent<{ latestNewId?: number }>;
      const id = Number(custom.detail?.latestNewId ?? 0);
      if (id > latestNewFeedbackIdRef.current) {
        latestNewFeedbackIdRef.current = id;
      }
      markFeedbackSeen(latestNewFeedbackIdRef.current);
    };

    const onWindowFocus = () => {
      if (document.visibilityState === "visible") {
        void checkUnseenFeedback();
      }
    };

    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkUnseenFeedback();
      }
    }, 60_000);

    window.addEventListener(ADMIN_FEEDBACK_CHECKED_EVENT, onFeedbackChecked);
    window.addEventListener("focus", onWindowFocus);
    return () => {
      cancelled = true;
      window.clearInterval(pollInterval);
      window.removeEventListener(
        ADMIN_FEEDBACK_CHECKED_EVENT,
        onFeedbackChecked
      );
      window.removeEventListener("focus", onWindowFocus);
    };
  }, [isLoginPage, authStatus, isFeedbackPage, pathname, markFeedbackSeen]);

  useEffect(() => {
    setMobileMenuOpen(false);
    // Reset full-screen sidebar hiding when leaving /admin/map
    if (!pathname.startsWith("/admin/map")) {
      setSidebarHidden(false);
    }
  }, [pathname]);

  // Listen for fullscreen toggle events from /admin/map and notify listeners + trigger map resize
  useEffect(() => {
    const handleToggle = () => setSidebarHidden((prev) => !prev);
    const handleSet = (ev: Event) => {
      const custom = ev as CustomEvent<{ hidden?: boolean }>;
      if (typeof custom.detail?.hidden === "boolean") {
        setSidebarHidden(custom.detail.hidden);
      }
    };
    window.addEventListener("admin-sidebar-toggle", handleToggle);
    window.addEventListener("admin-sidebar-set-hidden", handleSet);
    return () => {
      window.removeEventListener("admin-sidebar-toggle", handleToggle);
      window.removeEventListener("admin-sidebar-set-hidden", handleSet);
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("admin-sidebar-state", { detail: { hidden: sidebarHidden } })
    );
    const t1 = setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
    const t2 = setTimeout(() => window.dispatchEvent(new Event("resize")), 260);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [sidebarCollapsed, sidebarHidden]);

  if (isLoginPage) {
    return <>{children}</>;
  }

  if (authStatus === "checking") {
    return (
      <div className="h-dvh bg-[#F1F5F9] flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
      </div>
    );
  }

  if (authStatus === "error") {
    return (
      <div className="h-dvh bg-[#F1F5F9] flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-lg p-6 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
            <WifiOff className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-sm font-semibold text-slate-900">
              เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">
              {authErrorMessage ||
                "ไม่สามารถตรวจสอบสถานะการเข้าสู่ระบบได้ชั่วคราว กรุณาลองใหม่อีกครั้ง"}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAuthErrorMessage(null);
                setAuthStatusSync("checking");
                setAuthRetryTick((t) => t + 1);
              }}
              className="h-9 px-4 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>ลองใหม่</span>
            </button>
            <button
              type="button"
              onClick={() => router.replace("/admin/login")}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              ไปหน้าเข้าสู่ระบบ
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isActiveRoute = (item: AdminNavItem) => {
    if (item.exact) return pathname === item.href;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  const activeNav =
    ADMIN_NAV_ITEMS.find((item) => isActiveRoute(item)) ?? ADMIN_NAV_ITEMS[0];

  const renderSidebarLinks = (collapsed: boolean) => (
    <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
      {ADMIN_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = isActiveRoute(item);
        const showFeedbackDot =
          item.href === "/admin/feedback" && hasUnseenFeedbackDot;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={(e) => handleGuardedNavigate(e, item.href)}
            title={collapsed ? item.label : undefined}
            className={`group min-h-[38px] px-2.5 rounded-lg flex items-center gap-2.5 text-sm transition-colors ${active
              ? "bg-teal-50/80 text-teal-800 font-semibold"
              : "text-slate-700 font-medium hover:bg-slate-100 hover:text-slate-900"
              } ${collapsed ? "justify-center px-0" : ""}`}
          >
            <span className="relative inline-flex shrink-0">
              <Icon
                className={`w-4 h-4 shrink-0 ${active
                  ? "text-teal-700"
                  : "text-slate-500 group-hover:text-slate-700"
                  }`}
              />
              {collapsed && showFeedbackDot && (
                <span
                  aria-label="มีข้อเสนอแนะใหม่"
                  className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white"
                />
              )}
            </span>
            {!collapsed && <span className="truncate">{item.label}</span>}
            {!collapsed && showFeedbackDot && (
              <span
                aria-label="มีข้อเสนอแนะใหม่"
                className="ml-auto w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-rose-100 shrink-0"
              />
            )}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <AdminToastProvider>
      <div className="h-dvh w-full flex flex-col md:flex-row overflow-hidden bg-[#F1F5F9]">
        {/* Desktop Collapsible Sidebar (hidden when full-screen map mode is active) */}
        {!sidebarHidden && (
          <aside
            className={`hidden md:flex shrink-0 h-full flex-col bg-white border-r border-slate-200 transition-all duration-200 ${sidebarCollapsed ? "w-[4.5rem]" : "w-60"
              }`}
          >
            <div className="shrink-0 h-14 px-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <Link
                href="/admin"
                onClick={(e) => handleGuardedNavigate(e, "/admin")}
                className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? "justify-center w-full" : ""
                  }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/sakon-hospital-logo.png"
                  alt="โลโก้โรงพยาบาลสกลนคร"
                  className="h-9 w-auto object-contain shrink-0"
                />
                {!sidebarCollapsed && (
                  <div className="min-w-0">
                    <p className="font-heading text-sm font-bold text-[#0F172A] truncate leading-tight">
                      รพ.สกลนคร
                    </p>
                    <p className="text-xs text-slate-600 truncate">
                      ผู้ดูแลระบบ
                    </p>
                  </div>
                )}
              </Link>

              {!sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(true)}
                  title="พับแถบเมนูซ้าย"
                  aria-label="พับแถบเมนูซ้าย"
                  className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              )}
            </div>

            {sidebarCollapsed && (
              <div className="px-2.5 pt-2.5 flex justify-center">
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(false)}
                  title="กางแถบเมนูซ้าย"
                  aria-label="กางแถบเมนูซ้าย"
                  className="w-10 h-10 rounded-xl hover:bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
                >
                  <PanelLeftOpen className="w-4 h-4" />
                </button>
              </div>
            )}

            {renderSidebarLinks(sidebarCollapsed)}

            <div className="shrink-0 p-2.5 border-t border-slate-200 space-y-1">
              <a
                href="/"
                target="_blank"
                rel="noopener noreferrer"
                title={sidebarCollapsed ? "เปิดหน้าผู้ใช้ทั่วไป (แท็บใหม่)" : undefined}
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 flex items-center gap-2.5 transition-colors ${sidebarCollapsed ? "justify-center px-0" : ""
                  }`}
              >
                <ExternalLink className="w-4 h-4 text-slate-500 shrink-0" />
                {!sidebarCollapsed && <span>เปิดหน้าแผนที่ผู้ใช้</span>}
              </a>

              <button
                type="button"
                onClick={handleLogoutClick}
                title={sidebarCollapsed ? "ออกจากระบบ" : undefined}
                className={`w-full min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-slate-700 hover:text-red-700 hover:bg-red-50/70 flex items-center gap-2.5 transition-colors cursor-pointer ${sidebarCollapsed ? "justify-center px-0" : ""
                  }`}
              >
                <LogOut className="w-4 h-4 text-slate-500 shrink-0" />
                {!sidebarCollapsed && <span>ออกจากระบบ</span>}
              </button>
            </div>
          </aside>
        )}

        {/* Mobile Top Bar (hidden when full-screen map mode is active) */}
        {!sidebarHidden && (
          <header className="md:hidden shrink-0 h-14 px-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="เปิดเมนูผู้ดูแลระบบ"
                className="relative w-10 h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Menu className="w-5 h-5" />
                {hasUnseenFeedbackDot && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white"
                  />
                )}
              </button>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/sakon-hospital-logo.png"
                alt="โลโก้โรงพยาบาลสกลนคร"
                className="h-8 w-auto object-contain shrink-0"
              />
              <span className="font-heading text-sm font-bold text-[#0F172A] truncate">
                {activeNav.shortLabel}
              </span>
            </div>

            <a
              href="/"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#0F766E]" />
              <span>หน้าผู้ใช้</span>
            </a>
          </header>
        )}

        {/* Mobile Slide-Over Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden fixed inset-0 z-[1200] flex">
            <div
              className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-10 w-72 max-w-[82vw] h-full bg-white shadow-2xl flex flex-col">
              <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/sakon-hospital-logo.png"
                    alt="โลโก้โรงพยาบาลสกลนคร"
                    className="h-8 w-auto object-contain"
                  />
                  <span className="font-heading text-sm font-bold text-[#0F172A]">
                    รพ.สกลนคร Admin
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="ปิดเมนู"
                  className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              {renderSidebarLinks(false)}
              <div className="p-2.5 border-t border-slate-200 space-y-1">
                <a
                  href="/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-2.5 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 flex items-center gap-2.5 transition-colors"
                >
                  <ExternalLink className="w-4 h-4 text-slate-500" />
                  <span>เปิดหน้าแผนที่ผู้ใช้</span>
                </a>
                <button
                  type="button"
                  onClick={handleLogoutClick}
                  className="w-full min-h-[38px] px-2.5 rounded-lg text-xs font-medium text-slate-700 hover:text-red-700 hover:bg-red-50/70 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4 text-slate-500" />
                  <span>ออกจากระบบ</span>
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Content Slot */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          {authErrorMessage && (
            <div
              role="status"
              className="shrink-0 bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center justify-between gap-3 text-xs text-amber-900"
            >
              <div className="flex items-center gap-2 min-w-0">
                <WifiOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="truncate">{authErrorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setAuthRetryTick((t) => t + 1)}
                className="shrink-0 h-7 px-2.5 rounded-md border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>ลองใหม่</span>
              </button>
            </div>
          )}
          {children}
        </div>

        {/* Mobile Bottom Navigation Bar */}
        {!sidebarHidden && (
          <nav
            aria-label="แถบเมนูล่างผู้ดูแลระบบ"
            className="md:hidden shrink-0 bg-white border-t border-slate-200 px-2 py-1.5 grid grid-cols-4 gap-1 shadow-[0_-2px_10px_rgba(15,23,42,0.06)] z-[600]"
          >
            {MOBILE_BOTTOM_TABS.map((item) => {
              const Icon = item.icon;
              const active = isActiveRoute(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={(e) => handleGuardedNavigate(e, item.href)}
                  className={`min-h-[48px] rounded-lg flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${active
                    ? "bg-teal-50/90 text-teal-800 font-semibold"
                    : "text-slate-500 font-medium hover:bg-slate-50"
                    }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="truncate">{item.shortLabel}</span>
                </Link>
              );
            })}
          </nav>
        )}
      </div>

      {/* Zero-Loss Session Expired Re-Login Modal (preserves underlying 3D Studio / form state) */}
      {sessionExpiredOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง"
          className="fixed inset-0 z-[1300] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <KeyRound className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900">
                  เซสชันหมดอายุ — ยืนยันตัวตนต่อ
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  ข้อมูลที่คุณกำลังแก้ไขยังไม่สูญหาย กรุณากรอกรหัสผ่านเพื่อเข้าสู่ระบบต่อแล้วกดบันทึกอีกครั้ง
                </p>
              </div>
            </div>

            <form onSubmit={handleReloginSubmit} className="p-5 space-y-3.5">
              {reloginError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 flex items-start gap-2 text-xs text-rose-700">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{reloginError}</span>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  ชื่อผู้ใช้งาน
                </label>
                <input
                  type="text"
                  value={reloginUsername}
                  onChange={(e) => setReloginUsername(e.target.value)}
                  autoComplete="username"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  รหัสผ่าน
                </label>
                <div className="relative">
                  <input
                    type={reloginShowPassword ? "text" : "password"}
                    value={reloginPassword}
                    onChange={(e) => setReloginPassword(e.target.value)}
                    autoComplete="current-password"
                    autoFocus
                    placeholder="กรอกรหัสผ่านผู้ดูแลระบบ"
                    className="w-full h-9 pl-3 pr-9 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                  <button
                    type="button"
                    onClick={() => setReloginShowPassword((v) => !v)}
                    aria-label={reloginShowPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
                  >
                    {reloginShowPassword ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    sessionExpiredOpenRef.current = false;
                    setSessionExpiredOpen(false);
                    setAuthStatusSync("checking");
                    router.replace("/admin/login");
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  ไปหน้าเข้าสู่ระบบ
                </button>
                <button
                  type="submit"
                  disabled={reloginSubmitting}
                  className="h-9 px-4 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {reloginSubmitting && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>เข้าสู่ระบบต่อ</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminToastProvider>
  );
}
