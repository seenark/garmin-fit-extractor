import { describe, expect, test } from "bun:test";
import type { RouteBox } from "../share-card/styles/parts/route";
import type { SummaryRow } from "../summary-card/summary-api";
import { artAt, artWords, buildArt, freeCells, layoutArt } from "./art";

let seq = 0;
const row = (localDate: string, distanceMeters: number | null, { place = seq as number | null, runType = null as string | null, routed = true } = {}): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: 1800, elevationGainMeters: 40, shoes: [],
  runType: runType === null ? null : { id: runType, name: runType, color: "#000000", pattern: "solid" },
  routeShape: routed ? { points: [[0.1, 0.2], [0.5, 0.9], [0.9, 0.3]] } : null,
  mapFrame: place === null ? { status: "unavailable", reason: "outside_coverage" }
    : { status: "available", frame: { north: 14, south: 13.9, west: 100 + place, east: 100.1 + place }, tilesUrl: "" },
});
const story = (rows: SummaryRow[]) => buildArt({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: null })!;
const year = (count: number) => Array.from({ length: count }, (_, i) => row(`2025-${String(1 + Math.floor(i * 12 / count)).padStart(2, "0")}-15`, 5000 + i * 100));
const labels = (rows: SummaryRow[], words: RouteBox[] = []) => layoutArt(story(rows), words).map((mark) => mark.text);

const block = (...widths: number[]): RouteBox[] => widths.map((width, i) => ({ x: 540 - width / 2, y: 900 - widths.length * 110 + i * 220, width, height: 220 }));
const overlaps = (a: RouteBox, b: RouteBox) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("Year Art", () => {
  for (const [name, words] of [["one narrow line", block(120)], ["one wide line", block(648)], ["two lines", block(400, 648)], ["four narrow lines", block(90, 300, 250, 200)], ["four wide lines", block(648, 648, 648, 648)]] as const) {
    test(`no route or distance touches ${name}`, () => {
      const marks = layoutArt(story(year(60)), words);
      expect(marks.length).toBeGreaterThan(10);
      expect(marks.length).toBeLessThan(40);
      for (const { route, label, path } of marks) {
        for (const box of words) {
          expect(overlaps(route, box)).toBe(false);
          expect(overlaps(label, box)).toBe(false);
        }
        for (const [x, y] of path.points) {
          expect(x).toBeGreaterThanOrEqual(route.x - 1e-6);
          expect(x).toBeLessThanOrEqual(route.x + route.width + 1e-6);
          expect(y).toBeGreaterThanOrEqual(route.y - 1e-6);
          expect(y).toBeLessThanOrEqual(route.y + route.height + 1e-6);
        }
      }
    });
  }

  test("no words frees all 40 cells", () => {
    expect(artWords(" \n\n ")).toEqual([]);
    expect(freeCells([])).toHaveLength(40);
    expect(layoutArt(story(year(60)), [])).toHaveLength(40);
  });

  test("words are the non-blank lines, trimmed, at most four", () => {
    expect(artWords(" ปีนี้ \n\nฉันวาด\nด้วย\nการวิ่ง\nเกิน")).toEqual(["ปีนี้", "ฉันวาด", "ด้วย", "การวิ่ง"]);
  });

  test("cells fill from both edges before the middle", () => {
    const columns = freeCells([]).map(({ route }) => Math.floor(route.x / 216));
    expect(columns.slice(0, 4)).toEqual([0, 4, 0, 4]);
    expect(columns.slice(0, 16).every((column) => column === 0 || column === 4)).toBe(true);
    expect(columns.slice(-8).every((column) => column === 2)).toBe(true);
    expect(layoutArt(story(year(3)), [])).toHaveLength(3);
  });

  test("a race survives when runs exceed cells, Thai names included", () => {
    const rows = [...year(60), row("2025-12-30", 1000, { runType: "แข่งขัน" }), row("2025-12-31", 1100, { runType: "Race" })];
    expect(labels(rows)).toEqual(expect.arrayContaining(["1.0 km", "1.1 km"]));
    expect(labels(rows)).toHaveLength(40);
  });

  test("a repeated loop shows once, and runs without a map frame are never repeats", () => {
    expect(labels([row("2025-01-01", 10000, { place: 1 }), row("2025-01-02", 10200, { place: 1 })])).toEqual(["10.2 km"]);
    expect(labels([row("2025-01-01", 10000, { place: null }), row("2025-01-02", 10000, { place: null })])).toEqual(["10.0 km", "10.0 km"]);
  });

  test("a run without a distance has no label, and one without a route no cell", () => {
    expect(labels([row("2025-01-01", null), row("2025-01-02", 5000, { routed: false })])).toEqual([null]);
    expect(story([row("2025-01-01", 5000, { routed: false })])).toBeNull();
  });

  for (const seconds of [8, 10, 30]) {
    test(`in ${seconds} s every line is finished before the end and stays so`, () => {
      for (const count of [1, 3, 40]) {
        const done = { complete: true, settled: count, live: [] };
        expect(artAt(count, { seconds }, seconds - 1.2)).toEqual(done);
        expect(artAt(count, { seconds }, seconds)).toEqual(done);
        expect(artAt(count, { seconds }, 0)).toEqual({ complete: false, settled: 0, live: [] });
        let settled = 0;
        for (let at = 0; at < seconds; at += 0.1) {
          const moment = artAt(count, { seconds }, at);
          expect(moment.settled).toBeGreaterThanOrEqual(settled);
          settled = moment.settled;
        }
      }
    });
  }
});
