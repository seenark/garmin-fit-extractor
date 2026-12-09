import { expect, test } from "bun:test";
import { createRunsStore, groupByMonth, monthLabel, processingOffsets } from "./runs-list";
import type { RunPage, RunSummary } from "./runs-types";

const run = (id: string, startTime: string | null, status: RunSummary["processing"]["status"] = "ready"): RunSummary => ({
  id, startTime, endTime: null, revisionId: null, sourceUnavailable: false,
  summary: { distanceMeters: null, timerTimeSeconds: null, elapsedTimeSeconds: null, movingTimeSeconds: null, averageSpeedMps: null, averagePaceSecondsPerKm: null, averageHeartRateBpm: null, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status, stale: false, updateFailed: false, errorCode: null },
});
const page = (offset: number, total: number, ...items: RunSummary[]): RunPage => ({ items, total, limit: 50, offset });

test("a month is labelled in Thai with the Buddhist-era year", () => {
  expect(monthLabel(2026, 11)).toBe("ธันวาคม 2569");
  expect(monthLabel(2026, 0)).toBe("มกราคม 2569");
});

test("runs are grouped by consecutive local month and keep their order", () => {
  const groups = groupByMonth([run("a", "2026-12-20T12:00:00"), run("b", "2026-12-02T12:00:00"), run("c", "2026-11-30T12:00:00"), run("d", null)]);
  expect(groups.map(group => [group.label, group.items.map(item => item.id)])).toEqual([
    ["ธันวาคม 2569", ["a", "b"]], ["พฤศจิกายน 2569", ["c"]], ["ไม่ทราบวันที่", ["d"]],
  ]);
});

test("a fresh first page keeps the loaded tail while the head still matches", () => {
  const store = createRunsStore();
  store.adopt("desc", page(0, 3, run("a", null), run("b", null)));
  store.append("desc", page(2, 3, run("c", null)));
  store.refresh("desc", page(0, 3, run("a", null, "processing"), run("b", null)));
  const list = store.get("desc")!;
  expect(list.items.map(item => item.id)).toEqual(["a", "b", "c"]);
  expect(list.items[0]!.processing.status).toBe("processing");
});

test("a run added at the top resets the list to the fresh page", () => {
  const store = createRunsStore();
  store.adopt("desc", page(0, 3, run("a", null), run("b", null)));
  store.append("desc", page(2, 3, run("c", null)));
  store.refresh("desc", page(0, 4, run("z", null), run("a", null)));
  expect(store.get("desc")!.items.map(item => item.id)).toEqual(["z", "a"]);
});

test("adopting the same loader page twice does not undo a later append", () => {
  const store = createRunsStore();
  const first = page(0, 3, run("a", null), run("b", null));
  store.adopt("desc", first);
  store.append("desc", page(2, 3, run("c", null)));
  expect(store.adopt("desc", first).items).toHaveLength(3);
});

test("a stale page that no longer lines up with the list is dropped", () => {
  const store = createRunsStore();
  store.adopt("desc", page(0, 2, run("a", null), run("b", null)));
  store.append("desc", page(5, 2, run("x", null)));
  store.patch("desc", page(0, 9, run("a", null)));
  expect(store.get("desc")!.items.map(item => item.id)).toEqual(["a", "b"]);
});

test("pages holding a run in progress are the ones to re-read", () => {
  const items = Array.from({ length: 120 }, (_, index) => run(String(index), null, index === 60 || index === 61 ? "processing" : "ready"));
  expect(processingOffsets(items)).toEqual([50]);
});
