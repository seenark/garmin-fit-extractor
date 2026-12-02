import { expect, test } from "bun:test";
import { DEFAULT_SHARE_OPTIONS, parseShareOptions } from "./options";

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
