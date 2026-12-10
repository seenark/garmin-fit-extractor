import { DEFAULT_SHARE_OPTIONS, parseShareOptions, type ShareBackground, type ShareSize } from "../share-card/options";
import type { ColorThemeId } from "../share-card/themes";
import { SUMMARY_ITEMS, type SummaryItem } from "./model";

export interface SummaryOptions {
  show: Record<SummaryItem, boolean>;
  routeLayout: "separate" | "overlay";
  style: "paper" | "glass" | "minimal";
  themeId: ColorThemeId; size: ShareSize; background: ShareBackground;
  /** Where a photo background is cropped, 0..1, as in the Share Card. */
  cropX: number; cropY: number;
}

const showAll = Object.fromEntries(SUMMARY_ITEMS.map((item) => [item, true])) as Record<SummaryItem, boolean>;
export const DEFAULT_SUMMARY_OPTIONS: Readonly<SummaryOptions> = Object.freeze({
  show: Object.freeze(showAll),
  routeLayout: "separate",
  style: "paper",
  themeId: DEFAULT_SHARE_OPTIONS.theme, size: DEFAULT_SHARE_OPTIONS.size, background: DEFAULT_SHARE_OPTIONS.background,
  cropX: DEFAULT_SHARE_OPTIONS.cropX, cropY: DEFAULT_SHARE_OPTIONS.cropY,
});

const LAYOUTS = ["separate", "overlay"] as const;
const STYLES = ["paper", "glass", "minimal"] as const;
const pick = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T => allowed.find((a) => a === value) ?? fallback;

/** Each field validates alone so one bad stored value never resets the rest. */
export function parseSummaryOptions(value: unknown): SummaryOptions {
  const input = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const shown = typeof input.show === "object" && input.show !== null ? input.show as Record<string, unknown> : {};
  const show = { ...DEFAULT_SUMMARY_OPTIONS.show };
  for (const item of SUMMARY_ITEMS) if (typeof shown[item] === "boolean") show[item] = shown[item];
  // Theme, size, background and crop share the Share Card's rules and defaults.
  const shared = parseShareOptions({ theme: input.themeId, size: input.size, background: input.background, cropX: input.cropX, cropY: input.cropY });
  return {
    show,
    routeLayout: pick(LAYOUTS, input.routeLayout, DEFAULT_SUMMARY_OPTIONS.routeLayout),
    style: pick(STYLES, input.style, DEFAULT_SUMMARY_OPTIONS.style),
    themeId: shared.theme, size: shared.size, background: shared.background, cropX: shared.cropX, cropY: shared.cropY,
  };
}
