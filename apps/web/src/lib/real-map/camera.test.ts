import { describe, expect, test } from "bun:test";
import { fit, mercatorX, mercatorY, PITCH, perspective, sharesOf, tiltedView, type Camera, type Point, type Size } from "./camera";

const TALL: Size = { width: 1080, height: 1920 };
const SIZES: Size[] = [TALL, { width: 1080, height: 1350 }, { width: 1080, height: 1080 }];
const at = (lon: number, lat: number): Point => [mercatorX(lon), mercatorY(lat)];
/** An invented triangle of `east` by `north` degrees. */
const route = (east: number, north: number): Point[] => [at(100.5, 13.7), at(100.5 + east, 13.7), at(100.5 + east / 2, 13.7 + north)];
const boxOf = ({ width, height }: Size) => ({ left: 90, top: height * 0.17, right: width - 90, bottom: height * 0.65 });

describe("a shorter frame", () => {
  test("is a crop of the tall one, not another perspective", () => {
    const points = route(0.02, 0.02);
    const camera: Camera = { ...fit(points, boxOf(TALL), TALL), pitch: PITCH };
    for (const size of SIZES.slice(1)) {
      for (const point of [...points, at(100.53, 13.74), at(100.47, 13.66)]) {
        const [x, y] = perspective(camera, point, TALL);
        const [cropX, cropY] = perspective(camera, point, size);
        expect(cropX).toBeCloseTo(x);
        expect(cropY).toBeCloseTo(y - (TALL.height - size.height) / 2);
      }
    }
  });
});

describe("a tilted view", () => {
  const routes = {
    wide: route(0.2, 0.002),
    tall: route(0.002, 0.2),
    tiny: route(0.00001, 0.00001),
    closed: [...route(0.03, 0.03), at(100.5, 13.7)],
  };
  for (const [name, points] of Object.entries(routes)) {
    test(`keeps a ${name} route inside its box at every size`, () => {
      for (const size of SIZES) {
        const box = boxOf(size);
        const camera: Camera = { ...tiltedView(points, fit(points, box, size), box, size), pitch: PITCH };
        for (const point of points) {
          const [x, y] = perspective(camera, point, size);
          expect(x).toBeGreaterThanOrEqual(box.left - 0.1);
          expect(x).toBeLessThanOrEqual(box.right + 0.1);
          expect(y).toBeGreaterThanOrEqual(box.top - 0.1);
          expect(y).toBeLessThanOrEqual(box.bottom + 0.1);
        }
      }
    });
  }
});

test("a route that goes nowhere stays finite", () => {
  const points = [at(100.5, 13.7), at(100.5, 13.7), at(100.5, 13.7)];
  expect(sharesOf(points).every(Number.isFinite)).toBe(true);
  for (const size of SIZES) {
    const view = fit(points, boxOf(size), size);
    expect([view.x, view.y, view.scale].every(Number.isFinite)).toBe(true);
  }
});
