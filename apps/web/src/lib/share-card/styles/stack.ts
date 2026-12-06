import { svgDocument, textElement, type TextSpec } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { fitRoute, mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, partialStroke, routeHead, splitGrown, splitShown, tailStroke, momentK } from "../video";
import type { ShareRenderContext, ShareStyle } from "./index";

const MARGIN = 70;
const PAD = 56;
const OVERLAP_Y = 22;
const OVERLAP_X = 26;
const NATURAL = { title: 280, dist: 460, mid: 540, splits: 320 };
const EDGE: Record<ShareSize, { top: number; bottom: number }> = {
  story: { top: 70, bottom: 150 }, portrait: { top: 56, bottom: 110 }, square: { top: 44, bottom: 90 },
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

const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

/** Real split segments: length in km and pace, from the cumulative labels/times. Null when the labels do not parse. */
function segments(splits: NonNullable<ShareCardModel["splits"]>): { len: number; pace: number }[] | null {
  let km = 0, time = 0;
  const out: { len: number; pace: number }[] = [];
  for (const split of splits) {
    const nextKm = parseFloat(split.label), nextTime = seconds(split.time);
    if (!(nextKm > km) || !Number.isFinite(nextTime) || nextTime < time) return null;
    out.push({ len: nextKm - km, pace: (nextTime - time) / (nextKm - km) });
    km = nextKm; time = nextTime;
  }
  return out;
}

type MetricView = ShareCardModel["hero"][number];
interface Card { x: number; y: number; w: number; h: number; angle: number; draw(w: number, h: number): string }

function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme } = model;
  const edge = EDGE[model.size];
  const bottom = model.brandMark ? edge.bottom : edge.top;
  const accentInk = contrast(theme.accent, theme.surface) >= 3 ? theme.accent : theme.ink;
  const inner = width - 2 * MARGIN;
  let s = 1;
  // Share Video: cards rise in one after another, then the route draws, numbers count and the km bars and splits fill in with the run.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const count = (view: MetricView, text: string, size: number) => countFit(text, momentK(model, view.metric, drawn), { weight: 700, italic: true }, size, measure);

  const text = (spec: TextSpec, tracking = 0) => {
    const element = textElement(spec);
    return tracking ? element.replace("<text ", `<text letter-spacing="${f(tracking)}" `) : element;
  };
  /** Value plus its unit; a missing value draws no unit. Returns the drawn width. */
  const value = (view: MetricView, x: number, base: number, size: number, maxWidth: number, color = theme.ink) => {
    const showUnit = view.unit !== "" && view.value !== "—";
    const unitSize = Math.max(18, size * .3), unitGap = size * .08;
    const unitWidth = showUnit ? measure(view.unit, { weight: 500, italic: false, size: unitSize }) + unitGap : 0;
    const fit = fitNumber(view.value, { weight: 700, italic: true, }, size, maxWidth - unitWidth, measure);
    const numberWidth = measure(fit.text, { weight: 700, italic: true, size: fit.size });
    const counted = count(view, fit.text, fit.size);
    return {
      size: fit.size,
      svg: text({ x, y: base, text: counted.text, size: counted.size, fill: color, weight: 700, italic: true })
        + (showUnit ? text({ x: x + numberWidth + unitGap, y: base, text: view.unit, size: unitSize, fill: theme.muted, weight: 500 }) : ""),
    };
  };
  const label = (view: string, x: number, base: number, size: number, maxWidth: number) => {
    const fit = fitText(view, { weight: 500, italic: false }, size, maxWidth, measure, .7);
    return text({ x, y: base, text: fit.text, size: fit.size, fill: theme.muted, weight: 500 }, fit.size * .12);
  };

  function titleCard(w: number, h: number): string {
    const ks = Math.max(24, 32 * s), gap = 22 * s, ts = 112 * s;
    const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, ts, w - 2 * PAD, measure, .45);
    const total = (model.date ? ks + gap : 0) + title.size * .75;
    const top = (h - total) / 2;
    let out = "";
    if (model.date) {
      out += `<rect x="${PAD}" y="${f(top + ks * .78 - 8 * s)}" width="${f(40 * s)}" height="${f(8 * s)}" rx="${f(4 * s)}" fill="${theme.accent}"/>`;
      out += text({ x: PAD + 40 * s + 16 * s, y: top + ks * .78, text: model.date, size: ks, fill: accentInk, weight: 700, italic: true }, ks * .16);
    }
    return out + text({ x: PAD, y: top + (model.date ? ks + gap : 0) + title.size * .75, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true });
  }

  function distCard(view: MetricView): (w: number, h: number) => string {
    return (w, h) => {
      const ls = Math.max(22, 30 * s), gap1 = 18 * s, gap2 = 50 * s, bar = Math.max(22, 36 * s);
      const hasBar = true;
      const maxWidth = w - 2 * PAD;
      const probe = value(view, 0, 0, 270 * s, maxWidth);
      const total = ls * .78 + gap1 + probe.size * .75 + (hasBar ? gap2 + bar : 0);
      const top = (h - total) / 2;
      const base = top + ls * .78 + gap1 + probe.size * .75;
      let out = label(view.label, PAD, top + ls * .78, ls, maxWidth) + value(view, PAD, base, probe.size, maxWidth).svg;
      const parts = model.splits ? segments(model.splits) : null;
      const bars = parts ?? [{ len: 1, pace: 0 }];
      const gap = 8 * s, barY = base + gap2;
      const totalLen = bars.reduce((sum, part) => sum + part.len, 0);
      const usable = maxWidth - gap * (bars.length - 1);
      const paces = bars.map((part) => part.pace);
      const [fast, slow] = [Math.min(...paces), Math.max(...paces)];
      let x = PAD;
      for (const [index, part] of bars.entries()) {
        const segment = usable * part.len / totalLen;
        const opacity = slow === fast || !parts ? 1 : 1 - .5 * (part.pace - fast) / (slow - fast);
        // Each bar grows while the runner covers its kilometre.
        const grown = parts ? splitGrown(model.splits!, drawn, index) : drawn;
        if (grown > 0) out += `<rect x="${f(x)}" y="${f(barY)}" width="${f(segment * grown)}" height="${f(bar)}" rx="${f(bar / 2)}" fill="${theme.accent}" fill-opacity="${f(opacity)}"/>`;
        x += segment + gap;
      }
      return out;
    };
  }

  function timeCard(view: MetricView, secondary: MetricView[]): (w: number, h: number) => string {
    return (w, h) => {
      const ls = Math.max(22, 30 * s), gap1 = 14 * s, gap2 = 38 * s;
      const maxWidth = w - 2 * PAD;
      const probe = value(view, 0, 0, 170 * s, maxWidth);
      const ring = secondary[0];
      const d = Math.min(190 * s, maxWidth * .42);
      const extras = secondary.slice(1);
      const total = ls * .78 + gap1 + probe.size * .75 + (ring ? gap2 + d : 0);
      const top = (h - total) / 2;
      const base = top + ls * .78 + gap1 + probe.size * .75;
      let out = label(view.label, PAD, top + ls * .78, ls, maxWidth) + value(view, PAD, base, probe.size, maxWidth).svg;
      if (!ring) return out;
      const cx = PAD + d / 2, cy = base + gap2 + d / 2, r = d / 2 - 8 * s;
      out += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="none" stroke="${theme.accent}" stroke-width="${f(12 * s)}" stroke-linecap="round" stroke-dasharray="0.01 ${f(2 * Math.PI * r / 36)}"/>`;
      const inside = d * .62;
      const small = fitText(ring.label, { weight: 500, italic: false }, d * .105, inside, measure, .6);
      out += text({ x: cx, y: cy - d * .15, text: small.text, size: small.size, fill: theme.muted, weight: 500, anchor: "middle" });
      const showUnit = ring.unit !== "" && ring.value !== "—";
      const number = fitNumber(ring.value, { weight: 700, italic: true }, d * .3, inside, measure);
      const counted = count(ring, number.text, number.size);
      out += text({ x: cx, y: cy + d * .1, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" });
      if (showUnit) out += text({ x: cx, y: cy + d * .27, text: ring.unit, size: d * .11, fill: theme.muted, weight: 500, anchor: "middle" });
      const ex = PAD + d + 32 * s, exWidth = w - PAD - ex;
      const els = Math.max(18, 24 * s), evs = 52 * s, block = els + 8 * s + evs * .75, exGap = 22 * s;
      let ey = cy - (extras.length * block + (extras.length - 1) * exGap) / 2;
      for (const extra of extras) {
        out += label(extra.label, ex, ey + els * .78, els, exWidth);
        out += value(extra, ex, ey + els * .78 + 8 * s + evs * .75, evs, exWidth).svg;
        ey += block + exGap;
      }
      return out;
    };
  }

  function routeCard(w: number, h: number): string {
    const pad = 44;
    const stroke = Math.max(8, 12 * s);
    const box = { x: pad, y: pad, width: w - 2 * pad, height: h - 2 * pad };
    const layer = mapLayer(model), fit = mapRouteBox(box, layer);
    const roads = routeMap(model.route!, box, stroke, layer);
    const line = routeElements(model.route!, fit, { line: theme.ink, start: theme.muted, end: theme.accent, rim: theme.surface }, stroke);
    // Round caps on a near-zero dash turn the line into a dotted trail.
    const dotted = line.replace("<path ", `<path stroke-dasharray="0.01 ${f(stroke * 2.4)}" `);
    const d = drawn < 1 ? /<path [^>]*? d="([^"]+)"/.exec(dotted)?.[1] : undefined;
    if (!d) return roads + dotted;
    // Masks drawing on with the run uncover the dotted trail as it passes: dimmed along what is run, bright over its newest stretch. The end dot stays hidden until the whole line is drawn.
    const reveal = (id: string, dash: string) => `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${f(w)}" height="${f(h)}"><path d="${d}" fill="none" stroke="#fff" stroke-width="${f(stroke * 2.4)}" stroke-linecap="round" stroke-linejoin="round"${dash}/></mask>`;
    const head = routeHead(fitRoute(model.route!, fit, stroke * 2), drawn, stroke, theme.accent, theme.surface);
    return `${roads}<defs>${reveal("st-trail", partialStroke(drawn))}${drawn > 0 ? reveal("st-tail", tailStroke(drawn)) : ""}</defs><g mask="url(#st-trail)" opacity=".35">${dotted}</g>${drawn > 0 ? `<g mask="url(#st-tail)">${dotted}</g>` : ""}${head}`;
  }

  function splitsCard(w: number, h: number): string {
    const list = model.splits!;
    const ls = Math.max(20, 26 * s), ts = 44 * s, r = 11 * s, gap1 = 16 * s, gap2 = 26 * s;
    const total = ls * .78 + gap1 + 2 * r + gap2 + ts * .75;
    const top = (h - total) / 2;
    const lineY = top + ls * .78 + gap1 + r;
    const side = 90, column = list.length > 1 ? (w - 2 * side) / (list.length - 1) : 0;
    const at = (index: number) => list.length > 1 ? side + index * column : w / 2;
    const lineEnd = at(list.length - 1);
    let out = list.length > 1
      ? `<line x1="${f(at(0))}" y1="${f(lineY)}" x2="${f(drawn < 1 ? at(0) + (lineEnd - at(0)) * drawn : lineEnd)}" y2="${f(lineY)}" stroke="${theme.muted}" stroke-opacity=".75" stroke-width="${f(5 * s)}" stroke-linecap="round" stroke-dasharray="${f(14 * s)} ${f(12 * s)}"/>`
      : "";
    const maxWidth = Math.max(60, (column || w - 2 * side) - 10);
    for (const [index, split] of list.entries()) {
      const shown = splitShown(list, drawn, index);
      if (!(shown > 0)) continue;
      const final = index === list.length - 1, x = at(index);
      let item = final
        ? `<circle cx="${f(x)}" cy="${f(lineY)}" r="${f(r * 1.2)}" fill="${theme.accent}"/>`
        : `<circle cx="${f(x)}" cy="${f(lineY)}" r="${f(r)}" fill="${theme.surface}" stroke="${theme.ink}" stroke-width="${f(5 * s)}"/>`;
      const tag = fitText(split.label, { weight: 500, italic: false }, ls, maxWidth, measure, .6);
      item += text({ x, y: top + ls * .78, text: tag.text, size: tag.size, fill: theme.muted, weight: 500, anchor: "middle" }, tag.size * .1);
      const time = fitNumber(split.time, { weight: 700, italic: true }, ts, maxWidth, measure);
      item += text({ x, y: top + total, text: time.text, size: time.size, fill: final ? accentInk : theme.ink, weight: 700, italic: true, anchor: "middle" });
      out += shown >= 1 ? item : `<g opacity="${shown.toFixed(3)}">${item}</g>`;
    }
    return out;
  }

  const rows: { h: number; build(y: number, h: number): Card[] }[] = [];
  rows.push({ h: NATURAL.title, build: (y, h) => [{ x: MARGIN - 10, y, w: inner, h, angle: -2.2, draw: titleCard }] });
  if (model.hero[0]) {
    const view = model.hero[0];
    rows.push({ h: NATURAL.dist, build: (y, h) => [{ x: MARGIN + 12, y, w: inner, h, angle: 1.6, draw: distCard(view) }] });
  }
  const heroRest = model.hero.slice(1);
  if (heroRest.length > 0 || model.route) {
    rows.push({
      h: NATURAL.mid,
      build: (y, h) => {
        const kinds = [
          ...heroRest.map((view, index) => ({ weight: 1.5, angle: -1.4, draw: timeCard(view, index === 0 ? model.secondary : []) })),
          ...(model.route ? [{ weight: 1, angle: 2.8, draw: routeCard }] : []),
        ];
        const sum = kinds.reduce((total, kind) => total + kind.weight, 0);
        const span = inner + OVERLAP_X * (kinds.length - 1);
        let x = MARGIN;
        return kinds.map((kind) => {
          const w = span * kind.weight / sum;
          const card = { x, y, w, h, angle: kind.angle, draw: kind.draw };
          x += w - OVERLAP_X;
          return card;
        });
      },
    });
  }
  if (model.splits) rows.push({ h: NATURAL.splits, build: (y, h) => [{ x: MARGIN + 10, y, w: inner, h, angle: -1.5, draw: splitsCard }] });

  const natural = rows.reduce((sum, row) => sum + row.h, 0) - OVERLAP_Y * (rows.length - 1);
  const avail = height - edge.top - bottom;
  s = Math.min(1.3, Math.max(.5, avail / natural));
  let y = edge.top + (avail - natural * s) / 2;
  const cards: Card[] = [];
  for (const row of rows) {
    cards.push(...row.build(y, row.h * s));
    y += row.h * s - OVERLAP_Y * s;
  }

  const place = (card: Card) => `translate(${f(card.x + card.w / 2)} ${f(card.y + card.h / 2)}) rotate(${card.angle}) translate(${f(-card.w / 2)} ${f(-card.h / 2)})`;
  const radius = 46 * Math.max(.7, s);
  const body = `<defs><filter id="st-shadow" x="-15%" y="-15%" width="130%" height="130%"><feDropShadow dx="0" dy="16" stdDeviation="18" flood-color="#000" flood-opacity=".26"/></filter></defs>`
    + `<g filter="url(#st-shadow)">${cards.map((card, i) => enter(progress, i, `<rect width="${f(card.w)}" height="${f(card.h)}" rx="${f(radius)}" fill="${theme.surface}" stroke="${theme.ink}" stroke-opacity=".1" stroke-width="2" transform="${place(card)}"/>`)).join("")}</g>`
    + cards.map((card, i) => enter(progress, i, `<g transform="${place(card)}">${card.draw(card.w, card.h)}</g>`)).join("")
    + (model.brandMark ? (() => {
      const brand = fitText(model.brandMark, { weight: 500, italic: false }, 30, inner, measure, .7);
      return enter(progress, cards.length, text({ x: width / 2, y: height - bottom / 2 + 10, text: brand.text, size: brand.size, fill: theme.muted, weight: 500, anchor: "middle" }));
    })() : "");
  return svgDocument(model, ctx, body);
}

export const stack: ShareStyle = { id: "stack", name: "Stack", render };
