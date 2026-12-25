import axios from "axios";

export interface Department {
  id: number;
  node_id: number;
  category_id?: number | null;
  name: string;
  name_en?: string;
  description?: string;
  floor: string;
  operating_hours: string;
  phone: string;
  keywords: string;
  created_at?: string;
}

export interface Category {
  id: number;
  name: string;
  name_en?: string;
  slug: string;
  color_hex: string;
  badge_bg: string;
  sort_order: number;
  show_in_legend: boolean;
  created_at?: string;
}

export interface MapLegendItem {
  id: number;
  label_th: string;
  label_en: string;
  color: string;
  sort_order: number;
  is_visible: boolean;
  created_at?: string;
  updated_at?: string;
}

export const DEFAULT_MAP_LEGEND_ITEMS: MapLegendItem[] = [
  {
    id: 1,
    label_th: "ฉุกเฉิน / OPD",
    label_en: "Emergency / OPD",
    color: "#A61B29",
    sort_order: 1,
    is_visible: true,
  },
  {
    id: 2,
    label_th: "ตึก 8 ชั้น / เฉพาะทาง",
    label_en: "8-Floor / Specialty",
    color: "#EAB308",
    sort_order: 2,
    is_visible: true,
  },
  {
    id: 3,
    label_th: "ตรวจ / รังสี / กายภาพ",
    label_en: "Diagnostic / Radiology / Rehab",
    color: "#1F8A70",
    sort_order: 3,
    is_visible: true,
  },
  {
    id: 4,
    label_th: "เด็ก / สูติฯ (ตึกร่มเย็น)",
    label_en: "Pediatrics / OB (Romyen)",
    color: "#881337",
    sort_order: 4,
    is_visible: true,
  },
  {
    id: 5,
    label_th: "ศูนย์หัวใจเพื่อแผ่นดิน",
    label_en: "Heart Center",
    color: "#4A83B4",
    sort_order: 5,
    is_visible: true,
  },
  {
    id: 6,
    label_th: "อาคารบริการและสนับสนุน",
    label_en: "Support & Service Buildings",
    color: "#6D4C41",
    sort_order: 6,
    is_visible: true,
  },
];

export interface ServicePoint {
  id: number;
  node_id: number | null;
  type: string;
  name: string;
  name_en?: string;
  description: string;
  description_en?: string;
  phone: string;
  is_active: boolean;
  created_at?: string;
}

export interface Announcement {
  id: number;
  title: string;
  title_en?: string;
  message: string;
  message_en?: string;
  level: string;
  is_active: boolean;
  images?: string[];
  target_building_id?: string;
  starts_at?: string | null;
  expires_at: string | null;
  created_at?: string;
}

export function getAnnouncementImages(
  ann?: Pick<Announcement, "images"> | null
): string[] {
  if (!ann || !Array.isArray(ann.images)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ann.images) {
    const u = typeof raw === "string" ? raw.trim() : "";
    if (u && !seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
}

export interface MapVersion {
  id: number;
  name: string;
  description: string;
  is_live: boolean;
  node_count: number;
  building_count: number;
  edge_count: number;
  created_at?: string;
  updated_at?: string;
}

export interface MapNode {
  id: number;
  version_id?: number;
  name: string;
  /** Optional English name provided by the API (preferred over the local dictionary) */
  name_en?: string;
  description?: string;
  keywords_en?: string;
  is_building: boolean;
  is_active?: boolean;
  node_type?: string;
  floor?: string;
  building_node_id?: number | null;
  badge_label?: string;
  floor_range?: string;
  service_status?: "open" | "open_24h" | "maintenance" | string;
  status_color?: string;
  category_id?: number | null;
  keywords: string;
  indoor_guide: string;
  image_url: string;
  image_urls?: string[];
  lat: number;
  lng: number;
  created_at?: string;
  departments?: Department[];
}

/**
 * Returns a deduplicated list of all building photo URLs, combining `image_urls`
 * with the legacy cover `image_url` fallback.
 */
export function getBuildingImages(node: Pick<MapNode, "image_url" | "image_urls">): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const cover = (node.image_url || "").trim();
  const list = Array.isArray(node.image_urls) ? node.image_urls : [];

  for (const raw of list) {
    const u = typeof raw === "string" ? raw.trim() : "";
    if (u && !seen.has(u)) {
      seen.add(u);
      result.push(u);
    }
  }
  if (cover && !seen.has(cover)) {
    result.unshift(cover);
  }
  return result;
}

export interface AuditLog {
  id: number;
  action_type: string;
  action_label: string;
  entity_type: string;
  entity_id: number;
  badge_text: string;
  target_title: string;
  summary: string;
  actor_name: string;
  before_json?: unknown;
  after_json?: unknown;
  is_rolled_back: boolean;
  created_at: string;
}

export interface QuickMenuButton {
  id: number;
  label: string;
  label_en: string;
  icon: string;
  icon_color: string;
  building_ids: number[];
  sort_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface MapEdge {
  id: number;
  version_id?: number;
  from_node: number;
  to_node: number;
  distance_m: number;
  instruction: string;
  is_wheelchair_friendly: boolean;
  is_active: boolean;
  is_covered?: boolean;
  is_indoor_passthrough?: boolean;
  closure_reason?: string;
}

export interface PublicWalkwayEdge {
  indoor?: boolean;
  from_building?: boolean;
  to_building?: boolean;
  hidden?: boolean;
  id: number;
  from: [number, number]; // [lat, lng]
  to: [number, number]; // [lat, lng]
}

export interface PublicWalkwaysResponse {
  edges: PublicWalkwayEdge[];
}

export interface SurveyTrack {
  id: number;
  name: string;
  zone?: string;
  status?: "in_progress" | "completed" | string;
  color_hex?: string;
  points_json: [number, number][];
  created_at?: string;
}

export interface RouteEdgeSummary {
  id: number;
  from_node: number;
  to_node: number;
  distance_m: number;
  instruction: string;
  is_wheelchair_friendly: boolean;
  is_covered: boolean;
  is_indoor_passthrough: boolean;
}

export interface ClosedEdgeNotice {
  id: number;
  from_node: number;
  to_node: number;
  closure_reason: string;
}

export interface RouteNodeSummary {
  id: number;
  name: string;
  lat: number;
  lng: number;
  is_building: boolean;
  node_type: string;
  floor: string;
  building_node_id: number | null;
}

export interface SnappedStartInfo {
  lat: number;
  lng: number;
  user_lat: number;
  user_lng: number;
  distance_from_user_m: number;
  edge_id: number;
  is_off_path: boolean;
}

export interface RouteResponse {
  path: [number, number][];
  route_nodes?: RouteNodeSummary[];
  total_distance_m: number;
  estimated_walk_min: number;
  target_building: MapNode;
  target_building_id?: number;
  arrival_node_id?: number;
  arrival_lat?: number;
  arrival_lng?: number;
  start_node?: MapNode;
  is_wheelchair_friendly?: boolean;
  has_covered_walkway?: boolean;
  has_indoor_passthrough?: boolean;
  route_edges?: RouteEdgeSummary[];
  closed_notices?: ClosedEdgeNotice[];
  snapped_start?: SnappedStartInfo;
  connector_path?: [number, number][];
}

export interface LoginResponse {
  expires_at: string;
  remember_me: boolean;
  admin: {
    id: number;
    username: string;
  };
}

export type AdminMeResponse = LoginResponse;

export interface UploadResponse {
  url: string;
  image_url: string;
  filename: string;
}

export const API_BASE_URL = "";

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

export const ADMIN_SESSION_EXPIRED_EVENT = "hospital-admin:session-expired";

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const url: string = error?.config?.url ?? "";
    if (
      status === 401 &&
      url.includes("/api/admin/") &&
      !url.includes("/api/admin/login") &&
      !url.includes("/api/admin/me") &&
      !url.includes("/api/admin/logout")
    ) {
      if (
        typeof window !== "undefined" &&
        window.location.pathname.startsWith("/admin") &&
        !window.location.pathname.startsWith("/admin/login")
      ) {
        const sessionEvent = new CustomEvent(ADMIN_SESSION_EXPIRED_EVENT, {
          cancelable: true,
        });
        window.dispatchEvent(sessionEvent);
        // Fall back to hard redirect ONLY if no in-page Re-Login handler intercepted the event
        if (!sessionEvent.defaultPrevented) {
          window.location.href = "/admin/login";
        }
      }
    }
    return Promise.reject(error);
  }
);

export function extractApiError(
  err: unknown,
  fallback: string,
  lang?: "th" | "en"
): string {
  const isEn =
    lang === "en" ||
    (lang === undefined &&
      typeof document !== "undefined" &&
      document.documentElement.lang.toLowerCase().startsWith("en"));

  if (axios.isAxiosError(err)) {
    const serverMsg = err.response?.data?.error;
    if (typeof serverMsg === "string" && serverMsg.trim().length > 0) {
      return serverMsg;
    }
    if (!err.response) {
      if (process.env.NODE_ENV !== "production") {
        console.warn("[API] Network or timeout error:", err.message);
      }
      return isEn
        ? "Unable to connect right now. Please check your internet connection and try again."
        : "ไม่สามารถเชื่อมต่อระบบได้ชั่วคราว กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง";
    }
  }
  return fallback;
}

export async function fetchPublicWalkways(
  previewVersionId?: number | null
): Promise<PublicWalkwayEdge[]> {
  try {
    const params: Record<string, number> = {};
    if (
      typeof previewVersionId === "number" &&
      Number.isInteger(previewVersionId) &&
      previewVersionId > 0
    ) {
      params.preview_version_id = previewVersionId;
    }
    const res = await api.get<PublicWalkwaysResponse>("/api/walkways", {
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    return Array.isArray(res.data?.edges) ? res.data.edges : [];
  } catch {
    return [];
  }
}
