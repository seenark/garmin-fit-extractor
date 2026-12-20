import { svgDocument, textElement, type TextSpec } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, fade, momentK, splitShown } from "../video";
import type { ShareRenderContext, ShareStyle } from "./index";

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

interface Span { min: number; max: number }
interface Profile { margin: number; top: number; bottom: number; gap: number; brand: number; radius: number; splitRow: number; header: Span; congrats: Span; slip: Span; lower: Span; secondary: Span }
const PROFILE: Record<ShareSize, Profile> = {
  story: { margin: 60, top: 70, bottom: 50, gap: 22, brand: 56, radius: 30, splitRow: 84, header: { min: 190, max: 230 }, congrats: { min: 180, max: 220 }, slip: { min: 140, max: 180 }, lower: { min: 300, max: 1000 }, secondary: { min: 130, max: 180 } },
  portrait: { margin: 56, top: 50, bottom: 36, gap: 18, brand: 46, radius: 26, splitRow: 84, header: { min: 150, max: 180 }, congrats: { min: 140, max: 170 }, slip: { min: 110, max: 140 }, lower: { min: 260, max: 800 }, secondary: { min: 104, max: 140 } },
  square: { margin: 36, top: 32, bottom: 20, gap: 14, brand: 56, radius: 22, splitRow: 60, header: { min: 100, max: 120 }, congrats: { min: 56, max: 90 }, slip: { min: 90, max: 120 }, lower: { min: 300, max: 2000 }, secondary: { min: 104, max: 130 } },
};

/** Stacks rows from `min` heights, growing each towards `max` in turn; shrinks all proportionally when they do not fit. Spare space beyond every `max` becomes extra gap, centred. */
function flow(rows: readonly Span[], y: number, avail: number, gap: number): { y: number; h: number }[] {
  const gaps = gap * Math.max(0, rows.length - 1);
  const heights = rows.map((row) => row.min);
  const minSum = heights.reduce((sum, h) => sum + h, 0);
  let free = avail - gaps - minSum;
  let start = y, step = gap;
  if (free < 0) {
    const k = Math.max(0, avail - gaps) / minSum;
    for (const [i, h] of heights.entries()) heights[i] = h * k;
    free = 0;
  } else {
    for (let open = rows.map((_, i) => i); free > .01 && open.length > 0; open = open.filter((i) => heights[i]! < rows[i]!.max - .01)) {
      const share = free / open.length;
      for (const i of open) {
        const grow = Math.min(share, rows[i]!.max - heights[i]!);
        heights[i]! += grow; free -= grow;
      }
    }
    const spread = rows.length > 1 ? Math.min(free / (rows.length - 1), gap) : 0;
    start = y + (free - spread * (rows.length - 1)) / 2;
    step = gap + spread;
  }
  return heights.map((h) => { const row = { y: start, h }; start += h + step; return row; });
}

function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme } = model;
  const P = PROFILE[model.size];
  const square = model.size === "square";
  const inner = width - 2 * P.margin;
  const accentInk = contrast(theme.accent, theme.surface) >= 3 ? theme.accent : theme.ink;
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  let order = 0;
  const part = (svg: string) => enter(progress, order++, svg);

  const text = (spec: TextSpec, tracking = 0) => {
    const element = textElement(spec);
    return tracking ? element.replace("<text ", `<text letter-spacing="${f(tracking)}" `) : element;
  };
  const panel = (x: number, y: number, w: number, h: number) =>
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(P.radius)}" fill="${theme.surface}" fill-opacity=".85" stroke="${theme.ink}" stroke-opacity=".1" stroke-width="2"/>`;

  /** A panel with a big value and its label beneath. A missing value draws no unit. `view` counts up in a Share Video. */
  function stat(x: number, y: number, w: number, h: number, value: string, label: string, unit = "", view?: MetricView): string {
    const pad = Math.max(16, h * .16), room = w - 2 * pad;
    const vs = Math.min(h * .4, 112), ls = Math.max(16, Math.min(h * .17, 34));
    const showUnit = unit !== "" && value !== "—";
    const us = vs * .36, ug = vs * .1;
    const uw = showUnit ? measure(unit, { weight: 500, italic: false, size: us }) + ug : 0;
    const num = fitNumber(value, { weight: 700, italic: true }, vs, room - uw, measure);
    const nw = measure(num.text, { weight: 700, italic: true, size: num.size });
    const live = view ? countFit(num.text, momentK(model, view.metric, drawn), { weight: 700, italic: true }, num.size, measure) : num;
    const tag = fitText(label, { weight: 500, italic: false }, ls, room, measure, .6);
    const total = num.size * .75 + h * .07 + tag.size * .8;
    const base = y + (h - total) / 2 + num.size * .75;
    return panel(x, y, w, h)
      + text({ x: x + pad, y: base, text: live.text, size: live.size, fill: theme.ink, weight: 700, italic: true })
      + (showUnit ? text({ x: x + pad + nw + ug, y: base, text: unit, size: us, fill: theme.muted, weight: 500 }) : "")
      + text({ x: x + pad, y: base + h * .07 + tag.size * .8, text: tag.text, size: tag.size, fill: theme.muted, weight: 500 });
  }
  const viewStat = (view: MetricView, x: number, y: number, w: number, h: number) => stat(x, y, w, h, view.value, view.label, view.unit, view);
  /** Equal panels left to right across `w`. */
  function across(count: number, x: number, w: number, gap = P.gap): { x: number; w: number }[] {
    const each = (w - gap * (count - 1)) / count;
    return Array.from({ length: count }, (_, i) => ({ x: x + i * (each + gap), w: each }));
  }

  // The distance sits in the header; without one among the chosen metrics the first hero metric takes its place, so no number is drawn twice.
  const lead = [...model.hero, ...model.secondary].find((view) => view.metric === "distance") ?? model.hero[0] ?? null;
  const heroViews = model.hero.filter((view) => view !== lead);
  const secondaryViews = model.secondary.filter((view) => view !== lead);

  function header(y: number, h: number): string {
    const zone = Math.min(inner * .3, square ? 240 : 320);
    const left = inner - zone - 36;
    const ts = Math.min(h * .56, 120), ds = Math.max(22, h * .2);
    const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, ts, left, measure, .35);
    const total = title.size * .78 + (model.date ? 12 + ds * .8 : 0);
    const top = y + (h - total) / 2, base = top + title.size * .78;
    let out = text({ x: P.margin, y: base, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true });
    if (model.date) {
      const date = fitText(model.date, { weight: 700, italic: true }, ds, left, measure, .6);
      out += text({ x: P.margin, y: base + 12 + date.size * .8, text: date.text, size: date.size, fill: theme.ink, weight: 700, italic: true }, date.size * .08);
    }
    if (!lead) return out;
    const dx = P.margin + left + 36;
    out += `<line x1="${f(dx - 18)}" y1="${f(y + 6)}" x2="${f(dx - 18)}" y2="${f(y + h - 6)}" stroke="${theme.ink}" stroke-width="3" stroke-opacity=".8"/>`;
    const showUnit = lead.unit !== "" && lead.value !== "—";
    const vs = Math.min(h * .52, 120), us = vs * .3, ug = vs * .08;
    const uw = showUnit ? measure(lead.unit, { weight: 500, italic: false, size: us }) + ug : 0;
    const num = fitNumber(lead.value, { weight: 700, italic: true }, vs, zone - uw, measure);
    const nw = measure(num.text, { weight: 700, italic: true, size: num.size });
    const live = countFit(num.text, momentK(model, lead.metric, drawn), { weight: 700, italic: true }, num.size, measure);
    const ls = Math.max(18, h * .16);
    const tag = fitText(lead.label, { weight: 500, italic: false }, ls, zone, measure, .6);
    const block = num.size * .75 + 10 + tag.size * .8;
    const nb = y + (h - block) / 2 + num.size * .75;
    const startX = dx + (zone - (nw + uw)) / 2;
    return out
      + text({ x: startX, y: nb, text: live.text, size: live.size, fill: theme.ink, weight: 700, italic: true })
      + (showUnit ? text({ x: startX + nw + ug, y: nb, text: lead.unit, size: us, fill: theme.muted, weight: 500 }) : "")
      + text({ x: dx + zone / 2, y: nb + 10 + tag.size * .8, text: tag.text, size: tag.size, fill: theme.muted, weight: 500, anchor: "middle" }, tag.size * .1);
  }

  function congrats(x: number, y: number, w: number, h: number): string {
    if (square) {
      const hs = Math.max(20, Math.min(h * .34, 40));
      const head = fitText("Congratulations, Finisher!", { weight: 700, italic: true }, hs, w, measure, .55);
      const sub = fitText("Every step brought you here.", { weight: 500, italic: false }, head.size * .72, w, measure, .6);
      const total = head.size * .8 + 10 + sub.size * .8;
      const top = y + (h - total) / 2;
      return text({ x, y: top + head.size * .8, text: head.text, size: head.size, fill: accentInk, weight: 700, italic: true })
        + text({ x, y: top + head.size * .8 + 10 + sub.size * .8, text: sub.text, size: sub.size, fill: theme.ink, weight: 500 });
    }
    const first = fitText("Congratulations,", { weight: 700, italic: true }, Math.min(h * .27, 64), w, measure, .55);
    const hs = first.size, line = hs * 1.02;
    const sub = fitText("Every step brought", { weight: 500, italic: false }, hs * .56, w, measure, .6);
    const total = hs * .8 + line + 12 + sub.size * .8 + sub.size * 1.15;
    const top = y + (h - total) / 2;
    const head = (at: number, copy: string) => text({ x, y: at, text: copy, size: hs, fill: accentInk, weight: 700, italic: true });
    const body = (at: number, copy: string) => text({ x, y: at, text: copy, size: sub.size, fill: theme.ink, weight: 500 });
    const base = top + hs * .8 + line + 12 + sub.size * .8;
    return head(top + hs * .8, first.text) + head(top + hs * .8 + line, "Finisher!") + body(base, sub.text) + body(base + sub.size * 1.15, "you here.");
  }

  const heroPanels = (x: number, y: number, w: number, h: number): string =>
    across(heroViews.length, x, w).map((slot, i) => part(viewStat(heroViews[i]!, slot.x, y, slot.w, h))).join("");

  function slip(x: number, y: number, w: number, h: number): string {
    const tod = model.timeOfDay!;
    const lw = w * .3, ls = Math.min(h * .6, 104);
    const label = fitText("E-SLIP", { weight: 700, italic: true }, ls, lw, measure, .5);
    const slots = across(2, x + lw + P.gap, w - lw - P.gap);
    return text({ x, y: y + h / 2 + label.size * .36, text: label.text, size: label.size, fill: accentInk, weight: 700, italic: true })
      + part(stat(slots[0]!.x, y, slots[0]!.w, h, tod.start, "Start Time of Day"))
      + part(stat(slots[1]!.x, y, slots[1]!.w, h, tod.finish, "Finish Time of Day"));
  }

  function routePanel(x: number, y: number, w: number, h: number): string {
    const pad = Math.max(14, Math.min(w, h) * .05);
    const ds = Math.max(18, Math.min(h * .07, 32));
    const dateH = model.date ? ds * 1.5 : 0;
    const box = { x: x + pad, y: y + pad + dateH, width: w - 2 * pad, height: h - 2 * pad - dateH };
    const stroke = Math.max(6, Math.min(box.width, box.height) * .018);
    const layer = mapLayer(model);
    return panel(x, y, w, h)
      + routeMap(model.route!, box, stroke, layer)
      + routeElements(model.route!, mapRouteBox(box, layer), { line: theme.ink, start: theme.muted, end: accentInk, rim: theme.surface }, stroke, drawn)
      + (model.date ? text({ x: x + pad + 8, y: y + pad + ds * .9, text: model.date, size: ds, fill: theme.ink, weight: 700, italic: true }, ds * .06) : "");
  }

  function splitsPanel(x: number, y: number, w: number, h: number): string {
    const list = model.splits!;
    const pad = Math.max(14, Math.min(w, h) * .06);
    const rh = Math.min(P.splitRow, (h - 2 * P.radius) / (list.length + 1)), fs = Math.min(rh * .52, 40);
    const mid = x + w / 2, top = y + P.radius;
    const row = (index: number, label: string, time: string, ink: string, weight: 500 | 700) => {
      const base = top + rh * index + rh / 2 + fs * .36;
      const l = fitText(label, { weight, italic: weight === 700 }, fs, w / 2 - pad - 14, measure, .6);
      const t = fitNumber(time, { weight, italic: weight === 700 }, fs, w / 2 - pad - 14, measure);
      return text({ x: mid - 14, y: base, text: l.text, size: l.size, fill: ink, weight, italic: weight === 700, anchor: "end" })
        + text({ x: mid + 14, y: base, text: t.text, size: t.size, fill: ink, weight, italic: weight === 700 });
    };
    let out = panel(x, y, w, h) + row(0, "Split", "Time", theme.muted, 500);
    for (const [i, split] of list.entries()) out += fade(splitShown(list, drawn, i), row(i + 1, split.label, split.time, i === list.length - 1 ? accentInk : theme.ink, 700));
    return out;
  }

  function secondaryRow(y: number, h: number): string {
    return across(secondaryViews.length, P.margin, inner).map((slot, i) => part(viewStat(secondaryViews[i]!, slot.x, y, slot.w, h))).join("");
  }

  function lowerBlock(x: number, y: number, w: number, h: number): string {
    if (model.route && model.splits) {
      const routeW = (w - P.gap) * (model.size === "story" ? .58 : .56);
      return part(routePanel(x, y, routeW, h)) + part(splitsPanel(x + routeW + P.gap, y, w - routeW - P.gap, h));
    }
    return model.route ? part(routePanel(x, y, w, h)) : part(splitsPanel(x, y, w, h));
  }

  const brandSpace = model.brandMark ? P.brand : 0;
  const splitsNeed = model.splits ? (model.splits.length + 1) * P.splitRow + 2 * P.radius : 0;
  const avail = height - P.top - P.bottom - brandSpace;
  const hasLower = Boolean(model.route || model.splits);
  const hasSecondary = secondaryViews.length > 0;
  let body = "";

  if (square) {
    const rows: { span: Span; kind: "header" | "body" | "secondary" }[] = [{ span: P.header, kind: "header" }];
    rows.push({ span: P.lower, kind: "body" });
    if (hasSecondary) rows.push({ span: P.secondary, kind: "secondary" });
    const placed = flow(rows.map((row) => row.span), P.top, avail, P.gap);
    for (const [i, row] of rows.entries()) {
      const { y, h } = placed[i]!;
      if (row.kind === "header") body += part(header(y, h));
      else if (row.kind === "secondary") body += secondaryRow(y, h);
      else {
        const routeW = model.route ? Math.round(inner * .44) : 0;
        if (model.route) body += part(routePanel(P.margin, y, routeW, h));
        const rx = P.margin + (routeW ? routeW + P.gap : 0), rw = inner - (routeW ? routeW + P.gap : 0);
        const col: { span: Span; kind: "congrats" | "hero" | "slip" | "splits" }[] = [
          { span: P.congrats, kind: "congrats" },
          { span: { min: 110, max: 150 }, kind: "hero" },
        ];
        if (model.timeOfDay) col.push({ span: P.slip, kind: "slip" });
        if (model.splits) col.push({ span: { min: 150, max: model.route ? 420 : Math.max(150, splitsNeed) }, kind: "splits" });
        const cells = flow(col.map((c) => c.span), y, h, P.gap);
        for (const [j, c] of col.entries()) {
          const cell = cells[j]!;
          if (c.kind === "congrats") body += part(congrats(rx, cell.y, rw, cell.h));
          else if (c.kind === "hero") body += heroPanels(rx, cell.y, rw, cell.h);
          else if (c.kind === "slip") body += slip(rx, cell.y, rw, cell.h);
          else body += part(splitsPanel(rx, cell.y, rw, cell.h));
        }
      }
    }
  } else {
    const rows: { span: Span; kind: "header" | "congrats" | "slip" | "lower" | "secondary" }[] = [];
    // Without a route the splits panel sizes to its table; the rows around it take the freed height.
    const snug = !model.route && model.splits !== null;
    const roomy = (span: Span): Span => snug ? { min: span.min, max: span.max * 1.5 } : span;
    rows.push({ span: roomy(P.header), kind: "header" }, { span: roomy(P.congrats), kind: "congrats" });
    if (model.timeOfDay) rows.push({ span: roomy(P.slip), kind: "slip" });
    if (hasLower) rows.push({ span: snug ? { min: splitsNeed, max: splitsNeed } : P.lower, kind: "lower" });
    if (hasSecondary) rows.push({ span: roomy(P.secondary), kind: "secondary" });
    const placed = flow(rows.map((row) => row.span), P.top, avail, P.gap);
    for (const [i, row] of rows.entries()) {
      const { y, h } = placed[i]!;
      if (row.kind === "header") body += part(header(y, h));
      else if (row.kind === "congrats") {
        const textW = inner * .4;
        body += part(congrats(P.margin, y, textW, h)) + heroPanels(P.margin + textW + P.gap, y, inner - textW - P.gap, h);
      }
      else if (row.kind === "slip") body += slip(P.margin, y, inner, h);
      else if (row.kind === "lower") body += lowerBlock(P.margin, y, inner, h);
      else body += secondaryRow(y, h);
    }
  }

  if (model.brandMark) {
    const brand = fitText(model.brandMark, { weight: 500, italic: false }, 26, inner, measure, .7);
    body += part(text({ x: width - P.margin, y: height - P.bottom - brandSpace / 2 + brand.size * .35, text: brand.text, size: brand.size, fill: theme.muted, weight: 500, anchor: "end" }));
  }
  return svgDocument(model, ctx, body);
}

export const bs21: ShareStyle = { id: "bs21", name: "BS21", render };
