"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "@/components/providers/ConfirmDialogProvider";
import { useAdminToast } from "@/components/providers/AdminToastProvider";
import {
  useUnsavedChanges,
  useUnsavedGuard,
} from "@/components/providers/UnsavedChangesProvider";
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Building2,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FolderCog,
  Globe,
  Headphones,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Palette,
  Pencil,
  Phone,
  Pipette,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Star,
  Stethoscope,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  api,
  extractApiError,
  getBuildingImages,
  type Category,
  type Department,
  type MapLegendItem,
  type MapNode,
  type MapVersion,
  type QuickMenuButton,
  type ServicePoint,
} from "@/lib/api";
import {
  filterBuildingNodes,
  summarizeBuildingCounts,
} from "@/utils/adminHelpers";
import QuickMenuManager from "@/components/admin/QuickMenuManager";
import MapLegendManager from "@/components/admin/MapLegendManager";
import {
  BUILDING_STATUS_COLOR_SWATCHES,
  BUILDING_STATUS_PRESETS,
  HOSPITAL_CENTER,
  normalizeServiceStatusForApi,
  normalizeStatusHexColor,
  resolveBuildingStatus,
} from "@/lib/hospital";
import {
  computePlaced3DBuildingNodeIds,
  type Map3DOverridesPayload,
  type SakonHospital3DDataset,
} from "@/lib/hospital3d";
import { uploadCompressedImages } from "@/lib/imageUpload";

type WorkspaceMode =
  | "buildings"
  | "service_points"
  | "quick_menus"
  | "map_legend";

const SERVICE_STATUS_OPTIONS: {
  value: "open" | "open_24h" | "maintenance";
  label: string;
  pillCls: string;
  dotCls: string;
}[] = [
    {
      value: "open",
      label: "เปิดบริการปกติ",
      pillCls: "bg-teal-50 text-[#0F766E] border-teal-200",
      dotCls: "bg-emerald-500",
    },
    {
      value: "open_24h",
      label: "เปิด 24 ชั่วโมง",
      pillCls: "bg-rose-50 text-[#BE123C] border-rose-200",
      dotCls: "bg-[#BE123C]",
    },
    {
      value: "maintenance",
      label: "ปิดปรับปรุง",
      pillCls: "bg-amber-50 text-amber-800 border-amber-200",
      dotCls: "bg-amber-500",
    },
  ];

const SERVICE_TYPE_LABELS: Record<string, string> = {
  emergency: "ฉุกเฉิน / สายด่วน",
  info: "ประชาสัมพันธ์",
  opd: "ผู้ป่วยนอก (OPD)",
  wheelchair: "รถเข็น / ผู้สูงอายุ",
  parking: "ลานจอดรถ",
  general: "บริการทั่วไป",
};

const OPERATING_DAYS = [
  { value: "mon", label: "จ.", name: "วันจันทร์" },
  { value: "tue", label: "อ.", name: "วันอังคาร" },
  { value: "wed", label: "พ.", name: "วันพุธ" },
  { value: "thu", label: "พฤ.", name: "วันพฤหัสบดี" },
  { value: "fri", label: "ศ.", name: "วันศุกร์" },
  { value: "sat", label: "ส.", name: "วันเสาร์" },
  { value: "sun", label: "อา.", name: "วันอาทิตย์" },
] as const;

type OperatingDay = (typeof OPERATING_DAYS)[number]["value"];

interface OperatingSchedule {
  days: OperatingDay[];
  open_time: string;
  close_time: string;
  all_day: boolean;
  legacy_text: string;
}

function parseOperatingSchedule(rawValue: string): OperatingSchedule {
  const raw = (rawValue || "").trim();
  const days = new Set<OperatingDay>();
  const allDay = /ตลอด\s*24\s*ชั่วโมง|24\s*ชั่วโมง|24\/7/i.test(raw);

  if (/ทุกวัน/.test(raw)) {
    OPERATING_DAYS.forEach((day) => days.add(day.value));
  } else {
    if (/จ\.?\s*[-–]\s*ศ\.?|วันจันทร์\s*[-–]\s*(?:วัน)?ศุกร์/.test(raw)) {
      ["mon", "tue", "wed", "thu", "fri"].forEach((day) =>
        days.add(day as OperatingDay)
      );
    }

    for (const day of OPERATING_DAYS) {
      const escapedLabel = day.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const abbreviation = new RegExp(
        `(?:^|[\\s,，/])${escapedLabel}(?=$|[\\s,，/])`
      );
      if (raw.includes(day.name) || abbreviation.test(raw)) {
        days.add(day.value);
      }
    }
  }

  if (allDay && days.size === 0) {
    OPERATING_DAYS.forEach((day) => days.add(day.value));
  }

  const times = raw.match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/);
  const hasRecognizedSchedule = days.size > 0 || allDay || Boolean(times);

  return {
    days: OPERATING_DAYS.filter((day) => days.has(day.value)).map(
      (day) => day.value
    ),
    open_time: times?.[1] || "",
    close_time: times?.[2] || "",
    all_day: allDay,
    legacy_text: raw && !hasRecognizedSchedule ? raw : "",
  };
}

function formatOperatingSchedule(schedule: OperatingSchedule): string {
  const selectedDays = OPERATING_DAYS.filter((day) =>
    schedule.days.includes(day.value)
  );
  const weekdays = ["mon", "tue", "wed", "thu", "fri"];
  const dayLabel =
    selectedDays.length === OPERATING_DAYS.length
      ? "ทุกวัน"
      : weekdays.every((day) => schedule.days.includes(day as OperatingDay)) &&
        schedule.days.length === weekdays.length
        ? "จ.-ศ."
        : selectedDays.map((day) => day.label).join(", ");
  const parts: string[] = [];

  if (dayLabel) parts.push(dayLabel);
  if (schedule.all_day) {
    parts.push("ตลอด 24 ชั่วโมง");
  } else if (schedule.open_time || schedule.close_time) {
    parts.push(
      `${schedule.open_time || "--:--"} - ${schedule.close_time || "--:--"} น.`
    );
  }

  return parts.join(" ") || schedule.legacy_text;
}

function getOperatingScheduleError(schedule: OperatingSchedule): string {
  if (schedule.legacy_text) return "";
  const hasTime = Boolean(schedule.open_time || schedule.close_time);
  if ((hasTime || schedule.all_day) && schedule.days.length === 0) {
    return "กรุณาเลือกวันที่เปิดบริการ";
  }
  if (
    schedule.days.length > 0 &&
    !schedule.all_day &&
    (!schedule.open_time || !schedule.close_time)
  ) {
    return "กรุณาระบุเวลาเปิดและเวลาปิดให้ครบ";
  }
  return "";
}

function OperatingScheduleFields({
  schedule,
  onChange,
}: {
  schedule: OperatingSchedule;
  onChange: (schedule: OperatingSchedule) => void;
}) {
  const updateSchedule = (updates: Partial<OperatingSchedule>) => {
    onChange({ ...schedule, ...updates, legacy_text: "" });
  };

  const toggleDay = (day: OperatingDay) => {
    const selected = new Set(schedule.days);
    if (selected.has(day)) {
      selected.delete(day);
    } else {
      selected.add(day);
    }
    updateSchedule({
      days: OPERATING_DAYS.filter((item) => selected.has(item.value)).map(
        (item) => item.value
      ),
    });
  };

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
      <div>
        <p className="mb-1.5 text-[11px] font-bold text-slate-600">
          วันเปิดบริการ
        </p>
        <div className="flex flex-wrap gap-1.5">
          {OPERATING_DAYS.map((day) => {
            const selected = schedule.days.includes(day.value);
            return (
              <button
                key={day.value}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleDay(day.value)}
                className={`min-h-[30px] min-w-[38px] rounded-lg border px-2 text-[11px] font-bold transition-colors ${selected
                  ? "border-[#0F766E] bg-[#0F766E] text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:bg-teal-50"
                  }`}
              >
                {day.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-bold text-slate-600">
          เวลาเปิด - ปิดบริการ
        </p>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-600">
          <input
            type="checkbox"
            checked={schedule.all_day}
            onChange={(e) => {
              const checked = e.target.checked;
              updateSchedule({
                all_day: checked,
                days:
                  checked && schedule.days.length === 0
                    ? OPERATING_DAYS.map((day) => day.value)
                    : schedule.days,
              });
            }}
            className="rounded border-slate-300 text-[#0F766E] focus:ring-[#0F766E]"
          />
          เปิด 24 ชั่วโมง
        </label>
      </div>

      {schedule.all_day ? (
        <div className="rounded-lg bg-teal-50 px-3 py-2 text-[11px] font-medium text-[#0F766E]">
          เปิดบริการตลอด 24 ชั่วโมงในวันที่เลือก
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-[11px] font-semibold text-slate-600">
            ตั้งแต่
            <input
              type="time"
              required={schedule.days.length > 0}
              value={schedule.open_time}
              onChange={(e) =>
                updateSchedule({ open_time: e.target.value })
              }
              className="mt-1 min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2 text-xs focus:border-[#0F766E] focus:outline-none"
            />
          </label>
          <label className="block text-[11px] font-semibold text-slate-600">
            ถึง
            <input
              type="time"
              required={schedule.days.length > 0}
              value={schedule.close_time}
              onChange={(e) =>
                updateSchedule({ close_time: e.target.value })
              }
              className="mt-1 min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2 text-xs focus:border-[#0F766E] focus:outline-none"
            />
          </label>
        </div>
      )}

      {schedule.legacy_text && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
          ข้อมูลเวลาเดิม: {schedule.legacy_text} — เลือกวันหรือเวลาเพื่อแก้ไข
        </p>
      )}
    </div>
  );
}

function getServiceStatusMeta(status?: string, statusColor?: string) {
  return resolveBuildingStatus(status, statusColor);
}

function normalizeFloorName(raw: string): string {
  const t = (raw || "").trim();
  if (!t) return "ไม่ระบุชั้น";
  if (t.startsWith("ชั้น")) return t;
  return `ชั้น ${t}`;
}

function parseFloorCount(floorRange: string): number {
  const match = (floorRange || "").match(/\d+/g);
  if (!match?.length) return 0;
  return Math.max(...match.map((value) => Number(value)).filter((value) => Number.isFinite(value)));
}

function parseFloorGuide(indoorGuide: string, floorCount: number): string[] {
  const values = Array.from({ length: floorCount }, () => "");
  const guide = (indoorGuide || "").trim();
  if (!guide) return values;

  const lines = guide.split(/\r?\n/);
  let foundFloorLine = false;
  for (const line of lines) {
    const match = line.match(/^ชั้น\s*(\d+)\s*(?:[:：]\s*)?(.*)$/);
    if (!match) continue;
    const floorNumber = Number(match[1]);
    if (floorNumber >= 1 && floorNumber <= floorCount) {
      values[floorNumber - 1] = match[2].trim();
      foundFloorLine = true;
    }
  }

  if (!foundFloorLine) values[0] = guide;
  return values;
}

function buildFloorGuide(values: string[]): string {
  return values
    .map((value, index) =>
      value.trim() ? `ชั้น ${index + 1}: ${value.trim()}` : ""
    )
    .filter(Boolean)
    .join("\n");
}

function getBuildingFloorOptions(floorRange: string): string[] {
  const range = (floorRange || "").trim();
  const count = parseFloorCount(range);
  const options: string[] = [];
  const upper = range.toUpperCase();

  if (/\bG\b/.test(upper) || /ชั้น\s*G\b/i.test(upper)) {
    options.push("ชั้น G");
  }
  for (let floor = 1; floor <= count; floor++) {
    options.push(`ชั้น ${floor}`);
  }
  return Array.from(new Set(options));
}

function floorSortRank(floor: string): number {
  const clean = floor.replace(/^ชั้น\s*/i, "").trim().toUpperCase();
  if (!clean || clean === "ไม่ระบุชั้น") return 999;
  if (clean.startsWith("B")) return -1;
  if (clean.startsWith("G")) return 0;
  const m = clean.match(/\d+/);
  return m ? parseInt(m[0], 10) : 500;
}

interface BuildingForm {
  id: number | null;
  name: string;
  badge_label: string;
  floor_range: string;
  service_status: string;
  status_color: string;
  category_id: number | null;
  keywords: string;
  indoor_guide: string;
  image_url: string;
  image_urls: string[];
  lat: number;
  lng: number;
  floor_departments: BuildingDepartmentForm[];
  departments_to_delete: number[];
}

interface BuildingDepartmentForm {
  id: number | null;
  name: string;
  floor: string;
  schedule: OperatingSchedule;
  phone: string;
  keywords: string;
  category_id: number | null;
}

interface CategoryForm {
  id: number | null;
  name: string;
  slug: string;
  color_hex: string;
  badge_bg: string;
  sort_order: number;
  show_in_legend: boolean;
}

interface DepartmentForm {
  id: number | null;
  node_id: number;
  category_id: number | null;
  name: string;
  floor: string;
  schedule: OperatingSchedule;
  phone: string;
  keywords: string;
}

interface ServicePointForm {
  id: number | null;
  node_id: number | null;
  type: string;
  name: string;
  description: string;
  phone: string;
  is_active: boolean;
}

export default function AdminBuildingsWorkspacePage() {
  const confirm = useConfirm();
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const [mode, setMode] = useState<WorkspaceMode>("buildings");
  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [servicePoints, setServicePoints] = useState<ServicePoint[]>([]);
  const [quickMenus, setQuickMenus] = useState<QuickMenuButton[]>([]);
  const [mapLegendItems, setMapLegendItems] = useState<MapLegendItem[]>([]);
  const [mapVersions, setMapVersions] = useState<MapVersion[]>([]);
  const [dataset3D, setDataset3D] = useState<SakonHospital3DDataset | null>(
    null
  );
  const [overrides3D, setOverrides3D] = useState<Map3DOverridesPayload | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);

  // Full-Page 2-View State: false = Full-Width Building List, true = Full-Page Building Editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorIsNew, setEditorIsNew] = useState(false);
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const categoryMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!categoryMenuOpen) return;
    const handleClickOutside = (ev: MouseEvent) => {
      if (
        categoryMenuRef.current &&
        !categoryMenuRef.current.contains(ev.target as Node)
      ) {
        setCategoryMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [categoryMenuOpen]);
  const [editorDraft, setEditorDraft] = useState<{
    name: string;
    name_en: string;
    badge_label: string;
    floor_range: string;
    category_id: number | null;
    service_status: string;
    status_color: string;
    keywords: string;
    indoor_guide: string;
  }>({
    name: "",
    name_en: "",
    badge_label: "",
    floor_range: "",
    category_id: null,
    service_status: BUILDING_STATUS_PRESETS[0].label,
    status_color: "#10b981",
    keywords: "",
    indoor_guide: "",
  });
  const statusInputRef = useRef<HTMLInputElement | null>(null);
  const [isSavingEditor, setIsSavingEditor] = useState(false);
  const [isTogglingBuildingActive, setIsTogglingBuildingActive] = useState(false);

  const [selectedCatId, setSelectedCatId] = useState<number | "all">("all");
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [searchSuggestionsOpen, setSearchSuggestionsOpen] = useState(false);
  const [highlightedSearchSuggestion, setHighlightedSearchSuggestion] =
    useState(-1);
  const searchWrapperRef = useRef<HTMLDivElement | null>(null);
  const [selectedBuildingId, setSelectedBuildingId] = useState<number | null>(
    null
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  // Per-building Floor Builder state (allows creating empty floor cards)
  const [customEmptyFloors, setCustomEmptyFloors] = useState<
    Record<number, string[]>
  >({});
  const [newFloorDraft, setNewFloorDraft] = useState("");
  const [addingFloorOpen, setAddingFloorOpen] = useState(false);
  const [viewingFloor, setViewingFloor] = useState<string | null>(null);

  // Multi-photo preview & upload progress
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(
    null
  );
  const [isDraggingPhotos, setIsDraggingPhotos] = useState(false);
  const photoDragCounterRef = useRef(0);
  const multiPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const thumbnailStripRef = useRef<HTMLDivElement | null>(null);
  const thumbDragRef = useRef({
    isDown: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });
  const photoSwipeStartXRef = useRef<number | null>(null);
  const [thumbScrollState, setThumbScrollState] = useState({
    canLeft: false,
    canRight: false,
  });

  // Modals
  const [buildingModal, setBuildingModal] = useState<BuildingForm | null>(null);
  const [catModal, setCatModal] = useState<CategoryForm | null>(null);
  const [deptModal, setDeptModal] = useState<DepartmentForm | null>(null);
  const [spModal, setSpModal] = useState<ServicePointForm | null>(null);

  // Initial snapshots for Unsaved Changes detection on edit modals
  const buildingInitRef = useRef<string | null>(null);
  const catInitRef = useRef<string | null>(null);
  const deptInitRef = useRef<string | null>(null);
  const spInitRef = useRef<string | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<number | null>(null);
  const { showToast } = useAdminToast();

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    try {
      const [nodesRes, catsRes, deptsRes, spRes, qmRes, legendRes, versionsRes] =
        await Promise.all([
          api.get<MapNode[]>("/api/admin/nodes"),
          api.get<Category[]>("/api/admin/categories"),
          api.get<Department[]>("/api/admin/departments"),
          api.get<ServicePoint[]>("/api/admin/service-points"),
          api.get<QuickMenuButton[]>("/api/admin/quick-menus"),
          api.get<MapLegendItem[]>("/api/map-legend"),
          api
            .get<MapVersion[]>("/api/admin/map-versions")
            .catch(() => ({ data: [] as MapVersion[] })),
        ]);
      const nodeList = Array.isArray(nodesRes.data) ? nodesRes.data : [];
      setNodes(nodeList);
      setCategories(Array.isArray(catsRes.data) ? catsRes.data : []);
      setDepartments(Array.isArray(deptsRes.data) ? deptsRes.data : []);
      setServicePoints(Array.isArray(spRes.data) ? spRes.data : []);
      setQuickMenus(Array.isArray(qmRes.data) ? qmRes.data : []);
      setMapLegendItems(Array.isArray(legendRes.data) ? legendRes.data : []);
      setMapVersions(Array.isArray(versionsRes.data) ? versionsRes.data : []);

      // Load 3D GeoJSON + overrides in background to compute "วางบนแผนที่ 3D แล้ว" status badges
      Promise.allSettled([
        fetch("/data/sakon-hospital-3d.json").then((r) =>
          r.ok ? (r.json() as Promise<SakonHospital3DDataset>) : null
        ),
        api.get<Map3DOverridesPayload>("/api/map-3d-overrides"),
      ]).then(([geoRes, ovRes]) => {
        if (geoRes.status === "fulfilled" && geoRes.value) {
          setDataset3D(geoRes.value);
        }
        if (ovRes.status === "fulfilled" && ovRes.value?.data) {
          setOverrides3D(ovRes.value.data);
        }
      });

      const bldgs = filterBuildingNodes(nodeList);
      setSelectedBuildingId((prev) => {
        if (prev && bldgs.some((b) => b.id === prev)) return prev;
        return bldgs.length > 0 ? bldgs[0].id : null;
      });
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถโหลดข้อมูลอาคารได้"));
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const buildings = useMemo(() => filterBuildingNodes(nodes), [nodes]);
  const buildingCounts = useMemo(() => summarizeBuildingCounts(nodes), [nodes]);
  const liveMapVersion = useMemo(
    () => mapVersions.find((v) => v.is_live) ?? mapVersions[0] ?? null,
    [mapVersions]
  );
  const divergedDraftVersions = useMemo(
    () =>
      mapVersions.filter(
        (v) => !v.is_live && v.building_count !== buildingCounts.total
      ),
    [mapVersions, buildingCounts.total]
  );

  const placed3DNodeIds = useMemo(
    () => computePlaced3DBuildingNodeIds(dataset3D, overrides3D, buildings),
    [dataset3D, overrides3D, buildings]
  );

  const openFullPageEditor = useCallback(
    (building?: MapNode | null) => {
      if (building) {
        const resolvedStatus = resolveBuildingStatus(
          building.service_status,
          building.status_color
        );
        setSelectedBuildingId(building.id);
        setEditorIsNew(false);
        setEditorDraft({
          name: building.name || "",
          name_en: building.name_en || "",
          badge_label: building.badge_label || "",
          floor_range: building.floor_range || "",
          category_id: building.category_id ?? null,
          service_status: resolvedStatus.label,
          status_color: resolvedStatus.colorHex,
          keywords: building.keywords || "",
          indoor_guide: building.indoor_guide || "",
        });
      } else {
        setEditorIsNew(true);
        setEditorDraft({
          name: "",
          name_en: "",
          badge_label: "",
          floor_range: "",
          category_id:
            selectedCatId !== "all"
              ? selectedCatId
              : categories[0]?.id ?? null,
          service_status: BUILDING_STATUS_PRESETS[0].label,
          status_color: "#10b981",
          keywords: "",
          indoor_guide: "",
        });
      }
      setMode("buildings");
      setEditorOpen(true);
    },
    [categories, selectedCatId]
  );

  const handleToggleBuildingActive = async (
    building: MapNode,
    nextActive: boolean
  ) => {
    if (isTogglingBuildingActive) return;
    setIsTogglingBuildingActive(true);
    try {
      const res = await api.patch<{ node: MapNode }>(
        `/api/admin/nodes/${building.id}/active`,
        { is_active: nextActive }
      );
      const updated = res.data.node;
      setNodes((prev) =>
        prev.map((n) => {
          if (n.id === building.id) {
            return { ...n, ...updated, is_active: nextActive };
          }
          if (
            !n.is_building &&
            n.node_type === "building_entrance" &&
            n.building_node_id === building.id
          ) {
            return { ...n, is_active: nextActive };
          }
          return n;
        })
      );
      showToast(
        "success",
        nextActive
          ? `เปิดใช้งานอาคาร "${building.name}" แล้ว`
          : `ปิดใช้งานอาคาร "${building.name}" ชั่วคราวแล้ว`
      );
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถเปลี่ยนสถานะเปิด/ปิดอาคารได้")
      );
    } finally {
      setIsTogglingBuildingActive(false);
    }
  };

  const handleSaveFullPageEditor = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmedName = editorDraft.name.trim();
    if (!trimmedName) {
      showToast("error", "กรุณากรอกชื่ออาคาร");
      return;
    }

    setIsSavingEditor(true);
    try {
      if (editorIsNew) {
        const res = await api.post<MapNode>("/api/admin/nodes", {
          name: trimmedName,
          name_en: editorDraft.name_en.trim(),
          is_building: true,
          node_type: "building",
          badge_label: editorDraft.badge_label.trim(),
          floor_range: editorDraft.floor_range.trim(),
          service_status: normalizeServiceStatusForApi(editorDraft.service_status),
          status_color: normalizeStatusHexColor(editorDraft.status_color),
          category_id: editorDraft.category_id,
          keywords: editorDraft.keywords.trim(),
          indoor_guide: editorDraft.indoor_guide.trim(),
          image_url: "",
          image_urls: [],
          lat: HOSPITAL_CENTER[0],
          lng: HOSPITAL_CENTER[1],
        });
        const created = res.data;
        setNodes((prev) => [...prev, created]);
        setSelectedBuildingId(created.id);
        setEditorIsNew(false);
        showToast("success", `เพิ่มตึก "${trimmedName}" เรียบร้อย`);
      } else if (selectedBuilding) {
        const imgs = getBuildingImages(selectedBuilding);
        const res = await api.put<MapNode>(
          `/api/admin/nodes/${selectedBuilding.id}`,
          {
            name: trimmedName,
            name_en: editorDraft.name_en.trim(),
            is_building: true,
            badge_label: editorDraft.badge_label.trim(),
            floor_range: editorDraft.floor_range.trim(),
            service_status: normalizeServiceStatusForApi(editorDraft.service_status),
            status_color: normalizeStatusHexColor(editorDraft.status_color),
            category_id: editorDraft.category_id,
            clear_category: editorDraft.category_id === null,
            keywords: editorDraft.keywords.trim(),
            indoor_guide: editorDraft.indoor_guide.trim(),
            image_url: imgs[0] || "",
            image_urls: imgs,
            lat: selectedBuilding.lat,
            lng: selectedBuilding.lng,
          }
        );
        setNodes((prev) =>
          prev.map((n) =>
            n.id === selectedBuilding.id ? { ...n, ...res.data } : n
          )
        );
        showToast("success", "บันทึกข้อมูลเรียบร้อย");
      }
    } catch (err) {
      showToast(
        "error",
        extractApiError(err, "ไม่สามารถบันทึกข้อมูลอาคารได้")
      );
    } finally {
      setIsSavingEditor(false);
    }
  };

  const categoryById = useMemo(() => {
    const m = new Map<number, Category>();
    for (const c of categories) m.set(c.id, c);
    return m;
  }, [categories]);

  const deptsByNodeId = useMemo(() => {
    const m = new Map<number, Department[]>();
    for (const d of departments) {
      const list = m.get(d.node_id) ?? [];
      list.push(d);
      m.set(d.node_id, list);
    }
    return m;
  }, [departments]);

  const countByCatId = useMemo(() => {
    const m = new Map<number, number>();
    for (const b of buildings) {
      if (b.category_id) {
        m.set(b.category_id, (m.get(b.category_id) || 0) + 1);
      }
    }
    return m;
  }, [buildings]);

  const incompleteCount = useMemo(() => {
    return buildings.filter((b) => {
      const imgs = getBuildingImages(b);
      const dpts = deptsByNodeId.get(b.id) ?? [];
      return imgs.length === 0 || dpts.length === 0;
    }).length;
  }, [buildings, deptsByNodeId]);

  const qLower = searchText.trim().toLowerCase();

  const filteredBuildings = useMemo(() => {
    return buildings.filter((b) => {
      if (selectedCatId !== "all" && b.category_id !== selectedCatId) {
        return false;
      }
      if (onlyIncomplete) {
        const imgs = getBuildingImages(b);
        const dpts = deptsByNodeId.get(b.id) ?? [];
        if (imgs.length > 0 && dpts.length > 0) return false;
      }
      if (!qLower) return true;
      const deptsText = (deptsByNodeId.get(b.id) ?? [])
        .map((d) => `${d.name} ${d.floor} ${d.keywords}`)
        .join(" ");
      const hay = `${b.name} ${b.badge_label || ""} ${b.keywords || ""
        } ${b.indoor_guide || ""} ${deptsText}`.toLowerCase();
      return hay.includes(qLower);
    });
  }, [buildings, selectedCatId, onlyIncomplete, qLower, deptsByNodeId]);

  const searchSuggestions = useMemo(() => {
    if (!qLower) return [];

    const suggestions: {
      id: string;
      building: MapNode;
      text: string;
      detail: string;
      isDepartment: boolean;
    }[] = [];

    for (const building of filteredBuildings) {
      const buildingMatches = `${building.name} ${building.badge_label || ""}`
        .toLowerCase()
        .includes(qLower);
      const matchedDepartments = (deptsByNodeId.get(building.id) ?? []).filter(
        (department) =>
          `${department.name} ${department.floor} ${department.keywords}`
            .toLowerCase()
            .includes(qLower)
      );

      if (buildingMatches) {
        suggestions.push({
          id: `building-${building.id}`,
          building,
          text: building.name,
          detail: "อาคาร",
          isDepartment: false,
        });
      }

      for (const department of matchedDepartments) {
        suggestions.push({
          id: `department-${department.id}`,
          building,
          text: department.name,
          detail: `${building.name}${department.floor ? ` • ${department.floor}` : ""}`,
          isDepartment: true,
        });
      }

      if (!buildingMatches && matchedDepartments.length === 0) {
        suggestions.push({
          id: `building-${building.id}`,
          building,
          text: building.name,
          detail: "อาคารที่ตรงกับคำค้นหา",
          isDepartment: false,
        });
      }
    }

    return suggestions.slice(0, 6);
  }, [qLower, filteredBuildings, deptsByNodeId]);

  const selectedBuilding = useMemo(
    () => buildings.find((b) => b.id === selectedBuildingId) ?? null,
    [buildings, selectedBuildingId]
  );

  const selectSearchSuggestion = (suggestionIndex: number) => {
    const suggestion = searchSuggestions[suggestionIndex];
    if (!suggestion) return;

    setSearchText(suggestion.text);
    openFullPageEditor(suggestion.building);
    setSearchSuggestionsOpen(false);
    setHighlightedSearchSuggestion(-1);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      setSearchSuggestionsOpen(false);
      setHighlightedSearchSuggestion(-1);
      return;
    }

    if (!searchSuggestionsOpen || searchSuggestions.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightedSearchSuggestion((current) =>
        current < searchSuggestions.length - 1 ? current + 1 : 0
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightedSearchSuggestion((current) =>
        current > 0 ? current - 1 : searchSuggestions.length - 1
      );
    } else if (event.key === "Enter" && highlightedSearchSuggestion >= 0) {
      event.preventDefault();
      selectSearchSuggestion(highlightedSearchSuggestion);
    }
  };

  const selectedImages = useMemo(
    () => (selectedBuilding ? getBuildingImages(selectedBuilding) : []),
    [selectedBuilding]
  );

  useEffect(() => {
    setActivePhotoIndex(0);
    setAddingFloorOpen(false);
    setNewFloorDraft("");
  }, [selectedBuildingId]);

  useEffect(() => {
    if (activePhotoIndex >= selectedImages.length && selectedImages.length > 0) {
      setActivePhotoIndex(0);
    }
  }, [activePhotoIndex, selectedImages.length]);

  const updateThumbScrollState = useCallback(() => {
    const el = thumbnailStripRef.current;
    if (!el) {
      setThumbScrollState((prev) =>
        prev.canLeft || prev.canRight ? { canLeft: false, canRight: false } : prev
      );
      return;
    }
    const canLeft = el.scrollLeft > 2;
    const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setThumbScrollState((prev) =>
      prev.canLeft === canLeft && prev.canRight === canRight
        ? prev
        : { canLeft, canRight }
    );
  }, []);

  const handlePrevPhoto = useCallback(() => {
    if (selectedImages.length <= 1) return;
    setActivePhotoIndex((prev) =>
      prev <= 0 ? selectedImages.length - 1 : prev - 1
    );
  }, [selectedImages.length]);

  const handleNextPhoto = useCallback(() => {
    if (selectedImages.length <= 1) return;
    setActivePhotoIndex((prev) =>
      prev >= selectedImages.length - 1 ? 0 : prev + 1
    );
  }, [selectedImages.length]);

  const scrollThumbnailsBy = useCallback((delta: number) => {
    const el = thumbnailStripRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const el = thumbnailStripRef.current;
    if (!el || selectedImages.length <= 1) {
      updateThumbScrollState();
      return;
    }

    const handleWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    window.addEventListener("resize", updateThumbScrollState);
    const rafId = window.requestAnimationFrame(updateThumbScrollState);

    return () => {
      el.removeEventListener("wheel", handleWheel);
      window.removeEventListener("resize", updateThumbScrollState);
      window.cancelAnimationFrame(rafId);
    };
  }, [selectedBuildingId, selectedImages.length, updateThumbScrollState]);

  useEffect(() => {
    const container = thumbnailStripRef.current;
    if (!container) return;
    const activeEl = container.children[activePhotoIndex] as
      | HTMLElement
      | undefined;
    if (!activeEl) return;
    const itemLeft = activeEl.offsetLeft;
    const itemRight = itemLeft + activeEl.offsetWidth;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    if (itemLeft < viewLeft) {
      container.scrollTo({
        left: Math.max(0, itemLeft - 8),
        behavior: "smooth",
      });
    } else if (itemRight > viewRight) {
      container.scrollTo({
        left: itemRight - container.clientWidth + 8,
        behavior: "smooth",
      });
    }
  }, [activePhotoIndex, selectedImages.length]);

  const floorSections = useMemo(() => {
    if (!selectedBuilding) return [];
    const grouped = new Map<string, Department[]>();

    const existingDepts = deptsByNodeId.get(selectedBuilding.id) ?? [];
    for (const d of existingDepts) {
      const fl = normalizeFloorName(d.floor);
      const list = grouped.get(fl) ?? [];
      list.push(d);
      grouped.set(fl, list);
    }

    const emptyExtras = customEmptyFloors[selectedBuilding.id] ?? [];
    for (const fl of emptyExtras) {
      const norm = normalizeFloorName(fl);
      if (!grouped.has(norm)) {
        grouped.set(norm, []);
      }
    }

    for (const fl of getBuildingFloorOptions(selectedBuilding.floor_range || "")) {
      if (!grouped.has(fl)) {
        grouped.set(fl, []);
      }
    }

    return Array.from(grouped.entries())
      .sort((a, b) => floorSortRank(a[0]) - floorSortRank(b[0]))
      .map(([floor, items]) => ({
        floor,
        items: items.sort((x, y) => x.id - y.id),
      }));
  }, [selectedBuilding, deptsByNodeId, customEmptyFloors]);

  const persistBuildingImages = async (
    building: MapNode,
    nextUrls: string[],
    coverUrl?: string
  ) => {
    const cover = coverUrl ?? nextUrls[0] ?? "";
    const res = await api.put<MapNode>(`/api/admin/nodes/${building.id}`, {
      name: building.name,
      is_building: true,
      keywords: building.keywords || "",
      indoor_guide: building.indoor_guide || "",
      image_url: cover,
      image_urls: nextUrls,
      lat: building.lat,
      lng: building.lng,
    });
    setNodes((prev) =>
      prev.map((n) => (n.id === building.id ? { ...n, ...res.data } : n))
    );
  };

  const handleUploadMultiplePhotos = async (
    building: MapNode,
    files: FileList | File[] | null
  ) => {
    if (!files || files.length === 0) return;
    const imageFiles = Array.from(files).filter(
      (file) =>
        file.type.startsWith("image/") ||
        /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name)
    );
    if (imageFiles.length === 0) {
      showToast("error", "กรุณาเลือกหรือวางเฉพาะไฟล์รูปภาพ (JPG, PNG, WEBP)");
      return;
    }
    setUploadProgressText(`กำลังบีบอัดและอัปโหลด 0/${imageFiles.length}...`);
    try {
      const uploaded = await uploadCompressedImages(imageFiles, (done, total) => {
        setUploadProgressText(`กำลังบีบอัดและอัปโหลด ${done}/${total}...`);
      });
      if (uploaded.length === 0) {
        throw new Error("ไม่พบไฟล์รูปภาพที่อัปโหลดสำเร็จ");
      }
      const current = getBuildingImages(building);
      const merged = Array.from(new Set([...current, ...uploaded]));
      await persistBuildingImages(building, merged, merged[0] || "");
      setActivePhotoIndex(merged.length - 1);
      showToast(
        "success",
        `เพิ่มรูปภาพ ${uploaded.length} รูปแล้ว · บันทึกอัตโนมัติ`
      );
    } catch (err) {
      showToast("error", extractApiError(err, "อัปโหลดรูปภาพไม่สำเร็จ"));
    } finally {
      setUploadProgressText(null);
    }
  };

  const handleSetCoverPhoto = async (building: MapNode, url: string) => {
    const current = getBuildingImages(building);
    const reordered = [url, ...current.filter((u) => u !== url)];
    try {
      await persistBuildingImages(building, reordered, url);
      setActivePhotoIndex(0);
      showToast("success", "ตั้งเป็นรูปปกอาคารเรียบร้อยแล้ว");
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถตั้งรูปปกได้"));
    }
  };

  const handleRemovePhoto = async (building: MapNode, url: string) => {
    await confirm({
      variant: "danger",
      title: "ยืนยันการลบรูปภาพอาคาร",
      description: `ต้องการลบรูปภาพนี้ออกจาก "${building.name}" ใช่หรือไม่?`,
      confirmLabel: "ลบรูปภาพ",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        const current = getBuildingImages(building);
        const next = current.filter((u) => u !== url);
        try {
          await persistBuildingImages(building, next, next[0] ?? "");
          showToast("success", "ลบรูปภาพเรียบร้อยแล้ว");
        } catch (err) {
          showToast("error", extractApiError(err, "ไม่สามารถลบรูปภาพได้"));
          throw err;
        }
      },
    });
  };

  const handleAddFloorCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBuilding) return;
    const raw = newFloorDraft.trim();
    if (!raw) return;
    const label = normalizeFloorName(raw);
    setCustomEmptyFloors((prev) => {
      const existing = prev[selectedBuilding.id] ?? [];
      if (existing.includes(label)) return prev;
      return { ...prev, [selectedBuilding.id]: [...existing, label] };
    });
    setNewFloorDraft("");
    setAddingFloorOpen(false);
  };

  const openEditBuildingModal = (b?: MapNode) => {
    if (b) {
      const imgs = getBuildingImages(b);
      const resolvedModalStatus = resolveBuildingStatus(
        b.service_status,
        b.status_color
      );
      setBuildingModal({
        id: b.id,
        name: b.name || "",
        badge_label: b.badge_label || "",
        floor_range: b.floor_range || "",
        service_status: resolvedModalStatus.label,
        status_color: resolvedModalStatus.colorHex,
        category_id: b.category_id ?? null,
        keywords: b.keywords || "",
        indoor_guide: b.indoor_guide || "",
        image_url: imgs[0] || "",
        image_urls: imgs,
        lat: b.lat,
        lng: b.lng,
        floor_departments: (deptsByNodeId.get(b.id) ?? []).map((dept) => ({
          id: dept.id,
          name: dept.name || "",
          floor: normalizeFloorName(dept.floor),
          schedule: parseOperatingSchedule(dept.operating_hours || ""),
          phone: dept.phone || "",
          keywords: dept.keywords || "",
          category_id: dept.category_id ?? null,
        })),
        departments_to_delete: [],
      });
    } else {
      setBuildingModal({
        id: null,
        name: "",
        badge_label: "",
        floor_range: "",
        service_status: BUILDING_STATUS_PRESETS[0].label,
        status_color: "#10b981",
        category_id:
          selectedCatId !== "all" ? selectedCatId : categories[0]?.id ?? null,
        keywords: "",
        indoor_guide: "",
        image_url: "",
        image_urls: [],
        lat: HOSPITAL_CENTER[0],
        lng: HOSPITAL_CENTER[1],
        floor_departments: [],
        departments_to_delete: [],
      });
    }
  };

  const handleSaveBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buildingModal || !buildingModal.name.trim()) {
      showToast("error", "กรุณากรอกชื่ออาคาร");
      return;
    }
    const invalidSchedule = buildingModal.floor_departments
      .filter((department) => department.name.trim())
      .map((department) => getOperatingScheduleError(department.schedule))
      .find(Boolean);
    if (invalidSchedule) {
      showToast("error", invalidSchedule);
      return;
    }
    setIsSaving(true);
    try {
      const payload = {
        name: buildingModal.name.trim(),
        is_building: true,
        badge_label: buildingModal.badge_label.trim(),
        floor_range: buildingModal.floor_range.trim(),
        service_status: normalizeServiceStatusForApi(
          buildingModal.service_status
        ),
        status_color: normalizeStatusHexColor(buildingModal.status_color),
        category_id: buildingModal.category_id,
        clear_category: buildingModal.category_id === null,
        keywords: buildingModal.keywords.trim(),
        indoor_guide: buildingModal.indoor_guide.trim(),
        image_url: buildingModal.image_urls[0] || buildingModal.image_url.trim(),
        image_urls: buildingModal.image_urls,
        lat: Number(buildingModal.lat),
        lng: Number(buildingModal.lng),
      };
      let buildingId = buildingModal.id;
      if (buildingId) {
        await api.put(`/api/admin/nodes/${buildingId}`, payload);
      } else {
        const res = await api.post<MapNode>("/api/admin/nodes", payload);
        if (res.data?.id) {
          buildingId = res.data.id;
          setBuildingModal((current) =>
            current ? { ...current, id: res.data.id } : current
          );
          setSelectedBuildingId(buildingId);
          setMobileDetailOpen(true);
        } else {
          throw new Error("ไม่พบรหัสอาคารหลังจากสร้างอาคาร");
        }
      }

      if (!buildingId) {
        throw new Error("ไม่สามารถระบุอาคารเพื่อบันทึกข้อมูลห้อง/แผนกได้");
      }

      const savedFloorDepartments = [...buildingModal.floor_departments];
      for (let index = 0; index < savedFloorDepartments.length; index += 1) {
        const department = savedFloorDepartments[index];
        if (!department.name.trim()) continue;
        const departmentPayload = {
          node_id: buildingId,
          name: department.name.trim(),
          floor: normalizeFloorName(department.floor),
          operating_hours: formatOperatingSchedule(department.schedule),
          phone: department.phone.trim(),
          keywords: department.keywords.trim(),
          category_id: department.category_id,
          clear_category: department.category_id === null,
        };
        if (department.id) {
          await api.put(
            `/api/admin/departments/${department.id}`,
            departmentPayload
          );
        } else {
          const res = await api.post<Department>(
            "/api/admin/departments",
            departmentPayload
          );
          savedFloorDepartments[index] = {
            ...department,
            id: res.data.id,
          };
          setBuildingModal((current) =>
            current
              ? { ...current, floor_departments: savedFloorDepartments }
              : current
          );
        }
      }

      for (const departmentId of buildingModal.departments_to_delete) {
        await api.delete(`/api/admin/departments/${departmentId}`);
        setBuildingModal((current) =>
          current
            ? {
              ...current,
              departments_to_delete:
                current.departments_to_delete.filter(
                  (id) => id !== departmentId
                ),
            }
            : current
        );
      }

      showToast(
        "success",
        buildingModal.id
          ? "บันทึกข้อมูลอาคารเรียบร้อยแล้ว"
          : "เพิ่มอาคารใหม่เรียบร้อยแล้ว"
      );
      setBuildingModal(null);
      await loadAll();
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถบันทึกข้อมูลอาคารได้"));
    } finally {
      setIsSaving(false);
    }
  };

  const updateBuildingDepartment = (
    index: number,
    updates: Partial<BuildingDepartmentForm>
  ) => {
    if (!buildingModal) return;
    setBuildingModal({
      ...buildingModal,
      floor_departments: buildingModal.floor_departments.map(
        (department, departmentIndex) =>
          departmentIndex === index
            ? { ...department, ...updates }
            : department
      ),
    });
  };

  const addBuildingDepartment = (floor: string) => {
    if (!buildingModal) return;
    setBuildingModal({
      ...buildingModal,
      floor_departments: [
        ...buildingModal.floor_departments,
        {
          id: null,
          name: "",
          floor,
          schedule: parseOperatingSchedule(""),
          phone: "",
          keywords: "",
          category_id: null,
        },
      ],
    });
  };

  const removeBuildingDepartment = (index: number) => {
    if (!buildingModal) return;
    const department = buildingModal.floor_departments[index];
    setBuildingModal({
      ...buildingModal,
      floor_departments: buildingModal.floor_departments.filter(
        (_, departmentIndex) => departmentIndex !== index
      ),
      departments_to_delete: department?.id
        ? [...buildingModal.departments_to_delete, department.id]
        : buildingModal.departments_to_delete,
    });
  };

  const handleQuickStatusChange = async (
    building: MapNode,
    nextStatus: string
  ) => {
    const normalizedNext = normalizeServiceStatusForApi(nextStatus);
    if (normalizeServiceStatusForApi(building.service_status) === normalizedNext)
      return;
    setUpdatingStatusId(building.id);
    try {
      const imgs = getBuildingImages(building);
      await api.put(`/api/admin/nodes/${building.id}`, {
        name: building.name,
        is_building: true,
        service_status: normalizedNext,
        keywords: building.keywords || "",
        indoor_guide: building.indoor_guide || "",
        image_url: imgs[0] || "",
        image_urls: imgs,
        lat: building.lat,
        lng: building.lng,
      });
      setNodes((prev) =>
        prev.map((n) =>
          n.id === building.id ? { ...n, service_status: normalizedNext } : n
        )
      );
      showToast(
        "success",
        `เปลี่ยนสถานะเป็น "${getServiceStatusMeta(normalizedNext).label}" แล้ว`
      );
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถเปลี่ยนสถานะบริการได้"));
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catModal || !catModal.name.trim()) {
      showToast("error", "กรุณากรอกชื่อหมวดหมู่");
      return;
    }
    const slug =
      catModal.slug.trim().toLowerCase() || `cat_${Date.now().toString(36)}`;
    setIsSaving(true);
    try {
      const payload = {
        name: catModal.name.trim(),
        slug,
        color_hex: catModal.color_hex || "#0F766E",
        badge_bg: catModal.badge_bg || "#CCFBF1",
        sort_order: Number(catModal.sort_order) || 0,
        show_in_legend: catModal.show_in_legend,
      };
      if (catModal.id) {
        await api.put(`/api/admin/categories/${catModal.id}`, payload);
        showToast("success", "บันทึกหมวดหมู่เรียบร้อยแล้ว");
      } else {
        await api.post("/api/admin/categories", payload);
        showToast("success", "เพิ่มหมวดหมู่ใหม่เรียบร้อยแล้ว");
      }
      setCatModal(null);
      await loadAll();
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถบันทึกหมวดหมู่ได้"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptModal || !deptModal.name.trim() || !deptModal.node_id) {
      showToast("error", "กรุณากรอกชื่อห้อง/แผนกให้ครบถ้วน");
      return;
    }
    const scheduleError = getOperatingScheduleError(deptModal.schedule);
    if (scheduleError) {
      showToast("error", scheduleError);
      return;
    }
    setIsSaving(true);
    try {
      const isEditing = deptModal.id !== null;
      const payload = {
        node_id: Number(deptModal.node_id),
        category_id: deptModal.category_id,
        clear_category: deptModal.category_id === null,
        name: deptModal.name.trim(),
        floor: normalizeFloorName(deptModal.floor),
        operating_hours: formatOperatingSchedule(deptModal.schedule),
        phone: deptModal.phone.trim(),
        keywords: deptModal.keywords.trim(),
      };
      const response = isEditing
        ? await api.put<Department>(
          `/api/admin/departments/${deptModal.id}`,
          payload
        )
        : await api.post<Department>("/api/admin/departments", payload);
      if (!response.data?.id) {
        throw new Error("ไม่พบข้อมูลห้อง/แผนกหลังจากบันทึก");
      }
      setDepartments((current) => [
        ...current.filter((department) => department.id !== response.data.id),
        response.data,
      ]);
      showToast(
        "success",
        isEditing
          ? "อัปเดตข้อมูลห้อง/แผนกเรียบร้อยแล้ว"
          : "เพิ่มห้อง/แผนกเรียบร้อยแล้ว"
      );
      setDeptModal(null);
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถบันทึกห้อง/แผนกได้"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveServicePoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spModal || !spModal.name.trim()) {
      showToast("error", "กรุณากรอกชื่อจุดบริการ");
      return;
    }
    setIsSaving(true);
    try {
      const payload = {
        node_id: spModal.node_id,
        type: spModal.type || "general",
        name: spModal.name.trim(),
        description: spModal.description.trim(),
        phone: spModal.phone.trim(),
        is_active: spModal.is_active,
      };
      if (spModal.id) {
        await api.put(`/api/admin/service-points/${spModal.id}`, payload);
        showToast("success", "อัปเดตจุดบริการเรียบร้อยแล้ว");
      } else {
        await api.post("/api/admin/service-points", payload);
        showToast("success", "เพิ่มจุดบริการใหม่เรียบร้อยแล้ว");
      }
      setSpModal(null);
      await loadAll();
    } catch (err) {
      showToast("error", extractApiError(err, "ไม่สามารถบันทึกจุดบริการได้"));
    } finally {
      setIsSaving(false);
    }
  };

  // Capture initial modal JSON snapshot when opened (null -> object) for dirty-form tracking
  useEffect(() => {
    if (buildingModal && buildingInitRef.current === null) {
      buildingInitRef.current = JSON.stringify(buildingModal);
    } else if (!buildingModal) {
      buildingInitRef.current = null;
    }
  }, [buildingModal]);

  useEffect(() => {
    if (catModal && catInitRef.current === null) {
      catInitRef.current = JSON.stringify(catModal);
    } else if (!catModal) {
      catInitRef.current = null;
    }
  }, [catModal]);

  useEffect(() => {
    if (deptModal && deptInitRef.current === null) {
      deptInitRef.current = JSON.stringify(deptModal);
    } else if (!deptModal) {
      deptInitRef.current = null;
    }
  }, [deptModal]);

  useEffect(() => {
    if (spModal && spInitRef.current === null) {
      spInitRef.current = JSON.stringify(spModal);
    } else if (!spModal) {
      spInitRef.current = null;
    }
  }, [spModal]);

  const isBuildingModalDirty = Boolean(
    buildingModal &&
    buildingInitRef.current !== null &&
    JSON.stringify(buildingModal) !== buildingInitRef.current
  );
  const isCatModalDirty = Boolean(
    catModal &&
    catInitRef.current !== null &&
    JSON.stringify(catModal) !== catInitRef.current
  );
  const isDeptModalDirty = Boolean(
    deptModal &&
    deptInitRef.current !== null &&
    JSON.stringify(deptModal) !== deptInitRef.current
  );
  const isSpModalDirty = Boolean(
    spModal &&
    spInitRef.current !== null &&
    JSON.stringify(spModal) !== spInitRef.current
  );

  const unsavedFormDetails = [
    isBuildingModalDirty &&
    `อาคาร${buildingModal?.id ? "ที่กำลังแก้ไข" : "ใหม่"}: ${buildingModal?.name.trim() || "ยังไม่ระบุชื่อ"}`,
    isCatModalDirty &&
    `หมวดหมู่${catModal?.id ? "ที่กำลังแก้ไข" : "ใหม่"}: ${catModal?.name.trim() || "ยังไม่ระบุชื่อ"}`,
    isDeptModalDirty &&
    `แผนก${deptModal?.id ? "ที่กำลังแก้ไข" : "ใหม่"}: ${deptModal?.name.trim() || "ยังไม่ระบุชื่อ"} (${deptModal?.floor || "ไม่ระบุชั้น"})`,
    isSpModalDirty &&
    `จุดบริการ${spModal?.id ? "ที่กำลังแก้ไข" : "ใหม่"}: ${spModal?.name.trim() || "ยังไม่ระบุชื่อ"}`,
  ]
    .filter((detail): detail is string => Boolean(detail))
    .join("\n");

  useUnsavedGuard("admin-workspace-form", {
    isDirty:
      isBuildingModalDirty ||
      isCatModalDirty ||
      isDeptModalDirty ||
      isSpModalDirty,
    title: "รายการที่ยังไม่ได้บันทึก",
    description: unsavedFormDetails,
    confirmLabel: "ออกโดยไม่บันทึก",
    cancelLabel: "อยู่ต่อเพื่อบันทึก",
  });

  const handleSwitchWorkspaceMode = useCallback(
    async (nextMode: WorkspaceMode) => {
      if (nextMode === mode) {
        setEditorOpen(false);
        return;
      }
      const canLeave = await confirmLeaveIfDirty();
      if (!canLeave) return;
      setMode(nextMode);
      setEditorOpen(false);
    },
    [mode, confirmLeaveIfDirty]
  );

  const handleCloseBuildingModal = async () => {
    if (isBuildingModalDirty) {
      const ok = await confirm({
        variant: "warning",
        title: "ยังไม่ได้บันทึกข้อมูลอาคาร",
        description:
          "มีการแก้ไขข้อมูลหรือรูปภาพอาคารค้างอยู่ ต้องการปิดหน้าต่างโดยไม่บันทึกใช่หรือไม่?",
        confirmLabel: "ปิดโดยไม่บันทึก",
        cancelLabel: "แก้ไขต่อ",
      });
      if (!ok) return;
    }
    setBuildingModal(null);
  };

  const handleCloseCatModal = async () => {
    if (isCatModalDirty) {
      const ok = await confirm({
        variant: "warning",
        title: "ยังไม่ได้บันทึกหมวดหมู่",
        description: "ต้องการปิดหน้าต่างโดยไม่บันทึกการแก้ไขหมวดหมู่ใช่หรือไม่?",
        confirmLabel: "ปิดโดยไม่บันทึก",
        cancelLabel: "แก้ไขต่อ",
      });
      if (!ok) return;
    }
    setCatModal(null);
  };

  const handleCloseDeptModal = async () => {
    if (isDeptModalDirty) {
      const ok = await confirm({
        variant: "warning",
        title: "ยังไม่ได้บันทึกข้อมูลแผนก/ห้อง",
        description: "ต้องการปิดหน้าต่างโดยไม่บันทึกการแก้ไขแผนกใช่หรือไม่?",
        confirmLabel: "ปิดโดยไม่บันทึก",
        cancelLabel: "แก้ไขต่อ",
      });
      if (!ok) return;
    }
    setDeptModal(null);
  };

  const handleCloseSpModal = async () => {
    if (isSpModalDirty) {
      const ok = await confirm({
        variant: "warning",
        title: "ยังไม่ได้บันทึกจุดบริการ",
        description: "ต้องการปิดหน้าต่างโดยไม่บันทึกการแก้ไขจุดบริการใช่หรือไม่?",
        confirmLabel: "ปิดโดยไม่บันทึก",
        cancelLabel: "แก้ไขต่อ",
      });
      if (!ok) return;
    }
    setSpModal(null);
  };

  const requestDeleteTarget = async (target: {
    kind: "building" | "category" | "department" | "service_point";
    id: number;
    label: string;
  }) => {
    const kindText =
      target.kind === "building"
        ? "อาคาร"
        : target.kind === "category"
          ? "หมวดหมู่"
          : target.kind === "department"
            ? "ห้อง/แผนก"
            : "จุดบริการ";
    await confirm({
      variant: "danger",
      title: `ยืนยันการลบ${kindText}`,
      description: `ต้องการลบ${kindText} "${target.label}" ออกจากระบบใช่หรือไม่? (สามารถย้อนกลับได้ในหน้าประวัติการแก้ไข)`,
      confirmLabel: "ยืนยันการลบ",
      cancelLabel: "ยกเลิก",
      onConfirm: async () => {
        try {
          if (target.kind === "building") {
            await api.delete(`/api/admin/nodes/${target.id}`);
            if (selectedBuildingId === target.id) {
              setSelectedBuildingId(null);
              setMobileDetailOpen(false);
              setEditorOpen(false);
            }
          } else if (target.kind === "category") {
            await api.delete(`/api/admin/categories/${target.id}`);
            if (selectedCatId === target.id) setSelectedCatId("all");
          } else if (target.kind === "department") {
            await api.delete(`/api/admin/departments/${target.id}`);
          } else if (target.kind === "service_point") {
            await api.delete(`/api/admin/service-points/${target.id}`);
          }
          showToast("success", `ลบ "${target.label}" เรียบร้อยแล้ว`);
          await loadAll();
        } catch (err) {
          showToast("error", extractApiError(err, "ไม่สามารถลบรายการได้"));
          throw err;
        }
      },
    });
  };

  const selectedCatObj =
    selectedCatId !== "all" ? categoryById.get(selectedCatId) ?? null : null;

  const selectedBuildingDeptsCount = selectedBuilding
    ? (deptsByNodeId.get(selectedBuilding.id) ?? []).length
    : 0;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50/70 pb-24 md:pb-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        {/* Clean Enterprise Page Header & Underline Tabs (hidden while inside Full-Page Building Editor) */}
        {!(mode === "buildings" && editorOpen) && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0 space-y-1">
                <h1 className="font-heading text-xl font-semibold tracking-tight text-slate-900 truncate">
                  ข้อมูลตึก & แผนก
                </h1>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {liveMapVersion && (
                    <span
                      title={`กำลังจัดการข้อมูลอาคารบนเวอร์ชันใช้งานจริง #${liveMapVersion.id}`}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium max-w-full"
                    >
                      <Globe className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                      <span className="truncate max-w-[260px] sm:max-w-[360px]">
                        LIVE: {liveMapVersion.name}
                      </span>
                    </span>
                  )}
                  {buildingCounts.inactive > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-medium tabular-nums">
                      <Power className="w-3 h-3 shrink-0" />
                      <span>
                        เปิดใช้งาน {buildingCounts.active} · ปิดชั่วคราว{" "}
                        {buildingCounts.inactive}
                      </span>
                    </span>
                  )}
                  {divergedDraftVersions.length > 0 && (
                    <Link
                      href="/admin/map"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 font-medium transition-colors"
                    >
                      <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" />
                      <span>
                        มี {divergedDraftVersions.length} ฉบับร่างที่จำนวนตึกยังไม่ซิงค์ (เปิดใน 3D Studio เพื่อซิงค์)
                      </span>
                    </Link>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={loadAll}
                  disabled={isLoading}
                  title="รีเฟรชข้อมูล"
                  aria-label="รีเฟรชข้อมูล"
                  className="h-9 w-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`}
                  />
                </button>

                {mode === "buildings" && (
                  <button
                    type="button"
                    onClick={() => openFullPageEditor(null)}
                    className="h-9 px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>เพิ่มตึกใหม่</span>
                  </button>
                )}
              </div>
            </div>

            {/* Crisp Underline Tabs */}
            <div className="border-b border-slate-200">
              <div
                role="tablist"
                aria-label="หมวดหมู่การจัดการข้อมูล"
                className="flex flex-nowrap items-center gap-4 sm:gap-6 overflow-x-auto overflow-y-hidden touch-pan-x overscroll-x-contain overscroll-y-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "buildings"}
                  onClick={() => void handleSwitchWorkspaceMode("buildings")}
                  className={`shrink-0 whitespace-nowrap py-2.5 text-sm inline-flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${mode === "buildings"
                    ? "border-teal-700 text-slate-900 font-semibold"
                    : "border-transparent text-slate-500 hover:text-slate-800 font-medium"
                    }`}
                >
                  <Building2 className="w-4 h-4 shrink-0" />
                  <span>รายชื่อตึก</span>
                  <span className="text-xs text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md tabular-nums font-medium">
                    {buildings.length}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "service_points"}
                  onClick={() =>
                    void handleSwitchWorkspaceMode("service_points")
                  }
                  className={`shrink-0 whitespace-nowrap py-2.5 text-sm inline-flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${mode === "service_points"
                    ? "border-teal-700 text-slate-900 font-semibold"
                    : "border-transparent text-slate-500 hover:text-slate-800 font-medium"
                    }`}
                >
                  <Headphones className="w-4 h-4 shrink-0" />
                  <span>จุดบริการ</span>
                  <span className="text-xs text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md tabular-nums font-medium">
                    {servicePoints.length}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "quick_menus"}
                  onClick={() => void handleSwitchWorkspaceMode("quick_menus")}
                  className={`shrink-0 whitespace-nowrap py-2.5 text-sm inline-flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${mode === "quick_menus"
                    ? "border-teal-700 text-slate-900 font-semibold"
                    : "border-transparent text-slate-500 hover:text-slate-800 font-medium"
                    }`}
                >
                  <LayoutGrid className="w-4 h-4 shrink-0" />
                  <span>ปุ่มเมนูลัด</span>
                  <span className="text-xs text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md tabular-nums font-medium">
                    {quickMenus.length}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "map_legend"}
                  onClick={() => void handleSwitchWorkspaceMode("map_legend")}
                  className={`shrink-0 whitespace-nowrap py-2.5 text-sm inline-flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${mode === "map_legend"
                    ? "border-teal-700 text-slate-900 font-semibold"
                    : "border-transparent text-slate-500 hover:text-slate-800 font-medium"
                    }`}
                >
                  <Palette className="w-4 h-4 shrink-0" />
                  <span>คำอธิบายสี</span>
                  <span className="text-xs text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md tabular-nums font-medium">
                    {mapLegendItems.filter((item) => item.is_visible).length}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== VIEW 1: FULL-WIDTH BUILDINGS DIRECTORY ==================== */}
        {mode === "buildings" && !editorOpen && (
          <>
            {/* Decluttered 2-Row Search, Utility & Category Filter Bar */}
            <section className="rounded-xl bg-white border border-slate-200/80 p-3 space-y-2.5">
              {/* Row 1: Search + Incomplete Toggle + Category Manager + View Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <div
                    ref={searchWrapperRef}
                    className="relative flex-1 min-w-[200px] max-w-md"
                    onBlur={(event) => {
                      if (
                        !(event.relatedTarget instanceof Node) ||
                        !event.currentTarget.contains(event.relatedTarget)
                      ) {
                        setSearchSuggestionsOpen(false);
                        setHighlightedSearchSuggestion(-1);
                      }
                    }}
                  >
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchText}
                      onFocus={() => setSearchSuggestionsOpen(true)}
                      onChange={(e) => {
                        setSearchText(e.target.value);
                        setSearchSuggestionsOpen(true);
                        setHighlightedSearchSuggestion(-1);
                      }}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="ค้นหาชื่อตึก, ห้อง หรือแผนก..."
                      role="combobox"
                      aria-label="ค้นหาชื่อตึก ห้อง หรือแผนก"
                      aria-expanded={searchSuggestionsOpen && qLower.length > 0}
                      aria-controls="admin-building-search-suggestions"
                      aria-haspopup="listbox"
                      aria-autocomplete="list"
                      autoComplete="off"
                      className="w-full h-9 pl-9 pr-8 rounded-lg bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/10 transition-all"
                    />
                    {searchText && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchText("");
                          setSearchSuggestionsOpen(false);
                          setHighlightedSearchSuggestion(-1);
                        }}
                        aria-label="ล้างคำค้นหา"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {searchSuggestionsOpen && qLower && (
                      <div
                        id="admin-building-search-suggestions"
                        role="listbox"
                        className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-xl bg-white border border-slate-200 shadow-lg overflow-hidden"
                      >
                        {searchSuggestions.length > 0 ? (
                          <ul className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                            {searchSuggestions.map((suggestion, index) => (
                              <li
                                key={suggestion.id}
                                role="option"
                                aria-selected={
                                  highlightedSearchSuggestion === index
                                }
                              >
                                <button
                                  type="button"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => selectSearchSuggestion(index)}
                                  className={`w-full px-3 py-2 text-left flex items-center gap-2.5 transition-colors cursor-pointer ${highlightedSearchSuggestion === index
                                    ? "bg-slate-100"
                                    : "hover:bg-slate-50"
                                    }`}
                                >
                                  {suggestion.isDepartment ? (
                                    <Stethoscope className="w-4 h-4 shrink-0 text-slate-400" />
                                  ) : (
                                    <Building2 className="w-4 h-4 shrink-0 text-slate-400" />
                                  )}
                                  <span className="min-w-0 flex-1">
                                    <span className="block text-sm font-medium text-slate-900 truncate">
                                      {suggestion.text}
                                    </span>
                                    <span className="block text-xs text-slate-500 truncate">
                                      {suggestion.detail}
                                    </span>
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="px-3.5 py-3 text-xs text-slate-500">
                            ไม่พบอาคารหรือห้อง/แผนกที่ตรงกับคำค้นหา
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Subtle Incomplete Records Toggle */}
                  <button
                    type="button"
                    onClick={() => setOnlyIncomplete((v) => !v)}
                    aria-pressed={onlyIncomplete}
                    className={`h-9 px-3 rounded-lg text-xs font-medium border inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${onlyIncomplete
                      ? "bg-amber-50 border-amber-300 text-amber-900"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                    <span className="tabular-nums">
                      ยังไม่ครบ ({incompleteCount})
                    </span>
                  </button>

                  {/* Consolidated Category Management Popover */}
                  <div ref={categoryMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setCategoryMenuOpen((v) => !v)}
                      aria-expanded={categoryMenuOpen}
                      className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${categoryMenuOpen
                        ? "bg-slate-100 border-slate-300 text-slate-900"
                        : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                        }`}
                    >
                      <FolderCog className="w-3.5 h-3.5 text-slate-500" />
                      <span>จัดการหมวดหมู่อาคาร</span>
                    </button>

                    {categoryMenuOpen && (
                      <div className="absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+6px)] z-50 w-72 rounded-xl bg-white border border-slate-200 shadow-lg p-1.5 space-y-1">
                        <p className="px-2.5 pt-1 pb-1.5 text-[11px] text-slate-500 leading-relaxed border-b border-slate-100">
                          หมวดหมู่หลักสำหรับจัดกลุ่มอาคารในตารางและสีบนแผนที่ (แยกจากแท็บ &ldquo;ปุ่มเมนูลัด&rdquo;)
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setCategoryMenuOpen(false);
                            setCatModal({
                              id: null,
                              name: "",
                              slug: "",
                              color_hex: "#0F766E",
                              badge_bg: "#CCFBF1",
                              sort_order: categories.length + 1,
                              show_in_legend: true,
                            });
                          }}
                          className="w-full h-8 px-2.5 rounded-lg text-xs font-medium text-teal-700 hover:bg-teal-50/80 flex items-center gap-2 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>เพิ่มหมวดหมู่ใหม่</span>
                        </button>

                        {selectedCatObj && (
                          <div className="pt-1 mt-1 border-t border-slate-100 space-y-0.5">
                            <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              หมวดหมู่ที่เลือกอยู่
                            </p>
                            <div className="flex items-center gap-1 px-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setCategoryMenuOpen(false);
                                  setCatModal({
                                    id: selectedCatObj.id,
                                    name: selectedCatObj.name,
                                    slug: selectedCatObj.slug,
                                    color_hex: selectedCatObj.color_hex,
                                    badge_bg: selectedCatObj.badge_bg,
                                    sort_order: selectedCatObj.sort_order,
                                    show_in_legend: selectedCatObj.show_in_legend,
                                  });
                                }}
                                className="flex-1 h-8 px-2 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5 text-slate-500" />
                                <span className="truncate">
                                  แก้ไข &ldquo;{selectedCatObj.name}&rdquo;
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCategoryMenuOpen(false);
                                  requestDeleteTarget({
                                    kind: "category",
                                    id: selectedCatObj.id,
                                    label: selectedCatObj.name,
                                  });
                                }}
                                title="ลบหมวดหมู่นี้"
                                className="h-8 w-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center shrink-0 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}

                        {categories.length > 0 && (
                          <div className="pt-1 mt-1 border-t border-slate-100">
                            <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              หมวดหมู่ทั้งหมด ({categories.length})
                            </p>
                            <div className="max-h-52 overflow-y-auto space-y-0.5">
                              {categories.map((cat) => (
                                <div
                                  key={cat.id}
                                  className="px-2 py-1.5 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-2"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: cat.color_hex }}
                                    />
                                    <span className="text-xs text-slate-700 truncate">
                                      {cat.name}
                                    </span>
                                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                      {countByCatId.get(cat.id) ?? 0}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCategoryMenuOpen(false);
                                        setCatModal({
                                          id: cat.id,
                                          name: cat.name,
                                          slug: cat.slug,
                                          color_hex: cat.color_hex,
                                          badge_bg: cat.badge_bg,
                                          sort_order: cat.sort_order,
                                          show_in_legend: cat.show_in_legend,
                                        });
                                      }}
                                      aria-label={`แก้ไขหมวดหมู่ ${cat.name}`}
                                      className="w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 flex items-center justify-center cursor-pointer"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCategoryMenuOpen(false);
                                        requestDeleteTarget({
                                          kind: "category",
                                          id: cat.id,
                                          label: cat.name,
                                        });
                                      }}
                                      aria-label={`ลบหมวดหมู่ ${cat.name}`}
                                      className="w-6 h-6 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Segmented View Switcher (Table vs Grid on Desktop) */}
                <div
                  role="group"
                  aria-label="รูปแบบการแสดงผล"
                  className="hidden md:inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setViewMode("table")}
                    title="มุมมองตาราง"
                    aria-label="มุมมองตาราง"
                    aria-pressed={viewMode === "table"}
                    className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer ${viewMode === "table"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-500 hover:text-slate-800"
                      }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>ตาราง</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    title="มุมมองการ์ด"
                    aria-label="มุมมองการ์ด"
                    aria-pressed={viewMode === "grid"}
                    className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer ${viewMode === "grid"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-500 hover:text-slate-800"
                      }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>การ์ด</span>
                  </button>
                </div>
              </div>

              {/* Row 2: Subtle Flat Category Filter Bar */}
              <div className="pt-2 border-t border-slate-100">
                <div className="flex flex-nowrap items-center gap-1 overflow-x-auto overflow-y-hidden touch-pan-x overscroll-x-contain overscroll-y-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <button
                    type="button"
                    onClick={() => setSelectedCatId("all")}
                    className={`shrink-0 whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer tabular-nums ${selectedCatId === "all"
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      }`}
                  >
                    ทั้งหมด ({buildings.length})
                  </button>
                  {categories.map((cat) => {
                    const isActive = selectedCatId === cat.id;
                    const cnt = countByCatId.get(cat.id) ?? 0;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCatId(cat.id)}
                        className={`shrink-0 whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer tabular-nums ${isActive
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          }`}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: isActive ? "#FFFFFF" : cat.color_hex,
                          }}
                        />
                        <span>
                          {cat.name} ({cnt})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Enterprise Data Table (Default Desktop) + Compact Card View (Grid Toggle / Mobile) */}
            {isLoading ? (
              <div className="rounded-xl bg-white border border-slate-200/80 p-16 flex flex-col items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
                <span className="text-sm font-medium">
                  กำลังโหลดข้อมูลอาคารและห้อง/แผนก...
                </span>
              </div>
            ) : filteredBuildings.length === 0 ? (
              <div className="rounded-xl bg-white border border-slate-200/80 p-12 text-center space-y-3">
                <Building2 className="w-9 h-9 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  ไม่พบอาคารที่ตรงกับเงื่อนไข
                </p>
                <button
                  type="button"
                  onClick={() => openFullPageEditor(null)}
                  className="h-9 px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>เพิ่มตึกใหม่</span>
                </button>
              </div>
            ) : (
              <>
                {/* Desktop Enterprise Data Table */}
                {viewMode === "table" && (
                  <div className="hidden md:block rounded-xl bg-white border border-slate-200/80 overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50/80 border-b border-slate-200/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            <th className="py-2.5 pl-4 pr-3">อาคาร</th>
                            <th className="py-2.5 px-3">หมวดหมู่</th>
                            <th className="py-2.5 px-3">โครงสร้าง</th>
                            <th className="py-2.5 px-3">ความพร้อม</th>
                            <th className="py-2.5 pl-3 pr-4 text-right">
                              จัดการ
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredBuildings.map((b) => {
                            const statusMeta = getServiceStatusMeta(
                              b.service_status,
                              b.status_color
                            );
                            const cat = b.category_id
                              ? categoryById.get(b.category_id)
                              : null;
                            const bImgs = getBuildingImages(b);
                            const bDepts = deptsByNodeId.get(b.id) ?? [];
                            const isPlaced3D = placed3DNodeIds.has(b.id);

                            return (
                              <tr
                                key={b.id}
                                onClick={() => openFullPageEditor(b)}
                                className="hover:bg-slate-50/80 transition-colors cursor-pointer group"
                              >
                                {/* 1. Building */}
                                <td className="py-3 pl-4 pr-3">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200/80 overflow-hidden shrink-0 flex items-center justify-center">
                                      {bImgs[0] ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img
                                          src={bImgs[0]}
                                          alt={b.name}
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <Building2 className="w-4 h-4 text-slate-400" />
                                      )}
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-sm font-semibold text-slate-900 group-hover:text-teal-800 truncate max-w-[280px] lg:max-w-[360px] transition-colors">
                                        {b.name || `อาคาร #${b.id}`}
                                      </p>
                                    </div>
                                  </div>
                                </td>

                                {/* 2. Category */}
                                <td className="py-3 px-3 whitespace-nowrap">
                                  {cat ? (
                                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                                      <span
                                        className="w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{
                                          backgroundColor: cat.color_hex,
                                        }}
                                      />
                                      <span>{cat.name}</span>
                                    </span>
                                  ) : (
                                    <span className="text-xs text-slate-400">
                                      ไม่ระบุ
                                    </span>
                                  )}
                                </td>

                                {/* 3. Structure */}
                                <td className="py-3 px-3 whitespace-nowrap">
                                  <span className="text-xs text-slate-600 tabular-nums">
                                    {b.floor_range
                                      ? `ชั้น ${b.floor_range} · ${bDepts.length} แผนก`
                                      : `${bDepts.length} แผนก`}
                                  </span>
                                </td>

                                {/* 4. Readiness / Status */}
                                <td className="py-3 px-3 whitespace-nowrap">
                                  <div className="space-y-0.5">
                                    {b.is_active === false ? (
                                      <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold">
                                        <Power className="w-3 h-3 shrink-0" />
                                        <span>ปิดใช้งานชั่วคราว</span>
                                      </div>
                                    ) : (
                                      <div
                                        className="inline-flex items-center gap-1.5 text-xs text-slate-700 max-w-[180px]"
                                        title={statusMeta.label}
                                      >
                                        <span
                                          className="w-1.5 h-1.5 rounded-full shrink-0"
                                          style={statusMeta.dotStyle}
                                        />
                                        <span className="truncate">{statusMeta.label}</span>
                                      </div>
                                    )}
                                    <div className="flex items-center gap-2 text-[11px] tabular-nums">
                                      <span
                                        className={
                                          isPlaced3D
                                            ? "text-slate-500"
                                            : "text-amber-600 font-medium"
                                        }
                                      >
                                        {isPlaced3D
                                          ? "3D พร้อม"
                                          : "ยังไม่วาง 3D"}
                                      </span>
                                      <span className="text-slate-300">·</span>
                                      <span
                                        className={
                                          bImgs.length > 0
                                            ? "text-slate-500"
                                            : "text-amber-600 font-medium"
                                        }
                                      >
                                        {bImgs.length > 0
                                          ? `${bImgs.length} รูป`
                                          : "ยังไม่มีรูป"}
                                      </span>
                                    </div>
                                  </div>
                                </td>

                                {/* 5. Actions */}
                                <td
                                  className="py-3 pl-3 pr-4 text-right whitespace-nowrap"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <Link
                                      href={`/admin/map?focus_node=${b.id}`}
                                      className="h-8 px-2.5 rounded-lg text-xs font-medium text-slate-600 hover:text-teal-700 hover:bg-slate-100 inline-flex items-center gap-1.5 transition-colors"
                                    >
                                      <Box className="w-3.5 h-3.5" />
                                      <span>ดู 3D</span>
                                    </Link>
                                    <button
                                      type="button"
                                      onClick={() => openFullPageEditor(b)}
                                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5 text-slate-500" />
                                      <span>แก้ไข</span>
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Refined Compact Card View (Grid Toggle on Desktop & Automatic Fallback on Mobile < 768px) */}
                <div
                  className={`${viewMode === "table" ? "grid md:hidden" : "grid"
                    } grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3`}
                >
                  {filteredBuildings.map((b) => {
                    const statusMeta = getServiceStatusMeta(
                      b.service_status,
                      b.status_color
                    );
                    const cat = b.category_id
                      ? categoryById.get(b.category_id)
                      : null;
                    const bImgs = getBuildingImages(b);
                    const bDepts = deptsByNodeId.get(b.id) ?? [];
                    const isPlaced3D = placed3DNodeIds.has(b.id);

                    return (
                      <article
                        key={b.id}
                        onClick={() => openFullPageEditor(b)}
                        className="rounded-xl bg-white border border-slate-200/80 hover:border-slate-300 hover:shadow-xs transition-all p-4 flex flex-col justify-between gap-3 cursor-pointer group"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200/80 overflow-hidden shrink-0 flex items-center justify-center">
                              {bImgs[0] ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={bImgs[0]}
                                  alt={b.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <Building2 className="w-4 h-4 text-slate-400" />
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <h3 className="text-sm font-semibold text-slate-900 group-hover:text-teal-800 leading-snug line-clamp-2 transition-colors">
                                {b.name || `อาคาร #${b.id}`}
                              </h3>
                              {cat && (
                                <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500">
                                  <span className="inline-flex items-center gap-1.5 truncate">
                                    <span
                                      className="w-1.5 h-1.5 rounded-full shrink-0"
                                      style={{ backgroundColor: cat.color_hex }}
                                    />
                                    <span className="truncate">{cat.name}</span>
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Restrained Neutral Metadata Line */}
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 tabular-nums">
                            {b.is_active === false ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold">
                                <Power className="w-3 h-3 shrink-0" />
                                <span>ปิดใช้งานชั่วคราว</span>
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center gap-1.5 text-slate-700 max-w-[180px]"
                                title={statusMeta.label}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={statusMeta.dotStyle}
                                />
                                <span className="truncate">{statusMeta.label}</span>
                              </span>
                            )}
                            <span className="text-slate-300">·</span>
                            <span>
                              {b.floor_range
                                ? `ชั้น ${b.floor_range} · ${bDepts.length} แผนก`
                                : `${bDepts.length} แผนก`}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className={
                                isPlaced3D
                                  ? "text-slate-500"
                                  : "text-amber-600 font-medium"
                              }
                            >
                              {isPlaced3D ? "3D พร้อม" : "ยังไม่วาง 3D"}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className={
                                bImgs.length > 0
                                  ? "text-slate-500"
                                  : "text-amber-600 font-medium"
                              }
                            >
                              {bImgs.length > 0
                                ? `${bImgs.length} รูป`
                                : "ยังไม่มีรูป"}
                            </span>
                          </div>
                        </div>

                        {/* Clean Restrained Action Footer */}
                        <div
                          className="flex items-center justify-end gap-1.5 pt-2.5 border-t border-slate-100"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Link
                            href={`/admin/map?focus_node=${b.id}`}
                            className="h-8 px-2.5 rounded-lg text-xs font-medium text-slate-600 hover:text-teal-700 hover:bg-slate-100 inline-flex items-center gap-1.5 transition-colors"
                          >
                            <Box className="w-3.5 h-3.5" />
                            <span>ดู 3D</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => openFullPageEditor(b)}
                            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 text-slate-500" />
                            <span>แก้ไข</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}

        {/* ==================== VIEW 2: FULL-PAGE BUILDING EDITOR ==================== */}
        {mode === "buildings" && editorOpen && (
          <div className="space-y-5">
            {/* Sticky Top Bar */}
            <div className="sticky top-0 z-30 -mx-1 px-4 py-3 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setEditorOpen(false);
                    setEditorIsNew(false);
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>กลับหน้ารายชื่อตึก</span>
                </button>
                <div className="min-w-0">
                  <h2 className="font-heading text-base sm:text-lg font-bold text-[#0F172A] truncate">
                    {editorIsNew
                      ? "เพิ่มตึกใหม่"
                      : editorDraft.name.trim() ||
                      selectedBuilding?.name ||
                      "แก้ไขข้อมูลตึก"}
                  </h2>
                  {!editorIsNew && selectedBuilding && (
                    <div className="flex items-center gap-2 mt-0.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border inline-flex items-center gap-1 ${placed3DNodeIds.has(selectedBuilding.id)
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-amber-50 text-amber-800 border-amber-200"
                          }`}
                      >
                        <Box className="w-3 h-3" />
                        <span>
                          {placed3DNodeIds.has(selectedBuilding.id)
                            ? "วางบนแผนที่ 3D แล้ว"
                            : "ยังไม่วาง 3D"}
                        </span>
                      </span>
                      <button
                        type="button"
                        disabled={isTogglingBuildingActive}
                        onClick={() =>
                          void handleToggleBuildingActive(
                            selectedBuilding,
                            selectedBuilding.is_active === false
                          )
                        }
                        title="เปิด/ปิดการใช้งานอาคารนี้ชั่วคราว (ซิงค์กับ 3D Studio)"
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 ${
                          selectedBuilding.is_active === false
                            ? "bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200"
                            : "bg-teal-50 text-[#0F766E] border-teal-200 hover:bg-teal-100"
                        }`}
                      >
                        <Power className="w-3 h-3" />
                        <span>
                          {selectedBuilding.is_active === false
                            ? "ปิดใช้งานชั่วคราว (คลิกเพื่อเปิด)"
                            : "เปิดใช้งานอยู่"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!editorIsNew && selectedBuilding && (
                  <>
                    <Link
                      href={`/admin/map?focus_node=${selectedBuilding.id}`}
                      className="min-h-[38px] px-3 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[#0F766E] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Box className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">ดูบนแผนที่ 3D</span>
                    </Link>
                    <button
                      type="button"
                      onClick={async () => {
                        requestDeleteTarget({
                          kind: "building",
                          id: selectedBuilding.id,
                          label: selectedBuilding.name,
                        });
                      }}
                      aria-label="ลบอาคาร"
                      className="min-h-[38px] px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-[#BE123C] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">ลบ</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => handleSaveFullPageEditor()}
                  disabled={isSavingEditor}
                  className="min-h-[38px] px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  {isSavingEditor ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{editorIsNew ? "สร้างตึกใหม่" : "บันทึกข้อมูล"}</span>
                </button>
              </div>
            </div>

            {/* Balanced 2-Column Desktop Editor Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* LEFT COLUMN: Basic Info Form + Service Status + Multi-Photo Gallery */}
              <div className="lg:col-span-5 space-y-5">
                <form
                  onSubmit={handleSaveFullPageEditor}
                  className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs space-y-4"
                >
                  <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                    <Building2 className="w-4 h-4 text-[#0F766E]" />
                    <h3 className="font-heading text-sm font-bold text-[#0F172A]">
                      ข้อมูลอาคาร
                    </h3>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      ชื่ออาคาร <span className="text-[#BE123C]">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={editorDraft.name}
                      onChange={(e) =>
                        setEditorDraft((prev) => ({
                          ...prev,
                          name: e.target.value,
                        }))
                      }
                      placeholder="เช่น อาคารผู้ป่วยนอก"
                      className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/20"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      ชื่อภาษาอังกฤษ
                    </label>
                    <input
                      type="text"
                      value={editorDraft.name_en}
                      onChange={(e) =>
                        setEditorDraft((prev) => ({
                          ...prev,
                          name_en: e.target.value,
                        }))
                      }
                      placeholder="แปลอัตโนมัติถ้าเว้นว่าง"
                      className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/20"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      จำนวนชั้น
                    </label>
                    <input
                      type="text"
                      value={editorDraft.floor_range}
                      onChange={(e) =>
                        setEditorDraft((prev) => ({
                          ...prev,
                          floor_range: e.target.value,
                        }))
                      }
                      placeholder="เช่น 1-10 หรือ G-7"
                      className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/20"
                    />
                  </div>

                  {/* Service Status Hybrid Selector (Presets + Freeform Custom Input) */}
                  <div>
                    {(() => {
                      const trimmedStatus = editorDraft.service_status.trim();
                      const activeColor =
                        normalizeStatusHexColor(editorDraft.status_color) ||
                        "#10b981";
                      const resolvedDraftStatus = resolveBuildingStatus(
                        trimmedStatus || BUILDING_STATUS_PRESETS[0].label,
                        activeColor
                      );
                      const matchedPreset = BUILDING_STATUS_PRESETS.find(
                        (p) =>
                          resolvedDraftStatus.presetKey === p.key &&
                          p.colorHex === activeColor
                      );
                      const isCustomActive = !matchedPreset;
                      const isSwatchColor = BUILDING_STATUS_COLOR_SWATCHES.some(
                        (s) => s.hex === activeColor
                      );
                      const livePreview = resolvedDraftStatus;

                      return (
                        <>
                          {/* Header Row with Live Mini Preview */}
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <label
                              htmlFor="building-service-status-input"
                              className="text-xs font-medium text-slate-700 shrink-0"
                            >
                              สถานะบริการ
                            </label>
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11px] text-slate-400 shrink-0">
                                ตัวอย่าง
                              </span>
                              <span
                                style={livePreview.badgeStyle}
                                title={livePreview.label}
                                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-xs font-medium max-w-[180px]"
                              >
                                <span
                                  style={livePreview.dotStyle}
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                />
                                <span className="truncate">
                                  {livePreview.label}
                                </span>
                              </span>
                            </div>
                          </div>

                          {/* Preset Row */}
                          <div className="flex flex-wrap gap-1.5">
                            {BUILDING_STATUS_PRESETS.map((preset) => {
                              const active = matchedPreset?.key === preset.key;
                              return (
                                <button
                                  key={preset.key}
                                  type="button"
                                  onClick={() =>
                                    setEditorDraft((prev) => ({
                                      ...prev,
                                      service_status: preset.label,
                                      status_color: preset.colorHex,
                                    }))
                                  }
                                  className={`h-8 px-2.5 rounded-lg border text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer ${active
                                    ? "bg-teal-50 border-teal-300 text-teal-900 font-medium"
                                    : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                                    }`}
                                >
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{ backgroundColor: preset.colorHex }}
                                  />
                                  <span>{preset.label}</span>
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => {
                                requestAnimationFrame(() =>
                                  statusInputRef.current?.focus()
                                );
                              }}
                              className={`h-8 px-2.5 rounded-lg border text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer ${isCustomActive
                                ? "bg-teal-50 border-teal-300 text-teal-900 font-medium"
                                : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                                }`}
                            >
                              <Pencil className="w-3 h-3 shrink-0" />
                              <span>กำหนดเอง</span>
                            </button>
                          </div>

                          {/* Input Row (editing text NEVER overwrites status_color) */}
                          <div className="relative mt-2">
                            <input
                              id="building-service-status-input"
                              ref={statusInputRef}
                              type="text"
                              maxLength={120}
                              value={editorDraft.service_status}
                              onChange={(e) =>
                                setEditorDraft((prev) => ({
                                  ...prev,
                                  service_status: e.target.value,
                                }))
                              }
                              placeholder="พิมพ์สถานะเอง เช่น เปิดบริการปกติ (08:00–16:00), ปิดปรับปรุงชั้น 2..."
                              className="w-full h-9 rounded-lg border border-slate-200 bg-white pl-3 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15 transition-colors"
                            />
                            {editorDraft.service_status && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditorDraft((prev) => ({
                                    ...prev,
                                    service_status: "",
                                  }));
                                  statusInputRef.current?.focus();
                                }}
                                aria-label="ล้างข้อความสถานะบริการ"
                                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          {/* Compact Color Picker Row (6 Swatches + Free Color Picker + Hex Readout) */}
                          <div className="mt-2 flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] text-slate-500 mr-1">
                                สีป้าย
                              </span>
                              {BUILDING_STATUS_COLOR_SWATCHES.map((swatch) => {
                                const selected = activeColor === swatch.hex;
                                return (
                                  <button
                                    key={swatch.hex}
                                    type="button"
                                    title={`${swatch.name} (${swatch.hex.toUpperCase()})`}
                                    aria-label={`เลือกสี ${swatch.name}`}
                                    aria-pressed={selected}
                                    onClick={() =>
                                      setEditorDraft((prev) => ({
                                        ...prev,
                                        status_color: swatch.hex,
                                      }))
                                    }
                                    style={{ backgroundColor: swatch.hex }}
                                    className={`w-5 h-5 rounded-full transition-shadow cursor-pointer ${selected
                                      ? "ring-2 ring-offset-1 ring-slate-900"
                                      : "hover:scale-105"
                                      }`}
                                  />
                                );
                              })}

                              <label
                                title="เลือกสีอิสระ"
                                className={`ml-0.5 relative inline-flex items-center gap-1.5 pl-0.5 pr-1.5 py-0.5 rounded-full cursor-pointer transition-colors hover:bg-slate-100/80`}
                              >
                                <span
                                  style={
                                    !isSwatchColor
                                      ? { backgroundColor: activeColor }
                                      : undefined
                                  }
                                  className={`w-6 h-6 rounded-full border flex items-center justify-center transition-all ${!isSwatchColor
                                    ? "border-slate-300 ring-2 ring-offset-1 ring-slate-900 text-white"
                                    : "border-slate-200 bg-white text-slate-500 hover:border-slate-400"
                                    }`}
                                >
                                  <Pipette
                                    className="w-3 h-3"
                                    strokeWidth={2}
                                  />
                                </span>
                                <input
                                  type="color"
                                  aria-label="เลือกสีป้ายสถานะแบบอิสระ"
                                  value={activeColor}
                                  onChange={(e) =>
                                    setEditorDraft((prev) => ({
                                      ...prev,
                                      status_color: e.target.value.toLowerCase(),
                                    }))
                                  }
                                  className="sr-only"
                                />
                                <span className="text-[11px] font-mono text-slate-500 uppercase tabular-nums">
                                  {activeColor.toUpperCase()}
                                </span>
                              </label>
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      คำแนะนำภายในอาคาร
                    </label>
                    <textarea
                      rows={3}
                      value={editorDraft.indoor_guide}
                      onChange={(e) =>
                        setEditorDraft((prev) => ({
                          ...prev,
                          indoor_guide: e.target.value,
                        }))
                      }
                      placeholder="เช่น ทางเข้า ลิฟต์ หรือจุดสังเกต"
                      className="w-full p-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                </form>

                {/* MULTI-PHOTO GALLERY MANAGER */}
                {!editorIsNew && selectedBuilding ? (
                  <div
                    onDragEnter={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (uploadProgressText) return;
                      photoDragCounterRef.current += 1;
                      if (e.dataTransfer?.types?.includes("Files")) {
                        setIsDraggingPhotos(true);
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.dataTransfer) {
                        e.dataTransfer.dropEffect = uploadProgressText
                          ? "none"
                          : "copy";
                      }
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      photoDragCounterRef.current = Math.max(
                        0,
                        photoDragCounterRef.current - 1
                      );
                      if (photoDragCounterRef.current === 0) {
                        setIsDraggingPhotos(false);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      photoDragCounterRef.current = 0;
                      setIsDraggingPhotos(false);
                      if (uploadProgressText) return;
                      const droppedFiles = e.dataTransfer?.files;
                      if (droppedFiles && droppedFiles.length > 0) {
                        handleUploadMultiplePhotos(
                          selectedBuilding,
                          droppedFiles
                        );
                      }
                    }}
                    className={`rounded-2xl border p-5 shadow-xs space-y-3 transition-all ${isDraggingPhotos
                      ? "bg-teal-50/40 border-[#0F766E] ring-2 ring-teal-500/25"
                      : "bg-white border-slate-200"
                      }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-sm font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                        <ImageIcon className="w-4 h-4 text-[#0F766E]" />
                        <span>รูปภาพอาคาร ({selectedImages.length} รูป)</span>
                      </span>

                      <div className="flex items-center gap-2">
                        <label className="min-h-[34px] px-3 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-xs font-bold text-[#0F766E] inline-flex items-center gap-1.5 cursor-pointer">
                          <Camera className="w-3.5 h-3.5" />
                          <span>ถ่ายรูป</span>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="hidden"
                            disabled={Boolean(uploadProgressText)}
                            onChange={(e) => {
                              handleUploadMultiplePhotos(
                                selectedBuilding,
                                e.target.files
                              );
                              e.target.value = "";
                            }}
                          />
                        </label>
                        <label className="min-h-[34px] px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                          {uploadProgressText ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          <span>{uploadProgressText || "เพิ่มหลายรูป"}</span>
                          <input
                            ref={multiPhotoInputRef}
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            disabled={Boolean(uploadProgressText)}
                            onChange={(e) => {
                              handleUploadMultiplePhotos(
                                selectedBuilding,
                                e.target.files
                              );
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    <div
                      onClick={() => {
                        if (
                          !selectedImages[activePhotoIndex] &&
                          !uploadProgressText
                        ) {
                          multiPhotoInputRef.current?.click();
                        }
                      }}
                      onTouchStart={(e) => {
                        if (selectedImages.length > 1) {
                          photoSwipeStartXRef.current =
                            e.touches[0]?.clientX ?? null;
                        }
                      }}
                      onTouchEnd={(e) => {
                        if (
                          selectedImages.length <= 1 ||
                          photoSwipeStartXRef.current === null
                        ) {
                          return;
                        }
                        const endX = e.changedTouches[0]?.clientX;
                        if (typeof endX === "number") {
                          const deltaX = endX - photoSwipeStartXRef.current;
                          if (deltaX <= -40) {
                            handleNextPhoto();
                          } else if (deltaX >= 40) {
                            handlePrevPhoto();
                          }
                        }
                        photoSwipeStartXRef.current = null;
                      }}
                      className={`relative rounded-2xl overflow-hidden aspect-[16/9] max-h-[240px] w-full flex items-center justify-center transition-all select-none ${isDraggingPhotos
                        ? "bg-teal-50/80 border-2 border-dashed border-[#0F766E]"
                        : selectedImages[activePhotoIndex]
                          ? "bg-slate-100 border border-slate-200"
                          : "bg-slate-100 hover:bg-slate-100/80 border-2 border-dashed border-slate-300 hover:border-[#0F766E]/60 cursor-pointer"
                        }`}
                    >
                      {selectedImages[activePhotoIndex] ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={selectedImages[activePhotoIndex]}
                            alt={selectedBuilding.name}
                            draggable={false}
                            className="w-full h-full object-cover"
                          />
                          {selectedImages.length > 1 && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handlePrevPhoto();
                                }}
                                aria-label="รูปก่อนหน้า"
                                className="absolute left-2.5 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-slate-900/60 hover:bg-slate-900/85 text-white flex items-center justify-center backdrop-blur-xs shadow-sm transition cursor-pointer"
                              >
                                <ChevronLeft className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleNextPhoto();
                                }}
                                aria-label="รูปถัดไป"
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-slate-900/60 hover:bg-slate-900/85 text-white flex items-center justify-center backdrop-blur-xs shadow-sm transition cursor-pointer"
                              >
                                <ChevronRight className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[11px] font-bold backdrop-blur-xs">
                            {activePhotoIndex === 0
                              ? `รูปปก (${activePhotoIndex + 1}/${selectedImages.length})`
                              : `รูปที่ ${activePhotoIndex + 1}/${selectedImages.length}`}
                          </div>
                          <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                            {activePhotoIndex !== 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSetCoverPhoto(
                                    selectedBuilding,
                                    selectedImages[activePhotoIndex]
                                  );
                                }}
                                className="h-8 px-2.5 rounded-lg bg-white/90 hover:bg-white text-slate-800 text-[11px] font-bold inline-flex items-center gap-1 shadow-xs cursor-pointer"
                              >
                                <Star className="w-3.5 h-3.5 text-amber-500" />
                                <span>ตั้งเป็นรูปปก</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemovePhoto(
                                  selectedBuilding,
                                  selectedImages[activePhotoIndex]
                                );
                              }}
                              className="h-8 px-2.5 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-white text-[11px] font-bold inline-flex items-center gap-1 shadow-xs cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>ลบรูปนี้</span>
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="flex flex-col items-center gap-1.5 text-slate-400 px-4 text-center">
                          <ImageIcon className="w-8 h-8" />
                          <span className="text-xs font-semibold text-slate-500">
                            ยังไม่มีรูปภาพอาคาร
                          </span>
                          <span className="text-[11px] text-slate-400">
                            ลากรูปมาวางได้หลายรูป หรือคลิกเพื่อเลือก
                          </span>
                        </div>
                      )}

                      {isDraggingPhotos && (
                        <div className="absolute inset-0 z-10 bg-[#0F766E]/90 backdrop-blur-xs flex flex-col items-center justify-center gap-1.5 text-white px-4 text-center pointer-events-none">
                          <Upload className="w-8 h-8" />
                          <span className="text-sm font-bold">
                            ปล่อยเพื่ออัปโหลดรูปภาพ
                          </span>
                          <span className="text-xs text-teal-100">
                            รองรับการลากวางหลายรูปพร้อมกัน (บีบอัดอัตโนมัติ)
                          </span>
                        </div>
                      )}
                    </div>

                    {selectedImages.length > 1 && (
                      <div className="relative">
                        {thumbScrollState.canLeft && (
                          <button
                            type="button"
                            onClick={() => scrollThumbnailsBy(-220)}
                            aria-label="เลื่อนแถบรูปไปทางซ้าย"
                            className="absolute left-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-white/95 hover:bg-white border border-slate-200 text-slate-700 shadow-sm flex items-center justify-center transition cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                        )}
                        <div
                          ref={thumbnailStripRef}
                          onScroll={updateThumbScrollState}
                          onMouseDown={(e) => {
                            const el = thumbnailStripRef.current;
                            if (!el) return;
                            thumbDragRef.current = {
                              isDown: true,
                              startX: e.pageX - el.offsetLeft,
                              scrollLeft: el.scrollLeft,
                              moved: false,
                            };
                          }}
                          onMouseMove={(e) => {
                            const el = thumbnailStripRef.current;
                            if (!el || !thumbDragRef.current.isDown) return;
                            const x = e.pageX - el.offsetLeft;
                            const walk = x - thumbDragRef.current.startX;
                            if (Math.abs(walk) > 5) {
                              thumbDragRef.current.moved = true;
                            }
                            if (thumbDragRef.current.moved) {
                              e.preventDefault();
                              el.scrollLeft =
                                thumbDragRef.current.scrollLeft - walk;
                            }
                          }}
                          onMouseUp={() => {
                            thumbDragRef.current.isDown = false;
                          }}
                          onMouseLeave={() => {
                            thumbDragRef.current.isDown = false;
                          }}
                          className="flex flex-nowrap items-center gap-2 py-0.5 px-0.5 overflow-x-auto overflow-y-hidden touch-pan-x overscroll-x-contain overscroll-y-none select-none cursor-grab active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                        >
                          {selectedImages.map((url, idx) => (
                            <button
                              key={`${url}-${idx}`}
                              type="button"
                              onClick={() => {
                                if (thumbDragRef.current.moved) {
                                  thumbDragRef.current.moved = false;
                                  return;
                                }
                                setActivePhotoIndex(idx);
                              }}
                              className={`relative w-16 h-12 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer transition-all ${idx === activePhotoIndex
                                ? "border-[#0F766E] ring-2 ring-teal-500/20"
                                : "border-slate-200 opacity-75 hover:opacity-100"
                                }`}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={url}
                                alt={`รูปที่ ${idx + 1}`}
                                draggable={false}
                                className="w-full h-full object-cover pointer-events-none"
                              />
                              {idx === 0 && (
                                <span className="absolute bottom-0 inset-x-0 bg-[#0F766E]/85 text-white text-[9px] font-bold text-center">
                                  ปก
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                        {thumbScrollState.canRight && (
                          <button
                            type="button"
                            onClick={() => scrollThumbnailsBy(220)}
                            aria-label="เลื่อนแถบรูปไปทางขวา"
                            className="absolute right-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-white/95 hover:bg-white border border-slate-200 text-slate-700 shadow-sm flex items-center justify-center transition cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-300 p-5 text-center text-xs text-slate-600">
                    กดปุ่ม &ldquo;สร้างตึกใหม่&rdquo; ด้านบนเพื่อบันทึกอาคารก่อน แล้วจึงอัปโหลดรูปภาพอาคารได้
                  </div>
                )}
              </div>

              {/* RIGHT COLUMN: Spacious Floor-by-Floor Rooms & Departments Manager */}
              <div className="lg:col-span-7 space-y-4">
                {!editorIsNew && selectedBuilding ? (
                  <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-2">
                        <Stethoscope className="w-4 h-4 text-[#0F766E]" />
                        <h3 className="font-heading text-base font-bold text-[#0F172A]">
                          แผนกและห้องตรวจแยกตามชั้น ({selectedBuildingDeptsCount} แผนก)
                        </h3>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setAddingFloorOpen((v) => !v);
                            if (!newFloorDraft) {
                              setNewFloorDraft(
                                `ชั้น ${floorSections.length + 1}`
                              );
                            }
                          }}
                          className="min-h-[38px] px-3.5 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[#0F766E] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>เพิ่มชั้น</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeptModal({
                              id: null,
                              node_id: selectedBuilding.id,
                              category_id: selectedBuilding.category_id ?? null,
                              name: "",
                              floor: floorSections[0]?.floor || "ชั้น 1",
                              schedule: parseOperatingSchedule(""),
                              phone: "",
                              keywords: "",
                            })
                          }
                          className="min-h-[38px] px-3.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>เพิ่มแผนก / ห้อง</span>
                        </button>
                      </div>
                    </div>

                    {addingFloorOpen && (
                      <form
                        onSubmit={handleAddFloorCard}
                        className="rounded-xl bg-teal-50/70 border border-teal-200 p-3 flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={newFloorDraft}
                          onChange={(e) => setNewFloorDraft(e.target.value)}
                          placeholder="ระบุชื่อชั้น เช่น ชั้น G, ชั้น 1, ชั้น 2"
                          className="flex-1 min-h-[40px] px-3 rounded-xl bg-white border border-teal-200 text-sm focus:outline-none focus:border-[#0F766E]"
                          autoFocus
                        />
                        <button
                          type="submit"
                          className="min-h-[40px] px-4 rounded-xl bg-[#0F766E] text-white text-xs font-bold cursor-pointer"
                        >
                          สร้างชั้น
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddingFloorOpen(false)}
                          className="w-9 h-9 rounded-xl hover:bg-teal-100 text-slate-600 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </form>
                    )}

                    {floorSections.length === 0 ? (
                      <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-10 text-center space-y-3">
                        <Stethoscope className="w-8 h-8 text-slate-300 mx-auto" />
                        <p className="text-sm font-bold text-slate-700">
                          ยังไม่มีข้อมูลชั้นและห้องตรวจในอาคารนี้
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setNewFloorDraft("ชั้น 1");
                            setAddingFloorOpen(true);
                          }}
                          className="min-h-[40px] px-4 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-xs font-bold text-[#0F766E] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>เริ่มเพิ่มชั้น 1</span>
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3.5">
                        {floorSections.map(({ floor, items }) => (
                          <div
                            key={floor}
                            className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                          >
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2">
                                <span className="px-3 py-1 rounded-lg bg-[#0F766E] text-white text-xs font-bold">
                                  {floor}
                                </span>
                                <span className="text-xs font-semibold text-slate-500">
                                  {items.length} ห้อง/แผนก
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDeptModal({
                                      id: null,
                                      node_id: selectedBuilding.id,
                                      category_id:
                                        selectedBuilding.category_id ?? null,
                                      name: "",
                                      floor,
                                      schedule: parseOperatingSchedule(""),
                                      phone: "",
                                      keywords: "",
                                    })
                                  }
                                  className="min-h-[32px] px-2.5 rounded-lg bg-white hover:bg-teal-50 border border-teal-200 text-[#0F766E] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>เพิ่มห้องใน{floor}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setViewingFloor(floor)}
                                  className="min-h-[32px] px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>ดูรายละเอียด</span>
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              {items.length === 0 ? (
                                <span className="text-xs text-slate-400 italic">
                                  ยังไม่มีห้อง/แผนกในชั้นนี้
                                </span>
                              ) : (
                                items.map((dept) => (
                                  <div
                                    key={dept.id}
                                    className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 rounded-xl bg-white border border-teal-200/90 text-xs font-bold text-slate-800 shadow-2xs"
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDeptModal({
                                          id: dept.id,
                                          node_id: dept.node_id,
                                          category_id: dept.category_id ?? null,
                                          name: dept.name,
                                          floor: dept.floor || floor,
                                          schedule: parseOperatingSchedule(
                                            dept.operating_hours || ""
                                          ),
                                          phone: dept.phone || "",
                                          keywords: dept.keywords || "",
                                        })
                                      }
                                      title="คลิกเพื่อแก้ไขเวลาทำการ/เบอร์โทร/คำค้นหา"
                                      className="hover:text-[#0F766E] transition-colors cursor-pointer text-left"
                                    >
                                      {dept.name}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        requestDeleteTarget({
                                          kind: "department",
                                          id: dept.id,
                                          label: `${dept.name} (${floor})`,
                                        })
                                      }
                                      aria-label={`ลบ ${dept.name}`}
                                      className="w-5 h-5 rounded-md hover:bg-rose-50 text-slate-400 hover:text-[#BE123C] flex items-center justify-center cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-12 text-center space-y-2.5">
                    <Stethoscope className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm font-bold text-slate-700">
                      เพิ่มแผนกและห้องตรวจรายชั้นได้ทันทีหลังสร้างตึก
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      กรอกชื่ออาคารทางด้านซ้ายแล้วกด &ldquo;สร้างตึกใหม่&rdquo; ระบบจะบันทึกลงฐานข้อมูลกลางทันทีโดยยังไม่จำเป็นต้องมีรูปทรง 3D ก่อน (สามารถนำไปผูกในหน้าแก้ไขแผนที่ 3D ภายหลังได้)
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== SERVICE POINTS SUB-MODE ==================== */}
        {mode === "service_points" && (
          <section className="space-y-4 lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-sm text-slate-600 leading-relaxed">
                สายด่วน จุดประชาสัมพันธ์ จุดยืมรถเข็น และบริการผู้ป่วยที่แสดงในแท็บ
                &ldquo;จุดบริการ&rdquo; หน้าผู้ใช้
              </p>
              <button
                type="button"
                onClick={() =>
                  setSpModal({
                    id: null,
                    node_id: buildings[0]?.id ?? null,
                    type: "general",
                    name: "",
                    description: "",
                    phone: "",
                    is_active: true,
                  })
                }
                className="w-full sm:w-auto justify-center min-h-[40px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>เพิ่มจุดบริการ</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {servicePoints.map((sp) => (
                <article
                  key={sp.id}
                  className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-teal-50 text-[#0F766E] text-[11px] font-bold whitespace-nowrap">
                          {SERVICE_TYPE_LABELS[sp.type] || sp.type}
                        </span>
                        <h3 className="font-heading text-sm font-bold text-[#0F172A] mt-1 break-words">
                          {sp.name}
                        </h3>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 ${sp.is_active
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-500"
                          }`}
                      >
                        {sp.is_active ? "เปิดใช้งาน" : "ซ่อนไว้"}
                      </span>
                    </div>
                    {sp.description && (
                      <p className="text-xs text-slate-600 leading-relaxed break-words">
                        {sp.description}
                      </p>
                    )}
                    {sp.phone && (
                      <p className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                        <span>{sp.phone}</span>
                      </p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() =>
                        setSpModal({
                          id: sp.id,
                          node_id: sp.node_id,
                          type: sp.type,
                          name: sp.name,
                          description: sp.description,
                          phone: sp.phone,
                          is_active: sp.is_active,
                        })
                      }
                      className="min-h-[36px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      <span>แก้ไข</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        requestDeleteTarget({
                          kind: "service_point",
                          id: sp.id,
                          label: sp.name,
                        })
                      }
                      className="min-h-[36px] px-3 rounded-lg bg-rose-50 hover:bg-rose-100 text-xs font-bold text-[#BE123C] inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>ลบ</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* ==================== QUICK MENU BUTTONS SUB-MODE ==================== */}
        {mode === "quick_menus" && (
          <QuickMenuManager
            buildings={buildings}
            isLoadingBuildings={isLoading}
            quickMenus={quickMenus}
            onQuickMenusChange={setQuickMenus}
            onReload={loadAll}
            showToast={showToast}
          />
        )}

        {/* ==================== MAP COLOR LEGEND SUB-MODE ==================== */}
        {mode === "map_legend" && (
          <MapLegendManager
            legendItems={mapLegendItems}
            categories={categories}
            dataset3D={dataset3D}
            overrides3D={overrides3D}
            onSaved={(saved) => setMapLegendItems(saved)}
            showToast={showToast}
          />
        )}
      </div>

      {/* ==================== MODAL: ADD / EDIT BUILDING ==================== */}
      {buildingModal && (
        <div className="fixed inset-0 z-[800] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveBuilding}
            className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white z-10">
              <h3 className="font-heading text-base font-bold text-[#0F172A]">
                {buildingModal.id ? "แก้ไขข้อมูลอาคาร" : "เพิ่มตึกใหม่"}
              </h3>
              <button
                type="button"
                onClick={handleCloseBuildingModal}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ชื่ออาคาร *
                </label>
                <input
                  type="text"
                  required
                  value={buildingModal.name}
                  onChange={(e) =>
                    setBuildingModal({ ...buildingModal, name: e.target.value })
                  }
                  placeholder="เช่น ตึก 8 ชั้น (อาคารหลักกลาง)"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div className="rounded-xl border border-teal-100 bg-teal-50/60 px-3 py-2 text-xs text-slate-600">
                <span className="font-bold text-[#0F766E]">ลำดับการกรอก:</span>{" "}
                1) กรอกชื่ออาคารและชื่อย่อ{" "}
                2) เลือกจำนวนชั้น{" "}
                3) กรอกข้อมูลแผนกและห้องตรวจแต่ละชั้น
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ชื่อย่อ (Badge)
                  </label>
                  <input
                    type="text"
                    value={buildingModal.badge_label}
                    onChange={(e) =>
                      setBuildingModal({
                        ...buildingModal,
                        badge_label: e.target.value,
                      })
                    }
                    placeholder="เช่น อาคาร 8 / ER"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    จำนวนชั้น *
                  </label>
                  <select
                    required
                    value={parseFloorCount(buildingModal.floor_range) || ""}
                    onChange={(e) =>
                      setBuildingModal({
                        ...buildingModal,
                        floor_range: e.target.value ? `1 - ${e.target.value}` : "",
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                  >
                    <option value="">-- เลือกจำนวนชั้น --</option>
                    {Array.from({ length: 30 }, (_, index) => index + 1).map(
                      (count) => (
                        <option key={count} value={count}>
                          {count} ชั้น
                        </option>
                      )
                    )}
                  </select>
                  <p className="mt-1 text-[10px] leading-4 text-slate-400">
                    เลือกก่อนกรอกข้อมูลรายชั้น
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <div className="mb-2">
                  <p className="text-xs font-bold text-slate-700">
                    ห้อง / แผนกในแต่ละชั้น
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    เพิ่มได้หลายรายการต่อชั้น พร้อมหมวดหมู่ เวลา เบอร์ติดต่อ และคำค้นหา
                  </p>
                  <p className="text-[11px] text-slate-400">
                    รายการจะอยู่ในชั้นตามหัวข้อด้านบน ไม่ต้องเลือกชั้นซ้ำ
                  </p>
                </div>
                {parseFloorCount(buildingModal.floor_range) > 0 ? (
                  <div className="space-y-2.5">
                    {Array.from(
                      new Set([
                        ...getBuildingFloorOptions(buildingModal.floor_range),
                        ...buildingModal.floor_departments.map((department) =>
                          normalizeFloorName(department.floor)
                        ),
                      ])
                    ).map((floor) => {
                      const floorDepartments =
                        buildingModal.floor_departments
                          .map((department, index) => ({
                            department,
                            index,
                          }))
                          .filter(
                            ({ department }) =>
                              normalizeFloorName(department.floor) === floor
                          );

                      return (
                        <div
                          key={floor}
                          className="rounded-lg border border-slate-200 bg-white p-2.5"
                        >
                          <div className="mb-2 flex items-center justify-between">
                            <p className="text-xs font-bold text-[#0F766E]">
                              {floor}
                            </p>
                            <button
                              type="button"
                              onClick={() => addBuildingDepartment(floor)}
                              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 text-[11px] font-bold text-[#0F766E] hover:bg-teal-100"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              เพิ่มห้อง/แผนก
                            </button>
                          </div>
                          {floorDepartments.length === 0 ? (
                            <p className="py-2 text-center text-[11px] text-slate-400">
                              ยังไม่มีห้อง/แผนกในชั้นนี้
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {floorDepartments.map(({ department, index }) => (
                                <div
                                  key={department.id ?? `new-${index}`}
                                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5"
                                >
                                  <div className="mb-2 flex items-end gap-2">
                                    <div className="min-w-0 flex-1">
                                      <label className="mb-1 block text-[11px] font-bold text-slate-600">
                                        ชื่อห้อง / แผนก *
                                      </label>
                                      <input
                                        type="text"
                                        required
                                        value={department.name}
                                        onChange={(e) =>
                                          updateBuildingDepartment(index, {
                                            name: e.target.value,
                                          })
                                        }
                                        placeholder="เช่น ห้องตรวจผู้ป่วยนอก"
                                        className="min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs focus:border-[#0F766E] focus:outline-none"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        removeBuildingDepartment(index)
                                      }
                                      aria-label={`ลบ ${department.name || "ห้อง/แผนก"}`}
                                      className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                    >
                                      <X className="h-4 w-4" />
                                    </button>
                                  </div>

                                  <OperatingScheduleFields
                                    schedule={department.schedule}
                                    onChange={(schedule) =>
                                      updateBuildingDepartment(index, {
                                        schedule,
                                      })
                                    }
                                  />

                                  <div className="mt-2 grid grid-cols-2 gap-2">
                                    <div>
                                      <label className="mb-1 block text-[11px] font-bold text-slate-600">
                                        เบอร์ติดต่อ
                                      </label>
                                      <input
                                        type="text"
                                        value={department.phone}
                                        onChange={(e) =>
                                          updateBuildingDepartment(index, {
                                            phone: e.target.value,
                                          })
                                        }
                                        placeholder="042-176-000"
                                        className="min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs focus:border-[#0F766E] focus:outline-none"
                                      />
                                    </div>
                                    <div>
                                      <label className="mb-1 block text-[11px] font-bold text-slate-600">
                                        หมวดหมู่
                                      </label>
                                      <select
                                        value={department.category_id ?? ""}
                                        onChange={(e) =>
                                          updateBuildingDepartment(index, {
                                            category_id: e.target.value
                                              ? Number(e.target.value)
                                              : null,
                                          })
                                        }
                                        className="min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs focus:border-[#0F766E] focus:outline-none"
                                      >
                                        <option value="">
                                          -- ไม่ระบุหมวดหมู่ --
                                        </option>
                                        {categories.map((category) => (
                                          <option
                                            key={category.id}
                                            value={category.id}
                                          >
                                            {category.name}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-teal-200 bg-teal-50/50 px-4 py-4 text-center">
                    <p className="text-xs font-bold text-[#0F766E]">
                      กรุณาเลือกจำนวนชั้นของอาคารก่อน
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      จากนั้นจะเพิ่มห้อง/แผนกและหมวดหมู่แยกตามชั้นได้
                    </p>
                  </div>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-end justify-between gap-2">
                  <label className="block text-xs font-bold text-slate-700">
                    คำแนะนำเพิ่มเติมรายชั้น
                  </label>
                  {parseFloorCount(buildingModal.floor_range) > 0 && (
                    <span className="text-[11px] text-slate-400">
                      กรอกแผนกหรือจุดสังเกตของแต่ละชั้น
                    </span>
                  )}
                </div>
                {parseFloorCount(buildingModal.floor_range) > 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-bold text-slate-700">
                          ข้อมูลรายชั้น
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {parseFloorCount(buildingModal.floor_range)} ชั้น
                        </p>
                      </div>
                    </div>
                    <div className="max-h-64 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {parseFloorGuide(
                        buildingModal.indoor_guide,
                        parseFloorCount(buildingModal.floor_range)
                      ).map((floorDetail, index) => {
                        const floorNumber = index + 1;
                        return (
                          <div
                            key={floorNumber}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-2"
                          >
                            <label className="mb-1 block text-[11px] font-bold text-[#0F766E]">
                              ชั้น {floorNumber}
                            </label>
                            <input
                              type="text"
                              value={floorDetail}
                              onChange={(e) => {
                                const values = parseFloorGuide(
                                  buildingModal.indoor_guide,
                                  parseFloorCount(buildingModal.floor_range)
                                );
                                values[index] = e.target.value;
                                setBuildingModal({
                                  ...buildingModal,
                                  indoor_guide: buildFloorGuide(values),
                                });
                              }}
                              placeholder={`เช่น แผนกหลัก / หอผู้ป่วย`}
                              className="w-full min-h-[36px] px-2.5 rounded-md border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#0F766E]"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-teal-200 bg-teal-50/50 px-4 py-5 text-center">
                    <p className="text-xs font-bold text-[#0F766E]">
                      กรุณาเลือกจำนวนชั้นของอาคารก่อน
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      จากนั้นระบบจะสร้างช่องกรอกข้อมูลแยกตามชั้นให้อัตโนมัติ
                    </p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    หมวดหมู่
                  </label>
                  <select
                    value={buildingModal.category_id ?? ""}
                    onChange={(e) =>
                      setBuildingModal({
                        ...buildingModal,
                        category_id: e.target.value
                          ? Number(e.target.value)
                          : null,
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-[#0F766E]"
                  >
                    <option value="">-- ไม่ระบุหมวดหมู่ --</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    สถานะบริการ
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    list="building-modal-status-presets"
                    value={buildingModal.service_status}
                    onChange={(e) =>
                      setBuildingModal({
                        ...buildingModal,
                        service_status: e.target.value,
                      })
                    }
                    placeholder="เช่น เปิดบริการปกติ, ปิดปรับปรุงชั้น 2..."
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
                  />
                  <datalist id="building-modal-status-presets">
                    {BUILDING_STATUS_PRESETS.map((opt) => (
                      <option key={opt.key} value={opt.label} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ละติจูด (Lat)
                  </label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={buildingModal.lat}
                    onChange={(e) =>
                      setBuildingModal({
                        ...buildingModal,
                        lat: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ลองจิจูด (Lng)
                  </label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={buildingModal.lng}
                    onChange={(e) =>
                      setBuildingModal({
                        ...buildingModal,
                        lng: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 flex justify-end gap-2 sticky bottom-0 bg-white">
              <button
                type="button"
                onClick={handleCloseBuildingModal}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[40px] px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>บันทึกข้อมูล</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: ADD / EDIT CATEGORY ==================== */}
      {catModal && (
        <div className="fixed inset-0 z-[800] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <form
            onSubmit={handleSaveCategory}
            className="w-full max-w-md max-h-[90dvh] rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <h3 className="font-heading text-base font-bold text-[#0F172A]">
                {catModal.id ? "แก้ไขหมวดหมู่" : "เพิ่มหมวดหมู่ใหม่"}
              </h3>
              <button
                type="button"
                onClick={handleCloseCatModal}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ชื่อหมวดหมู่ *
                </label>
                <input
                  type="text"
                  required
                  value={catModal.name}
                  onChange={(e) =>
                    setCatModal({ ...catModal, name: e.target.value })
                  }
                  placeholder="เช่น ตรวจ / รังสี / ยา"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Slug (ภาษาอังกฤษตัวเล็ก)
                </label>
                <input
                  type="text"
                  value={catModal.slug}
                  onChange={(e) =>
                    setCatModal({ ...catModal, slug: e.target.value })
                  }
                  placeholder="เว้นว่างให้ระบบสร้างอัตโนมัติ"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    สีหลัก
                  </label>
                  <div className="flex items-center gap-2 min-w-0">
                    <label
                      aria-label="เลือกสีหลัก"
                      className="relative w-10 h-10 shrink-0 rounded-xl border border-slate-300 shadow-sm cursor-pointer overflow-hidden"
                      style={{
                        backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(
                          catModal.color_hex
                        )
                          ? catModal.color_hex
                          : "#0F766E",
                      }}
                    >
                      <input
                        type="color"
                        value={
                          /^#[0-9A-Fa-f]{6}$/.test(catModal.color_hex)
                            ? catModal.color_hex
                            : "#0F766E"
                        }
                        onChange={(e) =>
                          setCatModal({
                            ...catModal,
                            color_hex: e.target.value.toUpperCase(),
                          })
                        }
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                    </label>
                    <input
                      type="text"
                      value={catModal.color_hex}
                      onChange={(e) =>
                        setCatModal({ ...catModal, color_hex: e.target.value })
                      }
                      maxLength={7}
                      className="min-w-0 flex-1 min-h-[40px] px-2.5 rounded-xl border border-slate-200 text-xs font-mono uppercase focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    สีพื้นป้าย
                  </label>
                  <div className="flex items-center gap-2 min-w-0">
                    <label
                      aria-label="เลือกสีพื้นป้าย"
                      className="relative w-10 h-10 shrink-0 rounded-xl border border-slate-300 shadow-sm cursor-pointer overflow-hidden"
                      style={{
                        backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(
                          catModal.badge_bg
                        )
                          ? catModal.badge_bg
                          : "#CCFBF1",
                      }}
                    >
                      <input
                        type="color"
                        value={
                          /^#[0-9A-Fa-f]{6}$/.test(catModal.badge_bg)
                            ? catModal.badge_bg
                            : "#CCFBF1"
                        }
                        onChange={(e) =>
                          setCatModal({
                            ...catModal,
                            badge_bg: e.target.value.toUpperCase(),
                          })
                        }
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                    </label>
                    <input
                      type="text"
                      value={catModal.badge_bg}
                      onChange={(e) =>
                        setCatModal({ ...catModal, badge_bg: e.target.value })
                      }
                      maxLength={7}
                      className="min-w-0 flex-1 min-h-[40px] px-2.5 rounded-xl border border-slate-200 text-xs font-mono uppercase focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={catModal.show_in_legend}
                  onChange={(e) =>
                    setCatModal({
                      ...catModal,
                      show_in_legend: e.target.checked,
                    })
                  }
                  className="rounded border-slate-300 text-[#0F766E]"
                />
                <span>แสดงในคำอธิบายสัญลักษณ์แผนที่ (Legend)</span>
              </label>
            </div>

            <div className="px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] border-t border-slate-100 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCloseCatModal}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[40px] px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>บันทึกหมวดหมู่</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: VIEW FLOOR DETAILS ==================== */}
      {viewingFloor && selectedBuilding && (
        <div className="fixed inset-0 z-[850] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  {selectedBuilding.name}
                </p>
                <h3 className="mt-0.5 font-heading text-base font-bold text-[#0F172A]">
                  ข้อมูล{viewingFloor}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setViewingFloor(null)}
                aria-label="ปิดข้อมูลชั้น"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 overflow-y-auto p-5">
              {(floorSections.find(
                (section) => section.floor === viewingFloor
              )?.items ?? []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center">
                  <p className="text-sm font-semibold text-slate-600">
                    ยังไม่มีข้อมูลห้อง/แผนกใน{viewingFloor}
                  </p>
                </div>
              ) : (
                (
                  floorSections.find(
                    (section) => section.floor === viewingFloor
                  )?.items ?? []
                ).map((dept) => (
                  <article
                    key={dept.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-heading text-sm font-bold text-[#0F172A]">
                            {dept.name}
                          </h4>
                          <span className="rounded-full border border-teal-100 bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-[#0F766E]">
                            {dept.category_id
                              ? categoryById.get(dept.category_id)?.name ||
                              "ไม่ระบุหมวดหมู่"
                              : "ไม่ระบุหมวดหมู่"}
                          </span>
                        </div>

                        <div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
                          <p>
                            <span className="font-semibold text-slate-700">
                              วันและเวลาบริการ:{" "}
                            </span>
                            {dept.operating_hours || "ไม่ระบุ"}
                          </p>
                          <p>
                            <span className="font-semibold text-slate-700">
                              เบอร์ติดต่อ:{" "}
                            </span>
                            {dept.phone || "ไม่ระบุ"}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setViewingFloor(null);
                          setDeptModal({
                            id: dept.id,
                            node_id: dept.node_id,
                            category_id: dept.category_id ?? null,
                            name: dept.name,
                            floor: dept.floor || viewingFloor,
                            schedule: parseOperatingSchedule(
                              dept.operating_hours || ""
                            ),
                            phone: dept.phone || "",
                            keywords: dept.keywords || "",
                          });
                        }}
                        className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:border-teal-200 hover:text-[#0F766E]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        แก้ไข
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>

            <div className="flex justify-end border-t border-slate-100 bg-white px-5 py-3.5">
              <button
                type="button"
                onClick={() => setViewingFloor(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                ปิด
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: EDIT DEPARTMENT DETAILS ==================== */}
      {deptModal && (
        <div className="fixed inset-0 z-[800] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveDepartment}
            className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white z-10">
              <h3 className="font-heading text-base font-bold text-[#0F172A]">
                {deptModal.id ? "แก้ไขรายละเอียดห้อง/แผนก" : "เพิ่มห้อง/แผนก"}
              </h3>
              <button
                type="button"
                onClick={handleCloseDeptModal}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-sm">
              <div className="grid grid-cols-[120px_1fr] gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ชั้น
                  </label>
                  <select
                    value={normalizeFloorName(deptModal.floor)}
                    onChange={(e) =>
                      setDeptModal({ ...deptModal, floor: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                  >
                    {Array.from(
                      new Set([
                        normalizeFloorName(deptModal.floor),
                        ...getBuildingFloorOptions(
                          nodes.find((node) => node.id === deptModal.node_id)
                            ?.floor_range || ""
                        ),
                      ])
                    ).map((floor) => (
                      <option key={floor} value={floor}>
                        {floor}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ชื่อห้อง / แผนก *
                  </label>
                  <input
                    type="text"
                    required
                    value={deptModal.name}
                    onChange={(e) =>
                      setDeptModal({ ...deptModal, name: e.target.value })
                    }
                    placeholder="เช่น ห้องเอกซเรย์"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  หมวดหมู่
                </label>
                <select
                  value={deptModal.category_id ?? ""}
                  onChange={(e) =>
                    setDeptModal({
                      ...deptModal,
                      category_id: e.target.value
                        ? Number(e.target.value)
                        : null,
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-[#0F766E]"
                >
                  <option value="">-- ไม่ระบุหมวดหมู่ --</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </div>

              <OperatingScheduleFields
                schedule={deptModal.schedule}
                onChange={(schedule) =>
                  setDeptModal({ ...deptModal, schedule })
                }
              />
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  เบอร์ติดต่อ
                </label>
                <input
                  type="text"
                  value={deptModal.phone}
                  onChange={(e) =>
                    setDeptModal({ ...deptModal, phone: e.target.value })
                  }
                  placeholder="042-176-000"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 flex justify-end gap-2 sticky bottom-0 bg-white">
              <button
                type="button"
                onClick={handleCloseDeptModal}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[40px] px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>บันทึก</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: ADD / EDIT SERVICE POINT ==================== */}
      {spModal && (
        <div className="fixed inset-0 z-[800] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveServicePoint}
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-heading text-base font-bold text-[#0F172A]">
                {spModal.id ? "แก้ไขจุดบริการ" : "เพิ่มจุดบริการใหม่"}
              </h3>
              <button
                type="button"
                onClick={handleCloseSpModal}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ชื่อจุดบริการ *
                </label>
                <input
                  type="text"
                  required
                  value={spModal.name}
                  onChange={(e) =>
                    setSpModal({ ...spModal, name: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 focus:outline-none focus:border-[#0F766E]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ประเภท
                  </label>
                  <select
                    value={spModal.type}
                    onChange={(e) =>
                      setSpModal({ ...spModal, type: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white"
                  >
                    {Object.entries(SERVICE_TYPE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    เบอร์โทร
                  </label>
                  <input
                    type="text"
                    value={spModal.phone}
                    onChange={(e) =>
                      setSpModal({ ...spModal, phone: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  อาคารที่ตั้ง
                </label>
                <select
                  value={spModal.node_id ?? ""}
                  onChange={(e) =>
                    setSpModal({
                      ...spModal,
                      node_id: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">-- ไม่ผูกอาคาร --</option>
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  รายละเอียด
                </label>
                <textarea
                  rows={2}
                  value={spModal.description}
                  onChange={(e) =>
                    setSpModal({ ...spModal, description: e.target.value })
                  }
                  className="w-full p-3 rounded-xl border border-slate-200"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={spModal.is_active}
                  onChange={(e) =>
                    setSpModal({ ...spModal, is_active: e.target.checked })
                  }
                  className="rounded border-slate-300 text-[#0F766E]"
                />
                <span>แสดงในหน้าผู้ใช้</span>
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={handleCloseSpModal}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[40px] px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>บันทึก</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
