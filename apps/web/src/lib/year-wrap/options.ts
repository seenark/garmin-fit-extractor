import { DEFAULT_SHARE_OPTIONS, parseShareOptions, type ShareBackground, type ShareSize } from "../share-card/options";
import type { ColorThemeId } from "../share-card/themes";
import type { SummaryOptions } from "../summary-card/options";
import { DEFAULT_SLIDE_SHOWN, FIXED_SLIDES, SLIDE_IDS, type SlideId } from "./model";

export interface WrapOptions {
  /** Which slides are on. The cover and the summary are always true. */
  show: Record<SlideId, boolean>;
  brand: boolean;
  /** How the routes slide lays out its Route Shapes, as on the Summary Card. */
  routeLayout: SummaryOptions["routeLayout"];
  style: SummaryOptions["style"];
  themeId: ColorThemeId; size: ShareSize; background: ShareBackground;
  cropX: number; cropY: number;
}

export const DEFAULT_WRAP_OPTIONS: Readonly<WrapOptions> = Object.freeze({
  show: Object.freeze({ ...DEFAULT_SLIDE_SHOWN }),
  brand: true,
  routeLayout: "separate",
  style: "paper",
  themeId: DEFAULT_SHARE_OPTIONS.theme, size: DEFAULT_SHARE_OPTIONS.size, background: DEFAULT_SHARE_OPTIONS.background,
  cropX: DEFAULT_SHARE_OPTIONS.cropX, cropY: DEFAULT_SHARE_OPTIONS.cropY,
});

const STYLES = ["paper", "glass", "minimal"] as const;
const LAYOUTS = ["separate", "overlay"] as const;

/** Each field validates alone so one bad stored value never resets the rest. */
export function parseWrapOptions(value: unknown): WrapOptions {
  const input = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const shown = typeof input.show === "object" && input.show !== null ? input.show as Record<string, unknown> : {};
  const show = { ...DEFAULT_WRAP_OPTIONS.show };
  for (const id of SLIDE_IDS) if (!FIXED_SLIDES.includes(id) && typeof shown[id] === "boolean") show[id] = shown[id];
  const shared = parseShareOptions({ theme: input.themeId, size: input.size, background: input.background, cropX: input.cropX, cropY: input.cropY });
  return {
    show,
    brand: typeof input.brand === "boolean" ? input.brand : DEFAULT_WRAP_OPTIONS.brand,
    routeLayout: LAYOUTS.find((layout) => layout === input.routeLayout) ?? DEFAULT_WRAP_OPTIONS.routeLayout,
    style: STYLES.find((style) => style === input.style) ?? DEFAULT_WRAP_OPTIONS.style,
    themeId: shared.theme, size: shared.size, background: shared.background, cropX: shared.cropX, cropY: shared.cropY,
  };
}
