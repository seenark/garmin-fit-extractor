import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../../summary-card/summary-api";
import { DEFAULT_WRAP_OPTIONS, type WrapOptions } from "../options";
import { renderWrapSvg } from "../render";
import { STORY_SIZE, type WrapInput } from "./contract";
import { distance } from "./distance";
import { firstRun } from "./first-run";
import { opening } from "./opening";
import { buildStory, CARD_ENTRIES } from "./registry";
import { routes } from "./routes";
import { shoes } from "./shoes";
import { summary } from "./summary";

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

  test("the opening starts the story and the summary closes it", () => {
    const order = ids([row("2025-01-05", 5000, 1500, { runType: easy })]);
    expect(order[0]).toBe("opening");
    expect(order.at(-1)).toBe("summary");
    expect(order).toEqual(CARD_ENTRIES.map((card) => card.id).filter((id) => order.includes(id)));
    expect(order.indexOf("firstRun")).toBeLessThan(order.indexOf("distance"));
    expect(CARD_ENTRIES.map((card) => card.id)).toEqual(["opening", "firstRun", "distance", "rhythm", "persona", "interlude", "topRuns", "races", "shoes", "routes", "timeMachine", "summary"]);
  });

  test("cards without data are skipped", () => {
    expect(ids([row("2025-01-05", null, 600)])).not.toContain("distance");
  });
});

describe("card data", () => {
  describe("shoes card", () => {
    const shoeList = [{ id: "a", displayName: "Alpha", photoUrl: "/api/v2/shoes/a/photo?v=1" }, { id: "b", displayName: "Bravo", photoUrl: null }];
    const used = (localDate: string, ...usages: [string, number | null][]) => row(localDate, 5000, 1500, { shoes: usages.map(([id, distanceMeters]) => ({ id, distanceMeters })) });

    test("the shoe with the most summed distance ranks first, split usages counting by their own distance", () => {
      const rows = [used("2025-01-01", ["a", 5000]), used("2025-01-02", ["a", 3000], ["b", 2400]), used("2025-01-03", ["b", 6000])];
      expect(shoes.build(input(rows, { shoes: shoeList }))!.shoes.map((s) => [s.shoeId, s.distanceMeters])).toEqual([["b", 8400], ["a", 8000]]);
    });

    test("only usages of the wrap's year count", () => {
      expect(shoes.build(input([used("2025-01-01", ["a", 1000]), used("2024-12-31", ["b", 90000]), used("2026-01-01", ["b", 90000])], { shoes: shoeList }))!.shoes.map((s) => s.shoeId)).toEqual(["a"]);
    });

    test("the card is skipped with no usages, or when the shoe list is not available", () => {
      expect(shoes.build(input([row("2025-01-01")], { shoes: shoeList }))).toBeNull();
      expect(shoes.build(input([used("2025-01-01", ["a", 5000])]))).toBeNull();
      expect(shoes.build(input([used("2025-01-01", ["a", 5000])], { shoes: shoeList }))).not.toBeNull();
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
      expect(summary.build(input(rows))!.runCount).toBe(3);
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

  test("summary closes the story with the year's totals", () => {
    expect(summary.build(input([row("2025-03-03", 3000), row("2025-07-01", 9000)]))).toMatchObject({ distanceMeters: 12000, runCount: 2, daysRun: 2, today: "2026-03-01" });
  });

  test("opening names the year and carries today only while the year is running", () => {
    expect(opening.build(input([row("2025-01-01")]))).toEqual({ year: 2025, until: null });
    expect(opening.build(input([row("2026-01-01")], { year: 2026 }))).toEqual({ year: 2026, until: "2026-03-01" });
  });

  test("first run is the earliest run of the year, with its distance", () => {
    expect(firstRun.build(input([row("2025-04-02", 8000), row("2024-12-31", 1000), row("2025-01-09", 6200), row("2025-02-01", 3000)]))).toEqual({ localDate: "2025-01-09", distanceMeters: 6200 });
    expect(firstRun.build(input([row("2024-12-31")]))).toBeNull();
  });

  describe("distance card", () => {
    const of = (km: number) => distance.build(input([row("2025-05-01", km * 1000)]))!;
    test("it is skipped without distance", () => {
      expect(distance.build(input([row("2025-05-01", null, 600)]))).toBeNull();
    });
    test("no trip below the shortest, then the largest one reached", () => {
      expect(of(146.9).trip).toBeNull();
      expect(of(147).trip).toBe("เท่ากับวิ่งกรุงเทพ–พัทยา 1 รอบ");
      expect(of(684).trip).toBe("เท่ากับวิ่งกรุงเทพ–พัทยา 4.6 รอบ");
      expect(of(685).trip).toBe("เท่ากับวิ่งกรุงเทพ–เชียงใหม่ 1 รอบ");
      expect(of(900).trip).toBe("เท่ากับวิ่งกรุงเทพ–เชียงใหม่ 1.3 รอบ");
      expect(of(1650).trip).toBe("เท่ากับวิ่งความยาวประเทศไทย 1 รอบ");
      expect(of(4600).trip).toContain("กรุงเทพ–โตเกียว");
      expect(of(40075).trip).toContain("เส้นรอบวงโลก");
    });
    test("the caption escalates through its ranges", () => {
      const captions = [10, 299, 300, 699, 700, 1199, 1200, 1999, 2000, 5000].map((km) => of(km).caption);
      expect(captions).toEqual(["ดีเลย", "ดีเลย", "เริ่มจริงจังแล้วนะ", "เริ่มจริงจังแล้วนะ", "ขาแรงสุด ๆ", "ขาแรงสุด ๆ", "ระดับตำนาน", "ระดับตำนาน", "บ้าไปแล้ว", "บ้าไปแล้ว"]);
    });
  });

  test("the interlude has no numbers and the opening and summary cannot be hidden", () => {
    const svg = renderWrapSvg(buildStory(input([row("2025-01-01")]), { show: {} }).find((c) => c.id === "interlude")!, { progress: 1, step: 0 }, { options: options(), measure, year: 2025, upToToday: false });
    expect(svg.replace(/<defs>.*<\/defs>/s, "").match(/<text[^>]*>[^<]*\d[^<]*<\/text>/)).toBeNull();
    expect(ids([row("2025-01-01")], {}, { opening: false, summary: false })).toEqual(expect.arrayContaining(["opening", "summary"]));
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

  test("opening and summary say how far the year got only while it is running", () => {
    const rows = [row("2026-02-01"), row("2026-03-01")];
    const open = buildStory(input(rows, { year: 2026 }), { show: {} });
    const base = { options: options(), measure, year: 2026 };
    for (const id of ["opening", "summary"]) {
      const card = open.find((c) => c.id === id)!;
      expect(renderWrapSvg(card, { progress: 1, step: 0 }, { ...base, upToToday: true })).toContain("ถึง 1 มี.ค.");
      expect(renderWrapSvg(card, { progress: 1, step: 0 }, { ...base, upToToday: false })).not.toContain("ถึง 1 มี.ค.");
    }
  });

  test("the Brand Mark follows its toggle", () => {
    expect(draw(0)).toContain('data-wrap="brand"');
    expect(draw(0, { brand: false })).not.toContain('data-wrap="brand"');
  });

  test("a finished frame is the still, and an early frame draws less", () => {
    expect(draw(1, {}, 1)).toBe(draw(1));
    expect(draw(1, {}, 0)).not.toBe(draw(1));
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
});
