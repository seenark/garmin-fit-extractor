// The one render function: a card's body inside the shared backdrop, Brand Mark and theme. The live player, the PNG and the video all call it.
import { textElement } from "../share-card/draw";
import { BRAND_MARK } from "../share-card/model";
import { COLOR_THEMES } from "../share-card/themes";
import { fitText } from "../share-card/text";
import { enter } from "../share-card/video";
import { SUMMARY_STYLES } from "../summary-card/styles";
import { STORY_SIZE, type RenderCtx, type StoryCard, type WrapFrame } from "./cards/contract";
import { FONT_LABEL, MARGIN, tag } from "./cards/layout";

/** Pure: card + frame + context -> a standalone 1080x1920 SVG string. */
export function renderWrapSvg(card: StoryCard, frame: WrapFrame, ctx: RenderCtx): string {
  const { options } = ctx;
  const { width: W, height: H } = STORY_SIZE;
  const theme = COLOR_THEMES[options.themeId];
  const kit = SUMMARY_STYLES[options.style];
  const bare = options.background !== "theme" && !(options.background === "transparent" && ctx.opaque);

  let brand = "";
  if (options.brand) {
    const text = fitText(BRAND_MARK, FONT_LABEL, 28, W - 2 * MARGIN, ctx.measure, .7);
    brand = enter(frame.progress, 9, tag("brand", textElement({ x: W / 2, y: H - 76, text: text.text, size: text.size, fill: theme.muted, weight: 500, anchor: "middle" })));
  }
  const shadow = options.background === "photo"
    ? '<filter id="wrap-text-shadow" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="3" stdDeviation="8" flood-color="#000" flood-opacity=".55"/></filter>'
    : "";
  const foreground = card.render(frame, ctx) + brand;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-wrap-card="${card.id}"><defs><style>${ctx.fontFaceCss ?? ""}</style>${shadow}</defs>`
    + kit.backdrop(theme, W, H, bare)
    + (shadow ? `<g filter="url(#wrap-text-shadow)">${foreground}</g>` : foreground)
    + "</svg>";
}
