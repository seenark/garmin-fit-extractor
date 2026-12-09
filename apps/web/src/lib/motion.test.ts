import { describe, expect, test } from "bun:test";

import { project, releaseDecision, rubberband, stepSpring, VelocityTracker, type SpringState } from "./motion";

function run(from: number, to: number, velocity: number, damping: number, response = 0.35) {
  let s: SpringState = { x: from, v: velocity };
  const xs = [from];
  for (let i = 0; i < 300; i++) {
    s = stepSpring(s, to, 1 / 60, damping, response);
    xs.push(s.x);
  }
  return xs;
}

describe("spring", () => {
  test("critically damped settles on target without overshoot", () => {
    const xs = run(0, 100, 0, 1);
    expect(Math.max(...xs)).toBeLessThanOrEqual(100.0001);
    expect(xs.at(-1)!).toBeCloseTo(100, 2);
  });

  test("initial velocity carries the value past its start", () => {
    const still = run(0, 100, 0, 1)[1];
    const flung = run(0, 100, 2000, 1)[1];
    expect(flung).toBeGreaterThan(still);
    const away = run(0, 100, -2000, 1)[1];
    expect(away).toBeLessThan(still);
  });

  test("under-damped spring overshoots", () => {
    expect(Math.max(...run(0, 100, 0, 0.6))).toBeGreaterThan(100);
  });
});

describe("project and rubberband", () => {
  test("project follows v/1000 * d/(1-d)", () => {
    expect(project(1000)).toBeCloseTo(499, 6);
    expect(project(1000, 0.99)).toBeCloseTo(99, 6);
    expect(project(-500)).toBeCloseTo(-249.5, 6);
  });

  test("rubberband follows o*dim*c/(dim+c|o|)", () => {
    expect(rubberband(100, 400)).toBeCloseTo((100 * 400 * 0.55) / (400 + 55), 9);
    expect(rubberband(-100, 400)).toBeCloseTo(-(100 * 400 * 0.55) / (400 + 55), 9);
    expect(rubberband(0, 400)).toBe(0);
    expect(rubberband(1e6, 400)).toBeLessThan(400);
  });
});

describe("velocity tracker", () => {
  test("uses only the last five samples", () => {
    const t = new VelocityTracker();
    t.add(0, 0);
    t.add(1000, 10); // stale burst, dropped below
    for (let i = 0; i < 5; i++) t.add(1000 + i * 10, 20 + i * 10);
    expect(t.velocity()).toBeCloseTo(1000, 6);
  });

  test("is zero with fewer than two samples", () => {
    const t = new VelocityTracker();
    expect(t.velocity()).toBe(0);
    t.add(5, 0);
    expect(t.velocity()).toBe(0);
  });
});

describe("releaseDecision", () => {
  const size = 400;
  test("short fast flick commits", () => {
    expect(releaseDecision({ position: 30, velocity: 1500, size })).toBe("commit");
  });
  test("long slow drag commits", () => {
    expect(releaseDecision({ position: 250, velocity: 0, size })).toBe("commit");
  });
  test("short slow drag cancels", () => {
    expect(releaseDecision({ position: 60, velocity: 20, size })).toBe("cancel");
  });
  test("reversing direction cancels even when far", () => {
    expect(releaseDecision({ position: 250, velocity: -300, size })).toBe("cancel");
  });
});
