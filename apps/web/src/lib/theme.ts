import { useSyncExternalStore } from "react";

export type Theme = "latte" | "mocha";

export const THEME_KEY = "rg-theme";

/** The theme the inline script in index.html put on <html> before first paint. */
export function currentTheme(): Theme {
  const set = document.documentElement.dataset.theme;
  if (set === "latte" || set === "mocha") return set;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "mocha" : "latte";
}

export function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked: the choice still applies for this page view.
  }
  listeners.forEach((l) => l());
}

const listeners = new Set<() => void>();

/** For useSyncExternalStore: every reader of the theme re-renders when setTheme runs. */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribeTheme, currentTheme, () => "latte");
}
