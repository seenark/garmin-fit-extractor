import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../../../../tokens.css", import.meta.url), "utf8");

const LITERAL = String.raw`(?:#[0-9a-fA-F]{6}|oklch\([^)]*\))`;
const PAIR = new RegExp(`^light-dark\\(\\s*(${LITERAL})\\s*,\\s*(${LITERAL})\\s*\\)$`);
const SINGLE = new RegExp(`^${LITERAL}$`);

/** token -> [light, dark] colour literals (a plain literal token has both sides equal). */
function tokens(): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  for (const [, name, value] of css.matchAll(/(--color-[\w-]+):\s*([^;]+);/g)) {
    const pair = value.trim().match(PAIR);
    if (pair) out.set(name, [pair[1], pair[2]]);
    else if (SINGLE.test(value.trim())) out.set(name, [value.trim(), value.trim()]);
  }
  return out;
}

function linearRgb(color: string): number[] {
  if (color.startsWith("#")) {
    return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  }
  const [, l, c, h] = color.match(/oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)/)!.map(Number);
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = l / 100;
  const [lp, mp, sp] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3);
  return [
    4.0767416621 * lp - 3.3077115913 * mp + 0.2309699292 * sp,
    -1.2684380046 * lp + 2.6097574011 * mp - 0.3413193965 * sp,
    -0.0041960863 * lp - 0.7034186147 * mp + 1.707614701 * sp,
  ].map((x) => Math.min(1, Math.max(0, x)));
}

function luminance(color: string): number {
  const rgb = linearRgb(color);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const all = tokens();
const surfaces = ["paper", "paper-2", "paper-3", "surface", "surface-raised"];
const text = ["ink", "ink-2", "muted", "muted-2", "accent-strong", "admin-accent-strong", "pace", "hr", "power", "cadence", "elevation", "success", "danger"];
const pairs: [string, string][] = [
  ...text.flatMap((t) => surfaces.map((s): [string, string] => [t, s])),
  ["accent-ink", "accent"],
  ["accent-ink", "admin-accent"],
  ["ink", "admin-accent-soft"],
  ["admin-accent-strong", "admin-accent-soft"],
  ["code-ink", "code"],
  ["accent-strong", "accent-soft"],
  ["success", "success-soft"],
  ["muted", "surface"],
  // Lap chart and calendar: selected lap/day, pill and done toggle.
  ["ink", "accent-soft"],
  ["ink-2", "accent-soft"],
  ["muted", "accent-soft"],
  ["success-soft", "success"],
  ["danger-ink", "danger-soft"],
];

describe("design token contrast (>= 4.5:1, paper and charcoal)", () => {
  test("metric tokens exist", () => {
    for (const m of ["pace", "hr", "power", "cadence", "elevation"]) expect(all.has(`--color-${m}`)).toBe(true);
  });
  for (const [fg, bg] of pairs) {
    for (const [i, theme] of ["light", "dark"].entries()) {
      test(`${fg} on ${bg} (${theme})`, () => {
        expect(contrast(all.get(`--color-${fg}`)![i], all.get(`--color-${bg}`)![i])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("paper tokens", () => {
  test("page stock and raised stock match the approved palette", () => {
    expect(all.get("--color-paper")).toEqual(["#f4efe4", "#1e1c19"]);
    expect(all.get("--color-surface")).toEqual(["#fbf8f1", "#292620"]);
  });
  test("the admin accent keeps its own violet", () => {
    expect(all.get("--color-admin-accent")![0]).toContain("oklch(48% 0.2 303)");
  });
  test("no coloured offset shadow survives in the token file", () => {
    expect(css).not.toMatch(/--shadow-ink|--art-lav|--art-pink/);
  });
});
