export type SpeechLang = "th" | "en";

export type SpeechVerbosity = "full" | "compact" | "turn_only";

export type SpeechEventKind = "pre_turn" | "turn_now" | "arrive" | "step_jump";

export type SpeechDirectionKind =
  | "straight"
  | "left"
  | "right"
  | "uturn"
  | "arrive";

export interface NavigationSpeechSpeedProfile {
  audioPlaybackRate: number;
  webSpeechRate: number;
  verbosity: SpeechVerbosity;
}

export interface TourSpeechFormatParams {
  kind: SpeechEventKind;
  verbosity: SpeechVerbosity;
  lang: SpeechLang;
  direction?: SpeechDirectionKind;
  distanceM?: number;
  instruction?: string;
  targetName?: string;
}

export const MAX_SPOKEN_TEXT_LEN = 220;

/**
 * Returns the 3-tier speech speed profile for real GPS navigation (1x) and 3D Guided Tour (1x / 2x / 3x).
 * Caps audioPlaybackRate at 1.50 so Thai speech remains crisp and intelligible even at 3x tour speed.
 */
export function getNavigationSpeechSpeedProfile(
  tourSpeed: number
): NavigationSpeechSpeedProfile {
  if (!Number.isFinite(tourSpeed) || tourSpeed <= 1) {
    return {
      audioPlaybackRate: 1.0,
      webSpeechRate: 0.95,
      verbosity: "full",
    };
  }
  if (tourSpeed < 3) {
    return {
      audioPlaybackRate: 1.3,
      webSpeechRate: 1.2,
      verbosity: "compact",
    };
  }
  return {
    audioPlaybackRate: 1.5,
    webSpeechRate: 1.35,
    verbosity: "turn_only",
  };
}

/**
 * Rounds spoken distance announcements so they sound natural ("อีก 15 เมตร", "อีก 20 เมตร")
 * and dramatically increase MP3 cache hit rates without altering the exact distance shown on screen.
 * - `<= 25m` -> nearest 5m (minimum 5m)
 * - `> 25m`  -> nearest 10m
 * Safely returns 5 for non-finite or non-positive inputs.
 */
export function roundSpokenDistanceMeters(meters: number): number {
  if (!Number.isFinite(meters) || meters <= 0) return 5;
  if (meters <= 25) {
    return Math.max(5, Math.round(meters / 5) * 5);
  }
  return Math.round(meters / 10) * 10;
}

function getShortDirectionPhrase(
  direction: SpeechDirectionKind,
  lang: SpeechLang,
  ultraShort: boolean
): string {
  if (lang === "en") {
    if (direction === "left") return ultraShort ? "Turn left" : "turn left";
    if (direction === "right") return ultraShort ? "Turn right" : "turn right";
    if (direction === "uturn")
      return ultraShort ? "Make a U-turn" : "make a U-turn";
    if (direction === "arrive") return ultraShort ? "Arrived" : "arrive";
    return ultraShort ? "Go straight" : "continue straight";
  }
  if (direction === "left") return "เลี้ยวซ้าย";
  if (direction === "right") return "เลี้ยวขวา";
  if (direction === "uturn") return "กลับหลังหัน";
  if (direction === "arrive") return "ถึงปลายทางแล้ว";
  return ultraShort ? "ตรงไป" : "เดินตรงไป";
}

function getImmediateTurnPhrase(
  direction: SpeechDirectionKind,
  lang: SpeechLang,
  verbosity: SpeechVerbosity
): string {
  if (verbosity === "turn_only") {
    return getShortDirectionPhrase(direction, lang, true);
  }
  if (lang === "en") {
    if (direction === "left") return "Turn left now";
    if (direction === "right") return "Turn right now";
    if (direction === "uturn") return "Make a U-turn now";
    if (direction === "arrive") return "You have arrived";
    return "Continue straight";
  }
  if (direction === "left") return "เลี้ยวซ้ายตอนนี้";
  if (direction === "right") return "เลี้ยวขวาตอนนี้";
  if (direction === "uturn") return "กลับหลังหันตอนนี้";
  if (direction === "arrive") return "ถึงจุดหมายแล้ว";
  return "เดินตรงต่อไป";
}

/**
 * Formats navigation / 3D Guided Tour announcements according to the active verbosity tier:
 * - `"full"` (1x & real nav): full instruction with building landmarks + rounded distance
 * - `"compact"` (2x): short pre-turn callouts omitting long building names so speech finishes before turns
 * - `"turn_only"` (3x): skips pre-turn distance callouts (`null`) and speaks concise turn/arrival cues only
 */
export function formatTourSpeechByVerbosity(
  params: TourSpeechFormatParams
): string | null {
  const {
    kind,
    verbosity,
    lang,
    direction = "straight",
    distanceM,
    instruction,
    targetName,
  } = params;
  const cleanTarget = (targetName || "").trim();
  const cleanInstruction = (instruction || "").trim();

  if (kind === "arrive") {
    if (verbosity === "turn_only") {
      return lang === "en" ? "Arrived" : "ถึงปลายทางแล้ว";
    }
    if (lang === "en") {
      return cleanTarget
        ? `You have arrived at ${cleanTarget}`
        : "You have arrived";
    }
    return cleanTarget ? `ถึงจุดหมายแล้ว ${cleanTarget}` : "ถึงปลายทางแล้ว";
  }

  if (kind === "pre_turn") {
    if (verbosity === "turn_only") {
      return null;
    }
    const roundedM = roundSpokenDistanceMeters(distanceM ?? 15);
    if (verbosity === "compact") {
      const shortAction = getShortDirectionPhrase(direction, lang, false);
      return lang === "en"
        ? `In ${roundedM} meters, ${shortAction}`
        : `อีก ${roundedM} เมตร ${shortAction}`;
    }
    const detail =
      cleanInstruction || getShortDirectionPhrase(direction, lang, false);
    return lang === "en"
      ? `In ${roundedM} meters, ${detail}`
      : `อีก ${roundedM} เมตร ${detail}`;
  }

  if (kind === "turn_now") {
    return getImmediateTurnPhrase(direction, lang, verbosity);
  }

  // kind === "step_jump"
  if (direction === "arrive") {
    return formatTourSpeechByVerbosity({
      kind: "arrive",
      verbosity,
      lang,
      targetName: cleanTarget,
    });
  }
  if (verbosity === "turn_only") {
    return getShortDirectionPhrase(direction, lang, true);
  }
  if (verbosity === "compact") {
    return getImmediateTurnPhrase(direction, lang, "compact");
  }
  return cleanInstruction || getImmediateTurnPhrase(direction, lang, "full");
}

export interface SpeechVoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

const EMOJI_RE = /\p{Extended_Pictographic}/gu;
const INVISIBLE_EMOJI_JOINERS_RE = /[\uFE0E\uFE0F\u200D]/g;
const DECORATIVE_SYMBOLS_RE = /[•·▪▫◦●○◆◇★☆→←↑↓↔⇒⇐⇑⇓✓✔✕✖✗✘⚠⚡ℹ]/g;

// Visual wall-color hints appended by formatLandmarkWithColor() in landmarks.ts
const THAI_BUILDING_COLOR_HINT_RE = /\s*\((?:อาคาร|ตึก)สี[^)]+\)/g;
const EN_BUILDING_COLOR_HINT_RE = /\s*\((?:[a-z]+\s+){1,2}building\)/gi;

// Legacy robotic SAPI5 / eSpeak desktop voices that should always be demoted to last fallback
const LEGACY_ROBOTIC_VOICE_RE =
  /pattara|espeak|festival|pico|mbrola|microsoft\s+(?:david|zira|mark|george|hazel|heera|ravi)\b/i;

// Thai combining vowels/tone marks & Sara Am that must never start a split chunk
const THAI_TRAILING_COMBINING_RE = /[\u0E31\u0E33\u0E34-\u0E3A\u0E47-\u0E4E\p{M}]/u;
// Thai leading vowels (เ แ โ ไ ใ) that must never be left stranded at the end of a chunk
const THAI_LEADING_VOWEL_RE = /[\u0E40-\u0E44]/;

export const DEFAULT_LONG_SPEECH_CHUNK_CHARS = 185;

function expandUnit(
  prefix: string,
  expanded: string
): string {
  return /\d/.test(prefix) ? `${prefix} ${expanded}` : `${prefix}${expanded}`;
}

/**
 * Shared spoken-text normalization without truncating at 220 characters.
 */
function normalizeSpokenTextWithoutCap(
  rawText: string,
  lang: SpeechLang = "th"
): string {
  if (!rawText || typeof rawText !== "string") return "";

  let text = rawText
    .replace(EMOJI_RE, "")
    .replace(INVISIBLE_EMOJI_JOINERS_RE, "")
    .replace(DECORATIVE_SYMBOLS_RE, " ");

  // Remove redundant visual color tags so announcements stay concise
  text = text
    .replace(THAI_BUILDING_COLOR_HINT_RE, "")
    .replace(EN_BUILDING_COLOR_HINT_RE, "");

  // Convert remaining parentheses into gentle comma pauses
  text = text
    .replace(/\(\s*\)/g, " ")
    .replace(/\s*\(([^)]+)\)\s*/g, ", $1, ");

  // Replace slashes with a clean spoken pause instead of reading "ทับ" / "slash"
  text = text.replace(/\s*\/\s*/g, ", ");

  if (lang === "th") {
    // Longest/compound abbreviations FIRST so "ม." never corrupts "ตร.ม.", "กม.", "ซม.", "ชม."
    text = text
      .replace(/(^|[\s\d])ตร\.ม\.(?=\s|$|[,.!?])/g, (_, p1: string) =>
        expandUnit(p1, "ตารางเมตร")
      )
      .replace(/(^|[\s\d])กม\.(?=\s|$|[,.!?])/g, (_, p1: string) =>
        expandUnit(p1, "กิโลเมตร")
      )
      .replace(/(^|[\s\d])ซม\.(?=\s|$|[,.!?])/g, (_, p1: string) =>
        expandUnit(p1, "เซนติเมตร")
      )
      .replace(/(^|[\s\d])ชม\.(?=\s|$|[,.!?])/g, (_, p1: string) =>
        expandUnit(p1, "ชั่วโมง")
      )
      .replace(/(^|[\s\d])ม\.(?=\s|$|[,.!?])/g, (_, p1: string) =>
        expandUnit(p1, "เมตร")
      )
      .replace(/รพ\.(?=\s|$|[,.!?]|[\u0E00-\u0E7F])/g, "โรงพยาบาล");
  }

  // Collapse whitespace & redundant punctuation
  return text
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,(\s*,)+/g, ",")
    .replace(/,\s*\./g, ".")
    .replace(/^[\s,;]+|[\s,;]+$/g, "")
    .trim();
}

/**
 * Adjusts a proposed split index backward so it never splits inside a Thai vowel/tone-mark
 * cluster or leaves a Thai leading vowel stranded at the end of a chunk.
 * Always guarantees strict forward progress (>= 1) and <= maxLen.
 */
function adjustCutIndexForThaiSafety(
  text: string,
  proposedCut: number,
  maxLen: number
): number {
  const upper = Math.min(proposedCut, maxLen, text.length);
  let cut = upper;

  while (
    cut > 1 &&
    ((cut < text.length && THAI_TRAILING_COMBINING_RE.test(text[cut])) ||
      THAI_LEADING_VOWEL_RE.test(text[cut - 1]))
  ) {
    cut -= 1;
  }

  // Guard against pathological all-combining-mark runs that would stall loop progress
  if (cut < 1) {
    return Math.max(1, Math.min(maxLen, text.length));
  }
  return cut;
}

function findBestSpeechSplitIndex(
  text: string,
  maxLen: number,
  lang: SpeechLang
): number {
  if (text.length <= maxLen) return text.length;

  const minPreferred = Math.max(1, Math.floor(maxLen * 0.45));
  const windowText = text.slice(0, maxLen + 1);

  // 1. Prefer sentence-ending punctuation (". ", "! ", "? ", "; ")
  for (let i = Math.min(maxLen - 1, windowText.length - 2); i >= minPreferred - 1; i--) {
    const ch = windowText[i];
    const next = windowText[i + 1];
    if ((ch === "." || ch === "!" || ch === "?" || ch === ";") && /\s/.test(next)) {
      return adjustCutIndexForThaiSafety(text, i + 1, maxLen);
    }
  }

  // 2. Next prefer comma pause (", ")
  for (let i = Math.min(maxLen - 1, windowText.length - 2); i >= minPreferred - 1; i--) {
    if (windowText[i] === "," && /\s/.test(windowText[i + 1])) {
      return adjustCutIndexForThaiSafety(text, i + 1, maxLen);
    }
  }

  // 3. Next prefer whitespace word boundary
  const lastSpace = text.slice(0, maxLen + 1).lastIndexOf(" ");
  if (lastSpace >= minPreferred) {
    return adjustCutIndexForThaiSafety(text, lastSpace, maxLen);
  }

  // 4. For long space-free Thai/English runs, use Intl.Segmenter word boundaries when available
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    try {
      const segmenter = new Intl.Segmenter(lang === "th" ? "th" : "en", {
        granularity: "word",
      });
      const sample = text.slice(0, Math.min(text.length, maxLen + 24));
      let bestBoundary = 0;
      for (const seg of segmenter.segment(sample)) {
        const end = seg.index + seg.segment.length;
        if (end <= maxLen) {
          bestBoundary = end;
        } else {
          break;
        }
      }
      if (bestBoundary >= minPreferred) {
        return adjustCutIndexForThaiSafety(text, bestBoundary, maxLen);
      }
    } catch {
      // Fall back safely to grapheme-guarded cut below
    }
  }

  // 5. Guaranteed safe fallback (handles contiguous tokens > maxLen without infinite loop)
  return adjustCutIndexForThaiSafety(text, maxLen, maxLen);
}

/**
 * Splits long indoor guides or multi-line instructions into speakable chunks that respect
 * the server `/api/tts` 220-character limit (default 185 chars per chunk) without losing
 * content or breaking Thai vowel/tone-mark clusters.
 */
export function splitSpeechTextIntoChunks(
  rawText: string,
  maxChunkChars: number = DEFAULT_LONG_SPEECH_CHUNK_CHARS,
  lang: SpeechLang = "th"
): string[] {
  if (!rawText || typeof rawText !== "string") return [];

  const safeMax = Math.max(
    20,
    Math.min(
      MAX_SPOKEN_TEXT_LEN,
      Number.isFinite(maxChunkChars)
        ? Math.floor(maxChunkChars)
        : DEFAULT_LONG_SPEECH_CHUNK_CHARS
    )
  );

  // Split by newlines first so admin line-by-line guides break naturally
  const normalizedLines = rawText
    .split(/\r?\n+/)
    .map((line) => normalizeSpokenTextWithoutCap(line, lang))
    .filter((line) => line.length > 0);

  if (normalizedLines.length === 0) return [];

  const splitPieces: string[] = [];

  for (const line of normalizedLines) {
    if (line.length <= safeMax) {
      splitPieces.push(line);
      continue;
    }

    let remaining = line;
    let safetyIterations = 0;
    const maxIterations = line.length + 8;

    while (remaining.length > safeMax && safetyIterations < maxIterations) {
      safetyIterations += 1;
      const proposedCut = findBestSpeechSplitIndex(remaining, safeMax, lang);
      const safeCut = Math.max(1, Math.min(safeMax, proposedCut, remaining.length));

      const rawHead = remaining.slice(0, safeCut);
      const head = rawHead.replace(/^[\s,;]+|[\s,;]+$/g, "").trim();
      if (head.length > 0) {
        splitPieces.push(head);
      }

      const nextRemaining = remaining
        .slice(safeCut)
        .replace(/^[\s,;]+/g, "")
        .trim();

      // Strict forward-progress guard against infinite loops on adversarial input
      if (nextRemaining.length >= remaining.length) {
        remaining = remaining.slice(Math.max(1, safeCut)).trim();
      } else {
        remaining = nextRemaining;
      }
    }

    const finalTail = remaining.replace(/^[\s,;]+|[\s,;]+$/g, "").trim();
    if (finalTail.length > 0) {
      splitPieces.push(finalTail);
    }
  }

  // Coalesce consecutive short lines with ", " up to safeMax to minimize TTS requests
  const chunks: string[] = [];
  let current = "";
  for (const piece of splitPieces) {
    if (!current) {
      current = piece;
    } else if (current.length + 2 + piece.length <= safeMax) {
      current = `${current}, ${piece}`;
    } else {
      chunks.push(current);
      current = piece;
    }
  }
  if (current) {
    chunks.push(current);
  }

  return chunks;
}

/**
 * Normalizes navigation instructions into smooth, natural spoken text for Neural TTS
 * and Web Speech API fallback:
 * - Removes visual-only building color hints in parentheses like "(อาคารสีฟ้า)" / "(yellow building)"
 * - Converts remaining parentheses & slashes into natural spoken pauses
 * - Expands common Thai abbreviations ("ตร.ม.", "กม.", "ซม.", "ชม.", "ม.", "รพ.") safely
 * - Strips stray emojis/symbols and caps length at 220 chars so speech finishes before turns
 */
export function formatSpokenNavigationText(
  rawText: string,
  lang: SpeechLang = "th"
): string {
  const text = normalizeSpokenTextWithoutCap(rawText, lang);
  if (!text) return "";

  if (text.length <= MAX_SPOKEN_TEXT_LEN) {
    return text;
  }

  // Cap length safely at a word/pause boundary when possible
  const sliced = text.slice(0, MAX_SPOKEN_TEXT_LEN);
  const lastBreak = Math.max(sliced.lastIndexOf(" "), sliced.lastIndexOf(","));
  const cut =
    lastBreak >= Math.floor(MAX_SPOKEN_TEXT_LEN * 0.7)
      ? sliced.slice(0, lastBreak)
      : sliced;

  return cut.replace(/^[\s,;]+|[\s,;]+$/g, "").trim();
}

function isThaiVoice(voice: SpeechVoiceLike): boolean {
  const langLower = (voice.lang || "").toLowerCase();
  if (langLower === "th" || langLower.startsWith("th-") || langLower.startsWith("th_")) {
    return true;
  }
  return /thai|ภาษาไทย|premwadee|niwat|kanya|narisa|pattara/i.test(voice.name || "");
}

function isEnglishVoice(voice: SpeechVoiceLike): boolean {
  const langLower = (voice.lang || "").toLowerCase();
  return langLower === "en" || langLower.startsWith("en-") || langLower.startsWith("en_");
}

function scoreThaiVoice(voice: SpeechVoiceLike): number {
  const name = voice.name || "";
  const langLower = (voice.lang || "").toLowerCase().replace("_", "-");
  let score = langLower === "th-th" ? 5 : 0;

  if (LEGACY_ROBOTIC_VOICE_RE.test(name)) {
    return score - 1000;
  }

  if (
    /natural|neural/i.test(name) ||
    (/online/i.test(name) && /premwadee|niwat|achara/i.test(name))
  ) {
    score += 500;
    if (/premwadee/i.test(name)) score += 30;
    else if (/niwat/i.test(name)) score += 20;
    return score;
  }

  if (/online/i.test(name)) {
    return score + 450;
  }

  if (/google/i.test(name)) {
    return score + 400;
  }

  if (/kanya|narisa|siri/i.test(name) && /enhanced|premium|siri/i.test(name)) {
    return score + 320;
  }

  if (/kanya|narisa/i.test(name)) {
    return score + 260;
  }

  if (voice.localService === false) {
    return score + 200;
  }

  return score + 100;
}

function scoreEnglishVoice(voice: SpeechVoiceLike): number {
  const name = voice.name || "";
  const langLower = (voice.lang || "").toLowerCase().replace("_", "-");
  let score = langLower === "en-us" ? 10 : langLower === "en-gb" ? 6 : 0;

  if (LEGACY_ROBOTIC_VOICE_RE.test(name)) {
    return score - 1000;
  }

  if (
    /natural|neural/i.test(name) ||
    (/online/i.test(name) && /aria|jenny|guy|emma|ava|andrew|brian/i.test(name))
  ) {
    score += 500;
    if (/aria|jenny/i.test(name)) score += 25;
    return score;
  }

  if (/online/i.test(name)) {
    return score + 450;
  }

  if (/google/i.test(name)) {
    score += 400;
    if (/us english/i.test(name)) score += 15;
    return score;
  }

  if (
    /samantha|ava|siri|allison|nicky|daniel/i.test(name) &&
    /enhanced|premium|siri/i.test(name)
  ) {
    return score + 320;
  }

  if (/samantha|alex|ava|karen|daniel/i.test(name)) {
    return score + 260;
  }

  if (voice.localService === false) {
    return score + 200;
  }

  return score + 100;
}

/**
 * Picks the clearest, most natural Web Speech API voice for the target language.
 * Explicitly demotes legacy robotic desktop voices (e.g., Microsoft Pattara, Microsoft David, eSpeak)
 * to the very last fallback.
 */
export function pickBestSpeechVoice<T extends SpeechVoiceLike>(
  voices: readonly T[],
  lang: SpeechLang = "th"
): T | null {
  if (!voices || voices.length === 0) return null;

  const candidates = voices.filter((v) =>
    lang === "th" ? isThaiVoice(v) : isEnglishVoice(v)
  );
  if (candidates.length === 0) return null;

  let best = candidates[0];
  let bestScore =
    lang === "th" ? scoreThaiVoice(best) : scoreEnglishVoice(best);

  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i];
    const score =
      lang === "th" ? scoreThaiVoice(candidate) : scoreEnglishVoice(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return best;
}
