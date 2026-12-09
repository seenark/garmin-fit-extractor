import { useSyncExternalStore } from "react";

/** What the runner chose. `auto` follows the system colour scheme. */
export type ThemePreference = "auto" | "light" | "dark";
/** What the page actually wears; the value of `data-theme` on <html>. */
export type Theme = "light" | "dark";

export const THEME_KEY = "rg-theme";
export const THEME_PREFERENCES: readonly ThemePreference[] = ["auto", "light", "dark"];
export const THEME_LABEL: Record<ThemePreference, string> = { auto: "อัตโนมัติ", light: "สว่าง", dark: "มืด" };
/** Browser chrome colour per theme: the page stock in tokens.css. */
export const THEME_COLOR: Record<Theme, string> = { light: "#f4efe4", dark: "#1e1c19" };

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** A stored value to a preference. The old Latte/Mocha names migrate; anything else is `auto`. Mirrored by the inline script in index.html. */
export function parseThemePreference(stored: string | null): ThemePreference {
  if (stored === "latte") return "light";
  if (stored === "mocha") return "dark";
  return stored === "light" || stored === "dark" ? stored : "auto";
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): Theme {
  return preference === "auto" ? (systemDark ? "dark" : "light") : preference;
}

let preference: ThemePreference = "auto";
const listeners = new Set<() => void>();

function readStored(): ThemePreference {
  try {
    return parseThemePreference(localStorage.getItem(THEME_KEY));
  } catch {
    return "auto";
  }
}

function apply(): void {
  const theme = resolveTheme(preference, matchMedia(DARK_QUERY).matches);
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = THEME_COLOR[theme];
  listeners.forEach((l) => l());
}

/** Read the stored preference and follow the system scheme while it is `auto`. Call once at start-up. */
export function initTheme(): void {
  preference = readStored();
  apply();
  matchMedia(DARK_QUERY).addEventListener("change", () => {
    if (preference === "auto") apply();
  });
}

export function setThemePreference(next: ThemePreference): void {
  preference = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Storage blocked: the choice still applies for this page view.
  }
  apply();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, () => preference, () => "auto");
}
