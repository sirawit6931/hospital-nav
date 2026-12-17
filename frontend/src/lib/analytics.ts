import { API_BASE_URL } from "@/lib/api";
import { detectInAppBrowser } from "@/utils/browserCompat";

export const ANALYTICS_ENDPOINT = "/api/analytics/event";
export const ANALYTICS_SESSION_ID_KEY = "hospital-nav:analytics-session-id:v1";
export const ANALYTICS_LAST_PAGE_VIEW_KEY = "hospital-nav:analytics-last-pv:v1";
export const ANALYTICS_QR_SCANS_KEY = "hospital-nav:analytics-qr-scans:v1";
export const PAGE_VIEW_DEDUP_MS = 30 * 60 * 1000; // 30 minutes
export const MAX_SEARCH_QUERY_LENGTH = 120;

export type AnalyticsEventType =
  | "page_view"
  | "qr_scan"
  | "route_preview"
  | "nav_start"
  | "nav_sim_start"
  | "manual_step_mode"
  | "search_no_result";

export type AnalyticsDeviceOs = "android" | "ios" | "desktop" | "other";

export type AnalyticsBrowserContext =
  | "browser"
  | "line"
  | "facebook"
  | "messenger"
  | "other";

export type AnalyticsMapViewMode = "3d" | "satellite" | "road";

export type AnalyticsRangeKey = "today" | "7d" | "30d" | "all";

export interface TrackAnalyticsEventInput {
  event_type: AnalyticsEventType;
  target_node_id?: number | null;
  origin_node_id?: number | null;
  search_query?: string | null;
  map_view_mode?: string | null;
}

export interface TrackAnalyticsOptions {
  isMockGps?: boolean;
}

export interface AnalyticsContextCheckInput {
  pathname?: string | null;
  search?: string | null;
  isOffline?: boolean;
  isMockGps?: boolean;
}

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

// --- Shared Admin Dashboard Response Types ---

export interface AnalyticsKPIs {
  page_views: number;
  unique_sessions: number;
  nav_starts: number;
  nav_starts_from_qr: number;
  nav_sim_starts: number;
  qr_scans: number;
  route_previews: number;
  manual_step_modes: number;
}

export interface AnalyticsDailyPoint {
  date: string;
  page_views: number;
  nav_starts: number;
  nav_sim_starts: number;
}

export interface AnalyticsHourlyPoint {
  hour: number;
  label: string;
  count: number;
}

export interface AnalyticsTopDestination {
  target_node_id: number;
  name: string;
  nav_starts: number;
  nav_sim_starts: number;
  total: number;
}

export interface AnalyticsTopQROrigin {
  origin_node_id: number;
  name: string;
  scans: number;
}

export interface AnalyticsZeroResultSearch {
  search_query: string;
  count: number;
  last_seen_at: string;
}

export interface AnalyticsBreakdownItem {
  key: string;
  count: number;
}

export interface AnalyticsBreakdowns {
  device_os: AnalyticsBreakdownItem[];
  browser_context: AnalyticsBreakdownItem[];
  map_view_mode: AnalyticsBreakdownItem[];
  manual_step_modes: number;
}

export interface AnalyticsSystemStatus {
  live_version_id: number;
  live_version_name: string;
  active_buildings: number;
  disconnected_buildings: number;
}

export interface AnalyticsSummaryResponse {
  range: AnalyticsRangeKey;
  timezone: string;
  generated_at: string;
  retention_days: number;
  kpis: AnalyticsKPIs;
  daily_trend: AnalyticsDailyPoint[];
  peak_hours: AnalyticsHourlyPoint[];
  top_destinations: AnalyticsTopDestination[];
  top_qr_origins: AnalyticsTopQROrigin[];
  top_zero_result_searches: AnalyticsZeroResultSearch[];
  breakdowns: AnalyticsBreakdowns;
  system_status: AnalyticsSystemStatus;
}

// --- Pure Helpers (SSR-safe & unit-testable) ---

function generateAnonymousToken(): string {
  try {
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return crypto.randomUUID();
    }
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.getRandomValues === "function"
    ) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    // Fall back to Math.random token below
  }
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function getSafeSessionStorage(
  override?: StorageLike | null
): StorageLike | null {
  if (override !== undefined) return override;
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

let inMemoryFallbackSessionId = "";

/**
 * Returns an anonymous per-tab session token persisted in sessionStorage (never localStorage or cookies).
 */
export function getOrCreateAnalyticsSessionId(
  storageOverride?: StorageLike | null
): string {
  const storage = getSafeSessionStorage(storageOverride);
  if (storage) {
    try {
      const existing = storage.getItem(ANALYTICS_SESSION_ID_KEY)?.trim();
      if (existing && existing.length <= 64) {
        return existing;
      }
      const fresh = generateAnonymousToken().slice(0, 64);
      storage.setItem(ANALYTICS_SESSION_ID_KEY, fresh);
      return fresh;
    } catch {
      // Storage blocked (e.g., strict private browsing)
    }
  }
  if (typeof window === "undefined" && storageOverride === undefined) {
    return "";
  }
  if (!inMemoryFallbackSessionId) {
    inMemoryFallbackSessionId = generateAnonymousToken().slice(0, 64);
  }
  return inMemoryFallbackSessionId;
}

export function detectDeviceOs(userAgent: string): AnalyticsDeviceOs {
  if (!userAgent || typeof userAgent !== "string") return "other";
  if (/Android/i.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  if (/Macintosh/i.test(userAgent) && /Mobile/i.test(userAgent)) return "ios";
  if (/Windows|Macintosh|Mac OS X|Linux|X11|CrOS/i.test(userAgent)) {
    return "desktop";
  }
  return "other";
}

export function detectBrowserContext(userAgent: string): AnalyticsBrowserContext {
  if (!userAgent || typeof userAgent !== "string") return "other";
  const inApp = detectInAppBrowser(userAgent);
  if (inApp) return inApp;
  return "browser";
}

export function normalizeMapViewMode(
  mode?: string | null
): AnalyticsMapViewMode | undefined {
  if (!mode || typeof mode !== "string") return undefined;
  switch (mode.trim().toLowerCase()) {
    case "3d":
      return "3d";
    case "satellite":
      return "satellite";
    case "road":
    case "street":
      return "road";
    default:
      return undefined;
  }
}

export function normalizeSearchQuery(query: string): string {
  if (!query || typeof query !== "string") return "";
  const collapsed = query.trim().replace(/\s+/g, " ").toLowerCase();
  if (!collapsed) return "";
  const chars = Array.from(collapsed);
  return chars.length <= MAX_SEARCH_QUERY_LENGTH
    ? collapsed
    : chars.slice(0, MAX_SEARCH_QUERY_LENGTH).join("");
}

/**
 * Returns false on /admin/* routes, draft preview URLs (?preview_version_id=),
 * offline browsers, or active Mock GPS developer mode.
 */
export function shouldTrackAnalyticsContext(
  ctx: AnalyticsContextCheckInput
): boolean {
  if (ctx.isOffline || ctx.isMockGps) return false;
  const pathname = typeof ctx.pathname === "string" ? ctx.pathname.trim() : "";
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return false;
  }
  const search = typeof ctx.search === "string" ? ctx.search : "";
  if (search) {
    try {
      const params = new URLSearchParams(
        search.startsWith("?") ? search.slice(1) : search
      );
      if (params.has("preview_version_id")) {
        return false;
      }
    } catch {
      if (search.includes("preview_version_id=")) {
        return false;
      }
    }
  }
  return true;
}

let inMemoryLastPageViewMs: number | null = null;

/**
 * Deduplicates page_view events to at most once every 30 minutes per sessionStorage session.
 */
export function shouldRecordPageView(
  nowMs: number = Date.now(),
  storageOverride?: StorageLike | null
): boolean {
  if (!Number.isFinite(nowMs)) return false;
  const storage = getSafeSessionStorage(storageOverride);
  if (storage) {
    try {
      const raw = storage.getItem(ANALYTICS_LAST_PAGE_VIEW_KEY);
      if (raw !== null) {
        const lastMs = Number(raw);
        if (Number.isFinite(lastMs) && nowMs - lastMs < PAGE_VIEW_DEDUP_MS) {
          return false;
        }
      }
      storage.setItem(ANALYTICS_LAST_PAGE_VIEW_KEY, String(nowMs));
      return true;
    } catch {
      // Fall through to in-memory dedup if storage writes fail
    }
  }
  if (
    inMemoryLastPageViewMs !== null &&
    nowMs - inMemoryLastPageViewMs < PAGE_VIEW_DEDUP_MS
  ) {
    return false;
  }
  inMemoryLastPageViewMs = nowMs;
  return true;
}

const inMemoryQrScanKeys = new Set<string>();
const MAX_STORED_QR_SCAN_KEYS = 50;

/**
 * Deduplicates qr_scan events per (session_id, origin_node_id) in sessionStorage
 * so reloading a tab with ?start_node= still in the URL does not double-count.
 */
export function shouldRecordQrScan(
  sessionId: string,
  originNodeId: number,
  storageOverride?: StorageLike | null
): boolean {
  const sid = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!Number.isInteger(originNodeId) || originNodeId <= 0) return false;
  const dedupKey = `${sid || "anon"}:${originNodeId}`;

  const storage = getSafeSessionStorage(storageOverride);
  if (storage) {
    try {
      const raw = storage.getItem(ANALYTICS_QR_SCANS_KEY);
      let list: string[] = [];
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed.filter((item): item is string => typeof item === "string");
        }
      }
      if (list.includes(dedupKey)) {
        return false;
      }
      list.push(dedupKey);
      if (list.length > MAX_STORED_QR_SCAN_KEYS) {
        list = list.slice(list.length - MAX_STORED_QR_SCAN_KEYS);
      }
      storage.setItem(ANALYTICS_QR_SCANS_KEY, JSON.stringify(list));
      return true;
    } catch {
      // Fall through to in-memory dedup if storage is blocked or full
    }
  }

  if (inMemoryQrScanKeys.has(dedupKey)) {
    return false;
  }
  inMemoryQrScanKeys.add(dedupKey);
  if (inMemoryQrScanKeys.size > MAX_STORED_QR_SCAN_KEYS) {
    const oldest = inMemoryQrScanKeys.values().next().value;
    if (oldest !== undefined) inMemoryQrScanKeys.delete(oldest);
  }
  return true;
}

export function resolveAnalyticsEndpoint(baseUrl: string = API_BASE_URL): string {
  const trimmed = typeof baseUrl === "string" ? baseUrl.trim().replace(/\/+$/, "") : "";
  return trimmed ? `${trimmed}${ANALYTICS_ENDPOINT}` : ANALYTICS_ENDPOINT;
}

export function isCrossOriginUrl(targetUrl: string, currentOrigin: string): boolean {
  if (!targetUrl || !currentOrigin) return false;
  try {
    return new URL(targetUrl, currentOrigin).origin !== currentOrigin;
  } catch {
    return false;
  }
}

function toPositiveInt(value?: number | null): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    return undefined;
  }
  return value;
}

/**
 * Fires a single PDPA-safe analytics event using navigator.sendBeacon with fetch(keepalive) fallback.
 * Strictly non-blocking and fails silently so navigation is never impacted.
 */
export function trackAnalyticsEvent(
  payload: TrackAnalyticsEventInput,
  options?: TrackAnalyticsOptions
): boolean {
  if (typeof window === "undefined") return false;
  try {
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    if (
      !shouldTrackAnalyticsContext({
        pathname: window.location.pathname,
        search: window.location.search,
        isOffline,
        isMockGps: Boolean(options?.isMockGps),
      })
    ) {
      return false;
    }

    let normalizedQuery: string | undefined;
    if (payload.event_type === "search_no_result") {
      normalizedQuery = normalizeSearchQuery(payload.search_query ?? "");
      if (!normalizedQuery) return false;
    }

    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const wirePayload: Record<string, string | number> = {
      event_type: payload.event_type,
      session_id: getOrCreateAnalyticsSessionId(),
      device_os: detectDeviceOs(ua),
      browser_context: detectBrowserContext(ua),
    };

    const targetId = toPositiveInt(payload.target_node_id);
    if (targetId !== undefined) wirePayload.target_node_id = targetId;

    const originId = toPositiveInt(payload.origin_node_id);
    if (originId !== undefined) wirePayload.origin_node_id = originId;

    if (normalizedQuery !== undefined) {
      wirePayload.search_query = normalizedQuery;
    }

    const mode = normalizeMapViewMode(payload.map_view_mode);
    if (mode !== undefined) wirePayload.map_view_mode = mode;

    const body = JSON.stringify(wirePayload);
    const endpoint = resolveAnalyticsEndpoint(API_BASE_URL);
    const crossOrigin = isCrossOriginUrl(endpoint, window.location.origin);

    if (
      !crossOrigin &&
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function"
    ) {
      try {
        const blob = new Blob([body], { type: "application/json" });
        const queued = navigator.sendBeacon(endpoint, blob);
        if (queued) return true;
      } catch {
        // Fall through to fetch(keepalive) below
      }
    }

    if (typeof fetch === "function") {
      try {
        void fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          keepalive: true,
          credentials: "omit",
        }).catch(() => {
          // Fail silently — never disrupt navigation
        });
        return true;
      } catch {
        // Fail silently — never disrupt navigation
      }
    }
  } catch {
    // Fail silently — never disrupt navigation
  }
  return false;
}
