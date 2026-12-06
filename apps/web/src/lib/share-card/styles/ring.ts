import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import type { MetricView } from "../metrics";
import { countFit, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareStyle } from "./index";

const MARGIN = 72;
const GAUGE_START = 225; // degrees clockwise from 12 o'clock: bottom-left
const GAUGE_SWEEP = 270;
const SEGMENT_GAP = 1.8; // degrees between split segments

const PROFILE: Record<ShareSize, { top: number; bottom: number; header: number; strip: number; minGap: number; maxGap: number }> = {
  story: { top: 150, bottom: 150, header: 110, strip: 340, minGap: 50, maxGap: 220 },
  portrait: { top: 80, bottom: 100, header: 96, strip: 240, minGap: 36, maxGap: 90 },
  square: { top: 56, bottom: 84, header: 84, strip: 190, minGap: 22, maxGap: 60 },
};

const f = (value: number) => Math.round(value * 10) / 10;

function rgb(hex: string): [number, number, number] {
  const digits = hex.replace("#", "");
  const full = digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as [number, number, number];
}
function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, "0")).join("")}`;
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};
const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

const RUNNER_ICON = '<circle cx="15" cy="4" r="2.4"/><path d="M13 8 10 12.5 13.5 15.5 12 21M10 12.5 5.5 13.5M13.5 15.5 18 17.5M13 8 17 11 20.5 10" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';

export const ring: ShareStyle = {
  id: "ring",
  name: "Ring",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const profile = PROFILE[model.size];
    const inner = width - 2 * MARGIN;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const panelOpacity = backdrop === "theme" ? .55 : .66;
    const stats = [...model.hero.slice(1), ...model.secondary].slice(0, 4);
    const hasHero = model.hero.length > 0;

    // Vertical budget: ring takes the width (capped by height); leftover space becomes even gaps, with the stack centred.
    const bottom = model.brandMark ? profile.bottom : profile.bottom - 40;
    const avail = height - profile.top - bottom;
    const strip = stats.length > 0 ? profile.strip : 0;
    const rows = 1 + (strip ? 1 : 0);
    const D = Math.min(inner, avail - profile.header - strip - rows * profile.minGap);
    const slack = avail - profile.header - strip - D;
    const gap = Math.min(profile.maxGap, slack / rows);
    const stackH = profile.header + strip + D + gap * rows;
    let y = profile.top + Math.max(0, (avail - stackH) / 2);

    const parts: string[] = [];
    // Share Video: blocks rise in one after another, then the gauge sweeps with the run while numbers count.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const counted = (view: MetricView, text: string, size: number) => countFit(text, momentK(model, view.metric, drawn), { weight: 700, italic: true }, size, measure);
    const seal = (order: number, from: number) => { parts.push(enter(progress, order, parts.splice(from).join(""))); };
    parts.push(`<defs><linearGradient id="rg-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.accent}"/><stop offset="1" stop-color="${theme.accent2}"/></linearGradient></defs>`);

    // Header: runner badge + title on the left, date on the right.
    {
      const headerAt = parts.length;
      const h = profile.header, badge = h * .78;
      parts.push(`<circle cx="${f(MARGIN + badge / 2)}" cy="${f(y + h / 2)}" r="${f(badge / 2)}" fill="${theme.accent}"/>`);
      const s = badge * .56;
      parts.push(`<g transform="translate(${f(MARGIN + (badge - s) / 2)} ${f(y + (h - s) / 2)}) scale(${f(s / 24)})" fill="${onAccent}" stroke="${onAccent}">${RUNNER_ICON}</g>`);
      const dateSize = h * .34;
      const dateW = model.date ? measure(model.date, { weight: 500, italic: false, size: dateSize }) : 0;
      if (model.date) parts.push(textElement({ x: MARGIN + inner, y: y + h / 2 + dateSize * .36, text: model.date, size: dateSize, fill: theme.muted, weight: 500, anchor: "end" }));
      const titleX = MARGIN + badge + h * .28;
      const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, h * .5, MARGIN + inner - titleX - (dateW ? dateW + h * .3 : 0), measure, .6);
      parts.push(textElement({ x: titleX, y: y + h / 2 + title.size * .36, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true }));
      seal(0, headerAt);
      y += h + gap;
    }

    // Ring gauge.
    {
      const gaugeAt = parts.length;
      const cx = width / 2, cy = y + D / 2, R = D / 2;
      const tickLen = D * .04, bandW = D * .075;
      const bandOuter = R - tickLen - D * .022;
      const bandMid = bandOuter - bandW / 2;
      const ri = bandOuter - bandW;
      const at = (deg: number, r: number): [number, number] => [cx + r * Math.sin(deg * Math.PI / 180), cy - r * Math.cos(deg * Math.PI / 180)];
      const pt = (deg: number, r: number) => at(deg, r).map(f).join(" ");

      parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R + D * .012)}" fill="${theme.surface}" fill-opacity="${panelOpacity}"/>`);

      // Ticks around the whole dial; those inside the gauge sweep light up.
      const count = 120;
      let ticks = "", lit = "";
      for (let i = 0; i < count; i += 1) {
        const deg = (i / count) * 360;
        const major = i % 10 === 0;
        const len = major ? tickLen : tickLen * .6;
        const [x1, y1] = at(deg, R), [x2, y2] = at(deg, R - len);
        const line = `M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`;
        const rel = (deg - GAUGE_START + 360) % 360;
        if (rel <= GAUGE_SWEEP) lit += line; else ticks += line;
      }
      parts.push(`<path d="${ticks}" stroke="${theme.muted}" stroke-opacity=".45" stroke-width="${f(D * .005)}" stroke-linecap="round"/>`);
      parts.push(`<path d="${lit}" stroke="${theme.accent}" stroke-width="${f(D * .006)}" stroke-linecap="round"/>`);

      // Faint track, then one segment per split.
      const arc = (from: number, to: number, r: number) =>
        `M${pt(from, r)}A${f(r)} ${f(r)} 0 ${to - from > 180 ? 1 : 0} 1 ${pt(to, r)}`;
      parts.push(`<path d="${arc(GAUGE_START, GAUGE_START + GAUGE_SWEEP, bandMid)}" fill="none" stroke="${theme.muted}" stroke-opacity=".18" stroke-width="${f(bandW)}"/>`);

      const sweepEnd = GAUGE_START + drawn * GAUGE_SWEEP;
      const km = model.splits?.map((s) => parseFloat(s.label)) ?? [];
      const times = model.splits?.map((s) => seconds(s.time)) ?? [];
      const valid = model.splits && model.splits.length > 0 && km.every(Number.isFinite) && times.every(Number.isFinite) && km.every((v, i) => v > (km[i - 1] ?? 0) && times[i]! > (times[i - 1] ?? 0));
      if (valid) {
        const total = km[km.length - 1]!;
        const paces = km.map((v, i) => (times[i]! - (times[i - 1] ?? 0)) / (v - (km[i - 1] ?? 0)));
        const [lo, hi] = [Math.min(...paces), Math.max(...paces)];
        let lastLabel = -Infinity;
        for (const [i, v] of km.entries()) {
          const a = GAUGE_START + ((km[i - 1] ?? 0) / total) * GAUGE_SWEEP;
          const b = GAUGE_START + (v / total) * GAUGE_SWEEP;
          const t = hi > lo ? (paces[i]! - lo) / (hi - lo) : .35; // fast = accent, slow = accent2
          const from = a + (i > 0 ? SEGMENT_GAP / 2 : 0), to = b - (i < km.length - 1 ? SEGMENT_GAP / 2 : 0);
          const end = Math.min(to, sweepEnd);
          if (end > from) parts.push(`<path d="${arc(from, end, bandMid)}" fill="none" stroke="${mix(theme.accent, theme.accent2, t)}" stroke-width="${f(bandW)}"/>`);
          if (b <= sweepEnd && b - lastLabel >= 12) {
            const size = Math.max(20, D * .032);
            const [lx, ly] = at(b, ri - size * 1.1);
            parts.push(textElement({ x: lx, y: ly + size * .36, text: String(Math.round(v * 100) / 100), size, fill: theme.muted, weight: 500, anchor: "middle" }));
            lastLabel = b;
          }
        }
      } else if (drawn > 0) {
        parts.push(`<path d="${arc(GAUGE_START, sweepEnd, bandMid)}" fill="none" stroke="url(#rg-grad)" stroke-width="${f(bandW)}" stroke-linecap="round"/>`);
      }

      // Route sits faintly behind the number.
      if (model.route) {
        const box = ri * 1.45;
        const routeBox = { x: cx - box / 2, y: cy - box / 2, width: box, height: box };
        parts.push(routeMap(model.route, routeBox, D * .012, mapLayer(model)));
        parts.push(`<g opacity=".2">${routeElements(model.route, mapRouteBox(routeBox, mapLayer(model)), { line: theme.ink, start: theme.accent, end: theme.accent }, D * .012, drawn)}</g>`);
      }

      // Inner disc: label, big hero value, unit.
      if (hasHero) {
        const view = model.hero[0]!;
        const labelSize = D * .042, unitSize = D * .06;
        const label = fitText(view.label, { weight: 500, italic: false }, labelSize, ri * 1.3, measure, .7);
        const value = fitNumber(view.value, { weight: 700, italic: true }, D * .26, ri * 1.35, measure);
        const baseline = cy + value.size * .3;
        parts.push(textElement({ x: cx, y: baseline - value.size * .72 - label.size * .5, text: label.text, size: label.size, fill: theme.muted, weight: 500, anchor: "middle" }));
        const count = counted(view, value.text, value.size);
        parts.push(textElement({ x: cx, y: baseline, text: count.text, size: count.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" }));
        if (view.unit !== "" && view.value !== "—") parts.push(textElement({ x: cx, y: baseline + unitSize * 1.35, text: view.unit, size: unitSize, fill: theme.accent, weight: 500, anchor: "middle" }));
      }
      seal(1, gaugeAt);
      y += D + gap;
    }

    // Stat strip: up to four columns split by hairlines.
    if (stats.length > 0) {
      const stripAt = parts.length;
      const h = profile.strip;
      parts.push(`<rect x="${MARGIN}" y="${f(y)}" width="${inner}" height="${h}" rx="${f(h * .16)}" fill="${theme.surface}" fill-opacity="${panelOpacity}"/>`);
      const col = inner / stats.length;
      const valueSize = Math.min(h * .34, col * .34, 110);
      const labelSize = Math.min(h * .12, 34);
      for (const [i, view] of stats.entries()) {
        const mid = MARGIN + col * (i + .5);
        if (i > 0) parts.push(`<path d="M${f(MARGIN + col * i)} ${f(y + h * .2)}V${f(y + h * .8)}" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`);
        const showUnit = view.unit !== "" && view.value !== "—";
        const unitSize = valueSize * .36;
        const maxW = col - 56;
        const unitW = showUnit ? measure(view.unit, { weight: 500, italic: false, size: unitSize }) + 8 : 0;
        const value = fitNumber(view.value, { weight: 700, italic: true }, valueSize, maxW - unitW, measure);
        const valueW = measure(value.text, { weight: 700, italic: true, size: value.size });
        const left = mid - (valueW + unitW) / 2;
        const label = fitText(view.label, { weight: 500, italic: false }, labelSize, maxW, measure, .6);
        parts.push(textElement({ x: mid, y: y + h * .36, text: label.text, size: label.size, fill: theme.muted, weight: 500, anchor: "middle" }));
        const baseline = y + h * .74;
        const count = counted(view, value.text, value.size);
        parts.push(textElement({ x: left, y: baseline, text: count.text, size: count.size, fill: theme.ink, weight: 700, italic: true }));
        if (showUnit) parts.push(textElement({ x: left + valueW + 8, y: baseline, text: view.unit, size: unitSize, fill: theme.muted, weight: 500 }));
      }
      seal(2, stripAt);
    }

    if (model.brandMark) {
      const brand = fitText(model.brandMark, { weight: 500, italic: false }, 30, inner, measure, .7);
      parts.push(enter(progress, 3, textElement({ x: width / 2, y: height - bottom + 62, text: brand.text, size: brand.size, fill: theme.muted, weight: 500, anchor: "middle" })));
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
