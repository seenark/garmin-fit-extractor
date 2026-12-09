import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseThemePreference, resolveTheme, THEME_COLOR } from "./theme";

describe("parseThemePreference", () => {
  test("keeps the three current values", () => {
    expect(parseThemePreference("auto")).toBe("auto");
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
  });
  test("migrates the old Latte and Mocha values", () => {
    expect(parseThemePreference("latte")).toBe("light");
    expect(parseThemePreference("mocha")).toBe("dark");
  });
  test("anything else, or nothing stored, is auto", () => {
    expect(parseThemePreference(null)).toBe("auto");
    expect(parseThemePreference("")).toBe("auto");
    expect(parseThemePreference("Dark")).toBe("auto");
    expect(parseThemePreference("sepia")).toBe("auto");
  });
});

describe("resolveTheme", () => {
  test("auto follows the system scheme", () => {
    expect(resolveTheme("auto", true)).toBe("dark");
    expect(resolveTheme("auto", false)).toBe("light");
  });
  test("a fixed choice ignores the system scheme", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

// The inline script in index.html runs before first paint and cannot import lib/theme.ts, so run the real script
// against a stub page and require it to agree with the module for every stored value and system scheme.
const script = readFileSync(new URL("../../index.html", import.meta.url), "utf8").match(/<script>([\s\S]*?)<\/script>/)![1];

function runInlineScript(stored: string | null, systemDark: boolean) {
  const meta = { content: "" };
  const root = { dataset: {} as Record<string, string> };
  new Function("localStorage", "matchMedia", "document", script)(
    { getItem: () => stored },
    () => ({ matches: systemDark }),
    { documentElement: root, querySelector: () => meta },
  );
  return { theme: root.dataset.theme, color: meta.content };
}

describe("pre-paint script in index.html", () => {
  const stored = [null, "auto", "light", "dark", "latte", "mocha", "junk"];
  for (const value of stored) {
    for (const systemDark of [false, true]) {
      test(`stored ${value} with system ${systemDark ? "dark" : "light"} matches lib/theme`, () => {
        const expected = resolveTheme(parseThemePreference(value), systemDark);
        expect(runInlineScript(value, systemDark)).toEqual({ theme: expected, color: THEME_COLOR[expected] });
      });
    }
  }
  test("a throwing storage leaves the page to the CSS system fallback", () => {
    const root = { dataset: {} as Record<string, string> };
    new Function("localStorage", "matchMedia", "document", script)(
      { getItem: () => { throw new Error("blocked"); } }, () => ({ matches: true }), { documentElement: root, querySelector: () => ({}) });
    expect(root.dataset.theme).toBeUndefined();
  });
});
