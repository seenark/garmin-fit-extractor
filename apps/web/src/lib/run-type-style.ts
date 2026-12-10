import type { CSSProperties } from "react";

/** Paper-cut patterns and colours of a Run Type. The key sets are the API's (apps/api routes/run_types.rs). */
export const PATTERN_KEYS = ["hills", "peaks", "waves", "zigzag", "dunes", "steps", "pulse", "leaves", "circles", "stripes", "cloud", "track"] as const;
export const COLOR_KEYS = ["sage", "sky", "sand", "clay", "rose", "plum", "teal", "ink", "sun", "moss"] as const;
export type PatternKey = (typeof PATTERN_KEYS)[number];
export type ColorKey = (typeof COLOR_KEYS)[number];

export interface RunTypeTone { tile: string; layer: string; ink: string }
export type RunTypeTones = Record<"light" | "dark", RunTypeTone>;

const tones = (tile: string, layer: string, ink: string, tileDark: string, layerDark: string, inkDark: string): RunTypeTones => ({
  light: { tile, layer, ink },
  dark: { tile: tileDark, layer: layerDark, ink: inkDark },
});

export const RUN_TYPE_COLORS: Record<ColorKey, RunTypeTones> = {
  sage: tones("#e2ece2", "#9cc4a3", "#2f6b42", "#21302a", "#3f6b4b", "#9bdcab"),
  sky: tones("#dde7f2", "#9fb8d8", "#24518e", "#1d2738", "#3e5a82", "#9cc0f2"),
  sand: tones("#f3ecd6", "#e3c977", "#86680f", "#322c1b", "#82703a", "#ecd37c"),
  clay: tones("#f4e4d8", "#e9a98a", "#a2451f", "#352620", "#8a4d38", "#f6ad88"),
  rose: tones("#f3e0e4", "#e3a0b0", "#9b3550", "#35222a", "#86455a", "#f3a3b9"),
  plum: tones("#e6e1ef", "#b6abd6", "#54468f", "#27243a", "#544b7c", "#bdb3f0"),
  teal: tones("#dcecea", "#8cc6bf", "#1f6b63", "#1c2f2d", "#3a6d67", "#8fe0d5"),
  ink: tones("#e7e3dc", "#b7ab98", "#4a4033", "#2b2823", "#5f5546", "#d6cab6"),
  sun: tones("#f6e6cf", "#f0b867", "#92520a", "#352b1c", "#8c6328", "#f7c27a"),
  moss: tones("#e6ead6", "#b8c47e", "#55621a", "#2a2d1c", "#5e6a2c", "#cfdc8a"),
};

/** An unknown or missing colour key (a Run Type the app does not know, or no Run Type at all) wears warm neutral paper. */
export const NEUTRAL_COLOR: RunTypeTones = tones("#eee7d8", "#cfc3ac", "#5a5040", "#282521", "#4b4337", "#cdbfa6");
export const NEUTRAL_PATTERN: PatternKey = "hills";

const isColor = (key: string | null | undefined): key is ColorKey => !!key && Object.hasOwn(RUN_TYPE_COLORS, key);
const isPattern = (key: string | null | undefined): key is PatternKey => !!key && (PATTERN_KEYS as readonly string[]).includes(key);

export const runTypeTones = (color: string | null | undefined): RunTypeTones => (isColor(color) ? RUN_TYPE_COLORS[color] : NEUTRAL_COLOR);
export const runTypePattern = (pattern: string | null | undefined): PatternKey => (isPattern(pattern) ? pattern : NEUTRAL_PATTERN);

/**
 * CSS custom properties that carry both themes of a colour (`--rt-tile-light`, `--rt-tile-dark` and the layer and ink
 * twins); run-type-style.css picks one into `--rt-tile`, `--rt-layer`, `--rt-ink`, so a tile follows the theme without a theme hook.
 */
export function runTypeStyleVars(color: string | null | undefined): CSSProperties {
  const { light, dark } = runTypeTones(color);
  return {
    "--rt-tile-light": light.tile, "--rt-layer-light": light.layer, "--rt-ink-light": light.ink,
    "--rt-tile-dark": dark.tile, "--rt-layer-dark": dark.layer, "--rt-ink-dark": dark.ink,
  } as CSSProperties;
}

/** One cut shape on a 60 x 60 tile. `a` is the soft layer, `b` the deeper one, `tile` punches a hole in the tile colour. */
export type PatternShape =
  | { tag: "path"; d: string; layer: "a" | "b" }
  | { tag: "circle"; cx: number; cy: number; r: number; layer: "a" | "b" }
  | { tag: "rect"; x: number; y: number; width: number; height: number; rx: number; layer: "a" | "b" | "tile" };

const path = (d: string, layer: "a" | "b"): PatternShape => ({ tag: "path", d, layer });

export const PATTERNS: Record<PatternKey, { label: string; shapes: readonly PatternShape[] }> = {
  hills: { label: "เนิน", shapes: [path("M-2 40 Q14 28 28 36 T62 32 V62 H-2Z", "a"), path("M-2 48 Q18 40 34 46 T62 44 V62 H-2Z", "b")] },
  peaks: { label: "ภูเขา", shapes: [path("M-2 46 L12 28 L22 38 L36 20 L50 36 L62 30 V62 H-2Z", "a"), path("M-2 52 Q30 42 62 50 V62 H-2Z", "b")] },
  waves: { label: "คลื่น", shapes: [path("M-2 34 Q8 28 18 34 T38 34 T58 34 T78 34 V62 H-2Z", "a"), path("M-2 46 Q8 40 18 46 T38 46 T58 46 T78 46 V62 H-2Z", "b")] },
  zigzag: { label: "ซิกแซก", shapes: [path("M-2 48 L8 32 L16 48 L26 26 L36 48 L46 32 L56 48 L62 40 V62 H-2Z", "a"), path("M-2 54 H62 V62 H-2Z", "b")] },
  dunes: { label: "เนินทราย", shapes: [path("M-2 44 Q30 14 62 36 V62 H-2Z", "a"), path("M-2 52 Q34 34 62 50 V62 H-2Z", "b")] },
  steps: { label: "ขั้นบันได", shapes: [path("M-2 50 H14 V42 H28 V34 H42 V26 H62 V62 H-2Z", "a"), path("M-2 56 H62 V62 H-2Z", "b")] },
  pulse: { label: "ชีพจร", shapes: [path("M-2 40 H14 L19 28 L27 50 L32 36 L62 36 V62 H-2Z", "a"), path("M-2 54 H62 V62 H-2Z", "b")] },
  leaves: { label: "ใบไม้", shapes: [path("M6 48 Q14 30 28 34 Q22 48 6 48Z", "a"), path("M30 54 Q42 34 56 40 Q48 56 30 54Z", "b"), path("M-2 58 H62 V62 H-2Z", "b")] },
  circles: { label: "วงกลม", shapes: [{ tag: "circle", cx: 14, cy: 46, r: 14, layer: "a" }, { tag: "circle", cx: 46, cy: 52, r: 16, layer: "b" }, { tag: "circle", cx: 34, cy: 22, r: 6, layer: "a" }] },
  stripes: { label: "แถบเฉียง", shapes: [path("M-10 62 L24 28 L32 28 L-2 62Z", "a"), path("M8 62 L42 28 L50 28 L16 62Z", "b"), path("M26 62 L60 28 L68 28 L34 62Z", "a")] },
  cloud: { label: "เมฆ", shapes: [path("M8 30 q4-8 12-5 q4-7 12-3 q8-1 8 8 Z", "a"), path("M-2 48 Q30 40 62 48 V62 H-2Z", "b")] },
  track: { label: "ลู่", shapes: [{ tag: "rect", x: 6, y: 30, width: 48, height: 24, rx: 12, layer: "a" }, { tag: "rect", x: 14, y: 36, width: 32, height: 12, rx: 6, layer: "tile" }, path("M-2 58 H62 V62 H-2Z", "b")] },
};
