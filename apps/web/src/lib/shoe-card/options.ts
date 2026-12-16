import { DEFAULT_SHARE_OPTIONS, parseShareOptions, type ShareBackground, type ShareSize } from "../share-card/options";
import type { ColorThemeId } from "../share-card/themes";
import { SHOE_CARD_ITEMS, type ShoeCardItem } from "./model";

export interface ShoeCardOptions {
  show: Record<ShoeCardItem, boolean>;
  style: "paper" | "glass" | "minimal";
  themeId: ColorThemeId; size: ShareSize; background: ShareBackground;
  /** Where a photo background is cropped, 0..1, as in the Share Card. */
  cropX: number; cropY: number;
}

const showAll = Object.fromEntries(SHOE_CARD_ITEMS.map((item) => [item, true])) as Record<ShoeCardItem, boolean>;
export const DEFAULT_SHOE_CARD_OPTIONS: Readonly<ShoeCardOptions> = Object.freeze({
  show: Object.freeze(showAll),
  style: "paper",
  themeId: DEFAULT_SHARE_OPTIONS.theme, size: DEFAULT_SHARE_OPTIONS.size, background: DEFAULT_SHARE_OPTIONS.background,
  cropX: DEFAULT_SHARE_OPTIONS.cropX, cropY: DEFAULT_SHARE_OPTIONS.cropY,
});

const STYLES = ["paper", "glass", "minimal"] as const;

/** Each field validates alone so one bad stored value never resets the rest. */
export function parseShoeCardOptions(value: unknown): ShoeCardOptions {
  const input = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const shown = typeof input.show === "object" && input.show !== null ? input.show as Record<string, unknown> : {};
  const show = { ...DEFAULT_SHOE_CARD_OPTIONS.show };
  for (const item of SHOE_CARD_ITEMS) if (typeof shown[item] === "boolean") show[item] = shown[item];
  const shared = parseShareOptions({ theme: input.themeId, size: input.size, background: input.background, cropX: input.cropX, cropY: input.cropY });
  return {
    show,
    style: STYLES.find((s) => s === input.style) ?? DEFAULT_SHOE_CARD_OPTIONS.style,
    themeId: shared.theme, size: shared.size, background: shared.background, cropX: shared.cropX, cropY: shared.cropY,
  };
}

/** Its own key: never shared with the Share Card or Summary Card options. */
export const SHOE_CARD_OPTIONS_KEY = "runner-garage.shoe-card-options.v1";

export function loadShoeCardOptions(): ShoeCardOptions {
  try {
    const stored = localStorage.getItem(SHOE_CARD_OPTIONS_KEY);
    return parseShoeCardOptions(stored === null ? null : JSON.parse(stored));
  } catch {
    return parseShoeCardOptions(null);
  }
}

export function saveShoeCardOptions(options: ShoeCardOptions): void {
  try {
    localStorage.setItem(SHOE_CARD_OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Storage full or blocked: the screen still works, options just are not remembered.
  }
}
