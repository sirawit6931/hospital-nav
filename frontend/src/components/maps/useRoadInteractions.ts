import { useEffect, useRef, type RefObject } from "react";
import * as maplibregl from "maplibre-gl";
import type { RoadStudio } from "../admin/RoadStudio";
import {
  SHARED_JUNCTION_TOLERANCE_METERS,
  applyLiveJunctionDragToFeatures,
  approxRoadDistanceMeters,
  collectRoadVerticesWithJunctionInfo,
  computeRoadDeletePreview,
  findNearestRoadSegment,
  findRoadVerticesAtPoint,
  resolveDragDropSnapTarget,
  resolveRoadSnapTarget,
  visualRoadLayerIds,
  type RoadDeletePreview,
  type RoadFeature,
  type RoadPoint,
  type RoadSnapTarget,
  type RoadVertexRef,
} from "@/lib/visualRoads";

const EMPTY_ROAD_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

// Per-map timestamp to suppress stray canvas clicks right after a vertex drag
// or single-vertex/segment removal (prevents click bubbling from firing twice).
const suppressCanvasClickUntilByMap = new WeakMap<maplibregl.Map, number>();

function suppressRoadCanvasClicks(map: maplibregl.Map, ms = 220) {
  suppressCanvasClickUntilByMap.set(map, performance.now() + ms);
}

export const roadPreviewLayers: maplibregl.LayerSpecification[] = [
  {
    id: "studio-road-hover",
    type: "line",
    source: "roads",
    filter: ["==", ["get", "id"], ""],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#2563EB",
      "line-width": ["+", ["get", "width"], 3],
      "line-opacity": 0.55,
    },
  },
  {
    id: "studio-road-line",
    type: "line",
    source: "studioRoad",
    filter: ["==", ["geometry-type"], "LineString"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#2563EB",
      "line-width": 4,
      "line-opacity": [
        "case",
        ["==", ["get", "is_paused_draft"], true],
        0.42,
        0.95,
      ],
    },
  },
  {
    id: "studio-road-delete-line",
    type: "line",
    source: "studioRoadDeletePreview",
    filter: ["==", ["geometry-type"], "LineString"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#DC2626",
      "line-width": 7,
      "line-opacity": 0.88,
    },
  },
  {
    id: "studio-road-vertices",
    type: "circle",
    source: "studioRoadVertices",
    paint: {
      "circle-radius": [
        "case",
        ["==", ["get", "is_source"], true],
        7.5,
        ["==", ["get", "is_junction"], true],
        6.2,
        ["==", ["get", "is_removable"], true],
        5.0,
        ["==", ["get", "is_endpoint"], true],
        4.8,
        3.8,
      ],
      "circle-color": [
        "case",
        ["==", ["get", "is_source"], true],
        "#F97316",
        ["==", ["get", "is_removable"], true],
        "#FFE4E6",
        ["==", ["get", "is_junction"], true],
        "#ECFDF5",
        "#FFFFFF",
      ],
      "circle-stroke-width": [
        "case",
        ["==", ["get", "is_source"], true],
        2.5,
        ["==", ["get", "is_junction"], true],
        2.5,
        1.8,
      ],
      "circle-stroke-color": [
        "case",
        ["==", ["get", "is_source"], true],
        "#FFFFFF",
        ["==", ["get", "is_removable"], true],
        "#BE123C",
        ["==", ["get", "is_junction"], true],
        "#059669",
        ["==", ["get", "is_endpoint"], true],
        "#2563EB",
        "#0284C7",
      ],
      "circle-opacity": 0.95,
    },
  },
  {
    id: "studio-road-points",
    type: "circle",
    source: "studioRoad",
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": 5,
      "circle-color": "#FFFFFF",
      "circle-stroke-width": 2,
      "circle-stroke-color": "#2563EB",
      "circle-opacity": [
        "case",
        ["==", ["get", "is_paused_draft"], true],
        0.45,
        1,
      ],
      "circle-stroke-opacity": [
        "case",
        ["==", ["get", "is_paused_draft"], true],
        0.45,
        1,
      ],
    },
  },
  {
    id: "studio-road-bend-preview",
    type: "circle",
    source: "studioRoadBendPreview",
    paint: {
      "circle-radius": 6.5,
      "circle-color": "#0284C7",
      "circle-stroke-width": 2.5,
      "circle-stroke-color": "#FFFFFF",
      "circle-opacity": 0.95,
    },
  },
  {
    id: "studio-road-delete-point",
    type: "circle",
    source: "studioRoadDeletePreview",
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": 7.5,
      "circle-color": "#BE123C",
      "circle-stroke-width": 2.5,
      "circle-stroke-color": "#FFFFFF",
      "circle-opacity": 0.98,
    },
  },
];

function preview(
  map: maplibregl.Map,
  coords: RoadPoint[],
  showPoints = false,
  pausedDraftCoords?: RoadPoint[]
) {
  const source = map.getSource("studioRoad") as
    | maplibregl.GeoJSONSource
    | undefined;
  if (!source) return;
  const features: GeoJSON.Feature[] = [];
  if (pausedDraftCoords && pausedDraftCoords.length > 0) {
    if (pausedDraftCoords.length > 1) {
      features.push({
        type: "Feature",
        properties: { is_paused_draft: true },
        geometry: { type: "LineString", coordinates: pausedDraftCoords },
      });
    }
    for (const point of pausedDraftCoords) {
      features.push({
        type: "Feature",
        properties: { is_paused_draft: true },
        geometry: { type: "Point", coordinates: point },
      });
    }
  }
  if (coords.length > 1) {
    features.push({
      type: "Feature",
      properties: { is_paused_draft: false },
      geometry: { type: "LineString", coordinates: coords },
    });
  }
  if (showPoints) {
    for (const point of coords) {
      features.push({
        type: "Feature",
        properties: { is_paused_draft: false },
        geometry: { type: "Point", coordinates: point },
      });
    }
  }
  source.setData({ type: "FeatureCollection", features });
}

function setBendPreview(
  map: maplibregl.Map,
  point: RoadPoint | null,
  color = "#0284C7"
) {
  const source = map.getSource("studioRoadBendPreview") as
    | maplibregl.GeoJSONSource
    | undefined;
  if (!source) return;
  if (map.getLayer("studio-road-bend-preview")) {
    map.setPaintProperty("studio-road-bend-preview", "circle-color", color);
  }
  if (!point) {
    source.setData(EMPTY_ROAD_FC);
    return;
  }
  source.setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: point },
      },
    ],
  });
}

function setDeletePreview(
  map: maplibregl.Map,
  deletePreview: RoadDeletePreview | null
) {
  const source = map.getSource("studioRoadDeletePreview") as
    | maplibregl.GeoJSONSource
    | undefined;
  if (!source) return;
  if (!deletePreview) {
    source.setData(EMPTY_ROAD_FC);
    return;
  }
  const features: GeoJSON.Feature[] = [];
  for (const seg of deletePreview.segments) {
    if (seg.length >= 2) {
      features.push({
        type: "Feature",
        properties: { kind: deletePreview.kind },
        geometry: { type: "LineString", coordinates: seg },
      });
    }
  }
  if (deletePreview.point) {
    features.push({
      type: "Feature",
      properties: { kind: deletePreview.kind },
      geometry: { type: "Point", coordinates: deletePreview.point },
    });
  }
  source.setData({ type: "FeatureCollection", features });
}

function syncRoadVerticesSource(
  map: maplibregl.Map,
  visibleRoads: readonly RoadFeature[],
  tool: RoadStudio["effectiveTool"],
  selectedId: string | null,
  connectSource: RoadStudio["connectSource"]
) {
  const src = map.getSource("studioRoadVertices") as
    | maplibregl.GeoJSONSource
    | undefined;
  if (!src) return;

  if (!tool || !visibleRoads.length) {
    src.setData(EMPTY_ROAD_FC);
    return;
  }

  const vertices = collectRoadVerticesWithJunctionInfo(
    visibleRoads,
    SHARED_JUNCTION_TOLERANCE_METERS
  );
  const features: GeoJSON.Feature[] = [];
  const hasDomMarkersForSelected =
    (tool === "place_point" || tool === "select" || tool === "remove") &&
    Boolean(selectedId);

  for (const v of vertices) {
    // Selected road renders interactive DOM handles on top in place_point, select & remove
    if (
      hasDomMarkersForSelected &&
      selectedId &&
      v.refs.some((r) => r.roadId === selectedId)
    ) {
      continue;
    }

    const isSource =
      tool === "connect" &&
      connectSource?.kind === "vertex" &&
      approxRoadDistanceMeters(connectSource.point, v.point) <=
        SHARED_JUNCTION_TOLERANCE_METERS;

    features.push({
      type: "Feature",
      properties: {
        roadId: v.roadId,
        vertexIndex: v.vertexIndex,
        is_endpoint: v.isEndpoint,
        is_junction: v.isJunction,
        attached_roads: v.attachedRoadCount,
        is_source: isSource,
        is_removable: tool === "remove",
      },
      geometry: {
        type: "Point",
        coordinates: v.point,
      },
    });
  }

  // If connectSource was placed along a segment (not on an existing vertex), render its anchor dot too
  if (tool === "connect" && connectSource && connectSource.kind === "segment") {
    features.push({
      type: "Feature",
      properties: {
        roadId: connectSource.roadId ?? "",
        vertexIndex: -1,
        is_endpoint: true,
        is_junction: false,
        attached_roads: 1,
        is_source: true,
        is_removable: false,
      },
      geometry: {
        type: "Point",
        coordinates: connectSource.point,
      },
    });
  }

  src.setData({ type: "FeatureCollection", features });
}

function setRoadsGeoJSON(map: maplibregl.Map, features: readonly RoadFeature[]) {
  const src = map.getSource("roads") as maplibregl.GeoJSONSource | undefined;
  if (!src) return;
  src.setData({
    type: "FeatureCollection",
    features: features as unknown as GeoJSON.Feature[],
  });
}

function metersForPixels(
  map: maplibregl.Map,
  screenPoint: { x: number; y: number },
  pixels: number
): number {
  const a = map.unproject([screenPoint.x, screenPoint.y]);
  const b = map.unproject([screenPoint.x + pixels, screenPoint.y]);
  const dist = approxRoadDistanceMeters([a.lng, a.lat], [b.lng, b.lat]);
  return Number.isFinite(dist) ? Math.max(0.5, Math.min(25, dist)) : 4;
}

function resolveCanvasRoadSnap(
  map: maplibregl.Map,
  e: maplibregl.MapMouseEvent,
  studio: RoadStudio
): RoadSnapTarget | null {
  const clickPoint: RoadPoint = [e.lngLat.lng, e.lngLat.lat];
  const visible = studio.visibleRoads;
  const activeTool = studio.effectiveTool;
  if (!visible.length) {
    return activeTool === "draw"
      ? {
          kind: "free",
          point: [
            Number(clickPoint[0].toFixed(7)),
            Number(clickPoint[1].toFixed(7)),
          ],
        }
      : null;
  }

  if (activeTool === "draw") {
    return resolveRoadSnapTarget(visible, clickPoint, {
      vertexSnapMeters: metersForPixels(map, e.point, 13),
      segmentSnapMeters: metersForPixels(map, e.point, 8),
      allowSegmentSnap: true,
      allowFreePoint: true,
    });
  }

  if (activeTool === "connect") {
    return resolveRoadSnapTarget(visible, clickPoint, {
      vertexSnapMeters: metersForPixels(map, e.point, 15),
      segmentSnapMeters: metersForPixels(map, e.point, 10),
      allowSegmentSnap: true,
      allowFreePoint: false,
    });
  }

  if (activeTool === "place_point" || activeTool === "select") {
    return resolveRoadSnapTarget(visible, clickPoint, {
      vertexSnapMeters: metersForPixels(map, e.point, 13),
      segmentSnapMeters: metersForPixels(map, e.point, 9),
      allowSegmentSnap: true,
      allowFreePoint: false,
    });
  }

  if (activeTool === "remove") {
    return resolveRoadSnapTarget(visible, clickPoint, {
      vertexSnapMeters: metersForPixels(map, e.point, 12),
      segmentSnapMeters: metersForPixels(map, e.point, 10),
      allowSegmentSnap: true,
      allowFreePoint: false,
    });
  }

  return null;
}

export function useRoadInteractions(
  mapRef: RefObject<maplibregl.Map | null>,
  ready: boolean,
  studio?: RoadStudio
) {
  const current = useRef(studio);
  current.current = studio;
  const points = studio?.points;
  const coords = studio?.coords;
  const visibleRoads = studio?.visibleRoads;
  const selectedId = studio?.selected?.properties.id ?? null;
  const connectSource = studio?.connectSource ?? null;
  const tool = studio?.effectiveTool ?? studio?.tool;
  const drawing = tool === "draw";
  const connecting = tool === "connect";
  const dragCleanup = useRef<(() => void) | null>(null);
  const hoveringMarkerRef = useRef(false);
  const frame = useRef<number | null>(null);

  // Sync GPU road vertices layer (with shared junction indicators) for all visible roads
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    syncRoadVerticesSource(
      map,
      visibleRoads ?? [],
      tool ?? null,
      selectedId,
      connectSource
    );
  }, [mapRef, ready, tool, visibleRoads, selectedId, connectSource]);

  // Helper: 60 FPS Shared Junction Drag (usable from both DOM markers AND direct GPU vertices)
  const beginSharedJunctionDragRef = useRef<
    | ((params: {
        map: maplibregl.Map;
        pointerEvent: PointerEvent;
        originPoint: RoadPoint;
        primaryRoadId: string;
        primaryVertexIndex: number;
        fromDomMarker?: {
          element: HTMLElement;
          marker: maplibregl.Marker;
        };
        pausedDraft?: RoadPoint[];
      }) => void)
    | null
  >(null);

  beginSharedJunctionDragRef.current = ({
    map,
    pointerEvent,
    originPoint,
    primaryRoadId,
    primaryVertexIndex,
    fromDomMarker,
    pausedDraft,
  }) => {
    const s = current.current;
    if (!s || dragCleanup.current) return;
    const baseVisible = s.visibleRoads;
    const attachedRefs: RoadVertexRef[] = findRoadVerticesAtPoint(
      baseVisible,
      originPoint,
      SHARED_JUNCTION_TOLERANCE_METERS
    );
    if (!attachedRefs.length) return;

    const canvas = map.getCanvas();
    const handlers = [map.dragPan, map.dragRotate, map.doubleClickZoom];
    let savedHandlerStates: boolean[] | null = null;
    const prevCursor = canvas.style.cursor;
    let moved = false;
    let finished = false;
    let rafId: number | null = null;
    let latestPoint: RoadPoint = [originPoint[0], originPoint[1]];
    let latestDropSnap: RoadSnapTarget | null = null;

    if (fromDomMarker) {
      try {
        fromDomMarker.element.setPointerCapture(pointerEvent.pointerId);
      } catch {
        // Ignore pointer capture errors on synthetic events
      }
    }

    const disableMapInteractions = () => {
      if (savedHandlerStates) return;
      savedHandlerStates = handlers.map((h) => h.isEnabled());
      handlers.forEach((h) => h.disable());
      canvas.style.cursor = "grabbing";
      setBendPreview(map, null);
      setDeletePreview(map, null);
    };

    const restoreMapInteractions = () => {
      if (savedHandlerStates) {
        handlers.forEach((h, k) =>
          savedHandlerStates![k] ? h.enable() : h.disable()
        );
        savedHandlerStates = null;
      }
      if (mapRef.current === map) {
        canvas.style.cursor = prevCursor;
        setBendPreview(map, null);
      }
    };

    const restoreUncommittedVisuals = () => {
      if (mapRef.current !== map) return;
      const latest = current.current;
      const latestVisible = latest?.visibleRoads ?? baseVisible;
      setRoadsGeoJSON(map, latestVisible);
      syncRoadVerticesSource(
        map,
        latestVisible,
        latest?.effectiveTool ?? null,
        latest?.selected?.properties.id ?? null,
        latest?.connectSource ?? null
      );
      if (fromDomMarker) {
        fromDomMarker.marker.setLngLat(originPoint);
      }
      if (latest?.coords) {
        preview(map, latest.coords, false, pausedDraft);
      }
    };

    const renderLiveFrame = () => {
      rafId = null;
      if (finished || mapRef.current !== map) return;
      const draggedFeatures = applyLiveJunctionDragToFeatures(
        baseVisible,
        attachedRefs,
        latestPoint
      );
      setRoadsGeoJSON(map, draggedFeatures);
      const latest = current.current;
      syncRoadVerticesSource(
        map,
        draggedFeatures,
        latest?.effectiveTool ?? null,
        latest?.selected?.properties.id ?? null,
        latest?.connectSource ?? null
      );
      if (fromDomMarker) {
        fromDomMarker.marker.setLngLat(latestPoint);
      }
      const selectedRoadId = latest?.selected?.properties.id ?? null;
      if (selectedRoadId) {
        const draggedSelected = draggedFeatures.find(
          (f) => f.properties.id === selectedRoadId
        );
        if (draggedSelected) {
          preview(
            map,
            draggedSelected.geometry.coordinates as RoadPoint[],
            false,
            pausedDraft
          );
        }
      }
      if (latestDropSnap && latestDropSnap.kind !== "free") {
        setBendPreview(
          map,
          latestDropSnap.point,
          latestDropSnap.kind === "vertex" ? "#059669" : "#2563EB"
        );
      } else {
        setBendPreview(map, null);
      }
    };

    const updateFromEvent = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const screenPt = {
        x: ev.clientX - rect.left,
        y: ev.clientY - rect.top,
      };
      const { lng, lat } = map.unproject([screenPt.x, screenPt.y]);
      const cursorPt: RoadPoint = [lng, lat];
      const dropSnap = resolveDragDropSnapTarget(
        baseVisible,
        cursorPt,
        attachedRefs,
        {
          vertexSnapMeters: metersForPixels(map, screenPt, 11),
          segmentSnapMeters: metersForPixels(map, screenPt, 7),
        }
      );
      latestDropSnap = dropSnap;
      latestPoint =
        dropSnap && dropSnap.kind !== "free" ? dropSnap.point : cursorPt;
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerEvent.pointerId || finished) return;
      if (!moved) {
        if (
          Math.hypot(
            ev.clientX - pointerEvent.clientX,
            ev.clientY - pointerEvent.clientY
          ) < 4
        ) {
          return;
        }
        moved = true;
        disableMapInteractions();
      }
      ev.preventDefault();
      updateFromEvent(ev);
      if (rafId === null) {
        rafId = requestAnimationFrame(renderLiveFrame);
      }
    };

    const detachListeners = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      if (fromDomMarker) {
        fromDomMarker.element.removeEventListener("lostpointercapture", onCancel);
      }
      dragCleanup.current = null;
      hoveringMarkerRef.current = false;
      restoreMapInteractions();
    };

    const finishDrag = (commit: boolean, upEvent?: PointerEvent) => {
      if (finished) return;
      finished = true;
      if (commit && moved && upEvent) {
        updateFromEvent(upEvent);
      }
      detachListeners();

      if (!moved) {
        // Short click (< 4px):
        // - From DOM marker: select vertex cleanly (DOM click is stopped from reaching canvas)
        // - From GPU canvas: do NOT suppress canvas click so handleRoadClick selects road/vertex naturally
        if (commit && fromDomMarker) {
          suppressRoadCanvasClicks(map, 160);
          current.current?.selectRoadVertex(primaryRoadId, primaryVertexIndex);
        }
        return;
      }

      // Real drag (>= 4px): always suppress trailing canvas click
      suppressRoadCanvasClicks(map, 220);

      if (!commit) {
        restoreUncommittedVisuals();
        return;
      }

      const latest = current.current;
      if (!latest) {
        restoreUncommittedVisuals();
        return;
      }

      // Render final frame synchronously before committing to prevent any 1-frame snap-back
      const finalFeatures = applyLiveJunctionDragToFeatures(
        baseVisible,
        attachedRefs,
        latestPoint
      );
      setRoadsGeoJSON(map, finalFeatures);

      const movedOk = latest.moveSharedJunction(
        attachedRefs,
        latestPoint,
        latestDropSnap
      );
      if (movedOk) {
        latest.selectRoadVertex(primaryRoadId, primaryVertexIndex);
      } else {
        // No-op or collapse prevented: restore source "roads" cleanly from visibleRoads
        restoreUncommittedVisuals();
      }
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerEvent.pointerId) return;
      finishDrag(true, ev);
    };

    const onCancel = (ev: Event) => {
      if (ev instanceof PointerEvent && ev.pointerId !== pointerEvent.pointerId) {
        return;
      }
      finishDrag(false);
    };

    dragCleanup.current = () => finishDrag(false);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    if (fromDomMarker) {
      fromDomMarker.element.addEventListener("lostpointercapture", onCancel);
    }
  };

  // Direct GPU vertex drag on MapLibre canvas in `select` & `place_point` (just like Walkway node dragging)
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || (tool !== "select" && tool !== "place_point")) {
      return;
    }

    const canvas = map.getCanvas();
    const onCanvasPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || ev.shiftKey || dragCleanup.current) return;
      const s = current.current;
      if (!s || !s.visibleRoads.length) return;
      if (ev.target !== canvas) return;

      const rect = canvas.getBoundingClientRect();
      const screenPt = {
        x: ev.clientX - rect.left,
        y: ev.clientY - rect.top,
      };
      const ll = map.unproject([screenPt.x, screenPt.y]);
      const clickPt: RoadPoint = [ll.lng, ll.lat];
      const snap = resolveRoadSnapTarget(s.visibleRoads, clickPt, {
        vertexSnapMeters: metersForPixels(map, screenPt, 13),
        allowSegmentSnap: false,
        allowFreePoint: false,
      });
      if (!snap || snap.kind !== "vertex") return;

      const pausedDraft =
        s.effectiveTool === "select" && s.points.length > 0
          ? s.points
          : undefined;
      beginSharedJunctionDragRef.current?.({
        map,
        pointerEvent: ev,
        originPoint: snap.point,
        primaryRoadId: snap.roadId,
        primaryVertexIndex: snap.vertexIndex,
        pausedDraft,
      });
    };

    canvas.addEventListener("pointerdown", onCanvasPointerDown);
    return () => {
      canvas.removeEventListener("pointerdown", onCanvasPointerDown);
    };
  }, [mapRef, ready, tool]);

  // Hover highlight + live snap/bend-point/delete preview for draw / connect / place_point / select / remove
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !tool) {
      if (ready && map) {
        dragCleanup.current?.();
        setBendPreview(map, null);
        setDeletePreview(map, null);
        if (map.getLayer("studio-road-hover")) {
          map.setFilter("studio-road-hover", ["==", ["get", "id"], ""]);
        }
        map.getCanvas().style.cursor = "";
        map.dragPan.enable();
        map.dragRotate.enable();
        map.doubleClickZoom.enable();
      }
      return;
    }

    const canvas = map.getCanvas();
    if (map.getLayer("studio-road-hover")) {
      const hoverColor =
        tool === "remove"
          ? "#DC2626"
          : tool === "place_point"
            ? "#0284C7"
            : "#2563EB";
      map.setPaintProperty("studio-road-hover", "line-color", hoverColor);
    }

    let hovered = "";
    let raf: number | null = null;

    const highlight = (id: string) => {
      if (id === hovered) return;
      hovered = id;
      if (mapRef.current !== map || !map.getLayer("studio-road-hover")) return;
      map.setFilter("studio-road-hover", ["==", ["get", "id"], id]);
    };

    const defaultCursor =
      tool === "draw" || tool === "connect" || tool === "place_point"
        ? "crosshair"
        : "";

    const leave = () => {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
      highlight("");
      setBendPreview(map, null);
      setDeletePreview(map, null);
      if (mapRef.current === map) {
        canvas.style.cursor = defaultCursor;
      }
    };

    const move = (event: maplibregl.MapMouseEvent) => {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        raf = null;
        const s = current.current;
        if (
          !s ||
          dragCleanup.current ||
          hoveringMarkerRef.current ||
          mapRef.current !== map
        ) {
          highlight("");
          setBendPreview(map, null);
          if (!hoveringMarkerRef.current) {
            setDeletePreview(map, null);
          }
          return;
        }

        if (tool === "draw") {
          setDeletePreview(map, null);
          const snap = resolveCanvasRoadSnap(map, event, s);
          if (snap && snap.kind !== "free") {
            highlight(snap.roadId);
            setBendPreview(
              map,
              snap.point,
              snap.kind === "vertex" ? "#059669" : "#2563EB"
            );
            canvas.style.cursor = "pointer";
          } else {
            highlight("");
            setBendPreview(map, null);
            canvas.style.cursor = "crosshair";
          }
          return;
        }

        if (tool === "connect") {
          setDeletePreview(map, null);
          const snap = resolveCanvasRoadSnap(map, event, s);
          if (snap && snap.kind !== "free") {
            highlight(snap.roadId);
            setBendPreview(
              map,
              snap.point,
              snap.kind === "vertex" ? "#059669" : "#2563EB"
            );
            canvas.style.cursor = "pointer";
          } else {
            highlight("");
            setBendPreview(map, null);
            canvas.style.cursor = "crosshair";
          }
          return;
        }

        if (tool === "select") {
          setDeletePreview(map, null);
          const snap = resolveCanvasRoadSnap(map, event, s);
          if (snap?.kind === "vertex") {
            const attached = findRoadVerticesAtPoint(
              s.visibleRoads,
              snap.point,
              SHARED_JUNCTION_TOLERANCE_METERS
            );
            highlight(snap.roadId);
            setBendPreview(
              map,
              snap.point,
              attached.length >= 2 ? "#059669" : "#2563EB"
            );
            canvas.style.cursor = "grab";
            return;
          }
          const id =
            hitRoad(map, event) ??
            (snap?.kind === "segment" ? snap.roadId : null);
          highlight(id ?? "");
          setBendPreview(map, null);
          canvas.style.cursor = id ? "pointer" : "";
          return;
        }

        if (tool === "place_point") {
          setDeletePreview(map, null);
          const snap = resolveCanvasRoadSnap(map, event, s);
          if (snap?.kind === "vertex") {
            const attached = findRoadVerticesAtPoint(
              s.visibleRoads,
              snap.point,
              SHARED_JUNCTION_TOLERANCE_METERS
            );
            highlight(snap.roadId);
            setBendPreview(
              map,
              snap.point,
              attached.length >= 2 ? "#059669" : "#2563EB"
            );
            canvas.style.cursor = "grab";
            return;
          }
          const id =
            hitRoad(map, event) ??
            (snap?.kind === "segment" ? snap.roadId : null);
          if (!id) {
            highlight("");
            setBendPreview(map, null);
            canvas.style.cursor = "crosshair";
            return;
          }
          const feature = s.visibleRoads.find((f) => f.properties.id === id);
          const roadCoords = feature?.geometry.coordinates as
            | RoadPoint[]
            | undefined;
          const match = roadCoords
            ? findNearestRoadSegment(roadCoords, [
                event.lngLat.lng,
                event.lngLat.lat,
              ])
            : null;
          highlight(id);
          if (match && !match.tooCloseToVertex) {
            setBendPreview(map, match.point, "#0284C7");
            canvas.style.cursor = "copy";
          } else {
            setBendPreview(map, null);
            canvas.style.cursor = match ? "not-allowed" : "crosshair";
          }
          return;
        }

        // tool === "remove": highlight exact vertex/junction (+ incident segments) OR single hovered segment
        highlight("");
        setBendPreview(map, null);
        const snap = resolveCanvasRoadSnap(map, event, s);
        if (snap?.kind === "vertex") {
          const delPreview = computeRoadDeletePreview(
            s.visibleRoads,
            { kind: "vertex", point: snap.point },
            SHARED_JUNCTION_TOLERANCE_METERS
          );
          setDeletePreview(map, delPreview);
          canvas.style.cursor = delPreview ? "pointer" : "";
          return;
        }

        if (snap?.kind === "segment") {
          const delPreview = computeRoadDeletePreview(s.visibleRoads, {
            kind: "segment",
            roadId: snap.roadId,
            segmentIndex: snap.segmentIndex,
          });
          setDeletePreview(map, delPreview);
          canvas.style.cursor = delPreview ? "pointer" : "";
          return;
        }

        const hitId = hitRoad(map, event);
        if (hitId) {
          const feature = s.visibleRoads.find((f) => f.properties.id === hitId);
          const roadCoords = feature?.geometry.coordinates as
            | RoadPoint[]
            | undefined;
          const match = roadCoords
            ? findNearestRoadSegment(roadCoords, [
                event.lngLat.lng,
                event.lngLat.lat,
              ])
            : null;
          if (match) {
            const delPreview = computeRoadDeletePreview(s.visibleRoads, {
              kind: "segment",
              roadId: hitId,
              segmentIndex: match.segmentIndex,
            });
            setDeletePreview(map, delPreview);
            canvas.style.cursor = "pointer";
            return;
          }
        }

        setDeletePreview(map, null);
        canvas.style.cursor = "";
      });
    };

    map.on("mousemove", move);
    map.on("mouseout", leave);
    map.on("movestart", leave);
    map.on("click", leave);
    window.addEventListener("blur", leave);
    return () => {
      leave();
      map.off("mousemove", move);
      map.off("mouseout", leave);
      map.off("movestart", leave);
      map.off("click", leave);
      window.removeEventListener("blur", leave);
      if (mapRef.current === map) {
        canvas.style.cursor = "";
        map.dragPan.enable();
        map.dragRotate.enable();
        map.doubleClickZoom.enable();
      }
    };
  }, [mapRef, ready, tool]);

  // Draft/Connect live rubber-band line preview + interactive vertex/midpoint markers for place_point, select & remove
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !points) {
      if (ready && map) {
        preview(map, []);
        setBendPreview(map, null);
        setDeletePreview(map, null);
      }
      return;
    }

    const pausedDraft =
      tool === "select" && points.length > 0 ? points : undefined;
    const markers: maplibregl.Marker[] = [];
    const cancelFrame = () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };

    const move = (event: maplibregl.MapMouseEvent) => {
      const s = current.current;
      if (!s) return;

      if (drawing && points.length) {
        const snap = resolveCanvasRoadSnap(map, event, s);
        const cursorPt: RoadPoint = snap
          ? snap.point
          : [event.lngLat.lng, event.lngLat.lat];
        cancelFrame();
        frame.current = requestAnimationFrame(() => {
          frame.current = null;
          preview(map, [...points, cursorPt], true);
        });
        return;
      }

      if (connecting && connectSource) {
        const snap = resolveCanvasRoadSnap(map, event, s);
        const cursorPt: RoadPoint =
          snap && snap.kind !== "free"
            ? snap.point
            : [event.lngLat.lng, event.lngLat.lat];
        cancelFrame();
        frame.current = requestAnimationFrame(() => {
          frame.current = null;
          preview(map, [connectSource.point, cursorPt], true);
        });
      }
    };

    const resetPreview = () => {
      cancelFrame();
      if (mapRef.current !== map) return;
      if (drawing) {
        preview(map, points, true);
      } else if (connecting) {
        preview(map, connectSource ? [connectSource.point] : [], true);
      }
    };

    if (drawing) {
      preview(map, points, true);
    } else if (connecting) {
      preview(map, connectSource ? [connectSource.point] : [], true);
    } else {
      preview(map, coords ?? [], false, pausedDraft);
    }

    if (drawing || (connecting && connectSource)) {
      map.on("mousemove", move);
      map.on("mouseout", resetPreview);
      window.addEventListener("blur", resetPreview);
    }

    function markerAt(point: RoadPoint, midpoint: boolean, i: number) {
      const element = document.createElement("button");
      element.type = "button";
      const isRemoveTool = tool === "remove";
      const isActiveVertex = current.current?.vertex === i;
      const attached =
        !midpoint && visibleRoads
          ? findRoadVerticesAtPoint(
              visibleRoads,
              point,
              SHARED_JUNCTION_TOLERANCE_METERS
            )
          : [];
      const distinctRoads = new Set(attached.map((r) => r.roadId)).size;
      const isJunction = !midpoint && (distinctRoads >= 2 || attached.length >= 2);

      if (isRemoveTool) {
        element.title = isJunction
          ? `คลิกเพื่อลบจุดเชื่อมร่วม (${distinctRoads} เส้น) พร้อมช่วงที่ติดอยู่`
          : "คลิกเพื่อลบจุดนี้";
        element.setAttribute("aria-label", "ลบจุด " + (i + 1));
        element.style.cssText =
          "touch-action:none;border-radius:50%;box-shadow:0 1px 4px #0003;" +
          (isJunction
            ? "width:19px;height:19px;border:2.5px solid #BE123C;background:#FFE4E6;cursor:pointer;"
            : "width:17px;height:17px;border:2px solid #BE123C;background:#FFE4E6;cursor:pointer;");
      } else {
        const accent = isJunction ? "#059669" : "#0284C7";
        element.title = midpoint
          ? "คลิกเพื่อแทรกจุดกลาง"
          : isJunction
            ? `จุดเชื่อมร่วม (${distinctRoads} เส้น) — ลากเพื่อยืดทุกเส้นพร้อมกัน หรือกด Delete เพื่อลบ`
            : "ลากเพื่อดัดแนว หรือเลือกแล้วกด Delete";
        element.setAttribute(
          "aria-label",
          midpoint ? "แทรกจุดกลาง" : "จุดหักเลี้ยว " + (i + 1)
        );
        element.style.cssText =
          `touch-action:none;border-radius:50%;border:${isJunction ? "2.5px" : "2px"} solid ${accent};box-shadow:0 1px 4px #0003;` +
          (midpoint
            ? "width:12px;height:12px;background:#E0F2FE;cursor:copy;"
            : `width:${isJunction ? "19px" : "17px"};height:${isJunction ? "19px" : "17px"};cursor:grab;background:${
                isActiveVertex ? accent : isJunction ? "#ECFDF5" : "#FFFFFF"
              };`);
      }

      // Strictly block marker pointer/mouse/click events from bubbling into map canvas
      for (const name of ["click", "dblclick", "mousedown", "touchstart"]) {
        element.addEventListener(name, (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
      }
      element.addEventListener("pointerenter", () => {
        hoveringMarkerRef.current = true;
        setBendPreview(map!, null);
        if (isRemoveTool && !midpoint && current.current) {
          const delPreview = computeRoadDeletePreview(
            current.current.visibleRoads,
            { kind: "vertex", point },
            SHARED_JUNCTION_TOLERANCE_METERS
          );
          setDeletePreview(map!, delPreview);
        }
      });
      element.addEventListener("pointerleave", () => {
        hoveringMarkerRef.current = false;
        if (isRemoveTool) {
          setDeletePreview(map!, null);
        }
      });

      const marker = new maplibregl.Marker({ element })
        .setLngLat(point)
        .addTo(map!);
      markers.push(marker);

      element.addEventListener("pointerdown", (e) => {
        const s = current.current;
        if (!map || !coords || !s || e.button !== 0 || dragCleanup.current) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();

        // Remove mode: delete vertex or shared junction without letting click bubble to canvas
        if (isRemoveTool) {
          suppressRoadCanvasClicks(map, 220);
          setDeletePreview(map, null);
          s.deleteVertexOrJunction(point);
          return;
        }

        if (midpoint) {
          suppressRoadCanvasClicks(map, 200);
          const next = coords.slice();
          next.splice(i, 0, point);
          s.update({ coordinates: next });
          s.setVertex(i);
          return;
        }

        // Shared-junction 60 FPS drag in `place_point` or `select`
        const activeRoadId = s.selected?.properties.id;
        if (!activeRoadId) return;
        beginSharedJunctionDragRef.current?.({
          map,
          pointerEvent: e,
          originPoint: point,
          primaryRoadId: activeRoadId,
          primaryVertexIndex: i,
          fromDomMarker: { element, marker },
          pausedDraft,
        });
      });
    }

    if ((tool === "place_point" || tool === "select") && coords) {
      for (let i = 1; i < coords.length; i++) {
        const [x, y] = coords[i - 1],
          [u, v] = coords[i];
        markerAt([(x + u) / 2, (y + v) / 2], true, i);
      }
      coords.forEach((pt, i) => markerAt(pt, false, i));
    } else if (tool === "remove" && coords) {
      coords.forEach((pt, i) => markerAt(pt, false, i));
    }

    return () => {
      dragCleanup.current?.();
      cancelFrame();
      hoveringMarkerRef.current = false;
      map.off("mousemove", move);
      map.off("mouseout", resetPreview);
      window.removeEventListener("blur", resetPreview);
      markers.forEach((marker) => marker.remove());
      if (mapRef.current === map) {
        preview(map, []);
        setBendPreview(map, null);
        setDeletePreview(map, null);
      }
    };
  }, [
    ready,
    mapRef,
    drawing,
    connecting,
    connectSource,
    tool,
    points,
    coords,
    visibleRoads,
    studio?.vertex,
  ]);

  return current;
}

function hitRoad(
  map: maplibregl.Map,
  e: maplibregl.MapMouseEvent
): string | null {
  const { x, y } = e.point;
  const options = { layers: visualRoadLayerIds };
  const hit =
    map.queryRenderedFeatures(e.point, options)[0] ??
    map.queryRenderedFeatures(
      [
        [x - 6, y - 6],
        [x + 6, y + 6],
      ],
      options
    )[0];
  return hit?.properties?.id ?? null;
}

export function handleRoadClick(
  map: maplibregl.Map,
  e: maplibregl.MapMouseEvent,
  studio: RoadStudio
) {
  const suppressUntil = suppressCanvasClickUntilByMap.get(map) ?? 0;
  if (performance.now() < suppressUntil) return;
  // A press on a marker followed by release on the canvas can click their shared parent.
  if (e.originalEvent.target !== map.getCanvas() || e.originalEvent.detail > 1) {
    return;
  }
  const snap = resolveCanvasRoadSnap(map, e, studio);
  studio.click(
    [e.lngLat.lng, e.lngLat.lat],
    studio.effectiveTool === "draw" ? null : hitRoad(map, e),
    snap
  );
}
