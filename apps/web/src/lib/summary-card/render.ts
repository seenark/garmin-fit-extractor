import { escapeXml, textElement } from "../share-card/draw";
import { runTypeTones } from "../run-type-style";
import { formatNumber, formatPaceTick } from "../formatters";
import { formatShareTimer } from "../share-card/metrics";
import type { MapContextImage } from "../share-card/map-context";
import { BRAND_MARK } from "../share-card/model";
import { SHARE_SIZES, type ShareSize } from "../share-card/options";
import { COLOR_THEMES, type ColorTheme } from "../share-card/themes";
import { fitNumber, fitText, type TextMeasure } from "../share-card/text";
import { mapRouteBox, routeElements, routeTransform, type RouteBox } from "../share-card/styles/parts/route";
import { OSM_ATTRIBUTION } from "../share-card/styles/parts/map";
import { countFit, drawPhase, enter, routeHead, routeStroke } from "../share-card/video";
import type { SummaryModel } from "./model";
import type { SummaryOptions } from "./options";
import { SUMMARY_STYLES } from "./styles";

export interface SummaryMaps { separate: ReadonlyMap<string, MapContextImage>; overlay: MapContextImage | null }

export interface SummaryRenderContext {
  measure: TextMeasure;
  maps: SummaryMaps;
  /** Animation position, 0 to 1. Absent draws the still card; 1 draws the same image. */
  progress?: number;
  /** `@font-face` CSS with data-URL fonts for a standalone SVG; "" for inline display and tests. */
  fontFaceCss?: string;
  /** Replaces a transparent background with the theme's (Share Video has no alpha). */
  opaque?: boolean;
}

const MARGIN = 80;
const TOP = 96;
const MAX_LEGEND = 6;
const FONT_NUMBER = { weight: 700, italic: true } as const;
const FONT_LABEL = { weight: 500, italic: false } as const;

const f = (value: number) => Math.round(value * 10) / 10;
const clamp01 = (value: number) => value > 0 ? Math.min(1, value) : 0;
const km = (meters: number) => formatNumber(Math.round(meters / 100) / 10);
const tag = (name: string, body: string) => `<g data-summary="${name}">${body}</g>`;

interface Plan { stat: string; label: string; value: string; unit: string; counts: boolean }

function statsOf(model: SummaryModel, show: SummaryOptions["show"]): Plan[] {
  const plans: Plan[] = [];
  if (show.time) plans.push({ stat: "time", label: "เวลา", value: formatShareTimer(model.timerSeconds), unit: "", counts: true });
  if (show.count) plans.push({ stat: "count", label: "ครั้ง", value: String(model.runCount), unit: "", counts: true });
  // A stat with no value is left out rather than drawn as a dash.
  if (show.pace && model.paceSecondsPerKm !== null) plans.push({ stat: "pace", label: "เพซเฉลี่ย", value: formatPaceTick(model.paceSecondsPerKm), unit: "/กม.", counts: false });
  if (show.elevation && model.elevationGainMeters !== null) plans.push({ stat: "elevation", label: "ความสูงสะสม", value: formatNumber(Math.round(model.elevationGainMeters)), unit: "ม.", counts: true });
  return plans;
}

/** Roads and buildings of the Map Context raster under one route box, faded from the centre to the edge. Ids are unique per call. */
function mapUnder(id: number, image: MapContextImage, box: RouteBox, scale: number, offsetX: number, offsetY: number, ink: string): string {
  const { href, unit } = image;
  const region = `x="${f(box.x)}" y="${f(box.y)}" width="${f(box.width)}" height="${f(box.height)}"`;
  const picture = `<image href="${escapeXml(href)}" x="${f(unit.x0 * scale + offsetX)}" y="${f(unit.y0 * scale + offsetY)}" width="${f((unit.x1 - unit.x0) * scale)}" height="${f((unit.y1 - unit.y0) * scale)}" preserveAspectRatio="none"/>`;
  return `<g data-summary-map="">`
    + `<defs><clipPath id="summary-clip-${id}"><rect ${region} rx="18"/></clipPath>`
    + `<radialGradient id="summary-fade-${id}"><stop offset=".55" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>`
    + `<mask id="summary-fademask-${id}" maskUnits="userSpaceOnUse" ${region}><rect ${region} fill="url(#summary-fade-${id})"/></mask>`
    + `<mask id="summary-roads-${id}" maskUnits="userSpaceOnUse" ${region}>${picture}</mask></defs>`
    + `<g clip-path="url(#summary-clip-${id})" mask="url(#summary-fademask-${id})"><rect ${region} fill="${ink}" fill-opacity=".5" mask="url(#summary-roads-${id})"/></g></g>`;
}

/** The part of the Summary model that the route block draws. */
export interface RouteSet { routes: SummaryModel["separateRoutes"]; overlay: SummaryModel["overlay"] }

export interface RoutesInput extends RouteSet {
  layout: SummaryOptions["routeLayout"];
  maps: SummaryMaps;
  theme: ColorTheme;
  kit: (typeof SUMMARY_STYLES)[SummaryOptions["style"]];
  x: number; y: number; inner: number;
  /** Height the route block may take before the card must be fit-scaled; the separate grid shrinks its cells to fit it. */
  maxHeight: number;
  /** Staggered 0..1 growth of item `i` of `n`. */
  grow: (i: number, n: number) => number;
}

/** Maps per row of the separate layout: few runs get big cells, many runs a denser grid. */
const separateColumns = (n: number): number => n <= 4 ? Math.max(n, 2) : n <= 9 ? 3 : 4;

/** Smallest cell side the separate grid shrinks to before the whole card is fit-scaled instead. */
const MIN_CELL = 120;

/** MAXIMUM side, in output-image pixels, of one map cell when `count` routes are drawn at this image size: the image width over the column rule's columns. The drawn cell can be smaller when the card is full; this only sizes the map raster. */
export const separateCellPx = (size: ShareSize, count: number): number => (SHARE_SIZES[size].width - 2 * MARGIN) / separateColumns(count);

/** Route Shapes over their Map Context images, in the chosen layout: separate cells or one overlay. Only routes whose image is ready are drawn; `height` is 0 when none is. Shared by the Summary Card and the Year Wrap. */
export function routesMarkup({ routes, overlay, layout, maps, theme, kit, x, y, inner, maxHeight, grow }: RoutesInput): { markup: string; height: number } {
  let ids = 0;
  let markup = "";
  let height = 0;
  const strokeColors = { line: theme.accent, start: theme.accent2, end: theme.accent };
  if (layout === "separate") {
    const drawable = routes.filter((r) => maps.separate.has(r.id));
    const n = drawable.length;
    if (n > 0) {
      const cols = separateColumns(n);
      const rows = Math.ceil(n / cols);
      const cell = Math.max(MIN_CELL, Math.min(inner / cols, Math.floor(maxHeight / rows)));
      for (const [i, route] of drawable.entries()) {
        const row = Math.floor(i / cols);
        const inRow = Math.min(cols, n - row * cols);
        const bx = x + (inner - inRow * cell) / 2 + (i % cols) * cell;
        const by = y + row * cell;
        const box: RouteBox = { x: bx + 6, y: by + 6, width: cell - 12, height: cell - 12 };
        const stroke = Math.max(3, cell * .018);
        const padded = mapRouteBox(box, { image: maps.separate.get(route.id)!, fade: 0, roundness: 0, ink: "", muted: "", plate: null });
        const t = routeTransform(route.points, padded, stroke * 2);
        markup += `<g data-summary-route="${escapeXml(route.id)}">`
          + (kit.cell?.(theme, box.x, box.y, box.width, box.height) ?? "")
          + (t.scale > 0 ? mapUnder(ids++, maps.separate.get(route.id)!, box, t.scale, t.offsetX, t.offsetY, theme.ink) : "")
          + routeElements(route.points, padded, strokeColors, stroke, grow(i, n))
          + "</g>";
      }
      height = rows * cell;
    }
  } else if (overlay && maps.overlay) {
    const side = inner;
    const box: RouteBox = { x: x, y, width: side, height: side };
    const pad = side * .06;
    const scale = side - 2 * pad;
    const stroke = 4;
    markup += (kit.cell?.(theme, box.x, box.y, box.width, box.height) ?? "")
      + mapUnder(ids++, maps.overlay, box, scale, box.x + pad, box.y + pad, theme.ink);
    const shapes = overlay.routes.filter((r) => r.points.length >= 2);
    for (const [i, route] of shapes.entries()) {
      const points = route.points.map(([px, py]) => [px * scale + box.x + pad, py * scale + box.y + pad] as [number, number]);
      const d = points.map(([px, py], j) => `${j === 0 ? "M" : "L"}${f(px)} ${f(py)}`).join("");
      const drawn = grow(i, shapes.length);
      markup += `<g data-summary-route="${escapeXml(route.id)}">`
        + routeStroke(d, `fill="none" stroke="${theme.accent}" stroke-opacity=".7" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"`, drawn)
        + routeHead(points, drawn, stroke, theme.accent)
        + "</g>";
    }
    height = side;
  }
  return { markup, height };
}

/** The map attribution line under a route block. */
export function attribution(theme: ColorTheme, right: number, y: number): string {
  return textElement({ x: right, y: y + 30, text: OSM_ATTRIBUTION, size: 22, fill: theme.muted, weight: 500, anchor: "end" }).replace("<text ", '<text data-summary="attribution" ');
}

/** Pure: Summary model + options + context -> SVG string. The preview, the PNG and the video frames all come from here. */
export function renderSummarySvg(model: SummaryModel, options: SummaryOptions, ctx: SummaryRenderContext): string {
  const { measure, maps } = ctx;
  const { width: W, height: H } = SHARE_SIZES[options.size];
  const theme: ColorTheme = COLOR_THEMES[options.themeId];
  const { show } = options;
  const kit = SUMMARY_STYLES[options.style];
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const countK = clamp01(q * 1.25);
  /** Staggered 0..1 growth of item `i` of `n`; exactly 1 for every item once `q` is 1. */
  const grow = (i: number, n: number) => clamp01(q * 1.6 - (i / Math.max(n, 1)) * .6);
  const compact = H < 1400;
  const inner = W - 2 * MARGIN;
  const bare = options.background !== "theme" && !(options.background === "transparent" && ctx.opaque);
  const body: string[] = [];
  let order = 0;
  const reveal = (at: number) => { body.push(enter(progress, order++, body.splice(at).join(""))); };
  let y = TOP;
  const band = show.brand ? 140 : 80;

  // Header.
  {
    const at = body.length;
    const head = fitText(`${model.header} IN RUNNING`, FONT_NUMBER, 34, inner, measure, .6);
    const date = fitText(model.dateLabel, FONT_LABEL, 42, inner, measure, .6);
    body.push(tag("header",
      textElement({ x: MARGIN, y: y + 34, text: head.text, size: head.size, fill: theme.accent, weight: 700, italic: true })
      + textElement({ x: MARGIN, y: y + 92, text: date.text, size: date.size, fill: theme.muted, weight: 500 })));
    reveal(at);
    y += 92 + (compact ? 44 : 84);
  }

  // Distance.
  if (show.distance) {
    const at = body.length;
    const big = kit.bigSize;
    const unitW = measure("กม.", { ...FONT_LABEL, size: 56 });
    const final = km(model.distanceMeters);
    const fitted = fitNumber(final, FONT_NUMBER, big, inner - unitW - 24, measure);
    const counted = countFit(final, countK, FONT_NUMBER, fitted.size, measure);
    const base = y + big * .78;
    body.push(tag("distance",
      textElement({ x: MARGIN - 6, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true })
      + textElement({ x: W - MARGIN, y: base, text: "กม.", size: 56, fill: theme.muted, weight: 500, anchor: "end" })));
    reveal(at);
    y = base + (compact ? 40 : 70);
  }

  // Stats, two columns.
  const stats = statsOf(model, show);
  if (stats.length > 0) {
    const cols = Math.min(stats.length, 2);
    const cw = inner / cols;
    for (const [i, stat] of stats.entries()) {
      const at = body.length;
      const cx = MARGIN + (i % cols) * cw;
      const cy = y + Math.floor(i / cols) * 130;
      const unitW = stat.unit ? measure(stat.unit, { ...FONT_LABEL, size: 34 }) + 10 : 0;
      const fitted = fitNumber(stat.value, FONT_NUMBER, 58, cw - 24 - unitW, measure);
      const counted = stat.counts ? countFit(stat.value, countK, FONT_NUMBER, fitted.size, measure) : fitted;
      const label = fitText(stat.label, FONT_LABEL, 32, cw - 24, measure, .6);
      let markup = textElement({ x: cx, y: cy + 40, text: label.text, size: label.size, fill: theme.muted, weight: 500 })
        + textElement({ x: cx, y: cy + 100, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true });
      if (stat.unit) markup += textElement({ x: cx + measure(stat.value, { ...FONT_NUMBER, size: fitted.size }) + 10, y: cy + 100, text: stat.unit, size: 34, fill: theme.accent, weight: 500 });
      body.push(tag(stat.stat, markup));
      reveal(at);
    }
    y += Math.ceil(stats.length / cols) * 130 + (compact ? 10 : 40);
  }

  // Bar chart.
  if (show.chart && model.buckets.length > 0) {
    const at = body.length;
    const ch = compact ? 170 : 260;
    const n = model.buckets.length;
    const gap = n > 14 ? 6 : 16;
    const bw = (inner - gap * (n - 1)) / n;
    const max = Math.max(...model.buckets.map((b) => b.distanceMeters), 1);
    let markup = "";
    for (const [i, bucket] of model.buckets.entries()) {
      const x = MARGIN + i * (bw + gap);
      const has = bucket.distanceMeters > 0;
      const h = Math.max(has ? 8 : 3, (bucket.distanceMeters / max) * ch * grow(i, n));
      markup += `<rect x="${f(x)}" y="${f(y + ch - h)}" width="${f(bw)}" height="${f(h)}" rx="${f(Math.min(kit.barRadius(bw), h / 2))}" fill="${has ? theme.accent : theme.muted}" fill-opacity="${has ? 1 : .3}"/>`;
      if (bucket.weekday) markup += textElement({ x: x + bw / 2, y: y + ch + 40, text: bucket.weekday, size: 28, fill: theme.muted, weight: 500, anchor: "middle" });
    }
    if (model.bucketKind === "week") markup += textElement({ x: W - MARGIN, y: y + ch + 40, text: "รายสัปดาห์", size: 26, fill: theme.muted, weight: 500, anchor: "end" });
    body.push(tag("chart", markup));
    reveal(at);
    y += ch + (compact ? 60 : 90);
  }

  // Run Types: stacked bar and legend.
  if (show.runTypes && model.runTypes.length > 0) {
    const at = body.length;
    const types = model.runTypes;
    const total = types.reduce((sum, t) => sum + t.distanceMeters, 0);
    const share = (t: (typeof types)[number]) => total > 0 ? t.distanceMeters / total : 1 / types.length;
    const colour = (t: (typeof types)[number]) => escapeXml(runTypeTones(t.color)[theme.tone].layer);
    let markup = "";
    let x = MARGIN;
    for (const [i, type] of types.entries()) {
      const full = share(type) * inner;
      const w = Math.max(0, full - (types.length > 1 ? 4 : 0)) * grow(i, types.length);
      markup += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="26" rx="${f(Math.min(13, kit.barRadius(w)))}" fill="${colour(type)}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`;
      x += full;
    }
    const legendTop = y + 70;
    const colW = inner / 2;
    const shown = types.slice(0, MAX_LEGEND);
    for (const [i, type] of shown.entries()) {
      const cx = MARGIN + (i % 2) * colW;
      const cy = legendTop + Math.floor(i / 2) * 50;
      const label = fitText(`${type.name} · ${km(type.distanceMeters)} กม. · ${type.count}`, FONT_LABEL, 30, colW - 56, measure, .6);
      markup += `<circle cx="${f(cx + 10)}" cy="${f(cy - 10)}" r="10" fill="${colour(type)}"${type.color === null ? ' fill-opacity=".6"' : ""}/>`
        + textElement({ x: cx + 32, y: cy, text: label.text, size: label.size, fill: theme.ink, weight: 500 });
    }
    body.push(tag("runTypes", markup));
    reveal(at);
    y = legendTop + Math.ceil(shown.length / 2) * 50 + 30;
  }

  // Route Shape: only routes whose Map Context image is ready are drawn.
  if (show.routes) {
    const at = body.length;
    const block = routesMarkup({ routes: model.separateRoutes, overlay: model.overlay, layout: options.routeLayout, maps, theme, kit, x: MARGIN, y, inner, maxHeight: H - band - y - 50, grow });
    if (block.height > 0) {
      body.push(tag("routes", block.markup + attribution(theme, W - MARGIN, y + block.height)));
      reveal(at);
      y += block.height + 50;
    }
  }

  // Fit: content taller than the frame minus the Brand Mark band scales uniformly, top-anchored, horizontally centred.
  const natural = y - TOP;
  const fit = Math.min(1, (H - band - TOP) / natural);
  const bottom = TOP + natural * fit;
  const fitted = fit < 1
    ? `<g data-summary-content="" data-fit="${fit.toFixed(4)}" data-bottom="${f(bottom)}" transform="translate(${f(W / 2 * (1 - fit))} ${f(TOP * (1 - fit))}) scale(${fit.toFixed(4)})">${body.join("")}</g>`
    : `<g data-summary-content="" data-fit="1" data-bottom="${f(bottom)}">${body.join("")}</g>`;

  let brand = "";
  if (show.brand) {
    const text = fitText(BRAND_MARK, FONT_LABEL, 28, inner, measure, .7);
    brand = enter(progress, order, tag("brand", textElement({ x: W / 2, y: H - 76, text: text.text, size: text.size, fill: theme.muted, weight: 500, anchor: "middle" })));
  }

  const shadow = options.background === "photo"
    ? '<filter id="summary-text-shadow" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="3" stdDeviation="8" flood-color="#000" flood-opacity=".55"/></filter>'
    : "";
  const foreground = fitted + brand;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs><style>${ctx.fontFaceCss ?? ""}</style>${shadow}</defs>`
    + kit.backdrop(theme, W, H, bare)
    + (shadow ? `<g filter="url(#summary-text-shadow)">${foreground}</g>` : foreground)
    + "</svg>";
}
