import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../../summary-card/summary-api";
import { DEFAULT_WRAP_OPTIONS } from "../options";
import type { WrapInput } from "./contract";
import { defineCard } from "./contract";
import { MAX_MEDALS, races } from "./races";

let seq = 0;
const row = (localDate: string, km: number, seconds: number | null, type: string | null = "Race", extra: Partial<SummaryRow> = {}): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters: km * 1000, timerTimeSeconds: seconds, elevationGainMeters: null,
  runType: type ? { id: "t", name: type, color: "sage", pattern: "solid" } : null, shoes: [], routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" }, ...extra,
});
const input = (rows: SummaryRow[], previous: SummaryRow[] = []): WrapInput =>
  ({ year: 2025, today: "2026-03-01", rows, previousYears: previous.length ? [{ year: 2024, rows: previous }] : [], shoes: null });
const build = (rows: SummaryRow[], previous: SummaryRow[] = []) => races.build(input(rows, previous));
const measure = (text: string, font: { size: number }) => [...text].length * font.size * .5;
const draw = (rows: SummaryRow[], step: number, progress = 1, previous: SummaryRow[] = []) =>
  races.render(build(rows, previous)!, { progress, step }, { options: DEFAULT_WRAP_OPTIONS, measure, year: 2025, upToToday: false });

describe("races", () => {
  test("Thai and English race names count; no Run Type is not a race; null without races", () => {
    const data = build([row("2025-03-01", 10, 3000, "แข่ง 10K"), row("2025-04-01", 10, 3000, null), row("2025-05-01", 10, 3000, "Easy")])!;
    expect(data.medals).toHaveLength(1);
    expect(build([row("2025-04-01", 10, 3000, null), row("2025-05-01", 5, 1500, "Easy")])).toBeNull();
    expect(build([row("2024-12-31", 10, 3000)])).toBeNull();
  });

  test("distance classes come from the medal style", () => {
    const classes = [5, 10, 21.1, 42.2, 7].map((km, i) => row(`2025-0${i + 1}-01`, km, 3000));
    expect(build(classes)!.medals.map((m) => m.distanceClass)).toEqual(["5K", "10K", "HALF", "FULL", "7K"]);
  });

  test("PB needs an earlier race in the class and the best pace", () => {
    const first = row("2025-01-01", 10, 3000);
    expect(build([first])!.medals[0]!.pb).toBe(false);
    const data = build([first, row("2025-03-01", 10, 2900), row("2025-05-01", 10, 2950), row("2025-06-01", 5, 1000)])!;
    expect(data.medals.map((m) => m.pb)).toEqual([false, true, false, false]);
  });

  test("an earlier race from a previous year enables and competes for the PB", () => {
    const slow = build([row("2025-03-01", 10, 3000)], [row("2024-03-01", 10, 3200)])!;
    expect(slow.medals[0]!.pb).toBe(true);
    const quick = build([row("2025-03-01", 10, 3000)], [row("2024-03-01", 10, 2800)])!;
    expect(quick.medals[0]!.pb).toBe(false);
    const otherClass = build([row("2025-03-01", 10, 3000)], [row("2024-03-01", 5, 1000)])!;
    expect(otherClass.medals[0]!.pb).toBe(false);
  });

  test("best race: higher class wins, ties go to the better pace", () => {
    expect(build([row("2025-01-01", 10, 2400), row("2025-02-01", 21.1, 6000), row("2025-03-01", 5, 1000)])!.best.distanceClass).toBe("HALF");
    const tie = build([row("2025-01-01", 10, 3000), row("2025-02-01", 10, 2900)])!;
    expect(tie.best.localDate).toBe("2025-02-01");
  });

  test("best race ranks by class distance, so non-standard classes beat shorter ones", () => {
    expect(build([row("2025-01-01", 5, 1000), row("2025-02-01", 30, 12000)])!.best.distanceClass).toBe("30K");
    const odd = build([row("2025-01-01", 10, 2400), row("2025-02-01", 21.5, 9000)])!;
    expect(odd.best.distanceMeters).toBe(21500);
  });

  test("after step 0 the header and earlier medals stay drawn at progress 0", () => {
    const rows = [row("2025-01-01", 10, 3000), row("2025-02-01", 5, 1500)];
    const svg = draw(rows, 2, 0);
    expect(svg).toContain('data-wrap="medal1"');
    expect(svg).not.toContain('data-wrap="medal2"');
    const head = (s: string) => s.slice(0, s.indexOf('data-wrap="medals"'));
    expect(head(svg)).toBe(head(draw(rows, 2, 1)));
    expect(head(svg)).toContain("กำแพงเหรียญ");
  });

  test("steps: empty wall, one per medal, then the best; the wall is capped and keeps the best", () => {
    const many = Array.from({ length: 9 }, (_, i) => row(`2025-0${i + 1}-01`, 5, 1500));
    many.push(row("2025-12-01", 42.2, 15000));
    const data = build(many)!;
    expect(data.medals).toHaveLength(MAX_MEDALS);
    expect(data.medals).toContain(data.best);
    expect(data.raceCount).toBe(10);
    const story = defineCard(races).bind(input(many))!;
    expect(story.steps).toBe(MAX_MEDALS + 1);
    expect(defineCard(races).bind(input([row("2025-01-01", 10, 3000), row("2025-02-01", 5, 1500)]))!.steps).toBe(3);
  });

  test("medals appear one per step; Route Shape is drawn and skipped when null", () => {
    const rows = [row("2025-01-01", 10, 3000, "Race", { routeShape: { points: [[0, 0], [1, 1]] } }), row("2025-02-01", 5, 1500)];
    expect(draw(rows, 0)).not.toContain('data-wrap="medal1"');
    expect(draw(rows, 1)).toContain('data-wrap="medal1"');
    expect(draw(rows, 1)).not.toContain('data-wrap="medal2"');
    expect(draw(rows, 2)).toContain('data-wrap="medal2"');
    expect(draw(rows, 1)).toContain("<path");
    expect(draw(rows, 2).match(/<path/g)).toHaveLength(1);
    expect(draw(rows, 3)).toContain('data-wrap="best"');
    expect(draw(rows, 3)).toContain("10K");
  });

  test("a linked Race is classed by its Race Distance and compared there; the printed time and pace stay the watch's", () => {
    const linked = { raceEvent: { id: "e", distanceMeters: 21_100, link: "confirmed" as const } };
    const data = build([row("2025-01-01", 21.1, 6600), row("2025-03-01", 21.6, 6480, "Race", linked)])!;
    expect(data.medals.map((m) => m.distanceClass)).toEqual(["HALF", "HALF"]);
    const medal = data.medals[1]!;
    expect(medal).toMatchObject({ pb: true, distanceMeters: 21_600, timerSeconds: 6480, paceSecondsPerKm: 300 });
    // Unlinked, the same recording is classed by the watch.
    expect(build([row("2025-03-01", 21.6, 6480)])!.medals[0]!.distanceClass).toBe("22K");
  });
});
