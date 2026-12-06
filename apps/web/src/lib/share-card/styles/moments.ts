import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { margin: number; text: number; av: number; cover: number; gap: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { margin: 36, text: 44, av: 104, cover: 170, gap: 10 },
  portrait: { margin: 32, text: 36, av: 88, cover: 140, gap: 8 },
  square: { margin: 28, text: 30, av: 70, cover: 120, gap: 6 },
};

const f = (v: number) => Math.round(v * 10) / 10;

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

/** Neutral runner glyph, centred on (cx, cy) inside a box of size d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

interface Tile { kind: "route" | "metric"; view?: MetricView; fill: string; ink: string; sub: string }

function metricTile(view: MetricView, t: number, x: number, y: number, tile: Tile, measure: TextMeasure, k = 1): string {
  const pad = t * .09;
  const ls = Math.max(t * .115, 16);
  const unit = view.unit !== "" ? view.unit : "";
  const uW = unit ? measure(unit, { weight: 500, italic: false, size: t * .13 }) + 8 : 0;
  const v = fitNumber(view.value, { weight: 700, italic: true }, t * .32, t - 2 * pad - uW, measure);
  const vw = measure(v.text, { weight: 700, italic: true, size: v.size });
  const us = Math.min(t * .13, v.size * .5);
  const base = y + t * .66;
  const lab = fitText(view.label, { weight: 500, italic: false }, ls, t - 2 * pad, measure, .6);
  const counted = countFit(v.text, k, { weight: 700, italic: true }, v.size, measure);
  return textElement({ x: x + pad, y: y + pad + lab.size * .85, text: lab.text, size: lab.size, fill: tile.sub, weight: 500 })
    + textElement({ x: x + pad, y: base, text: counted.text, size: counted.size, fill: tile.ink, weight: 700, italic: true })
    + (unit ? textElement({ x: x + pad + vw + 8, y: base, text: unit, size: us, fill: tile.sub, weight: 500 }) : "");
}

export const moments: ShareStyle = {
  id: "moments",
  name: "Moments",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    // Share Video: the profile blocks and tiles rise in one after another, then the routes draw, numbers count and comment lines appear.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const { width: W, height: H, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, ts = P.text, gg = P.gap;
    const regular = { weight: 500 as const, italic: false };
    const solid = backdrop === "theme";
    const onOf = (bg: string) => contrast(bg, theme.background) >= contrast(bg, theme.ink) ? theme.background : theme.ink;
    const coverMid = mix(theme.accent, theme.accent2, .5);
    const onCover = onOf(coverMid);
    const tint = mix(theme.surface, theme.ink, .09);
    const accentInk = contrast(theme.accent, theme.surface) >= 3 ? theme.accent : theme.ink;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const shown = (m: MetricView) => m.value !== "—";
    const [h0, h1] = model.hero;
    const parts: string[] = [];

    // ---- tiles ----
    const tiles: Tile[] = [];
    if (route) tiles.push({ kind: "route", fill: tint, ink: theme.ink, sub: theme.muted });
    if (h0 && shown(h0)) tiles.push({ kind: "metric", view: h0, fill: theme.accent, ink: onOf(theme.accent), sub: onOf(theme.accent) });
    if (h1 && shown(h1)) tiles.push({ kind: "metric", view: h1, fill: theme.accent2, ink: onOf(theme.accent2), sub: onOf(theme.accent2) });
    for (const m of model.secondary.filter(shown)) tiles.push({ kind: "metric", view: m, fill: tint, ink: theme.ink, sub: theme.muted });
    const nT = tiles.length;
    const cols = nT <= 1 ? 1 : nT <= 4 ? 2 : 3;
    const gRows = Math.max(1, Math.ceil(nT / cols));

    // ---- vertical budget ----
    const ca = P.cover;
    const overhang = ca * .4;
    const coverMin = H * .2;
    const x0 = M + P.av + 18;
    const colW = W - M - x0;
    const tFull = Math.min(nT <= 1 ? colW * .62 : (colW - (cols - 1) * gg) / cols, H * .42 / gRows);
    const nameS = ts * .95, nameH = nameS * 1.4;
    const dist = h0 && shown(h0) ? h0 : null;
    const time = h1 && shown(h1) ? h1 : null;
    const said = dist ? `Ran ${dist.value}${dist.unit ? ` ${dist.unit}` : ""}${time ? ` in ${time.value}` : ""}` : null;
    const titleH = ts * 1.45, saidH = said ? ts * 1.3 : 0;
    const dateH = ts * 1.7;
    const post0 = coverMin + overhang + gg * 3;
    const avail = H - M - post0;
    const fixed = nameH + titleH + saidH + gg * 2 + dateH + gg;
    const cpad = ts * .38;

    let best = { c: 1, k: 1, t: 60, score: -Infinity, need: 0 };
    if (splits) {
      for (const k of [1, .85, .7, .56]) {
        const cl = ts * .78 * k;
        const need = Math.max(...splits.map((s) => measure(`${s.label}: ${s.time}`, { weight: 500, italic: false, size: cl }))) + 14;
        for (let c = 1; c <= 4; c += 1) {
          if (c > 1 && need > (colW - 2 * cpad) / c) continue;
          const rows = Math.ceil(splits.length / c);
          const cmtH = rows * cl * 1.5 + 2 * cpad + ts * .3;
          const t = Math.max(60, (avail - fixed - cmtH - (gRows - 1) * gg) / gRows);
          const score = Math.min(t, tFull) + k * 60 - c;
          if (score > best.score) best = { c, k, t, score, need };
        }
      }
    } else best.t = Math.max(60, (avail - fixed - (gRows - 1) * gg) / gRows);
    const t = nT > 0 ? Math.min(best.t, tFull) : 0;
    const cl = ts * .78 * best.k, lh = cl * 1.5;
    const cmtRows = splits ? Math.ceil(splits.length / best.c) : 0;
    const cmtH = splits ? cmtRows * lh + 2 * cpad + ts * .3 : 0;
    const gridH = nT > 0 ? gRows * t + (gRows - 1) * gg : 0;
    const contentH = nameH + titleH + saidH + gg * 2 + gridH + gg + dateH + cmtH;
    const coverH = Math.round(Math.max(coverMin, Math.min(H * .42, H - M - contentH - overhang - gg * 3)));
    const y0 = coverH + overhang + gg * 3;

    // ---- cover ----
    const gid = "mo-cover";
    parts.push(`<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.accent}"/><stop offset="1" stop-color="${theme.accent2}"/></linearGradient></defs>`);
    parts.push(`<rect width="${W}" height="${coverH}" fill="url(#${gid})" fill-opacity="${solid ? 1 : .88}"/>`);
    if (route) {
      const box = { x: M, y: 24, width: W - 2 * M, height: coverH - 48 };
      parts.push(`<g opacity=".42">${routeElements(route, box, { line: onCover, start: onCover, end: onCover }, Math.max(14, coverH * .04), drawn, false)}</g>`);
    }
    // ---- page below cover ----
    parts.push(`<rect y="${coverH}" width="${W}" height="${H - coverH}" fill="${theme.surface}" fill-opacity="${solid ? 1 : .93}"/>`);

    let from = parts.length;
    /** Wraps everything drawn since the previous call in a fading, rising group; blocks arrive in `order`. */
    const rise = (order: number) => {
      parts.splice(from, parts.length - from, enter(progress, order, parts.slice(from).join(""), 40));
      from = parts.length;
    };
    // big avatar bottom-right + name beside it
    const ax = W - M - ca, ay = coverH - ca + overhang;
    parts.push(`<rect x="${ax - 6}" y="${ay - 6}" width="${ca + 12}" height="${ca + 12}" rx="${f(ca * .07)}" fill="${theme.surface}"/>`);
    parts.push(`<rect x="${ax}" y="${ay}" width="${ca}" height="${ca}" rx="${f(ca * .05)}" fill="${theme.accent}"/>${runner(ax + ca / 2, ay + ca / 2, ca * .85, onOf(theme.accent))}`);
    if (model.brandMark) {
      const ns = ts * 1.1;
      const nm = fitText(model.brandMark, { weight: 700, italic: true }, ns, ax - 24 - M - (solid ? 0 : 40), measure, .6);
      const nw = measure(nm.text, { weight: 700, italic: true, size: nm.size });
      const ny = coverH - ts * .55;
      if (!solid) parts.push(`<rect x="${f(ax - 20 - nw - 20)}" y="${f(ny - nm.size * .95)}" width="${f(nw + 40)}" height="${f(nm.size * 1.45)}" rx="${f(nm.size * .3)}" fill="${theme.surface}" fill-opacity=".9"/>`);
      parts.push(textElement({ x: ax - 20 - (solid ? 0 : 20), y: ny, text: nm.text, size: nm.size, fill: solid ? onCover : theme.ink, weight: 700, italic: true, anchor: "end" }));
    }

    rise(0);
    // ---- post ----
    parts.push(`<rect x="${M}" y="${f(y0)}" width="${P.av}" height="${P.av}" rx="${f(P.av * .09)}" fill="${theme.accent}"/>${runner(M + P.av / 2, y0 + P.av / 2, P.av * .85, onOf(theme.accent))}`);
    let y = y0;
    parts.push(textElement({ x: x0, y: y + nameS * .95, text: model.brandMark ?? "Runner", size: nameS, fill: accentInk, weight: 700, italic: true }));
    y += nameH;
    const title = fitText(model.title, regular, ts, colW, measure, .6);
    parts.push(textElement({ x: x0, y: y + ts * 1.0, text: title.text, size: title.size, fill: theme.ink, weight: 500 }));
    y += titleH;
    if (said) {
      const s = fitText(said, regular, ts * .85, colW, measure, .6);
      parts.push(textElement({ x: x0, y: y + ts * .85 * .9, text: s.text === said ? `Ran ${countUp(dist!.value, momentK(model, dist!.metric, drawn))}${dist!.unit ? ` ${dist!.unit}` : ""}${time ? ` in ${countUp(time.value, momentK(model, time.metric, drawn))}` : ""}` : s.text, size: s.size, fill: theme.muted, weight: 500 }));
      y += saidH;
    }
    y += gg * 2;
    rise(1);

    // grid
    for (const [i, tile] of tiles.entries()) {
      const x = x0 + (i % cols) * (t + gg), ty = y + Math.floor(i / cols) * (t + gg);
      parts.push(`<rect x="${f(x)}" y="${f(ty)}" width="${f(t)}" height="${f(t)}" rx="${f(Math.min(8, t * .04))}" fill="${tile.fill}"/>`);
      if (tile.kind === "route" && route) {
        const box = { x, y: ty, width: t, height: t };
        const line = contrast(accentInk, tile.fill) >= 2 ? accentInk : theme.ink;
        parts.push(routeMap(route, box, Math.max(5, t * .035), mapLayer(model)));
        parts.push(routeElements(route, mapRouteBox(box, mapLayer(model)), { line, start: theme.ink, end: line }, Math.max(5, t * .035), drawn));
      } else if (tile.view) parts.push(metricTile(tile.view, t, x, ty, tile, measure, momentK(model, tile.view.metric, drawn)));
      rise(2 + i);
    }
    y += gridH + gg;

    // date + two-dot action button
    const bw = ts * 1.8, bh = ts * 1.0, by = y + (dateH - bh) / 2;
    if (model.date) parts.push(textElement({ x: x0, y: y + dateH / 2 + ts * .22, text: model.date, size: ts * .66, fill: theme.muted, weight: 500 }));
    parts.push(`<rect x="${f(W - M - bw)}" y="${f(by)}" width="${f(bw)}" height="${f(bh)}" rx="${f(bh * .2)}" fill="${tint}"/><circle cx="${f(W - M - bw / 2 - bh * .3)}" cy="${f(by + bh / 2)}" r="${f(bh * .1)}" fill="${accentInk}"/><circle cx="${f(W - M - bw / 2 + bh * .3)}" cy="${f(by + bh / 2)}" r="${f(bh * .1)}" fill="${accentInk}"/>`);
    y += dateH;
    rise(2 + nT);

    // comment box: splits as comment lines
    if (splits) {
      const bx = x0, ty = y + ts * .3;
      const boxBg = mix(theme.surface, theme.ink, .06);
      parts.push(`<path d="M${f(bx + 30)} ${f(y)}L${f(bx + 30 + ts * .3)} ${f(ty)}H${f(bx + 30 - ts * .3)}Z" fill="${boxBg}"/>`);
      parts.push(`<rect x="${bx}" y="${f(ty)}" width="${colW}" height="${f(cmtH - ts * .3)}" rx="${f(Math.min(10, ts * .25))}" fill="${boxBg}"/>`);
      const cw = (colW - 2 * cpad) / best.c;
      for (const [i, s] of splits.entries()) {
        const shown = splitShown(splits, drawn, i);
        if (shown <= 0) continue;
        const cx = bx + cpad + (i % best.c) * cw, cy = ty + cpad + Math.floor(i / best.c) * lh + cl * 1.05;
        const lab = `${s.label}:`;
        const lw = measure(lab, { ...regular, size: cl }) + cl * .35;
        const last = i === splits.length - 1;
        const tm = fitNumber(s.time, { weight: last ? 700 : 500, italic: last }, cl, cw - lw - 12, measure);
        parts.push(fade(shown, textElement({ x: cx, y: cy, text: lab, size: cl, fill: accentInk, weight: 500 })
          + textElement({ x: cx + lw, y: cy, text: tm.text, size: tm.size, fill: theme.ink, weight: last ? 700 : 500, italic: last })));
      }
    }

    rise(3 + nT);

    return svgDocument(model, ctx, parts.join(""));
  },
};
