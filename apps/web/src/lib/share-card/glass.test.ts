import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options } from "./fixtures";
import { buildShareCardModel } from "./model";
import { DEFAULT_SHARE_OPTIONS, SHARE_SIZES, type ShareSize } from "./options";
import { glass } from "./styles/glass";

const route: [number, number][] = [[0, .25], [.5, 0], [1, .5], [.8, 1]];
const splits = ["2 KM", "4 KM", "6 KM", "10.24 KM"].map((label) => ({ label, time: "1:02:15" }));
const metrics = ["pace", "heartRate", "elevationGain"] as const;

/** Every drawn text run's horizontal extent and baseline, honouring text-anchor. */
function boxes(svg: string) {
  return [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*font-size="([\d.]+)"[^>]*text-anchor="(\w+)"[^>]*>([^<]*)<\/text>/g)].map(([, x, y, size, anchor, text]) => {
    const width = ctx.measure(text!, { weight: 700, italic: true, size: Number(size) });
    const left = anchor === "middle" ? Number(x) - width / 2 : anchor === "end" ? Number(x) - width : Number(x);
    return { text: text!, left, right: left + width, top: Number(y) - Number(size), bottom: Number(y) };
  });
}

describe("Glass share style", () => {
  test("is the default Share Style", () => {
    expect(DEFAULT_SHARE_OPTIONS.style).toBe("glass");
  });

  test("every text run sits inside the canvas for all sizes, route, secondary counts and splits, with the longest values", () => {
    const longInput = { ...baseInput, summary: { ...baseInput.summary, timerTimeSeconds: 36135, distanceMeters: 100240 } };
    for (const size of Object.keys(SHARE_SIZES) as ShareSize[]) {
      for (const showRoute of [true, false]) {
        for (const count of [0, 1, 2, 3]) {
          for (const withSplits of [false, true]) {
            const secondary = [0, 1, 2].map((slot) => (slot < count ? metrics[slot]! : null)) as [typeof metrics[number] | null, typeof metrics[number] | null, typeof metrics[number] | null];
            const model = buildShareCardModel({ ...longInput, routeShape: { points: route } }, options({ style: "glass", size, showRoute, secondary, title: "W".repeat(40) }));
            model.splits = withSplits ? splits : null;
            const { width, height } = SHARE_SIZES[size];
            const found = boxes(glass.render(model, ctx));
            expect(found.length).toBeGreaterThan(0);
            for (const box of found) {
              const where = `${size} route=${showRoute} secondary=${count} splits=${withSplits} "${box.text}"`;
              expect({ where, ok: box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height }).toEqual({ where, ok: true });
            }
          }
        }
      }
    }
  });
});
