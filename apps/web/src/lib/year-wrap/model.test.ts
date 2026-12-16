import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../summary-card/summary-api";
import { buildYearWrap, comparesPreviousYear, longestWeekStreak, SLIDE_IDS, type SlideId, type WrapInput } from "./model";

const easy = { id: "easy", name: "Easy", color: "#4caf50", pattern: "solid" };
let seq = 0;
const row = (localDate: string, distanceMeters: number | null = 5000, timerTimeSeconds: number | null = 1500, extra: Partial<SummaryRow> = {}): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds, elevationGainMeters: null, runType: null, shoes: [],
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" }, ...extra,
});

const wrap = (rows: SummaryRow[], patch: Partial<WrapInput> = {}) =>
  buildYearWrap({ year: 2025, rows, previousRows: null, today: "2026-03-01", size: "story", show: {}, ...patch });
const ids = (rows: SummaryRow[], patch: Partial<WrapInput> = {}) => wrap(rows, patch).slides.map((s) => s.id);
const slide = <K extends SlideId>(rows: SummaryRow[], id: K, patch: Partial<WrapInput> = {}) => wrap(rows, patch).slides.find((s) => s.id === id) as Extract<ReturnType<typeof wrap>["slides"][number], { id: K }>;

describe("Year Wrap model", () => {
  test("a year without runs has no slides", () => {
    expect(wrap([]).slides).toEqual([]);
    expect(wrap([row("2024-12-31")]).slides).toEqual([]);
  });

  test("the year is counted by local date: 31 Dec and 1 Jan fall on their own side", () => {
    const rows = [row("2024-12-31", 9000), row("2025-01-01", 5000), row("2025-12-31", 7000), row("2026-01-01", 11000)];
    expect(slide(rows, "cover").distanceMeters).toBe(12000);
    expect(slide(rows, "totals").runCount).toBe(2);
  });

  test("days run counts distinct local dates", () => {
    const rows = [row("2025-03-01"), row("2025-03-01"), row("2025-03-02")];
    const totals = slide(rows, "totals");
    expect(totals.runCount).toBe(3);
    expect(totals.daysRun).toBe(2);
  });

  test("totals sum distance, timer time and elevation; pace is total time over total distance", () => {
    const rows = [row("2025-02-01", 3000, 900, { elevationGainMeters: 10 }), row("2025-02-02", 30000, 9000, { elevationGainMeters: 120 })];
    expect(slide(rows, "totals")).toMatchObject({ distanceMeters: 33000, timerSeconds: 9900, elevationGainMeters: 130, paceSecondsPerKm: 300 });
  });

  test("the current year is flagged up to today, a finished year is not", () => {
    expect(wrap([row("2026-01-05")], { year: 2026, today: "2026-03-01" }).upToToday).toBe(true);
    expect(wrap([row("2025-01-05")], { year: 2025, today: "2026-03-01" }).upToToday).toBe(false);
  });

  test("slide order and the cover and summary bracket the set", () => {
    const rows = [row("2025-01-05", 5000, 1500, { runType: easy })];
    const order: string[] = ids(rows);
    expect(order).toEqual(["cover", "totals", "monthly", "longest", "consistency", "runTypes", "summary"]);
    expect(order).toEqual(SLIDE_IDS.filter((id) => order.includes(id)));
  });

  test("slides without data are skipped", () => {
    expect(ids([row("2025-01-05")])).not.toContain("runTypes");
    const noDistance = ids([row("2025-01-05", null, 600)]);
    expect(noDistance).not.toContain("monthly");
    expect(noDistance).not.toContain("longest");
    expect(noDistance).toEqual(["cover", "totals", "consistency", "summary"]);
  });

  test("any slide but the cover and summary can be hidden", () => {
    const rows = [row("2025-01-05", 5000, 1500, { runType: easy })];
    expect(ids(rows, { show: { totals: false, monthly: false } })).toEqual(["cover", "longest", "consistency", "runTypes", "summary"]);
    expect(ids(rows, { show: { cover: false, summary: false } })).toContain("cover");
    expect(ids(rows, { show: { cover: false, summary: false } })).toContain("summary");
  });

  test("monthly gives twelve months and the biggest month", () => {
    const rows = [row("2025-01-05", 5000), row("2025-07-01", 8000), row("2025-07-20", 9000), row("2025-12-31", 10000)];
    const monthly = slide(rows, "monthly");
    expect(monthly.months).toHaveLength(12);
    expect(monthly.months[6]).toBe(17000);
    expect(monthly.bestMonth).toBe(6);
    expect(monthly.bestMonthMeters).toBe(17000);
  });

  test("longest run carries its distance, date and own pace", () => {
    const rows = [row("2025-03-01", 10000, 3000), row("2025-04-12", 21100, 6330), row("2025-05-01", 21000, 6000)];
    expect(slide(rows, "longest")).toEqual({ id: "longest", distanceMeters: 21100, localDate: "2025-04-12", paceSecondsPerKm: 6330 / 21.1 });
  });

  test("two longest runs of the same distance: the earlier one wins", () => {
    expect(slide([row("2025-06-01", 10000), row("2025-02-01", 10000)], "longest").localDate).toBe("2025-02-01");
  });

  describe("consistency streak", () => {
    test("consecutive Monday-Sunday weeks count across a month boundary", () => {
      // Mon 2025-01-27, 2025-02-03, 2025-02-10 weeks.
      expect(longestWeekStreak([row("2025-01-29"), row("2025-02-05"), row("2025-02-16")])).toBe(3);
    });
    test("an empty week breaks the streak and the longer run wins", () => {
      const rows = [row("2025-03-03"), row("2025-03-10"), row("2025-03-24"), row("2025-03-31"), row("2025-04-07")];
      expect(longestWeekStreak(rows)).toBe(3);
    });
    test("several runs in one week and rest days inside a week do not matter", () => {
      expect(longestWeekStreak([row("2025-03-03"), row("2025-03-09"), row("2025-03-10")])).toBe(2);
    });
    test("a week split by 1 January counts for each year with its own runs", () => {
      // Mon 2024-12-30 .. Sun 2025-01-05 holds 2024-12-31 and 2025-01-01.
      const rows = [row("2024-12-31"), row("2025-01-01"), row("2025-01-08")];
      expect(slide(rows, "consistency").streakWeeks).toBe(2);
      expect(slide(rows, "consistency", { year: 2024 }).streakWeeks).toBe(1);
    });
  });

  test("Run Type split groups by type with ไม่ระบุ for runs without one", () => {
    const rows = [row("2025-01-01", 5000, 1500, { runType: easy }), row("2025-01-02", 12000), row("2025-01-03", 4000, 1200, { runType: easy })];
    expect(slide(rows, "runTypes").types).toEqual([
      { key: "none", name: "ไม่ระบุ", color: null, distanceMeters: 12000, count: 1 },
      { key: "easy", name: "Easy", color: "#4caf50", distanceMeters: 9000, count: 2 },
    ]);
  });

  describe("previous-year change", () => {
    const rows = [row("2025-02-01", 11800)];
    const previous = [row("2024-02-01", 10000)];
    test("shown for a finished year with a non-empty previous year", () => {
      expect(slide(rows, "totals", { previousRows: previous }).distanceChangePercent).toBe(18);
      expect(slide(rows, "totals", { previousRows: [row("2024-02-01", 20000)] }).distanceChangePercent).toBe(-41);
    });
    test("hidden for the current year even when previous rows are given", () => {
      const current = [row("2026-02-01", 11800)];
      expect(slide(current, "totals", { year: 2026, previousRows: [row("2025-02-01", 10000)] }).distanceChangePercent).toBeNull();
    });
    test("hidden when the previous year is empty or was not fetched", () => {
      expect(slide(rows, "totals", { previousRows: [] }).distanceChangePercent).toBeNull();
      expect(slide(rows, "totals", { previousRows: null }).distanceChangePercent).toBeNull();
    });
    test("only a finished year asks for the previous year", () => {
      expect(comparesPreviousYear(2025, "2026-03-01")).toBe(true);
      expect(comparesPreviousYear(2026, "2026-03-01")).toBe(false);
    });
  });

  describe("shoe of the year", () => {
    const shoes = [{ id: "a", displayName: "Alpha", photoUrl: "/api/v2/shoes/a/photo?v=1" }, { id: "b", displayName: "Bravo", photoUrl: null }];
    const used = (localDate: string, ...usages: [string, number | null][]) => row(localDate, 5000, 1500, { shoes: usages.map(([id, distanceMeters]) => ({ id, distanceMeters })) });

    test("the shoe with the most summed distance wins, split usages counting by their own distance", () => {
      const rows = [used("2025-01-01", ["a", 5000]), used("2025-01-02", ["a", 3000], ["b", 2400]), used("2025-01-03", ["b", 6000])];
      expect(slide(rows, "shoe", { shoes })).toEqual({ id: "shoe", shoeId: "b", displayName: "Bravo", photoUrl: null, distanceMeters: 8400 });
    });

    test("only usages of the wrap's year count", () => {
      const rows = [used("2025-01-01", ["a", 1000]), used("2024-12-31", ["b", 90000]), used("2026-01-01", ["b", 90000])];
      expect(slide(rows, "shoe", { shoes }).shoeId).toBe("a");
    });

    test("the slide is skipped with no usages, or when the shoe list is not available", () => {
      expect(ids([row("2025-01-01")], { shoes })).not.toContain("shoe");
      expect(ids([used("2025-01-01", ["a", 5000])])).not.toContain("shoe");
      expect(ids([used("2025-01-01", ["a", 5000])], { shoes: null })).not.toContain("shoe");
      expect(ids([used("2025-01-01", ["a", 5000])], { shoes })).toContain("shoe");
    });

    test("it can be hidden", () => {
      expect(ids([used("2025-01-01", ["a", 5000])], { shoes, show: { shoe: false } })).not.toContain("shoe");
    });
  });

  describe("routes slide", () => {
    const frame = { north: 14, south: 13, west: 100, east: 101 };
    const drawn = (localDate: string, extra: Partial<SummaryRow> = {}) => row(localDate, 5000, 1500, { routeShape: { points: [[0, 0], [1, 1]] }, mapFrame: { status: "available", frame, tilesUrl: "/t.pmtiles" }, ...extra });

    test("it is absent until the runner turns it on", () => {
      const rows = [drawn("2025-01-01")];
      expect(ids(rows)).not.toContain("routes");
      expect(ids(rows, { show: { routes: false } })).not.toContain("routes");
      expect(ids(rows, { show: { routes: true } })).toContain("routes");
    });

    test("only runs inside map coverage with a route are drawn, the rest still count in the totals", () => {
      const outside = drawn("2025-01-02", { mapFrame: { status: "unavailable", reason: "outside_coverage" } });
      const indoor = row("2025-01-03");
      const rows = [drawn("2025-01-01"), outside, indoor];
      const result = wrap(rows, { show: { routes: true } });
      const routes = result.slides.find((s) => s.id === "routes")!;
      expect(routes.id === "routes" && routes.separateRoutes.map((r) => r.id)).toEqual([rows[0]!.id]);
      expect(slide(rows, "totals").runCount).toBe(3);
    });

    test("the separate layout holds the picked runs for the size and the overlay holds them all", () => {
      const frameAt = (i: number) => ({ north: 14, south: 13.9, west: 100 + i, east: 100.1 + i });
      const rows = Array.from({ length: 30 }, (_, i) => drawn(`2025-02-${String(1 + (i % 28)).padStart(2, "0")}`, { distanceMeters: 5000 + i * 1000, mapFrame: { status: "available", frame: frameAt(i), tilesUrl: "/t.pmtiles" } }));
      for (const [size, cells] of [["story", 24], ["portrait", 20], ["square", 16]] as const) {
        const routes = slide(rows, "routes", { show: { routes: true }, size });
        expect(routes.separateRoutes).toHaveLength(cells);
        expect(routes.separateRoutes.every((r) => r.distanceMeters >= 5000 + (30 - cells) * 1000)).toBe(true);
        expect(routes.overlay?.routes).toHaveLength(30);
      }
    });

    test("it is skipped when nothing can be drawn", () => {
      expect(ids([row("2025-01-01"), row("2025-01-02", 4000, 1000, { mapFrame: { status: "unavailable", reason: "tiles_unavailable" } })], { show: { routes: true } })).not.toContain("routes");
    });
  });
});
