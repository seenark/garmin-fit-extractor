import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { m: number; gap: number; T: number; S: number; B: number; rowMin: number; rowMax: number; vMax: number; vFloor: number; cert: number; pad: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { m: 36, gap: 24, T: 76, S: 38, B: 40, rowMin: 54, rowMax: 84, vMax: 600, vFloor: 200, cert: 190, pad: 30 },
  portrait: { m: 32, gap: 18, T: 62, S: 31, B: 33, rowMin: 42, rowMax: 62, vMax: 460, vFloor: 150, cert: 150, pad: 24 },
  square: { m: 28, gap: 14, T: 48, S: 26, B: 27, rowMin: 32, rowMax: 46, vMax: 460, vFloor: 290, cert: 110, pad: 20 },
};

const f = (v: number) => Math.round(v * 10) / 10;
const seconds = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);
const clock = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = Math.round(s % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
};
const km = (n: number) => String(+n.toFixed(2));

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

/** Neutral runner glyph, centred on (cx, cy) inside a circle of diameter d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

const sw = (d: number) => f(Math.max(2.5, d * .11));
const stroke = (s: string, d: number) => `fill="none" stroke="${s}" stroke-width="${sw(d)}" stroke-linecap="round" stroke-linejoin="round"`;
const calendar = (cx: number, cy: number, d: number, s: string) => {
  const w = d * .9, h = d * .8, x = cx - w / 2, y = cy - h / 2 + d * .06;
  return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(d * .12)}" ${stroke(s, d)}/><path d="M${f(x)} ${f(y + h * .33)}H${f(x + w)}M${f(x + w * .3)} ${f(y - d * .12)}V${f(y + d * .1)}M${f(x + w * .7)} ${f(y - d * .12)}V${f(y + d * .1)}" ${stroke(s, d)}/>`;
};
const clockGlyph = (cx: number, cy: number, d: number, s: string) =>
  `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(d * .45)}" ${stroke(s, d)}/><path d="M${f(cx)} ${f(cy - d * .24)}V${f(cy)}H${f(cx + d * .17)}" ${stroke(s, d)}/>`;
const pin = (cx: number, cy: number, d: number, s: string) => {
  const r = d * .5;
  return `<path d="M${f(cx)} ${f(cy + r)}C${f(cx - r * .95)} ${f(cy + r * .1)} ${f(cx - r * .75)} ${f(cy - r)} ${f(cx)} ${f(cy - r)}C${f(cx + r * .75)} ${f(cy - r)} ${f(cx + r * .95)} ${f(cy + r * .1)} ${f(cx)} ${f(cy + r)}Z" ${stroke(s, d)}/><circle cx="${f(cx)}" cy="${f(cy - r * .22)}" r="${f(r * .26)}" fill="${s}"/>`;
};
const check = (cx: number, cy: number, d: number, s: string) =>
  `<path d="M${f(cx - d * .4)} ${f(cy + d * .02)}L${f(cx - d * .12)} ${f(cy + d * .3)}L${f(cx + d * .42)} ${f(cy - d * .3)}" ${stroke(s, d * 1.3)}/>`;
const chevron = (cx: number, cy: number, d: number, s: string) =>
  `<path d="M${f(cx - d * .35)} ${f(cy - d * .15)}L${f(cx)} ${f(cy + d * .2)}L${f(cx + d * .35)} ${f(cy - d * .15)}" ${stroke(s, d * 1.2)}/>`;
const triangle = (cx: number, cy: number, d: number, fill: string) =>
  `<path d="M${f(cx - d * .28)} ${f(cy - d * .4)}L${f(cx + d * .44)} ${f(cy)}L${f(cx - d * .28)} ${f(cy + d * .4)}Z" fill="${fill}" stroke="${fill}" stroke-width="${f(d * .1)}" stroke-linejoin="round"/>`;
function rosette(cx: number, cy: number, r: number, fill: string, tail: string, ink: string): string {
  const q = (x: number, y: number) => `${f(cx + x * r)} ${f(cy + y * r)}`;
  const side = (s: number) => `<path d="M${q(.7 * s, .45)}L${q(.05 * s, .8)}L${q(.05 * s, 1.75)}L${q(.4 * s, 1.45)}L${q(.75 * s, 1.7)}Z" fill="${tail}"/>`;
  return `${side(-1)}${side(1)}<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"/><circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r * .72)}" fill="none" stroke="${ink}" stroke-width="${f(r * .09)}"/>${check(cx, cy, r * .8, ink)}`;
}

export const course: ShareStyle = {
  id: "course",
  name: "Course",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const wide = model.size === "square";
    const panel = backdrop !== "theme";
    const C = P.m + (panel ? 22 : 0);
    const cw = width - 2 * C, avail = height - 2 * C;
    const ground = panel ? theme.surface : theme.background;
    const card = panel ? mix(theme.surface, theme.ink, .08) : theme.surface;
    const accentOn = (bg: string) => (contrast(theme.accent, bg) >= 3 ? theme.accent : theme.ink);
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const { T, S, B, pad } = P;

    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const nS = splits ? splits.length : 0;
    const dist = model.hero.find((m) => m.metric === "distance" && m.value !== "—") ?? null;
    const timer = model.hero.find((m) => m.metric === "timer" && m.value !== "—") ?? null;
    // Share Video: the cards rise in one after another, then the lesson plays: route draws, scrubber and figures advance, curriculum rows complete as reached.
    const clock0 = ctx.progress ?? 1;
    const q = drawPhase(clock0);
    const drawn = q < 1 && splits ? distanceAt(splits, q) : q;
    const kOf = (m: MetricView) => momentK(model, m.metric, drawn);
    const distLive = dist ? `${countUp(dist.value, momentK(model, dist.metric, drawn))} ${dist.unit}`.trim() : "";
    const timeLive = timer ? countUp(timer.value, momentK(model, timer.metric, drawn)) : "";
    const distText = dist ? `${dist.value} ${dist.unit}`.trim() : "";
    const shown = (m: MetricView) => (m.value === "—" ? m.value : `${m.value} ${m.unit}`.trim());
    const spoken = (label: string) => label.split(" ").map((w, i) => (i ? (w.length <= 2 ? w : w.toLowerCase()) : w.charAt(0) + w.slice(1).toLowerCase())).join(" ");

    const bulletOf = (m: MetricView, live: boolean) => {
      const v = live && m.value !== "—" ? `${countUp(m.value, kOf(m))} ${m.unit}`.trim() : shown(m);
      if (m.value === "—") return `${spoken(m.label)} ${v}`;
      if (m === dist) return `Covered ${v}`;
      if (m === timer) return `Finished in ${v}`;
      return m.metric === "pace" ? `Held ${v} pace` : m.metric === "elevationGain" ? `Climbed ${v}` : `${spoken(m.label)} ${v}`;
    };
    const everyMetric = [...model.hero, ...model.secondary];
    const bullets = everyMetric.map((m) => bulletOf(m, false));
    const bulletsLive = everyMetric.map((m) => bulletOf(m, true));
    const nb = bullets.length;
    const subOf = (d: string, t: string) => dist && timer ? `${d} in ${t}` : dist ? d : timer ? t : model.hero.map(shown).join(" · ");
    const sub = subOf(distText, timer?.value ?? "");
    const subLive = subOf(distLive, timeLive);

    const cardRect = (x: number, y: number, w: number, h: number) =>
      `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(Math.min(30, h / 3))}" fill="${card}" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`;

    // ---- Video preview tile ----
    const tile = theme.tone === "dark" ? mix(theme.background, "#000000", .5) : mix(theme.ink, theme.background, .1);
    const light = "#ffffff";
    const video = (x: number, y: number, w: number, h: number) => {
      const pd = Math.min(h * .09, 40), bar = Math.min(Math.max(h * .15, 34), 58);
      const rb = { x: x + pd, y: y + pd, width: w - 2 * pd, height: h - 2 * pd - bar };
      const out = [`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(Math.min(30, h * .12))}" fill="${tile}" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`];
      const grid: string[] = [];
      for (let g = 1; g < 6; g++) grid.push(`M${f(x + w * g / 6)} ${f(y)}V${f(y + h)}`);
      for (let g = 1; g < 4; g++) grid.push(`M${f(x)} ${f(y + h * g / 4)}H${f(x + w)}`);
      out.push(`<path d="${grid.join("")}" stroke="${light}" stroke-opacity=".07" stroke-width="2"/>`);
      if (route) {
        const map = mapLayer(model);
        out.push(routeMap(route, rb, Math.max(8, h / 38), map && { ...map, ink: light, muted: light }));
        out.push(routeElements(route, mapRouteBox(rb, map && { ...map, ink: light, muted: light }), { line: contrast(theme.accent, tile) >= 3 ? theme.accent : light, start: light, end: contrast(theme.accent2, tile) >= 3 ? theme.accent2 : light, rim: tile }, Math.max(8, h / 38), drawn));
      }
      const pr = Math.min(h * .13, 64), pcx = x + w / 2, pcy = rb.y + rb.height / 2;
      out.push(`<circle cx="${f(pcx)}" cy="${f(pcy)}" r="${f(pr)}" fill="${light}" fill-opacity=".88"/>${triangle(pcx, pcy, pr * 1.05, tile)}`);
      const by = y + h - pd * .6 - bar / 2;
      out.push(triangle(x + pd + bar * .3, by, bar * .5, light));
      let trackR = x + w - pd;
      if (timer) {
        const label = `${timer.value} / ${timer.value}`, ts = bar * .5;
        out.push(textElement({ x: trackR, y: by + ts * .34, text: `${timeLive} / ${timer.value}`, size: ts, fill: light, weight: 500, anchor: "end" }));
        trackR -= measure(label, { ...regular, size: ts }) + 18;
      }
      const tx = x + pd + bar;
      if (trackR > tx + 20) {
        out.push(`<rect x="${f(tx)}" y="${f(by - 3)}" width="${f(trackR - tx)}" height="6" rx="3" fill="${light}" fill-opacity=".3"/>`);
        const played = q >= 1 ? trackR - tx : (trackR - tx) * q;
        out.push(`<rect x="${f(tx)}" y="${f(by - 3)}" width="${f(played)}" height="6" rx="3" fill="${contrast(theme.accent, tile) >= 3 ? theme.accent : light}"/><circle cx="${f(q >= 1 ? trackR : tx + played)}" cy="${f(by)}" r="9" fill="${light}"/>`);
      }
      return out.join("");
    };

    // ---- Title block ----
    const tH = T * 1.25, sH = sub ? S * 1.4 : 0, cH = model.brandMark ? S * 1.9 : 0;
    const textH = tH + sH + cH;
    const headText = (x: number, y: number, w: number) => {
      const out: string[] = [];
      const tf = fitText(model.title, bold, T, w, measure, .5);
      out.push(textElement({ x, y: y + tH * .78, text: tf.text, size: tf.size, fill: theme.ink, weight: 700, italic: true }));
      if (sub) out.push(textElement({ x, y: y + tH + S * .95, text: subLive, size: S, fill: theme.muted, weight: 500 }));
      if (model.brandMark) {
        const d = S * 1.5, cy = y + tH + sH + cH / 2, label = "Run by", ls = S * .82;
        out.push(`<circle cx="${f(x + d / 2)}" cy="${f(cy)}" r="${f(d / 2)}" fill="${theme.accent}"/>${runner(x + d / 2, cy, d * .9, onAccent)}`);
        const lx = x + d + 14, lw = measure(label, { ...regular, size: ls });
        out.push(textElement({ x: lx, y: cy + ls * .34, text: label, size: ls, fill: theme.muted, weight: 500 }));
        const nf = fitText(model.brandMark, bold, S * .9, w - d - 14 - lw - 12, measure, .6);
        out.push(textElement({ x: lx + lw + 12, y: cy + nf.size * .34, text: nf.text, size: nf.size, fill: accentOn(ground), weight: 700, italic: true }));
      }
      return out.join("");
    };

    // ---- Metadata row (glyph + value) ----
    const meta: { glyph: (cx: number, cy: number, d: number, s: string) => string; text: string; live: string }[] = [];
    if (model.date) meta.push({ glyph: calendar, text: model.date, live: model.date });
    if (timer) meta.push({ glyph: clockGlyph, text: timer.value, live: timeLive });
    if (dist) meta.push({ glyph: pin, text: distText, live: distLive });
    const ms = B * .86, mGap = 34;
    const metaH = meta.length ? B * 1.6 : 0;
    const metaRow = (x: number, y: number, w: number) => {
      const total = meta.reduce((s, m) => s + ms + 10 + measure(m.text, { ...regular, size: ms }), 0) + (meta.length - 1) * mGap;
      const k = Math.min(1, w / total), fs = ms * k;
      let cx = x;
      return meta.map((m) => {
        const out = m.glyph(cx + fs / 2, y + metaH / 2, fs, theme.muted) + textElement({ x: cx + fs + 10 * k, y: y + metaH / 2 + fs * .34, text: m.live, size: fs, fill: theme.muted, weight: 500 });
        cx += fs + 10 * k + measure(m.text, { ...regular, size: fs }) + mGap * k;
        return out;
      }).join("");
    };
    const metaList = (x: number, y: number, w: number) => meta.map((m, i) => {
      const cy = y + metaH * i + metaH / 2, tf = fitText(m.text, regular, ms, w - ms - 14, measure, .6);
      return m.glyph(x + ms / 2, cy, ms, theme.muted) + textElement({ x: x + ms + 14, y: cy + tf.size * .34, text: tf.text === m.text ? m.live : tf.text, size: tf.size, fill: theme.muted, weight: 500 });
    }).join("");

    // ---- Run highlights ----
    const hl = B * 1.5;
    const bothMid = wide && nS > 0 && nb > 0;
    const lc = nb > 2 && !bothMid ? 2 : 1;
    const lrows = Math.ceil(nb / lc);
    const learnMin = 2 * pad + hl + lrows * B * 1.5;
    const learn = (x: number, y: number, w: number, h: number) => {
      const out = [cardRect(x, y, w, h)];
      const hf = fitText("Run highlights", bold, B * 1.05, w - 2 * pad, measure, .6);
      out.push(textElement({ x: x + pad, y: y + pad + hl * .68, text: hf.text, size: hf.size, fill: theme.ink, weight: 700, italic: true }));
      const rh = Math.min((h - 2 * pad - hl) / lrows, B * 2.3);
      const top = y + pad + hl + (h - 2 * pad - hl - rh * lrows) / 2;
      const gapC = 24, colW = (w - 2 * pad - (lc - 1) * gapC) / lc, fs = Math.min(B * .9, rh * .6);
      bullets.forEach((text, i) => {
        const bx = x + pad + (i % lc) * (colW + gapC), cy = top + Math.floor(i / lc) * rh + rh / 2;
        const tf = fitText(text, regular, fs, colW - fs * 1.5, measure, .6);
        out.push(check(bx + fs * .5, cy, fs, accentOn(card)) + textElement({ x: bx + fs * 1.5, y: cy + tf.size * .34, text: tf.text === text ? bulletsLive[i]! : tf.text, size: tf.size, fill: theme.ink, weight: 500 }));
      });
      return out.join("");
    };

    // ---- Curriculum accordion ----
    const hdrH = B * 1.9, cPad = pad * .5, padX = pad * .8, colGap = 28;
    const segs = (splits ?? []).map((s, i, all) => {
      const cur = parseFloat(s.label), prev = i ? parseFloat(all[i - 1]!.label) : 0;
      const unit = s.label.replace(/^[\d.,\s]+/, "").trim();
      const dur = seconds(s.time) - (i ? seconds(all[i - 1]!.time) : 0);
      return { label: Number.isFinite(cur) ? `${unit} ${km(prev)}–${km(cur)}`.trim() : s.label, dur: Number.isFinite(dur) && dur > 0 ? clock(dur) : s.time };
    });
    const curric = (x: number, y: number, w: number, h: number, cols: number) => {
      const out = [cardRect(x, y, w, h)];
      const gs = B * .8, hy = y + cPad + hdrH / 2;
      out.push(chevron(x + padX + gs / 2, hy, gs, theme.ink));
      const mins = Math.floor(seconds(splits![nS - 1]!.time) / 60), total = mins >= 60 ? `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m` : `${mins}m`;
      const title = `Splits · ${nS} · ${total}`;
      const tf = fitText(title, bold, B * .95, w - 2 * padX - gs - 16, measure, .55);
      out.push(textElement({ x: x + padX + gs + 16, y: hy + tf.size * .34, text: tf.text, size: tf.size, fill: theme.ink, weight: 700, italic: true }));
      out.push(`<path d="M${f(x)} ${f(y + cPad + hdrH)}H${f(x + w)}" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`);
      const rows = Math.ceil(nS / cols), rh = (h - hdrH - 2 * cPad) / rows, colW = (w - 2 * padX - (cols - 1) * colGap) / cols;
      let fs = Math.min(rh * .5, B * .85);
      const need = fs * 1.3 + 12 + Math.max(...segs.map((s) => measure(s.label, { ...regular, size: fs }))) + 16 + Math.max(...segs.map((s) => measure(s.dur, { ...bold, size: fs })));
      if (need > colW) fs *= colW / need;
      segs.forEach((s, i) => {
        const col = Math.floor(i / rows), r = i % rows, x0 = x + padX + col * (colW + colGap);
        const top = y + cPad + hdrH + r * rh, mid = top + rh / 2, gr = fs * .65;
        if (r > 0) out.push(`<path d="M${f(x0)} ${f(top)}H${f(x0 + colW)}" stroke="${theme.muted}" stroke-opacity=".22" stroke-width="2"/>`);
        out.push(fade(splitShown(splits!, drawn, i), `<circle cx="${f(x0 + gr)}" cy="${f(mid)}" r="${f(gr)}" fill="none" stroke="${accentOn(card)}" stroke-width="${sw(fs * 1.2)}"/>${triangle(x0 + gr + gr * .06, mid, gr * 1.0, accentOn(card))}`
          + textElement({ x: x0 + gr * 2 + 12, y: mid + fs * .34, text: s.label, size: fs, fill: theme.ink, weight: 500 })
          + textElement({ x: x0 + colW, y: mid + fs * .36, text: s.dur, size: fs, fill: theme.ink, weight: 700, italic: true, anchor: "end" })));
      });
      return out.join("");
    };

    // ---- Progress + certificate ----
    const barH = f(Math.max(12, B * .42));
    const progH = B * 1.5 + 14 + barH;
    const progress = (x: number, y: number, w: number, h: number) => {
      const fs = B, top = y + (h - progH) / 2, cy = top + B * .75, r = fs * .55;
      return `<circle cx="${f(x + r)}" cy="${f(cy)}" r="${f(r)}" fill="${theme.accent}"/>${check(x + r, cy, r * 1.05, onAccent)}`
        + textElement({ x: x + r * 2 + 14, y: cy + fs * .34, text: "Run complete", size: fs, fill: theme.ink, weight: 700, italic: true })
        + `<rect x="${f(x)}" y="${f(top + B * 1.5 + 14)}" width="${f(w)}" height="${barH}" rx="${f(barH / 2)}" fill="${mix(ground, theme.ink, .15)}"/><rect x="${f(x)}" y="${f(top + B * 1.5 + 14)}" width="${f(w * q)}" height="${barH}" rx="${f(barH / 2)}" fill="${theme.accent}"/>`;
    };
    const cert = (x: number, y: number, w: number, h: number) => {
      const out = [cardRect(x, y, w, h).replace(`stroke="${theme.muted}" stroke-opacity=".35"`, `stroke="${theme.accent}" stroke-opacity="1"`)];
      out.push(`<rect x="${f(x + 10)}" y="${f(y + 10)}" width="${f(w - 20)}" height="${f(h - 20)}" rx="${f(Math.min(30, h / 3) - 8)}" fill="none" stroke="${theme.muted}" stroke-opacity=".45" stroke-width="2" stroke-dasharray="10 8"/>`);
      const r = (h - 2 * pad - 10) / 2.9, rcx = x + pad * 1.2 + r * .85;
      out.push(rosette(rcx, y + pad + 4 + r, r, theme.accent, theme.accent2, onAccent));
      const tx = rcx + r + pad, tw = x + w - pad - tx, lab = Math.min(B * .8, h * .2);
      const lf = fitText("Finisher", regular, lab, tw, measure, .55);
      const lead = dist ?? model.hero[0] ?? null;
      const big = lead ? run(lead, h * .42, tw, measure) : null;
      const total = lf.size * 1.3 + (big ? big.size * .95 : 0), y0 = y + (h - total) / 2;
      out.push(textElement({ x: tx, y: y0 + lf.size, text: lf.text, size: lf.size, fill: theme.muted, weight: 500 }));
      if (big) {
        const by = y0 + lf.size * 1.3 + big.size * .85;
        const live = countFit(big.text, kOf(lead!), bold, big.size, measure);
        out.push(textElement({ x: tx, y: by, text: live.text, size: live.size, fill: accentOn(card), weight: 700, italic: true }));
        if (big.unit) out.push(textElement({ x: tx + big.width + 10, y: by, text: big.unit, size: big.unitSize, fill: theme.muted, weight: 500 }));
      }
      return out.join("");
    };
    const bottomH = wide ? P.cert : progH + P.gap * .7 + P.cert;
    const bottom = (x: number, y: number) => wide
      ? progress(x, y, cw * .4, P.cert) + cert(x + cw * .4 + 24, y, cw * .6 - 24, P.cert)
      : progress(x, y, cw, progH) + cert(x, y + progH + P.gap * .7, cw, P.cert);

    // ---- Vertical budget ----
    const nBlocks = wide ? 2 + (nS > 0 || nb > 0 ? 1 : 0) : 3 + (nb ? 1 : 0) + (nS ? 1 : 0);
    const headH = textH + metaH;
    const learnH = 2 * pad + hl + lrows * B * 1.6;
    const fixed = bottomH + (wide ? 0 : headH + (nb ? learnH : 0));
    const flex = avail - fixed - (nBlocks - 1) * P.gap;
    const hasMid = wide ? nS > 0 || nb > 0 : nS > 0;
    const midMin = (c: number) => Math.max(nS ? hdrH + 2 * cPad + Math.ceil(nS / c) * P.rowMin : 0, wide && nb ? learnMin : 0);
    let cols = 1;
    if (hasMid) while (cols < 5 && midMin(cols) + P.vFloor > flex) cols++;
    const rows = nS ? Math.ceil(nS / cols) : 0;
    const rowH0 = rows ? Math.min(P.rowMin, (flex - P.vFloor - hdrH - 2 * cPad) / rows) : 0;
    const cMin = hasMid ? Math.max(nS ? hdrH + 2 * cPad + rows * rowH0 : 0, wide && nb ? learnMin : 0) : 0;
    const cMax = hasMid ? Math.max(cMin, nS ? hdrH + 2 * cPad + rows * P.rowMax * (wide ? 1.7 : 1) : 0, wide && nb ? learnMin * 1.6 : 0) : 0;
    let v = Math.min(P.vMax, Math.max(P.vFloor, flex - cMin));
    let L = Math.max(0, flex - v - cMin), c = cMin;
    let g = Math.min(L, cMax - c); c += g; L -= g;
    g = Math.min(L, P.vMax * .3); v += g; L -= g;
    const nGaps = nBlocks - 1;
    const extra = Math.min(L / nGaps, P.gap * .8);
    L -= extra * nGaps;

    // ---- Compose ----
    const items: { h: number; draw(y: number): string }[] = [];
    if (wide) {
      const vw = Math.round(cw * .46), tx = C + vw + 26, tw = cw - vw - 26;
      items.push({
        h: v,
        draw: (y) => {
          const bh = textH + 12 + metaH * meta.length, by = y + (v - bh) / 2;
          return video(C, y, vw, v) + headText(tx, by, tw) + metaList(tx, by + textH + 12, tw);
        },
      });
      if (hasMid) {
        items.push({
          h: c,
          draw: (y) => {
            const lw = bothMid ? Math.floor((cw - P.gap) * .42) : cw, pw = bothMid ? cw - lw - P.gap : cw;
            return (nb ? learn(C, y, lw, c) : "") + (nS ? curric(nb && bothMid ? C + lw + P.gap : C, y, pw, c, cols) : "");
          },
        });
      }
    } else {
      items.push({ h: v, draw: (y) => video(C, y, cw, v) });
      items.push({ h: headH, draw: (y) => headText(C, y, cw) + (meta.length ? metaRow(C, y + textH, cw) : "") });
      if (nb) items.push({ h: learnH, draw: (y) => learn(C, y, cw, learnH) });
      if (nS) items.push({ h: c, draw: (y) => curric(C, y, cw, c, cols) });
    }
    items.push({ h: bottomH, draw: (y) => bottom(C, y) });

    const parts: string[] = [];
    if (panel) parts.push(`<rect x="${P.m}" y="${P.m}" width="${width - 2 * P.m}" height="${height - 2 * P.m}" rx="44" fill="${theme.surface}" fill-opacity=".9" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`);
    let y = C + L / 2;
    items.forEach((it, i) => {
      if (i) y += P.gap + extra;
      parts.push(enter(clock0, i, it.draw(y)));
      y += it.h;
    });

    return svgDocument(model, ctx, parts.join(""));
  },
};
