// The replay's stage: one MapLibre map with the 3D world inside it, set to any moment of a story. Reached only by dynamic import,
// so a page that shows no replay downloads no map or 3D code.
import type { Map as MapLibreMap } from "maplibre-gl";
import type { PMTiles, RangeResponse } from "pmtiles";
import { MapFailure } from "../real-map/failure";
import { METRES_PER_DEGREE, type Course } from "./course";
import { lightAt, css } from "./light";
import type { RunnerLook } from "./look";
import { labelImage, LABEL, mapStyle, STREET_LAYERS, type Landmarks, type TileSource } from "./map-style";
import { at, halfTurn, locate, mix, type Place } from "./numbers";
import { loadRunner } from "./runner";
import type { LonLat, RaceScene, Rig } from "./scenes/scene";
import stars from "./stars.json?url";
import type { Moment, Story } from "./story";
import { siderealDegrees, sunAt } from "./sun";
import { createWorld, loadHeights, type Buildings, type Figure, type Stars, type Trees } from "./world";

const RAD = Math.PI / 180;
const LOAD_FAILED = "โหลดฉากไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง";
const UNSUPPORTED = "เบราว์เซอร์นี้แสดงภาพ 3 มิติไม่ได้";
const LOST = "ภาพ 3 มิติหยุดทำงาน เปิดหน้านี้ใหม่อีกครั้ง";
/** No tile for this long, and the wait has failed. */
const STALL_MS = 30_000;
/** A picture still missing tiles is drawn again after this long, in case the draw itself is what they wait for. */
const REDRAW_MS = 1000;
/** MapLibre's own limit on looking up is 85 degrees from straight down. */
const LEAST_DOWN = 5.2 * RAD;
/** A figure is life size but never drawn smaller than this many pixels. */
const LEAST_RUNNER = 44, LEAST_RIVAL = 34;
/** MapLibre drapes the land with up to 30 pictures of 2048 pixels, 32 MB each: more than iOS lets a page hold. A view that needs more than this many is only drawn in more steps. */
const DRAPES = { _size: 16, _tileSize: 1024 };

export interface StageSize { width: number; height: number; /** Canvas pixels to one of them. */ ratio: number }
/** Where the rival's head is on the picture, as shares of its width and height; null when out of sight. */
export interface Drawn { rivalHead: readonly [number, number] | null }

export interface Stage {
  /** The map's own canvas, which holds the picture only until the browser shows it: copy it right after `draw`. */
  canvas: HTMLCanvasElement;
  /** Draws a moment now. `rig` replaces the story's camera while one camera hands over to another. */
  draw(story: Story, moment: Moment, rig?: Rig): Drawn;
  /** The camera last used. */
  rig(): Rig | null;
  /** Whether the picture last drawn had all its detail. */
  whole(): boolean;
  /** Draws a moment with all its detail. Rejects with a MapFailure, or an AbortError. */
  drawWhole(story: Story, moment: Moment, signal?: AbortSignal): Promise<Drawn>;
  resize(size: StageSize): void;
  paintGround(ground: "satellite" | "street"): void;
  wear(look: RunnerLook): Promise<void>;
  /** The runner's feet on the canvas, and the work of the last frame; for checks. */
  probe(): { feet: readonly [number, number]; triangles: number };
  dispose(): void;
}

let opened = 0;

async function read<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new MapFailure("map", LOAD_FAILED);
  return response.json() as Promise<T>;
}

/** Makes an archive's tiles available to the map under a protocol of its own. */
async function serve(maplibre: typeof import("maplibre-gl"), archive: PMTiles, signal: AbortSignal): Promise<TileSource & { protocol: string }> {
  const { minZoom, maxZoom, minLon, minLat, maxLon, maxLat } = await archive.getHeader();
  const protocol = `race-replay-${++opened}`;
  maplibre.addProtocol(protocol, async ({ url }, controller) => {
    const [z, x, y] = url.slice(url.indexOf("//") + 2).split("/").map(Number) as [number, number, number];
    const found = await archive.getZxy(z, x, y, AbortSignal.any([signal, controller.signal]));
    return { data: found?.data ?? new ArrayBuffer(0) };
  });
  return { protocol, tiles: [`${protocol}://{z}/{x}/{y}`], minzoom: minZoom, maxzoom: maxZoom, bounds: [minLon, minLat, maxLon, maxLat] };
}

export async function createStage({ host, size, tilesUrl, course, scene, archShift, look, onFailure }: {
  /** Filled by the map. */
  host: HTMLElement;
  size: StageSize;
  tilesUrl: string;
  course: Course;
  scene: RaceScene;
  archShift: number;
  look: RunnerLook;
  /** What stopped the picture after it was up. */
  onFailure(failure: MapFailure): void;
}): Promise<Stage> {
  if (!document.createElement("canvas").getContext("webgl2")) throw new MapFailure("unsupported", UNSUPPORTED);
  const stop = new AbortController(), undo: (() => void)[] = [];
  const dispose = () => {
    if (stop.signal.aborted) return;
    stop.abort();
    for (const step of undo.reverse()) step();
  };
  try {
    return await build();
  } catch (reason) {
    dispose();
    throw reason instanceof MapFailure ? reason : new MapFailure("map", LOAD_FAILED);
  }

  async function build(): Promise<Stage> {
    const [{ default: maplibre }, { PMTiles }, ground, landmarks, trees, buildings, sky, avatar] = await Promise.all([
      import("maplibre-gl"), import("pmtiles"),
      fetch(scene.files.terrain).then((response) => { if (!response.ok) throw new MapFailure("map", LOAD_FAILED); return response.arrayBuffer(); }),
      read<Landmarks>(scene.files.landmarks), read<Trees>(scene.files.trees), read<Buildings>(scene.files.buildings), read<Stars>(stars), loadRunner(),
    ]);
    undo.push(() => avatar.dispose());
    await avatar.wear(look);
    // No effect once a map has started the pool.
    maplibre.setWorkerCount(Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2))));
    // Small enough to hold whole, so no server has to answer byte ranges of it.
    const heights = new PMTiles({ getKey: () => scene.files.terrain, getBytes: async (offset, length): Promise<RangeResponse> => ({ data: ground.slice(offset, offset + length) }) });
    const [map_, land] = await Promise.all([serve(maplibre, new PMTiles(new URL(tilesUrl, location.origin).href), stop.signal), serve(maplibre, heights, stop.signal)]);
    undo.push(() => { for (const { protocol } of [map_, land]) maplibre.removeProtocol(protocol); });

    const { lon, lat, count, heading, facing, anchor, close, distance } = course, origin: LonLat = [lon[0]!, lat[0]!];
    const source = ({ protocol: _, ...rest }: typeof land): TileSource => rest;
    let now = size;
    const apply = ({ width, height }: StageSize) => { host.style.width = `${width}px`; host.style.height = `${height}px`; };
    apply(now);
    const map: MapLibreMap = new maplibre.Map({
      container: host, style: mapStyle({ course, scene, landmarks, map: source(map_), ground: source(land) }),
      center: [...origin], zoom: 16, maxPitch: 85, maxZoom: 24, centerClampedToGround: false,
      interactive: false, attributionControl: false, trackResize: false, refreshExpiredTiles: false,
      fadeDuration: 0, maxTileCacheSize: 600, pixelRatio: now.ratio, canvasContextAttributes: { antialias: true },
    });
    undo.push(() => map.remove());
    // It offers no option for this; the pool is still empty when the terrain is announced.
    map.once("terrain", () => { Object.assign((map.painter.renderToTexture as unknown as { pool: object }).pool, DRAPES); });
    let failure: MapFailure | null = null, up = false, heard = performance.now();
    const fail = (reason: MapFailure) => {
      if (failure || stop.signal.aborted) return;
      failure = reason;
      if (up) onFailure(reason);
    };
    map.on("error", ({ error }) => { if (error?.name !== "AbortError") fail(new MapFailure("map", LOAD_FAILED)); });
    map.on("webglcontextlost", () => fail(new MapFailure("map", LOST)));
    map.on("data", (event) => { if ("tile" in event) heard = performance.now(); });
    map.on("styleimagemissing", ({ id }) => {
      if (!id.startsWith(LABEL) || map.hasImage(id)) return;
      const { image, pixelRatio } = labelImage(id.slice(LABEL.length));
      map.addImage(id, image, { pixelRatio });
    });
    // Listened for from the start: the models below may take longer than the map.
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new MapFailure("map", LOAD_FAILED)), STALL_MS);
      map.once("load", () => { clearTimeout(timer); resolve(); });
      map.once("error", () => { if (failure) { clearTimeout(timer); reject(failure); } });
    });
    loaded.catch(() => {});

    const margin = 0.006;
    const height = await loadHeights(async (z, x, y) => (await heights.getZxy(z, x, y))?.data, land.maxzoom,
      [Math.min(...lon) - margin, Math.min(...lat) - margin, Math.max(...lon) + margin, Math.max(...lat) + margin]);
    const world = await createWorld({ map, Mercator: maplibre.MercatorCoordinate, origin, height, scene, trees, buildings, stars: sky, avatar, run: { archShift, startsAt: course.time[0]! } });
    undo.push(() => world.dispose());
    await loaded;
    map.addLayer(world.layer, "landmark-shops");

    let rigNow: Rig | null = null, pieces = 0, drapedZoom = 0, skyNow = "", tintNow: number | null = null, labelled = true, near = false;
    const groundAt = ([x, y]: LonLat) => map.queryTerrainElevation([x, y]) ?? 0;

    /** Sets the camera for a place and returns how to draw a figure from it. `aside`: radians to the right of the road ahead at which a full turn looks; the sun when null. */
    function aim(story: Story, place: Place, rig: Rig, aside: number | null, sunAzimuth: number) {
      const { width, height: tall } = now, fov = tall > width ? 60 : 40;
      if (map.getVerticalFieldOfView() !== fov) map.setVerticalFieldOfView(fov);
      const halfTan = Math.tan((fov * RAD) / 2);
      // Up close a few metres of smoothing would push the runner out of the picture.
      const loose = Math.min(1, Math.max(0, (rig.back - 10) / 60));
      const ax = mix(at(close.x, place), at(anchor.x, place), loose), ay = mix(at(close.y, place), at(anchor.y, place), loose);
      const ahead_ = at(heading, place), bearing = ahead_ + rig.turn * (aside ?? halfTurn(sunAzimuth * RAD - ahead_));
      const sin = Math.sin(bearing), cos = Math.cos(bearing);
      // The camera falls back when the runner surges and closes in when they slow down.
      const back = rig.back * (0.7 + 0.3 * story.surge(place));
      const along = (metres: number) => course.lonLat(ax + sin * metres, ay + cos * metres);
      const behind = along(-back), feet = groundAt(course.position(place));
      let altitude = Math.max(groundAt(behind), feet) + rig.height;
      // Lift the camera when a slope stands between it and the runner.
      for (let f = 0.1; f < 0.85; f += 0.1) altitude = Math.max(altitude, (groundAt(along(-back * (1 - f))) + 1 - (feet + 1) * f) / (1 - f));
      const down = Math.max(LEAST_DOWN, Math.atan2(altitude - feet, back) - Math.atan((2 * rig.y - 1) * halfTan));
      const reach = Math.min((altitude - feet) / Math.tan(down), back * 3);
      map.jumpTo(map.calculateCameraOptionsFromTo(
        new maplibre.LngLat(behind[0], behind[1]), altitude,
        new maplibre.LngLat(...(along(reach - back) as [number, number])), altitude - reach * Math.tan(down)));
      // Draped line widths follow the zoom they were drawn at; MapLibre does not redraw them by itself.
      if (Math.abs(map.getZoom() - drapedZoom) > 0.3) {
        drapedZoom = map.getZoom();
        map.terrain?.tileManager.freeRtt();
      }
      const focal = tall / 2 / halfTan;
      const figure = (where: LonLat, direction: number, least: number): Figure => {
        const level = groundAt(where);
        const forward = ((where[0] - lon[0]!) * course.eastward - ax) * sin + ((where[1] - lat[0]!) * METRES_PER_DEGREE - ay) * cos + back;
        const depth = Math.max(2, forward * Math.cos(down) + (altitude - level - 0.9) * Math.sin(down));
        const pixels = (1.75 * Math.cos(down) * focal) / depth;
        return { lon: where[0], lat: where[1], up: level, facing: direction, scale: Math.max(1, least / pixels), pixels: Math.max(least, pixels), hidden: forward < 1 };
      };
      return { bearing, back, figure };
    }

    let feet: readonly [number, number] = [0, 0];
    const draw = (story: Story, moment: Moment, override?: Rig): Drawn => {
      if (failure) throw failure;
      const { place, unixSeconds } = moment, here = course.position(place), sun = sunAt(unixSeconds, ...here);
      const { rig, aside } = story.view(moment);
      rigNow = override ?? rig;
      const view = aim(story, place, rigNow, aside, sun.azimuth);
      // The rival has no recorded place beside this runner, so it runs 1.4 m to the left on the smoothed course.
      const g = locate(distance, story.rivalDistance(place)), direction = at(facing, g);
      const runner = view.figure(here, at(facing, place), LEAST_RUNNER);
      const rival = view.figure(course.lonLat(at(anchor.x, g) - 1.4 * Math.cos(direction), at(anchor.y, g) + 1.4 * Math.sin(direction)), direction, LEAST_RIVAL);
      rival.hidden ||= story.opening(moment);

      const light = lightAt(sun.altitude, sun.azimuth * RAD - view.bearing), horizon = css(light.horizon), skyKey = `${css(light.sky)} ${horizon}`;
      if (skyKey !== skyNow) {
        skyNow = skyKey;
        map.setSky({ "sky-color": css(light.sky), "horizon-color": horizon, "fog-color": horizon, "sky-horizon-blend": 0.75, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.85 });
      }
      // Each change redraws every draped tile, so the land darkens a tenth of a degree at a time.
      if (tintNow === null || Math.abs(sun.altitude - tintNow) >= 0.1) {
        tintNow = sun.altitude;
        map.setPaintProperty("light", "background-color", css(light.tint));
        map.setPaintProperty("light", "background-opacity", light.tintOpacity);
      }
      // A road's name would hang across the arch.
      if (labelled === story.underArch(moment)) map.setPaintProperty("road-labels", "icon-opacity", (labelled = !labelled) ? 1 : 0);
      const wantsShops = story.options.camera === "close";
      if (wantsShops !== near) map.setLayoutProperty("landmark-shops", "visibility", (near = wantsShops) ? "visible" : "none");
      const passed = Math.min(count - 1, place[0] + Math.round(place[1]));
      while (pieces < passed) map.setFeatureState({ source: "travelled", id: pieces++ }, { passed: true });
      while (pieces > passed) map.setFeatureState({ source: "travelled", id: --pieces }, { passed: false });

      world.update({
        runner, rival, stride: moment.stride, unixSeconds, ...light, sunAltitude: sun.altitude, sunAzimuth: sun.azimuth,
        sidereal: siderealDegrees(unixSeconds, here[0]), reach: Math.min(260, Math.max(26, view.back * 1.8)),
      });
      map.redraw();
      if (failure) throw failure;
      feet = world.project(here, runner.up);
      if (rival.hidden) return { rivalHead: null };
      const head = world.project([rival.lon, rival.lat], rival.up + 1.96 * rival.scale);
      return { rivalHead: head[0] > -0.1 && head[0] < 1.1 && head[1] > -0.1 && head[1] < 1.1 ? head : null };
    };
    const whole = () => map.isStyleLoaded() === true && map.areTilesLoaded();
    const gl = map.painter.context.gl, pixel = new Uint8Array(4);

    map.setLayoutProperty("landmark-shops", "visibility", "none");
    up = true;
    return {
      canvas: map.getCanvas(), draw, whole,
      rig: () => rigNow,
      async drawWhole(story, moment, signal) {
        heard = performance.now();
        for (;;) {
          signal?.throwIfAborted();
          stop.signal.throwIfAborted();
          const drawn = draw(story, moment);
          // Wait for the GPU: these frames are asked for faster than it can draw, and a long enough queue loses the context.
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          if (whole()) return drawn;
          if (performance.now() - heard > STALL_MS) throw new MapFailure("map", LOAD_FAILED);
          // Drawn once, its tiles are asked for: drawing again for each that arrives costs more than it shows.
          await new Promise<void>((resolve) => {
            const since = performance.now();
            const look = () => {
              // Asked first whether the map is still there: a removed one throws.
              if (!stop.signal.aborted && !signal?.aborted && !failure && !map.areTilesLoaded() && performance.now() - since < REDRAW_MS) return;
              clearInterval(poll);
              map.off("data", look);
              resolve();
            };
            // A hidden tab slows timers; a tile's own event does not wait for one.
            const poll = setInterval(look, 30);
            map.on("data", look);
          });
        }
      },
      resize(next) {
        now = next;
        apply(next);
        map.setPixelRatio(next.ratio);
        map.resize();
      },
      paintGround(wanted) {
        const fromSpace = wanted === "satellite";
        for (const id of STREET_LAYERS) map.setLayoutProperty(id, "visibility", fromSpace ? "none" : "visible");
        map.setLayoutProperty("satellite", "visibility", fromSpace ? "visible" : "none");
        map.setPaintProperty("fill-water", "fill-opacity", fromSpace ? 0.6 : 1);
      },
      wear: (next) => avatar.wear(next),
      probe: () => ({ feet, triangles: world.triangles() }),
      dispose,
    };
  }
}
