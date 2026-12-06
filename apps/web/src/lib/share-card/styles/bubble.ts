import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { top: number; av: number; input: number; home: number; margin: number; text: number; gap: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { top: 80, av: 132, input: 170, home: 44, margin: 40, text: 48, gap: 34 },
  portrait: { top: 40, av: 104, input: 134, home: 30, margin: 36, text: 42, gap: 24 },
  square: { top: 24, av: 84, input: 106, home: 22, margin: 32, text: 34, gap: 14 },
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

interface Run { text: string; size: number; unit: string; unitSize: number; width: number }
function run(view: MetricView, size: number, maxW: number, measure: TextMeasure): Run {
  const unit = view.unit !== "" && view.value !== "—" ? view.unit : "";
  const unitW = unit ? measure(unit, { weight: 500, italic: false, size: size * .34 }) + 10 : 0;
  const v = fitNumber(view.value, { weight: 700, italic: true }, size, maxW - unitW, measure);
  return { text: v.text, size: v.size, unit, unitSize: v.size * .34, width: measure(v.text, { weight: 700, italic: true, size: v.size }) };
}

interface Built { min: number; max: number; draw(y: number, h: number): string }
interface Flags { last: boolean; tail: boolean }
interface Block { key: string; side: "in" | "out"; build(flags: Flags): Built }

/** Neutral runner glyph, centred on (cx, cy) inside a circle of diameter d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export const bubble: ShareStyle = {
  id: "bubble",
  name: "Bubble",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    // Share Video: bubbles arrive one after another during the intro, then the heart bubble counts, the map route draws and split rows appear.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const live = (m: MetricView) => momentK(model, m.metric, drawn);
    const count = (m: MetricView, final: string, size: number) => countFit(final, live(m), { weight: 700, italic: true }, size, measure);
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, ts = P.text, s = ts / 46;
    const inner = width - 2 * M;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const incoming = mix(theme.surface, theme.ink, .12);
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const dist = model.hero[0] ?? null;
    const timer = model.hero.find((m) => m.metric === "timer" && m.value !== "—") ?? null;
    const facts = [...model.hero.slice(1), ...model.secondary];
    const sub = backdrop === "theme" ? theme.muted : theme.ink;
    const regular = { weight: 500 as const, italic: false };
    const flat = backdrop === "theme";
    const parts: string[] = [];

    /** Small label on a translucent pill when it would sit directly on a photo. */
    const label = (text: string, size: number, cx: number, base: number, anchor: "start" | "middle" | "end", fill: string) => {
      const w = measure(text, { ...regular, size }), left = anchor === "middle" ? cx - w / 2 : anchor === "end" ? cx - w : cx;
      return (flat ? "" : `<rect x="${f(left - size * .6)}" y="${f(base - size * 1.02)}" width="${f(w + size * 1.2)}" height="${f(size * 1.5)}" rx="${f(size * .75)}" fill="${theme.surface}" fill-opacity=".88"/>`)
        + textElement({ x: cx, y: base, text, size, fill, weight: 500, anchor });
    };

    // ---- Header: avatar, name, chevron ----
    const acy = P.top + P.av / 2;
    parts.push(`<circle cx="${width / 2}" cy="${f(acy)}" r="${P.av / 2}" fill="${theme.accent}"/>${runner(width / 2, acy, P.av * .9, onAccent)}`);
    let hdrBottom = P.top + P.av + ts * .3;
    if (model.brandMark) {
      const ns = ts * .62, nf = fitText(model.brandMark, regular, ns, inner - 120, measure, .6);
      const nw = measure(nf.text, { ...regular, size: nf.size }), base = P.top + P.av + ns * 1.35, ch = ns * .32;
      const x = width / 2 - (nw + ch * 2.4) / 2;
      if (!flat) parts.push(`<rect x="${f(x - ns * .6)}" y="${f(base - ns * 1.02)}" width="${f(nw + ch * 2.4 + ns * 1.2)}" height="${f(ns * 1.5)}" rx="${f(ns * .75)}" fill="${theme.surface}" fill-opacity=".88"/>`);
      parts.push(textElement({ x, y: base, text: nf.text, size: nf.size, fill: theme.ink, weight: 500 }));
      const cx = x + nw + ch * 1.5;
      parts.push(`<path d="M${f(cx - ch * .5)} ${f(base - ns * .66)}L${f(cx + ch * .5)} ${f(base - ns * .34)}L${f(cx - ch * .5)} ${f(base - ns * .02)}" fill="none" stroke="${theme.muted}" stroke-width="${f(Math.max(3, ns * .12))}" stroke-linecap="round" stroke-linejoin="round"/>`);
      hdrBottom = base + ns * .5;
    }

    // ---- Input bar: round plus, pill field, send arrow ----
    const icy = height - P.input + (P.input - P.home) / 2;
    const pr = ts * .62, fh = ts * 1.9, rs = fh * .4;
    parts.push(`<circle cx="${f(M + pr)}" cy="${f(icy)}" r="${f(pr)}" fill="${incoming}"/><path d="M${f(M + pr - pr * .4)} ${f(icy)}H${f(M + pr + pr * .4)}M${f(M + pr)} ${f(icy - pr * .4)}V${f(icy + pr * .4)}" stroke="${theme.ink}" stroke-width="${f(Math.max(4, ts * .1))}" stroke-linecap="round"/>`);
    const fx = M + pr * 2 + ts * .4, fw = width - M - fx;
    parts.push(`<rect x="${f(fx)}" y="${f(icy - fh / 2)}" width="${f(fw)}" height="${f(fh)}" rx="${f(fh / 2)}" fill="${theme.surface}" fill-opacity=".94" stroke="${theme.muted}" stroke-opacity=".55" stroke-width="3"/>`);
    parts.push(textElement({ x: fx + ts * .75, y: icy + ts * .3, text: "Message", size: ts * .9, fill: theme.muted, weight: 500 }));
    const scx = fx + fw - fh / 2, a = rs * .45;
    parts.push(`<circle cx="${f(scx)}" cy="${f(icy)}" r="${f(rs)}" fill="${theme.accent}"/><path d="M${f(scx)} ${f(icy + a)}V${f(icy - a)}M${f(scx - a * .85)} ${f(icy - a * .1)}L${f(scx)} ${f(icy - a)}L${f(scx + a * .85)} ${f(icy - a * .1)}" fill="none" stroke="${onAccent}" stroke-width="${f(Math.max(5, ts * .12))}" stroke-linecap="round" stroke-linejoin="round"/>`);
    parts.push(`<rect x="${f((width - 320) / 2)}" y="${f(height - P.home / 2 - 5)}" width="320" height="10" rx="5" fill="${theme.ink}" fill-opacity=".5"/>`);

    // ---- Bubbles ----
    const dlH = ts * .8;
    const delivered = (xr: number, yTop: number) => label("Delivered", ts * .52, xr - ts * .15, yTop + ts * .52, "end", sub);
    /** Rounded bubble with a curled tail at its bottom outer corner. */
    const shape = (x: number, y: number, w: number, h: number, side: "in" | "out", fill: string, tail: boolean, r = Math.min(h / 2, ts * 1)) => {
      const e = side === "out" ? x + w : x, k = side === "out" ? 1 : -1, yb = y + h;
      const px = (d: number) => f(e + k * d * s);
      const t = tail ? `<path d="M${px(-24)} ${f(yb - 24 * s)}C${px(-20)} ${f(yb - 6 * s)} ${px(-4)} ${f(yb)} ${px(10)} ${f(yb + 2 * s)}C${px(-12)} ${f(yb + 8 * s)} ${px(-34)} ${f(yb + 4 * s)} ${px(-44)} ${f(yb - 2 * s)}Z" fill="${fill}"/>` : "";
      return `${t}<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(r)}" fill="${fill}"/>`;
    };
    const xFor = (side: "in" | "out", w: number) => (side === "out" ? width - M - w : M);

    const textBubble = (key: string, text: string): Block => ({
      key, side: "out",
      build({ last, tail }) {
        const padX = ts * .75, bh = ts * 2.2, foot = last ? dlH : 0;
        const fit = fitText(text, regular, ts, inner * .86 - 2 * padX, measure, .6);
        const w = measure(fit.text, { ...regular, size: fit.size }) + 2 * padX, x = xFor("out", w);
        return {
          min: bh + foot, max: bh + foot,
          draw: (y) => shape(x, y, w, bh, "out", theme.accent, tail)
            + textElement({ x: x + padX, y: y + bh / 2 + fit.size * .34, text: fit.text, size: fit.size, fill: onAccent, weight: 500 })
            + (last ? delivered(x + w, y + bh + 4) : ""),
        };
      },
    });

    const heartR = ts * .56;
    const heartInk = contrast(theme.accent2, incoming) >= 2.2 ? theme.accent2 : theme.ink;
    const blocks: Record<string, Block | null> = {
      date: model.date ? {
        key: "date", side: "in",
        build: () => ({ min: ts * 1.1, max: ts * 1.1, draw: (y) => label(model.date!, ts * .6, width / 2, y + ts * .8, "middle", sub) }),
      } : null,
      title: textBubble("title", model.title),
      facts: facts.length ? {
        key: "facts", side: "in",
        build({ tail }) {
          const padX = ts * .75, padY = ts * .55, rh = ts * 1.3, bh = 2 * padY + facts.length * rh, w = Math.min(inner * .76, ts * 13);
          return {
            min: bh, max: bh,
            draw(y) {
              const x = M, out: string[] = [shape(x, y, w, bh, "in", incoming, tail, ts * 1.1)];
              for (const [i, m] of facts.entries()) {
                const base = y + padY + rh * i + rh * .72, lw = measure(m.label, { ...regular, size: ts * .72 });
                const v = run(m, ts * 1.05, w - 2 * padX - lw - ts * .5, measure);
                const vx = x + w - padX - (v.unit ? measure(v.unit, { ...regular, size: v.unitSize }) + 10 : 0);
                out.push(textElement({ x: x + padX + (i === 0 ? ts * .1 : 0), y: base, text: m.label, size: ts * .72, fill: theme.muted, weight: 500 }));
                const lv = count(m, v.text, v.size);
                out.push(textElement({ x: vx, y: base, text: lv.text, size: lv.size, fill: theme.ink, weight: 700, italic: true, anchor: "end" }));
                if (v.unit) out.push(textElement({ x: vx + 10, y: base, text: v.unit, size: v.unitSize, fill: theme.muted, weight: 500 }));
              }
              return out.join("");
            },
          };
        },
      } : null,
      hero: dist ? {
        key: "hero", side: "out",
        build({ last, tail }) {
          const head = heartR * .7, foot = last ? dlH : 0;
          return {
            min: head + ts * 3.4 + foot, max: head + ts * 6 + foot,
            draw(y, h) {
              const bh = h - head - foot, by = y + head, w = Math.min(inner * .82, bh * 2.4), x = xFor("out", w), pd = Math.min(bh * .1, ts * .7);
              const ls = Math.min(ts * .72, bh * .16), r = run(dist, bh * .58, w - 2 * pd, measure);
              const hx = x + heartR * .15, hy = by - heartR * .1, u = heartR * .36;
              const heart = `<path d="M${f(hx)} ${f(hy + u * .95)}C${f(hx - u * 1.6)} ${f(hy - u * .1)} ${f(hx - u * .8)} ${f(hy - u * 1.2)} ${f(hx)} ${f(hy - u * .4)}C${f(hx + u * .8)} ${f(hy - u * 1.2)} ${f(hx + u * 1.6)} ${f(hy - u * .1)} ${f(hx)} ${f(hy + u * .95)}Z" fill="${heartInk}"/>`;
              const lr = count(dist, r.text, r.size);
              return shape(x, by, w, bh, "out", theme.accent, tail, ts * 1.3)
                + `<circle cx="${f(hx)}" cy="${f(hy)}" r="${f(heartR)}" fill="${incoming}" stroke="${theme.background}" stroke-width="${f(ts * .12)}"/>` + heart
                + textElement({ x: x + pd * 1.5 + heartR * .5, y: by + pd + ls * .9, text: dist.label, size: ls, fill: mix(theme.accent, onAccent, .8), weight: 500 })
                + textElement({ x: x + pd * 1.5, y: by + bh - pd * 1.1, text: lr.text, size: lr.size, fill: onAccent, weight: 700, italic: true })
                + (r.unit ? textElement({ x: x + pd * 1.5 + r.width + 10, y: by + bh - pd * 1.1, text: r.unit, size: r.unitSize, fill: mix(theme.accent, onAccent, .85), weight: 500 }) : "")
                + (last ? delivered(x + w, by + bh + 4) : "");
            },
          };
        },
      } : null,
      splits: splits ? {
        key: "splits", side: "in",
        build({ tail }) {
          const n = splits.length, padY = ts * .6, rowMin = ts * 1.1, maxCols = n <= 4 ? 1 : n <= 10 ? 2 : 3;
          return {
            min: 2 * padY + Math.ceil(n / maxCols) * rowMin, max: 2 * padY + Math.min(n, 8) * ts * 1.45,
            draw(y, h) {
              let cols = 1;
              while (cols < maxCols && (h - 2 * padY) / Math.ceil(n / cols) < ts * 1.25) cols += 1;
              const rows = Math.ceil(n / cols), rh = (h - 2 * padY) / rows, wMax = cols === 1 ? inner * .6 : cols === 2 ? inner * .78 : inner * .92;
              const padX = ts * .7, cw = (wMax - 2 * padX) / cols - ts * .3;
              let fs = Math.min(rh * .5, ts * .9);
              const span = (size: number) => Math.max(...splits.map((p) => measure(p.label, { ...regular, size }))) + size * .7 + Math.max(...splits.map((p) => measure(p.time, { weight: 700, italic: true, size })));
              if (span(fs) > cw) fs *= cw / span(fs);
              const lw = Math.max(...splits.map((p) => measure(p.label, { ...regular, size: fs })));
              const colW = span(fs) + ts * .9, w = Math.min(wMax, 2 * padX + cols * colW - ts * .9);
              const out: string[] = [shape(M, y, w, h, "in", incoming, tail, ts * 1.1)];
              const runTime = seconds(splits[splits.length - 1]!.time);
              for (const [i, p] of splits.entries()) {
                const at = seconds(p.time) / runTime;
                if (q < 1 && (Number.isFinite(at) ? at : (i + 1) / n) > q) continue;
                const c = Math.floor(i / rows), r = i % rows, x0 = M + padX + c * colW, tx = x0 + lw + fs * .7, base = y + padY + rh * r + rh / 2 + fs * .34;
                out.push(textElement({ x: x0, y: base, text: p.label, size: fs, fill: theme.muted, weight: 500 }));
                out.push(textElement({ x: tx, y: base, text: p.time, size: fs, fill: theme.ink, weight: 700, italic: true }));
              }
              return out.join("");
            },
          };
        },
      } : null,
      link: route ? {
        key: "link", side: "out",
        build({ last, tail }) {
          const th = ts * 2.85, foot = last ? dlH : 0;
          return {
            min: th + ts * 4 + foot, max: th + ts * 9 + foot,
            draw(y, h) {
              const ch = h - foot, mh = ch - th, w = inner * .8, x = xFor("out", w), cr = ts * .8;
              const base = mix(theme.surface, theme.accent2, .12);
              const line = contrast(theme.accent, base) >= 2.2 ? theme.accent : theme.ink;
              const mapPath = `M${f(x)} ${f(y + mh)}V${f(y + cr)}A${f(cr)} ${f(cr)} 0 0 1 ${f(x + cr)} ${f(y)}H${f(x + w - cr)}A${f(cr)} ${f(cr)} 0 0 1 ${f(x + w)} ${f(y + cr)}V${f(y + mh)}Z`;
              const roads = `M${f(x)} ${f(y + mh * .3)}L${f(x + w)} ${f(y + mh * .58)}M${f(x)} ${f(y + mh * .78)}L${f(x + w)} ${f(y + mh * .66)}M${f(x + w * .3)} ${f(y)}V${f(y + mh)}M${f(x + w * .72)} ${f(y)}L${f(x + w * .62)} ${f(y + mh)}`;
              const pd = Math.min(mh * .12, ts * .9), sub2 = [dist && dist.value !== "—" ? `${dist.value} ${dist.unit}`.trim() : "", timer ? timer.value : ""].filter(Boolean).join("  ·  ");
              const liveSub = [dist && dist.value !== "—" ? `${countUp(dist.value, momentK(model, dist.metric, drawn))} ${dist.unit}`.trim() : "", timer ? countUp(timer.value, momentK(model, timer.metric, drawn)) : ""].filter(Boolean).join("  ·  ");
              const tf = fitText(model.title, { weight: 700, italic: true }, ts * .9, w - 2 * ts * .7, measure, .6);
              const sf = sub2 ? fitText(sub2, regular, ts * .68, w - 2 * ts * .7, measure, .6) : null;
              return shape(x, y, w, ch, "out", incoming, tail, cr)
                + `<path d="${mapPath}" fill="${base}"/><path d="${roads}" stroke="${theme.surface}" stroke-width="${f(Math.max(8, ts * .22))}" stroke-linecap="round" fill="none"/>`
                + `<ellipse cx="${f(x + w * .16)}" cy="${f(y + mh * .82)}" rx="${f(w * .1)}" ry="${f(mh * .13)}" fill="${theme.accent2}" fill-opacity=".16"/>`
                + routeMap(route, { x: x + pd, y: y + pd, width: w - 2 * pd, height: mh - 2 * pd }, Math.max(8, Math.min(ts * .3, mh / 26)), mapLayer(model))
                + routeElements(route, mapRouteBox({ x: x + pd, y: y + pd, width: w - 2 * pd, height: mh - 2 * pd }, mapLayer(model)), { line, start: theme.ink, end: theme.accent2, rim: base }, Math.max(8, Math.min(ts * .3, mh / 26)), drawn)
                + textElement({ x: x + ts * .7, y: y + mh + ts * 1.25, text: tf.text, size: tf.size, fill: theme.ink, weight: 700, italic: true })
                + (sf ? textElement({ x: x + ts * .7, y: y + mh + ts * 2.35, text: sf.text === sub2 ? liveSub : sf.text, size: sf.size, fill: theme.muted, weight: 500 }) : "")
                + (last ? delivered(x + w, y + ch + 4) : "");
            },
          };
        },
      } : null,
    };

    const order = ["date", "title", "facts", "hero", "splits", "link"];
    const priority = ["hero", "facts", "splits", "date", "link", "title"];
    const top = hdrBottom + P.gap, avail = height - P.input - P.gap - top;
    const plan = (keys: string[]) => {
      const list = keys.map((k) => blocks[k]!);
      const lastOut = list.map((b) => b.side).lastIndexOf("out");
      const built = list.map((b, i) => ({ b, v: b.build({ last: i === lastOut, tail: b.key !== "date" && list[i + 1]?.side !== b.side }) }));
      const gaps = built.map(({ b }, i) => (i === 0 ? 0 : list[i - 1]!.key !== "date" && list[i - 1]!.side === b.side ? P.gap * .45 : P.gap));
      return { built, gaps, min: built.reduce((t, { v }) => t + v.min, 0) + gaps.reduce((t, v) => t + v, 0) };
    };
    const chosen = new Set<string>();
    for (const key of priority) {
      if (blocks[key] && plan(order.filter((k) => blocks[k] && (chosen.has(k) || k === key))).min <= avail) chosen.add(key);
    }
    const { built, gaps } = plan(order.filter((k) => chosen.has(k)));
    if (built.length > 0) {
      const heights = built.map(({ v }) => v.min);
      let slack = avail - heights.reduce((t, v) => t + v, 0) - gaps.reduce((t, v) => t + v, 0);
      const caps = built.map(({ v }) => v.max - v.min), capSum = caps.reduce((t, v) => t + v, 0);
      if (capSum > 0 && slack > 0) {
        const add = Math.min(slack, capSum);
        for (const i of heights.keys()) heights[i]! += add * caps[i]! / capSum;
        slack -= add;
      }
      const spaced = gaps.filter((g) => g > 0).length;
      const extra = spaced > 0 ? Math.min(Math.max(slack, 0) / spaced, P.gap * 1.4) : 0;
      slack -= extra * spaced;
      let y = top + Math.max(slack, 0) / 2;
      for (const [i, { v }] of built.entries()) {
        y += gaps[i]! ? gaps[i]! + extra : 0;
        parts.push(enter(progress, i, v.draw(y, heights[i]!), 40));
        y += heights[i]!;
      }
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
