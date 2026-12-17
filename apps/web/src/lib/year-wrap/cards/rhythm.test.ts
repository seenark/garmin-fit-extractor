import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../../summary-card/summary-api";
import type { WrapInput } from "./contract";
import { cellOf, longestDayStreak, rhythm } from "./rhythm";

let seq = 0;
const row = (localDate: string, distanceMeters: number | null = 5000): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: 1500, elevationGainMeters: null, runType: null, shoes: [],
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
});
const input = (rows: SummaryRow[], year = 2025): WrapInput => ({ year, today: "2026-03-01", rows, previousYears: [], shoes: null });

describe("rhythm cells", () => {
  test("a Monday 1 January starts at column 0, row 0 and a leap year still fits 53 columns", () => {
    expect(cellOf(2024, "2024-01-01")).toEqual({ col: 0, row: 0 });
    expect(cellOf(2024, "2024-12-31")).toEqual({ col: 52, row: 1 });
    expect(rhythm.build(input([row("2024-12-31")], 2024))!.columns).toBe(53);
  });

  test("a year starting midweek offsets the first column, and Sunday starts push the last day past column 52", () => {
    expect(cellOf(2025, "2025-01-01")).toEqual({ col: 0, row: 2 });
    expect(cellOf(2025, "2025-01-06")).toEqual({ col: 1, row: 0 });
    expect(cellOf(2025, "2025-12-31")).toEqual({ col: 52, row: 2 });
    expect(cellOf(2012, "2012-12-31")).toEqual({ col: 53, row: 0 });
    expect(rhythm.build(input([row("2012-12-31")], 2012))!.columns).toBe(54);
  });
});

describe("rhythm data", () => {
  test("null without runs in the year", () => {
    expect(rhythm.build(input([]))).toBeNull();
    expect(rhythm.build(input([row("2024-12-31")]))).toBeNull();
  });

  test("the top weekday is by run count, ties go to the earlier weekday", () => {
    // 2025-01-04 and 01-11 are Saturdays, 01-05 Sunday, 01-06 Monday.
    expect(rhythm.build(input([row("2025-01-04"), row("2025-01-11"), row("2025-01-05")]))!.topWeekday).toBe(5);
    expect(rhythm.build(input([row("2025-01-05"), row("2025-01-06")]))!.topWeekday).toBe(0);
    expect(rhythm.build(input([row("2025-01-05", 1000), row("2025-01-05", 1000), row("2025-01-06", 9000)]))!.topWeekday).toBe(6);
  });

  test("the biggest week sums Monday to Sunday, may start in the previous year, and ties go to the earlier week", () => {
    const week = rhythm.build(input([row("2025-01-01", 4000), row("2025-01-05", 6000), row("2025-01-06", 9000)]))!.biggestWeek;
    expect(week).toEqual({ from: "2024-12-30", to: "2025-01-05", meters: 10000 });
    expect(rhythm.build(input([row("2025-01-07", 5000), row("2025-02-04", 5000)]))!.biggestWeek!.from).toBe("2025-01-06");
    expect(rhythm.build(input([row("2025-01-07", null)]))!.biggestWeek).toBeNull();
  });

  test("the day streak crosses a month boundary and ignores duplicates", () => {
    const rows = ["2025-01-30", "2025-01-31", "2025-01-31", "2025-02-01", "2025-02-02", "2025-02-10", "2025-02-11"].map((day) => row(day));
    const data = rhythm.build(input(rows))!;
    expect(data.streakDays).toBe(4);
    expect(data.streakWeeks).toBe(1);
    expect(longestDayStreak(["2024-02-28", "2024-02-29", "2024-03-01"])).toBe(3);
  });

  test("renders a cell for each run day with later columns filling in later", () => {
    const data = rhythm.build(input([row("2025-01-01"), row("2025-12-31")]))!;
    expect(data.cells).toEqual([{ col: 0, row: 2, meters: 5000 }, { col: 52, row: 2, meters: 5000 }]);
  });
});
