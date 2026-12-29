import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../summary-card/summary-api";
import { buildCover, coverAt, coverFigures } from "./cover";

let seq = 0;
const row = (localDate: string, distanceMeters: number, timerTimeSeconds: number): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds, elevationGainMeters: 40, runType: null, shoes: [],
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
});
const cover = (rows: SummaryRow[]) => buildCover({ year: 2026, today: "2026-12-02", rows, previousYears: [], shoes: null });

describe("Year Cover", () => {
  const story = cover([row("2026-01-10", 10_400, 3599), row("2026-02-14", 21_400, 7000), row("2025-02-14", 9000, 3000)])!;

  for (const seconds of [8, 30]) {
    test(`${seconds} s: counts from ten years back up to the year, never down`, () => {
      const years = Array.from({ length: seconds * 30 + 1 }, (_, frame) => coverAt(story, { seconds }, frame / 30).year);
      expect(years[0]).toBe(2016);
      expect(years.at(-1)).toBe(2026);
      expect(years).toEqual([...years].sort((a, b) => a - b));
    });

    test(`${seconds} s: the final picture is complete and held still`, () => {
      const final = { year: 2026, alpha: 1, lift: 1, totals: 1 };
      expect(coverAt(story, { seconds }, seconds - 1.19)).toEqual(final);
      expect(coverAt(story, { seconds }, seconds)).toEqual(final);
    });
  }

  test("the totals are the year's own, rounded once, with hours floored", () => {
    expect(coverFigures(story.totals).map(({ value, label }) => `${value} ${label}`)).toEqual(["32 กม.", "2 ครั้ง", "2 ชั่วโมง"]);
  });

  test("a year with no runs has no Year Cover", () => {
    expect(cover([])).toBeNull();
    expect(cover([row("2025-02-14", 9000, 3000)])).toBeNull();
  });
});
