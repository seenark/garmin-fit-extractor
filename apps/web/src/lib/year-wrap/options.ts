import { DEFAULT_SHARE_OPTIONS, parseShareOptions, type ShareBackground } from "../share-card/options";
import type { ColorThemeId } from "../share-card/themes";
import type { SummaryOptions } from "../summary-card/options";
import { CARD_ENTRIES, DEFAULT_SHOW, type WrapCardId } from "./cards/registry";

export interface WrapOptions {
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
  show: Object.freeze({ ...DEFAULT_SHOW }),
  brand: true,
  routeLayout: "separate",
  style: "paper",
  themeId: DEFAULT_SHARE_OPTIONS.theme, background: DEFAULT_SHARE_OPTIONS.background,
  cropX: DEFAULT_SHARE_OPTIONS.cropX, cropY: DEFAULT_SHARE_OPTIONS.cropY,
});

const STYLES = ["paper", "glass", "minimal"] as const;
const LAYOUTS = ["separate", "overlay"] as const;

/** Each field validates alone so one bad stored value never resets the rest. A stored `size` from the old editor is ignored: every card is 9:16. */
export function parseWrapOptions(value: unknown): WrapOptions {
  const input = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const shown = typeof input.show === "object" && input.show !== null ? input.show as Record<string, unknown> : {};
  const show = { ...DEFAULT_WRAP_OPTIONS.show };
  for (const { id, fixed } of CARD_ENTRIES) if (!fixed && typeof shown[id] === "boolean") show[id] = shown[id];
  const shared = parseShareOptions({ theme: input.themeId, background: input.background, cropX: input.cropX, cropY: input.cropY });
  return {
    show,
    brand: typeof input.brand === "boolean" ? input.brand : DEFAULT_WRAP_OPTIONS.brand,
    routeLayout: LAYOUTS.find((layout) => layout === input.routeLayout) ?? DEFAULT_WRAP_OPTIONS.routeLayout,
    style: STYLES.find((style) => style === input.style) ?? DEFAULT_WRAP_OPTIONS.style,
    themeId: shared.theme, background: shared.background, cropX: shared.cropX, cropY: shared.cropY,
  };
}
