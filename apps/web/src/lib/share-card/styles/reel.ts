import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { m: number; top: number; tab: number; rail: number; unit: number; cap: number; bot: number; prog: number; gap: number; lab: number; splitFs: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { m: 40, top: 84, tab: 46, rail: 150, unit: 190, cap: 44, bot: 74, prog: 10, gap: 28, lab: 44, splitFs: 60 },
  portrait: { m: 34, top: 40, tab: 40, rail: 130, unit: 160, cap: 38, bot: 44, prog: 9, gap: 22, lab: 38, splitFs: 50 },
  square: { m: 30, top: 26, tab: 34, rail: 110, unit: 130, cap: 30, bot: 30, prog: 8, gap: 16, lab: 30, splitFs: 40 },
};

const f = (v: number) => Math.round(v * 10) / 10;

function luminance(hex: string): number {
  const d = hex.replace("#", "");
  const full = d.length === 3 ? [...d].map((c) => c + c).join("") : d;
  const [r, g, b] = [0, 2, 4].map((at) => { const c = parseInt(full.slice(at, at + 2), 16) / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};

/** Neutral runner glyph, centred on (cx, cy) inside a circle of diameter d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

interface Run { text: string; size: number; unit: string; unitSize: number; width: number; unitW: number }
function run(view: MetricView, size: number, maxW: number, measure: TextMeasure): Run {
  const unit = view.unit !== "" && view.value !== "—" ? view.unit : "";
  const unitW = unit ? measure(unit, { weight: 500, italic: false, size: size * .34 }) + 12 : 0;
  const v = fitNumber(view.value, { weight: 700, italic: true }, size, maxW - unitW, measure);
  const unitSize = v.size * .34;
  return { text: v.text, size: v.size, unit, unitSize, width: measure(v.text, { weight: 700, italic: true, size: v.size }), unitW: unit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + 12 : 0 };
}

/** Densest column count at which every split fits the box; returns the cell font size. */
function gridFor(splits: NonNullable<ShareCardModel["splits"]>, w: number, hMax: number, cap: number, measure: TextMeasure) {
  const t1 = Math.max(...splits.map((s) => measure(s.time, { weight: 700, italic: true, size: 100 }))) / 100;
  const l1 = Math.max(...splits.map((s) => measure(s.label, { weight: 500, italic: false, size: 100 }))) / 100 * .6;
  let best = { cols: 1, rows: splits.length, fs: 0 };
  for (let cols = 1; cols <= Math.min(splits.length, 12); cols++) {
    const rows = Math.ceil(splits.length / cols);
    const fs = Math.min(cap, (w / cols - 14) / Math.max(t1, l1), hMax / (rows * 1.9));
    if (fs > best.fs + .01) best = { cols, rows, fs };
  }
  return best;
}

export const reel: ShareStyle = {
  id: "reel",
  name: "Reel",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width: W, height: H, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.m;
    const themed = backdrop === "theme";
    const base = themed ? theme.background : theme.surface;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const accentInk = contrast(theme.accent, base) >= 2.2 ? theme.accent : theme.ink;
    const sub = themed ? theme.muted : theme.ink;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const dist = model.hero.find((m) => m.metric === "distance") ?? model.hero[0] ?? null;
    const timer = model.hero.find((m) => m.metric === "timer" && m.value !== "—") ?? null;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const parts: string[] = [];
    // Share Video: the player chrome rises in block by block, then the scrub bar runs, the route draws, figures count and split cells appear as reached.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && splits ? distanceAt(splits, q) : q;
    const kOf = (m: MetricView) => momentK(model, m.metric, drawn);
    let block = 0;
    const flush = (order: number) => { parts.push(enter(progress, order, parts.splice(block).join(""))); block = parts.length; };
    const panel = (x: number, y: number, w: number, h: number, r: number) =>
      themed ? "" : `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(Math.max(h, 0))}" rx="${f(r)}" fill="${theme.surface}" fill-opacity=".8"/>`;

    // ---- Top tabs ----
    const ts = P.tab, tabH = ts * 1.9, tabsBottom = P.top + tabH;
    const tabs = splits ? ["Run", "Splits"] : ["Run"];
    const tabW = tabs.map((t, i) => measure(t, { ...(i === 0 ? bold : regular), size: ts }));
    const tgap = ts * 1.6, total = tabW.reduce((s, v) => s + v, 0) + tgap * (tabs.length - 1);
    let tx = (W - total) / 2;
    parts.push(panel(tx - ts, P.top, total + 2 * ts, tabH, tabH / 2));
    for (const [i, t] of tabs.entries()) {
      parts.push(textElement({ x: tx, y: P.top + ts * 1.15, text: t, size: ts, fill: i === 0 ? theme.ink : sub, weight: i === 0 ? 700 : 500, italic: i === 0 }));
      if (i === 0) parts.push(`<rect x="${f(tx + tabW[0]! * .2)}" y="${f(P.top + ts * 1.4)}" width="${f(tabW[0]! * .6)}" height="${f(ts * .12)}" rx="${f(ts * .06)}" fill="${theme.accent}"/>`);
      tx += tabW[i]! + tgap;
    }
    const sx = W - M - ts * .6, sy = P.top + tabH / 2, sr = ts * .42;
    parts.push(panel(sx - ts * 1.1, sy - ts * .95, ts * 1.7, ts * 1.9, ts * .95));
    parts.push(`<circle cx="${f(sx - sr * .25)}" cy="${f(sy - sr * .25)}" r="${f(sr)}" fill="none" stroke="${theme.ink}" stroke-width="${f(ts * .12)}"/><path d="M${f(sx + sr * .55)} ${f(sy + sr * .55)}L${f(sx + sr * 1.3)} ${f(sy + sr * 1.3)}" stroke="${theme.ink}" stroke-width="${f(ts * .14)}" stroke-linecap="round"/>`);
    flush(0);

    // ---- Bottom progress bar (chapter ticks = split boundaries) ----
    const progY = H - P.bot - P.prog;
    parts.push(`<rect y="${progY}" width="${W}" height="${P.prog}" fill="${themed ? theme.muted : theme.surface}" fill-opacity="${themed ? .35 : .75}"/>`);
    parts.push(`<rect y="${progY}" width="${q >= 1 ? W : f(W * q)}" height="${P.prog}" fill="${theme.accent}"/>`);
    if (splits) {
      const total = parseFloat(splits[splits.length - 1]!.label);
      for (const s of splits.slice(0, -1)) {
        const k = parseFloat(s.label) / total;
        if (Number.isFinite(k) && k > 0 && k < 1) parts.push(`<rect x="${f(W * k - 2)}" y="${progY}" width="4" height="${P.prog}" fill="${base}"/>`);
      }
    }
    block = parts.length;

    // ---- Bottom-left caption ----
    const cs = P.cap, pad = themed ? 0 : cs * .6;
    const railX = W - M - P.rail;
    const cw = railX - 24 - M;
    const innerW = cw - 2 * pad;
    const rows: { h: number; draw: (y: number) => string }[] = [];
    if (model.brandMark) {
      const fit = fitText(`@${model.brandMark}`, bold, cs * 1.1, innerW, measure, .6);
      rows.push({ h: cs * 1.6, draw: (y) => textElement({ x: M + pad, y: y + cs * 1.1, text: fit.text, size: fit.size, fill: theme.ink, weight: 700, italic: true }) });
    }
    const title = fitText(model.title, regular, cs * 1.05, innerW, measure, .6);
    rows.push({ h: cs * 1.5, draw: (y) => textElement({ x: M + pad, y: y + cs * 1.05, text: title.text, size: title.size, fill: theme.ink, weight: 500 }) });
    const saidOf = (counted: boolean) => dist && dist.value !== "—" ? `${counted ? countUp(dist.value, momentK(model, dist.metric, drawn)) : dist.value}${dist.unit ? ` ${dist.unit}` : ""}${timer ? ` in ${counted ? countUp(timer.value, momentK(model, timer.metric, drawn)) : timer.value}` : ""}` : "";
    const said = saidOf(false);
    if (said) {
      const fit = fitText(said, regular, cs * .95, innerW, measure, .6);
      rows.push({ h: cs * 1.4, draw: (y) => textElement({ x: M + pad, y: y + cs * .95, text: q < 1 && fit.text === said ? saidOf(true) : fit.text, size: fit.size, fill: sub, weight: 500 }) });
    }
    const tags = ["#run", splits ? "#splits" : "", route ? "#route" : "", model.date ? `#${model.date.replace(/ /g, "")}` : ""].filter(Boolean).join(" ");
    const tagFit = fitText(tags, bold, cs * .98, innerW, measure, .6);
    rows.push({ h: cs * 1.5, draw: (y) => textElement({ x: M + pad, y: y + cs * 1.0, text: tagFit.text, size: tagFit.size, fill: accentInk, weight: 700, italic: true }) });
    const tickX = M + pad + cs * 1.5, tickW = innerW - cs * 1.5;
    const unitT = `${model.title}  •  `, unitTW = Math.max(measure(unitT, { ...regular, size: cs * .95 }), 1);
    rows.push({
      h: cs * 1.6,
      draw(y) {
        const cy = y + cs * .8, nx = M + pad + cs * .3, ns = cs * .5;
        const note = `<ellipse cx="${f(nx)}" cy="${f(cy + ns * .55)}" rx="${f(ns * .4)}" ry="${f(ns * .3)}" fill="${theme.ink}" transform="rotate(-20 ${f(nx)} ${f(cy + ns * .55)})"/><path d="M${f(nx + ns * .34)} ${f(cy + ns * .45)}V${f(cy - ns * .75)}L${f(nx + ns * .85)} ${f(cy - ns * .45)}" fill="none" stroke="${theme.ink}" stroke-width="${f(ns * .18)}" stroke-linecap="round" stroke-linejoin="round"/>`;
        let line = "";
        for (let x = tickX, n = 0; x < tickX + tickW && n < 12; x += unitTW, n++) line += textElement({ x, y: y + cs * 1.1, text: unitT, size: cs * .95, fill: theme.ink, weight: 500 });
        return `${note}<clipPath id="reel-tick"><rect x="${f(tickX)}" y="${f(y)}" width="${f(tickW)}" height="${f(cs * 1.6)}"/></clipPath><g clip-path="url(#reel-tick)">${line}</g>`;
      },
    });
    const capBottom = progY - P.gap;
    const capH = rows.reduce((s, r) => s + r.h, 0) + 2 * pad;
    const capTop = capBottom - capH;
    parts.push(panel(M, capTop, cw, capH, cs));
    let cyRow = capTop + pad;
    for (const row of rows) { parts.push(row.draw(cyRow)); cyRow += row.h; }
    flush(1);
    const buttons: { kind: "heart" | "bubble" | "mark" | "share" | "bolt" | "ring"; view: MetricView }[] = [];
    const kindOf: Record<string, "heart" | "bubble" | "mark" | "share" | "bolt" | "ring"> = { heartRate: "heart", pace: "bubble", elevationGain: "mark", timer: "share", power: "bolt" };
    const railOrder = ["heartRate", "pace", "elevationGain"];
    const rank = (m: MetricView) => { const i = railOrder.indexOf(m.metric); return i < 0 ? railOrder.length : i; };
    for (const view of [...model.secondary].sort((a, b) => rank(a) - rank(b))) buttons.push({ kind: kindOf[view.metric] ?? "ring", view });
    for (const view of model.hero) if (view !== dist) buttons.push({ kind: kindOf[view.metric] ?? "ring", view });

    // ---- Right action rail ----
    const railTopMin = tabsBottom + P.gap;
    const railPad = themed ? 0 : P.rail * .12;
    const u = Math.min(P.unit, (capBottom - railTopMin - 2 * railPad) / (buttons.length + 1));
    const railH = (buttons.length + 1) * u + 2 * railPad;
    const railTop = capBottom - railH;
    parts.push(panel(railX, railTop, P.rail, railH, P.rail * .34));
    const rcx = railX + P.rail / 2;
    let by = railTop + railPad;
    const ad = Math.min(P.rail * .66, u * .74);
    const acy = by + ad / 2;
    parts.push(`<circle cx="${f(rcx)}" cy="${f(acy)}" r="${f(ad / 2)}" fill="${theme.accent2}" stroke="${theme.ink}" stroke-width="${f(ad * .05)}"/>${runner(rcx, acy, ad * .9, contrast(theme.accent2, theme.background) >= contrast(theme.accent2, theme.ink) ? theme.background : theme.ink)}`);
    const pr = ad * .19;
    parts.push(`<circle cx="${f(rcx)}" cy="${f(acy + ad / 2)}" r="${f(pr)}" fill="${theme.accent}"/><path d="M${f(rcx - pr * .5)} ${f(acy + ad / 2)}H${f(rcx + pr * .5)}M${f(rcx)} ${f(acy + ad / 2 - pr * .5)}V${f(acy + ad / 2 + pr * .5)}" stroke="${onAccent}" stroke-width="${f(pr * .26)}" stroke-linecap="round"/>`);
    by += u;
    const g = u * .34, vs = u * .22, us = u * .15;
    for (const b of buttons) {
      const cx = rcx, cy = by + g * .55, ink = b.kind === "heart" ? accentInk : theme.ink;
      const qy = (y: number) => f(cy + y * g);
      const q = (x: number, y: number) => `${f(cx + x * g)} ${f(cy + y * g)}`;
      if (b.kind === "heart") parts.push(`<path d="M${q(0, .46)}C${q(-.8, -.06)} ${q(-.5, -.56)} ${q(0, -.2)}C${q(.5, -.56)} ${q(.8, -.06)} ${q(0, .46)}Z" fill="${ink}"/>`);
      else if (b.kind === "bubble") parts.push(`<path d="M${q(-.4, -.46)}H${f(cx + .4 * g)}Q${q(.55, -.46)} ${q(.55, -.3)}V${qy(.2)}Q${q(.55, .36)} ${q(.4, .36)}H${f(cx - .1 * g)}L${q(-.42, .6)}V${qy(.36)}Q${q(-.55, .36)} ${q(-.55, .2)}V${qy(-.3)}Q${q(-.55, -.46)} ${q(-.4, -.46)}Z" fill="${ink}"/>` + [-.24, 0, .24].map((dx) => `<circle cx="${f(cx + dx * g)}" cy="${f(cy - .05 * g)}" r="${f(g * .06)}" fill="${base}"/>`).join(""));
      else if (b.kind === "mark") parts.push(`<path d="M${q(-.34, -.5)}H${f(cx + .34 * g)}V${qy(.5)}L${q(0, .2)}L${q(-.34, .5)}Z" fill="${ink}" stroke="${ink}" stroke-width="${f(g * .1)}" stroke-linejoin="round"/>`);
      else if (b.kind === "bolt") parts.push(`<path d="M${q(.12, -.54)}L${q(-.38, .1)}H${f(cx - .02 * g)}L${q(-.12, .56)}L${q(.4, -.1)}H${f(cx + .04 * g)}Z" fill="${ink}" stroke="${ink}" stroke-width="${f(g * .06)}" stroke-linejoin="round"/>`);
      else if (b.kind === "ring") parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(g * .42)}" fill="none" stroke="${ink}" stroke-width="${f(g * .16)}"/><circle cx="${f(cx)}" cy="${f(cy)}" r="${f(g * .13)}" fill="${ink}"/>`);
      else parts.push(`<path d="M${q(.6, -.02)}L${q(.05, -.5)}V${qy(-.24)}C${q(-.5, -.18)} ${q(-.62, .2)} ${q(-.6, .5)}C${q(-.4, .14)} ${q(-.2, .08)} ${q(.05, .12)}V${qy(.4)}Z" fill="${ink}" stroke="${ink}" stroke-width="${f(g * .06)}" stroke-linejoin="round"/>`);
      const v = fitNumber(b.view.value, bold, vs, P.rail - 12, measure);
      const counted = countFit(v.text, kOf(b.view), bold, v.size, measure);
      let ty = by + g * 1.1 + vs * .9;
      parts.push(textElement({ x: cx, y: ty, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" }));
      const unit = b.view.value !== "—" ? b.view.unit : "";
      for (const line of [unit, b.view.label]) {
        if (!line) continue;
        ty += us * 1.15;
        const un = fitText(line, regular, us, P.rail - 12, measure, .6);
        parts.push(textElement({ x: cx, y: ty, text: un.text, size: un.size, fill: sub, weight: 500, anchor: "middle" }));
      }
      by += u;
    }
    flush(2);

    // ---- Video area: distance, route, splits ----
    const zx = M, zw = railX - 24 - M, zy = tabsBottom + P.gap, zh = capTop - P.gap - zy;
    if (zh > 0 && zw > 0) {
      const lab = P.lab * .8, zp = themed ? 0 : P.lab * .55;
      const splitCap = splits ? zh * .36 : 0;
      const g2 = splits ? gridFor(splits, zw - 2 * zp, splitCap - 2 * zp - lab, P.splitFs, measure) : null;
      const splitH = g2 ? g2.rows * g2.fs * 1.9 + 2 * zp : 0;
      const r = dist ? run(dist, Math.min(zh * (route ? .3 : .42), 520), zw - 2 * zp, measure) : null;
      const distH = r ? lab * 1.5 + r.size * .86 + 2 * zp : 0;
      const gap = P.gap;
      const routeH = route ? Math.max(zh - distH - splitH - (distH ? gap : 0) - (splitH ? gap : 0), 0) : 0;
      const used = distH + routeH + splitH + (distH && (routeH || splitH) ? gap : 0) + (routeH && splitH ? gap : 0);
      let y = zy + (route ? 0 : Math.max(zh - used, 0) / 2);
      if (r && dist) {
        const innerWd = Math.max(r.width + r.unitW, measure(dist.label, { ...regular, size: lab })) + 2 * zp;
        parts.push(panel(zx, y, innerWd, distH, P.lab * .6));
        parts.push(textElement({ x: zx + zp, y: y + zp + lab * 1.05, text: dist.label, size: lab, fill: sub, weight: 500 }));
        const base0 = y + zp + lab * 1.5 + r.size * .86;
        const counted = countFit(r.text, momentK(model, dist.metric, drawn), bold, r.size, measure);
        parts.push(textElement({ x: zx + zp, y: base0, text: counted.text, size: counted.size, fill: themed ? accentInk : theme.ink, weight: 700, italic: true }));
        if (r.unit) parts.push(textElement({ x: zx + zp + r.width + 12, y: base0, text: r.unit, size: r.unitSize, fill: sub, weight: 500 }));
        y += distH + gap;
        flush(3);
      }
      if (route && routeH > 40) {
        const box = { x: zx, y, width: zw, height: routeH };
        const sw = Math.min(Math.max(10, routeH / 34), 24);
        parts.push(routeMap(route, box, sw, mapLayer(model)));
        const rb = mapRouteBox(box, mapLayer(model));
        if (!themed) parts.push(routeElements(route, rb, { line: theme.surface, start: theme.surface, end: theme.surface }, sw + 12, drawn, false));
        parts.push(routeElements(route, rb, { line: accentInk === theme.accent ? theme.accent : theme.ink, start: theme.ink, end: theme.accent2, rim: base }, sw, drawn));
        y += routeH + gap;
      }
      block = parts.length;
      if (splits && g2) {
        const top = y;
        parts.push(panel(zx, top, zw, splitH, P.lab * .6));
        if (themed) parts.push(`<path d="M${zx} ${f(top)}H${zx + zw}" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`);
        const cw2 = (zw - 2 * zp) / g2.cols, ch = g2.fs * 1.9;
        for (const [i, s] of splits.entries()) {
          const col = i % g2.cols, row = Math.floor(i / g2.cols), last = i === splits.length - 1;
          const cellStart = parts.length;
          const cx0 = zx + zp + col * cw2, cy0 = top + zp + row * ch;
          parts.push(textElement({ x: cx0 + 4, y: cy0 + g2.fs * .62, text: s.label, size: g2.fs * .6, fill: sub, weight: 500 }));
          parts.push(textElement({ x: cx0 + 4, y: cy0 + g2.fs * 1.6, text: s.time, size: g2.fs, fill: last ? accentInk : theme.ink, weight: 700, italic: true }));
          parts.push(fade(splitShown(splits, drawn, i), parts.splice(cellStart).join("")));
        }
        flush(4);
      }
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
