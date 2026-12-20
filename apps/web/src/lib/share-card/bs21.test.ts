import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options } from "./fixtures";
import { buildShareCardModel, type ShareInput } from "./model";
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
const full: ShareInput = { ...withSplits, routeShape: { points: [[0, .1], [.4, 0], [1, .6], [.7, 1], [.2, .8]] } };
const secondaryChoices: ShareMetric[] = ["pace", "heartRate", "elevationGain"];
const sizes = Object.keys(SHARE_SIZES) as ShareSize[];
const bs21 = (patch = {}) => options({ style: "bs21", ...patch });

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

const panels = (svg: string) => (svg.match(/fill-opacity="\.85"/g) ?? []).length;
const pad = (n: number) => String(n).padStart(2, "0");
const clock = (date: Date) => `${date.getHours()}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;

describe("BS21 style", () => {
  for (const size of sizes) {
    const { width, height } = SHARE_SIZES[size];
    test(`${size}: every text stays inside the canvas for all route, secondary and splits combinations`, () => {
      for (const route of [false, true]) for (const count of [0, 1, 2, 3]) for (const splits of [false, true]) {
        const secondary = [0, 1, 2].map((i) => (i < count ? secondaryChoices[i]! : null)) as [ShareMetric | null, ShareMetric | null, ShareMetric | null];
        const svg = renderShareSvg(full, bs21({ size, secondary, showRoute: route, showSplits: splits }), ctx);
        expect(svg).toContain(`width="${width}" height="${height}"`);
        expect(svg.includes("data-share-route")).toBe(route);
        expect(runs(svg).some((run) => run.text === "Split")).toBe(splits);
        expectInside(svg, width, height);
      }
    });

    test(`${size}: a 40-character title, a missing hero value and no start time still fit`, () => {
      const missing: ShareInput = { ...full, startTime: null, summary: { ...full.summary, distanceMeters: null, timerTimeSeconds: null } };
      const svg = renderShareSvg(missing, bs21({ size, title: "W".repeat(40), hero: ["timer", "pace"] }), ctx);
      expect(runs(svg).some((run) => run.text === "—")).toBe(true);
      expectInside(svg, width, height);
    });
  }

  test("Start and Finish Time of Day show the local clock times of start and start plus elapsed time", () => {
    const start = new Date(baseInput.startTime!);
    const finish = new Date(start.getTime() + baseInput.summary.elapsedTimeSeconds! * 1000);
    const texts = runs(renderShareSvg(baseInput, bs21(), ctx)).map((run) => run.text);
    expect(texts).toContain(clock(start));
    expect(texts).toContain(clock(finish));
    expect(texts).toContain("Start Time of Day");
    expect(texts).toContain("Finish Time of Day");
    expect(texts).toContain("E-SLIP");
  });

  test("without a startTime neither Time of Day panel is drawn", () => {
    const texts = runs(renderShareSvg({ ...baseInput, startTime: null }, bs21(), ctx)).map((run) => run.text);
    expect(texts).not.toContain("Start Time of Day");
    expect(texts).not.toContain("Finish Time of Day");
    expect(texts).not.toContain("E-SLIP");
  });

  test("a hidden secondary slot draws no panel", () => {
    const count = (secondary: [ShareMetric | null, ShareMetric | null, ShareMetric | null]) => panels(renderShareSvg(baseInput, bs21({ secondary }), ctx));
    const three = count(["pace", "heartRate", "elevationGain"]);
    expect(count(["pace", null, "heartRate"])).toBe(three - 1);
    expect(count([null, null, null])).toBe(three - 3);
  });

  test("the distance is drawn once, in the header, and the other hero metric gets a panel", () => {
    const texts = runs(renderShareSvg(baseInput, bs21({ hero: ["distance", "timer"] }), ctx)).map((run) => run.text);
    expect(texts.filter((text) => text === "10")).toHaveLength(1);
    expect(texts.filter((text) => text === "TIME")).toHaveLength(1);
  });

  test("the title is upper-case and the card carries no account fields", () => {
    const svg = renderShareSvg(full, bs21({ title: "Sunday long" }), ctx);
    expect(runs(svg).map((run) => run.text)).toContain("SUNDAY LONG");
    expect(svg).not.toContain("@");
  });

  test("Share Video at progress 1 is the still card, and a partial frame differs", () => {
    const still = renderShareSvg(full, bs21(), ctx);
    expect(renderShareSvg(full, bs21(), { ...ctx, progress: 1 })).toBe(still);
    expect(renderShareSvg(full, bs21(), { ...ctx, progress: .5 })).not.toBe(still);
  });
});

describe("Time of Day in the model", () => {
  const model = (input: ShareInput) => buildShareCardModel(input, bs21()).timeOfDay;

  test("finish is start plus elapsed time, as H:MM:SS in the local time zone", () => {
    const start = new Date(baseInput.startTime!);
    const tod = model(baseInput)!;
    expect(tod.start).toBe(clock(start));
    expect(tod.finish).toBe(clock(new Date(start.getTime() + 3700_000)));
    const seconds = (value: string) => value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
    expect((seconds(tod.finish) - seconds(tod.start) + 86400) % 86400).toBe(3700);
  });

  test("timer time stands in when the activity has no elapsed time", () => {
    const tod = model({ ...baseInput, summary: { ...baseInput.summary, elapsedTimeSeconds: null, timerTimeSeconds: 600 } })!;
    expect(tod.finish).toBe(clock(new Date(new Date(baseInput.startTime!).getTime() + 600_000)));
  });

  test("it is null without a valid startTime or without any duration", () => {
    expect(model({ ...baseInput, startTime: null })).toBeNull();
    expect(model({ ...baseInput, startTime: "not a date" })).toBeNull();
    expect(model({ ...baseInput, summary: { ...baseInput.summary, elapsedTimeSeconds: null, timerTimeSeconds: null } })).toBeNull();
  });
});
