import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options } from "./fixtures";
import type { ShareInput } from "./model";
import type { ShareMetric } from "./metrics";
import { SHARE_SIZES, type ShareSize } from "./options";
import { renderShareSvg } from "./svg";
import type { RunSeriesPoint } from "../runs-types";

const point = (elapsedSeconds: number, distanceMeters: number): RunSeriesPoint => ({ elapsedSeconds, distanceMeters, paceSecondsPerKm: null, heartRateBpm: null, powerWatts: null, cadenceStepsPerMinute: null, altitudeMeters: 100 });
const withSplits: ShareInput = {
  ...baseInput,
  summary: { ...baseInput.summary, distanceMeters: 10240, timerTimeSeconds: 3735 },
  series: [Array.from({ length: 21 }, (_, i) => point(i * 186, i * 512))],
};
const withRoute = <T extends ShareInput>(input: T): T => ({ ...input, routeShape: { points: [[0, .1], [.4, 0], [1, .6], [.7, 1], [.2, .8]] } });
const secondaryChoices: ShareMetric[] = ["pace", "heartRate", "elevationGain"];
const sizes = Object.keys(SHARE_SIZES) as ShareSize[];

interface Run { x: number; y: number; size: number; text: string; width: number }
function runs(svg: string): Run[] {
  return [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*font-size="([\d.]+)" font-weight="(\d+)"( font-style="italic")? text-anchor="(\w+)"[^>]*>([^<]*)<\/text>/g)].map((m) => {
    const size = Number(m[3]);
    const text = m[7]!.replace(/&amp;/g, "&");
    const width = ctx.measure(text, { weight: Number(m[4]) as 500 | 700, italic: m[5] !== undefined, size });
    const x = Number(m[1]);
    return { x: m[6] === "end" ? x - width : m[6] === "middle" ? x - width / 2 : x, y: Number(m[2]), size, text, width };
  });
}

function expectInside(svg: string, width: number, height: number) {
  const found = runs(svg);
  expect(found.length).toBeGreaterThan(5);
  for (const run of found) {
    expect(run.x).toBeGreaterThanOrEqual(0);
    expect(run.x + run.width).toBeLessThanOrEqual(width);
    expect(run.y - run.size).toBeGreaterThanOrEqual(0);
    expect(run.y).toBeLessThanOrEqual(height);
  }
}

describe("Paper style", () => {
  for (const size of sizes) {
    const { width, height } = SHARE_SIZES[size];
    test(`${size}: every text stays inside the canvas for all route, secondary and splits combinations`, () => {
      for (const route of [false, true]) for (const count of [0, 1, 2, 3]) for (const splits of [false, true]) {
        const secondary = [0, 1, 2].map((i) => (i < count ? secondaryChoices[i]! : null)) as [ShareMetric | null, ShareMetric | null, ShareMetric | null];
        const input = withRoute(withSplits);
        const svg = renderShareSvg(input, options({ style: "paper", size, secondary, showRoute: route, showSplits: splits }), ctx);
        expect(svg).toContain(`width="${width}" height="${height}"`);
        expect(svg.includes("data-share-route")).toBe(route);
        expect(runs(svg).some((run) => run.text === "10 KM" || run.text.endsWith(" KM"))).toBe(splits);
        expectInside(svg, width, height);
      }
    });

    test(`${size}: a 40-character title, missing values still fit`, () => {
      const missing: ShareInput = { ...withRoute(withSplits), summary: { ...withSplits.summary, distanceMeters: null, averageHeartRateBpm: null } };
      const svg = renderShareSvg(missing, options({ style: "paper", size, title: "W".repeat(40) }), ctx);
      expect(runs(svg).some((run) => run.text === "—")).toBe(true);
      expectInside(svg, width, height);
    });
  }

  test("the title is drawn upper-case and the date appears beside it", () => {
    const texts = runs(renderShareSvg(baseInput, options({ style: "paper", title: "Sunday long" }), ctx)).map((run) => run.text);
    expect(texts).toContain("SUNDAY LONG");
    expect(texts).toContain("02 DEC 2026");
  });
});
