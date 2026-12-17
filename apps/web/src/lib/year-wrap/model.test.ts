import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../summary-card/summary-api";
import { comparesPreviousYear, longestWeekStreak, yearFacts } from "./model";
import type { WrapInput } from "./cards/contract";

let seq = 0;
const row = (localDate: string, distanceMeters: number | null = 5000, timerTimeSeconds: number | null = 1500, extra: Partial<SummaryRow> = {}): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds, elevationGainMeters: null, runType: null, shoes: [],
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" }, ...extra,
});
const input = (rows: SummaryRow[], year = 2025): WrapInput => ({ year, today: "2026-03-01", rows, previousYears: [], shoes: null });

describe("Year Wrap facts", () => {
  test("the year is counted by local date: 31 Dec and 1 Jan fall on their own side", () => {
    const { totals } = yearFacts(input([row("2024-12-31", 9000), row("2025-01-01", 5000), row("2025-12-31", 7000), row("2026-01-01", 11000)]));
    expect(totals).toMatchObject({ distanceMeters: 12000, runCount: 2 });
  });

  test("days run counts distinct local dates", () => {
    const { totals } = yearFacts(input([row("2025-03-01"), row("2025-03-01"), row("2025-03-02")]));
    expect(totals).toMatchObject({ runCount: 3, daysRun: 2 });
  });

  test("totals sum distance, timer time and elevation; pace is total time over total distance", () => {
    const { totals } = yearFacts(input([row("2025-02-01", 3000, 900, { elevationGainMeters: 10 }), row("2025-02-02", 30000, 9000, { elevationGainMeters: 120 })]));
    expect(totals).toMatchObject({ distanceMeters: 33000, timerSeconds: 9900, elevationGainMeters: 130, paceSecondsPerKm: 300 });
  });

  describe("consistency streak", () => {
    test("consecutive Monday-Sunday weeks count across a month boundary", () => {
      expect(longestWeekStreak([row("2025-01-29"), row("2025-02-05"), row("2025-02-16")])).toBe(3);
    });
    test("an empty week breaks the streak and the longer run wins", () => {
      expect(longestWeekStreak([row("2025-03-03"), row("2025-03-10"), row("2025-03-24"), row("2025-03-31"), row("2025-04-07")])).toBe(3);
    });
    test("several runs in one week and rest days inside a week do not matter", () => {
      expect(longestWeekStreak([row("2025-03-03"), row("2025-03-09"), row("2025-03-10")])).toBe(2);
    });
  });

  test("only a finished year asks for the previous year", () => {
    expect(comparesPreviousYear(2025, "2026-03-01")).toBe(true);
    expect(comparesPreviousYear(2026, "2026-03-01")).toBe(false);
  });
});
