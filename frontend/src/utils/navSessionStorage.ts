import type { Department, MapNode, RouteResponse } from "@/lib/api";
import type { MapViewMode } from "@/lib/hospital3d";

export const NAV_SESSION_STORAGE_KEY = "hospital-nav:active-session:v1";
export const NAV_SESSION_SCHEMA_VERSION = 1;
/** Active navigation session snapshot expires automatically after 45 minutes. */
export const NAV_SESSION_TTL_MS = 45 * 60 * 1000;

export interface ActiveNavSessionPreferences {
  voiceEnabled: boolean;
  headingUpMode: boolean;
  mapViewMode: MapViewMode;
}

export interface ActiveNavSessionSnapshot {
  version: typeof NAV_SESSION_SCHEMA_VERSION;
  savedAtMs: number;
  isNavigating: boolean;
  targetBuilding: MapNode;
  selectedTargetDepartment?: Department | null;
  routeData: RouteResponse;
  originMode: "gps" | "building";
  originBuildingId: number | null;
  qrOriginNode: MapNode | null;
  qrAnchorCoords: [number, number] | null;
  preferences: ActiveNavSessionPreferences;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isFiniteCoordPair(v: unknown): v is [number, number] {
  return (
    Array.isArray(v) &&
    v.length >= 2 &&
    typeof v[0] === "number" &&
    typeof v[1] === "number" &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1])
  );
}

function isValidMapNode(v: unknown): v is MapNode {
  if (!v || typeof v !== "object") return false;
  const n = v as Record<string, unknown>;
  return (
    typeof n.id === "number" &&
    Number.isInteger(n.id) &&
    n.id > 0 &&
    typeof n.name === "string" &&
    typeof n.lat === "number" &&
    Number.isFinite(n.lat) &&
    typeof n.lng === "number" &&
    Number.isFinite(n.lng)
  );
}

function isValidRouteResponse(v: unknown): v is RouteResponse {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  if (!Array.isArray(r.path) || r.path.length < 2) return false;
  if (!r.path.every(isFiniteCoordPair)) return false;
  if (!isValidMapNode(r.target_building)) return false;
  if (typeof r.total_distance_m !== "number" || !Number.isFinite(r.total_distance_m)) {
    return false;
  }
  return true;
}

function isValidMapViewMode(v: unknown): v is MapViewMode {
  return v === "3d" || v === "satellite" || v === "street";
}

function sanitizeStoredDepartment(v: unknown): Department | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  if (
    typeof d.id !== "number" ||
    !Number.isInteger(d.id) ||
    d.id <= 0 ||
    typeof d.name !== "string" ||
    d.name.trim().length === 0
  ) {
    return null;
  }
  const nodeId =
    typeof d.node_id === "number" && Number.isInteger(d.node_id) && d.node_id > 0
      ? d.node_id
      : 0;
  return {
    id: d.id,
    node_id: nodeId,
    category_id:
      typeof d.category_id === "number" && Number.isInteger(d.category_id)
        ? d.category_id
        : null,
    name: d.name.trim(),
    name_en: typeof d.name_en === "string" ? d.name_en : undefined,
    floor: typeof d.floor === "string" ? d.floor : "",
    operating_hours:
      typeof d.operating_hours === "string" ? d.operating_hours : "",
    phone: typeof d.phone === "string" ? d.phone : "",
    keywords: typeof d.keywords === "string" ? d.keywords : "",
    created_at: typeof d.created_at === "string" ? d.created_at : undefined,
  };
}

export function validateActiveNavSessionSnapshot(
  raw: unknown,
  nowMs = Date.now()
): ActiveNavSessionSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  if (obj.version !== NAV_SESSION_SCHEMA_VERSION) return null;
  if (typeof obj.savedAtMs !== "number" || !Number.isFinite(obj.savedAtMs)) {
    return null;
  }
  const ageMs = nowMs - obj.savedAtMs;
  if (ageMs < -60_000 || ageMs > NAV_SESSION_TTL_MS) {
    return null;
  }

  if (obj.isNavigating !== true) return null;
  if (!isValidMapNode(obj.targetBuilding)) return null;
  if (!isValidRouteResponse(obj.routeData)) return null;
  if (obj.originMode !== "gps" && obj.originMode !== "building") return null;

  const originBuildingId =
    typeof obj.originBuildingId === "number" &&
    Number.isInteger(obj.originBuildingId) &&
    obj.originBuildingId > 0
      ? obj.originBuildingId
      : null;

  const qrOriginNode = isValidMapNode(obj.qrOriginNode)
    ? obj.qrOriginNode
    : null;

  const qrAnchorCoords = isFiniteCoordPair(obj.qrAnchorCoords)
    ? ([obj.qrAnchorCoords[0], obj.qrAnchorCoords[1]] as [number, number])
    : null;

  const selectedTargetDepartment = sanitizeStoredDepartment(
    obj.selectedTargetDepartment
  );

  const prefsRaw =
    obj.preferences && typeof obj.preferences === "object"
      ? (obj.preferences as Record<string, unknown>)
      : {};

  const preferences: ActiveNavSessionPreferences = {
    voiceEnabled:
      typeof prefsRaw.voiceEnabled === "boolean" ? prefsRaw.voiceEnabled : true,
    headingUpMode:
      typeof prefsRaw.headingUpMode === "boolean" ? prefsRaw.headingUpMode : true,
    mapViewMode: isValidMapViewMode(prefsRaw.mapViewMode)
      ? prefsRaw.mapViewMode
      : "3d",
  };

  return {
    version: NAV_SESSION_SCHEMA_VERSION,
    savedAtMs: obj.savedAtMs,
    isNavigating: true,
    targetBuilding: obj.targetBuilding,
    selectedTargetDepartment,
    routeData: obj.routeData,
    originMode: obj.originMode,
    originBuildingId,
    qrOriginNode,
    qrAnchorCoords,
    preferences,
  };
}

export function saveActiveNavSession(
  snapshot: Omit<ActiveNavSessionSnapshot, "version" | "savedAtMs">,
  options?: { storage?: StorageLike | null; nowMs?: number }
): boolean {
  const storage = options?.storage !== undefined ? options.storage : getDefaultStorage();
  if (!storage) return false;
  try {
    const payload: ActiveNavSessionSnapshot = {
      ...snapshot,
      version: NAV_SESSION_SCHEMA_VERSION,
      savedAtMs: options?.nowMs ?? Date.now(),
    };
    storage.setItem(NAV_SESSION_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    // Ignore storage quota or Safari Private Mode errors gracefully
    return false;
  }
}

export function loadActiveNavSession(options?: {
  storage?: StorageLike | null;
  nowMs?: number;
}): ActiveNavSessionSnapshot | null {
  const storage = options?.storage !== undefined ? options.storage : getDefaultStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(NAV_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const validated = validateActiveNavSessionSnapshot(
      parsed,
      options?.nowMs ?? Date.now()
    );
    if (!validated) {
      storage.removeItem(NAV_SESSION_STORAGE_KEY);
      return null;
    }
    return validated;
  } catch {
    try {
      storage.removeItem(NAV_SESSION_STORAGE_KEY);
    } catch {
      // Ignore cleanup errors
    }
    return null;
  }
}

export function clearActiveNavSession(storage?: StorageLike | null): void {
  const target = storage !== undefined ? storage : getDefaultStorage();
  if (!target) return;
  try {
    target.removeItem(NAV_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully
  }
}
