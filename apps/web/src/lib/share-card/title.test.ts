import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options, texts } from "./fixtures";
import { pinShareInput } from "./model";
import { parseShareOptions, SHARE_SIZES, SHARE_TITLE_MAX_GRAPHEMES, type ShareSize, type ShareStyleId } from "./options";
import { SHARE_STYLE_NAMES } from "./styles";
import { renderShareSvg } from "./svg";
import { graphemes } from "./text";
import { clampTitle } from "./title";

const titleOf = (svg: string) => texts(svg)[0]!;
const INNER = 1080 - 2 * 96;
const thai = (count: number) => Array.from({ length: count }, (_, i) => ["ก", "ข้", "ค์", "ง"][i % 4]).join("");

describe("share title", () => {
  test("defaults to the matched workout title, else RUN", () => {
    const matched = { ...baseInput, matchedWorkout: { title: "Tempo", kind: "Run" } } as typeof baseInput;
    expect(titleOf(renderShareSvg(matched, options(), ctx)).text).toBe("TEMPO");
    expect(titleOf(renderShareSvg(baseInput, options(), ctx)).text).toBe("RUN");
  });

  test("a Race Name beats the workout title, and a typed title beats both", () => {
    const detail = { ...baseInput, view: null, matchedWorkout: { title: "Tempo", kind: "Run" }, raceName: { name: "Bangsaen", source: "event" } };
    const named = pinShareInput(detail as never);
    expect(titleOf(renderShareSvg(named, options(), ctx)).text).toBe("BANGSAEN");
    expect(titleOf(renderShareSvg(named, options({ title: "Sunday" }), ctx)).text).toBe("SUNDAY");
  });

  test("a linked event names the card while distance, time and pace stay the watch's", () => {
    const summary = { ...baseInput.summary, distanceMeters: 20_870, timerTimeSeconds: 6300, averagePaceSecondsPerKm: 302 };
    const detail = { ...baseInput, summary, view: null, matchedWorkout: null, raceName: { name: "Bangsaen", source: "event" }, raceEvent: { id: "race-event", distanceMeters: 21_100, link: "confirmed" } };
    const drawn = texts(renderShareSvg(pinShareInput(detail as never), options(), ctx)).map((run) => run.text);
    expect(drawn).toEqual(expect.arrayContaining(["BANGSAEN", "20.87", "1:45:00", "5:02"]));
    expect(drawn.join(" ")).not.toContain("21.1");
  });

  test("a typed Thai title is drawn", () => {
    expect(titleOf(renderShareSvg(baseInput, options({ title: "วิ่งเช้าวันอาทิตย์" }), ctx)).text).toBe("วิ่งเช้าวันอาทิตย์");
  });

  test("a 40-grapheme Thai title shrinks, truncates with an ellipsis, and fits the column", () => {
    const title = thai(40);
    expect(graphemes(title).length).toBe(40);
    const drawn = titleOf(renderShareSvg(baseInput, options({ title }), ctx));
    expect(drawn.text.endsWith("…")).toBe(true);
    expect(drawn.size).toBeLessThan(132);
    expect(ctx.measure(drawn.text, { weight: 700, italic: true, size: drawn.size })).toBeLessThanOrEqual(INNER);
  });

  test("more than 40 graphemes is rejected by parseShareOptions and clamped by the input", () => {
    const long = thai(SHARE_TITLE_MAX_GRAPHEMES + 1);
    expect(parseShareOptions({ title: long }).title).toBeNull();
    expect(parseShareOptions({ title: thai(40) }).title).toBe(thai(40));
    expect(graphemes(clampTitle(long)).length).toBe(40);
    expect(clampTitle(long)).toBe(thai(40));
  });
});

/** Where each drawn text run starts and ends on the canvas, through the transforms of its groups. Clipped runs cannot leave their box, so they are left out. */
function placedTexts(svg: string) {
  type Matrix = [number, number, number, number, number, number];
  const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
  const transform = (attributes: string, from: Matrix) => [...(/ transform="([^"]*)"/.exec(attributes)?.[1] ?? "").matchAll(/(\w+)\(([^)]*)\)/g)].reduce((matrix, [, kind, list]) => {
    const [a = 0, b, c] = list!.split(/[\s,]+/).map(Number);
    if (kind === "translate") return times(matrix, [1, 0, 0, 1, a, b ?? 0]);
    if (kind === "scale") return times(matrix, [a, 0, 0, b ?? a, 0, 0]);
    if (kind !== "rotate") throw new Error(`unread transform: ${kind}`);
    const cos = Math.cos(a * Math.PI / 180), sin = Math.sin(a * Math.PI / 180), x = b ?? 0, y = c ?? 0;
    return times(matrix, [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y]);
  }, from);
  const stack: { matrix: Matrix; clipped: boolean }[] = [{ matrix: [1, 0, 0, 1, 0, 0], clipped: false }];
  const runs: { text: string; ends: [number, number][] }[] = [];
  for (const [, closing, attributes, textAttributes, content] of svg.matchAll(/<(\/)?g\b([^>]*)>|<text\b([^>]*)>([^<]*)<\/text>/g)) {
    const top = stack.at(-1)!;
    if (closing) stack.pop();
    else if (attributes !== undefined) {
      if (!attributes.endsWith("/")) stack.push({ matrix: transform(attributes, top.matrix), clipped: top.clipped || attributes.includes("clip-path") });
    } else if (!top.clipped && !textAttributes!.includes("clip-path")) {
      const read = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(textAttributes!)?.[1];
      const size = Number(read("font-size")), x = Number(read("x")), y = Number(read("y"));
      const width = Number(read("textLength") ?? [...content!].length * (size * .5 + Number(read("letter-spacing") ?? 0)));
      const left = x - width * ({ middle: .5, end: 1 }[read("text-anchor") ?? ""] ?? 0);
      const [a, b, c, d, e, f] = transform(textAttributes!, top.matrix);
      runs.push({ text: content!, ends: [left, left + width].map((at): [number, number] => [a * at + c * y + e, b * at + d * y + f]) });
    }
  }
  return runs;
}

test("a 60-character Thai Race Name stays inside the frame in every style and size", () => {
  // Without spaces is the hardest to wrap; with them is how most names are written.
  const names = [thai(60), "วิ่งมินิมาราธอน การกุศล ".repeat(3)].map((name) => [...name].slice(0, 60).join(""));
  const run = { ...baseInput, routeShape: { points: [[0, 0], [1, .3], [.6, 1]] as [number, number][] } };
  const outside: string[] = [];
  let drawn = 0;
  for (const style of Object.keys(SHARE_STYLE_NAMES) as ShareStyleId[]) {
    for (const size of Object.keys(SHARE_SIZES) as ShareSize[]) {
      const { width, height } = SHARE_SIZES[size];
      // Only the runs the name changed are the title's.
      const plain = new Set(placedTexts(renderShareSvg(run, options({ style, size }), ctx)).map((text) => text.text));
      for (const raceName of names) {
        for (const text of placedTexts(renderShareSvg({ ...run, raceName }, options({ style, size }), ctx))) {
          if (plain.has(text.text)) continue;
          drawn += 1;
          if (text.ends.some(([x, y]) => x < -1 || x > width + 1 || y < 0 || y > height)) outside.push(`${style} ${size}: ${text.text}`);
        }
      }
    }
  }
  expect(drawn).toBeGreaterThan(Object.keys(SHARE_STYLE_NAMES).length);
  expect(outside).toEqual([]);
});
