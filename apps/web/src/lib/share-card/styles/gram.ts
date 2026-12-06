import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareMetric } from "../metrics";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, fade, splitGrown, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile {
  top: number; bot: number; margin: number; pad: number; bar: number; av: number; num: number; title: number;
  hl: number; hlCols: number; tab: number; gut: number; gap: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { top: 64, bot: 80, margin: 36, pad: 28, bar: 84, av: 230, num: 60, title: 50, hl: 150, hlCols: 6, tab: 84, gut: 3, gap: 20 },
  portrait: { top: 30, bot: 34, margin: 30, pad: 22, bar: 70, av: 168, num: 50, title: 42, hl: 112, hlCols: 6, tab: 64, gut: 3, gap: 14 },
  square: { top: 20, bot: 22, margin: 26, pad: 16, bar: 58, av: 128, num: 42, title: 34, hl: 84, hlCols: 7, tab: 50, gut: 2, gap: 10 },
};

const f = (v: number) => Math.round(v * 10) / 10;
const seconds = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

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

/** Neutral runner glyph, centred on (cx, cy) inside a circle of diameter d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

interface Fill { paint: string; fg: string; mut: string; colors: string[] }
interface Tile { draw(x: number, y: number, w: number, h: number, fill: Fill): string; plain?: boolean }
interface Seg { label: string; dt: number; dd: number | null }

export const gram: ShareStyle = {
  id: "gram",
  name: "Gram",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, pad = P.pad;
    const px = M + pad, inner = width - 2 * M - 2 * pad;
    const themed = backdrop === "theme";
    const base = themed ? theme.background : theme.surface;
    const ink = theme.ink, muted = theme.muted;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const onFill = (colors: string[]) => {
      const score = (c: string) => Math.min(...colors.map((b) => contrast(c, b)));
      return score(theme.background) >= score(theme.ink) ? theme.background : theme.ink;
    };
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const have = (v: { value: string }) => v.value !== "—";
    const dist = model.hero.find((m) => m.metric === "distance") ?? model.hero[0] ?? null;
    const timer = model.hero.find((m) => m !== dist) ?? null;
    const secondary = model.secondary.filter(have);
    const pace = secondary.find((m) => m.metric === "pace") ?? null;
    const others = secondary.filter((m) => m !== pace);
    const counters = [dist, timer, pace ?? others[0] ?? null].filter((m): m is NonNullable<typeof m> => m !== null && have(m));
    const rest = others.filter((m) => m !== counters[2]);
    // Share Video: the profile sections rise in one after another, then the route draws, figures count, split bars grow and highlights appear as reached.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && splits ? distanceAt(splits, q) : q;
    const kOf = (m: { metric: ShareMetric }) => momentK(model, m.metric, drawn);

    // ---- Split segments (real, derived from cumulative times) ----
    let segs: Seg[] = [];
    let unit = "";
    if (splits) {
      const parsed = splits.map((s) => { const m = /^\s*([\d.]+)\s*(\S*)/.exec(s.label); return { label: s.label, t: seconds(s.time), d: m ? Number(m[1]) : NaN, u: m?.[2]?.toLowerCase() ?? "" }; });
      const ok = parsed.every((p, i) => p.d > (i ? parsed[i - 1]!.d : 0) && p.u === parsed[0]!.u && p.u !== "");
      unit = ok ? parsed[0]!.u : "";
      segs = parsed.map((p, i) => ({ label: p.label, dt: Math.max(1, p.t - (i ? parsed[i - 1]!.t : 0)), dd: ok ? p.d - (i ? parsed[i - 1]!.d : 0) : null }));
    }
    const rate = (s: Seg) => s.dt / (s.dd ?? 1);
    const fastest = segs.length ? segs.reduce((a, b) => (rate(b) < rate(a) ? b : a)) : null;
    const slowest = segs.length > 1 ? segs.reduce((a, b) => (rate(b) > rate(a) ? b : a)) : null;
    const segValue = (s: Seg) => s.dd !== null ? { value: clock(rate(s)), unit: `/${unit}` } : { value: clock(s.dt), unit: "" };

    // ---- Tiles ----
    const text = (x: number, y: number, t: string, size: number, fill: string, weight: 500 | 700 = 500, anchor: "start" | "middle" | "end" = "start") =>
      textElement({ x, y, text: t, size, fill, weight, italic: weight === 700, anchor });
    const numberTile = (label: string, value: string, unitText: string, caption?: string, k = 1): Tile => ({
      draw(x, y, w, h, fill) {
        const tp = w * .08, ls = w * .072;
        const lab = fitText(label.toUpperCase(), regular, ls, w - 2 * tp, measure, .6);
        const v = fitNumber(value, bold, w * .34, w - 2 * tp, measure);
        const c = countFit(v.text, k, bold, v.size, measure);
        const by = y + h / 2 + v.size * .38, us = w * .075;
        const sub = [unitText, caption].filter(Boolean).join(" · ");
        const subFit = sub ? fitText(sub, regular, us, w - 2 * tp, measure, .6) : null;
        return text(x + tp, y + tp + lab.size * .8, lab.text, lab.size, fill.mut)
          + text(x + tp, by, c.text, c.size, fill.fg, 700)
          + (subFit ? text(x + tp, by + us * 1.45, subFit.text, subFit.size, fill.mut) : "");
      },
    });
    const tiles: { route: Tile | null; list: Tile[] } = { route: null, list: [] };
    if (route) {
      tiles.route = {
        plain: true,
        draw(x, y, w, h) {
          const tp = Math.min(w, h) * .09, ls = Math.min(w, h) * .075;
          const sw = Math.max(8, Math.min(w, h) * .03);
          const lab = fitText((dist ? `${dist.value}${dist.unit ? ` ${dist.unit}` : ""}` : "Route").toUpperCase(), regular, ls, w - 2 * tp, measure, .6);
          const box = { x: x + tp, y: y + tp + ls * 1.6, width: w - 2 * tp, height: h - 2 * tp - ls * 1.6 };
          return routeMap(route, box, sw, mapLayer(model)) + routeElements(route, mapRouteBox(box, mapLayer(model)), { line: accentInk, start: theme.accent2, end: accentInk, rim: theme.surface }, sw, drawn)
            + text(x + tp, y + tp + lab.size * .8, lab.text, lab.size, muted);
        },
      };
    }
    if (segs.length) {
      const speeds = segs.map((s) => 1 / rate(s)), top = Math.max(...speeds);
      tiles.list.push({
        plain: true,
        draw(x, y, w, h) {
          const tp = w * .08, ls = w * .072;
          const lab = fitText(`${segs.length} ${segs.length === 1 ? "split" : "splits"}`.toUpperCase(), regular, ls, w - 2 * tp, measure, .6);
          const gap = Math.min(w * .02, ((w - 2 * tp) / segs.length) * .25), bw = (w - 2 * tp - gap * (segs.length - 1)) / segs.length;
          const bt = y + tp + ls * 1.8, bb = y + h - tp;
          const bars = segs.map((s, i) => {
            const g = splitGrown(splits!, drawn, i);
            if (!(g > 0)) return "";
            const bh = Math.max(4, (bb - bt) * (.25 + .75 * (speeds[i]! / top))) * g;
            return `<rect x="${f(x + tp + i * (bw + gap))}" y="${f(bb - bh)}" width="${f(bw)}" height="${f(bh)}" rx="${f(Math.min(bw / 3, 6))}" fill="${s === fastest ? accentInk : muted}" fill-opacity="${s === fastest ? 1 : .6}"/>`;
          }).join("");
          return text(x + tp, y + tp + lab.size * .8, lab.text, lab.size, muted) + bars;
        },
      });
    }
    if (fastest) { const v = segValue(fastest); tiles.list.push(numberTile("Fastest", v.value, v.unit, fastest.label, q)); }
    if (model.date) {
      const [day = "", ...mon] = model.date.split(" ");
      tiles.list.push(numberTile("Date", day, mon.join(" ")));
    }
    const must = rest.map((m) => numberTile(m.label, m.value, m.unit, undefined, kOf(m)));
    if (slowest) { const v = segValue(slowest); tiles.list.push(numberTile("Slowest", v.value, v.unit, slowest.label, q)); }
    for (const m of [dist, timer, pace]) if (m && have(m)) tiles.list.push(numberTile(m.label, m.value, m.unit, undefined, kOf(m)));

    // ---- Header geometry ----
    const hlN = segs.length;
    const hlCols = hlN > P.hlCols * 2 ? Math.ceil(hlN / 2) : P.hlCols;
    const hlRows = Math.ceil(hlN / hlCols);
    const cellW = inner / hlCols;
    const D = Math.min(P.hl, cellW - 14);
    const hlTime = D * .26;
    const hlPitch = D + hlTime * 1.6 + 10;
    const bioTitle = P.title * 1.25, bioDate = model.date ? P.title * .7 : 0;
    const heights = [
      model.brandMark ? P.bar : 0,
      P.av,
      bioTitle + bioDate,
      hlN ? hlRows * hlPitch : 0,
    ].filter((v) => v > 0);
    const sections = heights.length + 1; // + tab row
    const natural = P.top + pad + heights.reduce((a, b) => a + b, 0) + P.tab + pad + P.gap * (sections - 1);
    const tileW = (width - 2 * P.gut) / 3;
    const availAll = height - P.bot - (natural + P.gap);
    const smallCount = tiles.list.length + must.length;
    const hasRoute = tiles.route !== null;
    const minTile = tileW * .62;
    let rows = Math.max(1, Math.floor((availAll + P.gut) / (minTile + P.gut)));
    for (; rows > 1; rows -= 1) {
      const cap = smallCount + (hasRoute ? (rows >= 2 ? 4 : 1) : 0);
      if (cap >= 3 * rows) break;
    }
    const bigRoute = hasRoute && rows >= 2;
    const tileH = Math.min(tileW * 1.4, (availAll - (rows - 1) * P.gut) / rows);
    const used = rows * tileH + (rows - 1) * P.gut;
    const extra = Math.max(0, availAll - used) / sections;
    const gap = P.gap + Math.min(extra, 120);
    const headerH = P.top + pad + heights.reduce((a, b) => a + b, 0) + P.tab + pad + gap * (sections - 1);
    const gridTop = headerH + P.gap + Math.max(0, availAll - used - Math.min(extra, 120) * sections);

    const parts: string[] = [];
    parts.push(`<defs><linearGradient id="gram-ag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.accent}"/><stop offset="1" stop-color="${theme.accent2}"/></linearGradient></defs>`);
    if (!themed) parts.push(`<rect x="${M}" y="${P.top}" width="${width - 2 * M}" height="${f(headerH - P.top)}" rx="${f(P.title * .7)}" fill="${theme.surface}" fill-opacity=".9"/>`);
    let from = parts.length;
    const flush = (order: number) => { parts.push(enter(progress, order, parts.splice(from).join(""))); from = parts.length; };

    let y = P.top + pad;
    // ---- Top bar ----
    if (model.brandMark) {
      const cy = y + P.bar / 2, ns = P.bar * .52;
      const nm = fitText(model.brandMark, bold, ns, inner - 230, measure, .6);
      const nw = measure(nm.text, { ...bold, size: nm.size });
      parts.push(text(px, cy + nm.size * .35, nm.text, nm.size, ink, 700));
      const cx = px + nw + 22;
      parts.push(`<path d="M${f(cx - 10)} ${f(cy - 4)}L${f(cx)} ${f(cy + 6)}L${f(cx + 10)} ${f(cy - 4)}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);
      const gs = P.bar * .26, mx = px + inner - gs, plx = mx - gs * 3.2;
      parts.push(`<rect x="${f(plx - gs)}" y="${f(cy - gs)}" width="${f(gs * 2)}" height="${f(gs * 2)}" rx="${f(gs * .55)}" fill="none" stroke="${ink}" stroke-width="5"/><path d="M${f(plx - gs * .5)} ${f(cy)}H${f(plx + gs * .5)}M${f(plx)} ${f(cy - gs * .5)}V${f(cy + gs * .5)}" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`);
      for (const dy of [-.7, 0, .7]) parts.push(`<path d="M${f(mx - gs)} ${f(cy + dy * gs)}H${f(mx + gs)}" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`);
      y += P.bar + gap;
      flush(0);
    }

    // ---- Profile row ----
    {
      const cy = y + P.av / 2, r = P.av / 2;
      parts.push(`<circle cx="${f(px + r)}" cy="${f(cy)}" r="${f(r - 5)}" fill="none" stroke="url(#gram-ag)" stroke-width="10"/>`);
      parts.push(`<circle cx="${f(px + r)}" cy="${f(cy)}" r="${f(r - 18)}" fill="${theme.accent}"/>${runner(px + r, cy, P.av * .62, onAccent)}`);
      const cx0 = px + P.av + pad * .8, cw = (px + inner - cx0) / Math.max(1, counters.length);
      for (const [i, m] of counters.entries()) {
        const mid = cx0 + cw * (i + .5);
        const unitText = m.value !== "—" && m.unit ? m.unit : "";
        const v = fitNumber(m.value, bold, P.num, cw - 10, measure);
        const ls = P.num * .36;
        const lab = fitText([m.label, unitText].filter(Boolean).join(" · ").toUpperCase(), regular, ls, cw - 8, measure, .6);
        const c = countFit(v.text, kOf(m), bold, v.size, measure);
        parts.push(text(mid, cy + v.size * .08, c.text, c.size, ink, 700, "middle"));
        parts.push(text(mid, cy + v.size * .08 + lab.size * 1.55, lab.text, lab.size, muted, 500, "middle"));
      }
      y += P.av + gap;
      flush(1);
    }

    // ---- Bio ----
    {
      const t = fitText(model.title, bold, P.title, inner, measure, .55);
      parts.push(text(px, y + P.title * .95, t.text, t.size, ink, 700));
      if (model.date) parts.push(text(px, y + bioTitle + bioDate * .8, model.date, P.title * .66, muted));
      y += bioTitle + bioDate + gap;
      flush(2);
    }

    // ---- Highlights ----
    if (hlN) {
      for (const [i, s] of segs.entries()) {
        const row = Math.floor(i / hlCols), col = i % hlCols;
        const cx = px + cellW * (col + .5), cy = y + row * hlPitch + D / 2;
        parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(D / 2 - 3)}" fill="none" stroke="url(#gram-ag)" stroke-width="5"/>`);
        const inside = parts.length;
        parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(D / 2 - 10)}" fill="${mix(base, ink, .1)}"/>`);
        const lab = fitText(splits![i]!.label.replace(/\s*KM$/i, "K").replace(/\s*MI$/i, "M"), bold, D * .3, D * .66, measure, .5);
        parts.push(text(cx, cy + lab.size * .35, lab.text, lab.size, ink, 700, "middle"));
        const tm = fitNumber(splits![i]!.time, regular, hlTime, cellW - 6, measure);
        parts.push(text(cx, y + row * hlPitch + D + tm.size * 1.25, tm.text, tm.size, muted, 500, "middle"));
        parts.push(fade(splitShown(splits!, drawn, i), parts.splice(inside).join("")));
      }
      y += hlRows * hlPitch + gap;
      flush(3);
    }

    // ---- Tab glyph row ----
    {
      const th = P.tab, g = th * .3, cy = y + th / 2;
      parts.push(`<path d="M${M + pad} ${f(y)}H${width - M - pad}" stroke="${muted}" stroke-opacity=".35" stroke-width="2"/>`);
      const third = inner / 3, sw = Math.max(4, th * .06);
      const x1 = px + third * .5, x2 = px + third * 1.5, x3 = px + third * 2.5;
      parts.push(`<rect x="${f(x1 - g)}" y="${f(cy - g)}" width="${f(g * 2)}" height="${f(g * 2)}" rx="${f(g * .2)}" fill="none" stroke="${ink}" stroke-width="${f(sw)}"/><path d="M${f(x1 - g / 3)} ${f(cy - g)}V${f(cy + g)}M${f(x1 + g / 3)} ${f(cy - g)}V${f(cy + g)}M${f(x1 - g)} ${f(cy - g / 3)}H${f(x1 + g)}M${f(x1 - g)} ${f(cy + g / 3)}H${f(x1 + g)}" stroke="${ink}" stroke-width="${f(sw * .7)}"/>`);
      parts.push(`<rect x="${f(x2 - g)}" y="${f(cy - g)}" width="${f(g * 2)}" height="${f(g * 2)}" rx="${f(g * .5)}" fill="none" stroke="${muted}" stroke-width="${f(sw)}"/><path d="M${f(x2 - g * .3)} ${f(cy - g * .5)}L${f(x2 + g * .55)} ${f(cy)}L${f(x2 - g * .3)} ${f(cy + g * .5)}Z" fill="${muted}" stroke="${muted}" stroke-width="${f(sw * .6)}" stroke-linejoin="round"/>`);
      parts.push(`<rect x="${f(x3 - g)}" y="${f(cy - g)}" width="${f(g * 2)}" height="${f(g * 2)}" rx="${f(g * .2)}" fill="none" stroke="${muted}" stroke-width="${f(sw)}"/><circle cx="${f(x3)}" cy="${f(cy - g * .3)}" r="${f(g * .32)}" fill="none" stroke="${muted}" stroke-width="${f(sw * .8)}"/><path d="M${f(x3 - g * .6)} ${f(cy + g * .85)}Q${f(x3)} ${f(cy + g * .1)} ${f(x3 + g * .6)} ${f(cy + g * .85)}" fill="none" stroke="${muted}" stroke-width="${f(sw * .8)}" stroke-linecap="round"/>`);
      parts.push(`<path d="M${f(px + third * .5 - th * .6)} ${f(y + th - 1)}H${f(px + third * .5 + th * .6)}" stroke="${ink}" stroke-width="5"/>`);
      from = parts.length;
    }

    // ---- Grid ----
    const fills: Fill[] = [
      { paint: "url(#gram-ag)", fg: onFill([theme.accent, theme.accent2]), mut: onFill([theme.accent, theme.accent2]), colors: [theme.accent, theme.accent2] },
      { paint: mix(theme.surface, ink, .1), fg: ink, mut: muted, colors: [] },
      { paint: theme.accent2, fg: onFill([theme.accent2]), mut: onFill([theme.accent2]), colors: [theme.accent2] },
      { paint: theme.surface, fg: ink, mut: muted, colors: [] },
    ];
    const plain: Fill = { paint: mix(theme.surface, ink, .06), fg: ink, mut: muted, colors: [] };
    const occupied = new Set<string>();
    const place: { tile: Tile; c: number; r: number; cw: number; rh: number }[] = [];
    if (bigRoute) {
      for (const [c, r] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) occupied.add(`${c},${r}`);
      place.push({ tile: tiles.route!, c: 0, r: 0, cw: 2, rh: 2 });
    }
    const queue = [...(!bigRoute && tiles.route ? [tiles.route] : []), ...must, ...tiles.list];
    let k = 0;
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < 3; c += 1) {
      if (occupied.has(`${c},${r}`)) continue;
      const tile = queue.shift();
      if (tile) place.push({ tile, c, r, cw: 1, rh: 1 });
    }
    for (const { tile, c, r, cw, rh } of place) {
      const x = c * (tileW + P.gut), yy = gridTop + r * (tileH + P.gut);
      const w = tileW * cw + P.gut * (cw - 1), h = tileH * rh + P.gut * (rh - 1);
      const fill = tile.plain ? plain : fills[k++ % fills.length]!;
      parts.push(`<rect x="${f(x)}" y="${f(yy)}" width="${f(w)}" height="${f(h)}" fill="${fill.paint}"/>`);
      parts.push(tile.draw(x, yy, w, h, fill));
    }
    flush(4);

    return svgDocument(model, ctx, parts.join(""));
  },
};
