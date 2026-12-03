import { calculateBearing, calculateDistanceMeters } from "./hospital";
import { translatePlaceName } from "./hospitalTranslations";
import type { SakonHospital3DDataset } from "./hospital3d";

export interface NavigationLandmark {
  id: string;
  lat: number;
  lng: number;
  radiusM: number;
  nameTh: string;
  nameEn: string;
  colorTh: string | null;
  colorEn: string | null;
  colorHex: string;
}

export type RelativeSide = "front" | "left" | "right" | "back";

export interface NearbyLandmarkInfo {
  landmark: NavigationLandmark;
  distanceM: number;
  edgeGapM: number;
  side: RelativeSide | null;
  sideTh: string;
  sideEn: string;
}

export interface WallColorDescription {
  th: string;
  en: string;
}

/**
 * Converts a CSS hex color (#RGB or #RRGGBB) into a human-friendly Thai/English wall color name.
 * Returns null for white, gray, black, or very low-saturation neutrals because they do not help
 * visitors visually distinguish buildings.
 */
export function describeWallColor(hex: string | null | undefined): WallColorDescription | null {
  if (!hex) return null;
  let clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    clean = clean
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;

  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));

  // Neutral white / gray / near-black colors are not helpful landmarks
  if (s < 0.14 || l > 0.9 || l < 0.1) {
    return null;
  }

  let h = 0;
  if (delta !== 0) {
    if (max === r) {
      h = ((g - b) / delta) % 6;
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }

  // Brown: warm hue with lower lightness and moderate saturation
  if (h >= 8 && h < 44 && l < 0.44 && s < 0.62) {
    return { th: "น้ำตาล", en: "brown" };
  }

  // Red / Pink (wraps around 0° / 360°)
  if (h < 15 || h >= 332) {
    if (h >= 315 && l >= 0.56) {
      return { th: "ชมพู", en: "pink" };
    }
    return { th: "แดง", en: "red" };
  }

  // Orange
  if (h >= 15 && h < 42) {
    return { th: "ส้ม", en: "orange" };
  }

  // Yellow
  if (h >= 42 && h < 66) {
    return { th: "เหลือง", en: "yellow" };
  }

  // Green
  if (h >= 66 && h < 152) {
    return { th: "เขียว", en: "green" };
  }

  // Teal / Cyan-Green
  if (h >= 152 && h < 192) {
    return { th: "เขียวอมฟ้า", en: "teal" };
  }

  // Sky Blue vs Deep Blue
  if (h >= 192 && h < 218) {
    return { th: "ฟ้า", en: "light blue" };
  }
  if (h >= 218 && h < 258) {
    if (l >= 0.58) {
      return { th: "ฟ้า", en: "light blue" };
    }
    return { th: "น้ำเงิน", en: "blue" };
  }

  // Purple
  if (h >= 258 && h < 305) {
    return { th: "ม่วง", en: "purple" };
  }

  // Pink / Magenta
  return { th: "ชมพู", en: "pink" };
}

let cachedLandmarksPromise: Promise<NavigationLandmark[]> | null = null;

/**
 * Loads /data/sakon-hospital-3d.json once (cached promise) and converts main buildings
 * (excluding is_wing === true) into NavigationLandmark entries.
 */
export function loadNavigationLandmarks(): Promise<NavigationLandmark[]> {
  if (cachedLandmarksPromise) return cachedLandmarksPromise;

  cachedLandmarksPromise = fetch("/data/sakon-hospital-3d.json")
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<SakonHospital3DDataset>;
    })
    .then((data) => {
      const features = data?.buildings?.features ?? [];
      const list: NavigationLandmark[] = [];

      for (const feat of features) {
        const props = feat?.properties;
        if (!props || props.is_wing) continue;

        const nameTh = (props.short_name || props.name || "").trim();
        if (!nameTh) continue;

        const lat = Number(props.center_lat);
        const lng = Number(props.center_lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const widthM = Number(props.width_m) || 0;
        const depthM = Number(props.depth_m) || 0;
        const radiusM =
          widthM > 0 && depthM > 0
            ? Math.max(6, Math.sqrt(widthM * depthM) * 0.5)
            : widthM > 0
            ? Math.max(6, widthM * 0.5)
            : depthM > 0
            ? Math.max(6, depthM * 0.5)
            : 12;

        const colorHex = (props.color || "").trim();
        const colorDesc = describeWallColor(colorHex);

        list.push({
          id: props.id,
          lat,
          lng,
          radiusM,
          nameTh,
          nameEn: translatePlaceName(nameTh, "en"),
          colorTh: colorDesc?.th ?? null,
          colorEn: colorDesc?.en ?? null,
          colorHex,
        });
      }

      return list;
    })
    .catch((err) => {
      // Allow retry on transient network failure
      cachedLandmarksPromise = null;
      console.warn("Failed to load navigation landmarks:", err);
      return [];
    });

  return cachedLandmarksPromise;
}

/**
 * Formats a landmark with its wall color, e.g. "อาคารร่มธรรม (อาคารสีเหลือง)" / "Romtham Building (yellow building)".
 */
export function formatLandmarkWithColor(
  landmark: NavigationLandmark,
  lang: "th" | "en"
): string {
  if (lang === "en") {
    return landmark.colorEn
      ? `${landmark.nameEn} (${landmark.colorEn} building)`
      : landmark.nameEn;
  }
  return landmark.colorTh
    ? `${landmark.nameTh} (อาคารสี${landmark.colorTh})`
    : landmark.nameTh;
}

/**
 * Finds the landmark whose outer edge is closest to `point`, skipping `excludeId`.
 * Returns null if no landmark edge is within `maxGapM` meters.
 */
export function findNearbyLandmark(
  point: [number, number],
  landmarks: NavigationLandmark[],
  excludeId?: string | null,
  maxGapM = 40
): NavigationLandmark | null {
  if (!landmarks || landmarks.length === 0) return null;

  let best: NavigationLandmark | null = null;
  let bestGap = Infinity;

  for (const lm of landmarks) {
    if (excludeId && lm.id === excludeId) continue;
    const centerDist = calculateDistanceMeters(point[0], point[1], lm.lat, lm.lng);
    const edgeGap = Math.max(0, centerDist - lm.radiusM);
    if (edgeGap <= maxGapM && edgeGap < bestGap) {
      bestGap = edgeGap;
      best = lm;
    }
  }

  return best;
}

function classifyRelativeSide(
  headingDeg: number | null,
  bearingToLandmark: number
): { side: RelativeSide | null; sideTh: string; sideEn: string } {
  if (headingDeg === null || !Number.isFinite(headingDeg)) {
    return { side: null, sideTh: "", sideEn: "" };
  }
  const diff = ((bearingToLandmark - headingDeg + 540) % 360) - 180;
  if (Math.abs(diff) <= 35) {
    return { side: "front", sideTh: "ด้านหน้า", sideEn: "ahead" };
  }
  if (Math.abs(diff) >= 145) {
    return { side: "back", sideTh: "ด้านหลัง", sideEn: "behind you" };
  }
  if (diff > 35) {
    return { side: "right", sideTh: "ด้านขวามือ", sideEn: "on your right" };
  }
  return { side: "left", sideTh: "ด้านซ้ายมือ", sideEn: "on your left" };
}

/**
 * Returns up to `limit` landmarks within `maxGapM` meters from their edge,
 * annotated with their relative side (front/left/right/back) based on `headingDeg`.
 */
export function nearbyLandmarks(
  point: [number, number],
  headingDeg: number | null,
  landmarks: NavigationLandmark[],
  limit = 4,
  maxGapM = 70
): NearbyLandmarkInfo[] {
  if (!landmarks || landmarks.length === 0) return [];

  const results: NearbyLandmarkInfo[] = [];

  for (const lm of landmarks) {
    const centerDist = calculateDistanceMeters(point[0], point[1], lm.lat, lm.lng);
    const edgeGap = Math.max(0, centerDist - lm.radiusM);
    if (edgeGap > maxGapM) continue;

    const bearing = calculateBearing(point[0], point[1], lm.lat, lm.lng);
    const { side, sideTh, sideEn } = classifyRelativeSide(headingDeg, bearing);

    results.push({
      landmark: lm,
      distanceM: Math.round(centerDist),
      edgeGapM: Math.round(edgeGap),
      side,
      sideTh,
      sideEn,
    });
  }

  results.sort((a, b) => a.edgeGapM - b.edgeGapM || a.distanceM - b.distanceM);
  return results.slice(0, Math.max(0, limit));
}

/**
 * Builds a concise bilingual contextual hint such as:
 * TH: "คุณอยู่ใกล้อาคารร่มธรรม (อาคารสีเหลือง) ด้านซ้ายมือ"
 * EN: "You are near Romtham Building (yellow building) on your left"
 */
export function nearbyHintText(
  point: [number, number],
  headingDeg: number | null,
  landmarks: NavigationLandmark[],
  lang: "th" | "en",
  maxGapM = 70
): string | null {
  const closest = nearbyLandmarks(point, headingDeg, landmarks, 1, maxGapM)[0];
  if (!closest) return null;

  const label = formatLandmarkWithColor(closest.landmark, lang);
  if (lang === "en") {
    return closest.sideEn
      ? `You are near ${label} ${closest.sideEn}`
      : `You are near ${label}`;
  }
  return closest.sideTh
    ? `คุณอยู่ใกล้${label} ${closest.sideTh}`
    : `คุณอยู่ใกล้${label}`;
}
