import { expect, test } from "bun:test";
import { DEFAULT_WRAP_OPTIONS, parseWrapOptions } from "./options";
import { WRAP_OPTIONS_KEY } from "./storage";
import { SHARE_OPTIONS_KEY } from "../share-card/storage";
import { SUMMARY_OPTIONS_KEY } from "../summary-card/storage";

test("garbage input gives the defaults, with only the routes slide off", () => {
  for (const value of [null, undefined, "x", 7, [], {}, { show: 3 }]) expect(parseWrapOptions(value)).toEqual(DEFAULT_WRAP_OPTIONS);
  expect(Object.entries(DEFAULT_WRAP_OPTIONS.show).filter(([, on]) => !on).map(([id]) => id)).toEqual(["routes"]);
});

test("each invalid field falls back alone and valid ones are kept", () => {
  const parsed = parseWrapOptions({ show: { monthly: false, longest: "no", routes: true }, brand: false, style: "bogus", themeId: "nope", size: "square" });
  expect(parsed.show.monthly).toBe(false);
  expect(parsed.show.longest).toBe(true);
  expect(parsed.show.routes).toBe(true);
  expect(parsed.brand).toBe(false);
  expect(parsed.style).toBe("paper");
  expect(parsed.themeId).toBe(DEFAULT_WRAP_OPTIONS.themeId);
  expect(parsed.size).toBe("square");
});

test("the cover and the summary cannot be turned off by stored options", () => {
  const parsed = parseWrapOptions({ show: { cover: false, summary: false } });
  expect(parsed.show.cover).toBe(true);
  expect(parsed.show.summary).toBe(true);
});

test("the storage key is its own", () => {
  expect(new Set([WRAP_OPTIONS_KEY, SUMMARY_OPTIONS_KEY, SHARE_OPTIONS_KEY]).size).toBe(3);
});

test("the route layout is kept when valid and falls back alone otherwise", () => {
  expect(parseWrapOptions({ routeLayout: "overlay" }).routeLayout).toBe("overlay");
  expect(parseWrapOptions({ routeLayout: "grid", brand: false })).toMatchObject({ routeLayout: "separate", brand: false });
});
