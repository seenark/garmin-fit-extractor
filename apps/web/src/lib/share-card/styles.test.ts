import { expect, test } from "bun:test";
import { baseInput, ctx, loadedStyles, options, texts } from "./fixtures";
import { buildShareCardModel, type ShareInput } from "./model";
import { SHARE_SIZES, type ShareBackground, type ShareOptions, type ShareSize, type ShareStyleId } from "./options";
import { SHARE_STYLE_GROUPS, SHARE_STYLE_NAMES } from "./styles";
import { renderShareSvg } from "./svg";

const styles = Object.keys(SHARE_STYLE_NAMES) as ShareStyleId[];
const sizes = Object.keys(SHARE_SIZES) as ShareSize[];
/** Build numerals from dots or one tile per character, so their values are not single text runs. */
const GLYPH_STYLES: ShareStyleId[] = ["matrix", "scoreboard"];

const series = Array.from({ length: 61 }, (_, i) => ({
  elapsedSeconds: i * 60, distanceMeters: i * 171, paceSecondsPerKm: 351, heartRateBpm: 150,
  powerWatts: 231, cadenceStepsPerMinute: 172, altitudeMeters: 10 + (i % 7),
}));
const full: ShareInput = {
  ...baseInput, series: [series], routeShape: { points: [[0, 0], [1, .3], [.6, 1], [0, .7]] },
  summary: { ...baseInput.summary, distanceMeters: 10_260, timerTimeSeconds: 3600, averagePowerWatts: 231 },
};
const bare: ShareInput = {
  ...baseInput, routeShape: null, localDate: null, startTime: null, series: [],
  summary: { ...baseInput.summary, averageHeartRateBpm: null, averageCadenceStepsPerMinute: null },
};

test("every style draws each metric the runner chose, at every size", () => {
  const chosen = { hero: ["pace", "heartRate"], secondary: ["power", "cadence", null] } satisfies Partial<ShareOptions>;
  const model = buildShareCardModel(full, options(chosen));
  const values = [...model.hero, ...model.secondary].map((metric) => metric.value);
  for (const style of styles.filter((id) => !GLYPH_STYLES.includes(id))) {
    for (const size of sizes) {
      const drawn = texts(renderShareSvg(full, options({ ...chosen, style, size }), ctx)).map((run) => run.text).join("\n");
      expect({ style, size, missing: values.filter((value) => !drawn.includes(value)) }).toEqual({ style, size, missing: [] });
    }
  }
});

test("every style renders a bare run on every size, backdrop and tone without broken values", () => {
  const backgrounds: ShareBackground[] = ["theme", "photo", "transparent"];
  for (const style of styles) {
    for (const size of sizes) {
      for (const background of backgrounds) {
        for (const theme of ["mono", "solarized-light"] as const) {
          const svg = renderShareSvg(bare, options({ style, size, background, theme, showBrandMark: false, secondary: [null, null, null] }), ctx);
          expect({ style, size, background, theme, broken: /NaN|undefined|Infinity/.test(svg) }).toEqual({ style, size, background, theme, broken: false });
        }
      }
    }
  }
});

test("every style sits in exactly one picker group", () => {
  const grouped = SHARE_STYLE_GROUPS.flatMap((group) => group.styles);
  expect([...grouped].sort()).toEqual([...styles].sort());
});

test("each loaded renderer carries the id and display name the strip shows before it loads", () => {
  expect(loadedStyles.map((style) => [style.id, style.name]).sort()).toEqual(Object.entries(SHARE_STYLE_NAMES).sort());
});
