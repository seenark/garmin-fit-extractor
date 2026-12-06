import { svgDocument, textElement, type TextSpec } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import type { ShareRenderContext } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { countFit, distanceAt, drawPhase, enter, fade, momentK } from "../video";
import { fitNumber, fitText } from "../text";
import type { ShareStyle } from "./index";

const MARGIN = 70;
const EDGE: Record<ShareSize, { top: number; bottom: number }> = {
  story: { top: 120, bottom: 170 }, portrait: { top: 64, bottom: 110 }, square: { top: 50, bottom: 90 },
};

const f = (value: number) => Math.round(value * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function rgb(hex: string): [number, number, number] {
  const d = hex.replace("#", "");
  const full = d.length === 3 ? [...d].map((c) => c + c).join("") : d;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as [number, number, number];
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};
const onColor = (bg: string) => (contrast(bg, "#0b0b0b") >= contrast(bg, "#ffffff") ? "#0b0b0b" : "#ffffff");
function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
function clock(total: number): string {
  const t = Math.round(total), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

interface Seg { label: string; num: string | null; len: number; dur: number; pace: number; cum: string }

/** Real segments from cumulative labels/times. Null when the labels do not parse. */
function segments(splits: NonNullable<ShareCardModel["splits"]>): Seg[] | null {
  let km = 0, time = 0;
  const out: Seg[] = [];
  for (const split of splits) {
    const nextKm = parseFloat(split.label), nextTime = seconds(split.time);
    if (!(nextKm > km) || !Number.isFinite(nextTime) || nextTime < time) return null;
    const m = /^([\d.,]+)\s*km$/i.exec(split.label.trim());
    out.push({ label: split.label, num: m ? m[1]! : null, len: nextKm - km, dur: nextTime - time, pace: (nextTime - time) / (nextKm - km), cum: split.time });
    km = nextKm; time = nextTime;
  }
  return out;
}

type MetricView = ShareCardModel["hero"][number];
type Item =
  | { kind: "split"; seg: Seg | null; label: string; cum: string; weight: number }
  | { kind: "stat"; view: MetricView; weight: number };

function render(model: ShareCardModel, { measure, fontFaceCss, progress = 1 }: ShareRenderContext): string {
  const { width, height, theme } = model;
  const edge = EDGE[model.size];
  const bottom = model.brandMark ? edge.bottom : Math.max(edge.top, edge.bottom - 50);
  const avail = height - edge.top - bottom;
  const accentInk = contrast(theme.accent, theme.surface) >= 3 ? theme.accent : theme.ink;
  const rows = model.splits && model.splits.length > 0 ? model.splits : null;
  const segs = rows ? segments(rows) : null;
  const strip = rows ? model.secondary : [];
  const hasRoute = !!model.route && model.route.length > 0;

  const items: Item[] = rows
    ? rows.map((split, i) => {
      const seg = segs ? segs[i]! : null;
      return { kind: "split" as const, seg, label: split.label, cum: split.time, weight: seg ? .65 + .35 * seg.len / Math.max(...segs!.map((p) => p.len)) : 1 };
    })
    : model.secondary.map((view) => ({ kind: "stat" as const, view, weight: 1 }));

  // Scale: nominal stack height at s = 1, fitted to the available band.
  const startNom = hasRoute ? 230 : 180, stripNom = strip.length ? 120 + 22 : 0, rowNom = 160, finishNom = 290;
  const nominal = startNom + stripNom + items.length * rowNom + finishNom + 2 * 22;
  const s = clamp(avail / nominal, .5, 1.35);
  const gap = 22 * s;
  const startH = startNom * s, stripH = strip.length ? 120 * s : 0;
  const finishMin = finishNom * s;
  const fixed = startH + (strip.length ? stripH + gap : 0) + 2 * gap;
  const rowPool = Math.max(0, avail - fixed - finishMin);
  const rowTotal = items.length ? Math.min(rowPool, items.length * 200 * s) : 0;
  const finishH = avail - fixed - rowTotal;

  const R = clamp(32 * s, 20, 40);
  const spineX = MARGIN + R;
  const cardX = spineX + R + 24 * s;
  const cardW = width - MARGIN - cardX;
  const PAD = 30 * s;
  const rx = 28 * s;
  // Share Video: start, strip and finish rise in during the intro; then the spine grows with the distance, each row appears as it is reached, and numbers count.
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const kOf = (view: Pick<MetricView, "metric">) => momentK(model, view.metric, drawn);

  const text = (spec: TextSpec, tracking = 0) => {
    const element = textElement(spec);
    return tracking ? element.replace("<text ", `<text letter-spacing="${f(tracking)}" `) : element;
  };
  /** Value + unit as one run starting at x. A missing value draws no unit. */
  const value = (view: Pick<MetricView, "value" | "unit">, x: number, base: number, size: number, maxWidth: number, color: string, unitColor = theme.muted, k = 1) => {
    const showUnit = view.unit !== "" && view.value !== "—";
    const unitSize = Math.max(16, size * .3), unitGap = size * .08;
    const unitWidth = showUnit ? measure(view.unit, { weight: 500, italic: false, size: unitSize }) + unitGap : 0;
    const fit = fitNumber(view.value, { weight: 700, italic: true }, size, maxWidth - unitWidth, measure);
    const numberWidth = measure(fit.text, { weight: 700, italic: true, size: fit.size });
    const counted = countFit(fit.text, k, { weight: 700, italic: true }, fit.size, measure);
    return {
      width: numberWidth + unitWidth, size: fit.size,
      svg: text({ x, y: base, text: counted.text, size: counted.size, fill: color, weight: 700, italic: true })
        + (showUnit ? text({ x: x + numberWidth + unitGap, y: base, text: view.unit, size: unitSize, fill: unitColor, weight: 500 }) : ""),
    };
  };
  const label = (value: string, x: number, base: number, size: number, maxWidth: number, color = theme.muted, anchor: "start" | "middle" | "end" = "start") => {
    const fit = fitText(value, { weight: 500, italic: false }, size, maxWidth, measure, .6);
    return text({ x, y: base, text: fit.text, size: fit.size, fill: color, weight: 500, anchor }, fit.size * .12);
  };

  let body = "";
  let y = edge.top;
  const spine: { y1: number; y2: number } = { y1: 0, y2: 0 };
  const seal = (order: number, at: number) => { body = body.slice(0, at) + enter(progress, order, body.slice(at)); };
  const deferred: [number, string][] = [];

  // START
  {
    const at = body.length;
    const tile = hasRoute ? startH : 0;
    const tileGap = hasRoute ? 20 * s : 0;
    const textW = cardW - tile - tileGap;
    const ds = Math.max(22, 30 * s);
    const kicker = (model.date ?? "START");
    const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, 104 * s, textW, measure, .4);
    const block = ds * .75 + 16 * s + title.size * .75;
    const top = y + (startH - block) / 2;
    spine.y1 = top + ds * .375;
    body += `<circle cx="${f(spineX)}" cy="${f(spine.y1)}" r="${f(R * .62)}" fill="${theme.background}" fill-opacity="${model.backdrop === "theme" ? 1 : 0}" stroke="${theme.accent}" stroke-width="${f(7 * s)}"/>`;
    body += text({ x: cardX, y: top + ds * .75, text: kicker, size: ds, fill: accentInk, weight: 700, italic: true }, ds * .16);
    body += text({ x: cardX, y: top + ds * .75 + 16 * s + title.size * .75, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true });
    if (hasRoute) {
      const tx = cardX + cardW - tile;
      body += `<rect x="${f(tx)}" y="${f(y)}" width="${f(tile)}" height="${f(tile)}" rx="${f(rx)}" fill="${theme.surface}" stroke="${theme.ink}" stroke-opacity=".12" stroke-width="2"/>`;
      const box = { x: tx + 20 * s, y: y + 20 * s, width: tile - 40 * s, height: tile - 40 * s };
      body += routeMap(model.route!, box, 9 * s, mapLayer(model));
      body += routeElements(model.route!, mapRouteBox(box, mapLayer(model)), { line: theme.accent, start: theme.ink, end: theme.accent2, rim: theme.surface }, 9 * s, drawn);
    }
    seal(0, at);
    y += startH + gap;
  }

  const panel = (x: number, py: number, w: number, h: number, fill = theme.surface) =>
    `<rect x="${f(x)}" y="${f(py)}" width="${f(w)}" height="${f(h)}" rx="${f(rx)}" fill="${fill}" stroke="${theme.ink}" stroke-opacity=".12" stroke-width="2"/>`;

  // Secondary strip
  if (strip.length) {
    const at = body.length;
    body += panel(cardX, y, cardW, stripH);
    const colW = cardW / strip.length;
    for (const [i, view] of strip.entries()) {
      const cx = cardX + i * colW + PAD * .8;
      const mw = colW - PAD * 1.4;
      const ls = Math.max(18, 24 * s), vs = 56 * s;
      const probe = value(view, 0, 0, vs, mw, theme.ink);
      const block = ls * .75 + 14 * s + probe.size * .75;
      const top = y + (stripH - block) / 2;
      if (i > 0) body += `<line x1="${f(cardX + i * colW)}" y1="${f(y + stripH * .22)}" x2="${f(cardX + i * colW)}" y2="${f(y + stripH * .78)}" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`;
      body += label(view.label, cx, top + ls * .75, ls, mw);
      body += value(view, cx, top + ls * .75 + 14 * s + probe.size * .75, vs, mw, theme.ink, theme.muted, kOf(view)).svg;
    }
    seal(1, at);
    y += stripH + gap;
  }

  // Rows
  const weightSum = items.reduce((sum, item) => sum + item.weight, 0);
  const paces = segs ? segs.map((p) => p.pace) : [];
  const [fast, slow] = [Math.min(...paces), Math.max(...paces)];
  const rowGap = clamp(rowTotal / Math.max(1, items.length) * .12, 6, 16 * s);
  for (const item of items) {
    const slot = rowTotal * item.weight / weightSum;
    const h = slot - rowGap;
    const cy = y + h / 2;
    const at = body.length;
    body += panel(cardX, y, cardW, h);
    const compact = h < 78;
    const ls = clamp(h * .2, 16, 28), ds = compact ? clamp(h * .5, 20, 40) : clamp(h * .44, 22, 72);
    const inner = cardW - 2 * PAD;
    if (item.kind === "split") {
      const seg = item.seg;
      const t = seg && slow > fast ? (seg.pace - fast) / (slow - fast) : 0;
      const color = mix(theme.accent, theme.accent2, t);
      body += `<circle cx="${f(spineX)}" cy="${f(cy)}" r="${f(R)}" fill="${color}"/>`;
      const num = seg?.num ?? item.label.replace(/\s*km$/i, "");
      const fit = fitNumber(num, { weight: 700, italic: true }, R * .95, R * 1.5, measure);
      body += text({ x: spineX, y: cy + fit.size * .36, text: fit.text, size: fit.size, fill: onColor(color), weight: 700, italic: true, anchor: "middle" });
      const kmLabel = seg?.num ? `KM ${seg.num}` : item.label.toLocaleUpperCase("en-US");
      if (seg && !compact) {
        const block = ls * .75 + 10 * s + ds * .75;
        const top = cy - block / 2;
        body += label(kmLabel, cardX + PAD, top + ls * .75, ls, inner * .4);
        body += value({ value: clock(seg.dur), unit: "" }, cardX + PAD, top + block, ds, inner * .5, theme.ink).svg;
        const pace = { value: clock(seg.pace), unit: "/km" };
        const ps = ds * .8;
        const probe = value(pace, 0, 0, ps, inner * .45, theme.ink);
        body += value(pace, cardX + cardW - PAD - probe.width, top + probe.size * .75, ps, inner * .45, theme.ink).svg;
        body += label(`AT ${seg.cum}`, cardX + cardW - PAD, top + block, ls, inner * .45, theme.muted, "end");
      } else if (seg) {
        body += label(kmLabel, cardX + PAD, cy + ls * .36, ls, inner * .25);
        body += value({ value: clock(seg.dur), unit: "" }, cardX + PAD + inner * .28, cy + ds * .36, ds, inner * .3, theme.ink).svg;
        const pace = { value: clock(seg.pace), unit: "/km" };
        const probe = value(pace, 0, 0, ds * .8, inner * .38, theme.ink);
        body += value(pace, cardX + cardW - PAD - probe.width, cy + probe.size * .36, ds * .8, inner * .38, theme.ink).svg;
      } else {
        body += label(kmLabel, cardX + PAD, cy - ls * .1, ls, inner * .5);
        body += value({ value: item.cum, unit: "" }, cardX + PAD, cy + ds * .75, ds, inner, theme.ink).svg;
      }
    } else {
      body += `<circle cx="${f(spineX)}" cy="${f(cy)}" r="${f(R * .5)}" fill="${theme.accent}"/>`;
      const block = ls * .75 + 10 * s + ds * .75;
      const top = cy - block / 2;
      body += label(item.view.label, cardX + PAD, top + ls * .75, ls, inner);
      body += value(item.view, cardX + PAD, top + block, ds * 1.15, inner, theme.ink, theme.muted, kOf(item.view)).svg;
    }
    if (q < 1) { deferred.push([cy, body.slice(at)]); body = body.slice(0, at); }
    y += slot;
  }
  if (items.length) y += gap - rowGap;

  // FINISH
  {
    const fy = y;
    const at = body.length;
    const ink = onColor(theme.accent), dim = mix(ink, theme.accent, .35);
    body += `<rect x="${f(cardX)}" y="${f(fy)}" width="${f(cardW)}" height="${f(finishH)}" rx="${f(rx * 1.3)}" fill="${theme.accent}"/>`;
    const cols = model.hero.slice(0, 2);
    const colW = (cardW - 2 * PAD) / Math.max(1, cols.length);
    const ls = Math.max(22, 30 * s);
    const vs = clamp(finishH * .34, 40, 230 * s);
    const probes = cols.map((view) => value(view, 0, 0, vs, colW - 16 * s, ink));
    const size = Math.min(...probes.map((p) => p.size));
    const block = ls * .75 + 18 * s + size * .75 + ls * .75 + 18 * s;
    const top = fy + (finishH - block) / 2;
    const base = top + ls * .75 + 18 * s + size * .75;
    spine.y2 = top + ls * .375;
    body += label("FINISH", cardX + PAD, top + ls * .75, ls, cardW - 2 * PAD, ink);
    for (const [i, view] of cols.entries()) {
      const cx = cardX + PAD + i * colW;
      body += value(view, cx, base, size, colW - 16 * s, ink, dim, kOf(view)).svg;
      body += label(view.label, cx, base + 18 * s + ls * .75, ls, colW - 16 * s, dim);
    }
    const fr = R * 1.25;
    body += `<circle cx="${f(spineX)}" cy="${f(spine.y2)}" r="${f(fr)}" fill="${theme.accent}" stroke="${theme.background}" stroke-opacity="${model.backdrop === "theme" ? 1 : 0}" stroke-width="${f(6 * s)}"/>`;
    body += `<circle cx="${f(spineX)}" cy="${f(spine.y2)}" r="${f(fr * .38)}" fill="${ink}"/>`;
    seal(2, at);
  }

  const reached = spine.y1 + (spine.y2 - spine.y1) * drawn;
  for (const [cy, svg] of deferred) {
    const shown = Math.min(1, Math.max(0, (reached - cy + R) / R));
    body += fade(shown, svg);
  }
  const line = drawn > 0 ? `<line x1="${f(spineX)}" y1="${f(spine.y1)}" x2="${f(spineX)}" y2="${f(drawn >= 1 ? spine.y2 : reached)}" stroke="${theme.muted}" stroke-opacity=".6" stroke-width="${f(5 * s)}" stroke-linecap="round"/>` : "";
  const brand = model.brandMark
    ? label(model.brandMark.toLocaleUpperCase("en-US"), width / 2, height - bottom / 2 + 8, 26, width - 2 * MARGIN, theme.muted, "middle")
    : "";
  return svgDocument(model, { measure, fontFaceCss }, line + body + brand);
}

export const timeline: ShareStyle = { id: "timeline", name: "Timeline", render };
