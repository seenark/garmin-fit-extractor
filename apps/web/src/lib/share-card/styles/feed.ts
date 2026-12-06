import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile {
  margin: number; text: number; header: number; av: number; band: number; gap: number;
  mapMin: number; mapMax: number; cap: number; chip: number; row: number; action: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { margin: 44, text: 44, header: 150, av: 92, band: 60, gap: 24, mapMin: 300, mapMax: 1000, cap: 210, chip: 128, row: 112, action: 130 },
  portrait: { margin: 36, text: 38, header: 124, av: 76, band: 40, gap: 18, mapMin: 220, mapMax: 640, cap: 172, chip: 106, row: 92, action: 106 },
  square: { margin: 32, text: 32, header: 100, av: 62, band: 24, gap: 14, mapMin: 140, mapMax: 420, cap: 130, chip: 88, row: 76, action: 84 },
};

const f = (v: number) => Math.round(v * 10) / 10;
const seconds = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);

function rgb(hex: string): [number, number, number] {
  const d = hex.replace("#", "");
  const full = d.length === 3 ? [...d].map((c) => c + c).join("") : d;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as [number, number, number];
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};
function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${[0, 1, 2].map((i) => Math.round(x[i]! + (y[i]! - x[i]!) * t).toString(16).padStart(2, "0")).join("")}`;
}

interface Run { text: string; size: number; unit: string; unitSize: number; width: number; unitW: number }
function run(view: MetricView, size: number, maxW: number, measure: TextMeasure): Run {
  const unit = view.unit !== "" && view.value !== "—" ? view.unit : "";
  const unitW = unit ? measure(unit, { weight: 500, italic: false, size: size * .34 }) + 10 : 0;
  const v = fitNumber(view.value, { weight: 700, italic: true }, size, maxW - unitW, measure);
  const unitSize = v.size * .34;
  return { text: v.text, size: v.size, unit, unitSize, width: measure(v.text, { weight: 700, italic: true, size: v.size }), unitW: unit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + 10 : 0 };
}

/** Neutral runner glyph, centred on (cx, cy) inside a circle of diameter d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** Outline glyph drawn in a unit box centred on (cx, cy), scaled by g. */
function glyph(kind: "like" | "comment" | "share", cx: number, cy: number, g: number, stroke: string): string {
  const sw = f(g * .1);
  const at = (d: string) => `<g transform="translate(${f(cx)} ${f(cy)}) scale(${f(g)})"><path d="${d}" fill="none" stroke="${stroke}" stroke-width="${f(sw / g)}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  if (kind === "like") return at("M-.5 -.04H-.3V.46H-.5ZM-.3 -.02L-.02 -.5C.2 -.5 .2 -.22 .1 -.1H.44Q.54 -.1 .52 .04L.42 .36Q.38 .46 .28 .46H-.3");
  if (kind === "comment") return at("M-.28 -.42H.28Q.5 -.42 .5 -.2V.12Q.5 .34 .28 .34H-.04L-.3 .54V.34H-.28Q-.5 .34 -.5 .12V-.2Q-.5 -.42 -.28 -.42Z");
  return at("M.04 -.46L.5 -.02L.04 .42M.5 -.02H-.1Q-.5 -.02 -.5 .46");
}

export const feed: ShareStyle = {
  id: "feed",
  name: "Feed",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    // Share Video: post sections rise in one after another, then the route draws, numbers count and split cells appear.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const live = (m: MetricView) => momentK(model, m.metric, drawn);
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, ts = P.text, inner = width - 2 * M;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const dist = model.hero.find((m) => m.metric === "distance" && m.value !== "—") ?? null;
    const timer = model.hero.find((m) => m.metric === "timer" && m.value !== "—") ?? null;
    const lead = model.hero[0] ?? null;
    const second = model.hero[1] ?? null;
    const chips = model.secondary;
    const tile = mix(theme.surface, theme.ink, .1);
    const soft = mix(theme.surface, theme.ink, .07);
    const body = dist || timer
      ? `วิ่ง${dist ? ` ${dist.value}${dist.unit ? ` ${dist.unit}` : ""}` : ""}${timer ? ` ใน ${timer.value}` : ""}`
      : null;
    const bodyH = body ? ts * 1.9 : 0;

    // ---- Vertical plan ----
    const cols = splits ? (splits.length <= 5 ? splits.length : splits.length <= 10 ? 5 : splits.length <= 18 ? 6 : 8) : 0;
    const splitRows = splits ? Math.ceil(splits.length / cols) : 0;
    const splitPad = P.row * .3;
    const splitH = splits ? splitRows * P.row + 2 * splitPad : 0;
    const fixed = P.header + bodyH + P.cap
      + (chips.length ? P.gap + P.chip : 0)
      + (splits ? P.gap + splitH : 0)
      + P.gap + P.action;
    const mapH = Math.min(P.mapMax, Math.max(P.mapMin, height - 2 * P.band - fixed));
    const cardH = fixed + mapH;
    const top = Math.max(0, (height - cardH) / 2);
    const bottom = top + cardH;

    const out: string[] = [];

    // ---- Neighbouring posts + hairline edges (feed grey band) ----
    const edge = (y: number) => `<path d="M0 ${f(y)}H${width}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`;
    const sliver = Math.min(22, P.gap);
    if (backdrop === "theme") {
      if (top - sliver > 6) out.push(`<rect width="${width}" height="${f(top - sliver)}" fill="${theme.surface}"/>${edge(top - sliver)}`);
      if (height - bottom - sliver > 6) out.push(`<rect y="${f(bottom + sliver)}" width="${width}" height="${f(height - bottom - sliver)}" fill="${theme.surface}"/>${edge(bottom + sliver)}`);
    }
    out.push(`<rect y="${f(top)}" width="${width}" height="${f(cardH)}" fill="${theme.surface}"/>${edge(top)}${edge(bottom)}`);

    let from = out.length;
    /** Wraps everything drawn since the previous call in the intro of block `order`. */
    const rise = (order: number) => { out.push(enter(progress, order, out.splice(from).join(""))); from = out.length; };
    // ---- Post header ----
    let y = top;
    const cy = y + P.header / 2;
    const tx = M + P.av + 18;
    out.push(`<circle cx="${f(M + P.av / 2)}" cy="${f(cy)}" r="${f(P.av / 2)}" fill="${theme.accent}"/>${runner(M + P.av / 2, cy, P.av * .9, onAccent)}`);
    for (const dx of [-26, 0, 26]) out.push(`<circle cx="${f(width - M - 28 + dx)}" cy="${f(cy)}" r="6" fill="${theme.muted}"/>`);
    const headW = width - M - 90 - tx;
    const name = model.brandMark ? fitText(model.brandMark, regular, ts * .92, headW, measure, .6) : null;
    const subSize = ts * .62;
    const globeR = subSize * .36;
    const subY = name ? cy + ts * .68 : cy + subSize * .35;
    let sx = tx;
    if (name) out.push(textElement({ x: tx, y: cy - ts * .08, text: name.text, size: name.size, fill: theme.ink, weight: 500 }));
    if (model.date) {
      const label = `${model.date} ·`;
      out.push(textElement({ x: tx, y: subY, text: label, size: subSize, fill: theme.muted, weight: 500 }));
      sx = tx + measure(label, { ...regular, size: subSize }) + 12;
    }
    const gcx = sx + globeR, gcy = subY - subSize * .3;
    out.push(`<g fill="none" stroke="${theme.muted}" stroke-width="${f(subSize * .07)}"><circle cx="${f(gcx)}" cy="${f(gcy)}" r="${f(globeR)}"/><ellipse cx="${f(gcx)}" cy="${f(gcy)}" rx="${f(globeR * .42)}" ry="${f(globeR)}"/><path d="M${f(gcx - globeR)} ${f(gcy)}H${f(gcx + globeR)}"/></g>`);
    y += P.header;
    rise(0);

    // ---- Body text ----
    if (body) {
      const b = fitText(body, regular, ts * 1.05, inner, measure, .6);
      const liveBody = `วิ่ง${dist ? ` ${countUp(dist.value, momentK(model, dist.metric, drawn))}${dist.unit ? ` ${dist.unit}` : ""}` : ""}${timer ? ` ใน ${countUp(timer.value, momentK(model, timer.metric, drawn))}` : ""}`;
      out.push(textElement({ x: M, y: y + ts * .75, text: b.text === body ? liveBody : b.text, size: b.size, fill: theme.ink, weight: 500 }));
      y += bodyH;
      rise(1);
    }

    // ---- Link-preview attachment: map tile ----
    const clip = "feed-map";
    const roads: string[] = [];
    for (const t of [.12, .34, .55, .78]) roads.push(`M${-width * .2} ${f(mapH * t)}L${f(width * 1.2)} ${f(mapH * (t + .05))}`);
    for (const t of [.1, .3, .52, .7, .9]) roads.push(`M${f(width * t)} ${-mapH * .2}L${f(width * (t - .08))} ${f(mapH * 1.2)}`);
    out.push(`<defs><clipPath id="${clip}"><rect width="${width}" height="${f(mapH)}"/></clipPath></defs>`);
    out.push(`<g clip-path="url(#${clip})" transform="translate(0 ${f(y)})"><rect width="${width}" height="${f(mapH)}" fill="${tile}"/>`
      + (model.map ? "" : `<path d="M${f(width * .55)} ${f(mapH * .04)}L${f(width * .92)} ${f(mapH * .1)}L${f(width * .86)} ${f(mapH * .42)}L${f(width * .5)} ${f(mapH * .34)}Z" fill="${theme.accent2}" fill-opacity=".2"/>`
        + `<path d="M${f(width * .02)} ${f(mapH * .62)}L${f(width * .34)} ${f(mapH * .56)}L${f(width * .3)} ${f(mapH * .94)}L${f(width * .04)} ${f(mapH * .98)}Z" fill="${theme.accent}" fill-opacity=".16"/>`
        + `<path d="${roads.join("")}" stroke="${theme.surface}" stroke-width="${f(Math.max(10, mapH / 40))}" stroke-linecap="round" fill="none"/>`)
      + `</g>`);
    const rc = contrast(theme.accent, tile) >= 2.2 ? theme.accent : theme.ink;
    if (route) {
      const pad = Math.min(mapH * .12, 70), sw = Math.max(9, mapH / 40);
      const box = { x: pad, y: y + pad, width: width - 2 * pad, height: mapH - 2 * pad };
      out.push(routeMap(route, box, sw, mapLayer(model)));
      const rb = mapRouteBox(box, mapLayer(model));
      out.push(routeElements(route, rb, { line: theme.surface, start: theme.surface, end: theme.surface }, sw + 10, drawn, false));
      out.push(routeElements(route, rb, { line: rc, start: theme.muted, end: theme.accent2, rim: theme.surface }, sw, drawn));
    } else if (lead && lead.value !== "—") {
      const r = run(lead, mapH * .42, width * .7, measure);
      const w = r.width + r.unitW, x = (width - w) / 2;
      const c = countFit(r.text, live(lead), bold, r.size, measure);
      out.push(textElement({ x, y: y + mapH / 2 + r.size * .34, text: c.text, size: c.size, fill: rc, weight: 700, italic: true }));
      if (r.unit) out.push(textElement({ x: x + r.width + 10, y: y + mapH / 2 + r.size * .34, text: r.unit, size: r.unitSize, fill: theme.muted, weight: 500 }));
    }
    y += mapH;
    rise(2);

    // ---- Link-preview caption strip ----
    out.push(`<rect y="${f(y)}" width="${width}" height="${P.cap}" fill="${soft}"/>`);
    const rMax = inner * .42;
    const dr = lead ? run(lead, P.cap * .44, rMax, measure) : null;
    const tr = second ? run(second, P.cap * .27, rMax, measure) : null;
    const rw = Math.max(dr ? dr.width + dr.unitW : 0, tr ? tr.width + tr.unitW : 0);
    const putRun = (r: Run, base: number, fill: string, k: number) => {
      const x = width - M - r.width - r.unitW + (r.unit ? 10 : 0);
      const c = countFit(r.text, k, bold, r.size, measure);
      return textElement({ x, y: base, text: c.text, size: c.size, fill, weight: 700, italic: true })
        + (r.unit ? textElement({ x: x + r.width + 10, y: base, text: r.unit, size: r.unitSize, fill: theme.muted, weight: 500 }) : "");
    };
    if (dr) out.push(putRun(dr, y + P.cap * (tr ? .54 : .66), accentInk, live(lead!)));
    if (tr) out.push(putRun(tr, y + P.cap * .86, theme.ink, live(second!)));
    const capW = inner - (rw ? rw + 28 : 0);
    const hint = lead?.label ?? "";
    const tf = fitText(model.title, bold, P.cap * .3, capW, measure, .6);
    out.push(textElement({ x: M, y: y + P.cap * .34, text: hint, size: P.cap * .17, fill: theme.muted, weight: 500 }));
    out.push(textElement({ x: M, y: y + P.cap * .7, text: tf.text, size: tf.size, fill: theme.ink, weight: 700, italic: true }));
    y += P.cap;
    rise(3);

    // ---- Stat chips (replace the reaction row) ----
    if (chips.length) {
      y += P.gap;
      const gap = 16, cw = (inner - gap * (chips.length - 1)) / chips.length, ph = P.chip, pad = ph * .18;
      for (const [i, m] of chips.entries()) {
        const x = M + i * (cw + gap);
        const r = run(m, ph * .42, cw - 2 * pad, measure);
        const lb = fitText(m.label, regular, ph * .2, cw - 2 * pad, measure, .6);
        out.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(cw)}" height="${f(ph)}" rx="${f(ph / 2)}" fill="${soft}"/>`);
        out.push(textElement({ x: x + pad + ph * .1, y: y + ph * .36, text: lb.text, size: lb.size, fill: theme.muted, weight: 500 }));
        const c = countFit(r.text, live(m), bold, r.size, measure);
        out.push(textElement({ x: x + pad + ph * .1, y: y + ph * .8, text: c.text, size: c.size, fill: theme.ink, weight: 700, italic: true }));
        if (r.unit) out.push(textElement({ x: x + pad + ph * .1 + r.width + 10, y: y + ph * .8, text: r.unit, size: r.unitSize, fill: theme.muted, weight: 500 }));
      }
      y += ph;
      rise(4);
    }

    // ---- Splits: grey comment-style block ----
    if (splits) {
      y += P.gap;
      out.push(`<rect x="${M}" y="${f(y)}" width="${inner}" height="${f(splitH)}" rx="${f(P.row * .4)}" fill="${soft}"/>`);
      const cw = (inner - 2 * splitPad) / cols;
      const runTime = seconds(splits[splits.length - 1]!.time);
      for (const [i, s] of splits.entries()) {
        const at = seconds(s.time) / runTime;
        if (q < 1 && (Number.isFinite(at) ? at : (i + 1) / splits.length) > q) continue;
        const x = M + splitPad + (i % cols) * cw, ry = y + splitPad + Math.floor(i / cols) * P.row;
        const final = i === splits.length - 1;
        const lb = fitText(s.label, regular, P.row * .24, cw - 10, measure, .6);
        const tm = fitNumber(s.time, bold, P.row * .38, cw - 10, measure);
        out.push(textElement({ x, y: ry + P.row * .36, text: lb.text, size: lb.size, fill: theme.muted, weight: 500 }));
        out.push(textElement({ x, y: ry + P.row * .8, text: tm.text, size: tm.size, fill: final ? accentInk : theme.ink, weight: 700, italic: true }));
      }
      y += splitH;
      rise(5);
    }

    // ---- Hairline + action bar ----
    y += P.gap;
    out.push(`<path d="M${M} ${f(y)}H${width - M}" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`);
    const acy = y + P.action / 2, g = ts * .95;
    const labels: ["like" | "comment" | "share", string][] = [["like", "Like"], ["comment", "Comment"], ["share", "Share"]];
    const size = ts * .78;
    for (const [i, [kind, text]] of labels.entries()) {
      const lw = measure(text, { ...regular, size }), total = g + 16 + lw;
      const mid = M + inner * (i + .5) / 3, x = mid - total / 2;
      out.push(glyph(kind, x + g / 2, acy, g, theme.muted));
      out.push(textElement({ x: x + g + 16, y: acy + size * .34, text, size, fill: theme.muted, weight: 500 }));
    }

    rise(6);

    return svgDocument(model, ctx, out.join(""));
  },
};

