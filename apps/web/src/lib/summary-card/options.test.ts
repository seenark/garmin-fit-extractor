import { expect, test } from "bun:test";
import { DEFAULT_SUMMARY_OPTIONS, parseSummaryOptions } from "./options";
import { SUMMARY_OPTIONS_KEY } from "./storage";
import { SHARE_OPTIONS_KEY } from "../share-card/storage";

test("garbage input gives the defaults, all items shown", () => {
  for (const value of [null, undefined, "x", 7, [], {}, { show: 3 }]) expect(parseSummaryOptions(value)).toEqual(DEFAULT_SUMMARY_OPTIONS);
  expect(Object.values(DEFAULT_SUMMARY_OPTIONS.show).every(Boolean)).toBe(true);
});

test("each invalid field falls back alone and valid ones are kept", () => {
  const parsed = parseSummaryOptions({ show: { pace: false, chart: "no" }, routeLayout: "overlay", style: "bogus", themeId: "nope", size: "square", background: 5 });
  expect(parsed.show.pace).toBe(false);
  expect(parsed.show.chart).toBe(true);
  expect(parsed.routeLayout).toBe("overlay");
  expect(parsed.style).toBe("paper");
  expect(parsed.themeId).toBe(DEFAULT_SUMMARY_OPTIONS.themeId);
  expect(parsed.size).toBe("square");
  expect(parsed.background).toBe(DEFAULT_SUMMARY_OPTIONS.background);
});

test("the storage key differs from the Share Card key", () => {
  expect(SUMMARY_OPTIONS_KEY).not.toBe(SHARE_OPTIONS_KEY);
});

test("crop is kept in range and falls back alone", () => {
  expect(parseSummaryOptions({ cropX: .2, cropY: .9 })).toMatchObject({ cropX: .2, cropY: .9 });
  expect(parseSummaryOptions({ cropX: 3, cropY: "x" })).toMatchObject({ cropX: DEFAULT_SUMMARY_OPTIONS.cropX, cropY: DEFAULT_SUMMARY_OPTIONS.cropY });
});
