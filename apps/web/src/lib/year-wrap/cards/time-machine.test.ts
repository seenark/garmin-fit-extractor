import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../../summary-card/summary-api";
import { DEFAULT_WRAP_OPTIONS } from "../options";
import type { RenderCtx, WrapInput } from "./contract";
import { timeMachine } from "./time-machine";

let seq = 0;
const row = (localDate: string, distanceMeters = 5000): SummaryRow => ({
  id: `t${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: 1500, elevationGainMeters: null, runType: null, shoes: [],
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
});
const earlier = (year: number, runs = 1) => ({ year, rows: Array.from({ length: runs }, (_, i) => row(`${year}-02-0${i + 1}`)) });
const input = (previousYears: WrapInput["previousYears"]): WrapInput => ({ year: 2025, today: "2026-03-01", rows: [row("2025-01-05", 10000), row("2025-01-06", 2000)], previousYears, shoes: null });
const ctx: RenderCtx = { options: DEFAULT_WRAP_OPTIONS, measure: (text, font) => text.length * font.size * .5, year: 2025, upToToday: false };

describe("timeMachine", () => {
  test("is skipped with no earlier years, or only empty or later ones", () => {
    expect(timeMachine.build(input([]))).toBeNull();
    expect(timeMachine.build(input([{ year: 2024, rows: [] }, earlier(2026)]))).toBeNull();
  });

  test("one earlier year shows it before this year, with km and run count", () => {
    const data = timeMachine.build(input([earlier(2024, 2)]))!;
    expect(data.years).toEqual([
      { year: 2024, distanceMeters: 10000, runCount: 2, current: false },
      { year: 2025, distanceMeters: 12000, runCount: 2, current: true },
    ]);
  });

  test("five earlier years keep the four nearest, oldest first, this year last", () => {
    const data = timeMachine.build(input([earlier(2020), earlier(2024), earlier(2022), earlier(2023), earlier(2021)]))!;
    expect(data.years.map((entry) => entry.year)).toEqual([2021, 2022, 2023, 2024, 2025]);
  });

  test("renders a bar per year, this year at full length at the end of the draw-in", () => {
    const data = timeMachine.build(input([earlier(2024)]))!;
    const svg = timeMachine.render(data, { progress: 1, step: 0 }, ctx);
    expect(svg).toContain('data-wrap-bar="2024"');
    expect(svg).toContain('data-wrap-bar="2025"');
    expect(svg).toMatch(/data-wrap-bar="2025"[^>]*width="[\d.]+"/);
  });
});
