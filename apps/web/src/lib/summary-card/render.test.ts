import { describe, expect, test } from "bun:test";
import type { MapContextImage } from "../share-card/map-context";
import { MAP_UNIT_EXTENT } from "../share-card/map-context";
import { SHARE_SIZES } from "../share-card/options";
import { SUMMARY_ITEMS, buildSummaryModel, type SummaryItem, type SummaryModel } from "./model";
import { DEFAULT_SUMMARY_OPTIONS, type SummaryOptions } from "./options";
import { renderSummarySvg, separateCellPx, type SummaryMaps, type SummaryRenderContext } from "./render";
import type { SummaryRow } from "./summary-api";
import { runTypeTones } from "../run-type-style";
import { COLOR_THEMES } from "../share-card/themes";

const measure = (text: string, font: { size: number }) => [...text].length * font.size * .5;

const range = { from: "2026-12-07", to: "2026-12-13" };
const frame = { north: 13.8, south: 13.7, west: 100.5, east: 100.6 };
const types = [null, { id: "easy", name: "Easy", color: "sage", pattern: "solid" }, { id: "long", name: "Long", color: "sky", pattern: "dots" }];

function rows(count: number): SummaryRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `run-${i}`, localDate: `2026-12-${String(7 + (i % 7)).padStart(2, "0")}`, legacy: false,
    distanceMeters: 5000 + i * 700, timerTimeSeconds: 1800 + i * 200, elevationGainMeters: 20 + i,
    runType: types[i % 3]!, shoes: [],
    routeShape: { points: [[0, .2], [.4, 0], [1, .5], [.7, 1], [.1, .8]] as [number, number][] },
    mapFrame: { status: "available" as const, frame: { ...frame, west: frame.west + i, east: frame.east + i }, tilesUrl: "/tiles.pmtiles" },
  }));
}

const image: MapContextImage = { href: "data:image/png;base64,AAAA", unit: { ...MAP_UNIT_EXTENT } };
const mapsFor = (model: SummaryModel, ids = model.separateRoutes.map((r) => r.id)): SummaryMaps => ({
  separate: new Map(ids.map((id) => [id, image])),
  overlay: image,
});
const noMaps: SummaryMaps = { separate: new Map(), overlay: null };

const model = buildSummaryModel(rows(14), range, "story");
const options = (patch: Partial<SummaryOptions> = {}): SummaryOptions => ({ ...DEFAULT_SUMMARY_OPTIONS, show: { ...DEFAULT_SUMMARY_OPTIONS.show }, ...patch });
const render = (patch: Partial<SummaryOptions> = {}, ctx: Partial<SummaryRenderContext> = {}, m = model) =>
  renderSummarySvg(m, options(patch), { measure, maps: mapsFor(m), ...ctx });
const count = (svg: string, needle: string) => svg.split(needle).length - 1;
const has = (svg: string, name: string) => svg.includes(`data-summary="${name}"`);

/** Every opening tag has a matching close, in order. */
function balanced(svg: string): boolean {
  const stack: string[] = [];
  for (const [whole, closing, name] of svg.matchAll(/<(\/?)([a-zA-Z][\w:-]*)\b[^>]*>/g)) {
    if (whole.endsWith("/>")) continue;
    if (closing) { if (stack.pop() !== name) return false; } else stack.push(name!);
  }
  return stack.length === 0;
}

describe("Summary Card render", () => {
  test("a toggle off removes exactly its element", () => {
    const all = render();
    for (const item of SUMMARY_ITEMS) expect(has(all, item)).toBe(true);
    for (const item of SUMMARY_ITEMS) {
      const svg = render({ show: { ...DEFAULT_SUMMARY_OPTIONS.show, [item]: false } as Record<SummaryItem, boolean> });
      expect(has(svg, item)).toBe(false);
      for (const other of SUMMARY_ITEMS.filter((o) => o !== item)) expect(has(svg, other)).toBe(true);
    }
  });

  test("a stat with no value is omitted", () => {
    const bare = buildSummaryModel(rows(3).map((r) => ({ ...r, timerTimeSeconds: null, elevationGainMeters: null })), range, "story");
    const svg = render({}, {}, bare);
    expect(has(svg, "pace")).toBe(false);
    expect(has(svg, "elevation")).toBe(false);
    expect(has(svg, "time")).toBe(true);
  });

  test("attribution is drawn iff a map image is drawn, and routes need their image", () => {
    const none = render({}, { maps: noMaps });
    expect(has(none, "attribution")).toBe(false);
    expect(count(none, "data-summary-route=")).toBe(0);
    const some = render({}, { maps: mapsFor(model, ["run-13", "run-12", "run-11"]) });
    expect(count(some, "data-summary-route=")).toBe(3);
    expect(count(some, 'data-summary="attribution"')).toBe(1);
    expect(count(render(), "data-summary-route=")).toBe(model.separateRoutes.length);
    expect(model.separateRoutes.length).toBe(14);
  });

  test("the separate grid is 3 columns for 5-9 runs with the last row centred, and no text under the maps", () => {
    const six = buildSummaryModel(rows(14).slice(0, 5), range, "square");
    const svg = render({ size: "square", show: { ...options().show, chart: false, runTypes: false } }, { maps: mapsFor(six) }, six);
    const cell = Number(/<clipPath id="summary-clip-0"><rect x="[\d.]+" y="[\d.]+" width="([\d.]+)"/.exec(svg)![1]) + 12;
    expect(cell).toBeLessThanOrEqual(separateCellPx("square", 5));
    const xs = [...svg.matchAll(/<clipPath id="summary-clip-\d+"><rect x="([\d.]+)" y="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    expect(xs).toHaveLength(5);
    const rowsOf = (y: number) => xs.filter((p) => Math.abs(p[1] - y) < 1).map((p) => p[0]);
    const top = Math.min(...xs.map((p) => p[1]));
    const left = (r: number) => 80 + (920 - r * cell) / 2;
    expect(rowsOf(top)).toEqual([0, 1, 2].map((c) => left(3) + c * cell + 6));
    expect(rowsOf(top + cell)).toEqual([0, 1].map((c) => left(2) + c * cell + 6));
  });

  test("few runs use the previous column rule, and raster size covers every drawn cell", () => {
    const none = Object.fromEntries(Object.keys(options().show).map((k) => [k, false])) as SummaryOptions["show"];
    const inner = SHARE_SIZES.story.width - 160;
    for (const [runs, cols] of [[1, 2], [2, 2], [3, 3], [4, 4], [5, 3], [9, 3], [10, 4]] as const) {
      const m = buildSummaryModel(rows(14).slice(0, runs), range, "story");
      const svg = render({ size: "story", show: { ...none, routes: true } }, {}, m);
      const side = Number(/<clipPath id="summary-clip-0"><rect x="[\d.]+" y="[\d.]+" width="([\d.]+)"/.exec(svg)![1]) + 12;
      expect(side).toBeCloseTo(inner / cols, 1);
      expect(separateCellPx("story", runs)).toBe(inner / cols);
    }
  });

  test("the raster cell side follows the column rule: 24 maps are 4 wide, 3 maps are 2 wide", () => {
    expect(separateCellPx("story", 24)).toBe(230);
    expect(separateCellPx("story", 3)).toBe(920 / 3);
    expect(separateCellPx("story", 2)).toBe(460);
  });

  test("changing the size re-picks: 30 distinct routes give 24, 20 and 16 maps", () => {
    const many = rows(30);
    for (const [size, cells] of [["story", 24], ["portrait", 20], ["square", 16]] as const) {
      const m = buildSummaryModel(many, range, size);
      expect(m.separateRoutes).toHaveLength(cells);
      expect(count(render({ size }, {}, m), "data-summary-route=")).toBe(cells);
    }
  });

  test("overlay draws every route over one map, and nothing without it", () => {
    const svg = render({ routeLayout: "overlay" });
    expect(count(svg, "data-summary-route=")).toBe(model.overlay!.routes.length);
    expect(count(svg, "<image ")).toBe(1);
    expect(count(svg, 'data-summary="attribution"')).toBe(1);
    const without = render({ routeLayout: "overlay" }, { maps: { separate: new Map(), overlay: null } });
    expect(count(without, "data-summary-route=")).toBe(0);
    expect(has(without, "attribution")).toBe(false);
  });

  test("the grid shrinks its cells to the height left, so the rest of the card keeps its scale", () => {
    const many = rows(30);
    const none = Object.fromEntries(Object.keys(options().show).map((k) => [k, false])) as SummaryOptions["show"];
    for (const [size, cells] of [["story", 24], ["portrait", 20], ["square", 16]] as const) {
      const m = buildSummaryModel(many, range, size);
      const svg = render({ size, show: { ...none, routes: true, brand: true } }, {}, m);
      expect(svg).toContain('data-fit="1"');
      expect(svg).not.toContain("transform=\"translate(");
      const boxes = [...svg.matchAll(/<clipPath id="summary-clip-\d+"><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((b) => b.slice(1).map(Number) as [number, number, number, number]);
      expect(boxes).toHaveLength(cells);
      const side = boxes[0]![2] + 12;
      expect(side).toBeLessThanOrEqual(separateCellPx(size, cells));
      expect(side).toBeGreaterThanOrEqual(120);
      const { width, height } = SHARE_SIZES[size];
      for (const [x, y, w, h] of boxes) {
        expect(x - 6).toBeGreaterThanOrEqual(80);
        expect(x + w + 6).toBeLessThanOrEqual(width - 80);
        expect(y + h + 6 + 50).toBeLessThanOrEqual(height - 140);
      }
    }
  });

  test("when even the smallest cell does not fit, cells stop at the minimum and the card is fit-scaled", () => {
    const many = rows(30);
    const m = buildSummaryModel(many, range, "story");
    const svg = render({ size: "story" }, {}, m);
    expect(Number(/data-fit="([\d.]+)"/.exec(svg)![1])).toBeLessThan(1);
    expect(Number(/<clipPath id="summary-clip-0"><rect x="[\d.]+" y="[\d.]+" width="([\d.]+)"/.exec(svg)![1]) + 12).toBe(120);
  });

  test("a full square card with 14 routes shrinks to stay above the Brand Mark", () => {
    const svg = render({ size: "square" });
    const fit = Number(/data-fit="([\d.]+)"/.exec(svg)![1]);
    const bottom = Number(/data-bottom="([\d.]+)"/.exec(svg)![1]);
    expect(fit).toBeLessThan(1);
    expect(bottom).toBeLessThanOrEqual(SHARE_SIZES.square.height - 140);
    expect(svg).toContain("transform=\"translate(");
  });

  test("the finished animation frame is the still card", () => {
    expect(render({}, { progress: 1 })).toBe(render());
    expect(render({}, { progress: .5 })).not.toBe(render());
    expect(render({}, { progress: 0 })).not.toContain("data-summary=\"distance\"");
  });

  test("background modes", () => {
    const theme = render();
    const photo = render({ background: "photo" });
    const transparent = render({ background: "transparent", style: "minimal" });
    expect(theme).toContain('<rect width="1080" height="1920"');
    expect(photo).not.toContain('<rect width="1080" height="1920" fill=');
    expect(transparent).not.toContain("<rect width=");
    expect(render({ background: "transparent", style: "minimal" }, { opaque: true })).toContain('<rect width="1080" height="1920" fill=');
  });

  test("every style, a light and a dark theme, every size is well-formed", () => {
    for (const style of ["paper", "glass", "minimal"] as const) for (const themeId of ["garage-blue", "dracula"] as const) for (const size of ["story", "portrait", "square"] as const) {
      for (const progress of [undefined, .4]) {
        const svg = render({ style, themeId, size }, { progress });
        expect(balanced(svg)).toBe(true);
        expect(svg).toContain(`width="${SHARE_SIZES[size].width}"`);
      }
    }
  });

  test("Run Type bars and dots wear the colour key's layer tone, not the raw key", () => {
    for (const themeId of ["garage-blue", "dracula"] as const) {
      const svg = render({ themeId });
      expect(svg).not.toContain('fill="sage"');
      expect(svg).toContain(`fill="${runTypeTones("sage")[COLOR_THEMES[themeId].tone].layer}"`);
    }
  });
});
