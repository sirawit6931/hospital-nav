import type { MapNode } from "./api";
import { calculateBearing, calculateDistanceMeters } from "./hospital";
import { translatePlaceName } from "./hospitalTranslations";
import {
  apply3DOverrides,
  type Building3DProps,
  type GeoJSONPolygonFeature,
  type Map3DOverridesPayload,
  type SakonHospital3DDataset,
} from "./hospital3d";

export type LandmarkBuildingInput = Pick<
  MapNode,
  "id" | "name" | "name_en" | "is_active"
>;

export interface LoadNavigationLandmarksOptions {
  previewVersionId?: number | null;
  buildings?: LandmarkBuildingInput[];
}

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

function computeFeatureRadiusM(props: Building3DProps): number {
  const widthM = Number(props.width_m) || 0;
  const depthM = Number(props.depth_m) || 0;
  if (widthM > 0 && depthM > 0) {
    return Math.max(6, Math.sqrt(widthM * depthM) * 0.5);
  }
  if (widthM > 0) return Math.max(6, widthM * 0.5);
  if (depthM > 0) return Math.max(6, depthM * 0.5);
  return 12;
}

/**
 * Converts a 3D hospital dataset (with optional live Admin 3D overrides and updated
 * PostgreSQL building names) into NavigationLandmark entries.
 * Multi-part/multi-floor features sharing the same `group_id` are collapsed into 1 Landmark.
 */
export function buildNavigationLandmarks(
  dataset: SakonHospital3DDataset,
  overrides?: Map3DOverridesPayload | null,
  buildings?: LandmarkBuildingInput[]
): NavigationLandmark[] {
  const effective = overrides ? apply3DOverrides(dataset, overrides) : dataset;
  const features = effective?.buildings?.features ?? [];
  const buildingById = new Map<number, LandmarkBuildingInput>();
  if (buildings) {
    for (const b of buildings) {
      if (b && typeof b.id === "number") {
        buildingById.set(b.id, b);
      }
    }
  }

  const list: NavigationLandmark[] = [];
  const groupedFeatures = new Map<
    string,
    GeoJSONPolygonFeature<Building3DProps>[]
  >();
  const groupOrder: string[] = [];

  for (const feat of features) {
    const props = feat?.properties;
    if (!props) continue;

    if (props.group_id) {
      const existing = groupedFeatures.get(props.group_id);
      if (existing) {
        existing.push(feat);
      } else {
        groupedFeatures.set(props.group_id, [feat]);
        groupOrder.push(props.group_id);
      }
      continue;
    }

    if (props.is_wing) continue;

    const linkedNode =
      typeof props.linked_node_id === "number"
        ? buildingById.get(props.linked_node_id) ?? null
        : null;

    if (props.is_blank && !linkedNode && !(props.short_name || "").trim()) {
      continue;
    }

    const nameTh = (
      linkedNode?.name?.trim() ||
      props.short_name ||
      props.name ||
      ""
    ).trim();
    if (!nameTh) continue;

    const lat = Number(props.center_lat);
    const lng = Number(props.center_lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const colorHex = (props.color || "").trim();
    const colorDesc = describeWallColor(colorHex);
    const nameEn =
      linkedNode?.name_en?.trim() || translatePlaceName(nameTh, "en");

    list.push({
      id: props.id,
      lat,
      lng,
      radiusM: computeFeatureRadiusM(props),
      nameTh,
      nameEn,
      colorTh: colorDesc?.th ?? null,
      colorEn: colorDesc?.en ?? null,
      colorHex,
    });
  }

  // Collapse each Map3DGroup (multi-floor / multi-block building) into a single Landmark
  for (const groupId of groupOrder) {
    const members = groupedFeatures.get(groupId);
    if (!members || members.length === 0) continue;

    const validMembers = members.filter(
      (m) =>
        Number.isFinite(Number(m.properties.center_lat)) &&
        Number.isFinite(Number(m.properties.center_lng))
    );
    if (validMembers.length === 0) continue;

    const linkedNodeId =
      validMembers.find((m) => typeof m.properties.linked_node_id === "number")
        ?.properties.linked_node_id ?? null;
    const linkedNode =
      typeof linkedNodeId === "number"
        ? buildingById.get(linkedNodeId) ?? null
        : null;

    const groupName = (
      validMembers.find((m) => (m.properties.group_name || "").trim())
        ?.properties.group_name || ""
    ).trim();
    const fallbackMemberName = (
      validMembers.find(
        (m) => !m.properties.is_wing && !m.properties.is_blank
      )?.properties.short_name ||
      validMembers.find(
        (m) => !m.properties.is_wing && !m.properties.is_blank
      )?.properties.name ||
      validMembers[0].properties.short_name ||
      validMembers[0].properties.name ||
      ""
    ).trim();

    const nameTh = (
      linkedNode?.name?.trim() ||
      groupName ||
      fallbackMemberName
    ).trim();
    if (!nameTh) continue;

    let sumLat = 0;
    let sumLng = 0;
    for (const m of validMembers) {
      sumLat += Number(m.properties.center_lat);
      sumLng += Number(m.properties.center_lng);
    }
    const centerLat = sumLat / validMembers.length;
    const centerLng = sumLng / validMembers.length;

    let radiusM = 6;
    for (const m of validMembers) {
      const mLat = Number(m.properties.center_lat);
      const mLng = Number(m.properties.center_lng);
      const offsetM = calculateDistanceMeters(centerLat, centerLng, mLat, mLng);
      radiusM = Math.max(radiusM, offsetM + computeFeatureRadiusM(m.properties));
    }

    let colorHex = "";
    let colorDesc: WallColorDescription | null = null;
    for (const m of validMembers) {
      const c = (m.properties.color || "").trim();
      if (!c) continue;
      const desc = describeWallColor(c);
      if (desc) {
        colorHex = c;
        colorDesc = desc;
        break;
      }
      if (!colorHex) colorHex = c;
    }

    const nameEn =
      linkedNode?.name_en?.trim() || translatePlaceName(nameTh, "en");

    list.push({
      id: `group:${groupId}`,
      lat: centerLat,
      lng: centerLng,
      radiusM,
      nameTh,
      nameEn,
      colorTh: colorDesc?.th ?? null,
      colorEn: colorDesc?.en ?? null,
      colorHex,
    });
  }

  return list;
}

let cachedBaseDatasetPromise: Promise<SakonHospital3DDataset | null> | null = null;
const cachedOverridesPromises = new Map<
  string,
  Promise<Map3DOverridesPayload | null>
>();

function loadBase3DDataset(): Promise<SakonHospital3DDataset | null> {
  if (cachedBaseDatasetPromise) return cachedBaseDatasetPromise;
  cachedBaseDatasetPromise = fetch("/data/sakon-hospital-3d.json")
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<SakonHospital3DDataset>;
    })
    .catch((err) => {
      cachedBaseDatasetPromise = null;
      console.warn("Failed to load navigation landmarks dataset:", err);
      return null;
    });
  return cachedBaseDatasetPromise;
}

function loadLive3DOverrides(
  previewVersionId?: number | null
): Promise<Map3DOverridesPayload | null> {
  const validVersionId =
    typeof previewVersionId === "number" &&
    Number.isInteger(previewVersionId) &&
    previewVersionId > 0
      ? previewVersionId
      : null;
  const key = validVersionId ? `preview:${validVersionId}` : "live";
  const existing = cachedOverridesPromises.get(key);
  if (existing) return existing;

  const url = validVersionId
    ? `/api/map-3d-overrides?preview_version_id=${validVersionId}`
    : "/api/map-3d-overrides";

  const req = fetch(url, { cache: "no-store" })
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<Map3DOverridesPayload>;
    })
    .catch(() => {
      // Fall back gracefully to static 3D JSON and allow later retry
      cachedOverridesPromises.delete(key);
      return null;
    });

  cachedOverridesPromises.set(key, req);
  return req;
}

/**
 * Loads /data/sakon-hospital-3d.json together with live /api/map-3d-overrides
 * (respecting optional previewVersionId and updated PostgreSQL building names)
 * and converts main buildings / collapsed 3D groups into NavigationLandmark entries.
 */
export async function loadNavigationLandmarks(
  options?: LoadNavigationLandmarksOptions
): Promise<NavigationLandmark[]> {
  const [dataset, overrides] = await Promise.all([
    loadBase3DDataset(),
    loadLive3DOverrides(options?.previewVersionId),
  ]);
  if (!dataset) return [];
  return buildNavigationLandmarks(dataset, overrides, options?.buildings);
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
