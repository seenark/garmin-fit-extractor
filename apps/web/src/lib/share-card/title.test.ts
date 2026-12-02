import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options, texts } from "./fixtures";
import { parseShareOptions, SHARE_TITLE_MAX_GRAPHEMES } from "./options";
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
