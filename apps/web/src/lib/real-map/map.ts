// The real map: one MapLibre map in an offscreen container whose canvas is the frame, and the tiles it asks for.
// Reached only by dynamic import, so a runner who never draws it downloads no map code.
import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import type { PMTiles } from "pmtiles";
import type { ColorTheme } from "../share-card/themes";
import type { Province, ProvinceMap } from "../year-wrap/provinces-map";
import { FOCAL, smooth, type Camera, type Size } from "./camera";
import type { MapDetail } from "./detail";
import { MapFailure } from "./failure";

/** Everything that decides the map's picture. */
export interface MapView {
  camera: Camera;
  theme: ColorTheme;
  detail: MapDetail;
  /** 0 when the map is seen as a country, 1 as the place around a route. */
  close: number;
  /** 0..1 for each of the `lit` provinces the map was made with. */
  lit: readonly number[];
}

export interface RealMap {
  canvas: HTMLCanvasElement;
  /** West, south, east, north of what the tiles hold, in degrees. */
  bounds: readonly [number, number, number, number];
  /**
   * Draws the view and says whether it is whole; false means tiles are on their way. Throws MapFailure.
   * `coarse`: also true when only detail is missing and the wide tiles under it are there, so nothing is blank.
   */
  show(view: MapView, coarse?: boolean): boolean;
  /** Whether the view last drawn had all its detail. */
  isWhole(): boolean;
  whenShown(view: MapView, signal?: AbortSignal): Promise<void>;
  /** Asks for the tiles these cameras will need. */
  fetchAhead(cameras: readonly Camera[]): void;
  dispose(): void;
}

const LOAD_FAILED = "โหลดแผนที่ไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง";
const UNSUPPORTED = "เบราว์เซอร์นี้แสดงแผนที่ไม่ได้";
const mapFailure = () => new MapFailure("map", LOAD_FAILED);
/** No tile for this long, and the wait has failed. */
const STALL_MS = 30_000;
const CHECK_MS = 50;
/** The map is laid out at twice the frame and drawn at half, so tiles carry the detail of one zoom further in. */
const LAYOUT = 2;
const TILE_SIZE = 512;

/** Deep enough for coasts and main roads, shallow enough that a few tiles cover a whole glide. */
const UNDER_ZOOM = 7;

// Tiles: one archive for the maps alive at once (player and export), with the bytes kept so a tile asked for ahead is there when the camera is.
const CACHE_BYTES = 96 * 1024 * 1024;
const AHEAD_AT_ONCE = 6;

interface Archive {
  url: string;
  protocol: string;
  tiles: PMTiles;
  minzoom: number;
  maxzoom: number;
  bounds: [number, number, number, number];
  /** Oldest first. */
  cache: Map<string, { data: Promise<ArrayBuffer>; size: number }>;
  size: number;
  queue: Set<string>;
  fetching: number;
  users: number;
  stop: AbortController;
}

let current: Promise<Archive> | undefined;
let opened = 0;

function tile(archive: Archive, key: string): Promise<ArrayBuffer> {
  const { cache } = archive;
  const held = cache.get(key);
  if (held) {
    cache.delete(key);
    cache.set(key, held);
    return held.data;
  }
  const [z, x, y] = key.split("/").map(Number) as [number, number, number];
  const entry = {
    size: 0,
    data: archive.tiles.getZxy(z, x, y, archive.stop.signal).then((found) => {
      const data = found?.data ?? new ArrayBuffer(0);
      if (cache.get(key) === entry) {
        entry.size = data.byteLength;
        archive.size += entry.size;
        for (const [old, { size }] of cache) {
          if (archive.size <= CACHE_BYTES) break;
          if (!size) continue;
          cache.delete(old);
          archive.size -= size;
        }
      }
      return data;
    }),
  };
  cache.set(key, entry);
  // A failed tile is asked for again.
  entry.data.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  return entry.data;
}

function fetchQueued(archive: Archive): void {
  for (const key of archive.queue) {
    if (archive.fetching >= AHEAD_AT_ONCE || archive.stop.signal.aborted) return;
    archive.queue.delete(key);
    if (archive.cache.has(key)) continue;
    archive.fetching++;
    // A tile that fails here is the map's to report, when it asks for it.
    void tile(archive, key).catch(() => {}).finally(() => { archive.fetching--; fetchQueued(archive); });
  }
}

async function openArchive(url: string): Promise<Archive> {
  const [{ default: maplibre }, { PMTiles }] = await Promise.all([import("maplibre-gl"), import("pmtiles")]);
  // Its own instance and protocol: the library remembers a failed header, and the Share Card's map must not be touched by a retry here.
  const tiles = new PMTiles(url);
  // The library puts no time limit on it, and every later opening would wait for the same answer.
  const { promise: late, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(mapFailure()), STALL_MS);
  const header = await Promise.race([tiles.getHeader(), late]).finally(() => clearTimeout(timer));
  const archive: Archive = {
    url, protocol: `real-map-${++opened}`, tiles,
    minzoom: header.minZoom, maxzoom: header.maxZoom, bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
    cache: new Map(), size: 0, queue: new Set(), fetching: 0, users: 0, stop: new AbortController(),
  };
  maplibre.addProtocol(archive.protocol, async ({ url: asked }, controller) => {
    const data = await tile(archive, asked.slice(asked.indexOf("//") + 2));
    controller.signal.throwIfAborted();
    // MapLibre hands the buffer to its worker, which empties it here.
    return { data: data.slice(0) };
  });
  return archive;
}

async function takeArchive(url: string): Promise<Archive> {
  const opening = current ?? openArchive(url);
  current = opening;
  try {
    const archive = await opening;
    if (archive.url !== url || archive.stop.signal.aborted) {
      if (current === opening) current = undefined;
      return takeArchive(url);
    }
    archive.users++;
    return archive;
  } catch {
    if (current === opening) current = undefined;
    throw mapFailure();
  }
}

/** `failed`: the next map starts clean, so a retry can work. */
async function dropArchive(archive: Archive, failed: boolean): Promise<void> {
  const held = current;
  if (failed && held && await held === archive && current === held) current = undefined;
  if (--archive.users > 0) return;
  const latest = current && await current.catch(() => null);
  // A new map may have taken it meanwhile.
  if (archive.users > 0) return;
  if (latest === archive) current = undefined;
  archive.stop.abort();
  archive.queue.clear();
  archive.cache.clear();
  const { default: maplibre } = await import("maplibre-gl");
  maplibre.removeProtocol(archive.protocol);
}

function mix(from: string, to: string, share: number): string {
  return "#" + [1, 3, 5].map((i) => Math.round(parseInt(from.slice(i, i + 2), 16) * (1 - share) + parseInt(to.slice(i, i + 2), 16) * share).toString(16).padStart(2, "0")).join("");
}

/** The map's colours in a Color Theme. */
function mapColors({ background, ink, accent, tone }: ColorTheme) {
  const dark = tone === "dark";
  // A background that is itself blue needs darker water to stay apart from the land.
  const [r, , b] = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16)) as [number, number, number];
  const blue = !dark && b - r > 80;
  const land = mix(background, ink, dark ? 0.08 : 0.03);
  return {
    land,
    /** Outside the province polygons and the tiles' water. */
    far: mix(background, ink, 0.1),
    water: mix(background, blue ? "#0b5f9e" : "#4a90c8", dark ? 0.35 : blue ? 0.6 : 0.42),
    green: mix(background, "#4f9d5b", dark ? 0.28 : blue ? 0.55 : 0.32),
    building: mix(background, ink, dark ? 0.24 : 0.17),
    road: dark ? mix(background, ink, 0.42) : "#ffffff",
    casing: mix(background, ink, dark ? 0.1 : 0.24),
    border: mix(background, ink, 0.38),
    lit: accent,
  };
}

/** Widest first is drawn last. `widths` are layout pixels at zoom 8, 13 and 16. */
const ROADS = [
  { id: "minor", kind: "minor_road", minzoom: 12, widths: [0.2, 3, 16] },
  { id: "path", kind: "path", minzoom: 14, widths: [0.1, 1, 5] },
  { id: "medium", kind: "medium_road", minzoom: 10.5, widths: [0.4, 6, 24] },
  { id: "major", kind: "major_road", minzoom: 9.5, widths: [1, 9, 30] },
  { id: "highway", kind: "highway", minzoom: 8.5, widths: [1.5, 12, 38] },
] as const;
const GREEN = ["park", "forest", "wood", "nature_reserve", "national_park", "golf_course", "grass", "grassland", "garden", "pitch", "cemetery", "scrub"];

const collection = (provinces: readonly Province[]) => ({
  type: "FeatureCollection" as const,
  features: provinces.map(({ polygons }, id) => ({
    type: "Feature" as const, id, properties: {},
    geometry: { type: "MultiPolygon" as const, coordinates: polygons.map(({ rings }) => rings.map((ring) => ring.map(([lon, lat]) => [lon, lat]))) },
  })),
});

/** The layers without their colours and opacities: `paints` sets those. No symbol layers, so no text, glyphs or sprites. */
function mapStyle(provinces: ProvinceMap, { protocol, minzoom, maxzoom, bounds }: Archive): StyleSpecification {
  const kind = ["get", "kind"] as ["get", string];
  const zoomed = (stops: readonly (readonly [number, number])[]) => ["interpolate", ["linear"], ["zoom"], ...stops.flat()] as never;
  const roadWidth = ([a, b, c]: readonly [number, number, number], times: number) => ["interpolate", ["exponential", 1.6], ["zoom"], 8, a * times, 13, b * times, 16, c * times] as never;
  const polygon = ["==", ["geometry-type"], "Polygon"] as never;
  return {
    version: 8,
    // An export draws a view once: a colour still fading in would be saved that way.
    transition: { duration: 0, delay: 0 },
    sources: {
      map: { type: "vector", tiles: [`${protocol}://{z}/{x}/{y}`], minzoom, maxzoom, bounds },
      // The same tiles no deeper than UNDER_ZOOM: a few wide ones that load soon, so a glide has something to show where the detail is still on its way.
      under: { type: "vector", tiles: [`${protocol}://{z}/{x}/{y}`], minzoom, maxzoom: Math.min(maxzoom, UNDER_ZOOM), bounds },
      // One source for every use: each is retiled on its own. No deeper than zoom 7, or retiling costs seconds a frame up close.
      provinces: { type: "geojson", data: collection(provinces.provinces), tolerance: 0.1, maxzoom: 7 },
    },
    layers: [
      { id: "far", type: "background" },
      // Hidden wherever the detailed land is drawn over them.
      { id: "under-earth", type: "fill", source: "under", "source-layer": "earth", minzoom: 10.5 },
      { id: "under-water", type: "fill", source: "under", "source-layer": "water", filter: polygon },
      { id: "under-road", type: "line", source: "under", "source-layer": "roads", minzoom: 10.5, filter: ["in", kind, ["literal", ["highway", "major_road"]]], paint: { "line-width": roadWidth([1, 9, 30], 1) } },
      { id: "water", type: "fill", source: "map", "source-layer": "water", filter: polygon },
      { id: "country", type: "fill", source: "provinces", paint: { "fill-opacity": zoomed([[8.5, 1], [10.5, 0]]) } },
      { id: "earth", type: "fill", source: "map", "source-layer": "earth", minzoom: 8.5, paint: { "fill-opacity": zoomed([[8.5, 0], [10.5, 1]]) } },
      { id: "green", type: "fill", source: "map", "source-layer": "landuse", minzoom: 9, filter: ["in", kind, ["literal", GREEN]] },
      { id: "lake", type: "fill", source: "map", "source-layer": "water", minzoom: 8, filter: polygon },
      { id: "river", type: "line", source: "map", "source-layer": "water", minzoom: 10, filter: ["==", ["geometry-type"], "LineString"], paint: { "line-width": roadWidth([0.5, 3, 8], 1) } },
      // How strongly a province is lit is its feature state: changing it rebuilds nothing.
      { id: "lit", type: "fill", source: "provinces", paint: { "fill-opacity": ["coalesce", ["feature-state", "lit"], 0] } },
      { id: "border", type: "line", source: "provinces", paint: { "line-width": zoomed([[6, 2], [10, 5]]) } },
      ...ROADS.flatMap(({ id, kind: of, minzoom: from, widths }) => ([["casing", 1.35], ["road", 1]] as const).map(([part, times]) => ({
        id: `${part}-${id}`, type: "line" as const, source: "map", "source-layer": "roads", minzoom: from, filter: ["==", kind, of] as never,
        layout: { "line-cap": "round" as const, "line-join": "round" as const }, paint: { "line-width": roadWidth(widths, times) },
      }))),
      { id: "building", type: "fill-extrusion", source: "map", "source-layer": "buildings", minzoom: 12.5, paint: { "fill-extrusion-height": ["coalesce", ["get", "height"], 6] } },
    ],
  };
}

/** Every paint value that the theme, the detail or the moment decides. */
function paints(view: MapView, zoom: number): [layer: string, property: string, value: string | number][] {
  const { theme, detail, close } = view;
  const colors = mapColors(theme);
  const ramp = (from: number, to: number) => smooth((zoom - from) / (to - from));
  // Near a route only: the country and its sea are whole on the opening and the ending.
  const hidden = detail === "full" ? 0 : ramp(9.5, 11.5) * close;
  const streets = detail === "route" ? 0 : 1;
  return [
    ["far", "background-color", mix(colors.far, colors.land, hidden)],
    ["water", "fill-color", colors.water], ["water", "fill-opacity", 1 - hidden],
    ["under-earth", "fill-color", colors.land],
    ["under-water", "fill-color", colors.water], ["under-water", "fill-opacity", 1 - hidden],
    ["under-road", "line-color", colors.road], ["under-road", "line-opacity", streets],
    ["country", "fill-color", colors.land],
    ["earth", "fill-color", colors.land],
    ["green", "fill-color", colors.green], ["green", "fill-opacity", 0.8 * ramp(9, 11) * (1 - hidden)],
    ["lake", "fill-color", colors.water], ["lake", "fill-opacity", 1 - hidden],
    ["river", "line-color", colors.water], ["river", "line-opacity", 1 - hidden],
    ["lit", "fill-color", colors.lit],
    ["border", "line-color", colors.border],
    ["border", "line-opacity", detail === "route" ? Math.max(0.55, 1 - ramp(9.5, 11.5) * close) : 1 - 0.85 * ramp(10, 12) * close],
    ...ROADS.flatMap(({ id }): [string, string, string | number][] => [
      [`casing-${id}`, "line-color", colors.casing], [`casing-${id}`, "line-opacity", streets],
      [`road-${id}`, "line-color", colors.road], [`road-${id}`, "line-opacity", streets],
    ]),
    ["building", "fill-extrusion-color", colors.building], ["building", "fill-extrusion-opacity", 0.85 * streets],
  ];
}

const longitude = (x: number) => x * 360 - 180;
const latitude = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
const jump = ({ x, y, scale, pitch }: Camera) => ({ center: [longitude(x), latitude(y)] as [number, number], zoom: Math.log2(scale * LAYOUT / TILE_SIZE), pitch, bearing: 0 });

export async function createRealMap({ provinces, lit, tilesUrl, size }: {
  provinces: ProvinceMap;
  /** The provinces a view's `lit` speaks of, in its order. */
  lit: readonly Province[];
  tilesUrl: string;
  /** Of the canvas, in frame pixels. */
  size: Size;
}): Promise<RealMap> {
  const probe = document.createElement("canvas");
  const gl = probe.getContext("webgl2") ?? probe.getContext("webgl");
  if (!gl) throw new MapFailure("unsupported", UNSUPPORTED);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  const { default: maplibre } = await import("maplibre-gl");
  // One worker is MapLibre's default outside Safari, and a glide asks for more tiles than it can parse in time. No effect once a map has started the pool.
  maplibre.setWorkerCount(Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2))));
  const archive = await takeArchive(new URL(tilesUrl, location.origin).href);

  const container = document.createElement("div");
  container.setAttribute("aria-hidden", "true");
  container.style.cssText = `position:fixed;left:-10000px;top:0;width:${size.width * LAYOUT}px;height:${size.height * LAYOUT}px;visibility:hidden;pointer-events:none`;
  document.body.append(container);
  let map: MapLibreMap;
  try {
    map = new maplibre.Map({
      container, style: mapStyle(provinces, archive), center: [101, 13], zoom: 5, maxPitch: 70,
      interactive: false, attributionControl: false, fadeDuration: 0, trackResize: false, refreshExpiredTiles: false,
      pixelRatio: 1 / LAYOUT, canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
    });
  } catch {
    container.remove();
    void dropArchive(archive, false);
    throw new MapFailure("unsupported", UNSUPPORTED);
  }

  // The camera stays FOCAL frame pixels away at every height. At 1920 that is MapLibre's own field of view, left as it is.
  if (size.height !== 1920) map.setVerticalFieldOfView(2 * Math.atan(size.height / 2 / FOCAL) * 180 / Math.PI);

  let failure: MapFailure | null = null;
  let disposed = false;
  let styled = false;
  /** The view on the canvas, when it is whole. */
  let whole = "";
  /** The view last drawn, whole or not. */
  let drawn = "";
  let camera: Camera | null = null;
  /** When a tile last came, or was first asked for. */
  let heard = 0;
  const context = map.painter.context.gl;
  const pixel = new Uint8Array(4);
  const applied = new Map<string, string | number>();
  const litIds = lit.map((province) => provinces.provinces.indexOf(province));
  const litNow: number[] = [];
  /** Tells the waiting `whenShown` calls to look again. */
  const waiting = new Set<() => void>();
  const wake = () => { for (const look of [...waiting]) look(); };
  const fail = () => {
    failure ??= mapFailure();
    wake();
  };
  map.on("error", fail);
  map.on("webglcontextlost", fail);
  map.once("style.load", () => {
    styled = true;
    (map.getSource("under") as unknown as { reparseOverscaled: boolean }).reparseOverscaled = false;
    (map.getSource("provinces") as unknown as { reparseOverscaled: boolean }).reparseOverscaled = false;
  });
  map.on("data", (event) => { if ("tile" in event) heard = performance.now(); });

  /** Whether the wide sources have, for every tile the view wants of them, a loaded tile of that zoom or farther, or all four of its children. */
  const covered = () => ["under", "provinces"].every((source) => {
    const manager = map.style.tileManagers[source]!;
    const loaded = new Set<string>();
    for (const id of manager.getIds()) {
      const held = manager.getTileByID(id);
      if (held?.hasData()) loaded.add(`${held.tileID.canonical.z}/${held.tileID.canonical.x}/${held.tileID.canonical.y}`);
    }
    const { minzoom, maxzoom, tileSize } = manager.getSource();
    return map.coveringTiles({ tileSize, minzoom, maxzoom }).every(({ canonical: { z, x, y } }) => {
      for (let up = 0; z - up >= minzoom; up++) if (loaded.has(`${z - up}/${x >> up}/${y >> up}`)) return true;
      return [0, 1, 2, 3].every((i) => loaded.has(`${z + 1}/${2 * x + (i & 1)}/${2 * y + (i >> 1)}`));
    });
  });

  const show = (view: MapView, coarse = false): boolean => {
    if (failure) throw failure;
    if (disposed) throw new DOMException("Aborted", "AbortError");
    camera = view.camera;
    const { x, y, scale, pitch } = view.camera;
    const key = `${x},${y},${scale},${pitch},${view.close},${view.theme.id},${view.detail},${view.lit.join()}`;
    if (key === whole) return true;
    // Drawn once, its tiles are asked for: drawing again for each that arrives costs more than it shows.
    if (key === drawn && !map.areTilesLoaded() && !(coarse && covered())) {
      if (performance.now() - heard < STALL_MS) return false;
      fail();
      throw mapFailure();
    }
    whole = "";
    const to = jump(view.camera);
    if (styled) {
      for (const [layer, property, value] of paints(view, to.zoom)) {
        const name = `${layer} ${property}`;
        if (applied.get(name) === value) continue;
        applied.set(name, value);
        map.setPaintProperty(layer, property, value, { validate: false });
      }
      // Up close among the Races the colour leaves the streets alone; on the ending it is whole.
      const shade = 0.42 * (1 - smooth((to.zoom - 8.5) / 3) * view.close);
      view.lit.forEach((on, i) => {
        const opacity = on * shade;
        if (litNow[i] === opacity) return;
        litNow[i] = opacity;
        map.setFeatureState({ source: "provinces", id: litIds[i]! }, { lit: opacity });
      });
    }
    map.jumpTo(to);
    map.redraw();
    drawn = styled ? key : "";
    heard = performance.now();
    // Wait for the GPU: an export draws frames faster than it can, and a long enough queue loses the context.
    context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, pixel);
    // Errors surface while drawing.
    if (failure) throw failure;
    if (!styled || !map.isStyleLoaded() || !map.areTilesLoaded()) return coarse && styled && covered();
    whole = key;
    return true;
  };

  return {
    canvas: map.getCanvas(),
    bounds: archive.bounds,
    show,
    isWhole: () => whole !== "",
    whenShown(view, signal) {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      let settled = false;
      const done = (reason?: unknown) => {
        settled = true;
        clearInterval(poll);
        waiting.delete(look);
        map.off("data", arrived);
        signal?.removeEventListener("abort", abort);
        if (reason) reject(reason);
        else resolve();
      };
      const look = () => {
        if (settled) return;
        try { if (show(view)) done(); } catch (reason) { done(reason); }
      };
      const arrived = (event: object) => {
        if (!("tile" in event)) return;
        // A hidden tab slows timers to once a second; a tile's own event does not wait for one.
        queueMicrotask(look);
      };
      const abort = () => done(new DOMException("Aborted", "AbortError"));
      // Polled, not driven by the map's events: drawing to look raises events of its own.
      const poll = setInterval(look, CHECK_MS);
      map.on("data", arrived);
      waiting.add(look);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      else look();
      return promise;
    },
    fetchAhead(cameras) {
      if (disposed || failure) return;
      for (const ahead of cameras) {
        map.jumpTo(jump(ahead));
        for (const { canonical: { z, x, y } } of map.coveringTiles({ tileSize: TILE_SIZE, minzoom: archive.minzoom, maxzoom: archive.maxzoom })) {
          const key = `${z}/${x}/${y}`;
          if (!archive.cache.has(key)) archive.queue.add(key);
        }
      }
      if (camera) map.jumpTo(jump(camera));
      fetchQueued(archive);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      wake();
      map.remove();
      container.remove();
      void dropArchive(archive, failure !== null);
    },
  };
}
