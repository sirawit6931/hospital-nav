import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import {
  MAX_SPOKEN_TEXT_LEN,
  formatSpokenNavigationText,
  type SpeechLang,
} from "@/lib/speechText";
import {
  extractTranslateClientIp,
  getTranslateGuardOptionsFromEnv,
  isSameOriginTranslateRequest,
} from "@/lib/translateGuard";

export const runtime = "nodejs";

const AZURE_VOICE_BY_LANG: Record<SpeechLang, string> = {
  th: "th-TH-PremwadeeNeural",
  en: "en-US-AriaNeural",
};

// Edge ReadAloud free endpoint voice fallback chain:
// th-TH-NiwatNeural responds reliably in <1s while PremwadeeNeural can intermittently drop turns on the free Edge socket.
const EDGE_VOICES_BY_LANG: Record<SpeechLang, readonly string[]> = {
  th: [
    (process.env.EDGE_TTS_VOICE_TH || "").trim() || "th-TH-NiwatNeural",
    "th-TH-PremwadeeNeural",
  ],
  en: [
    (process.env.EDGE_TTS_VOICE_EN || "").trim() || "en-US-AriaNeural",
    "en-US-JennyNeural",
  ],
};

const EDGE_VOICE_COOLDOWN_MS = 5 * 60_000;
const failedEdgeVoiceUntil = new Map<string, number>();

const DEFAULT_RATE = "-5%";
const RATE_RE = /^([+-]?)(\d{1,2})%$/;
const SYNTHESIS_TIMEOUT_MS = 3500;

// In-memory LRU cache bounds (150 entries / ~6 MB max)
const MAX_MEMORY_CACHE_ENTRIES = 150;
const MAX_MEMORY_CACHE_BYTES = 6 * 1024 * 1024;

// Sliding-window rate limiter bounds (generous for real nav + prefetch, blocks scraping)
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const MAX_RATE_LIMIT_KEYS = 2000;

const DISK_CACHE_DIR = path.join(process.cwd(), ".tts-cache");

type TtsProvider = "azure" | "edge-free";

interface SynthesisResult {
  audio: Buffer;
  provider: TtsProvider;
}

const memoryCache = new Map<string, Buffer>();
let memoryCacheBytes = 0;

// Share in-flight synthesis per SHA-256 key so concurrent requests / prefetch never open duplicate sockets
const inFlightSyntheses = new Map<string, Promise<SynthesisResult | null>>();

const ipRateWindows = new Map<string, number[]>();
let lastRateCleanupAt = Date.now();
let diskCacheDisabled = false;

function checkTtsRateLimit(ip: string): boolean {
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

  if (!ipRateWindows.has(ip) && ipRateWindows.size >= MAX_RATE_LIMIT_KEYS) {
    const oldestKey = ipRateWindows.keys().next().value;
    if (oldestKey !== undefined) {
      ipRateWindows.delete(oldestKey);
    }
  }

  active.push(now);
  ipRateWindows.set(ip, active);
  return true;
}

function getMemoryCache(key: string): Buffer | null {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  // Promote to most-recently-used
  memoryCache.delete(key);
  memoryCache.set(key, hit);
  return hit;
}

function setMemoryCache(key: string, audio: Buffer): void {
  if (audio.length === 0 || audio.length > MAX_MEMORY_CACHE_BYTES) return;

  const existing = memoryCache.get(key);
  if (existing) {
    memoryCacheBytes -= existing.length;
    memoryCache.delete(key);
  }

  while (
    memoryCache.size >= MAX_MEMORY_CACHE_ENTRIES ||
    memoryCacheBytes + audio.length > MAX_MEMORY_CACHE_BYTES
  ) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = memoryCache.get(oldestKey);
    if (evicted) memoryCacheBytes -= evicted.length;
    memoryCache.delete(oldestKey);
  }

  memoryCache.set(key, audio);
  memoryCacheBytes += audio.length;
}

async function readDiskCache(hash: string): Promise<Buffer | null> {
  if (diskCacheDisabled) return null;
  const filePath = path.join(DISK_CACHE_DIR, `${hash}.mp3`);
  try {
    const buf = await fs.readFile(filePath);
    if (buf.length > 0) {
      return buf;
    }
    // Remove corrupt 0-byte cache file automatically
    await fs.unlink(filePath).catch(() => {});
    return null;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code && code !== "ENOENT") {
      // Remove unreadable/corrupt file if possible without disabling healthy disk cache
      await fs.unlink(filePath).catch(() => {});
    }
    return null;
  }
}

async function writeDiskCache(hash: string, audio: Buffer): Promise<void> {
  if (diskCacheDisabled || audio.length === 0) return;
  const finalPath = path.join(DISK_CACHE_DIR, `${hash}.mp3`);
  const tmpPath = `${finalPath}.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 8)}.tmp`;

  try {
    await fs.mkdir(DISK_CACHE_DIR, { recursive: true });
    await fs.writeFile(tmpPath, audio);
    await fs.rename(tmpPath, finalPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EROFS" || code === "EACCES" || code === "EPERM") {
      diskCacheDisabled = true;
    }
  }
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function parseLang(raw: unknown): SpeechLang | null {
  if (raw === undefined || raw === null) return "th";
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "th" || normalized === "en") return normalized;
  return null;
}

function parseRate(raw: unknown): string | null {
  if (raw === undefined || raw === null) return DEFAULT_RATE;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = trimmed.match(RATE_RE);
  if (!match) return null;
  const sign = match[1] === "-" ? -1 : 1;
  const magnitude = Number(match[2]);
  const signedVal = sign * magnitude;
  if (!Number.isFinite(signedVal) || signedVal < -25 || signedVal > 25) {
    return null;
  }
  return signedVal >= 0 ? `+${signedVal}%` : `${signedVal}%`;
}

async function synthesizeViaAzure(
  escapedText: string,
  voice: string,
  lang: SpeechLang,
  rate: string,
  key: string,
  region: string
): Promise<Buffer | null> {
  const xmlLang = lang === "en" ? "en-US" : "th-TH";
  const ssml =
    `<speak version="1.0" xml:lang="${xmlLang}">` +
    `<voice name="${voice}">` +
    `<prosody rate="${rate}">${escapedText}</prosody>` +
    `</voice></speak>`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SYNTHESIS_TIMEOUT_MS);

  try {
    const endpoint = `https://${encodeURIComponent(
      region
    )}.tts.speech.microsoft.com/cognitiveservices/v1`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type": "application/ssml+xml; charset=utf-8",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
        "User-Agent": "hospital-nav-tts",
      },
      body: ssml,
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const arrayBuffer = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuffer);
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function synthesizeViaEdgeFree(
  escapedText: string,
  voice: string,
  rate: string
): Promise<Buffer | null> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: SYNTHESIS_TIMEOUT_MS,
    synthesisTimeoutMs: SYNTHESIS_TIMEOUT_MS,
  });

  let hardTimeout: ReturnType<typeof setTimeout> | null = null;

  try {
    const synthesisPromise = (async (): Promise<Buffer | null> => {
      await tts.setMetadata(
        voice,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
      );
      const { audioStream } = tts.toStream(escapedText, { rate });
      const chunks: Buffer[] = [];

      await new Promise<void>((resolve, reject) => {
        audioStream.on("data", (chunk: Buffer | Uint8Array) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        audioStream.once("end", resolve);
        audioStream.once("error", reject);
      });

      const merged = Buffer.concat(chunks);
      return merged.length > 0 ? merged : null;
    })();

    const timeoutPromise = new Promise<null>((resolve) => {
      hardTimeout = setTimeout(() => {
        try {
          tts.close();
        } catch {
          // Ignore close errors on timeout
        }
        resolve(null);
      }, SYNTHESIS_TIMEOUT_MS);
    });

    return await Promise.race([synthesisPromise, timeoutPromise]);
  } catch {
    return null;
  } finally {
    if (hardTimeout !== null) {
      clearTimeout(hardTimeout);
    }
    try {
      tts.close();
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function synthesizeAudio(
  normalizedText: string,
  lang: SpeechLang,
  rate: string
): Promise<SynthesisResult | null> {
  const escapedText = escapeXml(normalizedText);
  const azureKey = (process.env.AZURE_SPEECH_KEY || "").trim();
  const azureRegion = (process.env.AZURE_SPEECH_REGION || "").trim();

  if (azureKey && azureRegion) {
    const azureVoice = AZURE_VOICE_BY_LANG[lang];
    const azureAudio = await synthesizeViaAzure(
      escapedText,
      azureVoice,
      lang,
      rate,
      azureKey,
      azureRegion
    );
    if (azureAudio) {
      return { audio: azureAudio, provider: "azure" };
    }
  }

  const now = Date.now();
  const candidates = Array.from(new Set(EDGE_VOICES_BY_LANG[lang]));
  const healthyFirst = [
    ...candidates.filter((v) => (failedEdgeVoiceUntil.get(v) ?? 0) <= now),
    ...candidates.filter((v) => (failedEdgeVoiceUntil.get(v) ?? 0) > now),
  ];

  for (const voice of healthyFirst) {
    const edgeAudio = await synthesizeViaEdgeFree(escapedText, voice, rate);
    if (edgeAudio) {
      failedEdgeVoiceUntil.delete(voice);
      return { audio: edgeAudio, provider: "edge-free" };
    }
    failedEdgeVoiceUntil.set(voice, Date.now() + EDGE_VOICE_COOLDOWN_MS);
  }

  return null;
}

function buildAudioResponse(
  audio: Buffer,
  cacheStatus: "HIT-MEMORY" | "HIT-DISK" | "MISS",
  provider: TtsProvider | "cache"
): NextResponse {
  return new NextResponse(new Uint8Array(audio), {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Content-Length": String(audio.length),
      "Cache-Control": "public, max-age=86400",
      "X-TTS-Cache": cacheStatus,
      "X-TTS-Provider": provider,
    },
  });
}

export async function POST(request: Request) {
  const guardOptions = getTranslateGuardOptionsFromEnv();

  if (!isSameOriginTranslateRequest(request.headers, request.url, guardOptions)) {
    return NextResponse.json(
      { error: "Cross-origin TTS requests are not allowed" },
      { status: 403 }
    );
  }

  const clientIp = extractTranslateClientIp(request.headers, guardOptions);
  if (!checkTtsRateLimit(clientIp)) {
    return NextResponse.json(
      { error: "Too many TTS requests. Please try again shortly." },
      { status: 429 }
    );
  }

  let body: { text?: unknown; lang?: unknown; rate?: unknown };
  try {
    body = (await request.json()) as {
      text?: unknown;
      lang?: unknown;
      rate?: unknown;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const lang = parseLang(body.lang);
  if (!lang) {
    return NextResponse.json(
      { error: "Only 'th' and 'en' TTS languages are supported" },
      { status: 400 }
    );
  }

  const rate = parseRate(body.rate);
  if (!rate) {
    return NextResponse.json(
      { error: "Invalid rate format (expected e.g. '-5%' within -25%..+25%)" },
      { status: 400 }
    );
  }

  if (typeof body.text !== "string") {
    return NextResponse.json(
      { error: "text must be a non-empty string" },
      { status: 400 }
    );
  }

  const trimmedRaw = body.text.trim();
  if (!trimmedRaw || trimmedRaw.length > MAX_SPOKEN_TEXT_LEN) {
    return NextResponse.json(
      {
        error: `text must be between 1 and ${MAX_SPOKEN_TEXT_LEN} characters`,
      },
      { status: 400 }
    );
  }

  const normalizedText = formatSpokenNavigationText(trimmedRaw, lang);
  if (!normalizedText) {
    return NextResponse.json(
      { error: "text contains no speakable characters" },
      { status: 400 }
    );
  }

  const hasAzure = Boolean(
    (process.env.AZURE_SPEECH_KEY || "").trim() &&
      (process.env.AZURE_SPEECH_REGION || "").trim()
  );
  const voiceKey = hasAzure
    ? AZURE_VOICE_BY_LANG[lang]
    : EDGE_VOICES_BY_LANG[lang][0];
  const cacheKey = createHash("sha256")
    .update(`${voiceKey}|${rate}|${lang}|${normalizedText}`)
    .digest("hex");

  // Tier 1: In-memory LRU cache
  const memHit = getMemoryCache(cacheKey);
  if (memHit) {
    return buildAudioResponse(memHit, "HIT-MEMORY", "cache");
  }

  // Tier 2: Local disk cache (gracefully bypassed if filesystem is read-only)
  const diskHit = await readDiskCache(cacheKey);
  if (diskHit) {
    setMemoryCache(cacheKey, diskHit);
    return buildAudioResponse(diskHit, "HIT-DISK", "cache");
  }

  // In-flight deduplication: share synthesis promise for concurrent identical keys
  let pending = inFlightSyntheses.get(cacheKey);
  if (!pending) {
    pending = synthesizeAudio(normalizedText, lang, rate).finally(() => {
      inFlightSyntheses.delete(cacheKey);
    });
    inFlightSyntheses.set(cacheKey, pending);
  }

  const result = await pending;
  if (!result || result.audio.length === 0) {
    return NextResponse.json(
      { error: "Neural TTS synthesis temporarily unavailable" },
      { status: 503 }
    );
  }

  setMemoryCache(cacheKey, result.audio);
  void writeDiskCache(cacheKey, result.audio);

  return buildAudioResponse(result.audio, "MISS", result.provider);
}
