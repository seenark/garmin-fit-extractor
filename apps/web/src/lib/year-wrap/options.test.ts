import { expect, test } from "bun:test";
import { DEFAULT_WRAP_OPTIONS, parseWrapOptions } from "./options";
import { WRAP_OPTIONS_KEY } from "./storage";
import { SHARE_OPTIONS_KEY } from "../share-card/storage";
import { SUMMARY_OPTIONS_KEY } from "../summary-card/storage";

test("garbage input gives the defaults, with every card on", () => {
  for (const value of [null, undefined, "x", 7, [], {}, { show: 3 }]) expect(parseWrapOptions(value)).toEqual(DEFAULT_WRAP_OPTIONS);
  expect(Object.entries(DEFAULT_WRAP_OPTIONS.show).filter(([, on]) => !on)).toEqual([]);
});

test("each invalid field falls back alone and valid ones are kept", () => {
  const parsed = parseWrapOptions({ show: { persona: false, rhythm: "no", routes: false }, brand: false, style: "bogus", themeId: "nope" });
  expect(parsed.show.persona).toBe(false);
  expect(parsed.show.rhythm).toBe(true);
  expect(parsed.show.routes).toBe(false);
  expect(parsed.brand).toBe(false);
  expect(parsed.style).toBe("paper");
  expect(parsed.themeId).toBe(DEFAULT_WRAP_OPTIONS.themeId);
});

test("a size stored by the old editor is dropped", () => {
  expect(parseWrapOptions({ size: "square", brand: false })).toEqual({ ...DEFAULT_WRAP_OPTIONS, brand: false });
  expect("size" in parseWrapOptions({ size: "square" })).toBe(false);
});

test("the opening and the summary cannot be turned off by stored options", () => {
  const parsed = parseWrapOptions({ show: { opening: false, summary: false } });
  expect(parsed.show.opening).toBe(true);
  expect(parsed.show.summary).toBe(true);
});

test("the storage key is its own", () => {
  expect(new Set([WRAP_OPTIONS_KEY, SUMMARY_OPTIONS_KEY, SHARE_OPTIONS_KEY]).size).toBe(3);
});

test("the route layout is kept when valid and falls back alone otherwise", () => {
  expect(parseWrapOptions({ routeLayout: "overlay" }).routeLayout).toBe("overlay");
  expect(parseWrapOptions({ routeLayout: "grid", brand: false })).toMatchObject({ routeLayout: "separate", brand: false });
});
