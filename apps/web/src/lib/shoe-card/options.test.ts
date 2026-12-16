import { expect, test } from "bun:test";
import { SHARE_OPTIONS_KEY } from "../share-card/storage";
import { DEFAULT_SHOE_CARD_OPTIONS, SHOE_CARD_OPTIONS_KEY, parseShoeCardOptions } from "./options";

test("garbage input gives the defaults, all items shown", () => {
  for (const value of [null, undefined, "x", 7, [], {}, { show: 3 }]) expect(parseShoeCardOptions(value)).toEqual(DEFAULT_SHOE_CARD_OPTIONS);
  expect(Object.values(DEFAULT_SHOE_CARD_OPTIONS.show).every(Boolean)).toBe(true);
});

test("each invalid field falls back alone and valid ones are kept", () => {
  const parsed = parseShoeCardOptions({ show: { pace: false, longest: "no", dates: false }, style: "bogus", themeId: "nope", size: "square", background: 5 });
  expect(parsed.show.pace).toBe(false);
  expect(parsed.show.dates).toBe(false);
  expect(parsed.show.longest).toBe(true);
  expect(parsed.style).toBe("paper");
  expect(parsed.themeId).toBe(DEFAULT_SHOE_CARD_OPTIONS.themeId);
  expect(parsed.size).toBe("square");
  expect(parsed.background).toBe(DEFAULT_SHOE_CARD_OPTIONS.background);
});

test("the storage key differs from the Share Card key", () => {
  expect(SHOE_CARD_OPTIONS_KEY).not.toBe(SHARE_OPTIONS_KEY);
});
