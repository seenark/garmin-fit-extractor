import { expect, test } from "bun:test";
import { DEFAULT_SHARE_OPTIONS, optionsInForce, parseShareOptions, type ShareOptions } from "./options";

test("garbage input gives the defaults", () => {
  for (const value of [null, undefined, "x", 7, [], {}]) expect(parseShareOptions(value)).toEqual(DEFAULT_SHARE_OPTIONS);
});

test("each invalid field falls back alone and valid fields are kept", () => {
  const parsed = parseShareOptions({
    style: "glass", theme: "nope", size: "square", title: "x".repeat(41), hero: ["pace", "timer"],
    secondary: ["pace", "bogus", null], showSplits: "yes", showRoute: false, showBrandMark: false,
    background: "photo", cropX: 2, cropY: .25, unknown: true,
  });
  expect(parsed).toEqual({ ...DEFAULT_SHARE_OPTIONS, size: "square", hero: ["pace", "timer"], showRoute: false, showBrandMark: false, background: "photo", cropY: .25 });
});

test("title is trimmed, blank means default, and the limit counts graphemes", () => {
  expect(parseShareOptions({ title: "  Long run  " }).title).toBe("Long run");
  expect(parseShareOptions({ title: "   " }).title).toBeNull();
  expect(parseShareOptions({ title: "👨‍👩‍👧".repeat(40) }).title).not.toBeNull();
  expect(parseShareOptions({ title: "👨‍👩‍👧".repeat(41) }).title).toBeNull();
});

test("each Flyover choice falls back alone", () => {
  expect(parseShareOptions({ flyoverOpening: "province", flyoverDetail: "satellite" })).toEqual({ ...DEFAULT_SHARE_OPTIONS, flyoverOpening: "province" });
  expect(parseShareOptions({ flyoverOpening: "city", flyoverDetail: "route" })).toEqual({ ...DEFAULT_SHARE_OPTIONS, flyoverDetail: "route" });
});

test("Flyover ignores what does not apply to it and leaves the runner's choices alone", () => {
  const chosen: ShareOptions = { ...DEFAULT_SHARE_OPTIONS, style: "flyover", background: "photo", cropX: .2, showSplits: true, showRoute: false, mapContext: true, routeBackdrop: .5 };
  const before = { ...chosen };
  expect(optionsInForce(chosen)).toMatchObject({ background: "theme", cropX: .5, showSplits: false, showRoute: true, mapContext: false, routeBackdrop: 0 });
  expect(chosen).toEqual(before);
  const other: ShareOptions = { ...chosen, style: "glass" };
  expect(optionsInForce(other)).toEqual(other);
});
