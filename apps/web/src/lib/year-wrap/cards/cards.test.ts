import { describe, expect, test } from "bun:test";
import { runTypeTones } from "../../run-type-style";
import { COLOR_THEMES } from "../../share-card/themes";
import type { SummaryRow } from "../../summary-card/summary-api";
import { DEFAULT_WRAP_OPTIONS, type WrapOptions } from "../options";
import { renderWrapSvg } from "../render";
import { STORY_SIZE, type WrapInput } from "./contract";
import { consistency } from "./consistency";
import { cover } from "./cover";
import { longest } from "./longest";
import { monthly } from "./monthly";
import { buildStory, CARD_ENTRIES } from "./registry";
import { routes } from "./routes";
import { shoe } from "./shoe";
import { summary } from "./summary";
import { totals } from "./totals";
import { runTypes } from "./run-types";

const easy = { id: "easy", name: "Easy", color: "#4caf50", pattern: "solid" };
let seq = 0;
const row = (localDate: string, distanceMeters: number | null = 5000, timerTimeSeconds: number | null = 1500, extra: Partial<SummaryRow> = {}): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds, elevationGainMeters: null, runType: null, shoes: [],
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" }, ...extra,
});
const input = (rows: SummaryRow[], patch: Partial<WrapInput> = {}): WrapInput => ({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: null, ...patch });
const ids = (rows: SummaryRow[], patch: Partial<WrapInput> = {}, show: WrapOptions["show"] | Partial<WrapOptions["show"]> = {}) => buildStory(input(rows, patch), { show }).map((card) => card.id);

describe("story", () => {
  test("a year without runs has no cards, and rows outside the year are ignored", () => {
    expect(ids([])).toEqual([]);
    expect(ids([row("2024-12-31")])).toEqual([]);
  });

  test("card order follows the registry, the cover and summary bracket the story, and the routes card has no data without drawable runs", () => {
    const order = ids([row("2025-01-05", 5000, 1500, { runType: easy })]);
    expect(order).toEqual(["cover", "totals", "monthly", "longest", "consistency", "runTypes", "summary"]);
    expect(order).toEqual(CARD_ENTRIES.map((card) => card.id).filter((id) => order.includes(id)));
  });

  test("cards without data are skipped", () => {
    expect(ids([row("2025-01-05")])).not.toContain("runTypes");
    expect(ids([row("2025-01-05", null, 600)])).toEqual(["cover", "totals", "consistency", "summary"]);
  });

  test("any card but the cover and summary can be hidden", () => {
    const rows = [row("2025-01-05", 5000, 1500, { runType: easy })];
    expect(ids(rows, {}, { totals: false, monthly: false })).toEqual(["cover", "longest", "consistency", "runTypes", "summary"]);
    expect(ids(rows, {}, { cover: false, summary: false })).toEqual(["cover", "totals", "monthly", "longest", "consistency", "runTypes", "summary"]);
  });

  test("every ported card is ordinary", () => {
    expect(buildStory(input([row("2025-01-05", 5000, 1500, { runType: easy })]), { show: {} }).map((card) => card.steps)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("card data", () => {
  test("cover is the year's distance", () => {
    expect(cover.build(input([row("2024-12-31", 9000), row("2025-01-01", 5000), row("2025-12-31", 7000)]))).toEqual({ distanceMeters: 12000 });
  });

  test("monthly gives twelve months and the biggest month", () => {
    const data = monthly.build(input([row("2025-01-05", 5000), row("2025-07-01", 8000), row("2025-07-20", 9000), row("2025-12-31", 10000)]))!;
    expect(data.months).toHaveLength(12);
    expect(data).toMatchObject({ bestMonth: 6, bestMonthMeters: 17000 });
    expect(data.months[6]).toBe(17000);
  });

  test("longest run carries its distance, date and own pace; a tie goes to the earlier run", () => {
    expect(longest.build(input([row("2025-03-01", 10000, 3000), row("2025-04-12", 21100, 6330), row("2025-05-01", 21000, 6000)]))).toEqual({ distanceMeters: 21100, localDate: "2025-04-12", paceSecondsPerKm: 6330 / 21.1 });
    expect(longest.build(input([row("2025-06-01", 10000), row("2025-02-01", 10000)]))!.localDate).toBe("2025-02-01");
  });

  test("a week split by 1 January counts for each year with its own runs", () => {
    const rows = [row("2024-12-31"), row("2025-01-01"), row("2025-01-08")];
    expect(consistency.build(input(rows))!.streakWeeks).toBe(2);
    expect(consistency.build(input(rows, { year: 2024 }))!.streakWeeks).toBe(1);
  });

  test("Run Type split groups by type with ไม่ระบุ for runs without one", () => {
    const rows = [row("2025-01-01", 5000, 1500, { runType: easy }), row("2025-01-02", 12000), row("2025-01-03", 4000, 1200, { runType: easy })];
    expect(runTypes.build(input(rows))!.types).toEqual([
      { key: "none", name: "ไม่ระบุ", color: null, distanceMeters: 12000, count: 1 },
      { key: "easy", name: "Easy", color: "#4caf50", distanceMeters: 9000, count: 2 },
    ]);
  });

  describe("previous-year change", () => {
    const rows = [row("2025-02-01", 11800)];
    const before = (distance: number) => [{ year: 2024, rows: [row("2024-02-01", distance)] }];
    test("shown for a finished year with a non-empty previous year", () => {
      expect(totals.build(input(rows, { previousYears: before(10000) }))!.distanceChangePercent).toBe(18);
      expect(totals.build(input(rows, { previousYears: before(20000) }))!.distanceChangePercent).toBe(-41);
    });
    test("hidden for the current year, an empty previous year and one not fetched", () => {
      expect(totals.build(input([row("2026-02-01", 11800)], { year: 2026, previousYears: [{ year: 2025, rows: [row("2025-02-01", 10000)] }] }))!.distanceChangePercent).toBeNull();
      expect(totals.build(input(rows, { previousYears: [{ year: 2024, rows: [] }] }))!.distanceChangePercent).toBeNull();
      expect(totals.build(input(rows))!.distanceChangePercent).toBeNull();
    });
  });

  describe("shoe of the year", () => {
    const shoes = [{ id: "a", displayName: "Alpha", photoUrl: "/api/v2/shoes/a/photo?v=1" }, { id: "b", displayName: "Bravo", photoUrl: null }];
    const used = (localDate: string, ...usages: [string, number | null][]) => row(localDate, 5000, 1500, { shoes: usages.map(([id, distanceMeters]) => ({ id, distanceMeters })) });

    test("the shoe with the most summed distance wins, split usages counting by their own distance", () => {
      const rows = [used("2025-01-01", ["a", 5000]), used("2025-01-02", ["a", 3000], ["b", 2400]), used("2025-01-03", ["b", 6000])];
      expect(shoe.build(input(rows, { shoes }))).toEqual({ shoeId: "b", displayName: "Bravo", photoUrl: null, distanceMeters: 8400 });
    });

    test("only usages of the wrap's year count", () => {
      expect(shoe.build(input([used("2025-01-01", ["a", 1000]), used("2024-12-31", ["b", 90000]), used("2026-01-01", ["b", 90000])], { shoes }))!.shoeId).toBe("a");
    });

    test("the card is skipped with no usages, or when the shoe list is not available", () => {
      expect(shoe.build(input([row("2025-01-01")], { shoes }))).toBeNull();
      expect(shoe.build(input([used("2025-01-01", ["a", 5000])]))).toBeNull();
      expect(shoe.build(input([used("2025-01-01", ["a", 5000])], { shoes }))).not.toBeNull();
    });
  });

  describe("routes card", () => {
    const frame = { north: 14, south: 13, west: 100, east: 101 };
    const drawn = (localDate: string, extra: Partial<SummaryRow> = {}) => row(localDate, 5000, 1500, { routeShape: { points: [[0, 0], [1, 1]] }, mapFrame: { status: "available", frame, tilesUrl: "/t.pmtiles" }, ...extra });

    test("it is on by default", () => {
      expect(ids([drawn("2025-01-01")])).toContain("routes");
      expect(ids([drawn("2025-01-01")], {}, { routes: false })).not.toContain("routes");
    });

    test("only runs inside map coverage with a route are drawn, the rest still count in the totals", () => {
      const rows = [drawn("2025-01-01"), drawn("2025-01-02", { mapFrame: { status: "unavailable", reason: "outside_coverage" } }), row("2025-01-03")];
      expect(routes.build(input(rows))!.separateRoutes.map((r) => r.id)).toEqual([rows[0]!.id]);
      expect(totals.build(input(rows))!.runCount).toBe(3);
    });

    test("the separate layout holds 24 picked runs for the story size and the overlay holds them all", () => {
      const rows = Array.from({ length: 30 }, (_, i) => drawn(`2025-02-${String(1 + (i % 28)).padStart(2, "0")}`, { distanceMeters: 5000 + i * 1000, mapFrame: { status: "available", frame: { north: 14, south: 13.9, west: 100 + i, east: 100.1 + i }, tilesUrl: "/t.pmtiles" } }));
      const data = routes.build(input(rows))!;
      expect(data.separateRoutes).toHaveLength(24);
      expect(data.overlay?.routes).toHaveLength(30);
    });

    test("it is skipped when nothing can be drawn", () => {
      expect(routes.build(input([row("2025-01-01"), row("2025-01-02", 4000, 1000, { mapFrame: { status: "unavailable", reason: "tiles_unavailable" } })]))).toBeNull();
    });
  });

  test("summary closes the story with the totals, the best month and the streak", () => {
    expect(summary.build(input([row("2025-03-03", 3000), row("2025-07-01", 9000)]))).toMatchObject({ distanceMeters: 12000, runCount: 2, bestMonth: 6, streakWeeks: 1 });
  });
});

const measure = (text: string, font: { size: number }) => [...text].length * font.size * .5;
const manyRows: SummaryRow[] = Array.from({ length: 30 }, (_, i) => ({
  id: `m${i}`, localDate: `2025-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + i % 20).padStart(2, "0")}`, legacy: false,
  distanceMeters: 5000 + i * 300, timerTimeSeconds: 1500 + i * 90, elevationGainMeters: 20 + i,
  runType: i % 2 ? { id: "e", name: "Easy", color: "sage", pattern: "solid" } : null, shoes: [], routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
}));
const story = buildStory(input(manyRows, { previousYears: [{ year: 2024, rows: [{ ...manyRows[0]!, localDate: "2024-05-05" }] }] }), { show: {} });
const options = (patch: Partial<WrapOptions> = {}): WrapOptions => ({ ...DEFAULT_WRAP_OPTIONS, show: { ...DEFAULT_WRAP_OPTIONS.show }, ...patch });
const draw = (index: number, patch: Partial<WrapOptions> = {}, progress = 1) =>
  renderWrapSvg(story[index]!, { progress, step: 0 }, { options: options(patch), measure, year: 2025, upToToday: false });

describe("renderWrapSvg", () => {
  test("every card draws at every style as a 1080x1920 frame", () => {
    for (const style of ["paper", "glass", "minimal"] as const) {
      for (const [i, card] of story.entries()) {
        const svg = draw(i, { style });
        expect(svg).toContain(`width="${STORY_SIZE.width}" height="${STORY_SIZE.height}"`);
        expect(svg).toContain(`data-wrap-card="${card.id}"`);
      }
    }
  });

  test("the totals card shows the change against the previous year", () => {
    expect(draw(story.findIndex((c) => c.id === "totals"))).toContain("เทียบปี 2024");
  });

  test("the Brand Mark follows its toggle", () => {
    expect(draw(0)).toContain('data-wrap="brand"');
    expect(draw(0, { brand: false })).not.toContain('data-wrap="brand"');
  });

  test("a finished frame is the still, and an early frame draws less", () => {
    expect(draw(1, {}, 1)).toBe(draw(1));
    expect(draw(1, {}, 0)).not.toBe(draw(1));
  });

  test("the shoe card shows the shoe's display name and its distance, and the emblem without a photo", () => {
    const shoeStory = buildStory(input([{ ...manyRows[0]!, shoes: [{ id: "s1", distanceMeters: 12300 }] }], { shoes: [{ id: "s1", displayName: "Nike Pegasus", photoUrl: null }] }), { show: {} });
    const card = shoeStory.find((c) => c.id === "shoe")!;
    const base = { options: options(), measure, year: 2025, upToToday: false };
    const svg = renderWrapSvg(card, { progress: 1, step: 0 }, base);
    expect(svg).toContain("Nike Pegasus");
    expect(svg).toContain("12.3");
    expect(svg).not.toContain("<image");
    expect(renderWrapSvg(card, { progress: 1, step: 0 }, { ...base, photoHref: "data:image/jpeg;base64,AAAA" })).toContain("<image");
  });

  test("the routes card draws only routes whose map is ready, inside the frame without fit-scaling", () => {
    const frame = { north: 14, south: 13, west: 100, east: 101 };
    const drawable = manyRows.map((r, i) => ({ ...r, routeShape: { points: [[0, 0], [1, 1]] as [number, number][] }, mapFrame: { status: "available" as const, frame: { ...frame, west: 100 + 2 * i, east: 101 + 2 * i }, tilesUrl: "/t.pmtiles" } }));
    const card = buildStory(input(drawable), { show: {} }).find((c) => c.id === "routes")!;
    const data = routes.build(input(drawable))!;
    const image = { href: "data:image/png;base64,AAAA", unit: { x0: -.75, y0: -.75, x1: 1.75, y1: 1.75 } };
    const base = { options: options(), measure, year: 2025, upToToday: false };
    expect(renderWrapSvg(card, { progress: 1, step: 0 }, base)).not.toContain("data-summary-route=");
    const one = renderWrapSvg(card, { progress: 1, step: 0 }, { ...base, maps: { separate: new Map([[data.separateRoutes[1]!.id, image]]), overlay: null } });
    expect(one.match(/data-summary-route=/g)).toHaveLength(1);
    const all = renderWrapSvg(card, { progress: 1, step: 0 }, { ...base, maps: { separate: new Map(data.separateRoutes.map((r) => [r.id, image])), overlay: null } });
    expect(all).toContain('data-fit="1"');
    const bottoms = [...all.matchAll(/<clipPath id="summary-clip-\d+"><rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g)].map((b) => Number(b[1]) + Number(b[2]) + 6);
    expect(bottoms).toHaveLength(24);
    expect(Math.max(...bottoms) + 50).toBeLessThanOrEqual(STORY_SIZE.height - 140);
  });

  test("no card carries coordinates, times of day or account data", () => {
    for (const [i] of story.entries()) expect(draw(i)).not.toMatch(/\d{1,2}:\d{2}:\d{2}Z|latitude|longitude|@/);
  });

  test("Run Type bars and dots wear the colour key's layer tone, not the raw key", () => {
    const at = story.findIndex((c) => c.id === "runTypes");
    for (const themeId of ["garage-blue", "dracula"] as const) {
      const svg = draw(at, { themeId });
      expect(svg).not.toContain('fill="sage"');
      expect(svg).toContain(`fill="${runTypeTones("sage")[COLOR_THEMES[themeId].tone].layer}"`);
    }
  });
});
