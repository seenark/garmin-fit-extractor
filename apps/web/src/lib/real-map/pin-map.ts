// A small map to put one pin on. Reached only by dynamic import, so only a runner who opens it downloads map code.
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Pin } from "../races/format";
import { loadMapLibre } from "../share-card/map-context";
import type { Province } from "../year-wrap/provinces-map";

/** The same archive the run map endpoints name. */
const TILES_URL = "/map/tiles.pmtiles";
const PIN_ZOOM = 14;
const COLORS = {
  light: { land: "#f1ede3", water: "#a9cbe0", green: "#cfe0bf", road: "#ffffff", casing: "#cfc8b8", building: "#ddd6c6", province: "#8a8172" },
  dark: { land: "#24221e", water: "#1d3242", green: "#27331f", road: "#6b665c", casing: "#3a372f", building: "#37332b", province: "#a39a89" },
};
const NOTHING = { type: "FeatureCollection" as const, features: [] };

function style(url: string, colors: (typeof COLORS)["light"]): StyleSpecification {
  const kind = ["get", "kind"] as ["get", string];
  const road = ["all", ["==", ["geometry-type"], "LineString"], ["!=", kind, "rail"], ["!=", kind, "ferry"]] as never;
  const width = (extra: number) => ["interpolate", ["exponential", 1.6], ["zoom"],
    8, ["match", kind, ["highway", "major_road"], 1 + extra / 2, 0.2],
    16, ["match", kind, ["highway", "major_road"], 12 + extra, "path", 2 + extra, 7 + extra]] as never;
  return {
    version: 8,
    sources: { basemap: { type: "vector", url: `pmtiles://${url}` }, province: { type: "geojson", data: NOTHING } },
    layers: [
      { id: "land", type: "background", paint: { "background-color": colors.land } },
      { id: "green", type: "fill", source: "basemap", "source-layer": "landuse", filter: ["in", kind, ["literal", ["park", "forest", "wood", "nature_reserve", "national_park", "golf_course", "grass"]]], paint: { "fill-color": colors.green } },
      { id: "water", type: "fill", source: "basemap", "source-layer": "water", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": colors.water } },
      { id: "casing", type: "line", source: "basemap", "source-layer": "roads", minzoom: 11, filter: road, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.casing, "line-width": width(2) } },
      { id: "roads", type: "line", source: "basemap", "source-layer": "roads", filter: road, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.road, "line-width": width(0) } },
      { id: "buildings", type: "fill", source: "basemap", "source-layer": "buildings", paint: { "fill-color": colors.building } },
      { id: "province", type: "line", source: "province", paint: { "line-color": colors.province, "line-width": 1.5 } },
    ],
  };
}

export interface PinMap {
  /** Shows the pin where it is; without one, the province, or the whole country. */
  show(pin: Pin | null, province: Province | null): void;
  remove(): void;
}

/** Throws when the tiles or WebGL are missing. `onPin` hears a tap or the end of a drag. */
export async function createPinMap(container: HTMLElement, onPin: (pin: Pin) => void): Promise<PinMap> {
  const probe = document.createElement("canvas");
  const gl = probe.getContext("webgl2") ?? probe.getContext("webgl");
  if (!gl) throw new Error("WebGL is not available");
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  const url = new URL(TILES_URL, location.origin).href;
  const [maplibre, { PMTiles }] = await Promise.all([loadMapLibre(), import("pmtiles")]);
  await new PMTiles(url).getHeader();
  const map = new maplibre.Map({
    container, style: style(url, COLORS[document.documentElement.dataset.theme === "dark" ? "dark" : "light"]), center: [101, 13], zoom: 4.5,
    attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    locale: { "Marker.Title": "หมุดจุดปล่อยตัว", "Map.Title": "แผนที่" },
  });
  map.touchZoomRotate.disableRotation();
  await map.once("style.load");

  const marker = new maplibre.Marker({ draggable: true });
  const report = ({ lat, lng }: { lat: number; lng: number }) => onPin({ lat, lon: lng });
  marker.on("dragend", () => report(marker.getLngLat().wrap()));
  map.on("click", (event) => report(event.lngLat.wrap()));
  let shown: string | null = null;

  return {
    show(pin, province) {
      const first = shown === null;
      const area = province?.iso ?? "";
      const moved = shown !== area;
      shown = area;
      if (moved) {
        map.getSource<GeoJSONSource>("province")!.setData(province
          ? { type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: province.polygons.flatMap(({ rings }) => rings.map((ring) => ring.map(([lon, lat]) => [lon, lat]))) } }
          : NOTHING);
      }
      if (pin) {
        const at: [number, number] = [pin.lon, pin.lat];
        marker.setLngLat(at).addTo(map);
        if (first || !map.getBounds().contains(at)) map.jumpTo({ center: at, zoom: PIN_ZOOM });
        return;
      }
      marker.remove();
      if (moved && province) {
        const { polygons } = province;
        map.fitBounds([
          [Math.min(...polygons.map((p) => p.west)), Math.min(...polygons.map((p) => p.south))],
          [Math.max(...polygons.map((p) => p.east)), Math.max(...polygons.map((p) => p.north))],
        ], { animate: false, padding: 16 });
      }
    },
    remove: () => map.remove(),
  };
}
