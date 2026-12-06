import { afterEach, describe, expect, test } from "bun:test";
import { baseInput, ctx, options } from "./fixtures";
import { DEFAULT_SHARE_OPTIONS, parseShareOptions, SHARE_SIZES, type ShareSize } from "./options";
import { loadShareOptions, saveShareOptions, SHARE_OPTIONS_KEY } from "./storage";
import { renderShareSvg } from "./svg";

const sizes = Object.keys(SHARE_SIZES) as ShareSize[];

function textRuns(svg: string) {
  return [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*font-size="([\d.]+)"/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), size: Number(m[3]) }));
}

describe("share sizes", () => {
  for (const size of sizes) {
    test(`${size}: declares its canvas and keeps every text inside it`, () => {
      const { width, height } = SHARE_SIZES[size];
      const svg = renderShareSvg(baseInput, options({ size }), ctx);
      expect(svg).toContain(`width="${width}" height="${height}"`);
      const runs = textRuns(svg);
      expect(runs.length).toBeGreaterThan(8);
      for (const run of runs) {
        expect(run.x).toBeGreaterThanOrEqual(0);
        expect(run.y).toBeLessThanOrEqual(height);
        expect(run.y - run.size).toBeGreaterThanOrEqual(0);
      }
    });
  }

  test("the full stack fits the square with the Brand Mark below it", () => {
    const runs = textRuns(renderShareSvg(baseInput, options({ size: "square" }), ctx));
    const brand = runs.at(-1)!;
    const lastBeforeBrand = runs.at(-2)!;
    expect(lastBeforeBrand.y).toBeLessThan(brand.y - brand.size);
  });
});

describe("stored options", () => {
  const store = new Map<string, string>();
  const original = (globalThis as { localStorage?: unknown }).localStorage;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  afterEach(() => store.clear());

  test("size and every other option round-trip, except the per-run title", () => {
    const chosen = options({ size: "square", theme: "garage-blue", showBrandMark: false, showSplits: false, showRoute: false, hero: ["pace", "timer"], secondary: ["power", null, "cadence"], cropX: .2, cropY: .8, title: "Sunday" });
    saveShareOptions(chosen);
    expect(loadShareOptions()).toEqual({ ...chosen, title: null });
  });

  test("v1 map levels 1..5 load as 0..1, and a v2 value of 1 stays the maximum", () => {
    store.set("runner-garage.share-options.v1", JSON.stringify({ style: "hud", mapContext: true, mapFade: 3, mapRoundness: 1 }));
    expect(loadShareOptions()).toMatchObject({ style: "hud", mapContext: true, mapFade: .5, mapRoundness: 0 });
    store.set(SHARE_OPTIONS_KEY, JSON.stringify({ mapFade: 1, mapRoundness: .3 }));
    expect(loadShareOptions()).toMatchObject({ mapFade: 1, mapRoundness: .3 });
  });

  test("garbage and old shapes fall back to defaults field by field", () => {
    expect(parseShareOptions("junk")).toEqual(DEFAULT_SHARE_OPTIONS);
    expect(parseShareOptions(null)).toEqual(DEFAULT_SHARE_OPTIONS);
    expect(parseShareOptions({ size: "huge", showBrandMark: "no", cropX: 7 })).toEqual(DEFAULT_SHARE_OPTIONS);
    expect(parseShareOptions({ size: "portrait", showBrandMark: "no" })).toEqual({ ...DEFAULT_SHARE_OPTIONS, size: "portrait" });
    store.set(SHARE_OPTIONS_KEY, "{not json");
    expect(loadShareOptions()).toEqual(DEFAULT_SHARE_OPTIONS);
    store.set(SHARE_OPTIONS_KEY, JSON.stringify({ style: "retired", size: "square" }));
    expect(loadShareOptions()).toEqual({ ...DEFAULT_SHARE_OPTIONS, size: "square" });
    (globalThis as { localStorage?: unknown }).localStorage = original;
  });
});
