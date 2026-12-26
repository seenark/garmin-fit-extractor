import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../summary-card/summary-api";
import type { WrapInput } from "./cards/contract";
import { buildLines, LINES_BOX, linesAt, linesFigures, taglineParts } from "./lines";

let seq = 0;
const row = (localDate: string, extra: Partial<SummaryRow> = {}): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters: 5000, timerTimeSeconds: 1500, elevationGainMeters: null, runType: null, shoes: [],
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" }, ...extra,
});
/** A run with a diagonal Route Shape in a frame about 2 km wide centred on `lat`, `lon`. */
const drawn = (localDate: string, lat = 13.7, lon = 100.5, extra: Partial<SummaryRow> = {}) => row(localDate, {
  routeShape: { points: [[0.1, 0.2], [0.5, 0.4], [0.9, 0.8]] },
  mapFrame: { status: "available", frame: { north: lat + 0.01, south: lat - 0.01, west: lon - 0.01, east: lon + 0.01 }, tilesUrl: "/t.pmtiles" },
  ...extra,
});
const input = (rows: SummaryRow[], year = 2025, today = "2026-03-01"): WrapInput => ({ year, today, rows, previousYears: [], shoes: null });
const story = (rows: SummaryRow[], year?: number, today?: string) => buildLines(input(rows, year, today))!;
const options = { seconds: 12, month: true };
/** `count` runs across 2025 with totals that do not add up in round numbers. */
const year = (count: number) => Array.from({ length: count }, (_, i) => {
  const date = `2025-${String(1 + Math.floor(i * 12 / count)).padStart(2, "0")}-15`;
  const extra = { distanceMeters: 5000.1 + i * 0.3, timerTimeSeconds: 1500.7 + i * 0.1, elevationGainMeters: 12.3 + i * 0.7 };
  return i % 3 === 2 ? row(date, extra) : drawn(date, 13.7, 100.5, extra);
});

describe("Year Lines timing", () => {
  for (const count of [1, 8, 168, 300]) {
    for (const seconds of [8, 12, 30]) {
      test(`${count} runs are complete at the end of a ${seconds} s build and rest still at the end`, () => {
        const built = story(year(count));
        const { totals } = built;
        const complete = { settled: count, runCount: count, distanceMeters: totals.distanceMeters, timerSeconds: totals.timerSeconds, elevationGainMeters: totals.elevationGainMeters };
        expect(linesAt(built, { seconds, month: true }, seconds - 3.2)).toMatchObject(complete);
        const end = linesAt(built, { seconds, month: true }, seconds);
        expect(end).toMatchObject(complete);
        expect(end.live).toEqual([]);
        expect(end.flash).toBeCloseTo(0.28);
      });
    }
  }

  test("counters never go down", () => {
    const built = story(year(168));
    let last = linesAt(built, options, 0);
    for (let t = 0.01; t <= 12; t += 0.01) {
      const next = linesAt(built, options, t);
      expect(next.runCount).toBeGreaterThanOrEqual(last.runCount);
      expect(next.distanceMeters).toBeGreaterThanOrEqual(last.distanceMeters);
      expect(next.timerSeconds).toBeGreaterThanOrEqual(last.timerSeconds);
      expect(next.elevationGainMeters!).toBeGreaterThanOrEqual(last.elevationGainMeters!);
      last = next;
    }
  });
});

describe("Year Lines runs and area", () => {
  test("a far-away run counts but has no path and does not move the framing", () => {
    const home = [drawn("2025-01-01"), drawn("2025-02-01", 13.75, 100.55)];
    const without = story(home);
    const withFar = story([...home, drawn("2025-03-01", 18.8, 99, { distanceMeters: 42000 })]);
    expect(withFar.runs[2]!.path).toBeNull();
    expect(withFar.runs.slice(0, 2).map((run) => run.path)).toEqual(without.runs.map((run) => run.path));
    expect(linesAt(withFar, options, 12)).toMatchObject({ runCount: 3, distanceMeters: 52000 });
  });

  const drawnFlags = (rows: SummaryRow[]) => story(rows).runs.map((run) => run.path !== null);

  test("the area with the most runs wins over one with more distance", () => {
    expect(drawnFlags([
      drawn("2025-01-01", 18.8, 99, { distanceMeters: 30000 }), drawn("2025-01-02", 18.8, 99, { distanceMeters: 30000 }),
      drawn("2025-02-01"), drawn("2025-02-02"), drawn("2025-02-03"),
    ])).toEqual([false, false, true, true, true]);
  });

  test("equal run counts go to the larger total distance", () => {
    expect(drawnFlags([drawn("2025-01-01"), drawn("2025-02-01", 18.8, 99, { distanceMeters: 6000 })])).toEqual([false, true]);
  });

  test("equal counts and distance go to the earlier run, whatever the row order", () => {
    expect(drawnFlags([drawn("2025-02-01", 18.8, 99), drawn("2025-01-01")])).toEqual([true, false]);
    expect(story([drawn("2025-02-01", 18.8, 99), drawn("2025-01-01")]).runs.map((run) => run.month)).toEqual([0, 1]);
  });

  test("runs without a route or a map frame count without a path", () => {
    const built = story([drawn("2025-01-01"), row("2025-01-02"), row("2025-01-03", { routeShape: { points: [[0, 0], [1, 1]] } })]);
    expect(built.runs.map((run) => run.path !== null)).toEqual([true, false, false]);
    expect(linesAt(built, options, 12)).toMatchObject({ runCount: 3, distanceMeters: 15000 });
  });

  test("a year with no drawable run has no Year Lines, even when other years do", () => {
    expect(buildLines(input([row("2025-01-01"), drawn("2024-05-01"), drawn("2026-05-01")]))).toBeNull();
  });

  test("other years' rows are not counted", () => {
    const built = story([drawn("2024-12-31"), drawn("2025-01-01"), drawn("2026-01-01")]);
    expect(built.runs).toHaveLength(1);
    expect(built.totals.distanceMeters).toBe(5000);
  });

  test("every line stays inside the box", () => {
    const built = story([drawn("2025-01-01"), drawn("2025-02-01", 13.8, 100.5), drawn("2025-03-01", 13.7, 100.62)]);
    for (const [x, y] of built.runs.flatMap((run) => run.path!.points)) {
      expect(x).toBeGreaterThanOrEqual(LINES_BOX.x - 0.001);
      expect(x).toBeLessThanOrEqual(LINES_BOX.x + LINES_BOX.width + 0.001);
      expect(y).toBeGreaterThanOrEqual(LINES_BOX.y - 0.001);
      expect(y).toBeLessThanOrEqual(LINES_BOX.y + LINES_BOX.height + 0.001);
    }
  });

  test("the same roads in different map frames land on the same pixels", () => {
    const road: [number, number][] = [[100.5, 13.7], [100.51, 13.72], [100.53, 13.71]];
    const along = (north: number, south: number, west: number, east: number) => row("2025-01-01", {
      routeShape: { points: road.map(([lon, lat]) => [(lon - west) / (east - west), (north - lat) / (north - south)]) },
      mapFrame: { status: "available", frame: { north, south, west, east }, tilesUrl: "/t.pmtiles" },
    });
    const [first, second] = story([along(13.73, 13.69, 100.49, 100.54), along(13.8, 13.65, 100.4, 100.56)]).runs;
    for (const [i, [x, y]] of first!.path!.points.entries()) {
      const [otherX, otherY] = second!.path!.points[i]!;
      expect(Math.abs(x - otherX)).toBeLessThan(1);
      expect(Math.abs(y - otherY)).toBeLessThan(1);
    }
  });
});

describe("Year Lines labels and figures", () => {
  test("the range ends at December for a finished year and at this month for the current one", () => {
    expect(story([drawn("2025-01-01")]).rangeLabel).toBe("JAN – DEC");
    expect(story([drawn("2025-01-01")], 2025, "2025-12-03").rangeLabel).toBe("JAN – DEC");
    expect(story([drawn("2025-01-01")], 2025, "2025-08-20").rangeLabel).toBe("JAN – AUG");
    expect(story([drawn("2025-01-01")], 2025, "2025-01-20").rangeLabel).toBe("JAN");
  });

  test("the month follows the latest started run, then shows the range", () => {
    const built = story([drawn("2025-01-10"), drawn("2025-03-10"), drawn("2025-08-10")]);
    // Three runs in a 12 s video start at 0, 3.65 and 7.3 s; the build ends at 8.8 s.
    expect([1, 4, 8, 9].map((t) => linesAt(built, options, t).label)).toEqual(["JAN", "MAR", "AUG", "JAN – DEC"]);
    expect(linesAt(built, { seconds: 12, month: false }, 4).label).toBe("JAN – DEC");
  });

  test("a year without elevation has no elevation figure", () => {
    const built = story([drawn("2025-01-01")]);
    for (const t of [1, 12]) expect(linesAt(built, options, t).elevationGainMeters).toBeNull();
    expect(linesFigures(linesAt(built, options, 12), true).map((figure) => figure.label)).toEqual(["ระยะรวม", "เวลารวม"]);
  });

  test("figures are whole kilometres, floored minutes and metres", () => {
    const totals = { distanceMeters: 1_486_600, timerSeconds: 150 * 3600 + 59, elevationGainMeters: 8907 };
    expect(linesFigures(totals, true)).toEqual([
      { label: "ระยะรวม", value: "1,487 km" }, { label: "เวลารวม", value: "150h 0m" }, { label: "ความสูงสะสม", value: "8,907 m" },
    ]);
    expect(linesFigures(totals, false)).toHaveLength(2);
  });

  test("the closing line accents the words between markers", () => {
    expect(taglineParts("ทุกเส้นคือ *หนึ่งวันที่ออกไปวิ่ง*")).toEqual([{ text: "ทุกเส้นคือ ", accent: false }, { text: "หนึ่งวันที่ออกไปวิ่ง", accent: true }]);
    expect(taglineParts("*run* more")).toEqual([{ text: "run", accent: true }, { text: " more", accent: false }]);
    expect(taglineParts("keep *going")).toEqual([{ text: "keep ", accent: false }, { text: "going", accent: true }]);
    expect(taglineParts("")).toEqual([]);
  });
});
