import { escapeXml, svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { drawSplits } from "./parts/splits";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareStyle } from "./index";

const MARGIN = 72;
const WREATH = 1.3; // outer wreath radius in coin radii
const PANEL_RX = 30;

// Stacked layouts (story/portrait): medal on top, title, stat plaque, splits plaque. Square goes side by side.
const PROFILE: Record<ShareSize, { top: number; bottom: number; rib: number; title: number; titleH: number; stat: number; splitsScale: number; gapMin: number; gapMax: number; route: number }> = {
  story: { top: 120, bottom: 120, rib: .5, title: 88, titleH: 120, stat: 190, splitsScale: 1, gapMin: 40, gapMax: 80, route: 170 },
  portrait: { top: 64, bottom: 96, rib: .32, title: 70, titleH: 92, stat: 150, splitsScale: .85, gapMin: 24, gapMax: 56, route: 160 },
  square: { top: 56, bottom: 90, rib: .4, title: 58, titleH: 0, stat: 0, splitsScale: .78, gapMin: 20, gapMax: 40, route: 150 },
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

/** The distance metric the coin itself spells out; every other chosen metric goes on the plaque. */
function coinDistance(model: ShareCardModel): ShareCardModel["hero"][number] | undefined {
  return [...model.hero, ...model.secondary].find((view) => view.metric === "distance" && view.value !== "—");
}

/** "10K" for 10.42 km, "HALF"/"FULL" at race distances, "<1K" style below a kilometre. */
export function shorthand(view: { value: string; unit: string } | undefined): string {
  const km = view && view.unit === "km" ? Number(view.value) : NaN;
  if (!Number.isFinite(km) || km <= 0) return "RUN";
  if (Math.abs(km - 21.1) <= .3) return "HALF";
  if (Math.abs(km - 42.2) <= .5) return "FULL";
  return km < 1 ? `${f(km)}K` : `${Math.round(km)}K`;
}

/** One leaf pointing along `angle` from (x, y). */
function leaf(x: number, y: number, angle: number, length: number): string {
  const ux = Math.cos(angle), uy = Math.sin(angle), w = length * .36;
  const q = (t: number, side: number) => `${f(x + ux * length * t - uy * w * side)} ${f(y + uy * length * t + ux * w * side)}`;
  return `M${f(x)} ${f(y)}Q${q(.5, 1)} ${q(1, 0)}Q${q(.5, -1)} ${f(x)} ${f(y)}Z`;
}

const star = (cx: number, cy: number, r: number) =>
  `M${Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * .42 : r; return `${f(cx + Math.cos(a) * rr)} ${f(cy + Math.sin(a) * rr)}`; }).join("L")}Z`;

interface Ink { onAccent: string; ribbonEdge: string }

/** Ribbon, wreath and coin. Ribbon top sits at `cy - (WREATH + rib) * R`. */
function medalGraphic(model: ShareCardModel, measure: TextMeasure, cx: number, cy: number, R: number, rib: number, ink: Ink, drawn = 1): string {
  const { theme } = model;
  const { onAccent } = ink;
  const parts: string[] = [];
  const stripe = (id: string, a: string, b: string, x2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  const rb = .88 * R, rt = .8 * R;
  parts.push(`<defs>${stripe("md-coin", mix(theme.accent, "#ffffff", .22), theme.accent2)}${stripe("md-face", theme.accent2, mix(theme.accent, "#ffffff", .1))}<path id="md-arc-b" d="M${f(cx - rb)} ${f(cy)}A${f(rb)} ${f(rb)} 0 0 0 ${f(cx + rb)} ${f(cy)}"/><path id="md-arc-t" d="M${f(cx - rt)} ${f(cy)}A${f(rt)} ${f(rt)} 0 0 1 ${f(cx + rt)} ${f(cy)}"/></defs>`);

  // Ribbon: two crossed straps with swallow-tail ends.
  const ty = cy - (WREATH + rib) * R, by = cy - .7 * R, notch = .13 * R;
  const strap = (x0: number, x1: number, b0: number, b1: number, fill: string, hint: number) => {
    const mid = (x0 + x1) / 2, bm = (b0 + b1) / 2;
    return `<path d="M${f(x0)} ${f(ty)}L${f(mid)} ${f(ty + notch)}L${f(x1)} ${f(ty)}L${f(b1)} ${f(by)}L${f(b0)} ${f(by)}Z" fill="${fill}" stroke="${ink.ribbonEdge}" stroke-opacity=".55" stroke-width="${f(R * .012)}" stroke-linejoin="round"/>`
      + `<path d="M${f(mid)} ${f(ty + notch * 2.2)}L${f(bm)} ${f(by)}" stroke="${onAccent}" stroke-opacity="${hint}" stroke-width="${f(R * .035)}" stroke-linecap="round"/>`;
  };
  parts.push(strap(cx - .95 * R, cx - .45 * R, cx - .3 * R, cx + .2 * R, theme.accent, .35));
  parts.push(strap(cx + .45 * R, cx + .95 * R, cx - .2 * R, cx + .3 * R, mix(theme.accent2, theme.accent, .25), .35));

  // Wreath: two mirrored branches climbing from the bottom, a leaf pair per step.
  const stemR = 1.15 * R, count = 11, from = 174, to = 28;
  let outer = "", inner = "";
  for (let i = 0; i < count; i += 1) {
    const theta = ((from - ((from - to) * i) / (count - 1)) * Math.PI) / 180;
    const px = Math.sin(theta) * stemR, py = -Math.cos(theta) * stemR;
    const tx = -Math.cos(theta), ty2 = -Math.sin(theta), nx = Math.sin(theta), ny = -Math.cos(theta);
    const length = .23 * R * (1 - .3 * (i / (count - 1)));
    for (const side of [1, -1]) {
      const a = (40 * Math.PI) / 180;
      const dx = tx * Math.cos(a) + nx * side * Math.sin(a), dy = ty2 * Math.cos(a) + ny * side * Math.sin(a);
      const angle = Math.atan2(dy, dx);
      const right = leaf(cx + px, cy + py, angle, length);
      const left = leaf(cx - px, cy + py, Math.PI - angle, length);
      if (side === 1) outer += right + left; else inner += right + left;
    }
  }
  const stem = (sx: 1 | -1) => {
    const [a, b] = [(from + 2) * Math.PI / 180, (to - 2) * Math.PI / 180];
    return `<path d="M${f(cx + sx * Math.sin(a) * stemR)} ${f(cy - Math.cos(a) * stemR)}A${f(stemR)} ${f(stemR)} 0 0 ${sx === 1 ? 0 : 1} ${f(cx + sx * Math.sin(b) * stemR)} ${f(cy - Math.cos(b) * stemR)}" fill="none" stroke="${theme.accent}" stroke-width="${f(R * .022)}" stroke-linecap="round"/>`;
  };
  parts.push(stem(1), stem(-1));
  parts.push(`<path d="${inner}" fill="${theme.accent2}"/><path d="${outer}" fill="${theme.accent}"/>`);

  // Coin: milled edge, rim ring, lettered band, inner face.
  parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R)}" fill="url(#md-coin)" stroke="${ink.ribbonEdge}" stroke-opacity=".6" stroke-width="${f(R * .014)}"/>`);
  parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R * .972)}" fill="none" stroke="${onAccent}" stroke-opacity=".4" stroke-width="${f(R * .03)}" stroke-dasharray="${f(R * .02)} ${f(R * .035)}"/>`);
  parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R * .935)}" fill="none" stroke="${onAccent}" stroke-opacity=".55" stroke-width="${f(R * .012)}"/>`);
  parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R * .74)}" fill="url(#md-face)" stroke="${onAccent}" stroke-opacity=".6" stroke-width="${f(R * .014)}"/>`);
  parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R * .69)}" fill="none" stroke="${onAccent}" stroke-opacity=".28" stroke-width="${f(R * .01)}"/>`);
  for (const sx of [-1, 1]) parts.push(`<path d="${star(cx + sx * R * .84, cy, R * .055)}" fill="${onAccent}" fill-opacity=".85"/>`);

  // `shown` is what is drawn (a counted value); the fit is computed from the final `text` so nothing resizes.
  const arcText = (id: string, text: string, size: number, maxW: number, baseline: number, shown = text) => {
    const fit = fitText(text, { weight: 700, italic: true }, size, maxW, measure, .6);
    return `<text font-family="Kanit, sans-serif" font-size="${f(fit.size)}" font-weight="700" font-style="italic" text-anchor="middle" fill="${onAccent}"><textPath href="#${id}" startOffset="50%">${escapeXml(fit.text === text ? shown : fit.text)}</textPath></text>`;
  };
  const distance = coinDistance(model);
  if (distance && distance.value !== "—") {
    const spelled = (value: string) => `${value} ${distance.unit}`.trim().toLocaleUpperCase("en-US");
    parts.push(arcText("md-arc-b", spelled(distance.value), R * .115, rb * 1.7, 0, spelled(countUp(distance.value, momentK(model, distance.metric, drawn)))));
  }
  if (model.date) parts.push(arcText("md-arc-t", model.date, R * .1, rt * 1.7, 0));

  // Centre: distance shorthand with its label.
  const short = fitNumber(shorthand(distance), { weight: 700, italic: true }, R * .66, R * 1.2, measure);
  parts.push(textElement({ x: cx - short.size * .02, y: cy + short.size * .24, text: short.text, size: short.size, fill: onAccent, weight: 700, italic: true, anchor: "middle" }));
  if (distance) {
    const label = fitText(distance.label, { weight: 500, italic: false }, R * .09, R * .9, measure, .6);
    parts.push(`<path d="M${f(cx - R * .22)} ${f(cy + R * .38)}H${f(cx + R * .22)}" stroke="${onAccent}" stroke-opacity=".55" stroke-width="${f(R * .012)}"/>`);
    parts.push(textElement({ x: cx, y: cy + R * .52, text: label.text, size: label.size, fill: onAccent, weight: 500, anchor: "middle" }));
  }
  return parts.join("");
}

/** Title in one line, or two balanced lines when one would shrink below 70%. */
function titleLines(title: string, size: number, maxWidth: number, measure: TextMeasure): { lines: { text: string; size: number }[] } {
  const font = { weight: 700 as const, italic: true };
  const upper = title.toLocaleUpperCase("en-US");
  const words = upper.split(/\s+/).filter(Boolean);
  if (measure(upper, { ...font, size }) <= maxWidth || words.length < 2) return { lines: [fitText(upper, font, size, maxWidth, measure, .6)] };
  let best = 1, bestWidth = Infinity;
  for (let at = 1; at < words.length; at += 1) {
    const width = Math.max(measure(words.slice(0, at).join(" "), { ...font, size }), measure(words.slice(at).join(" "), { ...font, size }));
    if (width < bestWidth) { best = at; bestWidth = width; }
  }
  return { lines: [words.slice(0, best).join(" "), words.slice(best).join(" ")].map((line) => fitText(line, font, size, maxWidth, measure, .5)) };
}

export const medal: ShareStyle = {
  id: "medal",
  name: "Medal",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const profile = PROFILE[model.size];
    const inner = width - 2 * MARGIN;
    const side = model.size === "square";
    const panelOpacity = backdrop === "theme" ? .55 : .68;
    const candidates = [theme.background, theme.ink, "#000000", "#ffffff"];
    const score = (c: string) => Math.min(contrast(c, theme.accent), contrast(c, theme.accent2));
    const onAccent = candidates.reduce((best, c) => (score(c) > score(best) + .01 ? c : best));
    const ink: Ink = { onAccent, ribbonEdge: mix(theme.accent, "#000000", .45) };
    const onCoin = coinDistance(model);
    const stats = [...model.hero, ...model.secondary].filter((view) => view !== onCoin);
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const bottom = model.brandMark ? profile.bottom : profile.bottom - 44;
    const top = profile.top;
    const avail = height - top - bottom;
    const parts: string[] = [];
    // Share Video: blocks rise in one after another, then the route draws, numbers count and splits are reached.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const seal = (order: number, from: number) => { parts.push(enter(progress, order, parts.splice(from).join(""))); };
    const panel = (x: number, y: number, w: number, h: number) => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${PANEL_RX}" fill="${theme.surface}" fill-opacity="${panelOpacity}"/>`;
    const withUnit = (view: ShareCardModel["hero"][number], valueSize: number, maxW: number, left: number, baseline: number, anchorEnd = 0) => {
      const showUnit = view.unit !== "" && view.value !== "—";
      const unitSize = valueSize * .38;
      const unitW = showUnit ? measure(view.unit, { weight: 500, italic: false, size: unitSize }) + 8 : 0;
      const value = fitNumber(view.value, { weight: 700, italic: true }, valueSize, maxW - unitW, measure);
      const valueW = measure(value.text, { weight: 700, italic: true, size: value.size });
      const x = anchorEnd ? anchorEnd - valueW - unitW : left - (valueW + unitW) / 2;
      const counted = countFit(value.text, momentK(model, view.metric, drawn), { weight: 700, italic: true }, value.size, measure);
      let out = textElement({ x, y: baseline, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true });
      if (showUnit) out += textElement({ x: x + valueW + 8, y: baseline, text: view.unit, size: unitSize, fill: theme.muted, weight: 500 });
      return out;
    };

    if (!side) {
      const titleBlock = titleLines(model.title, profile.title, inner, measure);
      const titleH = profile.titleH * (titleBlock.lines.length > 1 ? 1.75 : 1);
      const statH = stats.length > 0 ? profile.stat : 0;
      const splitsH = splits ? 150 * profile.splitsScale + 56 : 0;
      const plaqueH = statH + splitsH;
      const rows = 1 + (plaqueH > 0 ? 1 : 0);
      const fixed = titleH + plaqueH;
      const R = Math.min(inner / (2 * WREATH), (avail - fixed - rows * profile.gapMin) / (WREATH * 2 + profile.rib));
      const stack = (WREATH * 2 + profile.rib) * R;
      const gap = Math.min(profile.gapMax, (avail - fixed - stack) / rows);
      const used = fixed + stack + gap * rows;
      let y = top + Math.max(0, (avail - used) / 2);
      const cx = width / 2, cy = y + (WREATH + profile.rib) * R;
      const medalAt = parts.length;
      parts.push(medalGraphic(model, measure, cx, cy, R, profile.rib, ink, drawn));
      seal(0, medalAt);

      if (model.route && model.route.length > 0) {
        const free = width - MARGIN - (cx + .95 * R) - 12;
        const b = Math.min(profile.route, free);
        if (b >= 90) {
          const x0 = width - MARGIN - b;
          const routeAt = parts.length;
          parts.push(panel(x0, y, b, b));
          parts.push(routeMap(model.route, { x: x0, y, width: b, height: b }, b * .045, mapLayer(model)));
          parts.push(routeElements(model.route, mapRouteBox({ x: x0, y, width: b, height: b }, mapLayer(model)), { line: theme.accent, start: theme.ink, end: theme.accent2 }, b * .045, drawn));
          seal(1, routeAt);
        }
      }
      y += stack + gap;

      const titleAt = parts.length;
      titleBlock.lines.forEach((line, index) => {
        parts.push(textElement({ x: cx, y: y + profile.titleH * .72 + index * profile.titleH * .8, text: line.text, size: line.size, fill: theme.ink, weight: 700, italic: true, anchor: "middle" }));
      });
      seal(2, titleAt);
      y += titleH + gap;

      if (plaqueH > 0) {
        const plaqueAt = parts.length;
        parts.push(panel(MARGIN, y, inner, plaqueH));
        const pad = 36;
        if (stats.length > 0) {
          const col = (inner - 2 * pad) / stats.length;
          const valueSize = Math.min(statH * .36, col * .36, 100);
          const labelSize = Math.min(statH * .14, 32);
          for (const [i, view] of stats.entries()) {
            const mid = MARGIN + pad + col * (i + .5);
            if (i > 0) parts.push(`<path d="M${f(MARGIN + pad + col * i)} ${f(y + statH * .2)}V${f(y + statH * .78)}" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`);
            const label = fitText(view.label, { weight: 500, italic: false }, labelSize, col - 40, measure, .6);
            parts.push(textElement({ x: mid, y: y + statH * .36, text: label.text, size: label.size, fill: theme.muted, weight: 500, anchor: "middle" }));
            parts.push(withUnit(view, valueSize, col - 40, mid, y + statH * .76));
          }
        }
        if (splits) {
          if (stats.length > 0) parts.push(`<path d="M${MARGIN + pad} ${f(y + statH)}H${MARGIN + inner - pad}" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`);
          parts.push(drawSplits(splits, { x: MARGIN + pad, y: y + statH + 28, width: inner - 2 * pad }, theme, measure, profile.splitsScale, drawn));
        }
        seal(3, plaqueAt);
      }
    } else {
      // Square: medal left, title / route / stat rows right, splits plaque across the bottom.
      const splitsH = splits ? 150 * profile.splitsScale + 56 : 0;
      const bandH = avail - (splitsH ? splitsH + profile.gapMin : 0);
      const leftW = 500, colX = MARGIN + leftW + 36, colW = width - MARGIN - colX;
      const R = Math.min(leftW / (2 * WREATH), bandH / (WREATH * 2 + profile.rib));
      const cx = MARGIN + leftW / 2, cy = top + (bandH - (WREATH * 2 + profile.rib) * R) / 2 + (WREATH + profile.rib) * R;
      const medalAt = parts.length;
      parts.push(medalGraphic(model, measure, cx, cy, R, profile.rib, ink, drawn));
      seal(0, medalAt);

      const title = titleLines(model.title, profile.title, colW, measure);
      const titleH = title.lines.length * profile.title * .95 + 10;
      const routeH = model.route && model.route.length > 0 ? 150 : 0;
      const rowH = Math.min(104, (bandH - titleH - routeH - 60) / Math.max(1, stats.length));
      const content = titleH + routeH + stats.length * rowH;
      const g = Math.min(40, (bandH - content) / ((routeH ? 1 : 0) + (stats.length ? 1 : 0) + 1));
      let y = top + (bandH - content - g * ((routeH ? 1 : 0) + (stats.length ? 1 : 0))) / 2;
      if (routeH && model.route) {
        const routeAt = parts.length;
        parts.push(panel(colX, y, colW, routeH));
        parts.push(routeMap(model.route, { x: colX, y, width: colW, height: routeH }, 7, mapLayer(model)));
        parts.push(routeElements(model.route, mapRouteBox({ x: colX, y, width: colW, height: routeH }, mapLayer(model)), { line: theme.accent, start: theme.ink, end: theme.accent2 }, 7, drawn));
        seal(1, routeAt);
        y += routeH + g;
      }
      const titleAt = parts.length;
      title.lines.forEach((line, index) => {
        parts.push(textElement({ x: colX, y: y + profile.title * .78 + index * profile.title * .95, text: line.text, size: line.size, fill: theme.ink, weight: 700, italic: true }));
      });
      seal(2, titleAt);
      y += titleH + g;
      const rowsAt = parts.length;
      for (const [i, view] of stats.entries()) {
        const ry = y + i * rowH;
        parts.push(`<path d="M${colX} ${f(ry)}H${colX + colW}" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`);
        const label = fitText(view.label, { weight: 500, italic: false }, rowH * .27, colW * .45, measure, .6);
        parts.push(textElement({ x: colX, y: ry + rowH * .62, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
        parts.push(withUnit(view, rowH * .5, colW - 150, 0, ry + rowH * .7, colX + colW));
      }
      seal(3, rowsAt);
      if (splits) {
        const sy = top + bandH + profile.gapMin;
        const splitsAt = parts.length;
        parts.push(panel(MARGIN, sy, inner, splitsH));
        parts.push(drawSplits(splits, { x: MARGIN + 36, y: sy + 28, width: inner - 72 }, theme, measure, profile.splitsScale, drawn));
        seal(4, splitsAt);
      }
    }

    if (model.brandMark) {
      const brand = fitText(model.brandMark, { weight: 500, italic: false }, 30, inner, measure, .7);
      parts.push(enter(progress, 4, textElement({ x: width / 2, y: height - bottom + 62, text: brand.text, size: brand.size, fill: theme.muted, weight: 500, anchor: "middle" })));
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
