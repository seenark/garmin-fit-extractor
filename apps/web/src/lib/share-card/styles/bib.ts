import { svgDocument, textElement, type TextSpec } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, graphemes, type TextMeasure } from "../text";
import { countFit, distanceAt, drawPhase, enter, momentK } from "../video";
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
/** Best-reading ink on `fill`: a theme colour when legible, else black/white. */
function onColor(fill: string, ...candidates: string[]): string {
  const ranked = [...candidates, "#0b0b0b", "#ffffff"].sort((a, b) => contrast(fill, b) - contrast(fill, a));
  return ranked.find((c) => contrast(fill, c) >= 4.5) ?? ranked[0]!;
}

/** textElement plus raw attributes (letter-spacing, opacity). */
const tx = (spec: TextSpec, extra = "") => textElement(spec).replace("<text ", `<text ${extra} `);
const TRACK = .14;

interface Profile {
  side: number; vert: number; radius: number;
  band: number; title: number; date: number;
  footer: number; hole: number; holeInset: number;
  splits: number; secondary: number; stubPad: number;
  gap: number; numberCap: number; timeCap: number; notch: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { side: 44, vert: 84, radius: 44, band: 204, title: 70, date: 30, footer: 100, hole: 20, holeInset: 58, splits: 128, secondary: 140, stubPad: 40, gap: 40, numberCap: 460, timeCap: 190, notch: 24 },
  portrait: { side: 40, vert: 52, radius: 40, band: 162, title: 58, date: 26, footer: 88, hole: 18, holeInset: 52, splits: 112, secondary: 120, stubPad: 32, gap: 30, numberCap: 330, timeCap: 130, notch: 22 },
  square: { side: 36, vert: 36, radius: 36, band: 128, title: 48, date: 24, footer: 72, hole: 15, holeInset: 42, splits: 96, secondary: 100, stubPad: 26, gap: 22, numberCap: 290, timeCap: 120, notch: 20 },
};

/** Label above, bold italic value with a smaller unit after it; everything fits `maxWidth`. */
function stat(m: MetricView, x: number, y: number, maxWidth: number, cap: number, labelSize: number, model: ShareCardModel, measure: TextMeasure, count: (view: MetricView, text: string, size: number) => { text: string; size: number }): { svg: string; height: number } {
  const { ink, muted } = model.theme;
  const unit = m.value === "—" ? "" : m.unit;
  const label = fitText(m.label.toUpperCase(), { weight: 500, italic: false }, labelSize, maxWidth, (t, o) => measure(t, o) + TRACK * o.size * graphemes(t).length, .6);
  const reserve = unit ? measure(unit, { weight: 700, italic: true, size: cap * .36 }) + cap * .14 : 0;
  const value = fitNumber(m.value, { weight: 700, italic: true }, cap, maxWidth - reserve, measure);
  const baseline = y + labelSize * 1.15 + 10 + value.size * .74;
  let svg = tx({ x, y: y + labelSize, text: label.text, size: label.size, fill: muted, weight: 500 }, `letter-spacing="${f(label.size * TRACK)}"`);
  const live = count(m, value.text, value.size);
  svg += textElement({ x, y: baseline, text: live.text, size: live.size, fill: ink, weight: 700, italic: true });
  if (unit) {
    const us = value.size * .36;
    svg += textElement({ x: x + measure(value.text, { weight: 700, italic: true, size: value.size }) + value.size * .14, y: baseline, text: unit, size: us, fill: muted, weight: 700, italic: true });
  }
  return { svg, height: labelSize * 1.15 + 10 + value.size * .74 };
}

function render(model: ShareCardModel, ctx: Parameters<ShareStyle["render"]>[1]): string {
  const { measure } = ctx;
  const { width: W, height: H, size, theme } = model;
  const { accent, surface, ink, muted } = theme;
  const P = PROFILE[size];
  const square = size === "square";

  const bx = P.side, by = P.vert, bw = W - 2 * P.side, bh = H - 2 * P.vert;
  const pad = square ? 40 : 56;
  const innerW = bw - 2 * pad;
  const cx = bx + pad;

  const splits = model.splits && model.splits.length > 0 ? model.splits : null;
  const secondary = model.secondary;
  const stubH = P.stubPad + (splits ? P.splits : 0) + (splits && secondary.length ? P.gap * .9 : 0) + (secondary.length ? P.secondary : 0) + (splits || secondary.length ? P.stubPad * .6 : 0);
  const perfY = by + bh - P.footer - stubH;

  const holes = [[bx + P.holeInset, by + P.holeInset], [bx + bw - P.holeInset, by + P.holeInset], [bx + P.holeInset, by + bh - P.holeInset], [bx + bw - P.holeInset, by + bh - P.holeInset]] as const;
  const r = P.radius, nr = P.notch;
  const outline = `M${bx + r} ${by}H${bx + bw - r}A${r} ${r} 0 0 1 ${bx + bw} ${by + r}V${perfY - nr}A${nr} ${nr} 0 0 0 ${bx + bw} ${perfY + nr}V${by + bh - r}A${r} ${r} 0 0 1 ${bx + bw - r} ${by + bh}H${bx + r}A${r} ${r} 0 0 1 ${bx} ${by + bh - r}V${perfY + nr}A${nr} ${nr} 0 0 0 ${bx} ${perfY - nr}V${by + r}A${r} ${r} 0 0 1 ${bx + r} ${by}Z`
    + holes.map(([hx, hy]) => `M${f(hx - P.hole)} ${f(hy)}a${P.hole} ${P.hole} 0 1 0 ${P.hole * 2} 0a${P.hole} ${P.hole} 0 1 0 ${-P.hole * 2} 0Z`).join("");
  const parts: string[] = [];
  // Share Video: blocks rise in one after another, then the route draws, numbers count and splits are reached.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const count = (view: MetricView, final: string, size: number) => countFit(final, momentK(model, view.metric, drawn), { weight: 700, italic: true }, size, measure);
  const seal = (order: number, from: number) => { parts.push(enter(progress, order, parts.splice(from).join(""))); };
  parts.push(`<defs><clipPath id="bib-clip"><path d="${outline}" clip-rule="evenodd"/></clipPath>`
    + `<pattern id="bib-grain" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r=".8" fill="${ink}" fill-opacity=".07"/><circle cx="5" cy="4.5" r=".6" fill="${ink}" fill-opacity=".05"/></pattern>`
    + `<pattern id="bib-grid" width="44" height="44" patternUnits="userSpaceOnUse"><path d="M44 0H0V44" fill="none" stroke="${ink}" stroke-opacity=".08" stroke-width="2"/></pattern></defs>`);

  // paper: shadow, sheet, grain, tinted stub, accent band
  parts.push(`<path d="${outline}" transform="translate(0 22)" fill="#000" fill-opacity=".22" fill-rule="evenodd"/>`);
  parts.push(`<path d="${outline}" transform="translate(0 8)" fill="#000" fill-opacity=".25" fill-rule="evenodd"/>`);
  parts.push(`<path d="${outline}" fill="${surface}" fill-rule="evenodd"/>`);
  parts.push(`<g clip-path="url(#bib-clip)"><rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="url(#bib-grain)"/>`
    + `<rect x="${bx}" y="${f(perfY)}" width="${bw}" height="${f(by + bh - perfY)}" fill="${accent}" fill-opacity=".1"/>`
    + `<rect x="${bx}" y="${by}" width="${bw}" height="${P.band}" fill="${accent}"/></g>`);
  parts.push(`<path d="${outline}" fill="none" stroke="${ink}" stroke-opacity=".3" stroke-width="3" fill-rule="evenodd"/>`);
  for (const [hx, hy] of holes) parts.push(`<circle cx="${f(hx)}" cy="${f(hy)}" r="${P.hole + 9}" fill="none" stroke="${hy < by + P.band ? onColor(accent, ink, surface) : ink}" stroke-opacity=".4" stroke-width="3"/>`);

  // band: title + date, centred between the top holes
  const bandAt = parts.length;
  const onAccent = onColor(accent, ink, surface);
  const bandText = bw - 2 * (P.holeInset + P.hole + 28);
  const title = fitText(model.title.toUpperCase(), { weight: 700, italic: true }, P.title, bandText, measure, .5);
  const dateGap = model.date ? P.date * .5 : 0;
  const stack = title.size * .74 + (model.date ? dateGap + P.date * .74 : 0);
  const titleY = by + (P.band - stack) / 2 + title.size * .74;
  parts.push(textElement({ x: bx + bw / 2, y: titleY, text: title.text, size: title.size, fill: onAccent, weight: 700, italic: true, anchor: "middle" }));
  if (model.date) parts.push(tx({ x: bx + bw / 2, y: titleY + dateGap + P.date * .74 + 4, text: model.date, size: P.date, fill: onAccent, weight: 500, anchor: "middle" }, `letter-spacing="${f(P.date * .18)}" fill-opacity=".85"`));
  seal(0, bandAt);

  // body blocks
  const [distance, ...rest] = model.hero;
  const hasRoute = !!model.route && model.route.length > 0;
  const bodyTop = by + P.band, bodyH = perfY - bodyTop;
  const labelSize = square ? 24 : 28;
  const numberText = distance?.value ?? "—";
  const num = fitNumber(numberText, { weight: 700, italic: true }, P.numberCap, innerW, measure);
  const capH = labelSize * 1.2 + 12;
  const blockA = capH + num.size * .76;
  const timeCap = P.timeCap;
  const sideBySide = size !== "story";
  const timeRows = rest.length;
  const timeW = sideBySide ? (innerW - P.gap) * (hasRoute ? .5 : 1) : innerW;
  const timeH = labelSize * 1.15 + 10 + Math.min(timeCap, timeCap) * .74;
  const stackedTime = sideBySide ? 0 : timeRows * timeH + Math.max(0, timeRows - 1) * P.gap * .6;
  const blocks = 1 + (sideBySide ? 1 : timeRows + (hasRoute ? 1 : 0));
  const fixed = blockA + stackedTime + (sideBySide && !hasRoute ? timeH * timeRows : 0);
  const pitch = hasRoute ? P.gap : (bodyH - fixed) / (blocks + 1);
  let cursor = bodyTop + (hasRoute ? P.gap + 4 : pitch);
  const flex = hasRoute ? bodyH - 2 * (P.gap + 4) - blockA - stackedTime - (sideBySide ? 0 : 0) - P.gap * (blocks - 1) : 0;

  // A: distance numeral
  const numAt = parts.length;
  const unit = distance && distance.value !== "—" ? distance.unit : "";
  const label = (distance?.label ?? "").toUpperCase();
  parts.push(tx({ x: cx, y: cursor + labelSize, text: label, size: labelSize, fill: muted, weight: 500 }, `letter-spacing="${f(labelSize * TRACK)}"`));
  const numW = measure(num.text, { weight: 700, italic: true, size: num.size });
  const unitSize = labelSize * 2;
  const unitInk = contrast(surface, accent) >= 3 ? accent : ink;
  const unitW = unit ? measure(unit.toUpperCase(), { weight: 700, italic: true, size: unitSize * 1.4 }) : 0;
  if (unit && numW + unitW + 24 <= innerW) parts.push(textElement({ x: cx + numW + 24, y: cursor + capH + num.size * .76 - 4, text: unit.toUpperCase(), size: unitSize * 1.4, fill: unitInk, weight: 700, italic: true }));
  else if (unit) parts.push(textElement({ x: cx + innerW, y: cursor + labelSize + 12, text: unit.toUpperCase(), size: unitSize, fill: unitInk, weight: 700, italic: true, anchor: "end" }));
  const liveNum = distance ? count(distance, num.text, num.size) : num;
  parts.push(textElement({ x: cx - num.size * .03, y: cursor + capH + num.size * .76 - 4, text: liveNum.text, size: liveNum.size, fill: ink, weight: 700, italic: true }));
  seal(1, numAt);
  cursor += blockA + (hasRoute || !sideBySide ? pitch : pitch);

  // time rows (+ route)
  const timeAt = parts.length;
  const markInk = contrast(surface, accent) >= 3 ? accent : ink;
  const routeBox = (x: number, y: number, w: number, h: number) => {
    const cap = labelSize * .9;
    let svg = `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${P.radius * .5}" fill="${ink}" fill-opacity=".05"/>`
      + `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${P.radius * .5}" fill="url(#bib-grid)"/>`
      + `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${P.radius * .5}" fill="none" stroke="${ink}" stroke-opacity=".35" stroke-width="3"/>`;
    svg += tx({ x: x + 22, y: y + 22 + cap * .8, text: "COURSE", size: cap, fill: muted, weight: 500 }, `letter-spacing="${f(cap * TRACK)}"`);
    const legendY = y + h - 20;
    const fin = "FINISH", sta = "START";
    const ls = cap * TRACK;
    const finW = measure(fin, { weight: 500, italic: false, size: cap }) + ls * fin.length;
    const staW = measure(sta, { weight: 500, italic: false, size: cap }) + ls * sta.length;
    const dot = cap * .42;
    let lx = x + w - 22 - finW;
    svg += tx({ x: lx, y: legendY, text: fin, size: cap, fill: muted, weight: 500 }, `letter-spacing="${f(ls)}"`);
    svg += `<circle cx="${f(lx - dot - 8)}" cy="${f(legendY - cap * .3)}" r="${f(dot)}" fill="${ink}"/>`;
    lx -= dot * 2 + 8 + 24 + staW;
    svg += tx({ x: lx, y: legendY, text: sta, size: cap, fill: muted, weight: 500 }, `letter-spacing="${f(ls)}"`);
    svg += `<circle cx="${f(lx - dot - 8)}" cy="${f(legendY - cap * .3)}" r="${f(dot)}" fill="${markInk}"/>`;
    const inner = { x: x + 14, y: y + 22 + cap + 10, width: w - 28, height: h - (22 + cap + 10) - (cap + 36) };
    const box = { x: inner.x, y: inner.y, width: inner.width, height: Math.max(40, inner.height) }, sw = square ? 7 : 9;
    svg += routeMap(model.route!, box, sw, mapLayer(model));
    svg += routeElements(model.route!, mapRouteBox(box, mapLayer(model)), { line: ink, start: markInk, end: ink }, sw, drawn);
    return svg;
  };
  if (sideBySide) {
    const rowH = hasRoute ? flex : timeH * timeRows;
    const rowTop = hasRoute ? cursor - 0 : cursor;
    let ty = hasRoute ? rowTop + (rowH - timeRows * timeH) / 2 : rowTop;
    for (const m of rest) {
      const s = stat(m, cx, ty, timeW, timeCap, labelSize, model, measure, count);
      parts.push(s.svg);
      ty += timeH + P.gap * .6;
    }
    if (hasRoute) parts.push(routeBox(cx + timeW + P.gap, rowTop, innerW - timeW - P.gap, rowH));
  } else {
    for (const m of rest) {
      const s = stat(m, cx, cursor, timeW, timeCap, labelSize, model, measure, count);
      parts.push(s.svg);
      cursor += timeH + P.gap * .6;
    }
    if (rest.length) cursor += hasRoute ? P.gap * .4 : pitch - P.gap * .6;
    if (hasRoute) parts.push(routeBox(cx, cursor, innerW, flex));
  }
  seal(2, timeAt);

  // perforation
  parts.push(`<line x1="${bx + nr + 12}" y1="${f(perfY)}" x2="${bx + bw - nr - 12}" y2="${f(perfY)}" stroke="${ink}" stroke-opacity=".55" stroke-width="4" stroke-dasharray="16 12" stroke-linecap="round"/>`);

  // stub: splits, then secondary stats
  let sy = perfY + P.stubPad;
  if (splits) {
    const splitsAt = parts.length;
    const column = innerW / splits.length;
    const total = parseFloat(splits[splits.length - 1]!.label);
    for (const [i, s] of splits.entries()) {
      // A split fades in once the run passes its km mark.
      const mark = total > 0 ? parseFloat(s.label) / total : (i + 1) / splits.length;
      const shown = drawn >= 1 ? 1 : Math.min(1, Math.max(0, (drawn - mark) / .02));
      if (!(shown > 0)) continue;
      const x = cx + i * column;
      const last = i === splits.length - 1;
      const lw = column - 20;
      const item: string[] = [];
      if (i > 0) item.push(`<line x1="${f(x - 10)}" y1="${f(sy + 6)}" x2="${f(x - 10)}" y2="${f(sy + P.splits - 8)}" stroke="${ink}" stroke-opacity=".25" stroke-width="2" stroke-dasharray="3 7" stroke-linecap="round"/>`);
      const ls = labelSize * .9;
      const lab = fitText(s.label, { weight: 500, italic: false }, ls, lw, (t, o) => measure(t, o) + TRACK * o.size * graphemes(t).length, .6);
      item.push(tx({ x, y: sy + ls, text: lab.text, size: lab.size, fill: last ? markInk : muted, weight: 500 }, `letter-spacing="${f(lab.size * TRACK)}"`));
      const t = fitNumber(s.time, { weight: 700, italic: true }, P.splits * .42, lw, measure);
      item.push(textElement({ x, y: sy + ls + 12 + P.splits * .42 * .8 + (P.splits * .42 - t.size) * .5, text: t.text, size: t.size, fill: ink, weight: 700, italic: true }));
      parts.push(shown >= 1 ? item.join("") : `<g opacity="${shown.toFixed(3)}">${item.join("")}</g>`);
    }
    seal(3, splitsAt);
    sy += P.splits + P.gap * .9;
  }
  if (secondary.length) {
    const secondaryAt = parts.length;
    if (splits) parts.push(`<line x1="${cx}" y1="${f(sy - P.gap * .45)}" x2="${cx + innerW}" y2="${f(sy - P.gap * .45)}" stroke="${ink}" stroke-opacity=".25" stroke-width="2" stroke-dasharray="3 7" stroke-linecap="round"/>`);
    const col = innerW / secondary.length;
    for (const [i, m] of secondary.entries()) parts.push(stat(m, cx + i * col, sy, col - 20, P.secondary * .42, labelSize * .9, model, measure, count).svg);
    seal(4, secondaryAt);
  }

  if (model.brandMark) {
    const b = fitText(model.brandMark, { weight: 500, italic: false }, square ? 22 : 26, bw - 2 * (P.holeInset + P.hole + 28), (t, o) => measure(t, o) + TRACK * o.size * graphemes(t).length, .6);
    parts.push(enter(progress, 5, tx({ x: bx + bw / 2 + b.size * TRACK / 2, y: by + bh - P.holeInset + b.size * .35, text: b.text, size: b.size, fill: muted, weight: 500, anchor: "middle" }, `letter-spacing="${f(b.size * TRACK)}"`)));
  }

  return svgDocument(model, ctx, parts.join(""));
}

export const bib: ShareStyle = { id: "bib", name: "Bib", render };
