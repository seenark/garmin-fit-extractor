import { describe, expect, test } from "bun:test";
import type { RunSeriesPoint } from "../runs-types";
import { baseInput, ctx, options } from "./fixtures";
import type { ShareMetric } from "./metrics";
import { SHARE_SIZES, type ShareSize } from "./options";
import { COLOR_THEMES } from "./themes";
import { renderShareSvg } from "./svg";

const point = (elapsedSeconds: number, distanceMeters: number): RunSeriesPoint => ({ elapsedSeconds, distanceMeters, paceSecondsPerKm: null, heartRateBpm: null, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters: null });
const input = {
  ...baseInput,
  series: [[point(0, 0), point(900, 2500), point(1800, 5000), point(2700, 7500), point(3661, 10001)]],
  routeShape: { points: [[0, .25], [.5, 0], [1, .5], [.8, .75]] as [number, number][] },
};
const SECONDARY: ShareMetric[] = ["pace", "heartRate", "cadence"];

function runs(svg: string) {
  return [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*font-size="([\d.]+)"[^>]*font-weight="(\d+)"([^>]*)text-anchor="(\w+)"[^>]*>([^<]*)</g)]
    .map((m) => ({ x: Number(m[1]), y: Number(m[2]), size: Number(m[3]), weight: Number(m[4]) as 500 | 700, italic: m[5]!.includes("italic"), anchor: m[6], text: m[7]! }));
}

describe("HUD share style", () => {
  for (const size of Object.keys(SHARE_SIZES) as ShareSize[]) {
    const { width, height } = SHARE_SIZES[size];
    for (const showRoute of [true, false]) for (const count of [0, 1, 2, 3]) for (const showSplits of [true, false]) {
      test(`${size}, route ${showRoute}, ${count} secondary, splits ${showSplits}: every text stays inside the canvas`, () => {
        const secondary = [0, 1, 2].map((slot) => (slot < count ? SECONDARY[slot]! : null)) as [ShareMetric | null, ShareMetric | null, ShareMetric | null];
        const svg = renderShareSvg(input, options({ style: "hud", size, showRoute, showSplits, secondary, title: "W".repeat(40) }), ctx);
        expect(svg).toContain(`width="${width}" height="${height}"`);
        expect(svg.includes("data-share-route")).toBe(showRoute);
        const found = runs(svg);
        expect(found.length).toBeGreaterThan(6);
        for (const run of found) {
          const textWidth = ctx.measure(run.text.replace(/&amp;|&lt;|&gt;|&quot;/g, "x"), { weight: run.weight, italic: run.italic, size: run.size });
          const left = run.anchor === "middle" ? run.x - textWidth / 2 : run.x;
          expect(left).toBeGreaterThanOrEqual(0);
          expect(left + textWidth).toBeLessThanOrEqual(width);
          expect(run.y - run.size).toBeGreaterThanOrEqual(0);
          expect(run.y).toBeLessThanOrEqual(height);
        }
      });
    }
  }

  test("every Color Theme renders with theme tokens only and no NaN geometry", () => {
    for (const theme of Object.keys(COLOR_THEMES)) {
      const svg = renderShareSvg(input, options({ style: "hud", theme: theme as keyof typeof COLOR_THEMES }), ctx);
      expect(svg).not.toMatch(/NaN|Infinity/);
      expect(svg).toContain(COLOR_THEMES[theme as keyof typeof COLOR_THEMES].accent);
    }
  });

  test("a photo backdrop draws semi-transparent panels and no background", () => {
    const svg = renderShareSvg(input, options({ style: "hud", background: "photo" }), ctx);
    expect(svg).toContain('fill-opacity="0.72"');
    expect(svg).not.toContain(`<rect width="1080" height="1920"`);
  });
});
