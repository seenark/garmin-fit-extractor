import type { StyleSpecification } from "maplibre-gl";

/** Geographic extent of the Route Shape unit square (margins included). Owner-only data from the API; it only ever lives in this browser tab. */
export interface MapFrame { north: number; south: number; west: number; east: number }

export type MapUnavailableReason = "no_gps" | "outside_coverage" | "tiles_unavailable";
export type MapFrameResponse =
  | { status: "available"; frame: MapFrame; tilesUrl: string }
  | { status: "unavailable"; reason: MapUnavailableReason };

/**
 * A white-on-transparent raster of the roads and buildings around a route. Its edges sit at these Route Shape unit coordinates, so the SVG
 * renderer can place it with the same scale and offset as the route line. It reaches well beyond 0..1 so it covers any route box aspect.
 */
export interface MapContextImage {
  /** `data:image/png` URL. */
  href: string;
  /** The same PNG as `href`, set when freshly rendered. The inline Replay points at an object URL of it so frames do not re-parse the data URL. */
  blob?: Blob;
  unit: { x0: number; y0: number; x1: number; y1: number };
}

/** The raster covers this part of the unit plane: a square around the route, three quarters of the route's size beyond each side. */
export const MAP_UNIT_EXTENT = { x0: -.75, y0: -.75, x1: 1.75, y1: 1.75 } as const;
/** Side of the square raster in pixels. */
export const MAP_RASTER_PX = 2400;
const MIN_RASTER_PX = 256;

/** Raster side for a map drawn in a cell `cellPx` output pixels wide: twice the cell so it stays crisp, within [256, MAP_RASTER_PX]. */
export function mapRasterPx(cellPx: number): number {
  return Math.min(MAP_RASTER_PX, Math.max(MIN_RASTER_PX, Math.round(2 * cellPx)));
}
const TILE_SIZE = 512; // MapLibre world size at zoom z is 512 * 2^z pixels
const MAX_ZOOM = 24;
const RENDER_TIMEOUT_MS = 30_000;

/**
 * Camera that puts the edges of a square canvas of MAP_RASTER_PX pixels exactly at `extent` in the frame's unit plane. The frame is equirectangular
 * and Web Mercator is conformal, so across a run-sized area both are the same square; the span is matched on the longitude axis.
 */
export function mapCamera(frame: MapFrame, extent: { x0: number; y0: number; x1: number; y1: number } = MAP_UNIT_EXTENT): { center: [number, number]; zoom: number } {
  const lonSpan = (extent.x1 - extent.x0) * (frame.east - frame.west);
  return {
    center: [frame.west + (extent.x0 + extent.x1) / 2 * (frame.east - frame.west), frame.north - (extent.y0 + extent.y1) / 2 * (frame.north - frame.south)],
    zoom: Math.log2(360 * MAP_RASTER_PX / (TILE_SIZE * lonSpan)),
  };
}

const ROAD_KIND = ["coalesce", ["get", "kind"], ["get", "pmap:kind"]] as const; // `pmap:kind` is the older Protomaps schema's name
const INK = "#fff";

/** Roads and buildings of the Protomaps basemap, white on transparent. No symbol layers, so no text, glyphs or sprites. */
function mapStyle(tilesUrl: string): StyleSpecification {
  return {
    version: 8,
    sources: { basemap: { type: "vector", url: `pmtiles://${new URL(tilesUrl, location.origin).href}` } },
    layers: [
      { id: "buildings", type: "fill", source: "basemap", "source-layer": "buildings", paint: { "fill-color": INK, "fill-opacity": .45 } },
      {
        id: "roads", type: "line", source: "basemap", "source-layer": "roads",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["!=", ROAD_KIND as never, "rail"], ["!=", ROAD_KIND as never, "ferry"]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": INK,
          "line-width": ["match", ROAD_KIND as never, "highway", 9, "major_road", 7, "medium_road", 5.5, "minor_road", 4, "path", 2, 3.5],
        },
      },
    ],
  };
}

let protocolReady = false;

/** MapLibre with the `pmtiles:` protocol registered, fetched on first use. */
export async function loadMapLibre() {
  const [{ default: maplibre }, { Protocol }] = await Promise.all([import("maplibre-gl"), import("pmtiles")]);
  if (!protocolReady) {
    maplibre.addProtocol("pmtiles", new Protocol().tile);
    protocolReady = true;
  }
  return maplibre;
}

/**
 * Draws the map around `frame` from the same-origin PMTiles file and returns it as a Map Context image. MapLibre and PMTiles are fetched
 * here, on first use, so they cost nothing until someone switches Map Context on.
 */
export async function renderMapContext(frame: MapFrame, tilesUrl: string, px = MAP_RASTER_PX): Promise<MapContextImage> {
  const maplibre = await loadMapLibre();
  const container = document.createElement("div");
  container.setAttribute("aria-hidden", "true");
  // The container and camera stay at MAP_RASTER_PX so style widths, zoom and tiles match the full-size look; pixelRatio scales the canvas down to px.
  container.style.cssText = `position:fixed;left:-10000px;top:0;width:${MAP_RASTER_PX}px;height:${MAP_RASTER_PX}px;visibility:hidden;pointer-events:none`;
  document.body.append(container);
  const { center, zoom } = mapCamera(frame);
  const map = new maplibre.Map({
    container, style: mapStyle(tilesUrl), center, zoom, bearing: 0, pitch: 0, maxZoom: MAX_ZOOM,
    interactive: false, attributionControl: false, fadeDuration: 0,
    pixelRatio: (px + .5) / MAP_RASTER_PX, // the half pixel keeps floor/round of container * ratio at exactly px
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  try {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const timer = setTimeout(() => reject(new Error("map render timed out")), RENDER_TIMEOUT_MS);
    map.on("error", (event) => reject(event.error));
    map.once("idle", () => resolve());
    await promise.finally(() => clearTimeout(timer));
    const canvas = map.getCanvas();
    if (canvas.width !== px || canvas.height !== px) throw new Error(`map canvas is ${canvas.width}x${canvas.height}, expected ${px}x${px}`);
    const encoded = Promise.withResolvers<Blob>();
    canvas.toBlob((png) => (png ? encoded.resolve(png) : encoded.reject(new Error("map PNG encode failed"))), "image/png");
    const blob = await encoded.promise;
    return { href: canvas.toDataURL("image/png"), blob, unit: { ...MAP_UNIT_EXTENT } };
  } finally {
    map.remove();
    container.remove();
  }
}
