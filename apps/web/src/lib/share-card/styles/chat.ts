import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { fitRoute, mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, splitGrown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile {
  top: number; bar: number; input: number; home: number; margin: number; text: number; gap: number; row: number; av: number;
  stMin: number; stMax: number; imMin: number; imMax: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { top: 64, bar: 130, input: 170, home: 44, margin: 36, text: 46, gap: 30, row: 78, av: 84, stMin: 260, stMax: 620, imMin: 260, imMax: 640 },
  portrait: { top: 34, bar: 112, input: 134, home: 30, margin: 34, text: 40, gap: 22, row: 64, av: 72, stMin: 210, stMax: 420, imMin: 210, imMax: 440 },
  square: { top: 22, bar: 100, input: 108, home: 22, margin: 32, text: 34, gap: 16, row: 52, av: 60, stMin: 160, stMax: 300, imMin: 150, imMax: 280 },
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

interface Run { text: string; size: number; unit: string; unitSize: number; width: number; unitW: number }
function run(view: MetricView, size: number, maxW: number, measure: TextMeasure): Run {
  const unit = view.unit !== "" && view.value !== "—" ? view.unit : "";
  const unitW = unit ? measure(unit, { weight: 500, italic: false, size: size * .34 }) + 10 : 0;
  const v = fitNumber(view.value, { weight: 700, italic: true }, size, maxW - unitW, measure);
  const unitSize = v.size * .34;
  return { text: v.text, size: v.size, unit, unitSize, width: measure(v.text, { weight: 700, italic: true, size: v.size }), unitW: unit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + 10 : 0 };
}

interface Built { min: number; max: number; draw(y: number, h: number): string }
interface Block { key: string; side: "in" | "out"; build(start: boolean, stamp: string[] | null): Built }

/** Neutral runner glyph, centred on (cx, cy) inside a circle of diameter d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export const chat: ShareStyle = {
  id: "chat",
  name: "Chat",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    // Share Video: messages arrive one after another during the intro, then the sticker counts, the route draws and the split card fills.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, ts = P.text;
    const inner = width - 2 * M;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const incoming = mix(theme.surface, theme.ink, .1);
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const dist = model.hero[0] ?? null;
    const sub = backdrop === "theme" ? theme.muted : theme.ink;
    const regular = { weight: 500 as const, italic: false };
    const parts: string[] = [];

    // ---- Top app bar ----
    const barBottom = P.top + P.bar;
    const cy = P.top + P.bar / 2;
    parts.push(`<rect width="${width}" height="${barBottom}" fill="${theme.surface}" fill-opacity=".94"/>`);
    parts.push(`<path d="M0 ${barBottom}H${width}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`);
    parts.push(`<path d="M${M + 26} ${f(cy - 22)}L${M + 4} ${f(cy)}L${M + 26} ${f(cy + 22)}" fill="none" stroke="${theme.ink}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`);
    const menuX = width - M - 22, callX = width - M - 116;
    for (const dy of [-14, 0, 14]) parts.push(`<path d="M${menuX - 20} ${f(cy + dy)}H${menuX + 20}" stroke="${theme.ink}" stroke-width="6" stroke-linecap="round"/>`);
    parts.push(`<path d="M${callX - 16} ${f(cy - 18)}C${callX - 22} ${f(cy + 2)} ${callX - 4} ${f(cy + 22)} ${callX + 18} ${f(cy + 16)}" fill="none" stroke="${theme.ink}" stroke-width="10" stroke-linecap="round"/>`);
    parts.push(`<path d="M${callX - 22} ${f(cy - 18)}L${callX - 10} ${f(cy - 24)}M${callX + 20} ${f(cy + 22)}L${callX + 24} ${f(cy + 10)}" stroke="${theme.ink}" stroke-width="8" stroke-linecap="round"/>`);
    const titleX = M + 64;
    const titleFit = fitText(model.title, regular, ts * 1.05, callX - 60 - titleX, measure, .6);
    parts.push(textElement({ x: titleX, y: model.date ? cy - ts * .02 : cy + ts * .36, text: titleFit.text, size: titleFit.size, fill: theme.ink, weight: 500 }));
    if (model.date) parts.push(textElement({ x: titleX, y: cy + ts * .72, text: model.date, size: ts * .62, fill: theme.muted, weight: 500 }));

    // ---- Input bar ----
    const inTop = height - P.input;
    const icy = inTop + (P.input - P.home) / 2;
    const g = ts * .9;
    parts.push(`<rect y="${inTop}" width="${width}" height="${P.input}" fill="${theme.surface}" fill-opacity=".94"/>`);
    parts.push(`<path d="M0 ${inTop}H${width}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`);
    const px = M + 22;
    parts.push(`<path d="M${f(px - g / 2)} ${f(icy)}H${f(px + g / 2)}M${f(px)} ${f(icy - g / 2)}V${f(icy + g / 2)}" stroke="${theme.ink}" stroke-width="6" stroke-linecap="round"/>`);
    const kx = M + 118;
    parts.push(`<rect x="${f(kx - g * .65)}" y="${f(icy - g * .4)}" width="${f(g * 1.3)}" height="${f(g * .9)}" rx="9" fill="none" stroke="${theme.ink}" stroke-width="5"/><circle cx="${f(kx)}" cy="${f(icy + g * .05)}" r="${f(g * .24)}" fill="none" stroke="${theme.ink}" stroke-width="5"/><path d="M${f(kx - g * .24)} ${f(icy - g * .4)}L${f(kx - g * .12)} ${f(icy - g * .6)}H${f(kx + g * .12)}L${f(kx + g * .24)} ${f(icy - g * .4)}" fill="none" stroke="${theme.ink}" stroke-width="5" stroke-linejoin="round"/>`);
    const fieldX = M + 190, fieldR = width - M - 90, fieldH = ts * 1.9;
    parts.push(`<rect x="${fieldX}" y="${f(icy - fieldH / 2)}" width="${fieldR - fieldX}" height="${f(fieldH)}" rx="${f(fieldH / 2)}" fill="${incoming}"/>`);
    parts.push(textElement({ x: fieldX + 30, y: icy + ts * .34, text: "Aa", size: ts * .95, fill: theme.muted, weight: 500 }));
    const sx = fieldR - 44, sr = g * .36;
    parts.push(`<circle cx="${f(sx)}" cy="${f(icy)}" r="${f(sr)}" fill="none" stroke="${theme.muted}" stroke-width="5"/><circle cx="${f(sx - sr * .38)}" cy="${f(icy - sr * .22)}" r="3.5" fill="${theme.muted}"/><circle cx="${f(sx + sr * .38)}" cy="${f(icy - sr * .22)}" r="3.5" fill="${theme.muted}"/><path d="M${f(sx - sr * .5)} ${f(icy + sr * .25)}Q${f(sx)} ${f(icy + sr * .75)} ${f(sx + sr * .5)} ${f(icy + sr * .25)}" fill="none" stroke="${theme.muted}" stroke-width="4" stroke-linecap="round"/>`);
    const mx = width - M - 34;
    parts.push(`<rect x="${f(mx - g * .2)}" y="${f(icy - g * .6)}" width="${f(g * .4)}" height="${f(g * .8)}" rx="${f(g * .2)}" fill="none" stroke="${theme.ink}" stroke-width="5"/><path d="M${f(mx - g * .4)} ${f(icy - g * .05)}A${f(g * .4)} ${f(g * .4)} 0 0 0 ${f(mx + g * .4)} ${f(icy - g * .05)}M${f(mx)} ${f(icy + g * .35)}V${f(icy + g * .6)}" fill="none" stroke="${theme.ink}" stroke-width="5" stroke-linecap="round"/>`);
    parts.push(`<rect x="${f((width - 320) / 2)}" y="${f(height - P.home / 2 - 5)}" width="320" height="10" rx="5" fill="${theme.ink}" fill-opacity=".5"/>`);

    // ---- Message blocks ----
    const x0 = M + P.av + 16;
    const nameH = model.brandMark ? ts * .7 + 8 : 0;
    const stampSize = ts * .5;
    const stampW = (stamp: string[] | null) => stamp ? Math.max(...stamp.map((s) => measure(s, { weight: 500, italic: false, size: stampSize }))) + 18 : 0;
    // A read receipt carrying a split time shows once the run has reached that split.
    const drawStamp = (stamp: string[] | null, left: number, bottom: number) => stamp && !(q < 1 && stamp[1] !== undefined && seconds(stamp[1]) / seconds(splits![splits!.length - 1]!.time) > q)
      ? (() => {
        const w = Math.max(...stamp.map((s) => measure(s, { ...regular, size: stampSize }))), lh = stampSize * 1.25, top = bottom - stamp.length * lh - 4;
        return (backdrop === "theme" ? "" : `<rect x="${f(left - 14 - w - 10)}" y="${f(top - 2)}" width="${f(w + 20)}" height="${f(stamp.length * lh + 8)}" rx="${f(lh * .6)}" fill="${theme.surface}" fill-opacity=".85"/>`)
          + stamp.map((s, i) => textElement({ x: left - 14, y: bottom - (stamp.length - 1 - i) * lh - 4, text: s, size: stampSize, fill: sub, weight: 500, anchor: "end" })).join("");
      })()
      : "";
    /** Sender name + avatar for the first incoming message of a run. */
    const sender = (y: number, start: boolean) => {
      if (!start) return "";
      const d = P.av, ay = y + nameH;
      const nm = model.brandMark ? fitText(model.brandMark, regular, ts * .62, inner - P.av - 16 - 24, measure, .6) : null;
      return (nm ? (backdrop === "theme" ? "" : `<rect x="${f(x0 - 12)}" y="${f(y + ts * .5 - nm.size * .85)}" width="${f(measure(nm.text, { ...regular, size: nm.size }) + 24)}" height="${f(nm.size * 1.3)}" rx="${f(nm.size * .65)}" fill="${theme.surface}" fill-opacity=".85"/>`) + textElement({ x: x0, y: y + ts * .5, text: nm.text, size: nm.size, fill: sub, weight: 500 }) : "")
        + `<circle cx="${f(M + d / 2)}" cy="${f(ay + d / 2)}" r="${f(d / 2)}" fill="${theme.accent}"/>${runner(M + d / 2, ay + d / 2, d * .9, onAccent)}`;
    };

    const textBlock = (key: string, side: "in" | "out", text: string, live = text): Block => ({
      key, side,
      build(start, stamp) {
        const padX = ts * .7, padY = ts * .5, h = ts * 1.3 + 2 * padY;
        const maxW = (side === "out" ? inner - stampW(stamp) - 16 : inner - P.av - 16) * .96;
        const fit = fitText(text, regular, ts, maxW - 2 * padX, measure, .6);
        const w = measure(fit.text, { ...regular, size: fit.size }) + 2 * padX;
        const head = side === "in" && start ? nameH : 0;
        return {
          min: head + h, max: head + h,
          draw(y) {
            const by = y + head, bx = side === "out" ? width - M - w : x0, fill = side === "out" ? theme.accent : incoming;
            const x2 = bx + w;
            const tail = !start ? "" : side === "out"
              ? `<path d="M${f(x2 - 26)} ${f(by)}L${f(x2 + 18)} ${f(by + 4)}L${f(x2 - 2)} ${f(by + 40)}Z" fill="${fill}"/>`
              : `<path d="M${f(bx + 26)} ${f(by)}L${f(bx - 18)} ${f(by + 4)}L${f(bx + 2)} ${f(by + 40)}Z" fill="${fill}"/>`;
            return (side === "in" ? sender(y, start) : "") + tail
              + `<rect x="${f(bx)}" y="${f(by)}" width="${f(w)}" height="${f(h)}" rx="${f(h * .4)}" fill="${fill}"/>`
              + textElement({ x: bx + padX, y: by + h / 2 + fit.size * .34, text: fit.text === text ? live : fit.text, size: fit.size, fill: side === "out" ? onAccent : theme.ink, weight: 500 })
              + (side === "out" ? drawStamp(stamp, bx, by + h) : "");
          },
        };
      },
    });

    const phrase = (m: MetricView, live = false) => {
      const prefix = m.metric === "timer" ? "เวลา" : m.metric === "pace" ? "เพซ" : m.metric === "heartRate" ? "ชีพจร" : m.metric === "elevationGain" ? "ไต่" : m.label.toLocaleLowerCase("en-US");
      const value = live ? countUp(m.value, momentK(model, m.metric, drawn)) : m.value;
      return `${prefix} ${value}${m.unit !== "" && m.value !== "—" ? ` ${m.unit}` : ""}`;
    };
    /** Packs every chosen metric into bubbles that fit on one line at full size. */
    const packBubbles = (prefix: string, views: MetricView[], sep: string, side: "in"): Record<string, Block> => {
      const limit = (inner - P.av - 16) * .96 - 2 * ts * .7;
      const lines: MetricView[][] = [];
      for (const view of views) {
        const last = lines[lines.length - 1];
        const joined = last === undefined ? "" : `${last.map((v) => phrase(v)).join(sep)}${sep}${phrase(view)}`;
        if (last !== undefined && measure(joined, { ...regular, size: ts }) <= limit) last.push(view);
        else lines.push([view]);
      }
      return Object.fromEntries(lines.map((line, i) => [`${prefix}${i}`, textBlock(`${prefix}${i}`, side, line.map((v) => phrase(v)).join(sep), line.map((v) => phrase(v, true)).join(sep))]));
    };
    const rest = [...model.hero.slice(1), ...model.secondary];
    const timeBlocks = packBubbles("time", rest.filter((m) => m.metric === "timer" || m.metric === "pace"), "  ", "in");
    const statBlocks = packBubbles("stats", rest.filter((m) => m.metric !== "timer" && m.metric !== "pace"), "  ·  ", "in");

    const blocks: Record<string, Block | null> = {
      ...timeBlocks,
      ...statBlocks,
      date: model.date ? {
        key: "date", side: "in",
        build() {
          const h = ts * 1.25, w = measure(model.date!, { ...regular, size: ts * .66 }) + ts * 1.4;
          return { min: h, max: h, draw: (y) => `<rect x="${f((width - w) / 2)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(h / 2)}" fill="${backdrop === "theme" ? theme.muted : theme.surface}" fill-opacity="${backdrop === "theme" ? .32 : .85}"/>` + textElement({ x: width / 2, y: y + h / 2 + ts * .23, text: model.date!, size: ts * .66, fill: theme.ink, weight: 500, anchor: "middle" }) };
        },
      } : null,
      done: textBlock("done", "out", "วิ่งเสร็จแล้ว!"),
      sticker: dist ? {
        key: "sticker", side: "out",
        build(_start, stamp) {
          return {
            min: P.stMin, max: P.stMax,
            draw(y, h) {
              const w = Math.min(inner - stampW(stamp) - 24, h * 1.9), x = width - M - w, pd = h * .09, cx = x + w / 2, mid = y + h / 2;
              const r = run(dist, h * .54, w - 2 * pd, measure), live = countFit(r.text, momentK(model, dist.metric, drawn), { weight: 700, italic: true }, r.size, measure);
              const label = Math.min(ts * .8, h * .14), d = h * .24;
              const base = y + h - pd - h * .05;
              return drawStamp(stamp, x, y + h)
                + `<g transform="rotate(-2 ${f(cx)} ${f(mid)})"><rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(h * .2)}" fill="${theme.surface}" stroke="${theme.accent}" stroke-width="8"/>`
                + textElement({ x: x + pd, y: y + pd + label * .85, text: dist.label, size: label, fill: theme.muted, weight: 500 })
                + `<circle cx="${f(x + w - pd - d / 2)}" cy="${f(y + pd + d / 2)}" r="${f(d / 2)}" fill="${theme.accent}"/>${runner(x + w - pd - d / 2, y + pd + d / 2, d * .9, onAccent)}`
                + textElement({ x: x + pd, y: base, text: live.text, size: live.size, fill: accentInk, weight: 700, italic: true })
                + (r.unit ? textElement({ x: x + pd + r.width + 10, y: base, text: r.unit, size: r.unitSize, fill: theme.muted, weight: 500 }) : "")
                + "</g>";
            },
          };
        },
      } : null,
      image: route ? {
        key: "image", side: "out",
        build(_start, stamp) {
          return {
            min: P.imMin, max: P.imMax,
            draw(y, h) {
              const w = Math.min(inner - stampW(stamp) - 24, Math.max(h * 1.5, inner * .5), inner * .74), x = width - M - w, pd = Math.min(h * .12, 44);
              const grid: string[] = [];
              for (let gx = x + w / 4; gx < x + w - 1; gx += w / 4) grid.push(`M${f(gx)} ${f(y)}V${f(y + h)}`);
              for (let gy = y + h / 4; gy < y + h - 1; gy += h / 4) grid.push(`M${f(x)} ${f(gy)}H${f(x + w)}`);
              return drawStamp(stamp, x, y + h)
                + `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="38" fill="${theme.surface}"/>`
                + `<path d="${grid.join("")}" stroke="${theme.muted}" stroke-opacity=".14" stroke-width="2"/>`
                + `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="38" fill="none" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`
                + routeMap(route, { x: x + pd, y: y + pd, width: w - 2 * pd, height: h - 2 * pd }, Math.max(9, h / 36), mapLayer(model))
                + routeElements(route, mapRouteBox({ x: x + pd, y: y + pd, width: w - 2 * pd, height: h - 2 * pd }, mapLayer(model)), { line: accentInk, start: theme.muted, end: theme.accent2, rim: theme.surface }, Math.max(9, h / 36), drawn);
            },
          };
        },
      } : null,
      flex: splits ? {
        key: "flex", side: "in",
        build(start) {
          const head = start ? nameH : 0;
          const n = splits.length, hdr = ts * 1.9, pad = ts * .45;
          const w = Math.min(inner - P.av - 16, 780);
          const segs = splits.map((s, i) => {
            const km = parseFloat(s.label) - (i ? parseFloat(splits[i - 1]!.label) : 0);
            const sec = seconds(s.time) - (i ? seconds(splits[i - 1]!.time) : 0);
            return Number.isFinite(km) && km > 0 && sec > 0 ? sec / km : NaN;
          });
          const fastest = Math.min(...segs.filter(Number.isFinite));
          return {
            min: head + hdr + pad + Math.min(n, 3) * P.row, max: head + hdr + pad + Math.min(n, 8) * P.row * 1.3,
            draw(y, h) {
              const cardY = y + head, cardH = h - head;
              const rows = Math.max(Math.min(n, 3), Math.min(n, 8, Math.floor((cardH - hdr - pad) / P.row)));
              const rh = (cardH - hdr - pad) / rows;
              const idx = Array.from({ length: rows }, (_, i) => (rows >= n ? i : Math.round((i + 1) * n / rows) - 1));
              const fs = Math.min(rh * .42, ts * .95);
              const labelW = Math.max(...idx.map((i) => measure(splits[i]!.label, { ...regular, size: fs }))) + 20;
              const timeW = Math.max(...idx.map((i) => measure(splits[i]!.time, { weight: 700, italic: true, size: fs * 1.1 }))) + 20;
              const px = x0 + ts * .6, barX = px + labelW, barW = x0 + w - ts * .6 - timeW - barX;
              const out: string[] = [sender(y, start)];
              out.push(`<rect x="${f(x0)}" y="${f(cardY)}" width="${f(w)}" height="${f(cardH)}" rx="36" fill="${incoming}"/>`);
              out.push(`<path d="M${f(x0)} ${f(cardY + hdr)}V${f(cardY + 36)}A36 36 0 0 1 ${f(x0 + 36)} ${f(cardY)}H${f(x0 + w - 36)}A36 36 0 0 1 ${f(x0 + w)} ${f(cardY + 36)}V${f(cardY + hdr)}Z" fill="${theme.accent}"/>`);
              out.push(textElement({ x: px, y: cardY + hdr / 2 + ts * .3, text: "สปลิต", size: ts * .85, fill: onAccent, weight: 500 }));
              out.push(textElement({ x: x0 + w - ts * .6, y: cardY + hdr / 2 + ts * .3, text: splits[n - 1]!.label, size: ts * .8, fill: onAccent, weight: 700, italic: true, anchor: "end" }));
              for (const [r, i] of idx.entries()) {
                const mid = cardY + hdr + rh * r + rh / 2, final = i === n - 1, bh = rh * .36;
                // A row appears as the run enters its kilometre, its bar grows across it and its time lands at the end.
                const grown = splitGrown(splits, drawn, i);
                if (grown <= 0) continue;
                const frac = Number.isFinite(segs[i]!) ? Math.max(.35, fastest / segs[i]!) : 1;
                out.push(textElement({ x: px, y: mid + fs * .34, text: splits[i]!.label, size: fs, fill: theme.muted, weight: 500 }));
                out.push(`<rect x="${f(barX)}" y="${f(mid - bh / 2)}" width="${f(barW)}" height="${f(bh)}" rx="${f(bh / 2)}" fill="${mix(incoming, theme.ink, .14)}"/>`);
                out.push(`<rect x="${f(barX)}" y="${f(mid - bh / 2)}" width="${f(barW * frac * grown)}" height="${f(bh)}" rx="${f(bh / 2)}" fill="${final ? theme.accent2 : theme.accent}"/>`);
                if (grown >= 1) out.push(textElement({ x: x0 + w - ts * .6, y: mid + fs * .38, text: splits[i]!.time, size: fs * 1.1, fill: theme.ink, weight: 700, italic: true, anchor: "end" }));
              }
              return out.join("");
            },
          };
        },
      } : null,
    };

    const order = ["date", "done", "sticker", ...Object.keys(timeBlocks), "image", "flex", ...Object.keys(statBlocks)];
    const priority = ["sticker", "date", ...Object.keys(timeBlocks), ...Object.keys(statBlocks), "flex", "image", "done"];
    const top = barBottom + P.gap, avail = height - P.input - P.gap - top;
    const plan = (keys: string[]) => {
      const list = keys.map((k) => blocks[k]!);
      const outs = list.filter((b) => b.side === "out");
      const times = splits ? splits.map((s) => s.time) : [];
      const built = list.map((b, i) => {
        const stamp = b.key === "date" || b.side === "in" ? null : times.length ? ["Read", times[Math.round(((outs.indexOf(b) + 1) / outs.length) * (times.length - 1))]!] : ["Read"];
        return { b, v: b.build(i === 0 || list[i - 1]!.side !== b.side || list[i - 1]!.key === "date", stamp) };
      });
      const gaps = built.map(({ b }, i) => (i === 0 ? 0 : list[i - 1]!.key !== "date" && list[i - 1]!.side === b.side ? P.gap * .5 : P.gap));
      return { list, built, gaps, min: built.reduce((s, { v }) => s + v.min, 0) + gaps.reduce((s, v) => s + v, 0) };
    };
    const chosen = new Set<string>();
    for (const key of priority) {
      if (blocks[key] && plan(order.filter((k) => blocks[k] && (chosen.has(k) || k === key))).min <= avail) chosen.add(key);
    }
    const { list, built, gaps } = plan(order.filter((k) => chosen.has(k)));
    if (list.length > 0) {
      const heights = built.map(({ v }) => v.min);
      let slack = avail - heights.reduce((s, v) => s + v, 0) - gaps.reduce((s, v) => s + v, 0);
      const caps = built.map(({ v }) => v.max - v.min);
      const capSum = caps.reduce((s, v) => s + v, 0);
      if (capSum > 0 && slack > 0) {
        const add = Math.min(slack, capSum);
        for (const i of heights.keys()) heights[i]! += add * caps[i]! / capSum;
        slack -= add;
      }
      const extra = built.length > 1 ? Math.min(Math.max(slack, 0) / (built.length - 1), P.gap * 1.4) : 0;
      slack -= extra * (built.length - 1);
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
