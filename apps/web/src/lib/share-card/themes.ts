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
  | "rose-pine-dawn"
  | "ayu-mirage"
  | "ayu-light"
  | "everforest-dark"
  | "everforest-light"
  | "kanagawa"
  | "rose-pine-moon"
  | "catppuccin-frappe"
  | "gruvbox-light"
  | "solarized-dark"
  | "tokyo-night-day"
  | "one-light"
  | "material-palenight"
  | "poimandres"
  | "vesper"
  | "oxocarbon"
  | "flexoki-light"
  | "cobalt2"
  | "volt"
  | "track"
  | "pool"
  | "sunrise"
  | "forest-trail"
  | "bs21-2026"
  | "sand";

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
  // https://github.com/ayu-theme/vscode-ayu (ayu-mirage.json: editor #242936, sideBar #1f2430, focus #ffcc66)
  "ayu-mirage": {
    id: "ayu-mirage", name: "Ayu Mirage", tone: "dark",
    background: "#1F2430", surface: "#2B3242", ink: "#CCCAC2", muted: "#8A9199", accent: "#FFCC66", accent2: "#73D0FF",
  },
  // https://github.com/ayu-theme/vscode-ayu (ayu-light.json: editor #fcfcfc, sideBar #f8f9fa); official keyword/tag colours are <3:1 on #FCFCFC, so ink darkened from official #5C6166 (6.1:1) for 7:1, muted darkened from #ADAEB1; accent = darker orange
  "ayu-light": {
    id: "ayu-light", name: "Ayu Light", tone: "light",
    background: "#FCFCFC", surface: "#F0F1F3", ink: "#2F3338", muted: "#686C71", accent: "#E6700A", accent2: "#399EE6",
  },
  // https://github.com/sainnhe/everforest autoload/everforest.vim (medium dark: bg0 #272e33, bg1 #2e383c, fg #d3c6aa, grey1 #859289)
  "everforest-dark": {
    id: "everforest-dark", name: "Everforest Dark", tone: "dark",
    background: "#272E33", surface: "#2E383C", ink: "#D3C6AA", muted: "#9DA9A0", accent: "#A7C080", accent2: "#E69875",
  },
  // https://github.com/sainnhe/everforest autoload/everforest.vim (medium light: bg0 #fdf6e3, bg1 #f4f0d9, fg #5c6a72, grey1 #939f91); ink darkened from official #5c6a72 (5.2:1) for 7:1, muted darkened from grey1
  "everforest-light": {
    id: "everforest-light", name: "Everforest Light", tone: "light",
    background: "#FDF6E3", surface: "#F4F0D9", ink: "#3B484F", muted: "#5F6E66", accent: "#3A94C5", accent2: "#8DA101",
  },
  // https://github.com/rebelot/kanagawa.nvim lua/kanagawa/colors.lua (sumiInk3 bg, sumiInk4 surface, fujiWhite, fujiGray)
  "kanagawa": {
    id: "kanagawa", name: "Kanagawa", tone: "dark",
    background: "#1F1F28", surface: "#2A2A37", ink: "#DCD7BA", muted: "#8F8E83", accent: "#FFA066", accent2: "#7E9CD8",
  },
  // https://github.com/rose-pine/neovim lua/rose-pine/palette.lua (moon: base #232136, surface #2a273f, text #e0def4, subtle #908caa)
  "rose-pine-moon": {
    id: "rose-pine-moon", name: "Rosé Pine Moon", tone: "dark",
    background: "#232136", surface: "#2A273F", ink: "#E0DEF4", muted: "#908CAA", accent: "#EA9A97", accent2: "#9CCFD8",
  },
  // https://github.com/catppuccin/palette palette.json (frappe: base #303446, mantle #292c3c, surface0 #414559, text #c6d0f5, subtext0 #a5adce)
  "catppuccin-frappe": {
    id: "catppuccin-frappe", name: "Catppuccin Frappé", tone: "dark",
    background: "#303446", surface: "#414559", ink: "#C6D0F5", muted: "#A5ADCE", accent: "#EF9F76", accent2: "#8CAAEE",
  },
  // https://github.com/morhetz/gruvbox colors/gruvbox.vim (light0 #fbf1c7, light1 #ebdbb2, dark1 #3c3836, dark4 #7c6f64, faded_orange #af3a03, faded_aqua #427b58)
  "gruvbox-light": {
    id: "gruvbox-light", name: "Gruvbox Light", tone: "light",
    background: "#FBF1C7", surface: "#EBDBB2", ink: "#3C3836", muted: "#665C54", accent: "#AF3A03", accent2: "#427B58",
  },
  // https://ethanschoonover.com/solarized/ (base03 #002b36, base02 #073642, base2 #eee8d5, base1 #93a1a1, yellow #b58900, cyan #2aa198)
  "solarized-dark": {
    id: "solarized-dark", name: "Solarized Dark", tone: "dark",
    background: "#002B36", surface: "#073642", ink: "#EEE8D5", muted: "#93A1A1", accent: "#B58900", accent2: "#2AA198",
  },
  // https://github.com/folke/tokyonight.nvim extras/lua/tokyonight_day.lua (bg #e1e2e7, bg_dark #d0d5e3, blue #2e7de9, teal #118c74); official fg #3760bf is <7:1 so ink = darker #343b58 from the Tokyo Night Light scheme
  "tokyo-night-day": {
    id: "tokyo-night-day", name: "Tokyo Night Day", tone: "light",
    background: "#E1E2E7", surface: "#D0D5E3", ink: "#343B58", muted: "#515B8E", accent: "#2E7DE9", accent2: "#118C74",
  },
  // https://github.com/atom/atom packages/one-light-syntax/styles/colors.less (hue-2 blue hsl(221,87%,60%) = #4078F2, mono-1 #383A42, mono-2 #696C77, hue-4 green)
  "one-light": {
    id: "one-light", name: "One Light", tone: "light",
    background: "#FAFAFA", surface: "#EEEEF0", ink: "#383A42", muted: "#696C77", accent: "#4078F2", accent2: "#50A14F",
  },
  // https://material-theme.com/docs/reference/color-palette (Palenight: bg #292D3E, fg #A6ACCD, comments #676E95, cyan #89DDFF, orange #F78C6C); ink = Material text #EEFFFF since official fg #A6ACCD is 6.1:1
  "material-palenight": {
    id: "material-palenight", name: "Material Palenight", tone: "dark",
    background: "#292D3E", surface: "#34324A", ink: "#EEFFFF", muted: "#959DCB", accent: "#89DDFF", accent2: "#F78C6C",
  },
  // https://github.com/drcmda/poimandres-theme (bg #1b1e28, fg #a6accd, mint #5de4c7, blue #add7ff)
  "poimandres": {
    id: "poimandres", name: "Poimandres", tone: "dark",
    background: "#1B1E28", surface: "#252B37", ink: "#E4F0FB", muted: "#A6ACCD", accent: "#5DE4C7", accent2: "#ADD7FF",
  },
  // https://github.com/raunofreiberg/vesper (bg #101010, accent #ffc799, mint #99ffe4)
  "vesper": {
    id: "vesper", name: "Vesper", tone: "dark",
    background: "#101010", surface: "#1C1C1C", ink: "#EDEDED", muted: "#A0A0A0", accent: "#FFC799", accent2: "#99FFE4",
  },
  // https://github.com/nyoom-engineering/base16-oxocarbon base16-oxocarbon-dark.yaml (base00 #161616, base01 #262626, base05 #f2f4f8, base09 #78a9ff, base08 #3ddbd9)
  "oxocarbon": {
    id: "oxocarbon", name: "Oxocarbon", tone: "dark",
    background: "#161616", surface: "#262626", ink: "#F2F4F8", muted: "#A8AEB6", accent: "#78A9FF", accent2: "#3DDBD9",
  },
  // https://stephango.com/flexoki (paper #FFFCF0, base-50 #F2F0E5, base-950 #1C1B1A, base-600 #6F6E69, orange-600 #BC5215, cyan-600 #24837B)
  "flexoki-light": {
    id: "flexoki-light", name: "Flexoki Light", tone: "light",
    background: "#FFFCF0", surface: "#F2F0E5", ink: "#1C1B1A", muted: "#6F6E69", accent: "#BC5215", accent2: "#24837B",
  },
  // https://github.com/wesbos/cobalt2-vscode theme/cobalt2.json (editor #193549, sideBar #15232d, fg #fff); yellow #ffc600 / blue #0088ff from the same theme
  "cobalt2": {
    id: "cobalt2", name: "Cobalt2", tone: "dark",
    background: "#193549", surface: "#15232D", ink: "#FFFFFF", muted: "#9DB4C8", accent: "#FFC600", accent2: "#0088FF",
  },
  // Original: near-black + electric lime
  "volt": {
    id: "volt", name: "Volt", tone: "dark",
    background: "#0B0C09", surface: "#1A1D12", ink: "#F4F7EA", muted: "#9AA286", accent: "#C6FF00", accent2: "#FF6A2B",
  },
  // Original: brick-red running track on cream
  "track": {
    id: "track", name: "Track", tone: "light",
    background: "#F6EBD9", surface: "#FFF8EA", ink: "#2B1510", muted: "#7A5648", accent: "#B83A26", accent2: "#D9822B",
  },
  // Original: lane-line aqua on white
  "pool": {
    id: "pool", name: "Pool", tone: "light",
    background: "#F2FBFC", surface: "#FFFFFF", ink: "#08303B", muted: "#4B6F7D", accent: "#0089A0", accent2: "#00B8D4",
  },
  // Original: warm orange on cream
  "sunrise": {
    id: "sunrise", name: "Sunrise", tone: "light",
    background: "#FFF5E8", surface: "#FFFFFF", ink: "#3A1F0D", muted: "#85583A", accent: "#E4530A", accent2: "#F2A100",
  },
  // Original: deep green + amber
  "forest-trail": {
    id: "forest-trail", name: "Forest Trail", tone: "dark",
    background: "#0F1F17", surface: "#1A3125", ink: "#EDF3E6", muted: "#9DB5A2", accent: "#F2A93B", accent2: "#6BBF73",
  },
  // Original: Bangsaen21 2026 E-Slip, navy on sky blue
  "bs21-2026": {
    id: "bs21-2026", name: "BS21 2026", tone: "light",
    background: "#4FC3F7", surface: "#8FD9F9", ink: "#14204A", muted: "#24477A", accent: "#1B2A6B", accent2: "#FFFFFF",
  },
  // Original: burnt orange on warm paper; the default of Year Lines
  "sand": {
    id: "sand", name: "Sand", tone: "light",
    background: "#F6F1EC", surface: "#F3E6DF", ink: "#14120F", muted: "#7B716A", accent: "#E8501A", accent2: "#A8431F",
  },
};

export const DEFAULT_COLOR_THEME_ID: ColorThemeId = "garage-blue";
