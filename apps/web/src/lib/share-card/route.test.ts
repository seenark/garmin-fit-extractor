import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options } from "./fixtures";
import type { ShareInput } from "./model";
import { renderShareSvg } from "./svg";
import { fitRoute, routeElements } from "./styles/parts/route";

const box = { x: 100, y: 200, width: 400, height: 300 };
const colors = { line: "#111111", start: "#222222", end: "#333333" };
const withRoute = { ...baseInput, routeShape: { points: [[0, .25], [.5, 0], [1, .5], [.8, .75]] as [number, number][] } };
const render = (input: ShareInput = withRoute, patch = {}) => renderShareSvg(input, options(patch), ctx);

describe("fitRoute", () => {
  test("keeps every point inside the box and preserves the aspect ratio", () => {
    const fitted = fitRoute([[0, 0], [1, 0], [1, .5]], box);
    for (const [x, y] of fitted) {
      expect(x).toBeGreaterThanOrEqual(box.x - 1e-9);
      expect(x).toBeLessThanOrEqual(box.x + box.width + 1e-9);
      expect(y).toBeGreaterThanOrEqual(box.y - 1e-9);
      expect(y).toBeLessThanOrEqual(box.y + box.height + 1e-9);
    }
    const [a, b, c] = fitted as [[number, number], [number, number], [number, number]];
    expect((b[0] - a[0]) / (c[1] - b[1])).toBeCloseTo(2);
  });

  test("two identical points collapse to the box centre without NaN", () => {
    const fitted = fitRoute([[.5, .5], [.5, .5]], box);
    expect(fitted).toEqual([[300, 350], [300, 350]]);
    expect(routeElements([[.5, .5], [.5, .5]], box, colors)).not.toMatch(/NaN|Infinity/);
  });
});

describe("Minimal share SVG route", () => {
  test("draws the route when the run has one and the option is on", () => {
    expect(render()).toContain('data-share-route=""');
  });
  test("draws no route when the option is off or the run has no route", () => {
    expect(render(withRoute, { showRoute: false })).not.toContain("data-share-route");
    expect(render({ ...baseInput, routeShape: null })).not.toContain("data-share-route");
  });
  test("works on every size", () => {
    for (const size of ["story", "portrait", "square"] as const) expect(render(withRoute, { size })).toContain("data-share-route");
  });
});
