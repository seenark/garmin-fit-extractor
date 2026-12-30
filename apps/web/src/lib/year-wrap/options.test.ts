import { expect, test } from "bun:test";
import { cleanArtText, cleanRaceName, DEFAULT_WRAP_OPTIONS, parseWrapOptions, type LinesOptions, type MonthsOptions, type PhotoClipOptions, type RacesOptions } from "./options";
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

test("options stored before Year Lines keep the story settings and get its defaults", () => {
  const parsed = parseWrapOptions({ themeId: "nord", style: "glass", brand: false });
  expect(parsed).toEqual({ ...DEFAULT_WRAP_OPTIONS, themeId: "nord", style: "glass", brand: false });
  expect(parsed.lines).toMatchObject({ seconds: 12, themeId: "sand" });
});

test("each invalid Year Months field falls back alone, apart from Year Lines", () => {
  const valid: MonthsOptions = { seconds: 20, themeId: "nord", elevation: false, globe: false };
  expect(parseWrapOptions({ months: valid })).toEqual({ ...DEFAULT_WRAP_OPTIONS, months: valid });
  expect(parseWrapOptions({ months: { ...valid, seconds: 7 } }).months).toEqual({ ...valid, seconds: 14 });
  expect(parseWrapOptions({ months: { ...valid, themeId: "nope" } }).months).toEqual({ ...valid, themeId: "sand" });
  expect(parseWrapOptions({ months: { ...valid, globe: "no" } }).months).toEqual({ ...valid, globe: true });
});

test("each invalid Year Lines field falls back alone", () => {
  const valid: LinesOptions = { seconds: 30, tagline: "", themeId: "nord", glow: false, month: false, elevation: false };
  expect(parseWrapOptions({ lines: valid })).toMatchObject({ lines: valid, themeId: DEFAULT_WRAP_OPTIONS.themeId });
  for (const seconds of [7, 31, 12.5, "12", NaN]) expect(parseWrapOptions({ lines: { ...valid, seconds } }).lines).toEqual({ ...valid, seconds: 12 });
  for (const tagline of ["ก".repeat(41), "two\nlines", 5]) expect(parseWrapOptions({ lines: { ...valid, tagline } }).lines).toEqual({ ...valid, tagline: DEFAULT_WRAP_OPTIONS.lines.tagline });
  expect(parseWrapOptions({ lines: { ...valid, themeId: "nope" } }).lines).toEqual({ ...valid, themeId: "sand" });
});

test("options stored before the photo clips keep every earlier setting and get their defaults", () => {
  const { lines, months } = parseWrapOptions({ lines: { seconds: 20, tagline: "x" }, months: { globe: false } });
  const { grid, cover, art, provinces } = DEFAULT_WRAP_OPTIONS;
  expect(parseWrapOptions({ style: "glass", lines, months })).toEqual({ ...DEFAULT_WRAP_OPTIONS, style: "glass", lines, months, grid, cover, art, provinces });
});

test("each invalid field of a photo clip falls back alone, and an empty text is kept", () => {
  for (const id of ["cover", "art"] as const) {
    const fallback = DEFAULT_WRAP_OPTIONS[id];
    const valid: PhotoClipOptions = { seconds: 20, themeId: "nord", text: "", background: "theme", cropX: 0, cropY: 1 };
    expect(parseWrapOptions({ [id]: valid })).toEqual({ ...DEFAULT_WRAP_OPTIONS, [id]: valid });
    for (const [key, bad] of [["seconds", 7], ["themeId", "nope"], ["text", "ก".repeat(41)], ["background", "transparent"], ["cropX", 1.1], ["cropY", NaN]] as const) {
      expect(parseWrapOptions({ [id]: { ...valid, [key]: bad } })[id]).toEqual({ ...valid, [key]: fallback[key] });
    }
  }
});

test("the words of Year Art keep four lines of 16 characters, never half a Thai cluster", () => {
  expect(cleanArtText("a\r\nb\nc\nd\ne")).toBe("a\nb\nc\nd");
  expect(cleanArtText(`${"กี่".repeat(17)}\n  two   words`)).toBe(`${"กี่".repeat(16)}\n two words`);
});

test("each invalid Year Races field falls back alone", () => {
  const valid: RacesOptions = { secondsPerRace: 3.5, detail: "route", themeId: "nord", time: false };
  expect(parseWrapOptions({ races: valid })).toEqual({ ...DEFAULT_WRAP_OPTIONS, races: valid });
  for (const secondsPerRace of [3, 10]) expect(parseWrapOptions({ races: { ...valid, secondsPerRace } }).races.secondsPerRace).toBe(secondsPerRace);
  for (const [key, bad] of [["secondsPerRace", 2.5], ["secondsPerRace", 10.5], ["secondsPerRace", 5.2], ["secondsPerRace", "5"], ["secondsPerRace", NaN], ["detail", "satellite"], ["themeId", "nope"], ["time", "no"]] as const) {
    expect(parseWrapOptions({ races: { ...valid, [key]: bad } }).races).toEqual({ ...valid, [key]: DEFAULT_WRAP_OPTIONS.races[key] });
  }
});

test("a Race Name keeps at most 60 code points, never half a Thai cluster or emoji", () => {
  expect(cleanRaceName("  Bangkok \n\t Marathon ")).toBe(" Bangkok Marathon ");
  expect(cleanRaceName("ก".repeat(61))).toBe("ก".repeat(60));
  // Three code points a cluster, so 20 fit exactly; one letter more in front leaves room for 19.
  expect(cleanRaceName("กี่".repeat(25))).toBe("กี่".repeat(20));
  expect(cleanRaceName(`a${"กี่".repeat(25)}`)).toBe(`a${"กี่".repeat(19)}`);
  expect(cleanRaceName("👨‍👩‍👧‍👦".repeat(10))).toBe("👨‍👩‍👧‍👦".repeat(8));
});
