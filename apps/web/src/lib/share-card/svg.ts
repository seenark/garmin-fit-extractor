import { buildShareCardModel, type ShareInput } from "./model";
import type { ShareOptions } from "./options";
import { loadedShareStyle, type ShareRenderContext } from "./styles";

/** Pure once `loadShareStyle(options.style)` has resolved: pinned input + options -> SVG string. The preview and the PNG both come from this string. */
export function renderShareSvg(input: ShareInput, options: ShareOptions, ctx: ShareRenderContext): string {
  const style = loadedShareStyle(options.style);
  if (!style) throw new Error(`Share style not loaded: ${options.style}`);
  return style.render(buildShareCardModel(input, options), ctx);
}
