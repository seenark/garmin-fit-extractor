import { buildShareCardModel, type ShareInput } from "./model";
import type { ShareOptions } from "./options";
import { SHARE_STYLES, type ShareRenderContext } from "./styles";

/** Pure: pinned input + options -> SVG string. The preview and the PNG both come from this string. */
export function renderShareSvg(input: ShareInput, options: ShareOptions, ctx: ShareRenderContext): string {
  const style = SHARE_STYLES[options.style];
  if (!style) throw new Error(`Unknown share style: ${options.style}`);
  return style.render(buildShareCardModel(input, options), ctx);
}
