import { describe, expect, test } from "bun:test";
import { GENERIC_FEEL, addDays, dayInfo, noteSteps, parseIntensity, todayIso, weekDays, weekStart, weekTitle } from "./calendar-model";
import type { PlanHrZones, PlannedWorkout } from "./plan-api";

// Device edges: Z1 starts at 120 and Z5 ends at 202. LTHR edges are the four borders between Z1..Z5.
const device: PlanHrZones = { source: "device", boundariesBpm: [120, 136, 151, 166, 181, 202] };
const lthr: PlanHrZones = { source: "lthr", boundariesBpm: [136, 144, 152, 160] };

describe("intensity", () => {
  test("Z2 becomes the bpm range of Z2 and an easy feel", () => {
    expect(parseIntensity("Z2", device)).toMatchObject({ label: "Z2", bpm: "136–150", feel: "เบา คุยเป็นประโยคได้" });
    expect(parseIntensity("z2", lthr)).toMatchObject({ bpm: "136–143" });
  });
  test("Z3–Z4 (en dash or hyphen) spans both zones", () => {
    for (const text of ["Z3–Z4", "Z3-Z4", "Z3 - Z4", "Z4-Z3"]) {
      expect(parseIntensity(text, device)).toMatchObject({ label: "Z3–Z4", bpm: "151–180", feel: "เริ่มหอบ พูดได้เป็นวลี ไปจนถึง หนัก พูดได้ทีละคำ" });
    }
  });
  test("LTHR zones have open ends at Z1 and Z5", () => {
    expect(parseIntensity("Z1", lthr)?.bpm).toBe("ไม่เกิน 135");
    expect(parseIntensity("Z5", lthr)?.bpm).toBe("160 ขึ้นไป");
  });
  test("no bpm when the runner has no edges or they do not reach that zone", () => {
    expect(parseIntensity("Z2", null)).toMatchObject({ bpm: null, feel: "เบา คุยเป็นประโยคได้" });
    expect(parseIntensity("Z2", { source: "unknown", boundariesBpm: null })?.bpm).toBeNull();
    expect(parseIntensity("Z5", { source: "user", boundariesBpm: [100, 120, 140, 160, 180] })?.bpm).toBeNull();
  });
  test("other text stays as written with a generic feel", () => {
    expect(parseIntensity("หนักแต่คุมได้", device)).toEqual({ label: "หนักแต่คุมได้", zones: null, bpm: null, feel: GENERIC_FEEL });
    expect(parseIntensity("Z6", device)?.zones).toBeNull();
    expect(parseIntensity("ช่วง Z2 ต่อเนื่อง", device)?.zones).toBeNull();
  });
  test("blank intensity is nothing", () => {
    expect(parseIntensity("  ", device)).toBeNull();
    expect(parseIntensity(null, device)).toBeNull();
  });
});

describe("notes", () => {
  test("one non-blank line is one step", () => {
    expect(noteSteps("วอร์มอัพ 10 นาที\n\n  วิ่ง 5 รอบ  \r\n \nคูลดาวน์")).toEqual(["วอร์มอัพ 10 นาที", "วิ่ง 5 รอบ", "คูลดาวน์"]);
    expect(noteSteps(null)).toEqual([]);
    expect(noteSteps("\n \n")).toEqual([]);
  });
});

describe("week dates", () => {
  test("weeks start on Monday", () => {
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    expect(weekStart("2026-12-02")).toBe("2026-11-30");
    expect(weekDays("2026-12-09")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
  });
  test("weeks cross month, year and leap-day edges", () => {
    expect(weekDays("2026-12-31")[0]).toBe("2026-12-28");
    expect(weekDays("2026-12-31")[6]).toBe("2027-01-03");
    expect(weekDays("2024-03-01")).toContain("2024-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-07", 7)).toBe("2026-12-14");
  });
  test("titles show one month or both", () => {
    expect(weekTitle("2026-12-07")).toBe("7–13 ธันวาคม 2569");
    expect(weekTitle("2026-11-30")).toBe("30 พ.ย. – 6 ธ.ค. 2569");
    expect(weekTitle("2026-12-28")).toBe("28 ธ.ค. – 3 ม.ค. 2570");
  });
  test("today is the viewer's local date", () => {
    expect(todayIso(new Date(2026, 11, 2, 23, 59))).toBe("2026-12-02");
    expect(todayIso(new Date(2026, 0, 5, 0, 1))).toBe("2026-01-05");
  });
});

describe("day markers", () => {
  const workout = (over: Partial<PlannedWorkout>): PlannedWorkout => ({
    id: "w", date: "2026-12-02", kind: "Run", slot: null, title: "x", purpose: null, targetDurationSeconds: null, targetDistanceMeters: null,
    intensity: null, notes: null, author: "User", completedManually: false, matchedRunActivityId: null, matchSource: "None", matchedActivity: null, ...over,
  });
  test("two slots sort morning first; markers go run, strength, rest; done follows the kind's rule", () => {
    const info = dayInfo([
      workout({ id: "evening", slot: "เย็น", kind: "Strength", completedManually: true }),
      workout({ id: "morning", slot: "เช้า", matchedRunActivityId: "a" }),
      workout({ id: "rest", kind: "Rest" }),
    ], []);
    expect(info.workouts.map(w => w.id)).toEqual(["morning", "rest", "evening"]);
    expect(info.marks.map(m => [m.kind, m.done])).toEqual([["Run", true], ["Strength", true], ["Rest", false]]);
    expect(info.allDone).toBe(true);
  });
  test("an unplanned run is a done run marker; a planned but unrun workout is not done", () => {
    const run = { id: "u", localDate: "2026-12-02", startTime: null, distanceMeters: 5000, timerTimeSeconds: 1800, matchedWorkoutId: null };
    expect(dayInfo([], [run]).marks).toEqual([{ key: "u", kind: "Run", done: true }]);
    expect(dayInfo([workout({})], [run]).allDone).toBe(false);
    expect(dayInfo([], []).allDone).toBe(false);
  });
});
