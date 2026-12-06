import { svgDocument, textElement, type TextSpec } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import type { ShareRenderContext } from "./index";
import { mapLayer } from "./parts/map";
import { fitRoute, mapRouteBox, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import type { ShareStyle } from "./index";
import { countUp, DIM, distanceAt, drawPhase, enter, splitGrown, TAIL, momentK } from "../video";

const MARGIN = 70;
const PAD = 28;
const SECTION = 26;
const EDGE: Record<ShareSize, { top: number; bottom: number }> = {
  story: { top: 70, bottom: 150 }, portrait: { top: 56, bottom: 110 }, square: { top: 44, bottom: 90 },
};
const MIN_ROUTE = 380;
const SPLIT_ROWS = 5;

const f = (value: number) => Math.round(value * 10) / 10;

/** 5x7 dot font. Rows are bit strings; glyph width is the row length. */
const RAW: Record<string, string> = {
  "0": "01110 10001 10011 10101 11001 10001 01110",
  "1": "00100 01100 00100 00100 00100 00100 01110",
  "2": "01110 10001 00001 00010 00100 01000 11111",
  "3": "11111 00010 00100 00010 00001 10001 01110",
  "4": "00010 00110 01010 10010 11111 00010 00010",
  "5": "11111 10000 11110 00001 00001 10001 01110",
  "6": "00110 01000 10000 11110 10001 10001 01110",
  "7": "11111 00001 00010 00100 01000 01000 01000",
  "8": "01110 10001 10001 01110 10001 10001 01110",
  "9": "01110 10001 10001 01111 00001 00010 01100",
  ":": "0 0 1 0 1 0 0",
  ".": "0 0 0 0 0 0 1",
  ",": "0 0 0 0 0 1 1",
  "-": "000 000 000 111 000 000 000",
  "/": "00001 00010 00010 00100 01000 01000 10000",
  K: "10001 10010 10100 11000 10100 10010 10001",
  M: "10001 11011 10101 10101 10001 10001 10001",
  " ": "000 000 000 000 000 000 000",
};
const GLYPHS: Record<string, string[]> = Object.fromEntries(Object.entries(RAW).map(([ch, rows]) => [ch, rows.split(" ")]));
const glyph = (ch: string) => GLYPHS[ch === "—" ? "-" : ch.toUpperCase()];
const cols = (text: string) => {
  let n = 0;
  for (const ch of text) { const g = glyph(ch); if (g) n += g[0]!.length + 1; }
  return Math.max(0, n - 1);
};
const supported = (text: string) => text !== "" && [...text].every((ch) => glyph(ch));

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
  return out.length ? out : null;
}
const paceText = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`.replace(/:60$/, ":59");

type MetricView = ShareCardModel["hero"][number];
interface Opts { s: number; k: number; routeH: number; gap: number; dy: number }

function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme, backdrop } = model;
  const edge = EDGE[model.size];
  const top = edge.top, bottom = model.brandMark ? edge.bottom : edge.top;
  const avail = height - top - bottom;
  const inner = width - 2 * MARGIN;
  const wide = model.size !== "story";
  const panelOpacity = backdrop === "theme" ? 1 : .8;
  const on = (c: string) => (contrast(c, theme.surface) >= 3 ? c : theme.ink);
  const accent = on(theme.accent), accent2 = on(theme.accent2);
  const freeInk = backdrop === "theme" ? theme.muted : theme.ink;
  const segs = model.splits ? segments(model.splits) : null;
  const unitName = model.splits?.[0]?.label.replace(/^[\d.,\s]+/, "") || "KM";
  const hasRoute = !!model.route && model.route.length > 0;
  // Share Video: panels light up one after another during the intro; then the route draws at the run's real pace, numbers count up on the dot board and split bars grow.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const counted = (view: MetricView) => countUp(view.value, momentK(model, view.metric, drawn));

  const build = (o: Opts) => {
    const { s, k } = o;
    const defs: string[] = [];
    let ids = 0, sections = 0, boardH0 = 0;
    let order = 0;
    const intro = (svg: string) => enter(progress, order++, svg);
    const pad = PAD * s, rowH = 34 * s, rowGap = 14 * s, gapY = SECTION * s * o.gap, gapX = 20 * s;

    const t = (spec: TextSpec, tracking = 0) => {
      const element = textElement(spec);
      return tracking ? element.replace("<text ", `<text letter-spacing="${f(tracking)}" `) : element;
    };
    /** Faint unlit dots over a field, as one repeating pattern instead of hundreds of circles. */
    const grid = (x: number, y: number, w: number, h: number, px: number, py: number, r: number) => {
      const id = `mx-g${ids++}`;
      defs.push(`<pattern id="${id}" x="${f(x)}" y="${f(y)}" width="${f(px)}" height="${f(py)}" patternUnits="userSpaceOnUse"><circle cx="${f(px / 2)}" cy="${f(py / 2)}" r="${f(r)}" fill="${theme.ink}" fill-opacity=".13"/></pattern>`);
      return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="url(#${id})"/>`;
    };
    /** `full` is the final text: a counted-up `text` is right-aligned within its width so digits do not shift. */
    const dots = (text: string, ox: number, oy: number, px: number, py: number, r: number, fill: string, full = text) => {
      let cx = cols(full) - cols(text), out = "";
      for (const ch of text) {
        const g = glyph(ch);
        if (!g) continue;
        g.forEach((row, y) => [...row].forEach((bit, x) => {
          if (bit === "1") out += `<circle cx="${f(ox + (cx + x + .5) * px)}" cy="${f(oy + (y + .5) * py)}" r="${f(r)}"/>`;
        }));
        cx += g[0]!.length + 1;
      }
      return `<g fill="${fill}">${out}</g>`;
    };
    const panel = (x: number, y: number, w: number, h: number) =>
      `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(26 * s)}" fill="${theme.surface}" fill-opacity="${panelOpacity}"/>`;
    const label = (text: string, x: number, y: number) =>
      t({ x, y: y + 23 * s, text: text.toUpperCase(), size: 24 * s, fill: theme.muted, weight: 500 }, 3 * s);
    /** Unit in dots when the font has it, else small text; right-aligned to xr. Missing values carry no unit. */
    const unitTag = (view: MetricView, xr: number, y: number, color: string) => {
      if (view.unit === "" || view.value === "—") return "";
      const up = view.unit.toUpperCase();
      if (!supported(up)) return t({ x: xr, y: y + 24 * s, text: view.unit, size: 24 * s, fill: theme.muted, weight: 500, anchor: "end" });
      const p = 5 * s;
      return dots(up, xr - cols(up) * p, y, p, p, p * .46, color);
    };

    const header = (y: number) => {
      const title = fitText(model.title, { weight: 700, italic: true }, 66 * s, inner, measure, .55);
      const dateH = model.date ? 36 * s : 0;
      const svg = (model.date ? t({ x: MARGIN, y: y + 26 * s, text: model.date, size: 26 * s, fill: freeInk, weight: 500 }, 4 * s) : "")
        + t({ x: MARGIN, y: y + dateH + 62 * s, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true });
      return { svg, h: dateH + 80 * s };
    };

    const hero = (view: MetricView, x: number, y: number, w: number, color: string, cap = 40) => {
      const innerW = w - 2 * pad, c = Math.max(cols(view.value), 1);
      const p = Math.min(innerW / c, cap) * s, py = p * k, r = Math.min(p, py) * .4;
      const bx = x + pad, by = y + pad + rowH + rowGap, h = 2 * pad + rowH + rowGap + 7 * py;
      boardH0 += 7 * p;
      return {
        h,
        svg: panel(x, y, w, h) + label(view.label, bx, y + pad) + unitTag(view, x + w - pad, y + pad, theme.muted)
          + grid(bx, by, Math.floor(innerW / p + 1e-6) * p, 7 * py, p, py, r) + dots(counted(view), bx, by, p, py, r, color, view.value),
      };
    };

    /** Row mode (flex = null): cells side by side. Column mode: cells stacked inside a panel of height `flex`. */
    const secondary = (x: number, y: number, w: number, flex: number | null) => {
      const list = model.secondary, n = list.length, innerW = w - 2 * pad;
      const maxC = Math.max(...list.map((v) => cols(v.value)), 1);
      // Row mode: every number gets its own column, with a gutter of at least 3.5 dot cells.
      const rowP = Math.min(16 * s, innerW / (n * maxC + 3.5 * (n - 1)));
      const cellW = flex === null ? maxC * rowP : innerW;
      const gutter = flex === null && n > 1 ? (innerW - n * cellW) / (n - 1) : 0;
      const cellH = flex === null ? 0 : (flex - 2 * pad - (n - 1) * gapX) / n;
      const p = flex === null ? rowP : Math.min(cellW / maxC, 16 * s, (cellH - rowH - rowGap) / 7);
      const content = rowH + rowGap + 7 * p, r = p * .4;
      const h = flex ?? 2 * pad + content;
      let svg = panel(x, y, w, h);
      list.forEach((view, i) => {
        const cx = x + pad + (flex === null ? i * (cellW + gutter) : 0);
        const cy = flex === null ? y + pad : y + pad + i * (cellH + gapX) + (cellH - content) / 2;
        const by = cy + rowH + rowGap;
        svg += label(view.label, cx, cy) + unitTag(view, cx + cellW, cy, theme.muted)
          + grid(cx, by, Math.floor(cellW / p + 1e-6) * p, 7 * p, p, p, r) + dots(counted(view), cx, by, p, p, r, theme.ink, view.value);
      });
      return { h, svg };
    };

    const splitsPanel = (x: number, y: number, w: number) => {
      const list = segs!, n = list.length, innerW = w - 2 * pad;
      const nCols = Math.max(1, Math.round(innerW / (22 * s))), q = innerW / nCols, r = q * .4;
      const bx = x + pad, by = y + pad + rowH + rowGap, fieldH = SPLIT_ROWS * q;
      const gapCol = n <= 12 ? 1 : 0, usable = Math.max(n, nCols - gapCol * (n - 1));
      const total = list.reduce((sum, seg) => sum + seg.len, 0);
      const paces = list.map((seg) => seg.pace), fast = Math.min(...paces), slow = Math.max(...paces);
      const h = 2 * pad + rowH + rowGap + fieldH + 10 * s + 26 * s + 30 * s + 4 * s;
      let svg = panel(x, y, w, h) + label("Splits", bx, y + pad)
        + t({ x: x + w - pad, y: y + pad + 22 * s, text: "BRIGHTER = FASTER", size: 20 * s, fill: theme.muted, weight: 500, anchor: "end" }, 2 * s)
        + grid(bx, by, nCols * q, fieldH, q, q, r);
      let cum = 0, prev = 0;
      list.forEach((seg, i) => {
        cum += seg.len;
        const end = Math.min(usable, Math.max(prev + 1, Math.round((cum / total) * usable)));
        const start = prev + gapCol * i, span = Math.max(1, end - prev);
        prev = end;
        const norm = slow === fast ? 1 : (slow - seg.pace) / (slow - fast);
        const lit = 1 + Math.round(norm * (SPLIT_ROWS - 1));
        // Each bar fills while the route covers its own kilometres.
        const grown = splitGrown(model.splits!, drawn, i);
        const litNow = drawn >= 1 ? lit : Math.ceil(lit * grown);
        let run = "";
        for (let c = 0; c < span; c += 1) for (let row = SPLIT_ROWS - litNow; row < SPLIT_ROWS; row += 1)
          run += `<circle cx="${f(bx + (start + c + .5) * q)}" cy="${f(by + (row + .5) * q)}" r="${f(r)}"/>`;
        if (run) svg += `<g fill="${accent}" fill-opacity="${f(.5 + .5 * norm)}">${run}</g>`;
        const segW = span * q;
        if (segW < 70 * s || grown < 1) return;
        const mid = bx + start * q + segW / 2, base = by + fieldH + 10 * s + 26 * s;
        const pace = fitNumber(paceText(seg.pace), { weight: 700, italic: true }, 30 * s, segW - 6, measure);
        svg += t({ x: mid, y: base, text: pace.text, size: pace.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" })
          + t({ x: mid, y: base + 30 * s, text: `${Number(seg.len.toFixed(2))} ${unitName}`.toUpperCase(), size: 20 * s, fill: theme.muted, weight: 500, anchor: "middle" });
      });
      return { h, svg };
    };

    /** Route as LED pixels: the path is sampled and snapped to the grid cells it crosses; later cells are brighter. */
    const routePanel = (x: number, y: number, w: number, h: number) => {
      const innerW = w - 2 * pad, bx = x + pad, by = y + pad + rowH + rowGap;
      const nCols = Math.max(1, Math.round(innerW / (16 * s))), g = innerW / nCols, r = g * .4;
      const nRows = Math.max(1, Math.floor((h - 2 * pad - rowH - rowGap) / g));
      const boxH = nRows * g;
      const pts = fitRoute(model.route!, mapRouteBox({ x: bx, y: by, width: innerW, height: boxH }, mapLayer(model)), g);
      // Cells in travel order: an out-and-back run revisits cells, so the head retraces them instead of jumping to the next unseen one.
      const seq: [number, number][] = [];
      const put = (px: number, py: number) => {
        const c = Math.min(nCols - 1, Math.max(0, Math.floor((px - bx) / g))), rw = Math.min(nRows - 1, Math.max(0, Math.floor((py - by) / g)));
        const prev = seq[seq.length - 1];
        if (!prev || prev[0] !== c || prev[1] !== rw) seq.push([c, rw]);
      };
      put(pts[0]![0], pts[0]![1]);
      for (let i = 1; i < pts.length; i += 1) {
        const [ax, ay] = pts[i - 1]!, [bx2, by2] = pts[i]!;
        const steps = Math.max(1, Math.ceil(Math.hypot(bx2 - ax, by2 - ay) / (g / 3)));
        for (let j = 1; j <= steps; j += 1) put(ax + ((bx2 - ax) * j) / steps, ay + ((by2 - ay) * j) / steps);
      }
      const last = seq.length - 1;
      const circle = ([c, rw]: [number, number], rad: number, extra = "") =>
        `<circle cx="${f(bx + (c + .5) * g)}" cy="${f(by + (rw + .5) * g)}" r="${f(rad)}"${extra}/>`;
      const shownN = drawn >= 1 ? seq.length : Math.floor(drawn * seq.length);
      // While drawing, the cells run so far dim and the newest 8% stay bright; a head marks the current cell.
      const tailFrom = drawn >= 1 ? 0 : shownN - Math.max(1, Math.ceil(TAIL * seq.length));
      const key = ([c, rw]: [number, number]) => rw * nCols + c;
      const newest = new Map<number, number>();
      for (let i = 0; i < shownN; i += 1) newest.set(key(seq[i]!), i);
      const endKeys = new Set([key(seq[0]!), key(seq[last]!)]);
      const body = [...newest].map(([k2, i]) => (endKeys.has(k2) ? "" : circle(seq[i]!, r, ` fill-opacity="${f((.4 + .6 * (i / Math.max(1, last))) * (i < tailFrom ? DIM : 1))}"`))).join("");
      const head = drawn < 1 && shownN > 0
        ? `<g data-route-head="" fill="${accent2}">${circle(seq[shownN - 1]!, r * 2.3, ` fill-opacity=".3"`)}${circle(seq[shownN - 1]!, r * 1.45)}</g>`
        : "";
      // The start dot lights first; the end dot only once the whole route is drawn.
      const ends = seq.length > 1
        ? (shownN > 0 ? circle(seq[0]!, r * 1.45, ` fill="${theme.ink}"`) : "") + (shownN >= seq.length ? circle(seq[last]!, r * 1.45, ` fill="${accent2}"`) : "")
        : (shownN >= 1 ? circle(seq[0]!, r * 1.45, ` fill="${accent2}"`) : "");
      return {
        h,
        svg: panel(x, y, w, h) + label("Route", bx, y + pad) + routeMap(model.route!, { x: bx, y: by, width: innerW, height: boxH }, 0, mapLayer(model), g) + grid(bx, by, nCols * g, boxH, g, g, r)
          + `<g fill="${accent}">${body}</g>${ends}${head}`,
      };
    };

    let y = top + o.dy;
    const parts: string[] = [];
    const add = (part: { h: number; svg: string }, gap = gapY) => { parts.push(intro(part.svg)); y += part.h + gap; sections += 1; };
    add(header(y));

    const [distance, time] = model.hero;
    const leftW = wide && (hasRoute || model.secondary.length > 0) ? Math.round(inner * .58) : inner;
    if (!wide) {
      if (distance) add(hero(distance, MARGIN, y, inner, accent));
      if (time) add(hero(time, MARGIN, y, inner, theme.ink, 24));
      if (model.secondary.length) add(secondary(MARGIN, y, inner, null));
      if (segs) add(splitsPanel(MARGIN, y, inner));
      if (hasRoute) add({ ...routePanel(MARGIN, y, inner, o.routeH * s), h: o.routeH * s });
    } else {
      const bandY = y;
      let bandH = 0;
      const left: string[] = [];
      for (const [view, color] of [[distance, accent], [time, theme.ink]] as const) {
        if (!view) continue;
        const part = hero(view, MARGIN, bandY + bandH, leftW, color);
        left.push(intro(part.svg));
        bandH += part.h + gapX;
      }
      bandH = Math.max(0, bandH - gapX);
      parts.push(...left);
      const rx = MARGIN + leftW + gapX, rw = inner - leftW - gapX;
      if (hasRoute) parts.push(intro(routePanel(rx, bandY, rw, bandH).svg));
      else if (model.secondary.length) parts.push(intro(secondary(rx, bandY, rw, bandH).svg));
      y += bandH + gapY; sections += 1;
      if (hasRoute && model.secondary.length) add(secondary(MARGIN, y, inner, null));
      if (segs) add(splitsPanel(MARGIN, y, inner));
    }
    const body = `<defs>${defs.join("")}</defs>${parts.join("")}`;
    return { svg: body, h: y - gapY - (top + o.dy), boardH0, gaps: Math.max(1, sections - 1) };
  };

  const o: Opts = { s: 1, k: 1, routeH: MIN_ROUTE, gap: 1, dy: 0 };
  let r = build(o);
  for (let tries = 0; tries < 3 && r.h > avail + .5; tries += 1) { o.s *= avail / r.h; r = build(o); }
  let slack = avail - r.h;
  if (slack > 1 && !wide && hasRoute) {
    o.routeH = Math.min(inner * .95, MIN_ROUTE + slack / o.s);
    r = build(o); slack = avail - r.h;
  }
  if (slack > 1 && r.boardH0 > 0) {
    o.k = Math.min(1.45, 1 + slack / r.boardH0);
    r = build(o); slack = avail - r.h;
  }
  if (slack > 1) {
    o.gap = Math.min(2.5, 1 + slack / (r.gaps * SECTION * o.s));
    r = build(o); slack = avail - r.h;
    if (slack > 1) { o.dy = slack / 2; r = build(o); }
  }

  const brand = model.brandMark
    ? (() => {
      const fit = fitText(model.brandMark!, { weight: 500, italic: false }, 24, inner, measure, .6);
      return textElement({ x: MARGIN, y: height - Math.max(36, bottom * .45), text: fit.text, size: fit.size, fill: freeInk, weight: 500 });
    })()
    : "";
  return svgDocument(model, ctx, r.svg + brand);
}

export const matrix: ShareStyle = { id: "matrix", name: "Matrix", render };
