import { escapeXml, textElement } from "../share-card/draw";
import { runTypeTones } from "../run-type-style";
import { formatNumber, formatPaceTick } from "../formatters";
import { BRAND_MARK } from "../share-card/model";
import { SHARE_SIZES } from "../share-card/options";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { fitNumber, fitText, type TextMeasure } from "../share-card/text";
import { countFit, drawPhase, enter } from "../share-card/video";
import { shoeTint } from "../emblem";
import { SUMMARY_STYLES } from "../summary-card/styles";
import { thaiDay } from "../summary-card/model";
import type { ShoeCardModel } from "./model";
import type { ShoeCardOptions } from "./options";

export interface ShoeCardRenderContext {
  measure: TextMeasure;
  /** The shoe photo as a `data:` URL, so the PNG and the video draw it without tainting the canvas; null draws the emblem. */
  photoHref: string | null;
  /** Animation position, 0 to 1. Absent draws the still card; 1 draws the same image. */
  progress?: number;
  /** `@font-face` CSS with data-URL fonts for a standalone SVG; "" for inline display and tests. */
  fontFaceCss?: string;
  /** Replaces a transparent background with the theme's (Share Video has no alpha). */
  opaque?: boolean;
}

const MARGIN = 80;
const TOP = 96;
const MAX_LEGEND = 6;
const FONT_NUMBER = { weight: 700, italic: true } as const;
const FONT_LABEL = { weight: 500, italic: false } as const;

/** The shoe emblem's tints (`--shoe-0..7` in tokens.css), light and dark variants, for a card that cannot read CSS variables. */
const SHOE_TINTS: readonly (readonly [string, string])[] = [
  ["#4f7fd0", "#7da3ee"], ["#d96f52", "#ee8d72"], ["#4f9a68", "#7fcf98"], ["#d1a237", "#e5c35e"],
  ["#8a6cc4", "#ae93e6"], ["#3a9a9a", "#6fd3c4"], ["#c9648c", "#ec8fb2"], ["#6b7a8c", "#9aa8ba"],
];

const f = (value: number) => Math.round(value * 10) / 10;
const clamp01 = (value: number) => value > 0 ? Math.min(1, value) : 0;
const km = (meters: number) => formatNumber(Math.round(meters / 100) / 10);
const tag = (name: string, body: string) => `<g data-shoe="${name}">${body}</g>`;

/** The shoe's photo (a `data:` URL) in a rounded square, or its emblem when there is none. Shared by the Shoe Card and the Year Wrap. */
export function shoeArt({ shoeId, photoHref, theme, x, y, side }: { shoeId: string; photoHref: string | null; theme: ColorTheme; x: number; y: number; side: number }): string {
  if (photoHref) {
    return `<defs><clipPath id="shoe-clip"><rect x="${f(x)}" y="${f(y)}" width="${f(side)}" height="${f(side)}" rx="36"/></clipPath></defs>`
      + `<image href="${escapeXml(photoHref)}" x="${f(x)}" y="${f(y)}" width="${f(side)}" height="${f(side)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#shoe-clip)"/>`;
  }
  const tint = SHOE_TINTS[shoeTint(shoeId)]![theme.tone === "dark" ? 1 : 0];
  const scale = side * .72 / 46;
  const ox = x + side * .14, oy = y + side * .14;
  return `<rect x="${f(x)}" y="${f(y)}" width="${f(side)}" height="${f(side)}" rx="36" fill="${tint}" fill-opacity=".18"/>`
    + `<g transform="translate(${f(ox)} ${f(oy)}) scale(${f(scale)})"><path d="M6 31V18l8 2.5c2 3.5 5 4.5 8.5 4.5l9 2c4.5 1 8 3 8.5 7H6Z" fill="${tint}"/><path d="M5 34h36v4.5H5Z" fill="${theme.ink}" fill-opacity=".85"/></g>`;
}

/** Pure: Shoe Card model + options + context -> SVG string. The preview, the PNG and the video frames all come from here. */
export function renderShoeCardSvg(model: ShoeCardModel, options: ShoeCardOptions, ctx: ShoeCardRenderContext): string {
  const { measure } = ctx;
  const { width: W, height: H } = SHARE_SIZES[options.size];
  const theme: ColorTheme = COLOR_THEMES[options.themeId];
  const { show } = options;
  const kit = SUMMARY_STYLES[options.style];
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const countK = clamp01(q * 1.25);
  const grow = (i: number, n: number) => clamp01(q * 1.6 - (i / Math.max(n, 1)) * .6);
  const compact = H < 1400;
  const inner = W - 2 * MARGIN;
  const bare = options.background !== "theme" && !(options.background === "transparent" && ctx.opaque);
  const body: string[] = [];
  let order = 0;
  const reveal = (at: number) => { body.push(enter(progress, order++, body.splice(at).join(""))); };
  let y = TOP;

  {
    const at = body.length;
    const head = fitText("SHOE", FONT_NUMBER, 34, inner, measure, .6);
    body.push(tag("header", textElement({ x: MARGIN, y: y + 34, text: head.text, size: head.size, fill: theme.accent, weight: 700, italic: true })));
    reveal(at);
    y += 34 + (compact ? 30 : 56);
  }

  if (show.photo) {
    const at = body.length;
    const side = Math.min(inner, compact ? 420 : 560);
    const x = MARGIN + (inner - side) / 2;
    const plate = kit.cell?.(theme, x, y, side, side) ?? "";
    const art = shoeArt({ shoeId: model.shoeId, photoHref: ctx.photoHref, theme, x, y, side });
    body.push(tag("photo", plate + art));
    reveal(at);
    y += side + (compact ? 36 : 60);
  }

  if (show.name) {
    const at = body.length;
    const name = fitText(model.displayName, FONT_NUMBER, 76, inner, measure, .5);
    body.push(tag("name", textElement({ x: MARGIN, y: y + 62, text: name.text, size: name.size, fill: theme.ink, weight: 700, italic: true })));
    reveal(at);
    y += 62 + (compact ? 28 : 44);
  }

  if (show.retired && model.retired) {
    const at = body.length;
    const label = model.retiredAt ? `ปลดระวาง · ${thaiDay(model.retiredAt, true)}` : "ปลดระวาง";
    const text = fitText(label, FONT_LABEL, 34, inner - 56, measure, .6);
    const w = measure(text.text, { ...FONT_LABEL, size: text.size }) + 56;
    body.push(tag("retired",
      `<rect x="${MARGIN}" y="${f(y)}" width="${f(w)}" height="64" rx="32" fill="${theme.accent2}" fill-opacity=".22" stroke="${theme.accent2}" stroke-width="2"/>`
      + textElement({ x: MARGIN + 28, y: y + 44, text: text.text, size: text.size, fill: theme.ink, weight: 500 })));
    reveal(at);
    y += 64 + (compact ? 28 : 44);
  }

  if (show.distance) {
    const at = body.length;
    const big = kit.bigSize;
    const unitW = measure("กม.", { ...FONT_LABEL, size: 56 });
    const final = km(model.totalDistanceMeters);
    const fitted = fitNumber(final, FONT_NUMBER, big, inner - unitW - 24, measure);
    const counted = countFit(final, countK, FONT_NUMBER, fitted.size, measure);
    const base = y + big * .78;
    body.push(tag("distance",
      textElement({ x: MARGIN - 6, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true })
      + textElement({ x: W - MARGIN, y: base, text: "กม.", size: 56, fill: theme.muted, weight: 500, anchor: "end" })));
    reveal(at);
    y = base + (compact ? 40 : 70);
  }

  const stats: { stat: string; label: string; value: string; unit: string; counts: boolean }[] = [];
  if (show.count) stats.push({ stat: "count", label: "ครั้ง", value: String(model.runCount), unit: "", counts: true });
  if (show.pace && model.paceSecondsPerKm !== null) stats.push({ stat: "pace", label: "เพซเฉลี่ย", value: formatPaceTick(model.paceSecondsPerKm), unit: "/กม.", counts: false });
  if (stats.length > 0) {
    const cols = Math.min(stats.length, 2);
    const cw = inner / cols;
    for (const [i, stat] of stats.entries()) {
      const at = body.length;
      const cx = MARGIN + (i % cols) * cw;
      const unitW = stat.unit ? measure(stat.unit, { ...FONT_LABEL, size: 34 }) + 10 : 0;
      const fitted = fitNumber(stat.value, FONT_NUMBER, 58, cw - 24 - unitW, measure);
      const counted = stat.counts ? countFit(stat.value, countK, FONT_NUMBER, fitted.size, measure) : fitted;
      const label = fitText(stat.label, FONT_LABEL, 32, cw - 24, measure, .6);
      let markup = textElement({ x: cx, y: y + 40, text: label.text, size: label.size, fill: theme.muted, weight: 500 })
        + textElement({ x: cx, y: y + 100, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true });
      if (stat.unit) markup += textElement({ x: cx + measure(stat.value, { ...FONT_NUMBER, size: fitted.size }) + 10, y: y + 100, text: stat.unit, size: 34, fill: theme.accent, weight: 500 });
      body.push(tag(stat.stat, markup));
      reveal(at);
    }
    y += 130 + (compact ? 10 : 30);
  }

  const rows: { stat: string; label: string; value: string }[] = [];
  if (show.dates && model.firstDate !== null && model.latestDate !== null) {
    rows.push({ stat: "dates", label: "ช่วงที่ใช้", value: model.firstDate === model.latestDate ? thaiDay(model.firstDate, true) : `${thaiDay(model.firstDate, true)} – ${thaiDay(model.latestDate, true)}` });
  }
  if (show.longest && model.longest !== null) {
    rows.push({ stat: "longest", label: "วิ่งไกลสุด", value: `${km(model.longest.distanceMeters)} กม.${model.longest.date ? ` · ${thaiDay(model.longest.date, true)}` : ""}` });
  }
  for (const row of rows) {
    const at = body.length;
    const label = fitText(row.label, FONT_LABEL, 32, inner * .3, measure, .6);
    const labelW = measure(label.text, { ...FONT_LABEL, size: label.size });
    const value = fitText(row.value, FONT_LABEL, 38, inner - labelW - 32, measure, .6);
    body.push(tag(row.stat,
      textElement({ x: MARGIN, y: y + 44, text: label.text, size: label.size, fill: theme.muted, weight: 500 })
      + textElement({ x: W - MARGIN, y: y + 44, text: value.text, size: value.size, fill: theme.ink, weight: 500, anchor: "end" })));
    reveal(at);
    y += 76;
  }
  if (rows.length > 0) y += compact ? 10 : 30;

  if (show.runTypes && model.runTypes.length > 0) {
    const at = body.length;
    const types = model.runTypes;
    const total = types.reduce((sum, t) => sum + t.distanceMeters, 0);
    const share = (t: (typeof types)[number]) => total > 0 ? t.distanceMeters / total : 1 / types.length;
    const colour = (t: (typeof types)[number]) => escapeXml(runTypeTones(t.color)[theme.tone].layer);
    let markup = "";
    let x = MARGIN;
    for (const [i, type] of types.entries()) {
      const full = share(type) * inner;
      const w = Math.max(0, full - (types.length > 1 ? 4 : 0)) * grow(i, types.length);
      markup += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="26" rx="${f(Math.min(13, kit.barRadius(w)))}" fill="${colour(type)}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`;
      x += full;
    }
    const legendTop = y + 70;
    const colW = inner / 2;
    const shown = types.slice(0, MAX_LEGEND);
    for (const [i, type] of shown.entries()) {
      const cx = MARGIN + (i % 2) * colW;
      const cy = legendTop + Math.floor(i / 2) * 50;
      const label = fitText(`${type.name} · ${km(type.distanceMeters)} กม.`, FONT_LABEL, 30, colW - 56, measure, .6);
      markup += `<circle cx="${f(cx + 10)}" cy="${f(cy - 10)}" r="10" fill="${colour(type)}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`
        + textElement({ x: cx + 32, y: cy, text: label.text, size: label.size, fill: theme.ink, weight: 500 });
    }
    body.push(tag("runTypes", markup));
    reveal(at);
    y = legendTop + Math.ceil(shown.length / 2) * 50 + 30;
  }

  // Content taller than the frame minus the Brand Mark band scales uniformly, top-anchored, horizontally centred.
  const band = show.brand ? 140 : 80;
  const natural = y - TOP;
  const fit = Math.min(1, (H - band - TOP) / natural);
  const bottom = TOP + natural * fit;
  const fitted = fit < 1
    ? `<g data-shoe-content="" data-fit="${fit.toFixed(4)}" data-bottom="${f(bottom)}" transform="translate(${f(W / 2 * (1 - fit))} ${f(TOP * (1 - fit))}) scale(${fit.toFixed(4)})">${body.join("")}</g>`
    : `<g data-shoe-content="" data-fit="1" data-bottom="${f(bottom)}">${body.join("")}</g>`;

  let brand = "";
  if (show.brand) {
    const text = fitText(BRAND_MARK, FONT_LABEL, 28, inner, measure, .7);
    brand = enter(progress, order, tag("brand", textElement({ x: W / 2, y: H - 76, text: text.text, size: text.size, fill: theme.muted, weight: 500, anchor: "middle" })));
  }

  const shadow = options.background === "photo"
    ? '<filter id="shoe-text-shadow" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="3" stdDeviation="8" flood-color="#000" flood-opacity=".55"/></filter>'
    : "";
  const foreground = fitted + brand;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs><style>${ctx.fontFaceCss ?? ""}</style>${shadow}</defs>`
    + kit.backdrop(theme, W, H, bare)
    + (shadow ? `<g filter="url(#shoe-text-shadow)">${foreground}</g>` : foreground)
    + "</svg>";
}
