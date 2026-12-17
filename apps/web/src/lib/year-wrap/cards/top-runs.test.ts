import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../../summary-card/summary-api";
import { DEFAULT_WRAP_OPTIONS } from "../options";
import type { WrapInput } from "./contract";
import { topRuns, topRunsOf } from "./top-runs";

let seq = 0;
const row = (localDate: string, distanceMeters: number | null, timerTimeSeconds: number | null = 1800, extra: Partial<SummaryRow> = {}): SummaryRow => ({
  id: `t${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds, elevationGainMeters: null, runType: null, shoes: [],
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" }, ...extra,
});
const input = (rows: SummaryRow[]): WrapInput => ({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: null });
const build = (rows: SummaryRow[]) => topRuns.build(input(rows));
const measure = (text: string, font: { size: number }) => [...text].length * font.size * .5;
const draw = (rows: SummaryRow[], progress: number) =>
  topRuns.render(build(rows)!, { progress, step: 0 }, { options: DEFAULT_WRAP_OPTIONS, measure, year: 2025, upToToday: false });

describe("topRuns", () => {
  const seven = [3, 12, 7, 21, 5, 10, 15].map((k, i) => row(`2025-02-${String(i + 1).padStart(2, "0")}`, k * 1000));

  test("keeps the five longest runs, longest first", () => {
    expect(build(seven)!.runs.map((r) => [r.rank, r.distanceMeters])).toEqual([[1, 21000], [2, 15000], [3, 12000], [4, 10000], [5, 7000]]);
  });

  test("equal distances rank the earlier date first", () => {
    const runs = topRunsOf([row("2025-05-02", 10000), row("2025-03-01", 10000), row("2025-04-01", 12000)]);
    expect(runs.map((r) => r.localDate)).toEqual(["2025-04-01", "2025-03-01", "2025-05-02"]);
  });

  test("fewer than five runs show what exists", () => {
    expect(build([row("2025-01-01", 5000), row("2025-01-02", 8000), row("2025-01-03", 6000)])!.runs.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  test("skips with fewer than two runs, ignoring other years and runs without distance", () => {
    expect(build([])).toBeNull();
    expect(build([row("2025-01-01", 5000)])).toBeNull();
    expect(build([row("2025-01-01", 5000), row("2024-01-01", 9000), row("2025-01-02", null), row("2025-01-03", 0)])).toBeNull();
  });

  test("pace comes from timer time and distance, and run type is carried", () => {
    const [top] = topRunsOf([row("2025-01-01", 10000, 3000, { runType: { id: "x", name: "Long", color: "#fff", pattern: "solid" } }), row("2025-01-02", 5000, null)]);
    expect(top).toMatchObject({ paceSecondsPerKm: 300, runTypeName: "Long" });
    expect(topRunsOf([row("2025-01-02", 5000, null)])[0]!.paceSecondsPerKm).toBeNull();
  });

  test("the countdown reveals #5 before #1 and the finished picture shows all", () => {
    const rows = seven;
    const early = draw(rows, .15);
    expect(early).toContain('data-wrap="top5"');
    expect(early).not.toContain('data-wrap="top1"');
    const done = draw(rows, 1);
    for (const rank of [1, 2, 3, 4, 5]) expect(done).toContain(`data-wrap="top${rank}"`);
    expect(done).toContain("21");
  });
});
