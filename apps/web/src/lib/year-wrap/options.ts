import { DEFAULT_SHARE_OPTIONS, parseShareOptions, type ShareBackground } from "../share-card/options";
import { graphemes } from "../share-card/text";
import { COLOR_THEMES, type ColorThemeId } from "../share-card/themes";
import type { SummaryOptions } from "../summary-card/options";
import { CARD_ENTRIES, DEFAULT_SHOW, type WrapCardId } from "./cards/registry";

/** `story`: the cards. `lines`: Year Lines, one short video of every route of the year. */
export type WrapFormat = "story" | "lines";
export const LINES_SECONDS = { min: 8, max: 30 } as const;
/** Longest closing line, its `*` markers included. */
export const TAGLINE_MAX = 40;

/** Look of Year Lines. The Brand Mark is the story's own option. */
export interface LinesOptions {
  /** Whole seconds within LINES_SECONDS. */
  seconds: number;
  /** One line; words between `*` take the accent colour. May be empty. */
  tagline: string;
  themeId: ColorThemeId;
  glow: boolean; month: boolean; elevation: boolean;
}

export interface WrapOptions {
  format: WrapFormat;
  lines: LinesOptions;
  /** Which cards are on. The opening and the summary are always true. */
  show: Record<WrapCardId, boolean>;
  brand: boolean;
  /** How the routes card lays out its Route Shapes, as on the Summary Card. */
  routeLayout: SummaryOptions["routeLayout"];
  style: SummaryOptions["style"];
  themeId: ColorThemeId; background: ShareBackground;
  cropX: number; cropY: number;
}

export const DEFAULT_WRAP_OPTIONS: Readonly<WrapOptions> = Object.freeze({
  format: "story",
  lines: Object.freeze({ seconds: 12, tagline: "ทุกเส้นคือ *หนึ่งวันที่ออกไปวิ่ง*", themeId: "sand", glow: true, month: true, elevation: true }),
  show: Object.freeze({ ...DEFAULT_SHOW }),
  brand: true,
  routeLayout: "separate",
  style: "paper",
  themeId: DEFAULT_SHARE_OPTIONS.theme, background: DEFAULT_SHARE_OPTIONS.background,
  cropX: DEFAULT_SHARE_OPTIONS.cropX, cropY: DEFAULT_SHARE_OPTIONS.cropY,
});

const STYLES = ["paper", "glass", "minimal"] as const;
const LAYOUTS = ["separate", "overlay"] as const;

/** One line of at most TAGLINE_MAX characters; a Thai cluster is never split. */
export const cleanTagline = (text: string): string => graphemes(text.replace(/\s+/g, " ")).slice(0, TAGLINE_MAX).join("");

function parseLinesOptions(value: unknown): LinesOptions {
  const input = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const fallback = DEFAULT_WRAP_OPTIONS.lines;
  const flag = (key: "glow" | "month" | "elevation") => typeof input[key] === "boolean" ? input[key] : fallback[key];
  const { seconds, tagline, themeId } = input;
  return {
    seconds: typeof seconds === "number" && Number.isInteger(seconds) && seconds >= LINES_SECONDS.min && seconds <= LINES_SECONDS.max ? seconds : fallback.seconds,
    tagline: typeof tagline === "string" && cleanTagline(tagline) === tagline ? tagline : fallback.tagline,
    themeId: typeof themeId === "string" && Object.hasOwn(COLOR_THEMES, themeId) ? themeId as ColorThemeId : fallback.themeId,
    glow: flag("glow"), month: flag("month"), elevation: flag("elevation"),
  };
}

/** Each field validates alone so one bad stored value never resets the rest. A stored `size` from the old editor is ignored: every card is 9:16. */
export function parseWrapOptions(value: unknown): WrapOptions {
  const input = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const shown = typeof input.show === "object" && input.show !== null ? input.show as Record<string, unknown> : {};
  const show = { ...DEFAULT_WRAP_OPTIONS.show };
  for (const { id, fixed } of CARD_ENTRIES) if (!fixed && typeof shown[id] === "boolean") show[id] = shown[id];
  const shared = parseShareOptions({ theme: input.themeId, background: input.background, cropX: input.cropX, cropY: input.cropY });
  return {
    format: input.format === "lines" ? "lines" : "story",
    lines: parseLinesOptions(input.lines),
    show,
    brand: typeof input.brand === "boolean" ? input.brand : DEFAULT_WRAP_OPTIONS.brand,
    routeLayout: LAYOUTS.find((layout) => layout === input.routeLayout) ?? DEFAULT_WRAP_OPTIONS.routeLayout,
    style: STYLES.find((style) => style === input.style) ?? DEFAULT_WRAP_OPTIONS.style,
    themeId: shared.theme, background: shared.background, cropX: shared.cropX, cropY: shared.cropY,
  };
}
