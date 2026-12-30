import { describe, expect, test } from "bun:test";
import { countryCorners, perspective, placeRoute, provinceCorners, type Point } from "../real-map/camera";
import data from "../year-wrap/provinces.json";
import { parseProvinces } from "../year-wrap/provinces-map";
import { baseInput, ctx, options, texts } from "./fixtures";
import { findPlace, flyoverScript, type RunPlace } from "./flyover";
import type { ShareInput } from "./model";
import { SHARE_SIZES, type ShareOptions, type ShareSize } from "./options";
import { renderShareSvg } from "./svg";

const provinces = parseProvinces(data);
const sizes = Object.keys(SHARE_SIZES) as ShareSize[];
type LonLat = readonly [number, number];

/** An invented run through these places, as the share screen knows it. */
function run(...places: LonLat[]): ShareInput & { routeShape: NonNullable<ShareInput["routeShape"]>; place: RunPlace } {
  const lons = places.map(([lon]) => lon), lats = places.map(([, lat]) => lat);
  const frame = { west: Math.min(...lons) - .001, east: Math.max(...lons) + .001, south: Math.min(...lats) - .001, north: Math.max(...lats) + .001 };
  const routeShape = { points: places.map(([lon, lat]): [number, number] => [(lon - frame.west) / (frame.east - frame.west), (frame.north - lat) / (frame.north - frame.south)]) };
  const place = findPlace({ status: "available", frame, tilesUrl: "/t.pmtiles" }, routeShape, provinces)!;
  return { ...baseInput, routeShape, place };
}

const ROUTES = {
  wide: run([100.50, 13.75], [100.55, 13.751], [100.60, 13.75]),
  tall: run([100.55, 13.68], [100.551, 13.75], [100.55, 13.82]),
  tiny: run([100.55, 13.75], [100.5501, 13.7501]),
  closed: run([100.54, 13.73], [100.56, 13.73], [100.56, 13.75], [100.54, 13.75], [100.54, 13.73]),
};
const flyover = (patch: Partial<ShareOptions> = {}) => options({ style: "flyover", ...patch });
const NONE: ShareOptions["secondary"] = [null, null, null];

test("a Race's name titles the Flyover", () => {
  const svg = renderShareSvg({ ...ROUTES.wide, raceName: "บางแสน 21" }, flyover(), ctx);
  expect(texts(svg).map((drawn) => drawn.text)).toContain("บางแสน 21");
});

const cameraAt = (input: ReturnType<typeof run>, chosen: ShareOptions, seconds: number) => flyoverScript(input.place, input.routeShape, chosen).viewAt(seconds).camera;
/** The points of the drawn route line. */
function drawnRoute(svg: string): [number, number][] {
  const d = /<g data-share-route="">.*?<path d="([^"]*)"/.exec(svg)![1]!;
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}
const inFrame = (points: readonly (readonly [number, number])[], size: ShareSize) =>
  points.every(([x, y]) => x >= 0 && y >= 0 && x <= SHARE_SIZES[size].width && y <= SHARE_SIZES[size].height);

test("a place is found only for a run with a map frame that started in a province", () => {
  const { routeShape, place } = ROUTES.wide;
  expect(place.province.iso).toBe("TH-10");
  expect(findPlace({ status: "unavailable", reason: "no_gps" }, routeShape, provinces)).toBeNull();
  expect(findPlace({ status: "available", frame: place.frame, tilesUrl: "/t" }, null, provinces)).toBeNull();
  const abroad = { north: 35.7, south: 35.6, west: 139.6, east: 139.8 };
  expect(findPlace({ status: "available", frame: abroad, tilesUrl: "/t" }, routeShape, provinces)).toBeNull();
});

describe("camera", () => {
  test.each(sizes)("%s: opens on the whole of Thailand, or closer on the province", (size) => {
    const input = ROUTES.wide, frame = SHARE_SIZES[size];
    const country = cameraAt(input, flyover({ size }), 0), province = cameraAt(input, flyover({ size, flyoverOpening: "province" }), 0);
    const seen = (camera: typeof country, points: readonly Point[]) => points.map((point) => perspective(camera, point, frame));
    expect(inFrame(seen(country, countryCorners(provinces)), size)).toBe(true);
    expect(inFrame(seen(province, provinceCorners(input.place.province)), size)).toBe(true);
    expect(province.scale).toBeGreaterThan(country.scale * 2);
  });

  test.each(sizes)("%s: the whole route ends clear of the words, with and without secondary numbers", (size) => {
    for (const input of Object.values(ROUTES)) {
      for (const secondary of [NONE, ["pace", "heartRate", "cadence"] as ShareOptions["secondary"]]) {
        const svg = renderShareSvg(input, flyover({ size, secondary, title: "ว".repeat(30) + " " + "W".repeat(29) }), ctx);
        const route = drawnRoute(svg);
        const top = Math.min(...[...svg.matchAll(/<text [^>]*y="([\d.]+)"[^>]*font-size="([\d.]+)"/g)].map((m) => Number(m[1]) - Number(m[2])));
        expect(inFrame(route, size)).toBe(true);
        // Half the line and its halo, and the head, stay above the words.
        expect(Math.max(...route.map(([, y]) => y)) + 20).toBeLessThan(top);
        expect(Math.min(...route.map(([, y]) => y))).toBeGreaterThan(40);
      }
    }
  });

  test.each(["country", "province"] as const)("from the %s it never jumps", (flyoverOpening) => {
    for (const size of sizes) {
      const input = ROUTES.tall, script = flyoverScript(input.place, input.routeShape, flyover({ size, flyoverOpening }));
      const start = placeRoute(input.routeShape.points, input.place.frame)[0]!;
      const at = (frame: number) => {
        const { camera } = script.viewAt(frame / 60);
        return { camera, point: perspective(camera, start, SHARE_SIZES[size]) };
      };
      let before = at(0);
      for (let frame = 1; frame <= script.seconds * 60; frame++) {
        const now = at(frame);
        expect(Math.abs(Math.log(now.camera.scale / before.camera.scale))).toBeLessThan(.12);
        expect(Math.abs(now.camera.pitch - before.camera.pitch)).toBeLessThan(1.5);
        expect(Math.hypot(now.point[0] - before.point[0], now.point[1] - before.point[1])).toBeLessThan(80);
        before = now;
      }
    }
  });

  test("tilts into the route, except with the route alone", () => {
    expect(cameraAt(ROUTES.wide, flyover(), 6).pitch).toBe(55);
    for (const seconds of [0, 1.5, 6]) expect(cameraAt(ROUTES.wide, flyover({ flyoverDetail: "route" }), seconds).pitch).toBe(0);
  });
});

describe("Flyover SVG", () => {
  test("the route sits where the map's camera puts it, and is not drawn before the zoom ends", () => {
    for (const size of sizes) {
      const input = ROUTES.closed, chosen = flyover({ size });
      const camera = cameraAt(input, chosen, 6);
      const expected = placeRoute(input.routeShape.points, input.place.frame).map((point) => perspective(camera, point, SHARE_SIZES[size]));
      const drawn = drawnRoute(renderShareSvg(input, chosen, ctx));
      expect(drawn).toHaveLength(expected.length);
      drawn.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(expected[i]![0], 0);
        expect(y).toBeCloseTo(expected[i]![1], 0);
      });
      expect(renderShareSvg(input, chosen, { ...ctx, progress: .4 })).not.toContain("data-share-route");
      expect(renderShareSvg(input, chosen, { ...ctx, progress: .75 })).toContain("data-route-head");
    }
  });

  test("with a place the map shows through and is credited whatever is hidden; without one neither", () => {
    const chosen = flyover({ showBrandMark: false, showRoute: false, secondary: NONE });
    const placed = renderShareSvg(ROUTES.wide, chosen, ctx);
    const plain = renderShareSvg({ ...ROUTES.wide, place: null }, chosen, ctx);
    const background = '<rect width="1080" height="1920"';
    expect(texts(placed).map((run) => run.text)).toContain("© OpenStreetMap");
    expect(placed).toContain("data-share-route");
    expect(placed).not.toContain(background);
    expect(plain).not.toContain("© OpenStreetMap");
    expect(plain).toContain("data-share-route");
    expect(plain).toContain(background);
  });

  test("a hidden or missing number leaves no label, and with none the words move down", () => {
    const labels = (svg: string) => texts(svg).map((run) => run.text).filter((text) => /^(AVG|ELEV|CADENCE)/.test(text));
    const one = renderShareSvg(ROUTES.wide, flyover({ secondary: [null, "pace", "power"] }), ctx);
    const none = renderShareSvg(ROUTES.wide, flyover({ secondary: NONE }), ctx);
    expect(labels(one)).toEqual(["AVG PACE"]);
    expect(labels(none)).toEqual([]);
    const titleY = (svg: string) => Number(/<text x="72" y="([\d.]+)"[^>]*>RUN</.exec(svg)![1]);
    expect(titleY(none)).toBeGreaterThan(titleY(one));
  });
});
