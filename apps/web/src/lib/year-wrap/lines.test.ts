import { describe, expect, test } from "bun:test";
import { COLOR_THEMES } from "../share-card/themes";
import type { SummaryRow } from "../summary-card/summary-api";
import type { WrapInput } from "./cards/contract";
import { buildLines, LINES_BOX, linesAt, linesFigures, raceColors, taglineParts } from "./lines";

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

describe("Year Lines runs and lines", () => {
  /** Edges of the line's bounding box, rounded: left, right, top, bottom. */
  const edges = (path: { points: readonly (readonly [number, number])[] } | null) => {
    const xs = path!.points.map(([x]) => x), ys = path!.points.map(([, y]) => y);
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map(Math.round);
  };
  const shaped = (points: [number, number][]) => row("2025-01-01", { routeShape: { points } });

  test("the same shape run in different places and sizes lands on the same pixels", () => {
    const [home, far] = story([drawn("2025-01-01"), drawn("2025-02-01", 18.8, 99, { routeShape: { points: [[0.3, 0.35], [0.5, 0.45], [0.7, 0.65]] } })]).runs;
    for (const [i, [x, y]] of home!.path!.points.entries()) {
      expect(far!.path!.points[i]![0]).toBeCloseTo(x, 6);
      expect(far!.path!.points[i]![1]).toBeCloseTo(y, 6);
    }
  });

  test("each line fills the box on its longer side, centred, and keeps its shape", () => {
    // The box is 936 x 880 at (72, 200), so its centre is (540, 640).
    const [wide, tall] = story([shaped([[0, 0.4], [1, 0.6]]), shaped([[0.45, 0], [0.55, 1]])]).runs;
    expect(edges(wide!.path)).toEqual([72, 1008, 546, 734]);
    expect(edges(tall!.path)).toEqual([496, 584, 200, 1080]);
  });

  test("a run with a Route Shape but no map frame draws; one without a Route Shape only counts", () => {
    const built = story([shaped([[0, 0], [1, 1]]), row("2025-01-02")]);
    expect(built.runs.map((run) => run.path !== null)).toEqual([true, false]);
    expect(linesAt(built, options, 12)).toMatchObject({ runCount: 2, distanceMeters: 10000 });
  });

  test("runs with a Race Run Type are races, in English or Thai", () => {
    const typed = (name: string) => drawn("2025-01-01", 13.7, 100.5, { runType: { name } as SummaryRow["runType"] });
    expect(story([typed("Race"), typed("แข่ง 10K"), typed("Easy"), drawn("2025-01-01")]).runs.map((run) => run.race)).toEqual([true, true, false, false]);
  });

  test("races never share a hue with each other or with the accent, in any theme", () => {
    for (const theme of Object.values(COLOR_THEMES)) {
      for (const count of [1, 6, 12]) {
        const hues = raceColors(theme, count).map((color) => Number(/ ([\d.]+)\)$/.exec(color)![1])).sort((a, b) => a - b);
        const gaps = hues.map((hue, i) => (i ? hue - hues[i - 1]! : hue + 360 - hues[count - 1]!));
        // Evenly spread with the accent's own slot left empty: one gap is double.
        const step = 360 / (count + 1);
        expect(Math.min(...gaps)).toBeGreaterThan(step - 0.2);
        expect(Math.max(...gaps)).toBeCloseTo(count === 1 ? 360 : 2 * step, 0);
      }
    }
  });

  test("runs play in date order whatever the row order", () => {
    expect(story([drawn("2025-02-01"), drawn("2025-01-01")]).runs.map((run) => run.month)).toEqual([0, 1]);
  });

  test("a year with no Route Shape has no Year Lines, even when other years do", () => {
    expect(buildLines(input([row("2025-01-01"), drawn("2024-05-01"), drawn("2026-05-01")]))).toBeNull();
  });

  test("other years' rows are not counted", () => {
    const built = story([drawn("2024-12-31"), drawn("2025-01-01"), drawn("2026-01-01")]);
    expect(built.runs).toHaveLength(1);
    expect(built.totals.distanceMeters).toBe(5000);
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
