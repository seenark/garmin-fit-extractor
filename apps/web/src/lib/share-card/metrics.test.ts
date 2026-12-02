import { expect, test } from "bun:test";
import { baseInput } from "./fixtures";
import { metricView, SHARE_METRIC_IDS, type MetricSource } from "./metrics";

const source = (summary: Partial<MetricSource["summary"]>, series: MetricSource["series"] = []): MetricSource => ({ summary: { ...baseInput.summary, ...summary }, series });

test("every metric reads from the pinned input and unknown values become a dash, never zero", () => {
  expect(SHARE_METRIC_IDS.map((metric) => metricView(metric, baseInput).value)).toEqual(["10", "1:01:01", "6:00", "148", "—", "17", "172"]);
  const empty = source({ distanceMeters: null, timerTimeSeconds: Number.NaN, averagePaceSecondsPerKm: -1, averageHeartRateBpm: null, averagePowerWatts: null, averageCadenceStepsPerMinute: null });
  expect(SHARE_METRIC_IDS.map((metric) => metricView(metric, empty).value)).toEqual(["—", "—", "—", "—", "—", "—", "—"]);
});

test("extreme finite quantities stay readable and a real zero stays zero", () => {
  expect(metricView("distance", source({ distanceMeters: 1e308 })).value).toBe("1E305");
  expect(metricView("power", source({ averagePowerWatts: 1e308 })).value).toBe("1E308");
  expect(metricView("heartRate", source({ averageHeartRateBpm: 0 })).value).toBe("0");
});
