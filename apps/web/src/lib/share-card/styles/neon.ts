import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { fitNumber, fitText } from "../text";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { countFit, distanceAt, drawPhase, enter, splitGrown, momentK } from "../video";
import type { ShareRenderContext, ShareStyle } from "./index";

const MARGIN = 64;
const RADIUS = 44;
const f = (value: number) => Math.round(value * 10) / 10;

// Natural heights per canvas; every row is scaled by one factor so the stack fills the canvas.
// `side` puts the route card next to the timer (short canvases); otherwise it gets its own stage row.
const PROFILE: Record<ShareSize, { header: number; timer: number; stage: number; tiles: number; progress: number; rowH: number; gap: number; brand: number; side: boolean }> = {
  story: { header: 112, timer: 300, stage: 420, tiles: 280, progress: 330, rowH: 120, gap: 28, brand: 50, side: false },
  portrait: { header: 100, timer: 260, stage: 0, tiles: 240, progress: 290, rowH: 100, gap: 24, brand: 44, side: true },
  square: { header: 92, timer: 200, stage: 0, tiles: 180, progress: 230, rowH: 80, gap: 20, brand: 40, side: true },
};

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

const RUNNER_ICON = '<circle cx="15" cy="4" r="2.4"/><path d="M13 8 10 12.5 13.5 15.5 12 21M10 12.5 5.5 13.5M13.5 15.5 18 17.5M13 8 17 11 20.5 10" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
const icon = (body: string, cx: number, cy: number, size: number, color: string) =>
  `<g transform="translate(${f(cx - size / 2)} ${f(cy - size / 2)}) scale(${f(size / 24)})" fill="${color}" stroke="${color}">${body}</g>`;

/** Topographic contour lines: parallel lines warped by a seeded sine field, so one run always draws the same map. */
function contours(width: number, height: number, seed: [number, number], color: string, opacity: number): string {
  const step = 28, spacing = 34;
  let paths = "";
  for (let index = 0, y0 = -80; y0 < height + 120; index += 1, y0 += spacing) {
    let d = "";
    for (let x = -40; x <= width + step; x += step) {
      const y = y0 + 74 * Math.sin(x * .0042 + y0 * .0034 + seed[0]) + 38 * Math.sin(x * .0095 - y0 * .0058 + seed[1]);
      d += `${d ? "L" : "M"}${f(x)} ${f(y)}`;
    }
    const major = index % 5 === 0;
    paths += `<path d="${d}" stroke-width="${major ? 3.4 : 2}" stroke-opacity="${major ? 1 : .6}"/>`;
  }
  return `<g fill="none" stroke="${color}" opacity="${opacity}" stroke-linejoin="round">${paths}</g>`;
}

const clockSeconds = (text: string) => text.split(":").reduce((total, part) => total * 60 + Number(part), 0);

function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme, backdrop } = model;
  const P = PROFILE[model.size];
  const light = theme.tone === "light";
  const solid = backdrop === "theme";
  const IW = width - 2 * MARGIN;
  const accentInk = contrast(theme.accent, "#000000") >= contrast(theme.accent, "#FFFFFF") ? "#000000" : "#FFFFFF";
  const bigColor = solid && contrast(theme.accent, theme.background) < 3 ? theme.ink : theme.accent;
  const lineColor = light ? theme.muted : theme.accent;
  const tileAlpha = solid ? .74 : .8;

  // Which metric goes where: timer is the big number, the next two metrics are tiles, the rest is the chevron list.
  const all = [...model.hero, ...model.secondary];
  const big = all.find((m) => m.metric === "timer") ?? all[0];
  const pool = all.filter((m) => m !== big);
  const tiles = pool.slice(0, 2);
  const rows = pool.slice(2, 5);
  const splits = model.splits && model.splits.length > 0 ? model.splits : null;
  const route = model.route && model.route.length > 1 ? model.route : null;
  const stageOn = !!route && !P.side;
  const sideRoute = !!route && P.side;

  type Row = { key: string; h: number; gapBefore?: boolean };
  const padRows = P.rowH * .22;
  const natural: Row[] = [{ key: "header", h: P.header }];
  if (big) natural.push({ key: "timer", h: P.timer });
  if (stageOn) natural.push({ key: "stage", h: P.stage });
  if (tiles.length) natural.push({ key: "tiles", h: P.tiles });
  if (splits) natural.push({ key: "progress", h: P.progress });
  if (rows.length) natural.push({ key: "rows", h: P.rowH * rows.length + 2 * padRows });
  const brand = model.brandMark ? P.brand : 0;
  const naturalTotal = natural.reduce((sum, row) => sum + row.h, 0) + (natural.length - 1) * P.gap + (brand ? P.gap + brand : 0);
  const avail = height - 2 * MARGIN;
  const k = Math.min(1.45, avail / naturalTotal);
  const gap = P.gap * k;
  const used = naturalTotal * k;
  let cursor = MARGIN + Math.max(0, (avail - used) / 2);
  const at: Record<string, { y: number; h: number }> = {};
  for (const row of natural) { at[row.key] = { y: cursor, h: row.h * k }; cursor += row.h * k + gap; }
  const brandY = cursor + brand * k;

  const textOf = (x: number, y: number, text: string, size: number, fill: string, o: { weight?: 500 | 700; italic?: boolean; anchor?: "start" | "middle" | "end" } = {}) =>
    textElement({ x, y, text, size, fill, weight: o.weight ?? 500, italic: o.italic, anchor: o.anchor });
  const w = (text: string, size: number, weight: 500 | 700, italic: boolean) => measure(text, { weight, italic, size });

  /** Bold-italic value with its small unit; anchored at the left or right edge, shrunk to fit `maxW`. */
  function valueUnit(view: MetricView, x: number, baseline: number, size: number, maxW: number, color: string, anchor: "start" | "end" = "start"): string {
    const unit = view.value !== "—" ? view.unit : "";
    const unitSize = size * .4, unitGap = size * .12;
    const unitW = unit ? w(unit, unitSize, 500, false) + unitGap : 0;
    const fitted = fitNumber(view.value, { weight: 700, italic: true }, size, Math.max(10, maxW - unitW), measure);
    const valueW = w(fitted.text, fitted.size, 700, true);
    const left = anchor === "start" ? x : x - valueW - unitW;
    const counted = countFit(fitted.text, momentK(model, view.metric, drawn), { weight: 700, italic: true }, fitted.size, measure);
    let out = textOf(left, baseline, counted.text, counted.size, color, { weight: 700, italic: true });
    if (unit) out += textOf(left + valueW + unitGap, baseline, unit, Math.min(unitSize, fitted.size * .4), theme.muted);
    return out;
  }

  const glassTile = (x: number, y: number, w0: number, h: number, r = RADIUS) =>
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w0)}" height="${f(h)}" rx="${r}" fill="${theme.surface}" fill-opacity="${tileAlpha}" stroke="${theme.ink}" stroke-opacity=".14" stroke-width="2"/>`
    + `<rect x="${f(x)}" y="${f(y)}" width="${f(w0)}" height="${f(h)}" rx="${r}" fill="url(#nn-glass)"/>`;

  let body = "";
  // Share Video: cards rise in one after another, then the route draws, numbers count and the splits track fills with the run.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const seal = (order: number, from: number) => { body = body.slice(0, from) + enter(progress, order, body.slice(from)); };
  const seedSum = route ? route.reduce((sum, [px, py]) => sum + px * 1.3 + py, 0) : 0;
  body += contours(width, height, [(seedSum % 6.2832) + 1, ((seedSum * .37) % 6.2832) + 2], lineColor, light ? .2 : .16);

  // Header pill: accent badge, title, date.
  {
    const headerAt = body.length;
    const { y, h } = at.header!;
    body += glassTile(MARGIN, y, IW, h, h / 2);
    const badge = h * .62, bx = MARGIN + h * .2 + badge / 2, cy = y + h / 2;
    body += `<circle cx="${f(bx)}" cy="${f(cy)}" r="${f(badge / 2)}" fill="${theme.accent}"/>` + icon(RUNNER_ICON, bx, cy, badge * .62, accentInk);
    const textX = bx + badge / 2 + h * .22, edge = MARGIN + IW - h * .42;
    const dateSize = h * .3;
    const dateW = model.date ? w(model.date, dateSize, 500, false) : 0;
    if (model.date) body += textOf(edge, cy + dateSize * .36, model.date, dateSize, theme.muted, { anchor: "end" });
    const title = fitText(model.title, { weight: 700, italic: true }, h * .4, edge - textX - (dateW ? dateW + h * .3 : 0), measure, .6);
    body += textOf(textX, cy + title.size * .36, title.text, title.size, theme.ink, { weight: 700, italic: true });
    seal(0, headerAt);
  }

  // Timer: the big number, with the route card beside it on short canvases.
  if (big && at.timer) {
    const timerAt = body.length;
    const { y, h } = at.timer;
    const sideW = sideRoute ? h : 0;
    const textW = IW - (sideW ? sideW + gap : 0);
    const labelSize = Math.max(24, h * .11);
    body += textOf(MARGIN + 4, y + labelSize, big.label, labelSize, theme.muted);
    body += valueUnit(big, MARGIN, y + h - h * .03, h * .92, textW, bigColor);
    if (sideRoute) {
      const rx = MARGIN + IW - sideW;
      const sideBox = { x: rx + 14, y: y + 14, width: sideW - 28, height: h - 28 }, sideStroke = Math.max(6, h * .035);
      body += glassTile(rx, y, sideW, h) + routeMap(route!, sideBox, sideStroke, mapLayer(model)) + routeElements(route!, mapRouteBox(sideBox, mapLayer(model)), { line: theme.accent, start: theme.ink, end: theme.accent, rim: theme.surface }, sideStroke, drawn);
    }
    seal(1, timerAt);
  }

  // Route stage (story): a wide card with the route sweeping across it.
  if (stageOn) {
    const stageAt = body.length;
    const { y, h } = at.stage!;
    const stageBox = { x: MARGIN + 30, y: y + 30, width: IW - 60, height: h - 60 };
    body += glassTile(MARGIN, y, IW, h) + routeMap(route!, stageBox, 12, mapLayer(model)) + routeElements(route!, mapRouteBox(stageBox, mapLayer(model)), { line: theme.accent, start: theme.ink, end: theme.accent, rim: theme.surface }, 12, drawn);
    seal(2, stageAt);
  }

  // Two translucent tiles side by side (one full-width when only one metric is left).
  if (tiles.length) {
    const tilesAt = body.length;
    const { y, h } = at.tiles!;
    const tw = (IW - (tiles.length - 1) * gap) / tiles.length;
    const pad = h * .15;
    tiles.forEach((view, index) => {
      const x = MARGIN + index * (tw + gap);
      const labelSize = Math.max(22, h * .11);
      body += glassTile(x, y, tw, h);
      body += textOf(x + pad, y + pad + labelSize * .8, view.label, labelSize, theme.muted);
      body += valueUnit(view, x + pad, y + h - pad, h * .44, tw - 2 * pad, theme.ink);
      body += `<rect x="${f(x + pad)}" y="${f(y + pad + labelSize * 1.5)}" width="${f(h * .16)}" height="5" rx="2.5" fill="${theme.accent}"/>`;
    });
    seal(3, tilesAt);
  }

  // Progress tile: splits as a hatched track, one segment per split, bright = fast.
  if (splits && at.progress) {
    const progressAt = body.length;
    const { y, h } = at.progress;
    const pad = h * .11, textSize = Math.max(20, h * .085), barH = h * .2;
    body += glassTile(MARGIN, y, IW, h);
    body += textOf(MARGIN + pad + 4, y + pad + textSize * .8, "SPLITS", textSize, theme.muted);
    const finish = splits[splits.length - 1]!;
    body += textOf(MARGIN + IW - pad - 4, y + pad + textSize * .8, finish.label, textSize, bigColor, { weight: 700, italic: true, anchor: "end" });

    const kms = splits.map((s, i) => { const v = parseFloat(s.label); return Number.isFinite(v) && v > 0 ? v : i + 1; });
    const secs = splits.map((s) => clockSeconds(s.time));
    const totalKm = Math.max(...kms);
    const paces = splits.map((_, i) => (secs[i]! - (secs[i - 1] ?? 0)) / Math.max(.01, kms[i]! - (kms[i - 1] ?? 0)));
    const fast = Math.min(...paces), slow = Math.max(...paces);
    const r = barH * .95;
    const x0 = MARGIN + pad, x1 = MARGIN + IW - pad - r;
    const blockTop = y + pad + textSize * 1.4;
    const blockH = textSize + 10 + barH + 10 + textSize;
    const top = blockTop + (y + h - pad - blockTop - blockH) / 2;
    const cy = top + textSize + 10 + barH / 2;
    const seg = 7;

    let prevLeft = Infinity;
    const labels: string[] = [];
    for (let i = splits.length - 1; i >= 0; i -= 1) {
      const ex = x0 + (kms[i]! / totalKm) * (x1 - x0);
      const sx = x0 + ((kms[i - 1] ?? 0) / totalKm) * (x1 - x0);
      const opacity = slow - fast > 1 ? 1 - ((paces[i]! - fast) / (slow - fast)) * .55 : 1;
      const grown = splitGrown(splits, drawn, i);
      const segW = f(Math.max(4, ex - sx - (i === splits.length - 1 ? 0 : seg)) * grown);
      if (grown > 0) body += `<rect x="${f(sx)}" y="${f(cy - barH / 2)}" width="${segW}" height="${f(barH)}" rx="${f(barH * .3)}" fill="${theme.accent}" fill-opacity=".16" stroke="${theme.accent}" stroke-width="3" stroke-opacity="${f(opacity)}"/>`
        + `<rect x="${f(sx)}" y="${f(cy - barH / 2)}" width="${segW}" height="${f(barH)}" rx="${f(barH * .3)}" fill="url(#nn-hatch)" opacity="${f(opacity)}"/>`;
      const kmText = splits[i]!.label, timeText = splits[i]!.time;
      const labelW = Math.max(w(kmText, textSize, 500, false), w(timeText, textSize, 500, false));
      const anchorX = i === splits.length - 1 ? ex - r - 10 : ex - seg;
      if (anchorX <= prevLeft - 14 && anchorX - labelW >= x0 - 4) {
        if (grown >= 1) labels.push(textOf(anchorX, top + textSize * .85, kmText, textSize, theme.muted, { anchor: "end" }) + textOf(anchorX, cy + barH / 2 + 10 + textSize * .9, timeText, textSize, theme.ink, { anchor: "end" }));
        prevLeft = anchorX - labelW;
      }
    }
    body += labels.join("");
    const runnerX = drawn >= 1 ? x1 : x0 + drawn * (x1 - x0);
    body += `<circle cx="${f(runnerX)}" cy="${f(cy)}" r="${f(r)}" fill="${theme.accent}" stroke="${theme.surface}" stroke-width="5"/>` + icon(RUNNER_ICON, runnerX, cy, r * 1.2, accentInk);
    seal(4, progressAt);
  }

  // Chevron list: one row per remaining metric, arrow at the right.
  if (rows.length && at.rows) {
    const rowsAt = body.length;
    const { y, h } = at.rows;
    const rowH = (h - 2 * padRows * k) / rows.length, pad = rowH * .26 + 18;
    const textSize = rowH * .27;
    body += glassTile(MARGIN, y, IW, h);
    rows.forEach((view, index) => {
      const ry = y + padRows * k + index * rowH, cy = ry + rowH / 2;
      if (index > 0) body += `<path d="M${f(MARGIN + pad)} ${f(ry)}H${f(MARGIN + IW - pad)}" stroke="${theme.ink}" stroke-opacity=".12" stroke-width="2"/>`;
      const ar = rowH * .3, ax = MARGIN + IW - pad - ar;
      body += `<circle cx="${f(ax)}" cy="${f(cy)}" r="${f(ar)}" fill="none" stroke="${theme.accent}" stroke-width="3"/>`
        + `<path d="M${f(ax - ar * .15)} ${f(cy - ar * .42)}L${f(ax + ar * .3)} ${f(cy)}L${f(ax - ar * .15)} ${f(cy + ar * .42)}" fill="none" stroke="${theme.accent}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`;
      body += textOf(MARGIN + pad, cy + textSize * .36, view.label, textSize, theme.muted);
      body += valueUnit(view, ax - ar - rowH * .28, cy + rowH * .17, rowH * .5, IW * .5, theme.ink, "end");
    });
    seal(5, rowsAt);
  }

  if (model.brandMark) {
    const mark = fitText(model.brandMark, { weight: 500, italic: false }, Math.max(20, brand * k * .55), IW, measure, .6);
    body += enter(progress, 6, textOf(width / 2, brandY - brand * k * .2, mark.text, mark.size, theme.muted, { anchor: "middle" }));
  }

  const hi = light ? .6 : .1;
  const defs = `<linearGradient id="nn-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${hi}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`
    + `<pattern id="nn-hatch" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="16" height="6.5" fill="${theme.accent}"/></pattern>`;
  return svgDocument(model, ctx, `<defs>${defs}</defs>${body}`);
}

export const neon: ShareStyle = { id: "neon", name: "Neon", render };
