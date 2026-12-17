export const RECENT_COLORS_STORAGE_KEY =
  "hospital-nav:3d-studio-recent-colors:v1";
export const DEFAULT_RECENT_COLOR_SLOTS = 12;

const HEX_3_RE = /^#([0-9a-fA-F]{3})$/;
const HEX_6_RE = /^#([0-9a-fA-F]{6})$/;

/**
 * Normalize a hex color string to uppercase `#RRGGBB`.
 * Expands `#RGB` shorthand to `#RRGGBB` and returns `null` for invalid inputs.
 */
export function normalizeHexColor(
  input: string | null | undefined
): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const match6 = HEX_6_RE.exec(trimmed);
  if (match6) {
    return `#${match6[1].toUpperCase()}`;
  }

  const match3 = HEX_3_RE.exec(trimmed);
  if (match3) {
    const [r, g, b] = match3[1].toUpperCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }

  return null;
}

/**
 * Normalize and deduplicate a list of hex colors while preserving order.
 */
function normalizePaletteList(
  palette: readonly string[],
  maxSlots: number
): string[] {
  if (maxSlots <= 0) return [];
  const result: string[] = [];
  const seen = new Set<string>();

  for (const item of palette) {
    const normalized = normalizeHexColor(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= maxSlots) break;
  }

  return result;
}

/**
 * Pure MRU (Most-Recently-Used) color queue updater.
 * - Index `0` (top-left) is always the most recently chosen color.
 * - Index `maxSlots - 1` (bottom-right) is always the oldest color.
 * - If `color` already exists in `palette`, it moves to index `0` without duplicates
 *   and without dropping any other color.
 * - If `color` is new, it is inserted at index `0`, shifting existing colors right by 1
 *   and evicting the last color so length stays capped at `maxSlots`.
 * - Invalid colors are ignored without mutating the palette order.
 */
export function pushRecentColor(
  palette: readonly string[],
  color: string,
  maxSlots = DEFAULT_RECENT_COLOR_SLOTS
): string[] {
  const safeMax = Math.max(0, Math.floor(maxSlots));
  const normalizedPalette = normalizePaletteList(palette, safeMax);
  if (safeMax === 0) return [];

  const normalizedColor = normalizeHexColor(color);
  if (!normalizedColor) {
    return normalizedPalette;
  }

  const existingIndex = normalizedPalette.indexOf(normalizedColor);
  if (existingIndex === 0) {
    return normalizedPalette;
  }

  if (existingIndex > 0) {
    return [
      normalizedColor,
      ...normalizedPalette.slice(0, existingIndex),
      ...normalizedPalette.slice(existingIndex + 1),
    ];
  }

  return [normalizedColor, ...normalizedPalette].slice(0, safeMax);
}

/**
 * Safely parse a persisted MRU color array from localStorage JSON,
 * filling any missing slots from `fallbackPalette` to preserve the fixed grid size.
 */
export function hydrateRecentColors(
  rawJson: string | null | undefined,
  fallbackPalette: readonly string[],
  maxSlots = DEFAULT_RECENT_COLOR_SLOTS
): string[] {
  const safeMax = Math.max(0, Math.floor(maxSlots));
  if (safeMax === 0) return [];

  const fallback = normalizePaletteList(fallbackPalette, safeMax);
  if (!rawJson) return fallback;

  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return fallback;

    const merged: string[] = [];
    const seen = new Set<string>();

    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const normalized = normalizeHexColor(item);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      merged.push(normalized);
      if (merged.length >= safeMax) return merged;
    }

    for (const color of fallback) {
      if (seen.has(color)) continue;
      seen.add(color);
      merged.push(color);
      if (merged.length >= safeMax) break;
    }

    return merged;
  } catch {
    return fallback;
  }
}
