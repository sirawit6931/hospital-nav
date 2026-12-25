import { API_BASE_URL } from "@/lib/api";
import { detectInAppBrowser } from "@/utils/browserCompat";

export const ANALYTICS_ENDPOINT = "/api/analytics/event";
export const ANALYTICS_SESSION_ID_KEY = "hospital-nav:analytics-session-id:v1";
export const ANALYTICS_LAST_PAGE_VIEW_KEY = "hospital-nav:analytics-last-pv:v1";
export const ANALYTICS_QR_SCANS_KEY = "hospital-nav:analytics-qr-scans:v1";
export const ANALYTICS_SEARCH_DEDUP_KEY = "hospital-nav:analytics-search-dedup:v1";
export const PAGE_VIEW_DEDUP_MS = 30 * 60 * 1000; // 30 minutes
export const SEARCH_EVENT_DEDUP_MS = 30 * 1000; // 30 seconds
export const MAX_SEARCH_QUERY_LENGTH = 80;
export const MIN_SEARCH_QUERY_LENGTH = 2;

export type AnalyticsEventType =
  | "page_view"
  | "qr_scan"
  | "route_preview"
  | "nav_start"
  | "nav_sim_start"
  | "manual_step_mode"
  | "search_select";

export type SearchTargetType = "building" | "department" | "service";

export type AnalyticsDeviceOs = "android" | "ios" | "desktop" | "other";

export type AnalyticsBrowserContext =
  | "browser"
  | "line"
  | "facebook"
  | "messenger"
  | "other";

export type AnalyticsMapViewMode = "3d" | "satellite" | "road";

export type AnalyticsRangeKey = "today" | "7d" | "30d" | "all" | "custom";

export interface TrackAnalyticsEventInput {
  event_type: AnalyticsEventType;
  target_node_id?: number | null;
  origin_node_id?: number | null;
  query_text?: string | null;
  target_type?: SearchTargetType | null;
  target_id?: number | null;
  target_label?: string | null;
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

export interface AnalyticsTopSelectedSearch {
  label: string;
  target_type: SearchTargetType | string;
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
  from?: string;
  to?: string;
  timezone: string;
  generated_at: string;
  retention_days: number;
  kpis: AnalyticsKPIs;
  daily_trend: AnalyticsDailyPoint[];
  peak_hours: AnalyticsHourlyPoint[];
  top_destinations: AnalyticsTopDestination[];
  top_qr_origins: AnalyticsTopQROrigin[];
  top_selected_searches: AnalyticsTopSelectedSearch[];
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

const DIGIT_REGEX = /[0-9\u0E50-\u0E59]/;
const PDPA_SEP_REGEX = /[\s./-]/;
const LETTER_OR_DIGIT_REGEX = /[\p{L}\p{N}]/u;

/**
 * Returns true if input contains 7 or more consecutive digits (ASCII or Thai digits),
 * allowing '-', '.', '/', or whitespace separators between digits (phone/HN/ID numbers).
 */
export function containsClientPDPAIdentifierDigits(input: string): boolean {
  if (!input || typeof input !== "string") return false;
  let streak = 0;
  for (const ch of Array.from(input)) {
    if (DIGIT_REGEX.test(ch)) {
      streak += 1;
      if (streak >= 7) return true;
    } else if (streak > 0 && PDPA_SEP_REGEX.test(ch)) {
      continue;
    } else {
      streak = 0;
    }
  }
  return false;
}

function hasExcessiveRepeatedChars(input: string, maxStreak = 4): boolean {
  let prev = "";
  let streak = 0;
  for (const ch of Array.from(input)) {
    const norm = ch.toLowerCase();
    if (streak > 0 && norm === prev) {
      streak += 1;
      if (streak > maxStreak) return true;
    } else {
      prev = norm;
      streak = 1;
    }
  }
  return false;
}

/**
 * Client-side pre-filter mirroring backend sanitization & PDPA rules.
 * Returns empty string when the query should be rejected (noise or PII).
 */
export function sanitizeClientSearchQuery(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  const chars = Array.from(collapsed);
  if (
    chars.length < MIN_SEARCH_QUERY_LENGTH ||
    chars.length > MAX_SEARCH_QUERY_LENGTH
  ) {
    return "";
  }
  if (!LETTER_OR_DIGIT_REGEX.test(collapsed)) return "";
  if (hasExcessiveRepeatedChars(collapsed, 4)) return "";
  if (containsClientPDPAIdentifierDigits(collapsed)) return "";
  return collapsed.toLowerCase();
}

export function sanitizeClientTargetLabel(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  const chars = Array.from(collapsed);
  if (chars.length < MIN_SEARCH_QUERY_LENGTH || chars.length > 160) return "";
  if (!LETTER_OR_DIGIT_REGEX.test(collapsed)) return "";
  if (containsClientPDPAIdentifierDigits(collapsed)) return "";
  return collapsed;
}

const inMemorySearchDedup = new Map<string, number>();
const MAX_STORED_SEARCH_DEDUP_KEYS = 40;

/**
 * Deduplicates identical search events within a 30-second window per session.
 */
export function shouldRecordSearchEvent(
  dedupKey: string,
  nowMs: number = Date.now(),
  storageOverride?: StorageLike | null
): boolean {
  const key = typeof dedupKey === "string" ? dedupKey.trim() : "";
  if (!key || !Number.isFinite(nowMs)) return false;

  const storage = getSafeSessionStorage(storageOverride);
  if (storage) {
    try {
      const raw = storage.getItem(ANALYTICS_SEARCH_DEDUP_KEY);
      let entries: Record<string, number> = {};
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          entries = parsed as Record<string, number>;
        }
      }
      const lastMs = entries[key];
      if (
        typeof lastMs === "number" &&
        Number.isFinite(lastMs) &&
        nowMs - lastMs < SEARCH_EVENT_DEDUP_MS
      ) {
        return false;
      }
      // Prune expired entries and cap size
      const nextEntries: Record<string, number> = {};
      const validPairs = Object.entries(entries).filter(
        ([, ts]) =>
          typeof ts === "number" &&
          Number.isFinite(ts) &&
          nowMs - ts < SEARCH_EVENT_DEDUP_MS
      );
      for (const [k, ts] of validPairs.slice(-(MAX_STORED_SEARCH_DEDUP_KEYS - 1))) {
        nextEntries[k] = ts;
      }
      nextEntries[key] = nowMs;
      storage.setItem(ANALYTICS_SEARCH_DEDUP_KEY, JSON.stringify(nextEntries));
      return true;
    } catch {
      // Fall through to in-memory dedup
    }
  }

  const memLast = inMemorySearchDedup.get(key);
  if (memLast !== undefined && nowMs - memLast < SEARCH_EVENT_DEDUP_MS) {
    return false;
  }
  inMemorySearchDedup.set(key, nowMs);
  if (inMemorySearchDedup.size > MAX_STORED_SEARCH_DEDUP_KEYS) {
    for (const [k, ts] of inMemorySearchDedup.entries()) {
      if (nowMs - ts >= SEARCH_EVENT_DEDUP_MS) {
        inMemorySearchDedup.delete(k);
      }
    }
  }
  return true;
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

/**
 * Parses a positive integer QR start node ID from URL query parameters.
 * Supports `?start_node=`, legacy `?start_node_id=`, and `?from=`.
 */
export function parseQrStartNodeId(
  search: string | URLSearchParams | null | undefined
): number | null {
  if (!search) return null;
  let params: URLSearchParams;
  if (typeof search === "string") {
    const raw = search.startsWith("?") ? search.slice(1) : search;
    if (!raw) return null;
    try {
      params = new URLSearchParams(raw);
    } catch {
      return null;
    }
  } else {
    params = search;
  }

  const startParam =
    params.get("start_node") ||
    params.get("start_node_id") ||
    params.get("from");
  if (!startParam) return null;
  const trimmed = startParam.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export interface RecordQrScanOnceOptions {
  mapViewMode?: string | null;
  isMockGps?: boolean;
  pathname?: string | null;
  search?: string | null;
  isOffline?: boolean;
  storage?: StorageLike | null;
  sendEvent?: (
    payload: TrackAnalyticsEventInput,
    options?: TrackAnalyticsOptions
  ) => boolean;
}

/**
 * Records a single PDPA-safe `qr_scan` event for a resolved origin node ID,
 * deduplicated per (session_id, origin_node_id) so React StrictMode double-effects,
 * re-renders, or reloading the same QR tab do not double-count, while scanning a
 * different QR point or opening a new session still counts normally.
 */
export function recordQrScanOnce(
  originNodeId: number,
  options?: RecordQrScanOnceOptions
): boolean {
  if (!Number.isInteger(originNodeId) || originNodeId <= 0) {
    return false;
  }

  const pathname =
    options?.pathname !== undefined
      ? options.pathname
      : typeof window !== "undefined"
        ? window.location.pathname
        : "";
  const search =
    options?.search !== undefined
      ? options.search
      : typeof window !== "undefined"
        ? window.location.search
        : "";
  const isOffline =
    options?.isOffline !== undefined
      ? options.isOffline
      : typeof navigator !== "undefined" && navigator.onLine === false;

  if (
    !shouldTrackAnalyticsContext({
      pathname,
      search,
      isOffline,
      isMockGps: Boolean(options?.isMockGps),
    })
  ) {
    return false;
  }

  const sessionId = getOrCreateAnalyticsSessionId(options?.storage);
  if (!shouldRecordQrScan(sessionId, originNodeId, options?.storage)) {
    return false;
  }

  const sender = options?.sendEvent ?? trackAnalyticsEvent;
  return sender(
    {
      event_type: "qr_scan",
      origin_node_id: originNodeId,
      map_view_mode: options?.mapViewMode,
    },
    { isMockGps: Boolean(options?.isMockGps) }
  );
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

    if (typeof payload.query_text === "string" && payload.query_text.trim()) {
      wirePayload.query_text = payload.query_text.trim();
    }
    if (payload.target_type) {
      wirePayload.target_type = payload.target_type;
    }
    const searchTargetId = toPositiveInt(payload.target_id);
    if (searchTargetId !== undefined) {
      wirePayload.target_id = searchTargetId;
    }
    if (typeof payload.target_label === "string" && payload.target_label.trim()) {
      wirePayload.target_label = payload.target_label.trim();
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

export interface TrackSearchSelectInput {
  targetType: SearchTargetType;
  targetId?: number | null;
  targetLabel: string;
  queryText?: string | null;
}

/**
 * Intentional search selection event: user clicked a suggestion item from the dropdown.
 * Deduplicated for 30 seconds per session; invalid query_text is stripped while preserving target_label.
 */
export function trackSearchSelect(
  input: TrackSearchSelectInput,
  options?: TrackAnalyticsOptions
): boolean {
  const cleanLabel = sanitizeClientTargetLabel(input.targetLabel);
  if (!cleanLabel) return false;
  const targetId = toPositiveInt(input.targetId);
  const dedupKey = `select:${input.targetType}:${targetId ?? ""}:${cleanLabel.toLowerCase()}`;
  if (!shouldRecordSearchEvent(dedupKey)) return false;

  const cleanQuery = input.queryText
    ? sanitizeClientSearchQuery(input.queryText)
    : "";

  return trackAnalyticsEvent(
    {
      event_type: "search_select",
      target_type: input.targetType,
      target_id: targetId ?? null,
      target_label: cleanLabel,
      query_text: cleanQuery || undefined,
    },
    options
  );
}
