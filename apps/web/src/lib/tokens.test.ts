import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../../../../tokens.css", import.meta.url), "utf8");

const OKLCH = /oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)/;

/** token -> [latte, mocha] oklch strings (a plain oklch token has both sides equal). */
function tokens(): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  for (const [, name, value] of css.matchAll(/(--color-[\w-]+):\s*([^;]+);/g)) {
    const pair = value.match(/^light-dark\(\s*(oklch\([^)]*\))\s*,\s*(oklch\([^)]*\))\s*\)$/);
    if (pair) out.set(name, [pair[1], pair[2]]);
    else if (OKLCH.test(value.trim())) out.set(name, [value.trim(), value.trim()]);
  }
  return out;
}

function luminance(oklch: string): number {
  const [, l, c, h] = oklch.match(OKLCH)!.map(Number);
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = l / 100;
  const [lp, mp, sp] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3);
  const rgb = [
    4.0767416621 * lp - 3.3077115913 * mp + 0.2309699292 * sp,
    -1.2684380046 * lp + 2.6097574011 * mp - 0.3413193965 * sp,
    -0.0041960863 * lp - 0.7034186147 * mp + 1.707614701 * sp,
  ].map((x) => Math.min(1, Math.max(0, x)));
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
  // Lap chart and calendar: selected lap/day, pill and done toggle.
  ["ink", "accent-soft"],
  ["ink-2", "accent-soft"],
  ["muted", "accent-soft"],
  ["success-soft", "success"],
  ["danger-ink", "danger-soft"],
];

describe("design token contrast (>= 4.5:1, Latte and Mocha)", () => {
  test("metric tokens exist", () => {
    for (const m of ["pace", "hr", "power", "cadence", "elevation"]) expect(all.has(`--color-${m}`)).toBe(true);
  });
  for (const [fg, bg] of pairs) {
    for (const [i, theme] of ["latte", "mocha"].entries()) {
      test(`${fg} on ${bg} (${theme})`, () => {
        expect(contrast(all.get(`--color-${fg}`)![i], all.get(`--color-${bg}`)![i])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
