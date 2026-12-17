import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../../summary-card/summary-api";
import { DEFAULT_WRAP_OPTIONS } from "../options";
import { renderWrapSvg } from "../render";
import type { WrapInput } from "./contract";
import { defineCard } from "./contract";
import { shoes, stageOf } from "./shoes";

let seq = 0;
const row = (localDate: string, usages: [string, number | null][], distanceMeters: number | null = 5000): SummaryRow => ({
  id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: 1500, elevationGainMeters: null, runType: null,
  shoes: usages.map(([id, meters]) => ({ id, distanceMeters: meters })),
  routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
});
const pair = (id: string, photoUrl: string | null = null) => ({ id, displayName: `Shoe ${id}`, photoUrl });
const input = (rows: SummaryRow[], list: WrapInput["shoes"], extra: Partial<WrapInput> = {}): WrapInput => ({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: list, ...extra });
const entry = defineCard(shoes);
const measure = (text: string, font: { size: number }) => text.length * font.size * .5;
const draw = (card: NonNullable<ReturnType<typeof entry.bind>>, step: number, progress = 1) =>
  renderWrapSvg(card, { progress, step }, { options: DEFAULT_WRAP_OPTIONS, measure, year: 2025, upToToday: false, photoHrefs: { "/p/a": "data:image/jpeg;base64,AAAA" } });

describe("shoes data", () => {
  test("null without Shoe Usage in the year or without a shoe list", () => {
    expect(shoes.build(input([row("2025-02-01", [])], [pair("a")]))).toBeNull();
    expect(shoes.build(input([row("2024-12-31", [["a", 5000]])], [pair("a")]))).toBeNull();
    expect(shoes.build(input([row("2025-02-01", [["a", 5000]])], null))).toBeNull();
  });

  test("top 3 by this year's distance; other years and lifetime are ignored, retired Shoes included", () => {
    const rows = [
      row("2024-06-01", [["d", 90000]]),
      row("2025-01-10", [["a", 3000], ["b", 2000]]),
      row("2025-01-20", [["a", 4000]]),
      row("2025-02-01", [["b", 6000], ["c", 1000]]),
      row("2025-02-02", [["d", 500]]),
      row("2025-02-03", [["c", null]], 2500),
    ];
    // "d" is the retired one (lifetime leader but small this year); a=7000, b=8000, c=3500, d=500
    const data = shoes.build(input(rows, [pair("a"), pair("b"), pair("c"), pair("d")]))!;
    expect(data.shoes.map((s) => [s.rank, s.shoeId, s.distanceMeters, s.runCount, s.firstRunDate])).toEqual([
      [1, "b", 8000, 2, "2025-01-10"],
      [2, "a", 7000, 2, "2025-01-10"],
      [3, "c", 3500, 2, "2025-02-01"],
    ]);
    const retiredOnly = shoes.build(input([row("2025-02-02", [["d", 500]])], [pair("d")]))!;
    expect(retiredOnly.shoes.map((s) => s.shoeId)).toEqual(["d"]);
  });

  test("usages of unknown Shoes are skipped", () => {
    expect(shoes.build(input([row("2025-02-01", [["ghost", 5000]])], [pair("a")]))).toBeNull();
  });
});

describe("shoes steps", () => {
  test("the step count follows the number of Shoes", () => {
    const rows = [row("2025-01-01", [["a", 3000]]), row("2025-01-02", [["b", 2000]]), row("2025-01-03", [["c", 1000]])];
    expect(entry.bind(input(rows.slice(0, 1), [pair("a")]))!.steps).toBe(3);
    expect(entry.bind(input(rows, [pair("a"), pair("b"), pair("c")]))!.steps).toBe(7);
  });

  test("stages: sealed pack, then each Shoe front and back from last to first", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((step) => stageOf(3, step))).toEqual([
      { kind: "pack" }, { kind: "front", rank: 3 }, { kind: "back", rank: 3 }, { kind: "front", rank: 2 },
      { kind: "back", rank: 2 }, { kind: "front", rank: 1 }, { kind: "back", rank: 1 },
    ]);
  });

  test("at progress 1 each step shows exactly its face", () => {
    const rows = [row("2025-01-01", [["a", 3000]]), row("2025-01-02", [["b", 2000]])];
    const card = entry.bind(input(rows, [pair("a", "/p/a"), pair("b")]))!;
    expect(card.photoUrls).toEqual(["/p/a"]);
    const has = (svg: string, name: string) => svg.includes(`data-wrap="${name}"`);
    const pack = draw(card, 0);
    expect(has(pack, "shoesPack") && !has(pack, "shoe2-front")).toBe(true);
    const front2 = draw(card, 1);
    expect(has(front2, "shoe2-front")).toBe(true);
    expect(has(front2, "shoesPack")).toBe(false);
    expect(has(front2, "shoe1-front")).toBe(false);
    const back2 = draw(card, 2);
    expect(has(back2, "shoe2-back") && !has(back2, "shoe2-front")).toBe(true);
    const front1 = draw(card, 3);
    expect(has(front1, "shoe1-front") && !has(front1, "shoe2-back")).toBe(true);
    expect(front1).toContain("data:image/jpeg;base64,AAAA");
    const back1 = draw(card, 4);
    expect(has(back1, "shoe1-back")).toBe(true);
    expect(back1).toContain("2025");
  });
});
