// The map under the replay: land, sea, roads, footprints and place names, with the course on top.
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { Course } from "./course";
import type { RaceScene } from "./scenes/scene";

export interface Landmarks {
  type: "FeatureCollection";
  features: { type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] }; properties: { name: string; kind: string; minor: boolean } }[];
}
export interface TileSource { tiles: string[]; minzoom: number; maxzoom: number; bounds: [number, number, number, number] }

/** Names are drawn by the browser: MapLibre cannot shape Thai without glyph files. The image id is this and the name. */
export const LABEL = "label:";

type Expression = ExpressionSpecification;
const expr = (...parts: unknown[]) => parts as unknown as Expression;
const filter = (...parts: unknown[]) => parts as unknown as FilterSpecification;

const NAME = expr("coalesce", ["get", "name:th"], ["get", "name"]);
const HAS_NAME = ["has", "name"];
const kindIn = (...kinds: string[]) => ["in", ["get", "kind"], ["literal", kinds]];
const POLYGON = filter("==", ["geometry-type"], "Polygon");
const MINOR = ["==", ["get", "kind"], "minor_road"], SERVICE = ["==", ["get", "kind_detail"], "service"];

// One layer per road class: a width that depends on both zoom and data is baked at each tile's zoom, which draws several times
// too wide on draped terrain. White reads from the air; up close it turns grey.
const ROADS = [
  { id: "path", only: kindIn("path"), width: 2, casing: 0.5, air: "#e3d6c0", near: "#d6c9b2" },
  { id: "service", only: ["all", MINOR, SERVICE], width: 3.5, casing: 1.6, air: "#ffffff", near: "#b4b6bb" },
  { id: "minor", only: ["all", MINOR, ["!", SERVICE]], width: 6, casing: 1.6, air: "#ffffff", near: "#b4b6bb" },
  { id: "major", only: kindIn("major_road"), width: 10, casing: 1.6, air: "#fff0b8", near: "#a9a9a6" },
  { id: "highway", only: kindIn("highway"), width: 14, casing: 1.6, air: "#ffd27a", near: "#a9a49a" },
];
const ROUND = { "line-cap": "round", "line-join": "round" } as const;

/** Layers painted flat instead of from the satellite image. */
export const STREET_LAYERS = ["fill-earth", "fill-landuse"] as const;

export function mapStyle({ course, scene, landmarks, map, ground }: { course: Course; scene: RaceScene; landmarks: Landmarks; map: TileSource; ground: TileSource }): StyleSpecification {
  // Widths in real metres: a pixel covers half the ground with every zoom level.
  const pixelsPerMetre20 = (512 * 2 ** 20) / (40075016 * Math.cos((course.lat[0]! * Math.PI) / 180));
  const metres = (value: number, least = 0.6) => {
    const stops = [10, 13, 14, 15, 16, 17, 18, 19].flatMap((zoom) => [zoom, ["max", least, ["*", value, pixelsPerMetre20 * 2 ** (zoom - 20)]]]);
    return expr("interpolate", ["exponential", 2], ["zoom"], ...stops, 24, ["*", value, pixelsPerMetre20 * 16]);
  };
  const named = ["literal", landmarks.features.map(({ properties }) => properties.name)];
  const notLandmark = ["!", ["any", ["in", ["coalesce", ["get", "name"], ""], named], ["in", ["coalesce", ["get", "name:th"], ""], named]]];
  // A landmark's kind is "key=value". Shops, food and other minor places only show in the close camera.
  const kinds = (...prefixes: string[]) => ["any", ...prefixes.map((prefix) => ["==", ["index-of", prefix, ["get", "kind"]], 0])];
  const shops = ["get", "minor"];
  const hotels = ["all", ["!", shops], kinds("tourism=hotel", "tourism=guest_house", "tourism=apartment", "tourism=resort")];
  const sights = ["all", ["!", shops], kinds("natural=", "historic=", "man_made=pier", "tourism=viewpoint", "tourism=attraction", "tourism=museum", "tourism=aquarium", "amenity=place_of_worship", "amenity=university")];

  const label = (id: string, source: string, only: unknown[], size = 1, extra: { sourceLayer?: string; layout?: object } = {}): LayerSpecification => ({
    id, type: "symbol", source, ...(extra.sourceLayer && { "source-layer": extra.sourceLayer }), filter: only as unknown as FilterSpecification,
    layout: {
      "icon-image": expr("concat", LABEL, NAME), "icon-size": size, "icon-padding": 4,
      "icon-pitch-alignment": "viewport", "icon-rotation-alignment": "viewport", ...extra.layout,
    },
  });
  const tiles = (id: string, layer: string) => ({ id, source: "osm", "source-layer": layer });
  const passed = expr("case", ["boolean", ["feature-state", "passed"], false], 1, 0);
  const route = course.lon.map((lon, i) => [lon, course.lat[i]!]);
  const dem = { type: "raster-dem" as const, encoding: "terrarium" as const, tileSize: 512, ...ground };

  return {
    version: 8,
    // A paint transition would be frozen halfway: draped tiles are only redrawn when it starts.
    transition: { duration: 0, delay: 0 },
    sources: {
      osm: { type: "vector", ...map },
      terrain: dem,
      shade: { ...dem },
      route: { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route } }, maxzoom: 18 },
      // One piece per second, coloured by its speed against the average and switched on as the runner passes.
      travelled: { type: "geojson", maxzoom: 18, tolerance: 0, data: { type: "FeatureCollection", features: route.slice(1).map((point, i) => ({
        type: "Feature", id: i, properties: { ratio: course.ratio[i]! }, geometry: { type: "LineString", coordinates: [route[i]!, point] } })) } },
      // A modelled place has its own words; a name on top would hide it.
      landmarks: { type: "geojson", data: { type: "FeatureCollection", features: landmarks.features.filter(({ properties }) => !scene.named.test(properties.name)) } },
      satellite: { type: "image", url: scene.files.satellite, coordinates: scene.satelliteCorners.map(([lon, lat]) => [lon, lat]) as [[number, number], [number, number], [number, number], [number, number]] },
    },
    terrain: { source: "terrain", exaggeration: 1 },
    sky: { "sky-color": "#7fb8f0", "horizon-color": "#e4f1fb", "fog-color": "#e4ecee", "sky-horizon-blend": 0.7, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.85 },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#efece2" } },
      { ...tiles("fill-earth", "earth"), type: "fill", filter: POLYGON, paint: { "fill-color": "#efece2" } },
      { ...tiles("fill-landuse", "landuse"), type: "fill", paint: {
        "fill-color": expr("match", ["get", "kind"],
          ["beach", "sand"], "#f6dd9c",
          ["forest", "wood", "nature_reserve"], "#98c68a",
          ["park", "garden", "grass", "meadow", "recreation_ground", "golf_course", "pitch", "playground", "scrub", "village_green", "cemetery"], "#bfdea4",
          ["school", "university", "college", "hospital"], "#eae0d3",
          ["pedestrian", "pier", "parking"], "#dedad2",
          "rgba(0,0,0,0)"),
      } },
      { id: "satellite", type: "raster", source: "satellite", layout: { visibility: "none" }, paint: { "raster-brightness-min": 0.12, "raster-saturation": 0.15 } },
      { id: "fill-hillshade", type: "hillshade", source: "shade", paint: { "hillshade-exaggeration": 0.3, "hillshade-shadow-color": "#4a5a50" } },
      { ...tiles("fill-water", "water"), type: "fill", filter: POLYGON, paint: { "fill-color": "#4ea6e0" } },
      { ...tiles("fill-coast", "water"), type: "line", filter: POLYGON, paint: { "line-color": "#1c6fa8", "line-width": 2 } },
      { ...tiles("fill-river", "water"), type: "line", filter: filter("all", ["==", ["geometry-type"], "LineString"], kindIn("river", "stream", "canal")), paint: { "line-color": "#4ea6e0", "line-width": metres(4, 1) } },
      ...ROADS.map((road): LayerSpecification => ({ ...tiles(`fill-casing-${road.id}`, "roads"), type: "line", filter: road.only as unknown as FilterSpecification, layout: ROUND,
        paint: { "line-color": "#8f8a80", "line-width": metres(road.width + road.casing, 1) } })),
      ...ROADS.map((road): LayerSpecification => ({ ...tiles(`fill-road-${road.id}`, "roads"), type: "line", filter: road.only as unknown as FilterSpecification, layout: ROUND,
        paint: { "line-color": expr("interpolate", ["linear"], ["zoom"], 18.5, road.air, 20, road.near), "line-width": metres(road.width) } })),
      // Plans only, for the buildings too far from the course to be raised.
      { ...tiles("buildings", "buildings"), type: "fill", filter: POLYGON, paint: { "fill-color": "#d8cbbb", "fill-opacity": 0.85 } },
      { ...tiles("buildings-outline", "buildings"), type: "line", filter: POLYGON, paint: { "line-color": "#8c7a66", "line-width": 1 } },
      { id: "light", type: "background", paint: { "background-color": "#121c52", "background-opacity": 0 } },
      { id: "route", type: "line", source: "route", layout: ROUND, paint: { "line-color": "#fff", "line-opacity": 0.5, "line-width": metres(0.4, 2) } },
      { id: "travelled-casing", type: "line", source: "travelled", layout: ROUND, paint: { "line-opacity": passed, "line-color": "#fff", "line-width": metres(0.85, 8) } },
      { id: "travelled", type: "line", source: "travelled", layout: ROUND, paint: {
        "line-opacity": passed,
        "line-color": expr("interpolate", ["linear"], ["get", "ratio"], 0.65, "#1f4fff", 0.92, "#8fb0ff", 1, "#ffe3a8", 1.06, "#ff9d2e", 1.14, "#ff3410"),
        "line-width": metres(0.55, 5) } },
      // Later symbol layers win collisions.
      label("landmark-shops", "landmarks", shops, 0.8),
      label("road-labels", "osm", ["all", HAS_NAME, kindIn("highway", "major_road")], 0.85, { sourceLayer: "roads", layout: { "symbol-placement": "line-center", "icon-padding": 40 } }),
      label("poi-labels", "osm", ["all", HAS_NAME, notLandmark, kindIn("attraction", "viewpoint", "museum", "aquarium", "zoo", "monument", "memorial", "place_of_worship", "school", "university", "college", "hospital", "marina", "pier", "park", "stadium", "townhall", "hotel", "resort", "fuel", "marketplace")], 0.85, { sourceLayer: "pois" }),
      label("landmark-other", "landmarks", ["!", ["any", shops, hotels, sights]], 0.85),
      label("place-labels", "osm", ["all", HAS_NAME, notLandmark], 1, { sourceLayer: "places" }),
      label("nature-labels", "osm", ["all", HAS_NAME, notLandmark, kindIn("peak", "beach", "cape", "bay", "island")], 1.1, { sourceLayer: "pois" }),
      label("landmark-hotels", "landmarks", hotels, 0.9),
      label("landmark-sights", "landmarks", sights, 1.05),
    ],
  };
}

// One canvas for every name, in ordinary memory: hundreds of small ones would stay on the GPU until they are collected.
let slate: CanvasRenderingContext2D | undefined;

/** Draws a place name as an image. */
export function labelImage(text: string): { image: ImageData; pixelRatio: number } {
  const pixelRatio = 2, size = 17, context = slate ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, { canvas } = context;
  const font = `600 ${size * pixelRatio}px "IBM Plex Sans Thai Looped", "Thonburi", "Noto Sans Thai", system-ui, sans-serif`;
  context.font = font;
  canvas.width = Math.ceil(context.measureText(text).width) + 10 * pixelRatio;
  canvas.height = Math.ceil(size * 1.8 * pixelRatio);
  Object.assign(context, { font, textAlign: "center", textBaseline: "middle", lineJoin: "round", lineWidth: 4 * pixelRatio, strokeStyle: "rgba(255,255,255,0.95)", fillStyle: "#24263a" });
  context.strokeText(text, canvas.width / 2, canvas.height / 2);
  context.fillText(text, canvas.width / 2, canvas.height / 2);
  return { image: context.getImageData(0, 0, canvas.width, canvas.height), pixelRatio };
}
