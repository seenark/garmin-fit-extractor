import { expect, test } from "bun:test";
import { baseInput, ctx, options, texts } from "./fixtures";
import { buildShareCardModel, type ShareInput } from "./model";
import { renderShareSvg } from "./svg";

const series = Array.from({ length: 61 }, (_, i) => ({
  elapsedSeconds: i * 60, distanceMeters: i * 171, paceSecondsPerKm: 351, heartRateBpm: 150,
  powerWatts: 231, cadenceStepsPerMinute: 172, altitudeMeters: 10,
}));
const run: ShareInput = {
  ...baseInput, series: [series], routeShape: { points: [[0, 0], [1, .3], [.6, 1], [0, .7]] },
  summary: { ...baseInput.summary, distanceMeters: 10_260, timerTimeSeconds: 3600 },
};
const trail = options({ style: "trail", hero: ["distance", "timer"] });
const values = buildShareCardModel(run, trail).hero.map((metric) => metric.value);

test("the last Share Video frame is the still Share Card", () => {
  for (const style of ["trail", "bento"] as const) {
    const chosen = { ...trail, style };
    expect(renderShareSvg(run, chosen, { ...ctx, progress: 1 })).toBe(renderShareSvg(run, chosen, ctx));
    expect(renderShareSvg(run, chosen, { ...ctx, progress: .5 })).not.toBe(renderShareSvg(run, chosen, ctx));
  }
});

test("numbers count up from zero in their own format and splits appear with the line", () => {
  const first = renderShareSvg(run, trail, { ...ctx, progress: 0 });
  const shown = texts(first).map((t) => t.text);
  expect(values).toEqual(["10.26", "1:00:00"]);
  expect(shown).toContain("0.00");
  expect(shown).toContain("0:00:00");
  const final = texts(renderShareSvg(run, trail, ctx)).map((t) => t.text);
  const splitTimes = buildShareCardModel(run, trail).splits!.map((split) => split.time);
  expect(splitTimes.length).toBeGreaterThan(1);
  for (const time of splitTimes) {
    expect(final).toContain(time);
    expect(shown).not.toContain(time);
  }
  const middle = texts(renderShareSvg(run, trail, { ...ctx, progress: .5 })).map((t) => t.text);
  expect(splitTimes.filter((time) => middle.includes(time)).length).toBeGreaterThan(0);
  expect(middle).not.toContain(splitTimes[splitTimes.length - 1]);
});
