import { describe, expect, test } from "bun:test";
import { ROUTE_BOX, TILE, fitRoute } from "./run-icon-route";

const points = (d: string) => [...d.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g)].map(m => [Number(m[1]), Number(m[2])] as const);

describe("fitRoute", () => {
  test("keeps the aspect ratio and centres a wide route with an equal margin", () => {
    const fitted = points(fitRoute([[0, 0.25], [1, 0.25], [1, 0.75]]).d);
    const xs = fitted.map(p => p[0]), ys = fitted.map(p => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(ROUTE_BOX, 0);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(ROUTE_BOX / 2, 0);
    expect(Math.min(...xs)).toBeCloseTo(TILE - Math.max(...xs), 0);
    expect(Math.min(...ys)).toBeCloseTo(TILE - Math.max(...ys), 0);
  });

  test("a route that fills only part of the unit square still spans the box", () => {
    const fitted = points(fitRoute([[0.4, 0.4], [0.5, 0.6]]).d);
    expect(Math.max(...fitted.map(p => p[1])) - Math.min(...fitted.map(p => p[1]))).toBeCloseTo(ROUTE_BOX, 0);
  });

  test("starts at the first point and a single-point route does not divide by zero", () => {
    const { d, start } = fitRoute([[0.2, 0.2], [0.8, 0.9]]);
    expect(points(d)[0]).toEqual([Number(start[0].toFixed(1)), Number(start[1].toFixed(1))] as const);
    expect(fitRoute([[0.5, 0.5], [0.5, 0.5]]).d).toBe("M30.0 30.0L30.0 30.0");
  });
});
