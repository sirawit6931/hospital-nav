import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PAGE_VIEW_DEDUP_MS,
  SEARCH_EVENT_DEDUP_MS,
  containsClientPDPAIdentifierDigits,
  detectBrowserContext,
  detectDeviceOs,
  getOrCreateAnalyticsSessionId,
  isCrossOriginUrl,
  normalizeMapViewMode,
  parseQrStartNodeId,
  recordQrScanOnce,
  resolveAnalyticsEndpoint,
  sanitizeClientSearchQuery,
  sanitizeClientTargetLabel,
  shouldRecordPageView,
  shouldRecordQrScan,
  shouldRecordSearchEvent,
  shouldTrackAnalyticsContext,
  type StorageLike,
  type TrackAnalyticsEventInput,
} from "../lib/analytics";

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? (map.get(key) ?? null) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
}

describe("analytics helpers", () => {
  it("detects device OS accurately", () => {
    assert.equal(
      detectDeviceOs(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0"
      ),
      "android"
    );
    assert.equal(
      detectDeviceOs(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15"
      ),
      "ios"
    );
    assert.equal(
      detectDeviceOs(
        "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15"
      ),
      "ios"
    );
    assert.equal(
      detectDeviceOs(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      ),
      "desktop"
    );
    assert.equal(
      detectDeviceOs(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/537.36"
      ),
      "desktop"
    );
    assert.equal(detectDeviceOs(""), "other");
    assert.equal(detectDeviceOs("CustomBot/1.0"), "other");
  });

  it("detects browser context including Thai in-app browsers", () => {
    assert.equal(
      detectBrowserContext("Mozilla/5.0 (iPhone) Line/14.1.0"),
      "line"
    );
    assert.equal(
      detectBrowserContext("Mozilla/5.0 (Linux; Android 13) FBAN/FBIOS;"),
      "facebook"
    );
    assert.equal(
      detectBrowserContext("Mozilla/5.0 (iPhone) FBAN/MessengerForiOS;"),
      "messenger"
    );
    assert.equal(
      detectBrowserContext("Mozilla/5.0 (Windows NT 10.0) Chrome/124.0"),
      "browser"
    );
    assert.equal(detectBrowserContext(""), "other");
  });

  it("deduplicates page_view to once every 30 minutes per sessionStorage", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    assert.equal(shouldRecordPageView(t0, storage), true);
    assert.equal(shouldRecordPageView(t0 + 1000, storage), false);
    assert.equal(
      shouldRecordPageView(t0 + PAGE_VIEW_DEDUP_MS - 1, storage),
      false
    );
    assert.equal(shouldRecordPageView(t0 + PAGE_VIEW_DEDUP_MS, storage), true);
    assert.equal(
      shouldRecordPageView(t0 + PAGE_VIEW_DEDUP_MS + 60_000, storage),
      false
    );
  });

  it("persists anonymous session ID in provided sessionStorage", () => {
    const storage = createMemoryStorage();
    const first = getOrCreateAnalyticsSessionId(storage);
    const second = getOrCreateAnalyticsSessionId(storage);
    assert.ok(first.length >= 8 && first.length <= 64);
    assert.equal(first, second);
  });

  it("deduplicates qr_scan per (session_id, origin_node_id) across reloads", () => {
    const storage = createMemoryStorage();
    assert.equal(shouldRecordQrScan("sess-a", 12, storage), true);
    assert.equal(shouldRecordQrScan("sess-a", 12, storage), false);
    assert.equal(shouldRecordQrScan("sess-a", 15, storage), true);
    assert.equal(shouldRecordQrScan("sess-b", 12, storage), true);
    assert.equal(shouldRecordQrScan("sess-a", 0, storage), false);
  });

  it("parses QR start node IDs from ?start_node=, legacy ?start_node_id=, and ?from=", () => {
    assert.equal(parseQrStartNodeId("?start_node=7091"), 7091);
    assert.equal(parseQrStartNodeId("start_node_id=7100"), 7100);
    assert.equal(parseQrStartNodeId("?from=42"), 42);
    assert.equal(parseQrStartNodeId(new URLSearchParams("start_node=88&from=99")), 88);
    assert.equal(parseQrStartNodeId("?start_node=0"), null);
    assert.equal(parseQrStartNodeId("?start_node=-5"), null);
    assert.equal(parseQrStartNodeId("?start_node=7091abc"), null);
    assert.equal(parseQrStartNodeId("?to=7091"), null);
    assert.equal(parseQrStartNodeId(""), null);
  });

  it("records qr_scan once per session/node, prevents StrictMode double-count, and allows new QR nodes or new sessions", () => {
    const sent: TrackAnalyticsEventInput[] = [];
    const sendEvent = (payload: TrackAnalyticsEventInput) => {
      sent.push(payload);
      return true;
    };

    const tab1Storage = createMemoryStorage();
    // First scan of node 7091 -> sent
    assert.equal(
      recordQrScanOnce(7091, {
        pathname: "/",
        search: "?start_node=7091",
        mapViewMode: "3d",
        storage: tab1Storage,
        sendEvent,
      }),
      true
    );
    // StrictMode / re-render / reload of same node in same session -> deduped
    assert.equal(
      recordQrScanOnce(7091, {
        pathname: "/",
        search: "?start_node=7091",
        mapViewMode: "3d",
        storage: tab1Storage,
        sendEvent,
      }),
      false
    );
    // Scanning a different QR node in the same session -> sent
    assert.equal(
      recordQrScanOnce(7100, {
        pathname: "/",
        search: "?start_node=7100",
        mapViewMode: "satellite",
        storage: tab1Storage,
        sendEvent,
      }),
      true
    );
    // Opening a brand-new tab/session for node 7091 -> sent again
    const tab2Storage = createMemoryStorage();
    assert.equal(
      recordQrScanOnce(7091, {
        pathname: "/",
        search: "?start_node=7091",
        mapViewMode: "3d",
        storage: tab2Storage,
        sendEvent,
      }),
      true
    );
    // Draft preview / admin / Mock GPS / offline -> blocked
    assert.equal(
      recordQrScanOnce(7091, {
        pathname: "/",
        search: "?start_node=7091&preview_version_id=44",
        storage: createMemoryStorage(),
        sendEvent,
      }),
      false
    );
    assert.equal(
      recordQrScanOnce(7091, {
        pathname: "/",
        search: "?start_node=7091",
        isMockGps: true,
        storage: createMemoryStorage(),
        sendEvent,
      }),
      false
    );

    assert.equal(sent.length, 3);
    assert.deepEqual(
      sent.map((e) => ({ type: e.event_type, origin: e.origin_node_id })),
      [
        { type: "qr_scan", origin: 7091 },
        { type: "qr_scan", origin: 7100 },
        { type: "qr_scan", origin: 7091 },
      ]
    );
  });

  it("resolves analytics endpoint from API base URL and detects cross-origin", () => {
    assert.equal(resolveAnalyticsEndpoint(""), "/api/analytics/event");
    assert.equal(
      resolveAnalyticsEndpoint("http://localhost:8080/"),
      "http://localhost:8080/api/analytics/event"
    );
    assert.equal(
      isCrossOriginUrl("/api/analytics/event", "http://localhost:3000"),
      false
    );
    assert.equal(
      isCrossOriginUrl(
        "http://localhost:8080/api/analytics/event",
        "http://localhost:3000"
      ),
      true
    );
    assert.equal(
      isCrossOriginUrl(
        "https://demo.trycloudflare.com/api/analytics/event",
        "https://demo.trycloudflare.com"
      ),
      false
    );
  });

  it("filters noise and PDPA-sensitive identifiers on client search queries", () => {
    assert.equal(sanitizeClientSearchQuery("ก"), "");
    assert.equal(sanitizeClientSearchQuery("a"), "");
    assert.equal(sanitizeClientSearchQuery("กขคง".repeat(20) + "จ"), "");
    assert.equal(sanitizeClientSearchQuery("กขคง".repeat(20)).length, 80);
    assert.equal(sanitizeClientSearchQuery("งงงงงงง"), "");
    assert.equal(sanitizeClientSearchQuery("aaaaa"), "");
    assert.equal(sanitizeClientSearchQuery("aaaa"), "aaaa");
    assert.equal(sanitizeClientSearchQuery("--- ???"), "");
    assert.equal(sanitizeClientSearchQuery("0812345678"), "");
    assert.equal(sanitizeClientSearchQuery("081-234-5678"), "");
    assert.equal(sanitizeClientSearchQuery("081 234 5678"), "");
    assert.equal(sanitizeClientSearchQuery("081.234.5678"), "");
    assert.equal(sanitizeClientSearchQuery("08/123/4567"), "");
    assert.equal(sanitizeClientSearchQuery("HN 1234567"), "");
    assert.equal(sanitizeClientSearchQuery("๐๘๑-๒๓๔-๕๖๗๘"), "");
    assert.equal(containsClientPDPAIdentifierDigits("ตึก 10 ชั้น"), false);
    assert.equal(sanitizeClientSearchQuery("  ตึก   10  ชั้น "), "ตึก 10 ชั้น");
    assert.equal(sanitizeClientSearchQuery("  MRI   Center "), "mri center");
    assert.equal(sanitizeClientTargetLabel("อาคารร่มเย็น (ตึก 10 ชั้น)"), "อาคารร่มเย็น (ตึก 10 ชั้น)");
    assert.equal(sanitizeClientTargetLabel("081-234-5678"), "");
  });

  it("deduplicates identical search_select events within 30 seconds per session", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    assert.equal(
      shouldRecordSearchEvent("select:building:12:ตึกร่มเย็น", t0, storage),
      true
    );
    assert.equal(
      shouldRecordSearchEvent("select:building:12:ตึกร่มเย็น", t0 + 1_000, storage),
      false
    );
    assert.equal(
      shouldRecordSearchEvent(
        "select:building:12:ตึกร่มเย็น",
        t0 + SEARCH_EVENT_DEDUP_MS - 1,
        storage
      ),
      false
    );
    assert.equal(
      shouldRecordSearchEvent(
        "select:building:12:ตึกร่มเย็น",
        t0 + SEARCH_EVENT_DEDUP_MS,
        storage
      ),
      true
    );
    // Different key is not blocked by previous key
    assert.equal(
      shouldRecordSearchEvent("select:department:5:คลินิกตา", t0 + 5_000, storage),
      true
    );
    assert.equal(
      shouldRecordSearchEvent("select:department:5:คลินิกตา", t0 + 10_000, storage),
      false
    );
  });

  it("normalizes map view mode (including street -> road)", () => {
    assert.equal(normalizeMapViewMode("3d"), "3d");
    assert.equal(normalizeMapViewMode("satellite"), "satellite");
    assert.equal(normalizeMapViewMode("street"), "road");
    assert.equal(normalizeMapViewMode("road"), "road");
    assert.equal(normalizeMapViewMode("unknown"), undefined);
  });

  it("excludes /admin/*, ?preview_version_id=, offline, and Mock GPS contexts", () => {
    assert.equal(
      shouldTrackAnalyticsContext({ pathname: "/", search: "" }),
      true
    );
    assert.equal(
      shouldTrackAnalyticsContext({ pathname: "/", search: "?start_node=12" }),
      true
    );
    assert.equal(
      shouldTrackAnalyticsContext({ pathname: "/admin", search: "" }),
      false
    );
    assert.equal(
      shouldTrackAnalyticsContext({ pathname: "/admin/dashboard", search: "" }),
      false
    );
    assert.equal(
      shouldTrackAnalyticsContext({
        pathname: "/",
        search: "?preview_version_id=3",
      }),
      false
    );
    assert.equal(
      shouldTrackAnalyticsContext({
        pathname: "/",
        search: "?start_node=1&preview_version_id=3",
      }),
      false
    );
    assert.equal(
      shouldTrackAnalyticsContext({
        pathname: "/",
        search: "",
        isOffline: true,
      }),
      false
    );
    assert.equal(
      shouldTrackAnalyticsContext({
        pathname: "/",
        search: "",
        isMockGps: true,
      }),
      false
    );
  });
});
