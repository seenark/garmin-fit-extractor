import { describe, expect, test } from "bun:test";
import { COLOR_KEYS, NEUTRAL_COLOR, NEUTRAL_PATTERN, PATTERN_KEYS, PATTERNS, RUN_TYPE_COLORS, runTypePattern, runTypeStyleVars, runTypeTones } from "./run-type-style";

const HEX = /^#[0-9a-f]{6}$/;

describe("run type style table", () => {
  test("every colour key has tile, layer and ink in both themes", () => {
    expect(Object.keys(RUN_TYPE_COLORS).sort()).toEqual([...COLOR_KEYS].sort());
    for (const key of COLOR_KEYS) {
      for (const theme of ["light", "dark"] as const) {
        const tone = RUN_TYPE_COLORS[key][theme];
        expect([tone.tile, tone.layer, tone.ink].every(v => HEX.test(v))).toBe(true);
      }
      expect(RUN_TYPE_COLORS[key].light.tile).not.toBe(RUN_TYPE_COLORS[key].dark.tile);
    }
  });

  test("every pattern key has a label and cut shapes", () => {
    expect(Object.keys(PATTERNS).sort()).toEqual([...PATTERN_KEYS].sort());
    for (const key of PATTERN_KEYS) {
      expect(PATTERNS[key].label.length).toBeGreaterThan(0);
      expect(PATTERNS[key].shapes.length).toBeGreaterThan(0);
    }
  });

  test("unknown, inherited and missing keys fall back to neutral", () => {
    for (const key of ["nope", "", null, undefined, "toString", "constructor"]) {
      expect(runTypeTones(key)).toBe(NEUTRAL_COLOR);
      expect(runTypePattern(key)).toBe(NEUTRAL_PATTERN);
    }
    expect(runTypeStyleVars("nope")["--rt-tile-light" as keyof ReturnType<typeof runTypeStyleVars>]).toBe(NEUTRAL_COLOR.light.tile);
  });

  test("known keys resolve to themselves", () => {
    expect(runTypeTones("clay")).toBe(RUN_TYPE_COLORS.clay);
    expect(runTypePattern("track")).toBe("track");
  });
});
