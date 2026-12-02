import type { ShareCardModel } from "../model";
import type { ShareStyleId } from "../options";
import type { TextMeasure } from "../text";
import { glass } from "./glass";
import { hud } from "./hud";
import { minimal } from "./minimal";
import { paper } from "./paper";

export interface ShareRenderContext {
  measure: TextMeasure;
  /** `@font-face` CSS with data-URL fonts; empty in tests. */
  fontFaceCss: string;
}

export interface ShareStyle {
  id: ShareStyleId;
  name: string;
  render(model: ShareCardModel, ctx: ShareRenderContext): string;
}

/** Only implemented styles are listed; the registry is the single source for which ids are valid. */
export const SHARE_STYLES: Partial<Record<ShareStyleId, ShareStyle>> = { glass, hud, paper, minimal };
