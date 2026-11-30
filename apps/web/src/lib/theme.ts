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
}
