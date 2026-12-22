export type AllowedTranslateLang = "th" | "en";

export const ALLOWED_TRANSLATE_LANGS = new Set<AllowedTranslateLang>([
  "th",
  "en",
]);

export interface TranslateGuardOptions {
  /** Trust reverse-proxy headers (X-Forwarded-Host / X-Forwarded-For / CF-Connecting-IP). */
  trustProxy?: boolean;
  /** Additional explicitly allowed hostnames (e.g. from ALLOWED_TRANSLATE_HOSTS). */
  allowedHosts?: string[];
}

export type ValidateLanguagesResult =
  | { ok: true; from: AllowedTranslateLang; to: AllowedTranslateLang }
  | { ok: false; error: string };

const HOSTNAME_WITH_OPTIONAL_PORT_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_RE = /^[0-9a-f:]{2,45}$/i;

function isValidIpv4(ip: string): boolean {
  const m = ip.match(IPV4_RE);
  if (!m) return false;
  for (let i = 1; i <= 4; i++) {
    const octet = Number(m[i]);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return false;
  }
  return true;
}

function isValidIp(raw: string): boolean {
  const cleaned = raw.trim().replace(/^\[|\]$/g, "");
  if (!cleaned) return false;
  if (isValidIpv4(cleaned)) return true;
  return cleaned.includes(":") && IPV6_RE.test(cleaned);
}

function normalizeValidHost(raw: string | null | undefined): string {
  const first = (raw || "").split(",")[0]?.trim().toLowerCase() || "";
  if (!first || first.length > 255) return "";
  if (!HOSTNAME_WITH_OPTIONAL_PORT_RE.test(first)) return "";

  const { hostname, port } = splitHostAndPort(first);
  if (IPV4_RE.test(hostname) && !isValidIpv4(hostname)) return "";
  if (port !== "") {
    const portNum = Number(port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return "";
    }
  }
  return first;
}

function splitHostAndPort(host: string): { hostname: string; port: string } {
  if (host.startsWith("[")) {
    const endBracket = host.indexOf("]");
    if (endBracket < 0) return { hostname: host, port: "" };
    const hostname = host.slice(0, endBracket + 1);
    const rest = host.slice(endBracket + 1);
    const port = rest.startsWith(":") ? rest.slice(1) : "";
    return { hostname, port };
  }
  const colonIdx = host.lastIndexOf(":");
  if (colonIdx > -1) {
    return {
      hostname: host.slice(0, colonIdx),
      port: host.slice(colonIdx + 1),
    };
  }
  return { hostname: host, port: "" };
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]"
  );
}

function isTryCloudflareHost(host: string): boolean {
  const { hostname } = splitHostAndPort(host);
  return (
    hostname.endsWith(".trycloudflare.com") &&
    hostname.length > ".trycloudflare.com".length
  );
}

function normalizeExplicitAllowedHosts(hosts?: string[]): Set<string> {
  const set = new Set<string>();
  if (!hosts) return set;
  for (const item of hosts) {
    const cleaned = normalizeValidHost(item);
    if (cleaned) set.add(cleaned);
  }
  return set;
}

function parseLang(
  raw: unknown,
  fallback: AllowedTranslateLang
): AllowedTranslateLang | null {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (ALLOWED_TRANSLATE_LANGS.has(normalized as AllowedTranslateLang)) {
    return normalized as AllowedTranslateLang;
  }
  return null;
}

/**
 * Strictly restricts `/api/translate` language pairs to `th` and `en`.
 * Rejects arbitrary 2-letter language codes and non-string inputs.
 */
export function validateTranslateLanguages(
  fromRaw: unknown,
  toRaw: unknown
): ValidateLanguagesResult {
  const from = parseLang(fromRaw, "th");
  const to = parseLang(toRaw, "en");
  if (!from || !to) {
    return {
      ok: false,
      error: "Only 'th' and 'en' translation languages are supported",
    };
  }
  return { ok: true, from, to };
}

/**
 * Validates that a `/api/translate` request comes from a genuine same-origin browser page:
 * - Rejects explicit cross-site fetches (`Sec-Fetch-Site: cross-site`).
 * - Requires a valid `http:`/`https:` `Origin` or `Referer` header (blocks bare curl abuse).
 * - Uses `Host` (or `requestUrl` host) as the primary target host, supporting localhost, LAN IPv4
 *   (e.g. `192.168.x.x:3000`), and Cloudflare Tunnel domains.
 * - Never blindly trusts `X-Forwarded-Host` unless `trustProxy` is enabled, or when `Host` is
 *   loopback with a `CF-Ray` header and a valid `*.trycloudflare.com` forwarded host (or explicit allowlist).
 */
export function isSameOriginTranslateRequest(
  headers: Headers,
  requestUrl?: string,
  options?: TranslateGuardOptions
): boolean {
  const fetchSite = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "cross-site") {
    return false;
  }

  const originHeader = headers.get("origin")?.trim() || "";
  const refererHeader = headers.get("referer")?.trim() || "";
  if (originHeader.toLowerCase() === "null") {
    return false;
  }

  const candidate = originHeader || refererHeader;
  if (!candidate) {
    return false;
  }

  let parsedCandidate: URL;
  try {
    parsedCandidate = new URL(candidate);
  } catch {
    return false;
  }

  if (
    parsedCandidate.protocol !== "http:" &&
    parsedCandidate.protocol !== "https:"
  ) {
    return false;
  }

  const candHost = normalizeValidHost(parsedCandidate.host);
  if (!candHost) {
    return false;
  }

  const allowedTargetHosts = new Set<string>();
  const primaryHost = normalizeValidHost(headers.get("host"));
  if (primaryHost) {
    allowedTargetHosts.add(primaryHost);
  } else if (requestUrl) {
    try {
      const urlHost = normalizeValidHost(new URL(requestUrl).host);
      if (urlHost) allowedTargetHosts.add(urlHost);
    } catch {
      // Ignore invalid requestUrl
    }
  }

  const explicitAllowed = normalizeExplicitAllowedHosts(options?.allowedHosts);
  const forwardedHost = normalizeValidHost(headers.get("x-forwarded-host"));
  const hasCfRay = Boolean(headers.get("cf-ray")?.trim());
  const primaryIsLoopback =
    primaryHost !== "" &&
    isLoopbackHostname(splitHostAndPort(primaryHost).hostname);

  if (forwardedHost) {
    if (options?.trustProxy) {
      allowedTargetHosts.add(forwardedHost);
    } else if (
      primaryIsLoopback &&
      ((hasCfRay && isTryCloudflareHost(forwardedHost)) ||
        explicitAllowed.has(forwardedHost))
    ) {
      allowedTargetHosts.add(forwardedHost);
    }
  }

  if (allowedTargetHosts.size === 0) {
    return false;
  }

  if (allowedTargetHosts.has(candHost)) {
    return true;
  }

  // Allow localhost <-> 127.0.0.1 interchangeably ONLY when the port matches
  const candParts = splitHostAndPort(candHost);
  if (isLoopbackHostname(candParts.hostname)) {
    for (const target of allowedTargetHosts) {
      const targetParts = splitHostAndPort(target);
      if (
        isLoopbackHostname(targetParts.hostname) &&
        candParts.port === targetParts.port
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Extracts a client IP for sliding-window rate limiting.
 * - By default (`trustProxy` disabled): ignores spoofable `X-Forwarded-For` / `X-Real-IP` /
 *   `CF-Connecting-IP` headers and returns `"local"`.
 * - When `trustProxy` is explicitly enabled behind a trusted reverse proxy / Cloudflare Tunnel:
 *   prefers valid `CF-Connecting-IP`, then `X-Real-IP`, then the rightmost valid IP in `X-Forwarded-For`.
 */
export function extractTranslateClientIp(
  headers: Headers,
  options?: Pick<TranslateGuardOptions, "trustProxy">
): string {
  if (!options?.trustProxy) {
    return "local";
  }

  const cfIp = headers.get("cf-connecting-ip")?.trim() || "";
  if (isValidIp(cfIp)) return cfIp;

  const realIp = headers.get("x-real-ip")?.trim() || "";
  if (isValidIp(realIp)) return realIp;

  const forwarded = headers.get("x-forwarded-for") || "";
  if (forwarded) {
    const parts = forwarded
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    // Rightmost entry is appended by the trusted proxy and cannot be spoofed by the client
    for (let i = parts.length - 1; i >= 0; i--) {
      if (isValidIp(parts[i])) {
        return parts[i];
      }
    }
  }

  return "local";
}

export function getTranslateGuardOptionsFromEnv(): TranslateGuardOptions {
  const trustProxyRaw = (process.env.TRUST_PROXY || "").trim().toLowerCase();
  const trustProxy = trustProxyRaw === "1" || trustProxyRaw === "true";
  const allowedHosts = (process.env.ALLOWED_TRANSLATE_HOSTS || "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  return { trustProxy, allowedHosts };
}
