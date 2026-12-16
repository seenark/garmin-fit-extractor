import { expect, test } from "bun:test";
import { buildSummaryModel, parseSummaryRange, shortcutRange } from "./model";
import type { SummaryRow } from "./summary-api";

const frame = { north: 14, south: 13, west: 100, east: 101.03 };
let n = 0;
const row = (localDate: string, extra: Partial<SummaryRow> = {}): SummaryRow => ({
  id: `r${n++}`, localDate, legacy: false, distanceMeters: 10_000, timerTimeSeconds: 3000, elevationGainMeters: null, runType: null, shoes: [],
  routeShape: { points: [[0, 0], [1, 1]] }, mapFrame: { status: "available", frame, tilesUrl: "/t.pmtiles" }, ...extra,
});
const week = { from: "2026-12-07", to: "2026-12-13" };

test("empty range has zero totals and no pace, elevation or overlay", () => {
  const m = buildSummaryModel([], week, "story");
  expect([m.runCount, m.distanceMeters, m.timerSeconds, m.paceSecondsPerKm, m.elevationGainMeters, m.overlay]).toEqual([0, 0, 0, null, null, null]);
  expect(m.separateRoutes).toEqual([]);
});

test("totals and pace skip partial data; elevation sums non-null", () => {
  const m = buildSummaryModel([
    row("2026-12-07", { elevationGainMeters: 50 }),
    row("2026-12-08", { distanceMeters: 5000, timerTimeSeconds: null, elevationGainMeters: 20 }),
    row("2026-12-09", { distanceMeters: null, timerTimeSeconds: 600 }),
  ], week, "story");
  expect(m.runCount).toBe(3);
  expect(m.distanceMeters).toBe(15_000);
  expect(m.timerSeconds).toBe(3600);
  expect(m.paceSecondsPerKm).toBe(300);
  expect(m.elevationGainMeters).toBe(70);
});

test("31 days give day buckets, 32 days give Monday-start week buckets", () => {
  const month = buildSummaryModel([row("2026-12-31", { distanceMeters: 3000 })], { from: "2026-12-01", to: "2026-12-31" }, "story");
  expect(month.bucketKind).toBe("day");
  expect(month.buckets).toHaveLength(31);
  expect(month.buckets[30]!.distanceMeters).toBe(3000);
  const long = buildSummaryModel([row("2026-12-14")], { from: "2026-12-01", to: "2027-01-01" }, "story");
  expect(long.bucketKind).toBe("week");
  expect(long.buckets.map((b) => b.start)).toEqual(["2026-12-01", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
  expect(long.buckets[2]!.distanceMeters).toBe(10_000);
  expect(long.buckets[4]!.end).toBe("2027-01-01");
});

test("weekday labels exist only for 7-day ranges", () => {
  expect(buildSummaryModel([], week, "story").buckets.map((b) => b.weekday)).toEqual(["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"]);
  expect(buildSummaryModel([], { from: "2026-12-07", to: "2026-12-14" }, "story").buckets.every((b) => b.weekday === null)).toBe(true);
});

test("header is WEEK, MONTH or N DAYS; label is Thai", () => {
  expect(buildSummaryModel([], week, "story").header).toBe("WEEK");
  expect(buildSummaryModel([], { from: "2026-12-06", to: "2026-12-12" }, "story").header).toBe("7 DAYS");
  expect(buildSummaryModel([], { from: "2026-12-06", to: "2026-12-06" }, "story").header).toBe("1 DAY");
  expect(buildSummaryModel([], { from: "2026-02-01", to: "2026-02-28" }, "story").header).toBe("MONTH");
  expect(buildSummaryModel([], { from: "2026-12-01", to: "2026-12-20" }, "story").header).toBe("20 DAYS");
  expect(buildSummaryModel([], week, "story").dateLabel).toBe("7 ธ.ค. – 13 ธ.ค.");
});

test("Run Type groups sort by distance and name untyped runs ไม่ระบุ", () => {
  const easy = { id: "e", name: "Easy", color: "blue", pattern: "solid" };
  const m = buildSummaryModel([
    row("2026-12-07", { runType: easy, distanceMeters: 5000 }),
    row("2026-12-08", { distanceMeters: 12_000 }),
    row("2026-12-09", { runType: easy, distanceMeters: 4000 }),
  ], week, "story");
  expect(m.runTypes.map((g) => [g.name, g.distanceMeters, g.count])).toEqual([["ไม่ระบุ", 12_000, 1], ["Easy", 9000, 2]]);
  expect(m.runTypes[0]!.color).toBeNull();
});

const placed = (i: number) => ({ north: 14, south: 13.9, west: 100 + i, east: 100.1 + i });

test("separate routes are the picked runs for the size; runs without a frame still count in totals", () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(`2026-12-${String(1 + (i % 15)).padStart(2, "0")}`, { distanceMeters: 5000 + i * 1000, mapFrame: { status: "available", frame: placed(i), tilesUrl: "/t" } }));
  rows.push(row("2026-12-15", { distanceMeters: 99_000, mapFrame: { status: "unavailable", reason: "no_gps" }, routeShape: null }));
  const range = { from: "2026-12-01", to: "2026-12-15" };
  for (const [size, cells] of [["story", 24], ["portrait", 20], ["square", 16]] as const) {
    const m = buildSummaryModel(rows, range, size);
    expect(m.runCount).toBe(31);
    expect(m.separateRoutes).toHaveLength(cells);
    // The longest runs win and the maps read oldest first.
    expect(m.separateRoutes.map((r) => r.distanceMeters).every((d) => d >= 5000 + (30 - cells) * 1000)).toBe(true);
    const dates = m.separateRoutes.map((r) => r.localDate);
    expect(dates).toEqual([...dates].sort());
    expect(m.overlay!.routes).toHaveLength(30);
  }
  expect(buildSummaryModel(rows, range, "story").distanceMeters).toBe(rows.reduce((sum, r) => sum + (r.distanceMeters ?? 0), 0));
});

test("a Race outranks longer runs and a repeated loop keeps its earlier run", () => {
  const at = (i: number) => ({ status: "available" as const, frame: placed(i), tilesUrl: "/t" });
  const others = Array.from({ length: 24 }, (_, i) => row(`2026-12-${String(1 + (i % 10)).padStart(2, "0")}`, { distanceMeters: 20_000 + i * 100, mapFrame: at(i + 1) }));
  const loopEarly = row("2026-12-02", { distanceMeters: 30_000, mapFrame: at(0) });
  const loopLate = row("2026-12-03", { distanceMeters: 30_000, mapFrame: at(0) });
  // The Race is the shortest run and the latest, so only its type can put it in.
  const race = row("2026-12-14", { distanceMeters: 5000, runType: { id: "r", name: "Race", color: "red", pattern: "solid" }, mapFrame: at(30) });
  const m = buildSummaryModel([...others, loopEarly, loopLate, race], { from: "2026-12-01", to: "2026-12-15" }, "story");
  const ids = m.separateRoutes.map((r) => r.id);
  expect(ids).toHaveLength(24);
  expect(ids).toContain(race.id);
  expect(ids).toContain(loopEarly.id);
  expect(ids).not.toContain(loopLate.id);
  // 25 distinct non-race places compete for 23 cells: the two shortest lose.
  expect(ids).not.toContain(others[0]!.id);
  expect(ids).not.toContain(others[1]!.id);
});

test("overlay keeps two runs at their true relative geographic positions in a square union frame", () => {
  const a = { north: 14, south: 13, west: 100, east: 101 / 1 };
  const b = { north: 14.5, south: 13.5, west: 100.5, east: 101.5 };
  const m = buildSummaryModel([
    row("2026-12-07", { id: "a", routeShape: { points: [[0, 0], [1, 1]] }, mapFrame: { status: "available", frame: a, tilesUrl: "/t" } }),
    row("2026-12-08", { id: "b", routeShape: { points: [[0, 0]] }, mapFrame: { status: "available", frame: b, tilesUrl: "/t" } }),
  ], week, "story");
  const o = m.overlay!;
  const lon = (x: number) => o.frame.west + x * (o.frame.east - o.frame.west);
  const lat = (y: number) => o.frame.north - y * (o.frame.north - o.frame.south);
  const [a0, a1] = o.routes[0]!.points, [b0] = o.routes[1]!.points;
  expect(lon(a0![0])).toBeCloseTo(100, 9); expect(lat(a0![1])).toBeCloseTo(14, 9);
  expect(lon(a1![0])).toBeCloseTo(101, 9); expect(lat(a1![1])).toBeCloseTo(13, 9);
  expect(lon(b0![0])).toBeCloseTo(100.5, 9); expect(lat(b0![1])).toBeCloseTo(14.5, 9);
  // Square in equirectangular space and wide enough for both frames.
  const scale = Math.cos(((o.frame.north + o.frame.south) / 2) * Math.PI / 180);
  expect((o.frame.east - o.frame.west) * scale).toBeCloseTo(o.frame.north - o.frame.south, 9);
  expect(o.frame.west).toBeLessThanOrEqual(100); expect(o.frame.east).toBeGreaterThanOrEqual(101.5);
  expect(o.frame.north).toBeGreaterThanOrEqual(14.5); expect(o.frame.south).toBeLessThanOrEqual(13);
  expect(o.routes[0]!.points.concat(o.routes[1]!.points).every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1)).toBe(true);
});

test("parseSummaryRange reports missing, reversed and too long", () => {
  expect(parseSummaryRange(undefined, "2026-12-01")).toEqual({ ok: false, error: "missing" });
  expect(parseSummaryRange("2026-13-01", "2026-12-01")).toEqual({ ok: false, error: "missing" });
  expect(parseSummaryRange("2026-12-05", "2026-12-04")).toEqual({ ok: false, error: "reversed" });
  expect(parseSummaryRange("2026-01-01", "2027-01-02")).toEqual({ ok: false, error: "too_long" });
  expect(parseSummaryRange("2026-01-01", "2027-01-01")).toEqual({ ok: true, range: { from: "2026-01-01", to: "2027-01-01" } });
});

test("shortcuts cover weeks and months across month and year boundaries", () => {
  expect(shortcutRange("thisWeek", "2026-12-10")).toEqual(week);
  expect(shortcutRange("lastWeek", "2027-01-01")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
  expect(shortcutRange("thisMonth", "2026-02-10")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  expect(shortcutRange("lastMonth", "2027-01-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  expect(shortcutRange("lastMonth", "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
});
