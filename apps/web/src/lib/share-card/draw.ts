import type { ShareCardModel } from "./model";
import type { ShareRenderContext } from "./styles";

// Characters XML 1.0 forbids would make the whole SVG unparseable, so a title can never carry them.
const XML_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function escapeXml(text: string): string {
  return text.replace(XML_FORBIDDEN, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const num = (value: number) => String(Math.round(value * 10) / 10);

export interface TextSpec {
  x: number; y: number; text: string; size: number; fill: string;
  weight: 500 | 700 | 800; italic?: boolean; anchor?: "start" | "middle" | "end";
}

export function textElement({ x, y, text, size, fill, weight, italic = false, anchor = "start" }: TextSpec): string {
  const style = italic ? ' font-style="italic"' : "";
  return `<text x="${num(x)}" y="${num(y)}" font-family="Kanit, sans-serif" font-size="${num(size)}" font-weight="${weight}"${style} text-anchor="${anchor}" fill="${fill}">${escapeXml(text)}</text>`;
}

/** The SVG shell every Share Style shares: size, embedded fonts, background, and the photo text shadow. */
export function svgDocument(model: ShareCardModel, ctx: ShareRenderContext, body: string): string {
  const { width, height, theme, backdrop } = model;
  const background = backdrop === "theme" ? `<rect width="${width}" height="${height}" fill="${theme.background}"/>` : "";
  const shadow = backdrop === "photo"
    ? '<filter id="text-shadow" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="3" stdDeviation="8" flood-color="#000" flood-opacity=".55"/></filter>'
    : "";
  const content = backdrop === "photo" ? `<g filter="url(#text-shadow)">${body}</g>` : body;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><style>${ctx.fontFaceCss}</style>${shadow}</defs>${background}${content}</svg>`;
}
