import { useEffect, useRef, type RefObject } from "react";
import * as maplibregl from "maplibre-gl";
import type { RoadStudio } from "../admin/RoadStudio";
import {
  findNearestRoadSegment,
  visualRoadLayerIds,
  type RoadPoint,
} from "@/lib/visualRoads";

const EMPTY_ROAD_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

// Per-map timestamp to suppress stray canvas clicks right after a vertex drag
// or single-vertex removal (prevents click bubbling from deleting/inserting twice).
const suppressCanvasClickUntilByMap = new WeakMap<maplibregl.Map, number>();

function suppressRoadCanvasClicks(map: maplibregl.Map, ms = 200) {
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
    paint: { "line-color": "#2563EB", "line-width": 4, "line-opacity": 0.95 },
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
    },
  },
  {
    id: "studio-road-bend-preview",
    type: "circle",
    source: "studioRoadBendPreview",
    paint: {
      "circle-radius": 6,
      "circle-color": "#0284C7",
      "circle-stroke-width": 2.5,
      "circle-stroke-color": "#FFFFFF",
      "circle-opacity": 0.95,
    },
  },
];

function preview(map: maplibregl.Map, coords: RoadPoint[], draft = false) {
  const source = map.getSource("studioRoad") as
    | maplibregl.GeoJSONSource
    | undefined;
  if (!source) return;
  const features: GeoJSON.Feature[] = [];
  if (coords.length > 1) {
    features.push({
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: coords },
    });
  }
  if (draft) {
    for (const point of coords) {
      features.push({
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: point },
      });
    }
  }
  source.setData({ type: "FeatureCollection", features });
}

function setBendPreview(map: maplibregl.Map, point: RoadPoint | null) {
  const source = map.getSource("studioRoadBendPreview") as
    | maplibregl.GeoJSONSource
    | undefined;
  if (!source) return;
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

export function useRoadInteractions(
  mapRef: RefObject<maplibregl.Map | null>,
  ready: boolean,
  studio?: RoadStudio
) {
  const current = useRef(studio);
  current.current = studio;
  const points = studio?.points;
  const coords = studio?.coords;
  const drawing = studio?.tool === "draw";
  const tool = studio?.tool;
  const dragCleanup = useRef<(() => void) | null>(null);
  const hoveringMarkerRef = useRef(false);
  const frame = useRef<number | null>(null);

  // Hover highlight + live bend-point preview for select / add_bend / remove
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !tool || tool === "draw") {
      if (ready && map) {
        setBendPreview(map, null);
        if (map.getLayer("studio-road-hover")) {
          map.setFilter("studio-road-hover", ["==", ["get", "id"], ""]);
        }
      }
      return;
    }

    const canvas = map.getCanvas();
    if (map.getLayer("studio-road-hover")) {
      const hoverColor =
        tool === "remove"
          ? "#DC2626"
          : tool === "add_bend"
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

    const leave = () => {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
      highlight("");
      setBendPreview(map, null);
      if (mapRef.current === map) {
        canvas.style.cursor = tool === "add_bend" ? "crosshair" : "";
      }
    };

    const move = (event: maplibregl.MapMouseEvent) => {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        raf = null;
        if (
          dragCleanup.current ||
          hoveringMarkerRef.current ||
          mapRef.current !== map
        ) {
          highlight("");
          setBendPreview(map, null);
          return;
        }
        const id = hitRoad(map, event);
        if (tool === "add_bend") {
          if (!id) {
            highlight("");
            setBendPreview(map, null);
            canvas.style.cursor = "crosshair";
            return;
          }
          const feature = current.current?.all.find(
            (f) => f.properties.id === id
          );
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
            setBendPreview(map, match.point);
            canvas.style.cursor = "copy";
          } else {
            setBendPreview(map, null);
            canvas.style.cursor = match ? "not-allowed" : "crosshair";
          }
          return;
        }

        setBendPreview(map, null);
        const showId =
          tool === "remove"
            ? (id ?? "")
            : id && id !== current.current?.selected?.properties.id
              ? id
              : "";
        highlight(showId);
        canvas.style.cursor = id ? "pointer" : "";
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
      }
    };
  }, [mapRef, ready, tool]);

  // Draft line preview + interactive vertex/midpoint markers for select / add_bend / remove
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !points) return;
    const markers: maplibregl.Marker[] = [];
    const cancelFrame = () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
    const move = (event: maplibregl.MapMouseEvent) => {
      if (!drawing || !points.length) return;
      const { lng, lat } = event.lngLat;
      cancelFrame();
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        preview(map, [...points, [lng, lat]], true);
      });
    };
    const resetPreview = () => {
      cancelFrame();
      if (mapRef.current === map) preview(map, points, true);
    };
    preview(map, drawing ? points : coords ?? [], drawing);
    if (drawing) {
      map.on("mousemove", move);
      map.on("mouseout", resetPreview);
      window.addEventListener("blur", resetPreview);
    }

    function markerAt(point: RoadPoint, midpoint: boolean, i: number) {
      const element = document.createElement("button");
      element.type = "button";
      const isRemoveTool = tool === "remove";
      const isAddBendTool = tool === "add_bend";
      const isActiveVertex = current.current?.vertex === i;
      const lockedMinVertices = (coords?.length ?? 0) <= 2;

      if (isRemoveTool) {
        element.title = lockedMinVertices
          ? "ลบไม่ได้ (ถนนต้องมีอย่างน้อย 2 จุด)"
          : "คลิกเพื่อลบจุดหักเลี้ยวนี้";
        element.setAttribute("aria-label", "ลบจุดหักเลี้ยว " + (i + 1));
        element.style.cssText =
          "touch-action:none;border-radius:50%;box-shadow:0 1px 4px #0003;width:17px;height:17px;" +
          (lockedMinVertices
            ? "border:2px solid #94A3B8;background:#E2E8F0;cursor:not-allowed;"
            : "border:2px solid #BE123C;background:#FFE4E6;cursor:pointer;");
      } else {
        const accent = isAddBendTool ? "#0284C7" : "#2563EB";
        element.title = midpoint
          ? "เพิ่มจุดกลาง"
          : isAddBendTool
            ? "ลากเพื่อดัดแนวจุดหักเลี้ยว"
            : "ลากเพื่อดัดแนว หรือเลือกแล้วกด Delete";
        element.setAttribute(
          "aria-label",
          midpoint ? "เพิ่มจุดกลาง" : "จุดหักเลี้ยว " + (i + 1)
        );
        element.style.cssText =
          `touch-action:none;border-radius:50%;border:2px solid ${accent};box-shadow:0 1px 4px #0003;` +
          (midpoint
            ? "width:12px;height:12px;background:#DBEAFE;cursor:copy;"
            : `width:17px;height:17px;cursor:grab;background:${isActiveVertex ? accent : "#FFFFFF"};`);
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
      });
      element.addEventListener("pointerleave", () => {
        hoveringMarkerRef.current = false;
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

        // Remove mode: delete single vertex without letting click bubble to road removal
        if (isRemoveTool) {
          suppressRoadCanvasClicks(map, 220);
          s.removeVertexAt(i);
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

        // Drag vertex (works in both `select` and `add_bend`)
        setBendPreview(map, null);
        element.setPointerCapture(e.pointerId);
        const handlers = [map.dragPan, map.dragRotate, map.doubleClickZoom];
        const saved = handlers.map((h) => h.isEnabled());
        handlers.forEach((h) => h.disable());
        const canvas = map.getCanvas();
        const next = coords.slice();
        let moved = false;

        const onMove = (ev: PointerEvent) => {
          if (ev.pointerId !== e.pointerId) return;
          if (
            !moved &&
            Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 2
          ) {
            return;
          }
          moved = true;
          const rect = canvas.getBoundingClientRect();
          const { lng, lat } = map.unproject([
            ev.clientX - rect.left,
            ev.clientY - rect.top,
          ]);
          next[i] = [lng, lat];
          if (frame.current === null) {
            frame.current = requestAnimationFrame(() => {
              frame.current = null;
              marker.setLngLat(next[i]);
              preview(map, next);
            });
          }
        };

        const cleanup = () => {
          cancelFrame();
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", release);
          window.removeEventListener("pointercancel", cancel);
          element.removeEventListener("lostpointercapture", cancel);
          window.removeEventListener("blur", cancel);
          handlers.forEach((h, k) => (saved[k] ? h.enable() : h.disable()));
          dragCleanup.current = null;
          hoveringMarkerRef.current = false;
          if (mapRef.current === map) {
            marker.setLngLat(point);
            preview(map, coords);
            setBendPreview(map, null);
          }
        };

        const cancel = (ev: Event) => {
          if (ev instanceof PointerEvent && ev.pointerId !== e.pointerId) return;
          suppressRoadCanvasClicks(map, 200);
          cleanup();
        };

        const release = (ev: PointerEvent) => {
          if (ev.pointerId !== e.pointerId) return;
          onMove(ev);
          suppressRoadCanvasClicks(map, 220);
          cleanup();
          const latest = current.current;
          if (latest?.coords !== coords) return;
          latest.setVertex(i);
          if (moved) latest.update({ coordinates: next });
        };

        dragCleanup.current = cleanup;
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", release);
        window.addEventListener("pointercancel", cancel);
        element.addEventListener("lostpointercapture", cancel);
        window.addEventListener("blur", cancel);
      });
    }

    if (tool === "select" && coords) {
      for (let i = 1; i < coords.length; i++) {
        const [x, y] = coords[i - 1],
          [u, v] = coords[i];
        markerAt([(x + u) / 2, (y + v) / 2], true, i);
      }
      coords.forEach((pt, i) => markerAt(pt, false, i));
    } else if ((tool === "add_bend" || tool === "remove") && coords) {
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
      }
    };
  }, [ready, mapRef, drawing, tool, points, coords, studio?.vertex]);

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
  studio.click(
    [e.lngLat.lng, e.lngLat.lat],
    studio.tool === "draw" ? null : hitRoad(map, e)
  );
}
