import { NextResponse } from "next/server";

const THAI_RE = /[\u0E00-\u0E7F]/;
const LATIN_RE = /[A-Za-z]/;
const MAX_BATCH = 30;
const MAX_TEXT_LEN = 500;
const MAX_CACHE_ENTRIES = 2500;
const CONCURRENCY = 5;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 25;

// Process-wide in-memory cache so repeated requests across users cost 0 external calls
const serverCache = new Map<string, string>();

// Lightweight sliding-window per-IP rate limiter with lazy stale-entry cleanup
const ipRateWindows = new Map<string, number[]>();
let lastRateCleanupAt = Date.now();

function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

function checkTranslateRateLimit(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (ipRateWindows.size > 200 || now - lastRateCleanupAt >= RATE_LIMIT_WINDOW_MS) {
    lastRateCleanupAt = now;
    for (const [key, timestamps] of ipRateWindows) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        ipRateWindows.delete(key);
      } else {
        ipRateWindows.set(key, active);
      }
    }
  }

  const prev = ipRateWindows.get(ip) ?? [];
  const active = prev.filter((ts) => ts > cutoff);
  if (active.length >= RATE_LIMIT_MAX_REQUESTS) {
    ipRateWindows.set(ip, active);
    return false;
  }
  active.push(now);
  ipRateWindows.set(ip, active);
  return true;
}

function isSameOriginRequest(request: Request): boolean {
  const reqHost = (
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    ""
  )
    .split(",")[0]
    ?.trim()
    .toLowerCase();

  const originHeader = request.headers.get("origin")?.trim() || "";
  const refererHeader = request.headers.get("referer")?.trim() || "";
  const candidate = originHeader || refererHeader;

  if (candidate) {
    try {
      const parsed = new URL(candidate);
      const candHost = parsed.host.toLowerCase();
      if (reqHost && candHost === reqHost) {
        return true;
      }
      // Allow localhost / 127.0.0.1 interchangeably in local development
      const candHostname = parsed.hostname.toLowerCase();
      const reqHostname = reqHost.split(":")[0];
      const isLocalPair =
        (candHostname === "localhost" || candHostname === "127.0.0.1") &&
        (reqHostname === "localhost" || reqHostname === "127.0.0.1");
      return isLocalPair;
    } catch {
      return false;
    }
  }

  // Fallback when Origin/Referer are absent: reject explicit cross-site fetches
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site" && fetchSite !== "none") {
    return false;
  }
  return Boolean(reqHost);
}

function setCache(key: string, value: string) {
  if (serverCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = serverCache.keys().next().value;
    if (firstKey !== undefined) serverCache.delete(firstKey);
  }
  serverCache.set(key, value);
}

async function translateViaGoogle(
  text: string,
  from: string,
  to: string
): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      from
    )}&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "application/json",
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    const segments = data[0] as unknown[];
    const joined = segments
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : ""))
      .join("")
      .trim();
    return joined || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function translateViaMyMemory(
  text: string,
  from: string,
  to: string
): Promise<string | null> {
  if (text.length > 480) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text
    )}&langpair=${encodeURIComponent(from)}|${encodeURIComponent(to)}`;
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      responseStatus?: number;
      responseData?: { translatedText?: string };
    };
    const translated = data?.responseData?.translatedText?.trim();
    if (
      data?.responseStatus === 200 &&
      translated &&
      !translated.toUpperCase().includes("MYMEMORY WARNING")
    ) {
      return translated;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function translateSingle(
  text: string,
  from: string,
  to: string
): Promise<string> {
  const cacheKey = `${from}:${to}:${text}`;
  const cached = serverCache.get(cacheKey);
  if (cached) return cached;

  const googleResult = await translateViaGoogle(text, from, to);
  if (googleResult) {
    setCache(cacheKey, googleResult);
    return googleResult;
  }

  const mmResult = await translateViaMyMemory(text, from, to);
  if (mmResult) {
    setCache(cacheKey, mmResult);
    return mmResult;
  }

  return text;
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Cross-origin translation requests are not allowed" },
      { status: 403 }
    );
  }

  const clientIp = getClientIp(request);
  if (!checkTranslateRateLimit(clientIp)) {
    return NextResponse.json(
      { error: "Too many translation requests. Please try again shortly." },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      texts?: unknown;
      from?: unknown;
      to?: unknown;
    };

    const from =
      typeof body.from === "string" && /^[a-z]{2}$/i.test(body.from)
        ? body.from.toLowerCase()
        : "th";
    const to =
      typeof body.to === "string" && /^[a-z]{2}$/i.test(body.to)
        ? body.to.toLowerCase()
        : "en";

    if (from === to) {
      return NextResponse.json({ translations: {} });
    }

    if (!Array.isArray(body.texts)) {
      return NextResponse.json(
        { error: "texts must be an array of strings" },
        { status: 400 }
      );
    }

    const unique: string[] = [];
    const seen = new Set<string>();
    for (const item of body.texts) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      const hasExpectedSourceScript =
        from === "th"
          ? THAI_RE.test(trimmed)
          : from === "en"
            ? LATIN_RE.test(trimmed) && !THAI_RE.test(trimmed)
            : true;
      if (
        !trimmed ||
        trimmed.length > MAX_TEXT_LEN ||
        !hasExpectedSourceScript ||
        seen.has(trimmed)
      ) {
        continue;
      }
      seen.add(trimmed);
      unique.push(trimmed);
      if (unique.length >= MAX_BATCH) break;
    }

    const translations: Record<string, string> = {};
    let idx = 0;

    async function worker() {
      while (idx < unique.length) {
        const current = unique[idx++];
        const translated = await translateSingle(current, from, to);
        if (translated && translated !== current) {
          translations[current] = translated;
        }
      }
    }

    const workerCount = Math.min(CONCURRENCY, unique.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return NextResponse.json({ translations });
  } catch {
    return NextResponse.json(
      { error: "Invalid translation request" },
      { status: 400 }
    );
  }
}
