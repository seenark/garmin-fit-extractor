import { describe, expect, test } from "bun:test";
import type { MapContextImage } from "../share-card/map-context";
import { MAP_UNIT_EXTENT } from "../share-card/map-context";
import { SHARE_SIZES } from "../share-card/options";
import { SUMMARY_ITEMS, buildSummaryModel, type SummaryItem, type SummaryModel } from "./model";
import { DEFAULT_SUMMARY_OPTIONS, type SummaryOptions } from "./options";
import { renderSummarySvg, type SummaryMaps, type SummaryRenderContext } from "./render";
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
    mapFrame: { status: "available" as const, frame, tilesUrl: "/tiles.pmtiles" },
  }));
}

const image: MapContextImage = { href: "data:image/png;base64,AAAA", unit: { ...MAP_UNIT_EXTENT } };
const mapsFor = (model: SummaryModel, ids = model.separateRoutes.map((r) => r.id)): SummaryMaps => ({
  separate: new Map(ids.map((id) => [id, image])),
  overlay: image,
});
const noMaps: SummaryMaps = { separate: new Map(), overlay: null };

const model = buildSummaryModel(rows(14), range);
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
    const bare = buildSummaryModel(rows(3).map((r) => ({ ...r, timerTimeSeconds: null, elevationGainMeters: null })), range);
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
    expect(model.separateRoutes.length).toBe(12);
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

  test("a full square card with 12 routes shrinks to stay above the Brand Mark", () => {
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
