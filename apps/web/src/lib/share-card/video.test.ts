import { expect, test } from "bun:test";
import { baseInput, ctx, loadedStyles, options, texts } from "./fixtures";
import { buildShareCardModel, type ShareInput } from "./model";
import { SHARE_SIZES, type ShareSize } from "./options";
import { renderShareSvg } from "./svg";
import { countUp } from "./video";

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

const sizes = Object.keys(SHARE_SIZES) as ShareSize[];
const shown = (svg: string) => texts(svg).map((t) => t.text);

test("the last Share Video frame is the still Share Card, in every style and size", () => {
  for (const { id } of loadedStyles) for (const size of sizes) {
    const chosen = { ...trail, style: id, size };
    const final = renderShareSvg(run, chosen, ctx);
    expect(renderShareSvg(run, chosen, { ...ctx, progress: 1 })).toBe(final);
    expect(renderShareSvg(run, chosen, { ...ctx, progress: .5 })).not.toBe(final);
    // The start frame never shows a final number: blocks are still entering or count from zero. Km marks such as "10.26 KM" are labels, not values.
    const start = shown(renderShareSvg(run, chosen, { ...ctx, progress: 0 }));
    expect(start).not.toContain(values[0]);
    expect(start.join(" ")).not.toContain(values[1]);
    const splits = buildShareCardModel(run, chosen).splits;
    if (!splits) continue;
    // A style that prints the last split time shows it only once the run is complete.
    const last = splits[splits.length - 1]!.time;
    if (!shown(final).includes(last)) continue;
    expect(shown(renderShareSvg(run, chosen, { ...ctx, progress: .5 }))).not.toContain(last);
  }
});

test("every style animates without a route shape", () => {
  const bare = { ...run, routeShape: null };
  for (const { id } of loadedStyles) for (const size of sizes) {
    const chosen = { ...trail, style: id, size };
    expect(renderShareSvg(bare, chosen, { ...ctx, progress: 1 })).toBe(renderShareSvg(bare, chosen, ctx));
    expect(renderShareSvg(bare, chosen, { ...ctx, progress: .5 })).not.toBe(renderShareSvg(bare, chosen, ctx));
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

test("countUp keeps each value's format", () => {
  expect(countUp("10.26", 0)).toBe("0.00");
  expect(countUp("10.26", .5)).toBe("5.13");
  expect(countUp("1:00:00", 0)).toBe("0:00:00");
  expect(countUp("1:00:00", .5)).toBe("0:30:00");
  expect(countUp("6:33", .5)).toBe("3:16");
  expect(countUp("1,234", .5)).toBe("617");
  expect(countUp("—", .5)).toBe("—");
  expect(countUp("10.26", 1)).toBe("10.26");
  expect(countUp("6:00", 1.5)).toBe("9:00");
  expect(countUp("100", 1.2)).toBe("120");
});

test("a partly drawn route shows a head marker; the still card shows none", () => {
  const bare = { ...run, routeShape: null };
  for (const { id } of loadedStyles) for (const size of sizes) {
    const chosen = { ...trail, style: id, size };
    const final = renderShareSvg(run, chosen, ctx);
    expect(final).not.toContain("data-route-head");
    // Layouts that leave the route out (it does not fit) have nothing to mark.
    if (final === renderShareSvg(bare, chosen, ctx)) continue;
    expect(renderShareSvg(run, chosen, { ...ctx, progress: .6 })).toContain("data-route-head");
  }
});

test("Map Context stays put while the route draws and the last frame is the still card", () => {
  const mapped = { ...run, mapImage: { href: "data:image/png;base64,AAAA", unit: { x0: -.75, y0: -.75, x1: 1.75, y1: 1.75 } } };
  const chosen = options({ style: "glass", mapContext: true });
  const final = renderShareSvg(mapped, chosen, ctx);
  const map = (svg: string) => /<g data-share-map="">[\s\S]*?<\/text><\/g>/.exec(svg)?.[0];
  expect(map(final)).toBeDefined();
  expect(renderShareSvg(mapped, chosen, { ...ctx, progress: 1 })).toBe(final);
  for (const progress of [.1, .3, .5, .9]) {
    const frame = renderShareSvg(mapped, chosen, { ...ctx, progress });
    expect(map(frame)).toBe(map(final));
    expect(frame).not.toBe(final);
  }
});
