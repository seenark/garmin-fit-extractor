import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile {
  margin: number; gap: number; pad: number; tileMin: number; tileMax: number; hdr: number; foot: number;
  rowMin: number; rowMax: number; two: number; fs: number; colMin: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { margin: 48, gap: 24, pad: 40, tileMin: 150, tileMax: 230, hdr: 130, foot: 96, rowMin: 78, rowMax: 118, two: 92, fs: 40, colMin: 300 },
  portrait: { margin: 40, gap: 20, pad: 34, tileMin: 120, tileMax: 180, hdr: 108, foot: 80, rowMin: 62, rowMax: 96, two: 76, fs: 34, colMin: 290 },
  square: { margin: 34, gap: 16, pad: 30, tileMin: 100, tileMax: 140, hdr: 90, foot: 64, rowMin: 50, rowMax: 74, two: 64, fs: 28, colMin: 280 },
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

/** Simple glyph for a metric, centred on (cx, cy) inside a circle of diameter d. */
function glyph(metric: string, cx: number, cy: number, d: number, c: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const sw = f(d * .075);
  const line = (path: string) => `<path d="${path}" fill="none" stroke="${c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
  switch (metric) {
    case "distance":
      return line(`M${p(-.2, .2)}C${p(-.2, -.06)} ${p(.2, .1)} ${p(.2, -.2)}`) + `<circle cx="${f(cx - .2 * d)}" cy="${f(cy + .2 * d)}" r="${f(d * .07)}" fill="${c}"/><circle cx="${f(cx + .2 * d)}" cy="${f(cy - .2 * d)}" r="${f(d * .07)}" fill="${c}"/>`;
    case "timer":
      return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(d * .25)}" fill="none" stroke="${c}" stroke-width="${sw}"/>` + line(`M${p(0, -.12)}V${f(cy)}H${f(cx + d * .1)}`);
    case "pace":
      return line(`M${p(-.26, .14)}A${f(d * .26)} ${f(d * .26)} 0 0 1 ${p(.26, .14)}M${p(0, .14)}L${p(.12, -.06)}`);
    case "heartRate":
      return `<path d="M${p(0, .24)}C${p(-.38, -.02)} ${p(-.2, -.26)} ${p(0, -.08)}C${p(.2, -.26)} ${p(.38, -.02)} ${p(0, .24)}Z" fill="${c}"/>`;
    case "elevationGain":
      return line(`M${p(-.27, .17)}L${p(-.06, -.17)}L${p(.05, .01)}L${p(.13, -.08)}L${p(.27, .17)}Z`);
    default:
      return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(d * .1)}" fill="${c}"/>`;
  }
}

function ring(cx: number, cy: number, d: number, fill: string, check: string): string {
  const r = d / 2, p = (x: number, y: number) => `${f(cx + x * r)} ${f(cy + y * r)}`;
  return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"/><path d="M${p(-.42, .02)}L${p(-.12, .34)}L${p(.44, -.3)}" fill="none" stroke="${check}" stroke-width="${f(d * .1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export const checklist: ShareStyle = {
  id: "checklist",
  name: "Checklist",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme } = model;
    const P = PROFILE[model.size];
    const M = P.margin, inner = width - 2 * M;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const onFor = (bg: string) => (contrast(bg, theme.background) >= contrast(bg, theme.ink) ? theme.background : theme.ink);
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const hair = `${theme.muted}" stroke-opacity=".28`;
    const dist = model.hero.find((m) => m.metric === "distance" && m.value !== "—") ?? null;
    const distLabel = dist ? `${dist.value}${dist.unit ? ` ${dist.unit.toUpperCase()}` : ""}` : "";
    // The last split is the finish line itself; the Finish row replaces it.
    const all = model.splits ?? [];
    const splits = dist && all.at(-1)?.label === distLabel ? all.slice(0, -1) : all;
    const timer = model.hero.find((m) => m.metric === "timer" && m.value !== "—") ?? null;
    const tiles: MetricView[] = [...model.hero, ...model.secondary].filter((m) => m.value !== "—").slice(0, 5);
    const tileRows = Math.ceil(tiles.length / 2);
    const finish = dist !== null;
    const hasFoot = splits.length > 0 || !!model.brandMark;
    const hasPanel = splits.length > 0 || finish;
    const parts: string[] = [];
    // Share Video: tiles and the list rise in, then reminders tick off in order as the run reaches each split; the Finish row lands last.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && all.length > 0 ? distanceAt(all, q) : q;
    const finishShown = q >= 1 ? 1 : Math.min(1, Math.max(0, (q - .92) / .08));

    // ---- Layout: pick columns / tile height so every split row fits ----
    const avail = height - 2 * (M + 20);
    const tilesGap = P.gap;
    const colsMax = Math.max(1, Math.min(4, Math.floor((inner - 2 * P.pad) / P.colMin)));
    const panelFixed = (hasPanel ? P.hdr + (hasFoot ? P.foot : 0) + P.pad * .6 : 0);
    let best: { cols: number; tileH: number; rowH: number; per: number } | null = null;
    for (let cols = 1; cols <= colsMax && !best; cols++) {
      const per = Math.ceil(splits.length / cols), units = per + (finish ? 1 : 0);
      for (const tileH of [P.tileMax, P.tileMin]) {
        const tilesH = tileRows ? tileRows * tileH + (tileRows - 1) * tilesGap + (hasPanel ? P.gap : 0) : 0;
        const rowH = units ? Math.min(P.rowMax, (avail - tilesH - panelFixed) / units) : P.rowMax;
        if (rowH >= P.rowMin) { best = { cols, tileH, rowH, per }; break; }
      }
    }
    if (!best) {
      const per = Math.ceil(splits.length / colsMax), units = per + (finish ? 1 : 0);
      const tilesH = tileRows ? tileRows * P.tileMin + (tileRows - 1) * tilesGap + (hasPanel ? P.gap : 0) : 0;
      best = { cols: colsMax, tileH: P.tileMin, rowH: Math.max(18, (avail - tilesH - panelFixed) / units), per };
    }
    const { cols, tileH, rowH, per } = best;
    const units = per + (finish ? 1 : 0);
    const tilesH = tileRows ? tileRows * tileH + (tileRows - 1) * tilesGap : 0;
    const panelH = hasPanel ? panelFixed + units * rowH : 0;
    const total = tilesH + (tileRows && hasPanel ? P.gap : 0) + panelH;
    let y = Math.max(M, (height - total) / 2);

    // ---- Smart-list tiles ----
    const tileW = (inner - tilesGap) / 2;
    const fills = [theme.accent, theme.accent2, mix(theme.accent, theme.accent2, .5), mix(theme.accent, theme.ink, .3), mix(theme.accent2, theme.ink, .3)];
    for (const [i, m] of tiles.entries()) {
      const col = i % 2, row = Math.floor(i / 2);
      const span = i === tiles.length - 1 && tiles.length % 2 === 1;
      const w = span ? inner : tileW;
      const x = M + (span ? 0 : col * (tileW + tilesGap)), ty = y + row * (tileH + tilesGap);
      const pad = tileH * .15, d = tileH * .42;
      const tileStart = parts.length;
      parts.push(`<rect x="${f(x)}" y="${f(ty)}" width="${f(w)}" height="${f(tileH)}" rx="${f(tileH * .2)}" fill="${theme.surface}" fill-opacity=".95" stroke="${hair}" stroke-width="2"/>`);
      parts.push(`<circle cx="${f(x + pad + d / 2)}" cy="${f(ty + pad + d / 2)}" r="${f(d / 2)}" fill="${fills[i]}"/>${glyph(m.metric, x + pad + d / 2, ty + pad + d / 2, d, onFor(fills[i]!))}`);
      const unit = m.unit;
      const uS = tileH * .15;
      const uW = unit ? measure(unit, { ...regular, size: uS }) + 8 : 0;
      const num = fitNumber(m.value, bold, tileH * .44, w - 2 * pad - d - 16 - uW, measure);
      const baseY = ty + pad + d / 2 + num.size * .36;
      const live = countFit(num.text, momentK(model, m.metric, drawn), bold, num.size, measure);
      parts.push(textElement({ x: x + w - pad - uW, y: baseY, text: live.text, size: live.size, fill: theme.ink, weight: 700, italic: true, anchor: "end" }));
      if (unit) parts.push(textElement({ x: x + w - pad - uW + 8, y: baseY, text: unit, size: uS, fill: theme.muted, weight: 500 }));
      const lab = fitText(m.label, regular, tileH * .17, w - 2 * pad, measure, .6);
      parts.push(textElement({ x: x + pad, y: ty + tileH - pad * .8, text: lab.text, size: lab.size, fill: theme.muted, weight: 500 }));
      parts.push(enter(progress, row, parts.splice(tileStart).join("")));
    }
    if (tileRows) y += tilesH + P.gap;

    // ---- Reminders list ----
    if (hasPanel) {
      const panelStart = parts.length;
      parts.push(`<rect x="${M}" y="${f(y)}" width="${inner}" height="${f(panelH)}" rx="${f(P.pad * .9)}" fill="${theme.surface}" fill-opacity=".95" stroke="${hair}" stroke-width="2"/>`);
      const px = M + P.pad, pw = inner - 2 * P.pad;
      const dateW = model.date ? measure(model.date, { ...regular, size: P.fs * .8 }) + 24 : 0;
      const title = fitText(model.title, bold, P.fs * 1.5, pw - dateW, measure, .6);
      const hy = y + P.hdr * .62;
      parts.push(textElement({ x: px, y: hy, text: title.text, size: title.size, fill: accentInk, weight: 700, italic: true }));
      if (model.date) parts.push(textElement({ x: px + pw, y: hy, text: model.date, size: P.fs * .8, fill: theme.muted, weight: 500, anchor: "end" }));

      const colGap = P.pad;
      const colW = (pw - (cols - 1) * colGap) / cols;
      const twoLine = rowH >= P.two;
      const fs = twoLine ? Math.min(rowH * .31, P.fs) : Math.min(rowH * .5, P.fs);
      const sub = fs * .78;
      const d = Math.min(rowH * .5, fs * 1.6);
      const ry = y + P.hdr;
      for (const [i, s] of splits.entries()) {
        const c = Math.floor(i / per), r = i % per;
        const cx = px + c * (colW + colGap), top = ry + r * rowH, mid = top + rowH / 2;
        const ticked = splitShown(all, drawn, i);
        if (ticked < 1) parts.push(`<circle cx="${f(cx + d / 2)}" cy="${f(mid)}" r="${f(d / 2 - 1)}" fill="none" stroke="${theme.muted}" stroke-opacity=".6" stroke-width="2"/>`);
        parts.push(fade(ticked, ring(cx + d / 2, mid, d, theme.accent, onFor(theme.accent))));
        const tx = cx + d + fs * .6;
        if (twoLine) {
          const b1 = mid - (fs + sub) * .5 + fs * .85;
          const lab = fitText(`Reach ${s.label}`, regular, fs, cx + colW - tx, measure, .6);
          parts.push(textElement({ x: tx, y: b1, text: lab.text, size: lab.size, fill: theme.ink, weight: 500 }));
          parts.push(fade(ticked, textElement({ x: tx, y: b1 + sub * 1.25, text: s.time, size: sub, fill: theme.muted, weight: 500 })));
        } else {
          const timeW = measure(s.time, { ...bold, size: fs }) + fs * .5;
          const lab = fitText(`Reach ${s.label}`, regular, fs, cx + colW - tx - timeW, measure, .6);
          parts.push(textElement({ x: tx, y: mid + fs * .34, text: lab.text, size: lab.size, fill: theme.ink, weight: 500 }));
          parts.push(fade(ticked, textElement({ x: cx + colW, y: mid + fs * .34, text: s.time, size: fs, fill: theme.muted, weight: 700, italic: true, anchor: "end" })));
        }
        if (r < per - 1 && i < splits.length - 1) parts.push(`<path d="M${f(tx)} ${f(top + rowH)}H${f(cx + colW)}" stroke="${hair}" stroke-width="2"/>`);
      }

      if (finish) {
        const finishStart = parts.length;
        const top = ry + per * rowH, on = onFor(theme.accent);
        const hx = M + P.pad * .45, hw = inner - P.pad * .9;
        parts.push(`<rect x="${f(hx)}" y="${f(top + rowH * .06)}" width="${f(hw)}" height="${f(rowH * .88)}" rx="${f(rowH * .3)}" fill="${theme.accent}"/>`);
        const fd = Math.min(rowH * .46, fs * 1.6), fx = hx + P.pad * .55, mid = top + rowH / 2;
        parts.push(ring(fx + fd / 2, mid, fd, on, theme.accent));
        const tx = fx + fd + fs * .6;
        const label = `Finish ${distLabel}`;
        const fFs = twoLine ? fs : fs * .95;
        if (twoLine && timer) {
          const b1 = mid - (fFs + sub) * .5 + fFs * .85;
          const lab = fitText(label, bold, fFs, hx + hw - P.pad * .55 - tx, measure, .5);
          parts.push(textElement({ x: tx, y: b1, text: lab.text, size: lab.size, fill: on, weight: 700, italic: true }));
          const liveTime = countFit(timer.value, momentK(model, "timer", drawn), regular, sub, measure);
          parts.push(textElement({ x: tx, y: b1 + sub * 1.25, text: liveTime.text, size: liveTime.size, fill: on, weight: 500 }));
        } else {
          const t = timer ? timer.value : "";
          const tw = t ? measure(t, { ...bold, size: fFs }) + fFs * .5 : 0;
          const lab = fitText(label, bold, fFs, hx + hw - P.pad * .55 - tx - tw, measure, .5);
          parts.push(textElement({ x: tx, y: mid + fFs * .34, text: lab.text, size: lab.size, fill: on, weight: 700, italic: true }));
          const liveT = countFit(t, momentK(model, "timer", drawn), bold, fFs, measure);
          if (t) parts.push(textElement({ x: hx + hw - P.pad * .55, y: mid + fFs * .34, text: liveT.text, size: liveT.size, fill: on, weight: 700, italic: true, anchor: "end" }));
        }
        parts.push(fade(finishShown, parts.splice(finishStart).join("")));
      }

      if (hasFoot) {
        const fy = y + panelH - P.foot * .5 - P.pad * .3 + P.fs * .12;
        parts.push(`<path d="M${px} ${f(y + panelH - P.foot - P.pad * .3)}H${px + pw}" stroke="${hair}" stroke-width="2"/>`);
        const count = splits.length + (finish ? 1 : 0);
        const cnt = splits.length > 0 ? `${count} Completed` : "";
        const cntW = cnt ? measure(cnt, { ...regular, size: P.fs * .78 }) + 24 : 0;
        if (cnt) parts.push(textElement({ x: px, y: fy, text: q < 1 ? `${splits.filter((_, i) => splitShown(all, drawn, i) >= 1).length} Completed` : cnt, size: P.fs * .78, fill: theme.muted, weight: 500 }));
        if (model.brandMark) {
          const b = fitText(model.brandMark, regular, P.fs * .78, pw - cntW, measure, .6);
          parts.push(textElement({ x: px + pw, y: fy, text: b.text, size: b.size, fill: theme.muted, weight: 500, anchor: "end" }));
        }
      }
      parts.push(enter(progress, tileRows, parts.splice(panelStart).join("")));
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
