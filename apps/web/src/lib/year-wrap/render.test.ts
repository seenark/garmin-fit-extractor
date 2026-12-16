import { describe, expect, test } from "bun:test";
import { SHARE_SIZES } from "../share-card/options";
import { runTypeTones } from "../run-type-style";
import { COLOR_THEMES } from "../share-card/themes";
import type { SummaryRow } from "../summary-card/summary-api";
import { buildYearWrap } from "./model";
import { DEFAULT_WRAP_OPTIONS, type WrapOptions } from "./options";
import { renderWrapSvg } from "./render";

const measure = (text: string, font: { size: number }) => [...text].length * font.size * .5;
const easy = { id: "easy", name: "Easy", color: "sage", pattern: "solid" };
const rows: SummaryRow[] = Array.from({ length: 30 }, (_, i) => ({
  id: `r${i}`, localDate: `2025-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + i % 20).padStart(2, "0")}`, legacy: false,
  distanceMeters: 5000 + i * 300, timerTimeSeconds: 1500 + i * 90, elevationGainMeters: 20 + i,
  runType: i % 2 ? easy : null, shoes: [], routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
}));
const wrap = buildYearWrap({ year: 2025, rows, previousRows: [{ ...rows[0]!, localDate: "2024-05-05" }], today: "2026-03-01", size: "story", show: {} });
const options = (patch: Partial<WrapOptions> = {}): WrapOptions => ({ ...DEFAULT_WRAP_OPTIONS, show: { ...DEFAULT_WRAP_OPTIONS.show }, ...patch });
const draw = (index: number, patch: Partial<WrapOptions> = {}, progress?: number) =>
  renderWrapSvg(wrap.slides[index]!, options(patch), { measure, year: wrap.year, upToToday: wrap.upToToday, progress });

describe("Year Wrap render", () => {
  test("every slide draws at every size and style with the frame's dimensions", () => {
    for (const size of ["story", "portrait", "square"] as const) {
      for (const style of ["paper", "glass", "minimal"] as const) {
        for (const [i, slide] of wrap.slides.entries()) {
          const svg = draw(i, { size, style });
          const { width, height } = SHARE_SIZES[size];
          expect(svg).toContain(`width="${width}" height="${height}"`);
          expect(svg).toContain(`data-wrap-slide="${slide.id}"`);
        }
      }
    }
  });

  test("the totals slide shows the change against the previous year", () => {
    const totals = wrap.slides.findIndex((s) => s.id === "totals");
    expect(draw(totals)).toContain("เทียบปี 2024");
  });

  test("the Brand Mark follows its toggle", () => {
    expect(draw(0)).toContain('data-wrap="brand"');
    expect(draw(0, { brand: false })).not.toContain('data-wrap="brand"');
  });

  test("a finished frame equals the still, and an early frame draws less", () => {
    expect(draw(1, {}, 1)).toBe(draw(1));
    expect(draw(1, {}, 0)).not.toBe(draw(1));
  });

  test("the shoe slide shows the shoe's display name and its distance, and the emblem without a photo", () => {
    const shoeWrap = buildYearWrap({ year: 2025, rows: [{ ...rows[0]!, shoes: [{ id: "s1", distanceMeters: 12300 }] }], previousRows: null, today: "2026-03-01", size: "story", show: {}, shoes: [{ id: "s1", displayName: "Nike Pegasus", photoUrl: null }] });
    const slide = shoeWrap.slides.find((s) => s.id === "shoe")!;
    const svg = renderWrapSvg(slide, options(), { measure, year: 2025, upToToday: false });
    expect(svg).toContain("Nike Pegasus");
    expect(svg).toContain("12.3");
    expect(svg).not.toContain("<image");
    expect(renderWrapSvg(slide, options(), { measure, year: 2025, upToToday: false, shoePhotoHref: "data:image/jpeg;base64,AAAA" })).toContain("<image");
  });

  test("the routes slide draws only routes whose map is ready", () => {
    const frame = { north: 14, south: 13, west: 100, east: 101 };
    const drawable = rows.slice(0, 3).map((r, i) => ({ ...r, routeShape: { points: [[0, 0], [1, 1]] as [number, number][] }, mapFrame: { status: "available" as const, frame: { ...frame, west: 100 + 2 * i, east: 101 + 2 * i }, tilesUrl: "/t.pmtiles" } }));
    const routeWrap = buildYearWrap({ year: 2025, rows: drawable, previousRows: null, today: "2026-03-01", size: "story", show: { routes: true } });
    const slide = routeWrap.slides.find((s) => s.id === "routes")!;
    const image = { href: "data:image/png;base64,AAAA", unit: { x0: -.75, y0: -.75, x1: 1.75, y1: 1.75 } };
    const draw = (maps?: { separate: Map<string, typeof image>; overlay: null }) => renderWrapSvg(slide, options(), { measure, year: 2025, upToToday: false, maps });
    expect(draw()).not.toContain("data-summary-route=");
    const svg = draw({ separate: new Map([[drawable[1]!.id, image]]), overlay: null });
    expect(svg.match(/data-summary-route=/g)).toHaveLength(1);
    expect(svg).toContain(`data-summary-route="${drawable[1]!.id}"`);
  });

  test("the routes slide fills its grid inside the frame at every size without fit-scaling", () => {
    const frame = { north: 14, south: 13, west: 100, east: 101 };
    const image = { href: "data:image/png;base64,AAAA", unit: { x0: -.75, y0: -.75, x1: 1.75, y1: 1.75 } };
    const many = rows.map((r, i) => ({ ...r, routeShape: { points: [[0, 0], [1, 1]] as [number, number][] }, mapFrame: { status: "available" as const, frame: { ...frame, west: 100 + i, east: 101 + i }, tilesUrl: "/t.pmtiles" } }));
    for (const size of ["story", "portrait", "square"] as const) {
      const w = buildYearWrap({ year: 2025, rows: many, previousRows: null, today: "2026-03-01", size, show: { routes: true } });
      const slide = w.slides.find((s) => s.id === "routes")!;
      if (slide.id !== "routes") throw new Error("routes slide");
      const maps = { separate: new Map(slide.separateRoutes.map((r) => [r.id, image])), overlay: null };
      const svg = renderWrapSvg(slide, options({ size }), { measure, year: 2025, upToToday: false, maps });
      expect(svg).toContain('data-fit="1"');
      const bottoms = [...svg.matchAll(/<clipPath id="summary-clip-\d+"><rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g)].map((b) => Number(b[1]) + Number(b[2]) + 6);
      expect(bottoms).toHaveLength(slide.separateRoutes.length);
      expect(Math.max(...bottoms) + 50).toBeLessThanOrEqual(SHARE_SIZES[size].height - 140);
    }
  });

  test("no slide carries coordinates, times of day or account data", () => {
    for (const [i] of wrap.slides.entries()) expect(draw(i)).not.toMatch(/\d{1,2}:\d{2}:\d{2}Z|latitude|longitude|@/);
  });

  test("Run Type bars and dots wear the colour key's layer tone, not the raw key", () => {
    const at = wrap.slides.findIndex((s) => s.id === "runTypes");
    for (const themeId of ["garage-blue", "dracula"] as const) {
      const svg = draw(at, { themeId });
      expect(svg).not.toContain('fill="sage"');
      expect(svg).toContain(`fill="${runTypeTones("sage")[COLOR_THEMES[themeId].tone].layer}"`);
    }
  });
});
