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
  normalizeSearchQuery,
  resolveAnalyticsEndpoint,
  sanitizeClientSearchQuery,
  sanitizeClientTargetLabel,
  shouldRecordPageView,
  shouldRecordQrScan,
  shouldRecordSearchEvent,
  shouldTrackAnalyticsContext,
  type StorageLike,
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

  it("normalizes search queries with trim, whitespace collapse, lowercase, and 80-char cap", () => {
    assert.equal(normalizeSearchQuery("   "), "");
    assert.equal(normalizeSearchQuery("  CT   Scan  2F "), "ct scan 2f");
    assert.equal(normalizeSearchQuery("ก".repeat(150)).length, 80);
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

  it("deduplicates identical search events within 30 seconds per session", () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    assert.equal(shouldRecordSearchEvent("submit:รังสี", t0, storage), true);
    assert.equal(shouldRecordSearchEvent("submit:รังสี", t0 + 1_000, storage), false);
    assert.equal(
      shouldRecordSearchEvent("submit:รังสี", t0 + SEARCH_EVENT_DEDUP_MS - 1, storage),
      false
    );
    assert.equal(
      shouldRecordSearchEvent("submit:รังสี", t0 + SEARCH_EVENT_DEDUP_MS, storage),
      true
    );
    // Different key is not blocked by previous key
    assert.equal(
      shouldRecordSearchEvent("select:building:12:ตึกร่มเย็น", t0 + 5_000, storage),
      true
    );
    assert.equal(
      shouldRecordSearchEvent("select:building:12:ตึกร่มเย็น", t0 + 10_000, storage),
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
