import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import type { MetricView } from "../metrics";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { drawSplits } from "./parts/splits";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareRenderContext, ShareStyle } from "./index";

const PROFILE: Record<ShareSize, { margin: number; row: number; pill: number; brand: number; gap: number; top: number; title: number; splits: number; bottom: number }> = {
  story: { margin: 56, row: 120, pill: 116, brand: 56, gap: 24, top: 150, title: 58, splits: .9, bottom: 64 },
  portrait: { margin: 56, row: 96, pill: 100, brand: 48, gap: 22, top: 84, title: 48, splits: .72, bottom: 48 },
  square: { margin: 48, row: 72, pill: 88, brand: 42, gap: 18, top: 56, title: 38, splits: .5, bottom: 30 },
};

const f = (value: number) => Math.round(value * 10) / 10;

function luminance(hex: string): number {
  const digits = hex.replace("#", "");
  const full = digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(full.slice(at, at + 2), 16) / 255;
    return channel <= .03928 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};
const bestOn = (ground: string, options: string[]) => options.reduce((best, c) => (contrast(c, ground) > contrast(best, ground) ? c : best));

// 24px line icons; "@" is replaced by the ink colour for the few filled parts.
const ICONS: Record<string, string> = {
  distance: '<path d="M12 21.5s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11Z"/><circle cx="12" cy="10.5" r="2.3"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5v-4M9.5 2.5h5M12 6V2.5M18.5 6.5l1.5-1.5"/>',
  pace: '<circle cx="15" cy="4" r="2.4" fill="@"/><path d="M13 8 10 12.5 13.5 15.5 12 21M10 12.5 5.5 13.5M13.5 15.5 18 17.5M13 8 17 11 20.5 10"/>',
  heartRate: '<path d="M12 20.5C5 15.5 3 12 3 8.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 1.8c0 3.2-2 6.7-9 11.7Z"/>',
  elevationGain: '<path d="M2.5 19.5 9.5 7l4 7 2-3.5 6 9Z"/>',
  power: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6Z"/>',
  cadence: '<path d="M8 3.5c-2 0-3 2-3 4.5s1 4 3 4 2.5-1 2.5-2.5V5.5C10.5 4.3 9.5 3.5 8 3.5ZM8 15.5v1.5M16 11.5c2 0 3 2 3 4.5s-1 4-3 4-2.5-1-2.5-2.5v-3.5c0-1.2 1-2.5 2.5-2.5Z"/>',
  arrow: '<path d="M6 18 18 6M9 6h9v9"/>',
};
const icon = (name: string, x: number, y: number, size: number, color: string) =>
  `<g transform="translate(${f(x)} ${f(y)}) scale(${f(size / 24)})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${(ICONS[name] ?? "").replaceAll("@", color)}</g>`;

const UNIT_WORDS: Record<string, string> = { km: "Kilometers", mi: "Miles" };
const sentence = (text: string) => { const lower = text.toLocaleLowerCase("en-US"); return lower.charAt(0).toLocaleUpperCase("en-US") + lower.slice(1); };

function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme, backdrop } = model;
  const p = PROFILE[model.size];
  const m = p.margin, inner = width - 2 * m;
  const parts: string[] = [];
  // Share Video: blocks rise in one after another, then the route draws, numbers count and splits are reached.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const count = (view: MetricView, text: string, size: number) => countFit(text, momentK(model, view.metric, drawn), { weight: 700, italic: true }, size, measure);
  const seal = (order: number, from: number) => { parts.push(enter(progress, order, parts.splice(from).join(""))); };
  const onAccent = bestOn(theme.accent, [theme.background, theme.ink]);
  const onInk = bestOn(theme.ink, [theme.background, theme.surface]);

  const hero = model.hero[0] ?? null;
  const rows = [...model.hero.slice(1), ...model.secondary];
  const splitsH = model.splits && model.splits.length > 0 ? 150 * p.splits : 0;
  const pad = p.row * .22;

  // Bottom-up layout: brand, pill, sheet.
  const showBrandUnder = !!model.brandMark && !!model.date;
  let y = height - p.bottom;
  if (showBrandUnder) y -= p.brand;
  const brandY = height - p.bottom;
  const pillY = y - p.pill;
  y = pillY - p.gap;
  const sheetH = rows.length > 0 || splitsH > 0 ? pad * 2 + rows.length * p.row + (splitsH > 0 ? (rows.length > 0 ? pad * .8 : 0) + splitsH : 0) : 0;
  const sheetY = y - sheetH;
  const groundBottom = sheetH > 0 ? sheetY : pillY;

  // Upper ground: title top-left, giant number bottom-anchored above the sheet.
  const titleSize = p.title;
  const title = fitText(model.title, { weight: 500, italic: false }, titleSize, inner, measure, .6);
  const titleBottom = p.top + titleSize;
  const unitWord = hero && hero.value !== "—" ? (UNIT_WORDS[hero.unit] ?? sentence(hero.label)) : "";
  let heroSize = 0, numBase = 0, unitSize = 0, unitBase = 0;
  if (hero) {
    const blockBottom = groundBottom - p.gap * 1.6;
    const fit = fitNumber(hero.value, { weight: 700, italic: true }, 1000, inner, measure);
    unitSize = unitWord ? Math.min(52, Math.max(28, fit.size * .12)) : 0;
    const availH = blockBottom - titleBottom - p.gap * 1.5 - (unitWord ? unitSize + 18 : 0);
    heroSize = Math.min(fit.size, availH / .74, 420);
    unitSize = unitWord ? Math.min(52, Math.max(28, heroSize * .13)) : 0;
    unitBase = blockBottom;
    numBase = blockBottom - (unitWord ? unitSize + 22 : 0);
  }

  // Defs and quiet depth for the theme ground.
  parts.push(`<defs><radialGradient id="sh-glow" cx=".85" cy=".15" r=".9"><stop offset="0" stop-color="${theme.accent}" stop-opacity=".38"/><stop offset="1" stop-color="${theme.accent}" stop-opacity="0"/></radialGradient></defs>`);
  if (backdrop === "theme") {
    parts.push(`<rect width="${width}" height="${height}" fill="url(#sh-glow)"/>`);
    if (model.route && model.route.length > 1) {
      const box = { x: m, y: titleBottom + p.gap, width: inner, height: Math.max(0, groundBottom - titleBottom - p.gap * 2) };
      parts.push(routeMap(model.route, box, 30, mapLayer(model)));
      parts.push(`<g opacity=".16">${routeElements(model.route, mapRouteBox(box, mapLayer(model)), { line: theme.accent, start: theme.accent, end: theme.accent }, 30, drawn, false)}</g>`);
    }
  }

  const titleAt = parts.length;
  parts.push(textElement({ x: m, y: titleBottom - titleSize * .2, text: title.text, size: title.size, fill: theme.ink, weight: 500 }));
  seal(0, titleAt);
  if (hero) {
    const heroAt = parts.length;
    const num = fitNumber(hero.value, { weight: 700, italic: true }, heroSize, inner, measure);
    const counted = count(hero, num.text, num.size);
    parts.push(textElement({ x: m - heroSize * .03, y: numBase, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true }));
    if (unitWord) parts.push(textElement({ x: m + 4, y: unitBase, text: unitWord, size: unitSize, fill: backdrop === "theme" ? theme.muted : theme.ink, weight: 500 }));
    seal(1, heroAt);
  }

  // Sheet.
  if (sheetH > 0) {
    const sheetAt = parts.length;
    parts.push(`<rect x="${m}" y="${f(sheetY)}" width="${inner}" height="${f(sheetH)}" rx="${f(p.row * .36)}" fill="${theme.surface}" stroke="${theme.ink}" stroke-opacity=".08" stroke-width="2"/>`);
    const px = m + p.row * .36;
    const rx = m + inner - p.row * .36;
    const iconSize = p.row * .3;
    const labelSize = p.row * .27, valueSize = p.row * .42, unitSize2 = p.row * .24;
    for (const [i, row] of rows.entries()) {
      const top = sheetY + pad + i * p.row;
      const mid = top + p.row / 2;
      if (i > 0) parts.push(`<line x1="${f(px)}" y1="${f(top)}" x2="${f(rx)}" y2="${f(top)}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="1.5"/>`);
      parts.push(icon(row.metric, px, mid - iconSize / 2, iconSize, theme.muted));
      const labelX = px + iconSize + p.row * .2;
      const missing = row.value === "—";
      const unit = missing ? "" : row.unit;
      const unitW = unit ? measure(unit, { weight: 500, italic: false, size: unitSize2 }) + 10 : 0;
      const valueMax = rx - labelX - measure(sentence(row.label), { weight: 500, italic: false, size: labelSize }) - unitW - 24;
      const value = fitNumber(row.value, { weight: 700, italic: true }, valueSize, Math.max(60, valueMax), measure);
      parts.push(textElement({ x: labelX, y: mid + labelSize * .36, text: sentence(row.label), size: labelSize, fill: theme.muted, weight: 500 }));
      if (unit) parts.push(textElement({ x: rx, y: mid + value.size * .36, text: unit, size: unitSize2, fill: theme.muted, weight: 500, anchor: "end" }));
      const counted = count(row, value.text, value.size);
      parts.push(textElement({ x: rx - unitW, y: mid + value.size * .36, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true, anchor: "end" }));
    }
    if (splitsH > 0 && model.splits) {
      const top = sheetY + pad + rows.length * p.row + (rows.length > 0 ? pad * .8 : 0);
      if (rows.length > 0) parts.push(`<line x1="${f(px)}" y1="${f(top - pad * .4)}" x2="${f(rx)}" y2="${f(top - pad * .4)}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="1.5"/>`);
      parts.push(drawSplits(model.splits, { x: px, y: top - pad * .05, width: rx - px }, theme, measure, p.splits, drawn));
    }
    seal(2, sheetAt);
  }

  // Pill: date left, accent badge with route / arrow right.
  const pillAt = parts.length;
  const ph = p.pill;
  parts.push(`<rect x="${m}" y="${f(pillY)}" width="${inner}" height="${ph}" rx="${ph / 2}" fill="${theme.ink}"/>`);
  const badge = ph * .76, bx = m + inner - ph * .12 - badge, by = pillY + (ph - badge) / 2;
  parts.push(`<circle cx="${f(bx + badge / 2)}" cy="${f(by + badge / 2)}" r="${f(badge / 2)}" fill="${theme.accent}"/>`);
  if (model.route && model.route.length > 1) {
    const rb = { x: bx + badge * .12, y: by + badge * .12, width: badge * .76, height: badge * .76 };
    // The theme backdrop already carries the card's one map; on photo and transparent backgrounds the badge is the only route.
    const map = backdrop === "theme" ? undefined : mapLayer(model), layer = map && { ...map, ink: onAccent, muted: onAccent };
    parts.push(routeMap(model.route, rb, 4.5, layer));
    parts.push(routeElements(model.route, mapRouteBox(rb, layer), { line: onAccent, start: onAccent, end: onAccent }, 4.5, drawn));
  } else {
    parts.push(icon("arrow", bx + badge * .25, by + badge * .25, badge * .5, onAccent));
  }
  const pillText = model.date ?? model.brandMark;
  if (pillText) {
    const size = ph * .34;
    const t = fitText(pillText, { weight: 500, italic: false }, size, inner - badge - ph * .6, measure, .5);
    parts.push(textElement({ x: m + ph * .42, y: pillY + ph / 2 + t.size * .36, text: t.text, size: t.size, fill: onInk, weight: 500 }));
  }
  if (showBrandUnder && model.brandMark) {
    const t = fitText(model.brandMark, { weight: 500, italic: false }, p.brand * .5, inner, measure, .5);
    parts.push(textElement({ x: width / 2, y: brandY - p.brand * .2, text: t.text, size: t.size, fill: theme.muted, weight: 500, anchor: "middle" }));
  }
  seal(3, pillAt);

  return svgDocument(model, ctx, parts.join(""));
}

export const sheet: ShareStyle = { id: "sheet", name: "Sheet", render };
