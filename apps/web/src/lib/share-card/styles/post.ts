import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareRenderContext } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, splitGrown, momentK } from "../video";
import type { ShareStyle } from "./index";

/** Post card drawn in a fixed 640-unit-wide design space, then scaled as one group to the canvas. */
const DW = 640;
const PAD = 32;
const IW = DW - 2 * PAD;
const MEDIA_MIN = 210;
const MEDIA_MAX = 420;
const LINE = 50;

const PROFILE: Record<ShareCardModel["size"], { maxWidth: number; marginY: number }> = {
  story: { maxWidth: 900, marginY: 70 },
  portrait: { maxWidth: 860, marginY: 40 },
  square: { maxWidth: 780, marginY: 28 },
};

const f = (value: number) => Math.round(value * 10) / 10;

function luminance(hex: string): number {
  const digits = hex.replace("#", "");
  const full = digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(full.slice(at, at + 2), 16) / 255;
    return channel <= .03928 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};

const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

const ICONS = [
  "M-14 -12h28a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4h-12l-9 8v-8h-7a4 4 0 0 1-4-4v-14a4 4 0 0 1 4-4z",
  "M-14 -4V-8a4 4 0 0 1 4-4H12M7 -17l5 5-5 5M14 4v4a4 4 0 0 1-4 4H-12M-7 7l-5 5 5 5",
  "M0 14C-22 -2-14 -18-6 -14C-3 -12-1 -10 0 -7C1 -10 3 -12 6 -14C14 -18 22 -2 0 14z",
  "M-12 12V0M0 12V-12M12 12V-4",
  "M0 8V-14M-8 -6l8-8 8 8M-14 2v10a4 4 0 0 0 4 4h20a4 4 0 0 0 4-4V2",
];

function render(model: ShareCardModel, share: ShareRenderContext): string {
  const { measure } = share;
  // Share Video: card sections rise in one after another, then the route draws, numbers count and split bars grow.
  const progress = share.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const { theme, width, height, size, backdrop } = model;
  const paper = theme.surface, ink = theme.ink;
  const dim = contrast(theme.muted, paper) >= 4 ? theme.muted : ink;
  const link = contrast(theme.accent, paper) >= 3 ? theme.accent : ink;
  const onAccent = [ink, paper, "#fff", "#000"].reduce((best, c) => contrast(c, theme.accent) > contrast(best, theme.accent) ? c : best);
  const onBadge = [ink, paper, "#fff", "#000"].reduce((best, c) => contrast(c, theme.accent2) > contrast(best, theme.accent2) ? c : best);
  const T = textElement;
  const fit = (text: string, weight: 500 | 700, fontSize: number, maxWidth: number, min = .5) =>
    fitText(text, { weight, italic: weight === 700 }, fontSize, maxWidth, measure, min);

  // --- Header: avatar + name + seal + date
  const name = fit(model.brandMark ?? "Runner", 700, 30, IW - 72 - 16 - 36);
  const nameW = measure(name.text, { weight: 700, italic: true, size: name.size });
  const AV = 72;
  const header = (y: number) => {
    const cx = AV / 2, cy = y + AV / 2;
    const glyph = `<g transform="translate(${cx} ${cy})" fill="none" stroke="${onAccent}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">`
      + `<circle cx="5" cy="-17" r="5.5" fill="${onAccent}" stroke="none"/>`
      + `<path d="M3 -9L-3 5L6 12L4 22M-3 5L-12 12L-20 10M-9 -3L2 -7L11 -2"/></g>`;
    const bx = AV + 16 + nameW + 24, by = y + 22;
    const seal = `<g transform="translate(${f(bx)} ${f(by)})"><rect x="-12" y="-12" width="24" height="24" rx="6" fill="${theme.accent2}"/>`
      + `<rect x="-12" y="-12" width="24" height="24" rx="6" fill="${theme.accent2}" transform="rotate(45)"/>`
      + `<path d="M-6 0L-2 4.5L6.5 -4.5" fill="none" stroke="${onBadge}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></g>`;
    return `<circle cx="${cx}" cy="${cy}" r="${AV / 2}" fill="${theme.accent}"/>${glyph}`
      + T({ x: AV + 16, y: y + (model.date ? 32 : 46), text: name.text, size: name.size, fill: ink, weight: 700, italic: true })
      + seal
      + (model.date ? T({ x: AV + 16, y: y + 64, text: model.date, size: 25, fill: dim, weight: 500 }) : "");
  };

  // --- Post text: real sentence, word-wrapped to 3 lines
  const heroOk = model.hero.filter((m) => m.value !== "—");
  const stats = heroOk.map((m) => `${m.value} ${m.unit}`.trim()).join(heroOk.length === 2 ? " in " : " · ");
  const sentence = `${model.title}${stats ? ` — ${stats}` : ""}`;
  // Wrapping uses the final sentence; each word remembers the count-up fraction of the metric value it shows.
  type Word = { text: string; k?: number };
  const words: Word[] = [];
  const pushWords = (text: string, k?: number) => { for (const w of text.split(/\s+/).filter(Boolean)) words.push(k === undefined ? { text: w } : { text: w, k }); };
  pushWords(model.title);
  if (stats) {
    pushWords("—");
    heroOk.forEach((m, i) => {
      if (i) pushWords(heroOk.length === 2 ? "in" : "·");
      const k = momentK(model, m.metric, drawn);
      const valueWords = m.value.split(/\s+/).filter(Boolean).length;
      m.value.split(/\s+/).filter(Boolean).forEach((w) => words.push(valueWords === 1 ? { text: w, k } : { text: w }));
      pushWords(m.unit);
    });
  }
  const TS = 38;
  const lines: Word[][] = [];
  let current: Word[] = [];
  const joined = (ws: Word[]) => ws.map((w) => w.text).join(" ");
  for (const word of words) {
    const tryLine = [...current, word];
    if (current.length && measure(joined(tryLine), { weight: 500, italic: false, size: TS }) > IW) { lines.push(current); current = [word]; } else current = tryLine;
  }
  if (current.length) lines.push(current);
  const truncated = lines.length > 3;
  if (truncated) lines.length = 3;
  const finalLines = lines.map((ws, i) => joined(ws) + (truncated && i === 2 ? "…" : ""));
  const textLines = finalLines.map((line) => fit(line, 500, TS, IW, .6));
  const countedLines = lines.map((ws, i) => joined(ws.map((w) => w.k === undefined ? w : { text: countUp(w.text, w.k) })) + (truncated && i === 2 ? "…" : ""));
  const textH = textLines.length * LINE;

  // --- Hashtags from real data
  const dist = model.hero[0];
  const km = dist && dist.value !== "—" ? Number.parseFloat(dist.value) : NaN;
  const tags = [
    Number.isFinite(km) ? `#${Math.round(km)}${dist!.unit.toLowerCase() === "km" ? "K" : dist!.unit}` : "",
    `#${model.title.replace(/[^\p{L}\p{N}]+/gu, "")}`,
  ].filter((tag) => tag.length > 1).join(" ");
  const tagFit = tags ? fit(tags, 700, 32, IW, .6) : null;

  // --- Media: route on a map grid, and/or a split-pace bar chart
  const splitDur = (() => {
    if (!model.splits || model.splits.length < 2) return null;
    const out = model.splits.map((s, i) => seconds(s.time) - (i ? seconds(model.splits![i - 1]!.time) : 0));
    return out.every((d) => Number.isFinite(d) && d > 0) ? out : null;
  })();
  const hasRoute = !!model.route && model.route.length > 0;
  const hasMedia = hasRoute || !!splitDur;

  const routeTile = (x: number, y: number, w: number, h: number) => {
    const id = "post-clip";
    let grid = "";
    for (let gx = 40; gx < w; gx += 40) grid += `M${f(x + gx)} ${y}v${f(h)}`;
    for (let gy = 40; gy < h; gy += 40) grid += `M${x} ${f(y + gy)}h${f(w)}`;
    return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${f(h)}" rx="22"/></clipPath>`
      + `<rect x="${x}" y="${y}" width="${w}" height="${f(h)}" rx="22" fill="${ink}" fill-opacity=".06"/>`
      + (model.map ? `<g clip-path="url(#${id})">` : `<g clip-path="url(#${id})"><path d="${grid}" stroke="${ink}" stroke-opacity=".09" stroke-width="2" fill="none"/>`
      + `<path d="M${x - 10} ${f(y + h * .72)}L${f(x + w * .45)} ${f(y + h * .3)}L${x + w + 10} ${f(y + h * .5)}" stroke="${ink}" stroke-opacity=".08" stroke-width="12" stroke-linecap="round" fill="none"/>`) + `</g>`
      + routeMap(model.route!, { x: x + 14, y: y + 14, width: w - 28, height: h - 28 }, 7, mapLayer(model))
      + routeElements(model.route!, mapRouteBox({ x: x + 14, y: y + 14, width: w - 28, height: h - 28 }, mapLayer(model)), { line: link, start: ink, end: link, rim: paper }, 7, drawn)
      + `<rect x="${x}" y="${y}" width="${w}" height="${f(h)}" rx="22" fill="none" stroke="${dim}" stroke-opacity=".3" stroke-width="2"/>`;
  };
  const chartTile = (x: number, y: number, w: number, h: number) => {
    const d = splitDur!, n = d.length, lo = Math.min(...d), hi = Math.max(...d);
    const labels = n <= 12;
    const top = y + 58, bottom = y + h - (labels ? 44 : 24), bh = bottom - top;
    const slot = (w - 40) / n, bw = Math.min(40, slot * .64);
    let out = `<rect x="${x}" y="${y}" width="${w}" height="${f(h)}" rx="22" fill="${ink}" fill-opacity=".06" stroke="${dim}" stroke-opacity=".3" stroke-width="2"/>`
      + T({ x: x + 22, y: y + 38, text: "SPLIT PACE", size: 22, fill: dim, weight: 500 });
    for (const [i, dur] of d.entries()) {
      const rel = hi === lo ? 1 : 1 - (dur - lo) / (hi - lo) * .6; // faster split = taller bar
      const full = Math.max(8, bh * rel), bx = x + 20 + slot * i + (slot - bw) / 2;
      const grown = splitGrown(model.splits!, drawn, i);
      if (grown <= 0) continue;
      const bar = full * grown;
      out += `<rect x="${f(bx)}" y="${f(bottom - bar)}" width="${f(bw)}" height="${f(bar)}" rx="${f(Math.min(8, bw / 2))}" fill="${dur === lo ? theme.accent2 : link}"/>`;
      if (labels) out += T({ x: bx + bw / 2, y: bottom + 28, text: model.splits![i]!.label.replace(/\s*KM$/i, ""), size: 20, fill: dim, weight: 500, anchor: "middle" });
    }
    return out;
  };
  const media = (y: number, h: number) => {
    if (hasRoute && splitDur) {
      const w = (IW - 12) / 2;
      return routeTile(0, y, w, h) + chartTile(w + 12, y, w, h);
    }
    return hasRoute ? routeTile(0, y, IW, h) : chartTile(0, y, IW, h);
  };

  // --- Quote box: hero + secondary stats
  const heroes = model.hero, extras = model.secondary;
  const QP = 24;
  const quoteH = extras.length ? QP + 182 + QP - 6 : QP + 96 + QP;
  const metricCell = (m: ShareCardModel["hero"][number], x: number, y: number, colW: number, big: boolean) => {
    const unit = m.value === "—" ? "" : m.unit;
    const vs = big ? 66 : 34, us = big ? 30 : 20;
    const uw = unit ? measure(unit, { weight: 500, italic: false, size: us }) + 8 : 0;
    const v = fitNumber(m.value, { weight: 700, italic: true }, vs, colW - uw, measure);
    const k = v.size / vs, base = y + (big ? 90 : 62);
    const counted = countFit(v.text, momentK(model, m.metric, drawn), { weight: 700, italic: true }, v.size, measure);
    const lab = fit(m.label.toUpperCase(), 500, big ? 22 : 19, colW);
    return T({ x, y: y + (big ? 24 : 18), text: lab.text, size: lab.size, fill: dim, weight: 500 })
      + T({ x, y: base, text: counted.text, size: counted.size, fill: ink, weight: 700, italic: true })
      + (unit ? T({ x: x + measure(v.text, { weight: 700, italic: true, size: v.size }) + 8 * k, y: base, text: unit, size: us * k, fill: dim, weight: 500 }) : "");
  };
  const quote = (y: number) => {
    let out = `<rect x="0" y="${y}" width="${IW}" height="${f(quoteH)}" rx="24" fill="none" stroke="${dim}" stroke-opacity=".45" stroke-width="2"/>`;
    const innerW = IW - 2 * QP;
    const hw = innerW / Math.max(1, heroes.length);
    for (const [i, m] of heroes.entries()) out += metricCell(m, QP + i * hw + (i ? 16 : 0), y + QP, hw - 16, true);
    if (extras.length) {
      const ey = y + QP + 120;
      out += `<line x1="${QP}" y1="${ey - 8}" x2="${IW - QP}" y2="${ey - 8}" stroke="${dim}" stroke-opacity=".3" stroke-width="2"/>`;
      const ew = innerW / extras.length;
      for (const [i, m] of extras.entries()) out += metricCell(m, QP + i * ew, ey, ew - 12, false);
    }
    return out;
  };

  // --- Actions row (no counts: nothing to count)
  const actions = (y: number) => {
    const cy = y + 30;
    return `<line x1="0" y1="${y}" x2="${IW}" y2="${y}" stroke="${dim}" stroke-opacity=".3" stroke-width="2"/>`
      + ICONS.map((d, i) => `<path transform="translate(${f(24 + i * (IW - 48) / 4)} ${cy + 4})" d="${d}" fill="none" stroke="${i === 2 ? link : dim}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
  };

  // --- Vertical budget
  const G = 22;
  const parts = [
    { h: AV, draw: header },
    { h: textH + (tagFit ? 44 : 0), draw: (y: number) => textLines.map((l, i) => T({ x: 0, y: y + 38 + i * LINE, text: l.text === finalLines[i] ? countedLines[i]! : l.text, size: l.size, fill: ink, weight: 500 })).join("")
        + (tagFit ? T({ x: 0, y: y + textH + 34, text: tagFit.text, size: tagFit.size, fill: link, weight: 700, italic: true }) : "") },
    ...(hasMedia ? [{ h: MEDIA_MIN, flex: true, draw: (y: number, extra = 0) => media(y, MEDIA_MIN + extra) }] : []),
    { h: quoteH, draw: quote },
    { h: 60, draw: actions },
  ];
  const natural = 2 * PAD - 8 + parts.reduce((s, p) => s + p.h, 0) + (parts.length - 1) * G;
  const profile = PROFILE[size];
  const availH = height - 2 * profile.marginY;
  const scale = Math.min(Math.min(profile.maxWidth, width - 120) / DW, availH / natural);
  const extra = hasMedia ? Math.min(MEDIA_MAX - MEDIA_MIN, Math.max(0, availH / scale - natural)) : 0;
  const totalH = natural + extra;

  let y = PAD - 8, body = "";
  for (const [i, part] of parts.entries()) {
    body += enter(progress, i, part.draw(y, "flex" in part ? extra : 0), 40);
    y += part.h + ("flex" in part ? extra : 0) + G;
  }

  const left = (width - DW * scale) / 2, top = (height - totalH * scale) / 2;
  const s = Math.round(scale * 1e4) / 1e4;
  const ground = backdrop === "theme"
    ? `<circle cx="${f(width * .88)}" cy="${f(height * .12)}" r="${f(Math.min(width, height) * .42)}" fill="${theme.accent}" fill-opacity=".09"/>`
      + `<circle cx="${f(width * .08)}" cy="${f(height * .92)}" r="${f(Math.min(width, height) * .36)}" fill="${theme.accent2}" fill-opacity=".09"/>`
    : "";
  const shadow = backdrop === "photo" ? "" : `<rect x="8" y="12" width="${DW}" height="${f(totalH)}" rx="40" fill="#000" fill-opacity=".2"/>`;
  const card = ground + `<g transform="translate(${f(left)} ${f(top)}) scale(${s})">${shadow}`
    + `<rect width="${DW}" height="${f(totalH)}" rx="40" fill="${paper}" stroke="${dim}" stroke-opacity=".35" stroke-width="2"/>`
    + `<g transform="translate(${PAD} 0)">${body}</g></g>`;
  return svgDocument(model, share, card);
}

export const post: ShareStyle = { id: "post", name: "Post", render };
