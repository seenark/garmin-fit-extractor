import { expect, test } from "bun:test";
import { springEasing } from "./spring-easing";

test("a critically damped spring eases from 0 to 1 without overshoot and settles in under a second", () => {
  const { easing, duration } = springEasing(1, 0.38);
  const stops = easing.slice("linear(".length, -1).split(", ").map(Number);
  expect(stops[0]).toBe(0);
  expect(stops.at(-1)).toBe(1);
  expect(Math.max(...stops)).toBeLessThanOrEqual(1);
  expect(stops.every((stop, i) => i === 0 || stop >= stops[i - 1]!)).toBe(true);
  expect(duration).toBeGreaterThan(300);
  expect(duration).toBeLessThan(1000);
});

test("a slower response takes longer", () => {
  expect(springEasing(1, 0.6).duration).toBeGreaterThan(springEasing(1, 0.38).duration);
});
