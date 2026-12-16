import { expect, test } from "bun:test";
import { buildShoeCardModel, localDay } from "./model";
import { shoeDetail, shoeRun } from "./fixtures";

const easy = { id: "easy", name: "Easy", color: "sage", pattern: "solid" };
const long = { id: "long", name: "Long", color: "sky", pattern: "dots" };

test("total and run count come from the shoe; pace weighs by distance used", () => {
  const m = buildShoeCardModel(shoeDetail([shoeRun("2026-03-02", 3000, 360), shoeRun("2026-03-09", 30_000, 300)]));
  expect(m.totalDistanceMeters).toBe(43_000);
  expect(m.runCount).toBe(2);
  expect(Math.round(m.paceSecondsPerKm!)).toBe(305);
});

test("first and latest dates ignore runs without a date and the list order", () => {
  const m = buildShoeCardModel(shoeDetail([shoeRun("2026-05-01", 5000, 300), shoeRun(null, 5000, 300), shoeRun("2026-02-14", 5000, 300)]));
  expect([m.firstDate, m.latestDate]).toEqual(["2026-02-14", "2026-05-01"]);
  const none = buildShoeCardModel(shoeDetail([]));
  expect([none.firstDate, none.latestDate, none.longest, none.paceSecondsPerKm, none.runTypes]).toEqual([null, null, null, null, []]);
});

test("the longest run is the one with most distance used in this shoe, so a split run counts its share", () => {
  // The 42 km run was split: only 8 km of it was in this pair.
  const m = buildShoeCardModel(shoeDetail([shoeRun("2026-04-01", 8000, 330), shoeRun("2026-04-08", 15_000, 320), shoeRun("2026-04-15", 12_000, 310)]));
  expect(m.longest).toEqual({ date: "2026-04-08", distanceMeters: 15_000 });
});

test("distance per Run Type groups by type, labels no type as ไม่ระบุ and sorts by distance", () => {
  const m = buildShoeCardModel(shoeDetail([
    shoeRun("2026-04-01", 5000, 330, easy), shoeRun("2026-04-02", 6000, 330, easy),
    shoeRun("2026-04-03", 20_000, 330, long), shoeRun("2026-04-04", 3000, 330),
  ]));
  expect(m.runTypes).toEqual([
    { key: "long", name: "Long", color: "sky", distanceMeters: 20_000, count: 1 },
    { key: "easy", name: "Easy", color: "sage", distanceMeters: 11_000, count: 2 },
    { key: "", name: "ไม่ระบุ", color: null, distanceMeters: 3000, count: 1 },
  ]);
});

test("the retired badge data exists only for a Retired Shoe", () => {
  expect(buildShoeCardModel(shoeDetail([])).retired).toBe(false);
  expect(buildShoeCardModel(shoeDetail([], { retired: false, retiredAt: "2026-06-01T12:00:00.000000Z" })).retiredAt).toBeNull();
  const retired = buildShoeCardModel(shoeDetail([], { retired: true, retiredAt: "2026-06-01T12:00:00.000000Z" }));
  expect([retired.retired, retired.retiredAt]).toEqual([true, "2026-06-01"]);
});

test("a retirement timestamp becomes the browser's local calendar date", () => {
  const at = new Date(2026, 5, 1, 0, 30);
  expect(localDay(at.toISOString())).toBe("2026-06-01");
  expect(localDay("not a time")).toBeNull();
});
