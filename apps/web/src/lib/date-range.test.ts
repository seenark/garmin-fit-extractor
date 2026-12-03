import { describe, expect, test } from "bun:test";
import { EMPTY_SELECTION, MAX_SPAN_DAYS, addDays, daysBetween, isDayDisabled, monthGrid, normalizeRange, presetRange, tapDay, todayLocal, type Selection } from "./date-range";

const today = "2026-12-03";

describe("date range rules", () => {
  test("an earlier second tap swaps start and end", () => {
    const first = tapDay(EMPTY_SELECTION, "2026-11-20", today);
    expect(first).toEqual({ start: "2026-11-20", end: null });
    expect(tapDay(first, "2026-11-10", today)).toEqual({ start: "2026-11-10", end: "2026-11-20" });
    expect(normalizeRange("2026-11-20", "2026-11-10")).toEqual({ from: "2026-11-10", to: "2026-11-20" });
  });

  test("tapping the start again picks that one day; a tap after a full range starts over", () => {
    const one = tapDay({ start: "2026-11-20", end: null }, "2026-11-20", today);
    expect(one).toEqual({ start: "2026-11-20", end: "2026-11-20" });
    expect(tapDay(one, "2026-11-25", today)).toEqual({ start: "2026-11-25", end: null });
  });

  test("future days cannot be picked, today can", () => {
    expect(isDayDisabled("2026-12-04", EMPTY_SELECTION, today)).toBe(true);
    expect(tapDay(EMPTY_SELECTION, "2026-12-04", today)).toBe(EMPTY_SELECTION);
    expect(isDayDisabled(today, EMPTY_SELECTION, today)).toBe(false);
  });

  test("a range longer than the server accepts cannot be completed, the longest one can", () => {
    const start = addDays(today, -MAX_SPAN_DAYS);
    const picking: Selection = { start: today, end: null };
    expect(isDayDisabled(start, picking, today)).toBe(false);
    expect(isDayDisabled(addDays(start, -1), picking, today)).toBe(true);
    expect(tapDay(picking, addDays(start, -1), today)).toBe(picking);
    expect(tapDay(picking, start, today)).toEqual({ start, end: today });
    // before a start is chosen nothing is too long
    expect(isDayDisabled(addDays(start, -1), EMPTY_SELECTION, today)).toBe(false);
  });

  test("presets are local dates ending today, counting today", () => {
    expect(presetRange(7, today)).toEqual({ from: "2026-11-27", to: today });
    expect(presetRange(30, today)).toEqual({ from: "2026-11-04", to: today });
    expect(presetRange(90, today)).toEqual({ from: "2026-09-05", to: today });
  });

  test("today is the device's local date, not UTC", () => {
    expect(todayLocal(new Date(2026, 0, 1, 0, 30))).toBe("2026-01-01");
    expect(todayLocal(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });

  test("day arithmetic crosses months and leap days", () => {
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2024-02-28", "2024-03-01")).toBe(2);
  });

  test("a month grid is six Monday-first weeks that contain the month", () => {
    const grid = monthGrid(2026, 12);
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe("2026-11-30");
    expect(grid).toContain("2026-12-01");
    expect(grid).toContain("2026-12-31");
  });
});
