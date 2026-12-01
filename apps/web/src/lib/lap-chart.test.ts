import { describe, expect, test } from "bun:test";
import { autoLapMeters, buildLapChart, compareText, MAX_HEIGHT_PERCENT, MIN_HEIGHT_PERCENT, paceDifference, triggerText } from "./lap-chart";
import type { RunLap } from "./runs-types";

const lap = (index: number, meters: number, pace: number | null, trigger: string | null = "distance"): RunLap => ({
  index, startTime: null, endTime: null, startElapsedSeconds: null, endElapsedSeconds: null, trigger,
  summary: { distanceMeters: meters, timerTimeSeconds: pace === null ? null : (meters / 1000) * pace, elapsedTimeSeconds: null, movingTimeSeconds: null, averageSpeedMps: null, averagePaceSecondsPerKm: pace, averageHeartRateBpm: 150, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
});

describe("buildLapChart", () => {
  test("a short fast stub does not set the scale, fastest, slowest or default", () => {
    const model = buildLapChart([lap(0, 1000, 330), lap(1, 1000, 300), lap(2, 1000, 360), lap(3, 97, 200, "session_end")]);
    expect(model.fastest).toBe(1);
    expect(model.slowest).toBe(2);
    expect(model.columns.map((c) => c.height).slice(0, 3)).toEqual([expect.closeTo(MIN_HEIGHT_PERCENT + 72 * (1 / 330 - 1 / 360) / (1 / 300 - 1 / 360), 6), MAX_HEIGHT_PERCENT, MIN_HEIGHT_PERCENT]);
    // The stub is still drawn, clamped into the range.
    expect(model.columns[3].height).toBe(MAX_HEIGHT_PERCENT);
    expect(model.columns[3].scaled).toBe(false);
  });

  test("when every lap is short, all laps count", () => {
    const model = buildLapChart([lap(0, 300, 330), lap(1, 200, 300), lap(2, 100, 360)]);
    expect(model.fastest).toBe(1);
    expect(model.slowest).toBe(2);
    expect(model.columns.map((c) => c.height)).toEqual([expect.any(Number), MAX_HEIGHT_PERCENT, MIN_HEIGHT_PERCENT]);
  });

  test("column width follows distance and never collapses to zero", () => {
    const model = buildLapChart([lap(0, 1000, 300), lap(1, 500, 300), lap(2, 0, null)]);
    expect(model.columns.map((c) => c.widthWeight)).toEqual([1000, 500, 1]);
    expect(model.totalMeters).toBe(1500);
  });

  test("average pace is weighted by distance and time", () => {
    const model = buildLapChart([lap(0, 1000, 300), lap(1, 3000, 400)]);
    expect(model.averagePace).toBeCloseTo(375, 6);
  });

  test("no laps and a single lap are safe", () => {
    const none = buildLapChart([]);
    expect(none.columns).toEqual([]);
    expect(none.averagePace).toBeNull();
    const one = buildLapChart([lap(0, 1000, 300)]);
    expect(one.fastest).toBe(0);
    expect(one.slowest).toBe(-1);
  });

  test("with no pace anywhere nothing is tagged fastest, but the first lap is the default pick", () => {
    const model = buildLapChart([lap(0, 1000, null), lap(1, 1000, null)]);
    expect(model.fastest).toBe(-1);
    expect(model.defaultPick).toBe(0);
  });

  test("a lap without pace is drawn low and never picked", () => {
    const model = buildLapChart([lap(0, 1000, null), lap(1, 1000, 300)]);
    expect(model.fastest).toBe(1);
    expect(model.columns[0].pace).toBeNull();
  });
});

describe("difference from average", () => {
  test("whole seconds per km, negative = faster", () => {
    expect(paceDifference(290, 300.4)).toBe(-10);
    expect(paceDifference(null, 300)).toBeNull();
    expect(compareText(290, 300)).toEqual({ text: "เร็วกว่าเฉลี่ย 10 วินาทีต่อกม.", tone: "fast" });
    expect(compareText(312, 300)).toEqual({ text: "ช้ากว่าเฉลี่ย 12 วินาทีต่อกม.", tone: "slow" });
    expect(compareText(300.2, 300).tone).toBe("same");
  });
});

describe("triggerText", () => {
  test("plain Thai for each trigger", () => {
    expect(triggerText("manual", null)).toBe("คุณกดปุ่ม Lap เอง");
    expect(triggerText("distance", null)).toBe("Lap อัตโนมัติทุก 1 กม.");
    expect(triggerText("distance", 1000)).toBe("Lap อัตโนมัติทุก 1 กม.");
    expect(triggerText("distance", 1609)).toBe("Lap อัตโนมัติทุก 1.61 กม.");
    expect(triggerText("session_end", null)).toBe("ช่วงสุดท้ายของการวิ่ง");
    expect(triggerText("unknown", null)).toBeNull();
  });
  test("auto lap distance is the most common distance-lap length", () => {
    const model = buildLapChart([lap(0, 1000, 300), lap(1, 1002, 300), lap(2, 400, 300, "manual"), lap(3, 998, 300)]);
    expect(autoLapMeters(model.columns)).toBe(1000);
    expect(autoLapMeters(buildLapChart([lap(0, 400, 300, "manual")]).columns)).toBeNull();
  });
});
