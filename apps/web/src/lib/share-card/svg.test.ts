import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options, texts } from "./fixtures";
import { formatShareDate, pinShareInput } from "./model";
import { renderShareSvg } from "./svg";

const render = (patch = {}, input = baseInput) => renderShareSvg(input, options(patch), ctx);
const labels = (svg: string) => texts(svg).map((item) => item.text);

describe("Minimal share SVG", () => {
  test("defaults: title RUN, local date, two hero values, secondary row, Brand Mark", () => {
    const svg = render();
    expect(svg).toContain('width="1080" height="1920"');
    expect(labels(svg)).toEqual([
      "RUN", "02 DEC 2026",
      "DISTANCE", "10", "km", "TIME", "1:01:01",
      "AVG PACE", "6:00", "/km", "AVG HR", "148", "bpm", "ELEV GAIN", "17", "m",
      "Runner's Garage by น้ำเน่ารันคลับ",
    ]);
  });

  test("title comes from the matched workout unless the user typed one", () => {
    const matched = { ...baseInput, matchedWorkout: { title: "Easy Run", kind: "Run" } } as typeof baseInput;
    expect(labels(render({}, matched))[0]).toBe("EASY RUN");
    expect(labels(render({ title: "Sunday long" }, matched))[0]).toBe("SUNDAY LONG");
  });

  test("date is the local date even when UTC is a different day", () => {
    expect(formatShareDate("2026-12-02", "2026-12-01T23:30:00Z")).toBe("02 DEC 2026");
    expect(formatShareDate("2026-12-01", "2026-12-02T00:30:00Z")).toBe("01 DEC 2026");
  });

  test("without a local date the date is startTime in the browser time zone", () => {
    const start = new Date(2026, 11, 2, 0, 30);
    expect(formatShareDate(null, start.toISOString())).toBe("02 DEC 2026");
    expect(formatShareDate("not-a-date", start.toISOString())).toBe("02 DEC 2026");
    expect(formatShareDate(null, null)).toBeNull();
    expect(labels(render({}, { ...baseInput, localDate: null, startTime: null }))).not.toContain("02 DEC 2026");
  });

  test("a missing hero value shows a dash and no unit", () => {
    const svg = render({}, { ...baseInput, summary: { ...baseInput.summary, distanceMeters: null } });
    const drawn = labels(svg);
    expect(drawn.slice(2, 5)).toEqual(["DISTANCE", "—", "TIME"]);
    expect(drawn).not.toContain("km");
  });

  test("secondary values that are missing or hidden are removed", () => {
    const svg = render({ secondary: ["pace", null, "power"] });
    expect(labels(svg)).toContain("AVG PACE");
    expect(labels(svg)).not.toContain("AVG HR");
    expect(labels(svg)).not.toContain("AVG POWER");
    expect(labels(render({ secondary: [null, null, null] }))).not.toContain("AVG PACE");
  });

  test("Brand Mark draws the exact text and can be turned off", () => {
    expect(labels(render())).toContain("Runner's Garage by น้ำเน่ารันคลับ");
    expect(labels(render({ showBrandMark: false })).join("|")).not.toContain("Runner");
  });

  test("a wide title shrinks to 70% first, then truncates with an ellipsis", () => {
    const base = texts(render())[0]!.size;
    const medium = texts(render({ title: "SIXTEEN CHARS OK!" }))[0]!;
    expect(medium.text).toBe("SIXTEEN CHARS OK!");
    expect(medium.size).toBeLessThan(base);
    expect(medium.size).toBeGreaterThanOrEqual(base * .7 - 1);
    const long = texts(render({ title: "A VERY LONG TITLE THAT CANNOT POSSIBLY FIT" }))[0]!;
    expect(long.text.endsWith("…")).toBe(true);
    expect(long.size).toBeCloseTo(base * .7, 0);
    expect(long.text.length * long.size * .5).toBeLessThanOrEqual(888);
  });

  test("truncation never cuts between a Thai base letter and its marks", () => {
    const original = "วิ่งเช้าที่สวนสาธารณะใหญ่มากๆ".repeat(2);
    const title = texts(render({ title: original }))[0]!.text;
    expect(title.endsWith("…")).toBe(true);
    expect(original[title.length - 1]).not.toMatch(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/);
  });

  test("text is XML-escaped and never carries the file name", () => {
    const withPrivate = { ...baseInput, fileName: "PRIVATE.fit", email: "a@b.c" } as typeof baseInput;
    const svg = render({ title: "A<B & C" }, withPrivate);
    expect(svg).toContain("A&lt;B &amp; C");
    expect(svg).not.toContain("PRIVATE");
    expect(svg).not.toContain("a@b.c");
  });

  test("a transparent backdrop draws no background rect; a theme backdrop does", () => {
    expect(render({ background: "transparent" })).not.toContain("<rect");
    expect(render()).toContain("<rect");
  });
});

describe("pinned input", () => {
  test("is a frozen copy with only the fields the card needs", () => {
    const detail = { id: "x", revisionId: "revision-one", startTime: baseInput.startTime, localDate: baseInput.localDate, summary: { ...baseInput.summary }, view: { series: { lines: [[]] } }, routeShape: null, matchedWorkout: null, fileName: "PRIVATE.fit", processing: {} };
    const pinned = pinShareInput(detail as never);
    detail.summary.distanceMeters = 1;
    expect(pinned.summary.distanceMeters).toBe(10001);
    expect(Object.keys(pinned).sort()).toEqual(["localDate", "matchedWorkout", "raceName", "revisionId", "routeShape", "series", "startTime", "summary"]);
    expect(Object.isFrozen(pinned.summary)).toBe(true);
  });
});
