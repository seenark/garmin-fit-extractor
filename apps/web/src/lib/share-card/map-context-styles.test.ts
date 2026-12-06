import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options } from "./fixtures";
import type { ShareInput } from "./model";
import { MAP_UNIT_EXTENT, type MapContextImage } from "./map-context";
import { SHARE_SIZES, type ShareSize, type ShareStyleId } from "./options";
import { SHARE_STYLE_MAP_CONTEXT } from "./styles";
import { renderShareSvg } from "./svg";

const mapImage: MapContextImage = { href: "data:image/png;base64,AAAA", unit: { ...MAP_UNIT_EXTENT } };
const points: [number, number][] = [[0, .3], [.5, 0], [1, .5], [.8, 1]];
const input: ShareInput = { ...baseInput, routeShape: { points }, mapImage };
const sizes = Object.keys(SHARE_SIZES) as ShareSize[];
const styles = Object.entries(SHARE_STYLE_MAP_CONTEXT) as [ShareStyleId, boolean][];
const render = (style: ShareStyleId, size: ShareSize, mapContext: boolean) => renderShareSvg(input, options({ style, size, mapContext }), ctx);
const numbers = (svg: string, pattern: RegExp) => pattern.exec(svg)!.slice(1).map(Number) as [number, number, number, number];

describe.each(styles.filter(([, supported]) => supported))("Map Context on %s", (style) => {
  test.each(sizes)("draws the map, its attribution and the fade inside the route box under the line on %s", (size) => {
    const svg = render(style, size, true);
    // One map per card: its mask and clip ids are fixed, so a second copy would break both.
    expect(svg.split("data-share-map").length - 1).toBe(1);
    expect(svg).toContain(`<image href="${mapImage.href}"`);
    expect(svg).toContain("© OpenStreetMap");
    // Styles that draw the route with routeElements must layer the map under it; Matrix and Trail draw their own route marks.
    if (svg.includes("data-share-route")) expect(svg.indexOf("data-share-route", svg.indexOf("data-share-map"))).toBeGreaterThan(-1);
    const [bx, by, bw, bh] = numbers(svg, /<clipPath id="map-box"><rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/);
    const { width, height } = SHARE_SIZES[size];
    expect(bx).toBeGreaterThanOrEqual(0);
    expect(by).toBeGreaterThanOrEqual(0);
    expect(bx + bw).toBeLessThanOrEqual(width);
    expect(by + bh).toBeLessThanOrEqual(height);
    const [fx, fy, fw, fh] = numbers(svg, /<mask id="map-fade"[^>]*><rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/);
    expect(fx).toBeGreaterThanOrEqual(bx);
    expect(fy).toBeGreaterThanOrEqual(by);
    expect(fx + fw).toBeLessThanOrEqual(bx + bw);
    expect(fy + fh).toBeLessThanOrEqual(by + bh);
    const [tx, ty] = numbers(svg, /<text x="([\d.-]+)" y="([\d.-]+)"[^>]*>© OpenStreetMap()()/);
    expect(tx).toBeLessThanOrEqual(bx + bw);
    expect(ty).toBeLessThanOrEqual(by + bh);
  });
});

describe.each(styles.filter(([, supported]) => !supported))("Map Context on %s (unsupported)", (style) => {
  test.each(sizes)("ignores the switch on %s", (size) => {
    expect(render(style, size, true)).toBe(render(style, size, false));
  });
});
