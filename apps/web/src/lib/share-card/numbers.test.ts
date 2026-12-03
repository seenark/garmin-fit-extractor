import { expect, test } from "bun:test";
import { baseInput, ctx, options, texts } from "./fixtures";
import { SHARE_SIZES, type ShareSize, type ShareStyleId } from "./options";
import { SHARE_STYLE_NAMES } from "./styles";
import { renderShareSvg } from "./svg";

const GLYPH_STYLES: ShareStyleId[] = ["matrix", "scoreboard"];
const route = { points: [[0, .4], [.5, .5], [1, .6]] as [number, number][] };
const input = { ...baseInput, routeShape: route, summary: { ...baseInput.summary, timerTimeSeconds: 36_015 } };

test("numbers shrink to fit and are never cut with an ellipsis, in every style and size", () => {
  for (const style of Object.keys(SHARE_STYLE_NAMES) as ShareStyleId[]) {
    for (const size of Object.keys(SHARE_SIZES) as ShareSize[]) {
      const svg = renderShareSvg(input, options({ style, size, hero: ["timer", "timer"] }), ctx);
      const drawn = texts(svg).map((run) => run.text);
      expect(drawn.filter((text) => text.includes("…"))).toEqual([]);
      // A run that starts the time must carry all of it; glyph styles draw it from dots or per-character tiles.
      expect(drawn.filter((text) => text.includes("10:00") && !text.includes("10:00:15"))).toEqual([]);
      if (!GLYPH_STYLES.includes(style)) expect(drawn.some((text) => text.includes("10:00:15"))).toBe(true);
    }
  }
});
