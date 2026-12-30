import { describe, expect, test } from "bun:test";
import { EMBLEM_KINDS, emblemKind, isRaceRunType, SHOE_TINTS, shoeTint, type EmblemKind } from "./emblem";
import raceExamples from "./race-run-type-examples.json";

describe("emblemKind", () => {
  test("maps the default Run Types", () => {
    const names: [string, EmblemKind][] = [["Easy", "easy"], ["Recovery", "recovery"], ["Long Run", "long"], ["Tempo", "tempo"], ["Interval", "interval"], ["Hill", "hill"], ["Race", "race"]];
    for (const [runType, expected] of names) expect(emblemKind({ workoutKind: "Run", runType })).toBe(expected);
  });

  test("matches case-insensitively, with whitespace and Thai names", () => {
    expect(emblemKind({ runType: "  EASY " })).toBe("easy");
    expect(emblemKind({ runType: "วิ่งยาว" })).toBe("long");
    expect(emblemKind({ runType: "เทมโป" })).toBe("tempo");
    expect(emblemKind({ runType: "อินเทอร์วัล" })).toBe("interval");
  });

  test("the first rule wins on a compound name", () => {
    expect(emblemKind({ runType: "Long Easy Run" })).toBe("long");
    expect(emblemKind({ runType: "Hill repeats" })).toBe("hill");
  });

  test("unknown and missing Run Types get the neutral run emblem", () => {
    expect(emblemKind({ runType: "Parkrun social" })).toBe("run");
    expect(emblemKind({ runType: "" })).toBe("run");
    expect(emblemKind({ runType: "   " })).toBe("run");
    expect(emblemKind({ runType: null })).toBe("run");
    expect(emblemKind({})).toBe("run");
    expect(emblemKind({ workoutKind: "Run" })).toBe("run");
  });

  test("Strength and Rest decide the emblem whatever the Run Type says", () => {
    expect(emblemKind({ workoutKind: "Strength" })).toBe("strength");
    expect(emblemKind({ workoutKind: "Rest", runType: "Easy" })).toBe("rest");
  });

  test("a Field-test Threshold test wears the LT emblem", () => {
    expect(emblemKind({ workoutKind: "Run", ltTest: true, runType: "Tempo" })).toBe("lt");
    expect(emblemKind({ runType: "LT test" })).toBe("lt");
    expect(emblemKind({ runType: "Salt flats" })).toBe("run");
  });

  test("a Planned Workout title decides only when the Run Type names no known kind", () => {
    expect(emblemKind({ workoutKind: "Run", runType: null, title: "30-min Time Trial (LT test)" })).toBe("lt");
    expect(emblemKind({ workoutKind: "Run", runType: "Custom", title: "Long run 75 นาที" })).toBe("long");
    expect(emblemKind({ workoutKind: "Run", runType: "Easy", title: "Long run 75 นาที" })).toBe("easy");
    expect(emblemKind({ workoutKind: "Run", title: "วิ่งตอนเช้า" })).toBe("run");
  });

  test("every result is a drawable kind", () => {
    for (const runType of ["Easy", "x", null, "LT"]) expect(EMBLEM_KINDS).toContain(emblemKind({ runType }));
  });
});

describe("shoeTint", () => {
  test("is stable for an id and always in range", () => {
    for (const id of ["a", "shoe-1", "0b9d5a4e-1c6f-4f4e-8d57-3f2a9d0e7c11", ""]) {
      expect(shoeTint(id)).toBe(shoeTint(id));
      expect(shoeTint(id)).toBeGreaterThanOrEqual(0);
      expect(shoeTint(id)).toBeLessThan(SHOE_TINTS);
    }
  });
  test("spreads different shoes over several tints", () => {
    const tints = new Set(Array.from({ length: 40 }, (_, i) => shoeTint(`shoe-${i}`)));
    expect(tints.size).toBeGreaterThan(3);
  });
});

describe("isRaceRunType", () => {
  test("matches English and Thai race names, any case", () => {
    for (const name of ["Race", " RACE ", "แข่ง 10K", "Half Marathon Race"]) expect(isRaceRunType(name)).toBe(true);
  });

  test("other Run Types are not races", () => {
    for (const name of ["Easy", "Long Run", "", "วิ่งยาว"]) expect(isRaceRunType(name)).toBe(false);
  });
});

// The API holds its own copy of the Race rule to the same list.
describe("race rule shared with the API", () => {
  test("agrees with every example", () => {
    expect(raceExamples.map(({ name }) => ({ name, race: isRaceRunType(name) }))).toEqual(raceExamples);
  });
});
