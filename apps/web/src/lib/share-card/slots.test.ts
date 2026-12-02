import { describe, expect, test } from "bun:test";
import { baseInput, ctx, options, texts } from "./fixtures";
import { hasMetricValue, metricView } from "./metrics";
import { renderShareSvg } from "./svg";
import { elevationGain } from "../run-detail";
import { formatNumber } from "../formatters";

const labels = (patch = {}) => texts(renderShareSvg(baseInput, options(patch), ctx)).map((item) => item.text);

describe("metric slots", () => {
  test("a run without power: power in a secondary slot disappears from the image", () => {
    expect(hasMetricValue("power", baseInput)).toBe(false);
    const drawn = labels({ secondary: ["power", "heartRate", null] });
    expect(drawn).not.toContain("AVG POWER");
    expect(drawn).toContain("AVG HR");
  });

  test("power in a hero slot shows a dash and no unit", () => {
    const drawn = labels({ hero: ["power", "timer"] });
    const at = drawn.indexOf("AVG POWER");
    expect(drawn.slice(at, at + 3)).toEqual(["AVG POWER", "—", "TIME"]);
    expect(drawn).not.toContain("W");
  });

  test("elevation gain and cadence use the detail page formatters", () => {
    expect(metricView("elevationGain", baseInput).value).toBe(formatNumber(Math.round(elevationGain(baseInput.series)!)));
    expect(metricView("cadence", baseInput).value).toBe(formatNumber(Math.round(baseInput.summary.averageCadenceStepsPerMinute!)));
  });

  test("hiding all three secondary slots draws no secondary row", () => {
    const drawn = labels({ secondary: [null, null, null] });
    for (const label of ["AVG PACE", "AVG HR", "ELEV GAIN"]) expect(drawn).not.toContain(label);
    expect(drawn).toContain("DISTANCE");
  });
});
