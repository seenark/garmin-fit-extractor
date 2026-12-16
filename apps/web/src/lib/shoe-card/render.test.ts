import { describe, expect, test } from "bun:test";
import { buildShoeCardModel } from "./model";
import { runTypeTones } from "../run-type-style";
import { COLOR_THEMES } from "../share-card/themes";
import { DEFAULT_SHOE_CARD_OPTIONS, type ShoeCardOptions } from "./options";
import { renderShoeCardSvg } from "./render";
import { shoeDetail, shoeRun } from "./fixtures";

const measure = (text: string, font: { size: number }) => [...text].length * font.size * .5;
const easy = { id: "easy", name: "Easy", color: "sage", pattern: "solid" };
const runs = [shoeRun("2026-04-01", 5000, 330, easy), shoeRun("2026-04-08", 15_000, 320), shoeRun("2026-04-15", 12_000, 310, easy)];
const model = buildShoeCardModel(shoeDetail(runs));
const retired = buildShoeCardModel(shoeDetail(runs, { retired: true, retiredAt: "2026-06-01T12:00:00.000000Z" }));
const draw = (m = model, options: Partial<ShoeCardOptions> = {}, photoHref: string | null = null) =>
  renderShoeCardSvg(m, { ...DEFAULT_SHOE_CARD_OPTIONS, ...options }, { measure, photoHref });
const has = (svg: string, name: string) => svg.includes(`data-shoe="${name}"`);

describe("Shoe Card SVG", () => {
  test("shows every item by default and states the numbers", () => {
    const svg = draw();
    for (const name of ["photo", "name", "distance", "count", "pace", "dates", "longest", "runTypes", "brand"]) expect(has(svg, name)).toBe(true);
    expect(svg).toContain("คู่ซ้อม");
    expect(svg).toContain(">42<");
    expect(svg).toContain("ไม่ระบุ");
  });

  test("each item turns off alone", () => {
    for (const item of ["photo", "name", "distance", "count", "pace", "dates", "longest", "runTypes", "brand"] as const) {
      const svg = draw(model, { show: { ...DEFAULT_SHOE_CARD_OPTIONS.show, [item]: false } });
      expect(has(svg, item)).toBe(false);
      expect(has(svg, item === "name" ? "distance" : "name")).toBe(true);
    }
  });

  test("the retired badge shows for a Retired Shoe only, and can be turned off", () => {
    expect(has(draw(), "retired")).toBe(false);
    const svg = draw(retired);
    expect(has(svg, "retired")).toBe(true);
    expect(svg).toContain("ปลดระวาง");
    expect(has(draw(retired, { show: { ...DEFAULT_SHOE_CARD_OPTIONS.show, retired: false } }), "retired")).toBe(false);
  });

  test("a photo is drawn from the given data URL; without one the emblem stands in", () => {
    const withPhoto = draw(model, {}, "data:image/webp;base64,AAAA");
    expect(withPhoto).toContain('<image href="data:image/webp;base64,AAAA"');
    expect(draw()).not.toContain("<image");
  });

  test("every style and size gives a well-formed card that fits its frame", () => {
    for (const style of ["paper", "glass", "minimal"] as const) for (const size of ["story", "portrait", "square"] as const) {
      const svg = draw(retired, { style, size });
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
      const bottom = Number(/data-bottom="([\d.]+)"/.exec(svg)![1]);
      const height = Number(/height="(\d+)"/.exec(svg)![1]);
      expect(bottom).toBeLessThanOrEqual(height - 80);
    }
  });

  test("Run Type bars and dots wear the colour key's layer tone, not the raw key", () => {
    for (const themeId of ["garage-blue", "dracula"] as const) {
      const svg = draw(model, { themeId });
      expect(svg).not.toContain('fill="sage"');
      expect(svg).toContain(`fill="${runTypeTones("sage")[COLOR_THEMES[themeId].tone].layer}"`);
    }
  });
});
