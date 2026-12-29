import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../summary-card/summary-api";
import { COLOR_THEMES } from "../share-card/themes";
import { buildGrid, GRID_AREA, gridAt, gridCell, highlightColor } from "./grid";

let seq = 0;
const row = (localDate: string, distanceMeters: number, { race = false, routed = true } = {}): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: distanceMeters * 0.31, elevationGainMeters: 40.4,
  runType: race ? { name: "Race" } as SummaryRow["runType"] : null, shoes: [],
  routeShape: routed ? { points: [[0.1, 0.2], [0.5, 0.4], [0.9, 0.8]] } : null, mapFrame: { status: "unavailable", reason: "no_gps" },
});
const story = (rows: SummaryRow[]) => buildGrid({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: null })!;
const year = (count: number) => Array.from({ length: count }, (_, i) =>
  row(`2025-${String(1 + Math.floor(i * 12 / count)).padStart(2, "0")}-15`, 5000.1 + i));
const highlighted = (rows: SummaryRow[]) => {
  const built = story(rows);
  return built.runs.filter((run) => built.highlights.has(run)).map((run) => [run.localDate, run.distanceMeters]);
};

describe("Year Grid", () => {
  for (const count of [1, 5, 89, 310]) {
    test(`${count} runs: each has its own cell inside the area, in date order`, () => {
      const { runs, cell } = story(year(count).reverse());
      expect(runs.map((run) => run.localDate)).toEqual(runs.map((run) => run.localDate).sort());
      const columns = Math.round(GRID_AREA.width / cell);
      expect(columns).toBeGreaterThanOrEqual(5);
      runs.forEach(({ path }, i) => {
        const { x, y, side } = gridCell(i, count);
        expect([x, y, side]).toEqual([GRID_AREA.x + (i % columns) * cell, GRID_AREA.y + Math.floor(i / columns) * cell, cell]);
        expect(x + side).toBeLessThanOrEqual(GRID_AREA.x + GRID_AREA.width + 1e-6);
        expect(y + side).toBeLessThanOrEqual(GRID_AREA.y + GRID_AREA.height + 1e-6);
        for (const [px, py] of path!.points) {
          expect(px).toBeGreaterThan(x);
          expect(px).toBeLessThan(x + side);
          expect(py).toBeGreaterThan(y);
          expect(py).toBeLessThan(y + side);
        }
      });
    });

    for (const seconds of [8, 12, 30]) {
      test(`${count} runs in ${seconds} s: counters only go up and end on the exact totals`, () => {
        const built = story(year(count));
        let previous = gridAt(built, { seconds }, 0);
        for (let at = 0.1; at < seconds; at += 0.1) {
          const moment = gridAt(built, { seconds }, at);
          expect(moment.runCount).toBeGreaterThanOrEqual(previous.runCount);
          expect(moment.distanceMeters).toBeGreaterThanOrEqual(previous.distanceMeters - 1e-6);
          expect(moment.timerSeconds).toBeGreaterThanOrEqual(previous.timerSeconds - 1e-6);
          previous = moment;
        }
        const { runCount, distanceMeters, timerSeconds, elevationGainMeters } = built.totals;
        expect(gridAt(built, { seconds }, seconds)).toMatchObject({
          complete: true, settled: count, live: [], runCount, distanceMeters, timerSeconds, elevationGainMeters, unit: 1, label: "JAN – DEC",
        });
      });
    }
  }

  test("the corner shows the date of the latest started run until the year is drawn", () => {
    const built = story([row("2025-02-03", 5000), row("2025-09-10", 5000)]);
    expect(gridAt(built, { seconds: 12 }, 0.1).label).toBe("FEB 3");
    expect(gridAt(built, { seconds: 12 }, 9.9).label).toBe("SEP 10");
  });

  test("every race keeps the accent, however short", () => {
    expect(highlighted([row("2025-01-01", 30000), row("2025-02-01", 5000, { race: true }), row("2025-03-01", 10000, { race: true })]))
      .toEqual([["2025-02-01", 5000], ["2025-03-01", 10000]]);
  });

  test("with no race the longest run keeps it, the earliest on a tie", () => {
    expect(highlighted([row("2025-03-01", 21100), row("2025-01-01", 5000), row("2025-02-01", 21100)])).toEqual([["2025-02-01", 21100]]);
  });

  test("a race or a longer run without a Route Shape leaves the highlight to the longest one drawn", () => {
    expect(highlighted([row("2025-01-01", 8000), row("2025-02-01", 42195, { race: true, routed: false })])).toEqual([["2025-01-01", 8000]]);
  });

  test("a run without a Route Shape counts but takes no cell", () => {
    const built = story([row("2025-01-01", 5000), row("2025-02-01", 7000, { routed: false }), row("2025-03-01", 6000)]);
    expect(built.runs.map((run) => run.path !== null)).toEqual([true, false, true]);
    expect(Math.min(...built.runs[2]!.path!.points.map(([x]) => x))).toBeLessThan(GRID_AREA.x + 2 * built.cell);
    expect(gridAt(built, { seconds: 12 }, 12)).toMatchObject({ runCount: 3, distanceMeters: 18000 });
  });

  test("a highlighted line stands apart from the ink and the background in every theme", () => {
    const apart = (a: string, b: string) => Math.hypot(...[1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)));
    for (const theme of Object.values(COLOR_THEMES)) {
      expect(apart(highlightColor(theme), theme.ink)).toBeGreaterThan(60);
      expect(apart(highlightColor(theme), theme.background)).toBeGreaterThan(60);
    }
    expect(highlightColor(COLOR_THEMES.sand)).toBe(COLOR_THEMES.sand.accent);
  });

  test("a year with no Route Shape has no Year Grid", () => {
    expect(story([row("2025-01-01", 5000, { routed: false })])).toBeNull();
  });
});
