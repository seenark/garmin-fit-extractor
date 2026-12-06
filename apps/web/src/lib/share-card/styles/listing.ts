import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, splitGrown, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile {
  top: number; m: number; icon: number; ts: number; ds: number; pill: number; strip: number; sv: number; sl: number;
  hs: number; row: number; rs: number; gap: number; pad: number; foot: number; cg: number; cp: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { top: 100, m: 56, icon: 240, ts: 64, ds: 38, pill: 76, strip: 230, sv: 80, sl: 28, hs: 52, row: 64, rs: 38, gap: 46, pad: 30, foot: 32, cg: 24, cp: 28 },
  portrait: { top: 44, m: 48, icon: 190, ts: 54, ds: 32, pill: 64, strip: 190, sv: 66, sl: 24, hs: 44, row: 50, rs: 32, gap: 30, pad: 26, foot: 28, cg: 20, cp: 24 },
  square: { top: 30, m: 44, icon: 150, ts: 44, ds: 28, pill: 50, strip: 150, sv: 54, sl: 21, hs: 36, row: 44, rs: 26, gap: 20, pad: 16, foot: 24, cg: 16, cp: 18 },
};

const f = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const seconds = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);
const clock = (s: number) => {
  const r = Math.round(s), h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60), sec = r % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};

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

interface Section { h: number; draw(y: number): string }

export const listing: ShareStyle = {
  id: "listing",
  name: "Listing",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const photo = backdrop !== "theme";
    const M = P.m, pad = photo ? P.pad : 0, W = width - 2 * M, x0 = M + pad, cW = W - 2 * pad;
    const reg = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const onGrad = [theme.background, theme.ink].reduce((best, c) => Math.min(contrast(c, theme.accent), contrast(c, theme.accent2)) > Math.min(contrast(best, theme.accent), contrast(best, theme.accent2)) ? c : best);
    const accentInk = contrast(theme.accent, theme.surface) >= 2.6 ? theme.accent : theme.ink;
    const pillFill = mix(theme.surface, theme.ink, .12);
    const cardFill = mix(theme.surface, theme.ink, .08);
    const pillInk = contrast(accentInk, pillFill) >= 3 ? accentInk : theme.ink;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const dist = model.hero.find((m) => m.metric === "distance" && m.value !== "—") ?? null;
    const all = [...model.hero, ...model.secondary].filter((m) => m.value !== "—");
    const stripItems = all.slice(0, 4);
    const caption = (m: MetricView) => m.unit || "total";
    // Share Video: sections rise in one after another, then the route draws at the run's pace while numbers count and split bars grow.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && splits ? distanceAt(splits, q) : q;
    const kOf = (m: MetricView) => momentK(model, m.metric, drawn);
    const panel = (y: number, h: number) => photo ? `<rect x="${M}" y="${f(y)}" width="${W}" height="${f(h)}" rx="${f(P.pad + 14)}" fill="${theme.surface}" fill-opacity=".9"/>` : "";

    const defs = `<defs><linearGradient id="lst-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.accent}"/><stop offset="1" stop-color="${theme.accent2}"/></linearGradient><linearGradient id="lst-g2" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${theme.accent2}"/><stop offset="1" stop-color="${theme.accent}"/></linearGradient></defs>`;
    const sections: Section[] = [];

    // ---- Header: app icon, name, subtitle, value pill ----
    sections.push({
      h: P.icon + 2 * pad,
      draw(y) {
        const iy = y + pad, s = P.icon, out: string[] = [panel(y, s + 2 * pad)];
        out.push(`<rect x="${x0}" y="${f(iy)}" width="${s}" height="${s}" rx="${f(s * .225)}" fill="url(#lst-g)" stroke="${theme.ink}" stroke-opacity=".12" stroke-width="2"/>`);
        out.push(route
          ? routeElements(route, { x: x0 + s * .14, y: iy + s * .14, width: s * .72, height: s * .72 }, { line: onGrad, start: onGrad, end: onGrad }, s * .04)
          : runner(x0 + s / 2, iy + s / 2, s * .7, onGrad));
        const tx = x0 + s + P.ts * .5, right = x0 + cW;
        const t = fitText(model.title, reg, P.ts, right - tx, measure, .5);
        const tBase = iy + P.ts * (model.date ? .92 : 1.05);
        out.push(textElement({ x: tx, y: tBase, text: t.text, size: t.size, fill: theme.ink, weight: 500 }));
        if (model.date) out.push(textElement({ x: tx, y: tBase + P.ds * 1.35, text: model.date, size: P.ds, fill: theme.muted, weight: 500 }));
        const py = iy + s - P.pill, share = P.pill;
        const sx = right - share;
        if (dist) {
          const unitSize = P.pill * .34, unitW = measure(dist.unit, { ...reg, size: unitSize }) + 8;
          const v = fitNumber(dist.value, bold, P.pill * .6, right - share - 16 - tx - P.pill * .9 - unitW, measure);
          const vw = measure(v.text, { ...bold, size: v.size });
          const pw = P.pill * .45 * 2 + vw + unitW;
          out.push(`<rect x="${f(tx)}" y="${f(py)}" width="${f(pw)}" height="${P.pill}" rx="${P.pill / 2}" fill="${pillFill}"/>`);
          const c = countFit(v.text, momentK(model, dist.metric, drawn), bold, v.size, measure);
          out.push(textElement({ x: tx + P.pill * .45, y: py + P.pill / 2 + v.size * .34, text: c.text, size: c.size, fill: pillInk, weight: 700, italic: true }));
          out.push(textElement({ x: tx + P.pill * .45 + vw + 8, y: py + P.pill / 2 + v.size * .34, text: dist.unit, size: unitSize, fill: pillInk, weight: 500 }));
        }
        const cx = sx + share / 2, cy = py + share / 2, d = share;
        out.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${d / 2}" fill="${pillFill}"/><path d="M${f(cx)} ${f(cy + d * .16)}V${f(cy - d * .26)}M${f(cx - d * .12)} ${f(cy - d * .14)}L${f(cx)} ${f(cy - d * .26)}L${f(cx + d * .12)} ${f(cy - d * .14)}M${f(cx - d * .14)} ${f(cy - d * .03)}H${f(cx - d * .22)}V${f(cy + d * .28)}H${f(cx + d * .22)}V${f(cy - d * .03)}H${f(cx + d * .14)}" fill="none" stroke="${pillInk}" stroke-width="${f(d * .07)}" stroke-linecap="round" stroke-linejoin="round"/>`);
        return out.join("");
      },
    });

    // ---- Info strip: label / value / caption columns ----
    if (stripItems.length > 0) {
      sections.push({
        h: P.strip + 2 * pad,
        draw(y) {
          const t = y + pad, col = cW / stripItems.length, out: string[] = [panel(y, P.strip + 2 * pad)];
          out.push(`<path d="M${x0} ${f(t)}H${x0 + cW}M${x0} ${f(t + P.strip)}H${x0 + cW}" stroke="${theme.muted}" stroke-opacity=".45" stroke-width="2"/>`);
          for (const [i, m] of stripItems.entries()) {
            const cx = x0 + col * (i + .5);
            if (i > 0) out.push(`<path d="M${f(x0 + col * i)} ${f(t + P.strip * .17)}V${f(t + P.strip * .83)}" stroke="${theme.muted}" stroke-opacity=".45" stroke-width="2"/>`);
            const maxW = col - 28;
            const l = fitText(m.label.toUpperCase(), reg, P.sl, maxW, measure, .6);
            out.push(textElement({ x: cx, y: t + P.strip * .25, text: l.text, size: l.size, fill: theme.muted, weight: 500, anchor: "middle" }));
            const v = fitNumber(m.value, bold, P.sv, maxW, measure);
            const cnt = countFit(v.text, kOf(m), bold, v.size, measure);
            out.push(textElement({ x: cx, y: t + P.strip * .64, text: cnt.text, size: cnt.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" }));
            const c = fitText(caption(m), reg, P.sl, maxW, measure, .6);
            out.push(textElement({ x: cx, y: t + P.strip * .87, text: c.text, size: c.size, fill: theme.muted, weight: 500, anchor: "middle" }));
          }
          return out.join("");
        },
      });
    }

    // ---- Heights that depend on each other: carousel card vs. version-history rows ----
    const hdH = P.hs * 1.3;
    const footH = model.brandMark ? P.foot * 1.9 : 0;
    const nSec = sections.length + 1 + (splits ? 1 : 0) + (model.brandMark ? 1 : 0);
    const nCards = Math.max(2, (route ? 1 : 0) + (splits ? 1 : 0) + 1);
    const cw = (cW - (nCards - 1) * P.cg) / nCards;
    const cardMin = cw * .55, cardMax = cw * 2.05;
    const cols = !splits ? 1 : splits.length <= 6 ? 1 : splits.length <= 14 ? 2 : 3;
    const rows = splits ? Math.ceil(splits.length / cols) : 0;
    const fixed = P.top + sections.reduce((s, c) => s + c.h, 0) + footH + M + P.gap * (nSec - 1) + 2 * pad + hdH + (splits ? 2 * pad + hdH : 0);
    const room = height - fixed;
    const rowH = rows ? clamp((room - cardMin) / rows, Math.max(P.row * .75, 44), P.row) : 0;
    const cardH = clamp(room - rows * rowH, cardMin, cardMax);
    const slack = Math.max(0, room - rows * rowH - cardH);
    const gap = P.gap + slack / (nSec - 1);

    // ---- Preview carousel ----
    const cards: ((x: number, y: number) => string)[] = [];
    const cp = P.cp;
    if (route) {
      cards.push((x, y) => {
        const out = [`<rect x="${f(x)}" y="${f(y)}" width="${f(cw)}" height="${f(cardH)}" rx="${f(cp)}" fill="url(#lst-g)"/>`];
        const labelH = dist ? P.sv * 1.3 : 0;
        const box = { x: x + cp, y: y + cp, width: cw - 2 * cp, height: cardH - 2 * cp - labelH }, map = mapLayer(model);
        out.push(routeMap(route, box, P.sv * .14, map && { ...map, ink: onGrad, muted: onGrad }));
        out.push(routeElements(route, mapRouteBox(box, map && { ...map, ink: onGrad, muted: onGrad }), { line: onGrad, start: onGrad, end: onGrad }, P.sv * .14, drawn));
        if (dist) {
          const v = fitNumber(`${dist.value} ${dist.unit}`.trim(), bold, P.sv * .8, cw - 2 * cp, measure);
          const c = v.text.startsWith(dist.value) ? countFit(dist.value, momentK(model, dist.metric, drawn), bold, v.size, measure) : { text: "", size: v.size };
          out.push(textElement({ x: x + cp, y: y + cardH - cp - v.size * .1, text: v.text.startsWith(dist.value) ? c.text + v.text.slice(dist.value.length) : v.text, size: c.size, fill: onGrad, weight: 700, italic: true }));
        }
        return out.join("");
      });
    }
    if (splits) {
      cards.push((x, y) => {
        const out = [`<rect x="${f(x)}" y="${f(y)}" width="${f(cw)}" height="${f(cardH)}" rx="${f(cp)}" fill="${cardFill}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`];
        out.push(textElement({ x: x + cp, y: y + cp + P.sl, text: "SPLITS", size: P.sl, fill: theme.muted, weight: 500 }));
        const cum = splits.map((s) => seconds(s.time));
        const dur = cum.map((c, i) => c - (i ? cum[i - 1]! : 0));
        const max = Math.max(...dur, 1), fastest = Math.min(...dur);
        const top = y + cp * 2 + P.sl, n = splits.length, rh = (cardH - cp - (top - y)) / n;
        const ts = clamp(rh * .62, 12, P.sl * 1.05);
        const labW = Math.max(...splits.map((s) => measure(s.label, { ...reg, size: ts }))) + 10;
        const timeW = Math.max(...dur.map((d) => measure(clock(d), { ...bold, size: ts }))) + 10;
        const barMax = cw - 2 * cp - labW - timeW;
        for (const [i, s] of splits.entries()) {
          const g = splitGrown(splits, drawn, i);
          const cy = top + rh * (i + .5), bh = clamp(rh * .56, 4, 26), bw = Math.max(bh, barMax * dur[i]! / max) * g;
          const bx = x + cp + labW;
          out.push(textElement({ x: x + cp, y: cy + ts * .35, text: s.label, size: ts, fill: theme.muted, weight: 500 }));
          if (g > 0) {
            out.push(`<rect x="${f(bx)}" y="${f(cy - bh / 2)}" width="${f(bw)}" height="${f(bh)}" rx="${f(bh / 2)}" fill="${dur[i] === fastest ? theme.accent2 : theme.accent}"/>`);
            out.push(textElement({ x: bx + bw + 8, y: cy + ts * .35, text: countUp(clock(dur[i]!), g), size: ts, fill: theme.ink, weight: 700, italic: true }));
          }
        }
        return out.join("");
      });
    }
    cards.push((x, y) => {
      const out = [`<rect x="${f(x)}" y="${f(y)}" width="${f(cw)}" height="${f(cardH)}" rx="${f(cp)}" fill="${cardFill}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`];
      const n = all.length, ncol = (cardH - 2 * cp) / Math.max(n, 1) < 64 ? 2 : 1;
      const rowsN = Math.ceil(n / ncol), rh = (cardH - 2 * cp) / Math.max(rowsN, 1), colW = (cw - 2 * cp) / ncol;
      const lab = Math.min(P.sl * .9, rh * .3), vs = Math.min(P.sv * .95, rh * .6);
      for (const [i, m] of all.entries()) {
        const ry = y + cp + rh * (i % rowsN), rx = x + cp + colW * Math.floor(i / rowsN);
        out.push(textElement({ x: rx, y: ry + lab, text: m.label.toUpperCase(), size: lab, fill: theme.muted, weight: 500 }));
        const uW = m.unit ? measure(m.unit, { ...reg, size: vs * .36 }) + 8 : 0;
        const v = fitNumber(m.value, bold, vs, colW - 24 - uW, measure);
        const vy = ry + lab * 1.15 + v.size * .8;
        const c = countFit(v.text, kOf(m), bold, v.size, measure);
        out.push(textElement({ x: rx, y: vy, text: c.text, size: c.size, fill: theme.ink, weight: 700, italic: true }));
        if (m.unit) out.push(textElement({ x: rx + measure(v.text, { ...bold, size: v.size }) + 8, y: vy, text: m.unit, size: v.size * .36, fill: theme.muted, weight: 500 }));
      }
      return out.join("");
    });
    if (cards.length < 2) {
      cards.push((x, y) => {
        const t = fitText(model.title, reg, P.ts, cw - 2 * cp, measure, .5);
        return `<rect x="${f(x)}" y="${f(y)}" width="${f(cw)}" height="${f(cardH)}" rx="${f(cp)}" fill="url(#lst-g2)"/>${runner(x + cw / 2, y + cardH * .4, cw * .6, onGrad)}${textElement({ x: x + cw / 2, y: y + cardH - cp - (model.date ? P.ds * 1.4 : 0), text: t.text, size: t.size, fill: onGrad, weight: 500, anchor: "middle" })}${model.date ? textElement({ x: x + cw / 2, y: y + cardH - cp, text: model.date, size: P.ds * .8, fill: onGrad, weight: 500, anchor: "middle" }) : ""}`;
      });
    }
    const clip = `<clipPath id="lst-clip"><rect x="${photo ? M : 0}" y="0" width="${photo ? W : width}" height="${height}"/></clipPath>`;
    const heading = (y: number, text: string, right?: string) =>
      textElement({ x: x0, y: y + P.hs, text, size: P.hs, fill: theme.ink, weight: 700, italic: true })
      + (right ? textElement({ x: x0 + cW, y: y + P.hs - 2, text: right, size: P.sl, fill: accentInk, weight: 500, anchor: "end" }) : "");
    sections.push({
      h: 2 * pad + hdH + cardH,
      draw(y) {
        const out = [panel(y, 2 * pad + hdH + cardH), heading(y + pad, "Preview")];
        const cy = y + pad + hdH;
        out.push(cards.map((c, i) => c(x0 + i * (cw + P.cg), cy)).join(""));
        return out.join("");
      },
    });

    // ---- What's New: splits as version-history lines ----
    if (splits) {
      sections.push({
        h: 2 * pad + hdH + rows * rowH,
        draw(y) {
          const out = [panel(y, 2 * pad + hdH + rows * rowH), heading(y + pad, "What's New", `${splits.length} SPLITS`)];
          const top = y + pad + hdH, colGap = 40, colW = (cW - colGap * (cols - 1)) / cols;
          const rs = Math.min(P.rs, rowH * .56);
          for (const [i, s] of splits.entries()) {
            const c = Math.floor(i / rows), r = i % rows, cx = x0 + c * (colW + colGap), ry = top + r * rowH;
            const last = i === splits.length - 1;
            const l = fitText(s.label, bold, rs, colW * .45, measure, .6);
            const t = fitNumber(s.time, reg, rs, colW * .5, measure);
            out.push(`<path d="M${f(cx)} ${f(ry)}H${f(cx + colW)}" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`);
            const shown = splitShown(splits, drawn, i);
            out.push(fade(shown, textElement({ x: cx, y: ry + rowH / 2 + rs * .35, text: l.text, size: l.size, fill: last ? accentInk : theme.ink, weight: 700, italic: true })
              + textElement({ x: cx + colW, y: ry + rowH / 2 + rs * .35, text: t.text, size: t.size, fill: last ? accentInk : theme.muted, weight: 500, anchor: "end" })));
          }
          return out.join("");
        },
      });
    }

    // ---- Footer: account name ----
    if (model.brandMark) {
      const b = fitText(model.brandMark, reg, P.foot, cW - 40, measure, .5);
      sections.push({
        h: footH,
        draw(y) {
          const w = measure(b.text, { ...reg, size: b.size });
          return (photo ? `<rect x="${f(width / 2 - w / 2 - 20)}" y="${f(y)}" width="${f(w + 40)}" height="${f(footH)}" rx="${f(footH / 2)}" fill="${theme.surface}" fill-opacity=".9"/>` : "")
            + textElement({ x: width / 2, y: y + footH / 2 + b.size * .35, text: b.text, size: b.size, fill: theme.muted, weight: 500, anchor: "middle" });
        },
      });
    }

    let y = P.top;
    const body = sections.map((s, i) => { const out = enter(progress, i, s.draw(y)); y += s.h + gap; return out; }).join("");
    return svgDocument(model, ctx, defs + clip + body);
  },
};
