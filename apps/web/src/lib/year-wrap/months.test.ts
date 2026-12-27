import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../summary-card/summary-api";
import { buildGlobe, buildMonths, longestCaption, monthBox, monthsAt } from "./months";

let seq = 0;
const row = (localDate: string, distanceMeters: number, points: [number, number][] | null = [[0.1, 0.2], [0.5, 0.4], [0.9, 0.8]]): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: distanceMeters * 0.31, elevationGainMeters: 40.4, runType: null, shoes: [],
  routeShape: points && { points }, mapFrame: { status: "unavailable", reason: "no_gps" },
});
const story = (rows: SummaryRow[]) => buildMonths({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: null })!;
const year = (count: number) => Array.from({ length: count }, (_, i) => row(`2025-${String(1 + Math.floor(i * 12 / count)).padStart(2, "0")}-15`, 5000.1 + i));

describe("Year Months", () => {
  for (const count of [1, 5, 400]) {
    for (const seconds of [8, 14, 30]) {
      for (const globe of [true, false]) {
        test(`${count} runs in ${seconds} s ${globe ? "with" : "without"} the globe: the grid completes first, and the end holds the exact totals`, () => {
          const built = story(year(count));
          const { runCount, distanceMeters, timerSeconds, elevationGainMeters } = built.totals;
          const complete = { complete: true, settled: count, runCount, distanceMeters, timerSeconds, elevationGainMeters, month: null };
          const gridDone = seconds - (globe ? 4 : 0) - 0.01;
          expect(monthsAt(built, { seconds, globe }, gridDone)).toMatchObject({ ...complete, live: [], globe: 0 });
          const end = monthsAt(built, { seconds, globe }, seconds);
          expect(end).toMatchObject({ ...complete, live: [], unit: 1, globe: globe ? 1 : 0 });
          if (globe) expect(end.yaw).toBeCloseTo(0);
        });
      }
    }
  }

  test("each route stays inside its own month's box", () => {
    for (const { month, path } of story(year(24)).runs) {
      const box = monthBox(month);
      for (const [x, y] of path!.points) {
        expect(x).toBeGreaterThanOrEqual(box.x - 1e-6);
        expect(x).toBeLessThanOrEqual(box.x + box.width + 1e-6);
        expect(y).toBeGreaterThanOrEqual(box.y - 1e-6);
        expect(y).toBeLessThanOrEqual(box.y + box.height + 1e-6);
      }
    }
  });

  test("the caption names the longest route, and says run only when no run was longer", () => {
    const rows = [row("2025-03-09", 21100), row("2025-04-01", 10000)];
    expect(longestCaption(story(rows), true)).toEqual(["LONGEST RUN", "9 MAR · 21.1 KM · +40 M"]);
    expect(longestCaption(story(rows), false)[1]).toBe("9 MAR · 21.1 KM");
    expect(longestCaption(story([...rows, row("2025-05-01", 42195, null)]), true)[0]).toBe("LONGEST ROUTE");
  });

  test("the globe holds every route on the sphere, the longest upright and facing the viewer", () => {
    const north = row("2025-02-01", 30000, [[0.5, 1], [0.5, 0]]);
    for (const rows of [[north], [north, ...year(7)], [north, ...year(400)]]) {
      const globe = buildGlobe(story(rows));
      expect(globe.others).toHaveLength(rows.length - 1);
      for (const point of [globe.longest, ...globe.others].flat()) expect(Math.hypot(...point)).toBeCloseTo(1, 6);
      const [from, to] = [globe.longest[0]!, globe.longest.at(-1)!];
      expect(to[1]).toBeGreaterThan(from[1]);
      expect(from[2]).toBeGreaterThan(0);
    }
  });

  test("a year with no Route Shape has no Year Months", () => {
    expect(story([row("2025-01-01", 5000, null)])).toBeNull();
  });
});
