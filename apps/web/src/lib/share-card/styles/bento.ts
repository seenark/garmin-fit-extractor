import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { formatSplitTime } from "../splits";
import type { ShareRenderContext } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter as enterAt, splitGrown, momentK } from "../video";
import type { ShareStyle } from "./index";

/** Natural heights are scaled by one factor so the tile stack fills the canvas. */
const PROFILE: Record<ShareSize, { margin: number; gap: number; top: number; bottom: number; hero: number; routeMin: number; tile: number; splits: number; radius: number }> = {
  story: { margin: 56, gap: 24, top: 96, bottom: 100, hero: 520, routeMin: 560, tile: 220, splits: 360, radius: 44 },
  portrait: { margin: 48, gap: 20, top: 56, bottom: 90, hero: 380, routeMin: 400, tile: 190, splits: 280, radius: 38 },
  square: { margin: 44, gap: 18, top: 44, bottom: 84, hero: 280, routeMin: 300, tile: 150, splits: 240, radius: 34 },
};

const f = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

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

const STROKE = 'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"';
const ICONS: Record<string, string> = {
  distance: `<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z" fill="none" ${STROKE}/><circle cx="12" cy="10" r="2.4" stroke="none"/>`,
  timer: `<circle cx="12" cy="13.5" r="8" fill="none" ${STROKE}/><path d="M12 9v4.5l3 2M9.5 2.5h5" fill="none" ${STROKE}/>`,
  pace: `<path d="M4 18a8.5 8.5 0 1 1 16 0" fill="none" ${STROKE}/><path d="M12 18 16.5 10.5" fill="none" stroke-width="2.6" stroke-linecap="round"/>`,
  heartRate: `<path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z" stroke-width="1.6" stroke-linejoin="round"/>`,
  power: `<path d="M13.5 2 5 13.5h6L10 22l9-12h-6z" stroke-width="1.6" stroke-linejoin="round"/>`,
  elevationGain: `<path d="M2.5 20 9.5 7.5l4 6.5 2.5-3.5 5.5 9.5z" stroke-width="1.6" stroke-linejoin="round"/>`,
  cadence: '<circle cx="15" cy="4" r="2.4" stroke="none"/><path d="M13 8 10 12.5 13.5 15.5 12 21M10 12.5 5.5 13.5M13.5 15.5 18 17.5M13 8 17 11 20.5 10" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
};

/** Bento: a grid of rounded tiles of mixed spans; accent hero tile with bleeding numerals. */
function render(model: ShareCardModel, ctx: ShareRenderContext): string {
  const { measure } = ctx;
  const { width, height, theme, backdrop } = model;
  const p = PROFILE[model.size];
  const inner = width - 2 * p.margin;
  const [heroView, ...heroRest] = model.hero;
  const tiles = [...heroRest, ...model.secondary];
  const n = tiles.length;
  const route = model.route && model.route.length > 0 ? model.route : null;
  // Right-hand stack beside the route (or the full-width stack without one); an odd count lets the first tile span the row.
  const cols = n === 0 ? 0 : route ? (model.size !== "story" && n >= 3 ? 2 : 1) : n >= 2 ? 2 : 1;
  const tileRows = cols ? Math.ceil(n / cols) : 0;
  const stackNatural = tileRows ? tileRows * p.tile + (tileRows - 1) * p.gap : 0;
  const midNatural = route ? Math.max(p.routeMin, stackNatural) : stackNatural;
  const natural = [heroView ? p.hero : 0, midNatural, model.splits ? p.splits : 0].filter(Boolean);

  const bottom = model.brandMark ? p.bottom : p.top;
  const avail = height - p.top - bottom;
  const k = clamp((avail - (natural.length - 1) * p.gap) / natural.reduce((a, b) => a + b, 0), .5, 2);
  const used = natural.reduce((a, b) => a + b * k, 0) + (natural.length - 1) * p.gap;
  let y = p.top + Math.max(0, (avail - used) / 2);
  const x0 = p.margin;

  const defs: string[] = [];
  const body: string[] = [];
  // Share Video: tiles rise in during the intro, then the route draws at the run's real pace while numbers count and split bars grow.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const count = (view: MetricView, final: string, size: number) => countFit(final, momentK(model, view.metric, drawn), { weight: 700, italic: true }, size, measure);
  const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
  const onAccent2 = contrast(theme.accent2, theme.background) >= contrast(theme.accent2, theme.ink) ? theme.background : theme.ink;

  if (heroView) {
    const h = p.hero * k;
    enter(0, () => heroTile(heroView, x0, y, inner, h));
    y += h + p.gap;
  }
  if (midNatural) {
    const h = midNatural * k;
    const routeWidth = route ? (n ? (inner - p.gap) / 2 : inner) : 0;
    if (route) enter(1, () => routeTile(x0, y, routeWidth, h));
    if (n) {
      const sx = route ? x0 + routeWidth + p.gap : x0;
      const sw = route ? inner - routeWidth - p.gap : inner;
      const cw = (sw - (cols - 1) * p.gap) / cols;
      const th = (h - (tileRows - 1) * p.gap) / tileRows;
      const spanFirst = cols === 2 && n % 2 === 1;
      for (const [i, view] of tiles.entries()) {
        const cell = spanFirst && i > 0 ? i + 1 : i;
        enter(2 + i, () => metricTile(view, sx + (cell % cols) * (cw + p.gap), y + Math.floor(cell / cols) * (th + p.gap), spanFirst && i === 0 ? sw : cw, th, i === 0 && heroRest.length > 0));
      }
    }
    y += h + p.gap;
  }
  if (model.splits && model.splits.length > 0) enter(2 + n, () => splitsTile(model.splits!, x0, y, inner, p.splits * k));

  if (model.brandMark) {
    const brand = fitText(model.brandMark, { weight: 500, italic: false }, 28, inner, measure, .7);
    body.push(textElement({ x: width / 2, y: height - bottom + p.bottom * .55, text: brand.text, size: brand.size, fill: theme.muted, weight: 500, anchor: "middle" }));
  }

  return svgDocument(model, ctx, `<defs>${defs.join("")}</defs>${body.join("")}`);

  function tileRect(x: number, top: number, w: number, h: number, fill: string, outline = true): string {
    return `<rect x="${f(x)}" y="${f(top)}" width="${f(w)}" height="${f(h)}" rx="${p.radius}" fill="${fill}"${outline ? ` stroke="${theme.ink}" stroke-opacity=".12" stroke-width="2"` : ""}/>`;
  }

  function clip(id: string, x: number, top: number, w: number, h: number): void {
    defs.push(`<clipPath id="${id}"><rect x="${f(x)}" y="${f(top)}" width="${f(w)}" height="${f(h)}" rx="${p.radius}"/></clipPath>`);
  }

  function icon(key: string, cx: number, cy: number, size: number, color: string): string {
    return `<g transform="translate(${f(cx - size / 2)} ${f(cy - size / 2)}) scale(${f(size / 24)})" fill="${color}" stroke="${color}">${ICONS[key] ?? ICONS.timer}</g>`;
  }

  /** Accent tile: title and date on top, distance as huge italic numerals, ghost unit bleeding off the right edge. */
  function heroTile(view: MetricView, x: number, top: number, w: number, h: number): void {
    const pad = clamp(h * .085, 30, 44);
    clip("bn-hero", x, top, w, h);
    body.push(tileRect(x, top, w, h, theme.accent, false));
    const showUnit = view.unit !== "" && view.value !== "—";
    const unit = view.unit.toLocaleUpperCase("en-US");
    if (showUnit) {
      const ghost = h * 1.05;
      body.push(`<g clip-path="url(#bn-hero)" opacity=".12">${textElement({ x: x + w + ghost * .06, y: top + h + ghost * .08, text: unit, size: ghost, fill: onAccent, weight: 700, italic: true, anchor: "end" })}</g>`);
    }
    const titleSize = clamp(h * .08, 30, 40);
    const dateSize = titleSize * .75;
    const dateWidth = model.date ? measure(model.date, { weight: 500, italic: false, size: dateSize }) + 24 : 0;
    const titleBase = top + pad + titleSize * .8;
    if (model.date) body.push(`<g opacity=".78">${textElement({ x: x + w - pad, y: titleBase, text: model.date, size: dateSize, fill: onAccent, weight: 500, anchor: "end" })}</g>`);
    const title = fitText(model.title, { weight: 700, italic: true }, titleSize, w - 2 * pad - dateWidth, measure, .6);
    body.push(textElement({ x: x + pad, y: titleBase, text: title.text, size: title.size, fill: onAccent, weight: 700, italic: true }));

    const unitSize = clamp(h * .1, 30, 56);
    const labelSize = unitSize * .5;
    const label = view.label.toLocaleUpperCase("en-US");
    const sideWidth = Math.max(showUnit ? measure(unit, { weight: 700, italic: true, size: unitSize }) : 0, measure(label, { weight: 500, italic: false, size: labelSize })) + 20;
    const cap = (h - 2 * pad - titleSize * 1.4 - 16) / .74;
    const number = fitNumber(view.value, { weight: 700, italic: true }, cap, w - 2 * pad - sideWidth, measure);
    const base = top + h - pad;
    const numberWidth = measure(number.text, { weight: 700, italic: true, size: number.size });
    const live = count(view, number.text, number.size);
    body.push(textElement({ x: x + pad, y: base, text: live.text, size: live.size, fill: onAccent, weight: 700, italic: true }));
    const sideX = x + pad + numberWidth + 20;
    if (showUnit) body.push(textElement({ x: sideX, y: base, text: unit, size: unitSize, fill: onAccent, weight: 700, italic: true }));
    body.push(`<g opacity=".78">${textElement({ x: sideX, y: base - (showUnit ? unitSize * 1.3 : 0), text: label, size: labelSize, fill: onAccent, weight: 500 })}</g>`);
  }

  /** Badge + label on top, bold italic value below. `accent` swaps the surface for the second accent. */
  function metricTile(view: MetricView, x: number, top: number, w: number, h: number, accent: boolean): void {
    const ink = accent ? onAccent2 : theme.ink;
    const sub = accent ? onAccent2 : theme.muted;
    const pad = clamp(h * .15, 22, 32);
    const r = Math.min(34, h * .17, w * .1);
    body.push(tileRect(x, top, w, h, accent ? theme.accent2 : theme.surface, !accent));
    body.push(`<circle cx="${f(x + pad + r)}" cy="${f(top + pad + r)}" r="${f(r)}" fill="${accent ? onAccent2 : theme.accent}"/>`);
    body.push(icon(view.metric, x + pad + r, top + pad + r, r * 1.1, accent ? theme.accent2 : onAccent));
    const labelSize = Math.min(clamp(h * .13, 22, 28), w * .085);
    const label = fitText(view.label.toLocaleUpperCase("en-US"), { weight: 500, italic: false }, labelSize, w - 2 * pad - 2 * r - 16, measure, .7);
    body.push(`<g opacity="${accent ? .8 : 1}">${textElement({ x: x + pad + 2 * r + 16, y: top + pad + r + label.size * .36, text: label.text, size: label.size, fill: sub, weight: 500 })}</g>`);
    const showUnit = view.unit !== "" && view.value !== "—";
    const cap = Math.min(120, (h - 2 * pad - 2 * r - 8) / .74);
    const unitSize = Math.min(38, cap * .36);
    const unitWidth = showUnit ? measure(view.unit, { weight: 500, italic: false, size: unitSize }) + 12 : 0;
    const value = fitNumber(view.value, { weight: 700, italic: true }, cap, w - 2 * pad - unitWidth, measure);
    const base = top + h - pad;
    const live = count(view, value.text, value.size);
    body.push(textElement({ x: x + pad, y: base, text: live.text, size: live.size, fill: ink, weight: 700, italic: true }));
    if (showUnit) body.push(textElement({ x: x + pad + measure(value.text, { weight: 700, italic: true, size: value.size }) + 12, y: base, text: view.unit, size: unitSize, fill: sub, weight: 500 }));
  }

  /** Surface tile with a faint street grid and the route line over it. */
  function routeTile(x: number, top: number, w: number, h: number): void {
    clip("bn-route", x, top, w, h);
    defs.push(`<pattern id="bn-grid" width="56" height="56" patternUnits="userSpaceOnUse"><path d="M56 0H0V56" fill="none" stroke="${theme.ink}" stroke-opacity=".08" stroke-width="2"/></pattern>`);
    const road = (d: string, size: number, opacity: number) => `<path d="${d}" fill="none" stroke="${theme.ink}" stroke-opacity="${opacity}" stroke-width="${size}" stroke-linecap="round"/>`;
    const streets = `<g clip-path="url(#bn-route)">`
      + `<rect x="${f(x)}" y="${f(top)}" width="${f(w)}" height="${f(h)}" fill="url(#bn-grid)"/>`
      + `<ellipse cx="${f(x + w * .78)}" cy="${f(top + h * .78)}" rx="${f(w * .3)}" ry="${f(h * .14)}" fill="${theme.accent2}" fill-opacity=".14"/>`
      + road(`M${f(x - 20)} ${f(top + h * .72)}L${f(x + w * .45)} ${f(top + h * .4)}L${f(x + w + 20)} ${f(top + h * .28)}`, 16, .07)
      + road(`M${f(x + w * .3)} ${f(top - 20)}L${f(x + w * .38)} ${f(top + h * .5)}L${f(x + w * .62)} ${f(top + h + 20)}`, 12, .06)
      + `</g>`;
    body.push(tileRect(x, top, w, h, theme.surface), streets);
    const pad = Math.min(w, h) * .14;
    const routeBox = { x: x + pad, y: top + pad, width: w - 2 * pad, height: h - 2 * pad };
    body.push(routeMap(model.route!, routeBox, 12, mapLayer(model)), routeElements(model.route!, mapRouteBox(routeBox, mapLayer(model)), { line: theme.ink, start: theme.accent, end: theme.accent2, rim: theme.surface }, 12, drawn));
  }

  /** One vertical bar per split segment: height from its pace (faster = taller), pace above, km mark below. */
  function splitsTile(splits: NonNullable<ShareCardModel["splits"]>, x: number, top: number, w: number, h: number): void {
    body.push(tileRect(x, top, w, h, theme.surface));
    const pad = clamp(h * .13, 26, 44);
    const km = splits.map((s) => parseFloat(s.label));
    const sec = splits.map((s) => s.time.split(":").reduce((acc, part) => acc * 60 + Number(part), 0));
    const pace = sec.map((t, i) => (t - (sec[i - 1] ?? 0)) / (km[i]! - (km[i - 1] ?? 0)));
    const speed = pace.map((v) => 1 / v);
    const [lo, hi] = [Math.min(...speed), Math.max(...speed)];
    const fastest = speed.indexOf(hi);
    const headSize = clamp(h * .075, 20, 28);
    body.push(textElement({ x: x + pad, y: top + pad + headSize * .8, text: "SPLITS", size: headSize, fill: theme.muted, weight: 500 }));
    body.push(textElement({ x: x + w - pad, y: top + pad + headSize * .8, text: "MIN/KM · TALLER = FASTER", size: headSize * .85, fill: theme.muted, weight: 500, anchor: "end" }));
    const paceSize = clamp(h * .1, 26, 38), kmSize = headSize;
    const chartTop = top + pad + headSize + 18, chartBottom = top + h - pad;
    const baseline = chartBottom - kmSize - 14;
    const maxBar = baseline - (chartTop + paceSize + 12);
    const col = (w - 2 * pad) / splits.length;
    const barWidth = Math.min(col * .6, 140);
    for (const [i, split] of splits.entries()) {
      const t = hi > lo ? (speed[i]! - lo) / (hi - lo) : 1;
      // Each bar grows while the runner covers its kilometre.
      const bar = maxBar * (.4 + .6 * t) * splitGrown(splits, drawn, i);
      const cx = x + pad + col * (i + .5);
      if (bar > 0) {
        body.push(`<rect x="${f(cx - barWidth / 2)}" y="${f(baseline - bar)}" width="${f(barWidth)}" height="${f(bar)}" rx="${f(Math.min(18, barWidth / 3, q < 1 ? bar / 2 : Infinity))}" fill="${theme.accent}"${i === fastest ? "" : ' fill-opacity=".5"'}/>`);
        const value = fitNumber(formatSplitTime(pace[i]!), { weight: 700, italic: true }, paceSize, col - 8, measure);
        body.push(textElement({ x: cx, y: baseline - bar - 12, text: value.text, size: value.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" }));
      }
      const mark = fitText(split.label, { weight: 500, italic: false }, kmSize, col - 8, measure, .6);
      body.push(textElement({ x: cx, y: chartBottom - 2, text: mark.text, size: mark.size, fill: theme.muted, weight: 500, anchor: "middle" }));
    }
  }

  /** Share Video: tile `order` fades and rises into place during the intro. */
  function enter(order: number, draw: () => void): void {
    const start = body.length;
    draw();
    body.splice(start, body.length - start, enterAt(progress, order, body.slice(start).join("")));
  }
}

export const bento: ShareStyle = { id: "bento", name: "Bento", render };
