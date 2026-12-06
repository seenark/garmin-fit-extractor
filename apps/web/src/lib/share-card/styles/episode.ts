import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareMetric } from "../metrics";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile {
  margin: number; top: number; bar: number; title: number; meta: number; btn: number; btnGap: number; syn: number; head: number;
  rowMax: number; rowMin: number; rowGap: number; heroMin: number; bottom: number; gap: number; stroke: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { margin: 56, top: 64, bar: 76, title: 168, meta: 46, btn: 104, btnGap: 18, syn: 38, head: 76, rowMax: 176, rowMin: 112, rowGap: 16, heroMin: 520, bottom: 76, gap: 34, stroke: 20 },
  portrait: { margin: 48, top: 34, bar: 64, title: 124, meta: 38, btn: 84, btnGap: 14, syn: 32, head: 62, rowMax: 130, rowMin: 84, rowGap: 12, heroMin: 250, bottom: 44, gap: 24, stroke: 16 },
  square: { margin: 44, top: 24, bar: 54, title: 94, meta: 32, btn: 64, btnGap: 10, syn: 27, head: 48, rowMax: 100, rowMin: 62, rowGap: 8, heroMin: 140, bottom: 30, gap: 16, stroke: 13 },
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

/** "58m" under an hour, "1h 12m" from an hour; with `secs`, "14m 02s". */
function span(total: number, secs: boolean): string {
  const s = Math.round(total);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (secs && h === 0) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/** Neutral runner glyph, centred on (cx, cy) inside a box of size d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export const episode: ShareStyle = {
  id: "episode",
  name: "Cinema",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, inner = width - 2 * M, gap = P.gap;
    const solid = backdrop === "theme";
    const sub = solid ? theme.muted : theme.ink;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const onInk = contrast(theme.ink, theme.background) >= contrast(theme.ink, theme.surface) ? theme.background : theme.surface;
    const scrim = solid ? theme.background : theme.surface;
    const scrimMax = solid ? 1 : .9;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const all = [...model.hero, ...model.secondary];
    const lead = model.hero[0] ?? null;
    const dist = all.find((m) => m.metric === "distance" && m.value !== "—") ?? null;
    const timer = all.find((m) => m.metric === "timer" && m.value !== "—") ?? null;
    const pace = all.find((m) => m.metric === "pace" && m.value !== "—") ?? null;
    const rows = [...model.hero.slice(1), ...model.secondary];
    const cols = rows.length > 2 ? 2 : 1;
    const rowsN = Math.ceil(rows.length / cols);
    const bh = cols === 2 ? Math.round(P.btn * .9) : P.btn;
    // Share Video: the bars and credits rise in one after another, then the key-art route draws, figures count and split tiles roll in as reached; the synopsis lands last.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && splits ? distanceAt(splits, q) : q;
    const kOf = (m: { metric: ShareMetric }) => momentK(model, m.metric, drawn);
    const finishShown = q >= 1 ? 1 : Math.min(1, Math.max(0, (q - .92) / .08));
    const WORDS: Record<string, string> = { distance: "Distance", timer: "Time", pace: "Pace", heartRate: "Heart rate", power: "Power", elevationGain: "Elevation", cadence: "Cadence" };
    const pill = (x: number, y: number, w: number, h: number) => solid ? "" : `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(h / 2)}" fill="${theme.surface}" fill-opacity=".85"/>`;

    // ---- Vertical budget (bottom-up fixed blocks, hero takes the rest) ----
    const topEnd = P.top + P.bar;
    const year = model.date?.slice(-4) ?? null;
    const km = lead?.metric === "distance" ? Number.parseFloat(lead.value.replace(/,/g, "")) : NaN;
    const rating = Number.isFinite(km) && km >= 1 ? `${Math.round(km)}K` : null;
    const tSec = timer ? seconds(timer.value) : NaN;
    const metaOf = (counted: boolean) => [
      year,
      lead ? (lead.value === "—" ? "—" : `${counted ? countUp(lead.value, kOf(lead)) : lead.value} ${lead.unit}`.trim()) : null,
      Number.isFinite(tSec) && lead?.metric !== "timer" ? span(counted ? tSec * momentK(model, "timer", drawn) : tSec, false) : null,
    ].filter((p): p is string => !!p).join(" · ");
    const metaText = metaOf(false);
    const synParts = dist && timer ? `${dist.value} ${dist.unit} in ${timer.value}`.replace(/\s+/g, " ") + (pace ? `, holding ${pace.value} ${pace.unit} on average.` : ".") : null;
    const btnsH = rows.length ? rowsN * bh + (rowsN - 1) * P.btnGap : 0;
    const n = splits?.length ?? 0;
    const fixed = P.bottom + (n ? P.head + gap * .5 : 0) + (synParts ? P.syn + gap * .9 : 0) + (btnsH ? btnsH + gap * .8 : 0)
      + (metaText ? P.meta + gap * .6 : 0) + P.title;
    const avail = height - topEnd - fixed;
    const row = n ? Math.min(P.rowMax, Math.max(P.rowMin, (avail - P.heroMin) / n)) : 0;
    const heroH = Math.max(0, avail - n * row);
    const titleTop = topEnd + heroH;

    const parts: string[] = [];
    const defs: string[] = [];

    // ---- Key art: glows, route, vignette ----
    const gOp = solid ? 1 : .55;
    defs.push(
      `<radialGradient id="epi-glow"><stop offset="0" stop-color="${theme.accent}" stop-opacity="${f(.5 * gOp)}"/><stop offset="1" stop-color="${theme.accent}" stop-opacity="0"/></radialGradient>`,
      `<radialGradient id="epi-glow2"><stop offset="0" stop-color="${theme.accent2}" stop-opacity="${f(.4 * gOp)}"/><stop offset="1" stop-color="${theme.accent2}" stop-opacity="0"/></radialGradient>`,
      `<linearGradient id="epi-tile" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.accent}" stop-opacity=".45"/><stop offset="1" stop-color="${theme.accent2}" stop-opacity=".12"/></linearGradient>`,
    );
    const cx = width / 2, cyHero = topEnd + heroH * .48;
    parts.push(`<ellipse cx="${f(cx)}" cy="${f(cyHero)}" rx="${f(width * .75)}" ry="${f(Math.max(heroH, 300) * .62)}" fill="url(#epi-glow)"/>`);
    parts.push(`<ellipse cx="${f(width * .88)}" cy="${f(topEnd + heroH * .12)}" rx="${f(width * .5)}" ry="${f(Math.max(heroH, 300) * .4)}" fill="url(#epi-glow2)"/>`);
    if (route && heroH > 0) {
      const box = { x: M, y: topEnd + 8, width: inner, height: Math.max(0, heroH - 8 + P.title * .08) };
      parts.push(routeMap(route, box, P.stroke, mapLayer(model)));
      const rb = mapRouteBox(box, mapLayer(model));
      const halo = solid ? theme.accent : theme.surface;
      const hs = P.stroke * 2.4, grow = 2 * (hs - P.stroke);
      parts.push(`<g opacity="${solid ? .28 : .6}">${routeElements(route, { x: rb.x - grow, y: rb.y - grow, width: rb.width + 2 * grow, height: rb.height + 2 * grow }, { line: halo, start: "none", end: "none" }, hs, drawn, false)}</g>`);
      parts.push(routeElements(route, rb, { line: theme.accent, start: theme.ink, end: theme.accent2, rim: solid ? theme.background : theme.surface }, P.stroke, drawn));
    } else if (lead && heroH > 0) {
      const big = fitNumber(lead.value, bold, Math.min(heroH * .62, 520), inner, measure);
      const c = countFit(big.text, kOf(lead), bold, big.size, measure);
      parts.push(textElement({ x: cx, y: topEnd + heroH * .5 + big.size * .3, text: c.text, size: c.size, fill: theme.accent, weight: 700, italic: true, anchor: "middle" }));
    }

    // Vignette: fades the key art into the background (a translucent panel over photos).
    const scrimTop = topEnd + heroH * .3;
    const total = height - scrimTop;
    const at = (y: number) => f(Math.min(1, Math.max(0, (y - scrimTop) / total)));
    defs.push(`<linearGradient id="epi-scrim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${scrim}" stop-opacity="0"/><stop offset="${at(titleTop)}" stop-color="${scrim}" stop-opacity="${f(.62 * scrimMax)}"/><stop offset="${at(titleTop + P.title * .7)}" stop-color="${scrim}" stop-opacity="${f(.9 * scrimMax)}"/><stop offset="1" stop-color="${scrim}" stop-opacity="${scrimMax}"/></linearGradient>`);
    defs.push(`<linearGradient id="epi-top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${scrim}" stop-opacity="${solid ? .8 : .55}"/><stop offset="1" stop-color="${scrim}" stop-opacity="0"/></linearGradient>`);
    parts.push(`<rect y="${f(scrimTop)}" width="${width}" height="${f(total)}" fill="url(#epi-scrim)"/>`);
    parts.push(`<rect width="${width}" height="${f(topEnd + 90)}" fill="url(#epi-top)"/>`);

    // ---- Top row: account name, date, profile tile ----
    let block = parts.length;
    const flush = (order: number) => { parts.push(enter(progress, order, parts.splice(block).join(""))); block = parts.length; };
    const cyBar = P.top + P.bar / 2;
    const av = P.bar * .8;
    const avX = width - M - av;
    parts.push(`<rect x="${f(avX)}" y="${f(cyBar - av / 2)}" width="${f(av)}" height="${f(av)}" rx="${f(av * .2)}" fill="${theme.accent}"/>${runner(avX + av / 2, cyBar, av * .9, onAccent)}`);
    const dsize = P.bar * .34;
    let rightEdge = avX - 18;
    if (model.date) {
      const w = measure(model.date, { ...regular, size: dsize });
      parts.push(pill(rightEdge - w - 24, cyBar - dsize * .95, w + 24, dsize * 1.7));
      parts.push(textElement({ x: rightEdge - 12, y: cyBar + dsize * .36, text: model.date, size: dsize, fill: sub, weight: 500, anchor: "end" }));
      rightEdge -= w + 24;
    }
    if (model.brandMark) {
      const nm = fitText(model.brandMark, regular, P.bar * .38, rightEdge - M - 28, measure, .6);
      const w = measure(nm.text, { ...regular, size: nm.size });
      parts.push(pill(M - 12, cyBar - nm.size * .95, w + 24, nm.size * 1.7));
      parts.push(textElement({ x: M, y: cyBar + nm.size * .36, text: nm.text, size: nm.size, fill: sub, weight: 500 }));
    }
    flush(0);

    // ---- Title block ----
    let y = titleTop;
    const t = fitText(model.title.toUpperCase(), bold, P.title * .95, inner, measure, .45);
    parts.push(textElement({ x: M, y: y + P.title * .78, text: t.text, size: t.size, fill: theme.ink, weight: 700, italic: true }));
    y += P.title;

    if (metaText) {
      y += gap * .6;
      const ms = P.meta * .86;
      const boxW = rating ? measure(rating, { ...regular, size: ms * .8 }) + ms * .9 : 0;
      const m = fitNumber(metaText, regular, ms, inner - (boxW ? boxW + 18 : 0), measure);
      const mw = measure(m.text, { ...regular, size: m.size });
      parts.push(textElement({ x: M, y: y + P.meta * .7, text: q < 1 && m.text === metaText ? metaOf(true) : m.text, size: m.size, fill: sub, weight: 500 }));
      if (rating) {
        const bh = m.size * 1.3, bx = M + mw + 18, by = y + P.meta * .7 - m.size * .95;
        parts.push(fade(finishShown, `<rect x="${f(bx)}" y="${f(by)}" width="${f(boxW)}" height="${f(bh)}" rx="${f(bh * .16)}" fill="none" stroke="${sub}" stroke-opacity=".8" stroke-width="${f(Math.max(2, m.size * .07))}"/>`
          + textElement({ x: bx + boxW / 2, y: by + bh * .74, text: rating, size: m.size * .8, fill: sub, weight: 500, anchor: "middle" })));
      }
      y += P.meta;
    }
    flush(1);

    // ---- Buttons ----
    const pad = bh * .36;
    if (btnsH) y += gap * .8;
    const cw = (inner - (cols - 1) * P.btnGap) / cols;
    for (const [i, m] of rows.entries()) {
      const bx = M + (i % cols) * (cw + P.btnGap), by = y + Math.floor(i / cols) * (bh + P.btnGap);
      const filled = i === 0;
      const fg = filled ? onInk : theme.ink;
      const cyb = by + bh / 2;
      parts.push(`<rect x="${f(bx)}" y="${f(by)}" width="${f(cw)}" height="${bh}" rx="${f(bh * .14)}" fill="${filled ? theme.ink : mix(theme.surface, theme.ink, .14)}"/>`);
      let iconEnd: number;
      if (filled) {
        const ts = bh * .34, tcx = bx + pad + ts * .45;
        parts.push(`<path d="M${f(tcx - ts * .5)} ${f(cyb - ts * .62)}L${f(tcx + ts * .7)} ${f(cyb)}L${f(tcx - ts * .5)} ${f(cyb + ts * .62)}Z" fill="${onInk}" stroke="${onInk}" stroke-width="${f(ts * .12)}" stroke-linejoin="round"/>`);
        iconEnd = bx + pad + ts * 1.5;
      } else {
        const r = bh * .2, icx = bx + pad + r;
        parts.push(`<circle cx="${f(icx)}" cy="${f(cyb)}" r="${f(r)}" fill="none" stroke="${theme.ink}" stroke-width="${f(bh * .05)}"/><path d="M${f(icx)} ${f(cyb - r * .6)}V${f(cyb)}L${f(icx + r * .5)} ${f(cyb + r * .3)}" fill="none" stroke="${theme.ink}" stroke-width="${f(bh * .05)}" stroke-linecap="round" stroke-linejoin="round"/>`);
        iconEnd = icx + r + 20;
      }
      const labFont = filled ? bold : regular;
      const lab = filled ? bh * .4 : bh * .36;
      const labFit = fitText(WORDS[m.metric] ?? m.label, labFont, lab, (cw - 2 * pad - (iconEnd - bx - pad)) * .5, measure, .6);
      const labW = measure(labFit.text, { ...labFont, size: labFit.size });
      parts.push(textElement({ x: iconEnd, y: cyb + labFit.size * .34, text: labFit.text, size: labFit.size, fill: fg, weight: filled ? 700 : 500, italic: filled }));
      const unit = m.value === "—" ? "" : m.unit;
      const us = bh * .3, uW = unit ? measure(unit, { ...regular, size: us }) + 10 : 0;
      const v = fitNumber(m.value, bold, bh * .5, cw - 2 * pad - (iconEnd - bx - pad) - labW - 24 - uW, measure);
      const vx = bx + cw - pad - uW;
      const c = countFit(v.text, kOf(m), bold, v.size, measure);
      parts.push(textElement({ x: vx, y: cyb + v.size * .34, text: c.text, size: c.size, fill: fg, weight: 700, italic: true, anchor: "end" }));
      if (unit) parts.push(textElement({ x: vx + 10, y: cyb + v.size * .34, text: unit, size: us, fill: fg, weight: 500 }));
    }
    y += btnsH;
    flush(2);

    // ---- Synopsis ----
    if (synParts) {
      y += gap * .9;
      const s = fitNumber(synParts, regular, P.syn * .95, inner, measure);
      parts.push(textElement({ x: M, y: y + P.syn * .72, text: s.text, size: s.size, fill: sub, weight: 500 }));
      y += P.syn;
      parts.push(fade(finishShown, parts.splice(block).join("")));
      block = parts.length;
    }

    // ---- Splits ----
    if (splits) {
      y += gap * .5;
      const hs = P.head * .5;
      const hw = measure("Splits", { ...bold, size: hs });
      parts.push(`<path d="M${M} ${f(y + P.head - 4)}H${width - M}" stroke="${sub}" stroke-opacity=".3" stroke-width="2"/>`);
      parts.push(`<rect x="${M}" y="${f(y + P.head - 8)}" width="${f(hw)}" height="8" fill="${theme.accent}"/>`);
      parts.push(textElement({ x: M, y: y + P.head - 22, text: "Splits", size: hs, fill: theme.ink, weight: 700, italic: true }));
      y += P.head + P.rowGap;
      flush(3);
      const clean = (l: string) => l.replace(/\s*km$/i, "");
      const tileH = row - P.rowGap;
      const tileW = Math.min(tileH * 1.75, inner * .4);
      const s1 = Math.min(tileH * .27, P.title * .26);
      const textX = M + tileW + 22;
      for (const [i, sp] of splits.entries()) {
        const rowStart = parts.length;
        const top = y + i * row - P.rowGap * .5 + 4;
        const prev = i > 0 ? splits[i - 1]! : null;
        const end = seconds(sp.time), start = prev ? seconds(prev.time) : 0;
        const seg = Number.isFinite(end) && Number.isFinite(start) ? span(end - start, true) : sp.time;
        const from = prev ? clean(prev.label) : "0";
        parts.push(`<rect x="${M}" y="${f(top)}" width="${f(tileW)}" height="${f(tileH)}" rx="${f(tileH * .1)}" fill="${theme.surface}"/><rect x="${M}" y="${f(top)}" width="${f(tileW)}" height="${f(tileH)}" rx="${f(tileH * .1)}" fill="url(#epi-tile)"/>`);
        const num = fitNumber(clean(sp.label), bold, tileH * .46, tileW - 20, measure);
        parts.push(textElement({ x: M + tileW / 2, y: top + tileH * .56, text: num.text, size: num.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" }));
        const ks = tileH * .17;
        parts.push(textElement({ x: M + tileW / 2, y: top + tileH * .8, text: "KM", size: ks, fill: theme.ink, weight: 500, anchor: "middle" }));
        const bar = Math.max(5, tileH * .07);
        parts.push(`<path d="M${M} ${f(top + tileH - bar)}H${f(M + tileW)}V${f(top + tileH - tileH * .1)}Q${f(M + tileW)} ${f(top + tileH)} ${f(M + tileW - tileH * .1)} ${f(top + tileH)}H${f(M + tileH * .1)}Q${M} ${f(top + tileH)} ${M} ${f(top + tileH - tileH * .1)}Z" fill="${theme.accent}"/>`);
        const durW = measure(seg, { ...regular, size: s1 });
        const t1 = fitText(`Split ${i + 1} · KM ${from}–${clean(sp.label)}`, regular, s1, width - M - textX - durW - 20, measure, .6);
        parts.push(textElement({ x: textX, y: top + tileH * .42, text: t1.text, size: t1.size, fill: theme.ink, weight: 500 }));
        parts.push(textElement({ x: width - M, y: top + tileH * .42, text: seg, size: s1, fill: theme.ink, weight: 500, anchor: "end" }));
        const t2 = fitText(`Running total ${sp.time}`, regular, s1 * .8, width - M - textX, measure, .6);
        parts.push(textElement({ x: textX, y: top + tileH * .76, text: t2.text, size: t2.size, fill: sub, weight: 500 }));
        parts.push(fade(splitShown(splits, drawn, i), parts.splice(rowStart).join("")));
      }
    }

    return svgDocument(model, ctx, `<defs>${defs.join("")}</defs>${parts.join("")}`);
  },
};
