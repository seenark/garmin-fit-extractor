import { z } from "zod";
import type { MapDetail } from "../real-map/detail";
import { SHARE_METRIC_IDS, type ShareMetric } from "./metrics";
import { COLOR_THEMES, DEFAULT_COLOR_THEME_ID, type ColorThemeId } from "./themes";
import { SHARE_STYLE_NAMES } from "./styles";
import { graphemes } from "./text";

export type ShareStyleId =
  | "minimal" | "glass" | "hud" | "paper"
  | "sheet"
  | "ring"
  | "bento"
  | "poster"
  | "neon"
  | "stack"
  | "medal"
  | "bib"
  | "receipt"
  | "matrix"
  | "scoreboard"
  | "cover"
  | "trail"
  | "timeline"
  | "swiss"
  | "postcard"
  | "playing"
  | "post"
  | "chat"
  | "feed"
  | "bubble"
  | "moments"
  | "directions"
  | "guide"
  | "listing"
  | "notes"
  | "checklist"
  | "gram"
  | "episode"
  | "drop"
  | "campaign"
  | "retro"
  | "heritage"
  | "reel"
  | "cart"
  | "course"
  | "bs21"
  | "flyover";
export type ShareSize = "story" | "portrait" | "square";
export type ShareBackground = "theme" | "photo" | "transparent";

export const SHARE_SIZES: Record<ShareSize, { width: number; height: number }> = {
  story: { width: 1080, height: 1920 },
  portrait: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
};
export const SHARE_TITLE_MAX_GRAPHEMES = 40;

export interface ShareOptions {
  style: ShareStyleId;
  theme: ColorThemeId;
  size: ShareSize;
  /** null = default (matched workout title, else "RUN"). */
  title: string | null;
  hero: [ShareMetric, ShareMetric];
  /** null = hidden slot. */
  secondary: [ShareMetric | null, ShareMetric | null, ShareMetric | null];
  showSplits: boolean;
  showRoute: boolean;
  showBrandMark: boolean;
  background: ShareBackground;
  cropX: number;
  cropY: number;
  /** Faint roads and buildings behind the Route Shape. Needs a style that supports it and a run inside map coverage. */
  mapContext: boolean;
  /** How far the map melts away towards the edge of the route box: 0 crisp .. 1 very soft. */
  mapFade: number;
  /** Shape of the visible map: 0 rounded rectangle .. 1 ellipse. */
  mapRoundness: number;
  /** Opacity of a plate in the theme's surface colour under the route and Map Context: 0 none .. 1 solid. Only used over a photo or transparent background. */
  routeBackdrop: number;
  /** Flyover: where the camera starts. */
  flyoverOpening: "country" | "province";
  /** Flyover: how much of the map shows around the route. */
  flyoverDetail: MapDetail;
}

const defaults: ShareOptions = {
  style: "glass", theme: DEFAULT_COLOR_THEME_ID, size: "story", title: null,
  hero: ["distance", "timer"], secondary: ["pace", "heartRate", "elevationGain"],
  showSplits: true, showRoute: true, showBrandMark: true, background: "theme", cropX: .5, cropY: .5,
  mapContext: false, mapFade: .5, mapRoundness: .5, routeBackdrop: 0,
  flyoverOpening: "country", flyoverDetail: "full",
};
export const DEFAULT_SHARE_OPTIONS: Readonly<ShareOptions> = Object.freeze(defaults);

const metric = z.enum(SHARE_METRIC_IDS as [ShareMetric, ...ShareMetric[]]);
const mapAmount = z.number().min(0).max(1);
// Each field validates alone so one bad stored value never resets the rest.
const fields = {
  style: z.string().refine((id): id is ShareStyleId => Object.hasOwn(SHARE_STYLE_NAMES, id)),
  theme: z.string().refine((id): id is ColorThemeId => Object.hasOwn(COLOR_THEMES, id)),
  size: z.string().refine((id): id is ShareSize => Object.hasOwn(SHARE_SIZES, id)),
  title: z.string().transform((text) => text.trim() || null).refine((text) => text === null || graphemes(text).length <= SHARE_TITLE_MAX_GRAPHEMES),
  hero: z.tuple([metric, metric]),
  secondary: z.tuple([metric.nullable(), metric.nullable(), metric.nullable()]),
  showSplits: z.boolean(),
  showRoute: z.boolean(),
  showBrandMark: z.boolean(),
  background: z.enum(["theme", "photo", "transparent"]),
  cropX: z.number().min(0).max(1),
  cropY: z.number().min(0).max(1),
  mapContext: z.boolean(),
  mapFade: mapAmount,
  mapRoundness: mapAmount,
  routeBackdrop: mapAmount,
  flyoverOpening: z.enum(["country", "province"]),
  flyoverDetail: z.enum(["full", "streets", "route"]),
} satisfies Record<keyof ShareOptions, z.ZodType>;

export function parseShareOptions(value: unknown): ShareOptions {
  const input = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const result: Record<string, unknown> = { ...DEFAULT_SHARE_OPTIONS };
  for (const key of Object.keys(fields) as (keyof ShareOptions)[]) {
    const parsed = fields[key].safeParse(input[key]);
    if (parsed.success) result[key] = parsed.data;
  }
  return result as unknown as ShareOptions;
}

/**
 * The options a style really uses. Flyover's background is the real map and its route is always shown, so background, crop, Splits,
 * the route switch and Map Context do not apply to it. What the runner chose is not touched.
 */
export function optionsInForce(options: ShareOptions): ShareOptions {
  if (options.style !== "flyover") return options;
  const { background, cropX, cropY, mapContext, mapFade, mapRoundness, routeBackdrop } = DEFAULT_SHARE_OPTIONS;
  return { ...options, background, cropX, cropY, mapContext, mapFade, mapRoundness, routeBackdrop, showSplits: false, showRoute: true };
}
