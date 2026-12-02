export type ColorThemeId = "garage-blue";

export interface ColorTheme {
  id: ColorThemeId;
  name: string;
  tone: "dark" | "light";
  background: string;
  surface: string;
  ink: string;
  muted: string;
  accent: string;
  accent2: string;
}

export const COLOR_THEMES: Record<ColorThemeId, ColorTheme> = {
  "garage-blue": {
    id: "garage-blue", name: "Garage Blue", tone: "light",
    background: "#F3F8FE", surface: "#FFFFFF", ink: "#0D2240", muted: "#5F738C", accent: "#1E88E5", accent2: "#64B5F6",
  },
};

export const DEFAULT_COLOR_THEME_ID: ColorThemeId = "garage-blue";
