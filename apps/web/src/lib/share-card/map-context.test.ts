import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options } from "./fixtures";
import type { ShareInput } from "./model";
import { MAP_ROUTE_PADDING } from "./styles/parts/route";
import { MAP_RASTER_PX, MAP_UNIT_EXTENT, mapCamera, mapRasterPx, type MapContextImage } from "./map-context";
import { separateCellPx } from "../summary-card/render";
import { SHARE_SIZES, parseShareOptions, type ShareSize } from "./options";
import { SHARE_STYLE_MAP_CONTEXT } from "./styles";
import { renderShareSvg } from "./svg";

const mapImage: MapContextImage = { href: "data:image/png;base64,AAAA", unit: { ...MAP_UNIT_EXTENT } };
const points: [number, number][] = [[0, .3], [.5, 0], [1, .5], [.8, 1]];
const run: ShareInput = { ...baseInput, routeShape: { points } };
const withMap: ShareInput = { ...run, mapImage };
const on = { style: "glass" as const, mapContext: true };
const render = (input: ShareInput, patch = {}) => renderShareSvg(input, options({ style: "glass", ...patch }), ctx);
const levels = [0, .25, .5, .75, 1];
const sizes = Object.keys(SHARE_SIZES) as ShareSize[];

const num = (svg: string, pattern: RegExp) => Number(pattern.exec(svg)![1]);
/** The fade mask's rounded rectangle and its blur. */
function fade(svg: string) {
  const [, x, y, width, height, rx, ry] = /<mask id="map-fade"[^>]*><rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)" rx="([\d.-]+)" ry="([\d.-]+)"/.exec(svg)!.map(Number) as number[];
  return { x: x!, y: y!, width: width!, height: height!, rx: rx!, ry: ry!, blur: num(svg, /<filter id="map-soft"[^>]*><feGaussianBlur stdDeviation="([\d.]+)"/) };
}

describe("Map Context on Glass", () => {
  test("off draws exactly the card without it, even when an image is ready or the style is not asked", () => {
    const baseline = render(run);
    expect(baseline).not.toContain("data-share-map");
    expect(render(withMap)).toBe(baseline);
    expect(render(withMap, { mapContext: false, mapFade: 1, mapRoundness: 0 })).toBe(baseline);
    // Switched on but the map is not ready yet.
    expect(render(run, { mapContext: true })).toBe(baseline);
  });

  test("on draws the map and its attribution inside the route box, under the line", () => {
    for (const size of sizes) {
      const svg = render(withMap, { ...on, size });
      expect(svg).toContain(`<image href="${mapImage.href}"`);
      expect(svg).toContain("© OpenStreetMap");
      expect(svg.indexOf("data-share-map")).toBeLessThan(svg.indexOf("data-share-route"));
      const [, bx, by, bw, bh] = /<clipPath id="map-box"><rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/.exec(svg)!.map(Number) as number[];
      const mask = fade(svg);
      expect(mask.x).toBeGreaterThanOrEqual(bx!);
      expect(mask.y).toBeGreaterThanOrEqual(by!);
      expect(mask.x + mask.width).toBeLessThanOrEqual(bx! + bw!);
      expect(mask.y + mask.height).toBeLessThanOrEqual(by! + bh!);
      const [, tx, ty] = /<text x="([\d.-]+)" y="([\d.-]+)"[^>]*>© OpenStreetMap/.exec(svg)!.map(Number) as number[];
      expect(tx).toBeLessThanOrEqual(bx! + bw!);
      expect(ty).toBeLessThanOrEqual(by! + bh!);
    }
  });

  test("the image uses the route's own scale and offset, so the start of the line lands on its map position", () => {
    for (const size of sizes) {
      const svg = render(withMap, { ...on, size });
      const [, ix, iy, iw, ih] = /<image href="[^"]*" x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/.exec(svg)!.map(Number) as number[];
      // Image spans the unit extent: the box-relative position of unit point p is image origin + (p - extent origin) / extent size * image size.
      const { x0, y0, x1, y1 } = mapImage.unit;
      const [, cx, cy] = /<g data-share-route=""><path[^>]*\/><circle cx="([\d.-]+)" cy="([\d.-]+)"/.exec(svg)!.map(Number) as number[];
      const [u, v] = points[0]!;
      expect(Math.abs(ix! + (u - x0) / (x1 - x0) * iw! - cx!)).toBeLessThan(.6);
      expect(Math.abs(iy! + (v - y0) / (y1 - y0) * ih! - cy!)).toBeLessThan(.6);
      // The raster is square in the unit plane, so it stays square on the card.
      expect(iw! / ih!).toBeCloseTo(1, 2);
    }
  });

  test("with the map on the route keeps its padding inside the box; with it off the fit is untouched", () => {
    const coords = (svg: string) => {
      const n = /<g data-share-route=""><path d="([^"]+)"/.exec(svg)![1]!.match(/-?[\d.]+/g)!.map(Number);
      const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1);
      return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    };
    for (const size of sizes) {
      const onSvg = render(withMap, { ...on, size });
      const [, bx, by, bw, bh] = /<clipPath id="map-box"><rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/.exec(onSvg)!.map(Number) as number[];
      const pad = MAP_ROUTE_PADDING * Math.min(bw!, bh!);
      const fitted = coords(onSvg), plain = coords(render(withMap, { size }));
      expect(fitted.minX).toBeGreaterThanOrEqual(bx! + pad);
      expect(fitted.maxX).toBeLessThanOrEqual(bx! + bw! - pad);
      expect(fitted.minY).toBeGreaterThanOrEqual(by! + pad);
      expect(fitted.maxY).toBeLessThanOrEqual(by! + bh! - pad);
      expect(plain).toEqual(coords(render(run, { size })));
      expect(plain.maxX - plain.minX).toBeGreaterThan(fitted.maxX - fitted.minX);
    }
  });

  test("every fade and roundness level draws a different, steadily changing mask, the same way on every size", () => {
    for (const size of sizes) {
      const fades = levels.map((mapFade) => fade(render(withMap, { ...on, size, mapFade })));
      for (let i = 1; i < fades.length; i++) {
        expect(fades[i]!.x).toBeGreaterThan(fades[i - 1]!.x);
        expect(fades[i]!.blur).toBeGreaterThan(fades[i - 1]!.blur);
      }
      const shapes = levels.map((mapRoundness) => fade(render(withMap, { ...on, size, mapRoundness })));
      for (let i = 1; i < shapes.length; i++) expect(shapes[i]!.rx / (shapes[i]!.width / 2)).toBeGreaterThan(shapes[i - 1]!.rx / (shapes[i - 1]!.width / 2));
      // 1 is the ellipse that fits the box; 0 keeps a small corner.
      expect(shapes[4]!.rx).toBeCloseTo(shapes[4]!.width / 2, 0);
      expect(shapes[4]!.ry).toBeCloseTo(shapes[4]!.height / 2, 0);
      expect(shapes[0]!.rx).toBeLessThan(shapes[0]!.width / 4);
    }
  });

  test("amounts between the old levels land between their masks", () => {
    const [a, b, c] = [.25, .375, .5].map((mapFade) => fade(render(withMap, { ...on, mapFade })));
    expect(b!.x).toBeGreaterThan(a!.x);
    expect(b!.x).toBeLessThan(c!.x);
  });

  test("a style without Map Context ignores the switch", () => {
    expect(SHARE_STYLE_MAP_CONTEXT.glass).toBe(true);
    expect(SHARE_STYLE_MAP_CONTEXT.checklist).toBe(false);
    for (const style of ["checklist"] as const) {
      expect(renderShareSvg(withMap, options({ style, mapContext: true }), ctx)).toBe(renderShareSvg(run, options({ style }), ctx));
    }
  });

  test("no route, or the route hidden, means no map", () => {
    expect(render({ ...withMap, routeShape: null }, on)).not.toContain("data-share-map");
    expect(render(withMap, { ...on, showRoute: false })).not.toContain("data-share-map");
  });
});

describe("Map Context options", () => {
  test("old stored options without the new fields get the defaults", () => {
    const parsed = parseShareOptions({ style: "glass", theme: "nope", showRoute: false });
    expect(parsed).toMatchObject({ mapContext: false, mapFade: .5, mapRoundness: .5, showRoute: false });
  });

  test("each map field validates alone", () => {
    expect(parseShareOptions({ mapContext: true, mapFade: .8, mapRoundness: 0 })).toMatchObject({ mapContext: true, mapFade: .8, mapRoundness: 0 });
    expect(parseShareOptions({ mapContext: "yes", mapFade: 9, mapRoundness: .2 })).toMatchObject({ mapContext: false, mapFade: .5, mapRoundness: .2 });
    expect(parseShareOptions({ mapContext: true, mapFade: -1, mapRoundness: .4 })).toMatchObject({ mapContext: true, mapFade: .5, mapRoundness: .4 });
  });
});

describe("mapCamera", () => {
  const frame = { north: 13.8, south: 13.7, west: 100.5, east: 100.6 };

  test("centres the canvas on the middle of the extent and spans exactly the extent's width", () => {
    const { center, zoom } = mapCamera(frame);
    expect(center[0]).toBeCloseTo(100.55, 9);
    expect(center[1]).toBeCloseTo(13.75, 9);
    // 2400 px of 512 px-world tiles at this zoom cover 360 * 2400 / (512 * 2^zoom) degrees of longitude: the extent's 2.5 frames.
    expect(360 * 2400 / (512 * 2 ** zoom)).toBeCloseTo(2.5 * 0.1, 9);
  });

  test("off-centre extents move the centre, halving the span adds one zoom level", () => {
    const left = mapCamera(frame, { x0: -1, y0: 0, x1: 0, y1: 1 });
    expect(left.center[0]).toBeCloseTo(100.45, 9);
    expect(left.center[1]).toBeCloseTo(13.75, 9);
    const whole = mapCamera(frame, { x0: 0, y0: 0, x1: 1, y1: 1 });
    const half = mapCamera(frame, { x0: 0, y0: 0, x1: .5, y1: .5 });
    expect(half.zoom - whole.zoom).toBeCloseTo(1, 9);
  });
});

describe("route backdrop", () => {
  const styles = Object.keys(SHARE_STYLE_MAP_CONTEXT) as (keyof typeof SHARE_STYLE_MAP_CONTEXT)[];
  const photo = { background: "photo" as const };
  const draw = (style: (typeof styles)[number], patch = {}) => renderShareSvg(run, options({ style, ...patch }), ctx);

  test("parses like the map amounts and defaults to 0", () => {
    expect(parseShareOptions({})).toMatchObject({ routeBackdrop: 0 });
    expect(parseShareOptions({ routeBackdrop: .4, mapFade: 9 })).toMatchObject({ routeBackdrop: .4, mapFade: .5 });
    expect(parseShareOptions({ routeBackdrop: 2 }).routeBackdrop).toBe(0);
    expect(parseShareOptions({ routeBackdrop: "1" }).routeBackdrop).toBe(0);
  });

  test("at 0, or over a theme background, every style draws exactly the old card", () => {
    for (const style of styles) {
      const baseline = draw(style, photo);
      expect(baseline).not.toContain("data-share-plate");
      expect(draw(style, { ...photo, routeBackdrop: 0 })).toBe(baseline);
      expect(draw(style, { routeBackdrop: .8 })).toBe(draw(style));
    }
  });

  test("above 0 every style gets one plate in the theme surface colour at that opacity, under the route", () => {
    // Checklist shows no route at all; Flyover takes no photo or transparent background, so it never has a plate.
    for (const style of styles.filter((id) => id !== "checklist" && id !== "flyover")) {
      const svg = draw(style, { ...photo, routeBackdrop: .6 });
      expect(svg.split("data-share-plate").length - 1).toBe(1);
      expect(svg).toMatch(/data-share-plate="" [^>]*fill-opacity="0\.6"/);
      // Matrix and Trail draw their own route marks; the rest draw a route line after the plate.
      if (style !== "matrix" && style !== "trail") expect(svg.indexOf("data-share-route", svg.indexOf("data-share-plate"))).toBeGreaterThan(-1);
    }
  });

  test("the plate follows the map roundness and sits under the map when Map Context is on", () => {
    const rx = (svg: string) => num(svg, /data-share-plate="" [^>]*rx="([\d.-]+)"/);
    const square = render(withMap, { ...photo, routeBackdrop: 1, mapRoundness: 0 }), round = render(withMap, { ...photo, routeBackdrop: 1, mapRoundness: 1 });
    expect(rx(round)).toBeGreaterThan(rx(square));
    const both = render(withMap, { ...on, ...photo, routeBackdrop: 1 });
    expect(both.indexOf("data-share-plate")).toBeLessThan(both.indexOf("data-share-map"));
    expect(both.indexOf("data-share-map")).toBeLessThan(both.indexOf("data-share-route"));
  });
});

describe("Map Context raster size", () => {
  test("a cell gets twice its pixels, never above the overlay raster or below 256", () => {
    expect(mapRasterPx(10_000)).toBe(MAP_RASTER_PX);
    expect(mapRasterPx(10)).toBe(256);
  });
  test("a full 24-map story grid and a 16-map square grid render each map at twice its cell, far below the overlay raster", () => {
    expect(mapRasterPx(separateCellPx("story", 24))).toBe(460);
    expect(mapRasterPx(separateCellPx("square", 16))).toBe(460);
    expect(mapRasterPx(separateCellPx("story", 2))).toBe(920);
    expect(MAP_RASTER_PX).toBe(2400);
  });
});
