export type ColorThemeId =
  | "garage-blue"
  | "mono"
  | "dracula"
  | "nord"
  | "tokyo-night"
  | "one-dark"
  | "monokai"
  | "gruvbox-dark"
  | "catppuccin-mocha"
  | "github-dark"
  | "synthwave-84"
  | "night-owl"
  | "solarized-light"
  | "github-light"
  | "catppuccin-latte"
  | "rose-pine-dawn";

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
  "mono": {
    id: "mono", name: "Mono", tone: "dark",
    background: "#000000", surface: "#161616", ink: "#FFFFFF", muted: "#A3A3A3", accent: "#FFFFFF", accent2: "#8A8A8A",
  },
  "dracula": {
    id: "dracula", name: "Dracula", tone: "dark",
    background: "#282A36", surface: "#343746", ink: "#F8F8F2", muted: "#8B97C7", accent: "#BD93F9", accent2: "#FF79C6",
  },
  "nord": {
    id: "nord", name: "Nord", tone: "dark",
    background: "#2E3440", surface: "#3B4252", ink: "#ECEFF4", muted: "#8E9BB5", accent: "#88C0D0", accent2: "#81A1C1",
  },
  "tokyo-night": {
    id: "tokyo-night", name: "Tokyo Night", tone: "dark",
    background: "#1A1B26", surface: "#24283B", ink: "#C0CAF5", muted: "#7A84B8", accent: "#7AA2F7", accent2: "#BB9AF7",
  },
  "one-dark": {
    id: "one-dark", name: "One Dark", tone: "dark",
    background: "#282C34", surface: "#333842", ink: "#ABB2BF", muted: "#8A909C", accent: "#61AFEF", accent2: "#C678DD",
  },
  "monokai": {
    id: "monokai", name: "Monokai", tone: "dark",
    background: "#272822", surface: "#3E3D32", ink: "#F8F8F2", muted: "#A09C86", accent: "#A6E22E", accent2: "#F92672",
  },
  "gruvbox-dark": {
    id: "gruvbox-dark", name: "Gruvbox Dark", tone: "dark",
    background: "#282828", surface: "#3C3836", ink: "#EBDBB2", muted: "#A89984", accent: "#FABD2F", accent2: "#FE8019",
  },
  "catppuccin-mocha": {
    id: "catppuccin-mocha", name: "Catppuccin Mocha", tone: "dark",
    background: "#1E1E2E", surface: "#313244", ink: "#CDD6F4", muted: "#8D92AC", accent: "#CBA6F7", accent2: "#89B4FA",
  },
  "github-dark": {
    id: "github-dark", name: "GitHub Dark", tone: "dark",
    background: "#0D1117", surface: "#161B22", ink: "#E6EDF3", muted: "#7D8590", accent: "#58A6FF", accent2: "#3FB950",
  },
  "synthwave-84": {
    id: "synthwave-84", name: "Synthwave '84", tone: "dark",
    background: "#262335", surface: "#34294F", ink: "#FFFFFF", muted: "#9A9FCB", accent: "#FF7EDB", accent2: "#36F9F6",
  },
  "night-owl": {
    id: "night-owl", name: "Night Owl", tone: "dark",
    background: "#011627", surface: "#0B2942", ink: "#D6DEEB", muted: "#7F98A6", accent: "#82AAFF", accent2: "#C792EA",
  },
  "solarized-light": {
    id: "solarized-light", name: "Solarized Light", tone: "light",
    background: "#FDF6E3", surface: "#EEE8D5", ink: "#073642", muted: "#657B83", accent: "#268BD2", accent2: "#2AA198",
  },
  "github-light": {
    id: "github-light", name: "GitHub Light", tone: "light",
    background: "#FFFFFF", surface: "#F6F8FA", ink: "#1F2328", muted: "#656D76", accent: "#0969DA", accent2: "#8250DF",
  },
  "catppuccin-latte": {
    id: "catppuccin-latte", name: "Catppuccin Latte", tone: "light",
    background: "#EFF1F5", surface: "#E6E9EF", ink: "#4C4F69", muted: "#6C6F85", accent: "#1E66F5", accent2: "#8839EF",
  },
  "rose-pine-dawn": {
    id: "rose-pine-dawn", name: "Rosé Pine Dawn", tone: "light",
    background: "#FAF4ED", surface: "#FFFAF3", ink: "#575279", muted: "#797593", accent: "#B4637A", accent2: "#286983",
  },
};

export const DEFAULT_COLOR_THEME_ID: ColorThemeId = "garage-blue";
