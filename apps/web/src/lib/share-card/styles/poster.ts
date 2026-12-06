import { svgDocument, textElement, type TextSpec } from "../draw";
import type { ShareCardModel } from "../model";
import type { MetricView } from "../metrics";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { countFit, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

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
/** Best-reading ink on `fill`: a theme colour when it is legible, else plain black/white. */
function onColor(fill: string, ...candidates: string[]): string {
  const ranked = [...candidates, "#0b0b0b", "#ffffff"].sort((a, b) => contrast(fill, b) - contrast(fill, a));
  return ranked.find((c) => contrast(fill, c) >= 4.5) ?? ranked[0]!;
}

const ICONS: Record<string, string> = {
  timer: '<circle cx="12" cy="13.5" r="8" fill="none" stroke-width="2.4"/><path d="M12 8.5v5l3 2M9.5 2.5h5" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  pace: '<path d="M3.5 18a8.5 8.5 0 1 1 17 0M12 18l4.5-5.5" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  heartRate: '<path d="M12 20.5s-8-4.8-8-10.6A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 8 2.7c0 5.800-8 10.600-8 10.600Z" fill="none" stroke-width="2.4" stroke-linejoin="round"/>',
  elevationGain: '<path d="M2.5 19.5 9 8l4 6.500 2.500-4 6 9Z" fill="none" stroke-width="2.4" stroke-linejoin="round"/>',
  distance: '<circle cx="15" cy="4" r="2.4"/><path d="M13 8 10 12.5 13.5 15.5 12 21M10 12.5 5.5 13.5M13.5 15.5 18 17.5M13 8 17 11 20.5 10" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
};
const icon = (metric: string, x: number, y: number, size: number, color: string) =>
  `<g transform="translate(${f(x)} ${f(y)}) scale(${f(size / 24)})" fill="${color}" stroke="${color}">${ICONS[metric] ?? '<circle cx="12" cy="12" r="5"/>'}</g>`;

/** textElement plus extra raw attributes (letter-spacing, stroke). */
const tx = (spec: TextSpec, extra = "") => textElement(spec).replace("<text ", `<text ${extra} `);
const spacing = (ls: number) => `letter-spacing="${f(ls)}"`;

interface Box { x: number; y: number; w: number; h: number }

/** Tracked label that shrinks (size and tracking together) until it fits. */
function tracked(spec: Omit<TextSpec, "size"> & { size: number; ls: number; maxWidth: number; shown?: { text: string; scale: number } }, measure: TextMeasure): string {
  const { ls, maxWidth, shown, ...rest } = spec;
  const fitted = fitText(rest.text, { weight: rest.weight, italic: rest.italic ?? false }, rest.size, maxWidth - ls * rest.text.length, measure, .6);
  const k = fitted.size / rest.size;
  // `shown` is a counted stand-in for the text (already shrunk to its own width); the fit follows the final text so nothing resizes while counting.
  const counting = shown !== undefined && fitted.text === rest.text;
  return tx({ ...rest, text: counting ? shown.text : fitted.text, size: counting ? fitted.size * shown.scale : fitted.size }, spacing(ls * k));
}
const trackedWidth = (text: string, size: number, ls: number, weight: 500 | 700, italic: boolean, measure: TextMeasure) =>
  measure(text, { weight, italic, size }) + ls * text.length;

/** The big integer drawn as three concentric outlines so it reads as running-track lanes. */
function numeral(text: string, box: Box, model: ShareCardModel, measure: TextMeasure, k = 1): string {
  const { accent } = model.theme;
  const ls = .07;
  const stroke = .14;
  const base = measure(text, { weight: 700, italic: true, size: 100 }) + ls * 100 * text.length;
  const bySize = Math.min(box.h / .86, ((box.w - stroke * 100) / base) * 100);
  const s = Math.max(40, bySize);
  const counted = countFit(text, k, { weight: 700, italic: true }, s, measure);
  const x = box.x + stroke * s / 2;
  const y = box.y + box.h / 2 + s * .36;
  const layers: [string, number][] = [[accent, stroke], [model.theme.background, stroke * .68], [accent, stroke * .34]];
  return layers.map(([color, w]) =>
    tx({ x, y, text: counted.text, size: counted.size, fill: "none", weight: 700, italic: true }, `${spacing(ls * counted.size)} stroke="${color}" stroke-width="${f(w * counted.size)}" stroke-linejoin="round"`),
  ).join("");
}

function plus(x: number, y: number, size: number, ink: string, mark: string): string {
  const arm = size * .46, t = size * .1;
  return `<rect x="${f(x)}" y="${f(y)}" width="${f(size)}" height="${f(size)}" fill="${ink}"/>`
    + `<rect x="${f(x + size / 2 - arm / 2)}" y="${f(y + size / 2 - t / 2)}" width="${f(arm)}" height="${f(t)}" fill="${mark}"/>`
    + `<rect x="${f(x + size / 2 - t / 2)}" y="${f(y + size / 2 - arm / 2)}" width="${f(t)}" height="${f(arm)}" fill="${mark}"/>`;
}

/** Solid accent block: first item big, the rest as ruled rows with an icon and a tracked label. */
function infoBlock(items: MetricView[], box: Box, model: ShareCardModel, measure: TextMeasure, kOf: (view: MetricView) => number): string {
  const { accent, background, ink } = model.theme;
  const fg = onColor(accent, background, ink);
  const P = Math.min(40, box.w * .07);
  const innerX = box.x + P, innerW = box.w - 2 * P;
  const parts = [`<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" fill="${accent}"/>`];
  if (items.length === 0) return parts.join("");
  const rest = items.length - 1;
  const inner = box.h - 2 * P;
  const rh = rest > 0 ? Math.min(96, inner * .5 / rest) : 0;
  const heroH = inner - rest * rh;
  const [first, ...others] = items as [MetricView, ...MetricView[]];

  const labelSize = Math.min(26, heroH * .22);
  parts.push(icon(first.metric, innerX, box.y + P + labelSize * .1, labelSize * 1.1, fg));
  parts.push(tx({ x: innerX + labelSize * 1.1 + 14, y: box.y + P + labelSize * .95, text: first.label, size: labelSize, fill: fg, weight: 500 }, spacing(labelSize * .16)));
  const unitSize = (s: number) => s * .3;
  const heroUnit = first.unit && first.value !== "—" ? first.unit : "";
  const vSize0 = Math.min(220, (heroH - labelSize * 1.5) * 1.0);
  const unitW0 = heroUnit ? measure(heroUnit, { weight: 500, italic: false, size: unitSize(vSize0) }) + 14 : 0;
  const hv = fitNumber(first.value, { weight: 700, italic: true }, vSize0, innerW - unitW0, measure);
  const hvW = measure(hv.text, { weight: 700, italic: true, size: hv.size });
  const heroCount = countFit(hv.text, kOf(first), { weight: 700, italic: true }, hv.size, measure);
  parts.push(tx({ x: innerX, y: box.y + P + heroH - 16, text: heroCount.text, size: heroCount.size, fill: fg, weight: 700, italic: true }));
  if (heroUnit) parts.push(tx({ x: innerX + hvW + 14, y: box.y + P + heroH - 16, text: heroUnit, size: unitSize(hv.size), fill: fg, weight: 500 }));

  for (const [index, item] of others.entries()) {
    const y0 = box.y + P + heroH + index * rh;
    parts.push(`<rect x="${f(innerX)}" y="${f(y0)}" width="${f(innerW)}" height="${f(Math.max(2, rh * .03))}" fill="${fg}" fill-opacity=".35"/>`);
    const ic = rh * .42, mid = y0 + rh / 2;
    parts.push(icon(item.metric, innerX, mid - ic / 2, ic, fg));
    const vx = innerX + ic + 18;
    const lSize = Math.min(22, rh * .26);
    const lW = trackedWidth(item.label, lSize, lSize * .14, 500, false, measure);
    const unit = item.unit && item.value !== "—" ? item.unit : "";
    const vSize = rh * .56;
    const uW = unit ? measure(unit, { weight: 500, italic: false, size: vSize * .45 }) + 10 : 0;
    const v = fitNumber(item.value, { weight: 700, italic: true }, vSize, Math.max(40, innerW - ic - 18 - lW - 16 - uW), measure);
    const vW = measure(v.text, { weight: 700, italic: true, size: v.size });
    const counted = countFit(v.text, kOf(item), { weight: 700, italic: true }, v.size, measure);
    parts.push(tx({ x: vx, y: mid + vSize * .34, text: counted.text, size: counted.size, fill: fg, weight: 700, italic: true }));
    if (unit) parts.push(tx({ x: vx + vW + 10, y: mid + vSize * .34, text: unit, size: vSize * .45, fill: fg, weight: 500 }));
    parts.push(tx({ x: innerX + innerW, y: mid + lSize * .35, text: item.label, size: lSize, fill: fg, weight: 500, anchor: "end" }, spacing(lSize * .14)));
  }
  return parts.join("");
}

function splitsRow(splits: NonNullable<ShareCardModel["splits"]>, box: Box, model: ShareCardModel, measure: TextMeasure, drawn = 1): string {
  if (splits.length === 0) return "";
  const { ink, muted, accent } = model.theme;
  const column = box.w / splits.length;
  const parts = [`<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(drawn < 1 ? box.w * drawn : box.w)}" height="3" fill="${ink}" fill-opacity=".3"/>`];
  for (const [index, split] of splits.entries()) {
    const shown = splitShown(splits, drawn, index);
    if (!(shown > 0)) continue;
    const left = box.x + index * column;
    const last = index === splits.length - 1;
    const maxWidth = column - 16;
    const item = [`<rect x="${f(left)}" y="${f(box.y - 3)}" width="${f(Math.min(56, column * .4))}" height="9" fill="${last ? accent : ink}"/>`];
    item.push(tracked({ x: left, y: box.y + 50, text: split.label, size: 26, fill: muted, weight: 500, ls: 4, maxWidth }, measure));
    const time = fitNumber(split.time, { weight: 700, italic: true }, 48, maxWidth, measure);
    item.push(tx({ x: left, y: box.y + 50 + 6 + time.size * .9, text: time.text, size: time.size, fill: last ? accent : ink, weight: 700, italic: true }));
    parts.push(fade(shown, item.join("")));
  }
  return parts.join("");
}

const band = (W: number, yl: number, yr: number, thick: number, fill: string, opacity: number) =>
  `<polygon points="0,${f(yl)} ${W},${f(yr)} ${W},${f(yr + thick)} 0,${f(yl + thick)}" fill="${fill}" fill-opacity="${opacity}"/>`;

function render(model: ShareCardModel, ctx: Parameters<ShareStyle["render"]>[1]): string {
  const { measure } = ctx;
  const { width: W, height: H, size, theme, backdrop } = model;
  const { accent, surface, ink, muted, background } = theme;
  const square = size === "square";
  const M = size === "story" ? 64 : square ? 56 : 64;
  const top = size === "story" ? 120 : M;
  const bottom = size === "story" ? 120 : M;
  const cw = W - 2 * M;
  const g = size === "story" ? 56 : size === "portrait" ? 40 : 32;
  const headerH = size === "story" ? 190 : size === "portrait" ? 170 : 150;
  const splitsH = model.splits && model.splits.length > 0 ? 120 : 0;
  const brandH = model.brandMark ? 44 : 0;

  const first = model.hero[0];
  const items = [...model.hero.slice(1), ...model.secondary].filter((m) => m.value !== "—").slice(0, 4);
  const numericInt = first && /^\d+(\.\d+)?$/.test(first.value) ? first.value.split(".")[0]! : null;
  const bigText = numericInt ?? first?.value ?? model.title.toUpperCase();
  const distanceLine = first && first.value !== "—" ? `${first.value}${first.unit ? ` ${first.unit.toUpperCase()}` : ""}` : "";

  const regionTop = top + headerH;
  const regionBottom = H - bottom - brandH - (splitsH ? splitsH + g : 0);
  const R = regionBottom - regionTop;
  const inkSize = Math.min(120, square ? 104 : 120);

  const parts: string[] = [];
  // Share Video: blocks rise in one after another, then the route draws, numbers count and splits are reached.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const kOf = (view: MetricView) => momentK(model, view.metric, drawn);
  const seal = (order: number, from: number) => { parts.push(enter(progress, order, parts.splice(from).join(""))); };
  const planeFill = backdrop === "theme" ? 1 : .55;

  // geometry first, so the planes can cross the numeral zone
  let A: Box, B: Box, C: Box;
  const heroRows = numericInt !== null && distanceLine ? 64 : 0;
  if (square) {
    const Bw = Math.min(450, cw * .47);
    const Lw = cw - Bw - g;
    B = { x: M + Lw + g, y: regionTop, w: Bw, h: R };
    const cH = route(model) ? Math.max(inkSize, R * .3) : inkSize;
    A = { x: M, y: regionTop, w: Lw, h: R - cH - g - heroRows };
    C = { x: M, y: regionTop + R - cH, w: Lw, h: cH };
  } else {
    const hasRoute = route(model);
    const bh = Math.min(R * .5, size === "story" ? 640 : 460);
    const bw = hasRoute ? cw * .6 : cw;
    A = { x: M, y: regionTop, w: cw, h: R - bh - g - heroRows };
    B = { x: M, y: regionTop + R - bh, w: bw, h: bh };
    C = { x: M + bw + g, y: B.y, w: cw - bw - g, h: bh };
  }
  const numBox: Box = { ...A };
  const labelY = A.y + A.h + (heroRows ? 52 : 0);

  const bandThick = A.h * .34;
  const yl = A.y + A.h * (square ? 1.05 : .92), yr = A.y + A.h * .02;
  parts.push(band(W, yl, yr, bandThick, accent, .16));
  parts.push(band(W, yl + bandThick + 22, yr + bandThick + 22, bandThick * .5, surface, planeFill));
  parts.push(`<line x1="0" y1="${f(yl + bandThick * 1.9 + 44)}" x2="${W}" y2="${f(yr + bandThick * 1.9 + 44)}" stroke="${accent}" stroke-opacity=".6" stroke-width="6"/>`);
  parts.push(`<polygon points="${W},${H} ${f(W * .72)},${H} ${W},${f(H * .8)}" fill="${accent}" fill-opacity=".1"/>`);

  // header: tracked hashtags left, >UNIT + date right
  const headerAt = parts.length;
  const tag = first && first.value !== "—" && first.unit === "km" && numericInt !== null ? `#${numericInt}K` : `#${(first?.label ?? "RUN").replace(/\s+/g, "")}`;
  const unitMark = first?.unit ? `>${first.unit.toUpperCase()}` : ">GO";
  const markSize = square ? 52 : 64;
  const unitW = trackedWidth(unitMark, markSize, markSize * .08, 700, true, measure);
  parts.push(tracked({ x: M, y: top + markSize * .85, text: tag, size: markSize, fill: accent, weight: 700, italic: true, ls: markSize * .08, maxWidth: cw - unitW - 40 }, measure));
  parts.push(tx({ x: W - M, y: top + markSize * .85, text: unitMark, size: markSize, fill: accent, weight: 700, italic: true, anchor: "end" }, spacing(markSize * .08)));
  const titleTag = `#${model.title.toUpperCase().replace(/\s+/g, "")}`;
  const sub = square ? 28 : 34;
  const dateW = model.date ? trackedWidth(model.date, 28, 4, 500, false, measure) : 0;
  parts.push(tracked({ x: M, y: top + markSize * .85 + sub * 1.7, text: titleTag, size: sub, fill: ink, weight: 500, ls: sub * .18, maxWidth: cw - dateW - 40 }, measure));
  if (model.date) parts.push(tx({ x: W - M, y: top + markSize * .85 + sub * 1.7, text: model.date, size: 28, fill: muted, weight: 500, anchor: "end" }, spacing(4)));
  seal(0, headerAt);

  // numeral + full distance line
  const numeralAt = parts.length;
  parts.push(numeral(bigText, numBox, model, measure, first ? kOf(first) : 1));
  if (heroRows && distanceLine) {
    const line = countFit(first!.value, kOf(first!), { weight: 700, italic: true }, 52, measure);
    parts.push(tracked({ x: A.x, y: labelY, text: distanceLine, size: 52, fill: ink, weight: 700, italic: true, ls: 4, maxWidth: A.w, shown: { text: `${line.text}${first!.unit ? ` ${first!.unit.toUpperCase()}` : ""}`, scale: line.size / 52 } }, measure));
  }
  seal(1, numeralAt);

  const infoAt = parts.length;
  parts.push(infoBlock(items, B, model, measure, kOf));
  seal(2, infoAt);

  const markInk = contrast(ink, accent) >= 2.5 ? accent : background;
  const routeAt = parts.length;
  if (square) {
    const routeBox = { x: C.x, y: C.y, width: C.w - inkSize - g, height: C.h };
    if (model.route && model.route.length > 0) parts.push(routeMap(model.route, routeBox, 7, mapLayer(model)), routeElements(model.route, mapRouteBox(routeBox, mapLayer(model)), { line: ink, start: accent, end: ink }, 7, drawn));
    parts.push(plus(C.x + C.w - inkSize, C.y + C.h - inkSize, inkSize, ink, markInk));
  } else if (model.route && model.route.length > 0) {
    const routeBox = { x: C.x, y: C.y, width: C.w, height: C.h - inkSize - g };
    parts.push(routeMap(model.route, routeBox, 8, mapLayer(model)), routeElements(model.route, mapRouteBox(routeBox, mapLayer(model)), { line: ink, start: accent, end: ink }, 8, drawn));
    parts.push(plus(C.x + C.w - inkSize, C.y + C.h - inkSize, inkSize, ink, markInk));
  } else {
    parts.push(plus(B.x + B.w - inkSize, B.y - inkSize / 2, inkSize, ink, markInk));
  }
  seal(3, routeAt);

  if (splitsH && model.splits) parts.push(enter(progress, 4, splitsRow(model.splits, { x: M, y: regionBottom + g, w: cw, h: splitsH }, model, measure, drawn)));
  if (model.brandMark) {
    parts.push(enter(progress, 4, tracked({ x: M, y: H - bottom + (size === "story" ? 6 : 0) - 4, text: model.brandMark, size: 24, fill: muted, weight: 500, ls: 2, maxWidth: cw }, measure)));
  }
  return svgDocument(model, ctx, parts.join(""));
}

const route = (model: ShareCardModel) => model.route !== null && model.route.length > 0;

export const poster: ShareStyle = { id: "poster", name: "Poster", render };
