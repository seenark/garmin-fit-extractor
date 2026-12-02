import { expect, test } from "bun:test";
import { parseShareOptions } from "./options";
import { COLOR_THEMES } from "./themes";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const themes = Object.values(COLOR_THEMES);

test("ships 16 themes with unique ids matching their keys", () => {
  expect(themes).toHaveLength(16);
  expect(new Set(themes.map((t) => t.id)).size).toBe(16);
  for (const [key, theme] of Object.entries(COLOR_THEMES)) expect<string>(theme.id).toBe(key);
});

test.each(themes.map((t) => [t.id, t] as const))("%s meets contrast rules", (_id, t) => {
  expect(contrast(t.ink, t.surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.ink, t.background)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.muted, t.background)).toBeGreaterThanOrEqual(3);
  expect(contrast(t.accent, t.background)).toBeGreaterThanOrEqual(3);
  expect(t.tone).toBe(luminance(t.background) > 0.179 ? "light" : "dark");
});

test("parseShareOptions accepts every theme id and rejects unknown ones", () => {
  for (const t of themes) expect(parseShareOptions({ theme: t.id }).theme).toBe(t.id);
  expect(parseShareOptions({ theme: "solarized-dark" }).theme).toBe("garage-blue");
});
