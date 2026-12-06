import { svgDocument, textElement, type TextSpec } from "../draw";
import type { ShareCardModel } from "../model";
import type { MetricView } from "../metrics";
import { fitNumber, fitText } from "../text";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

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
/** Best-reading ink on `fill`: a theme colour when legible, else black/white. */
function onColor(fill: string, ...candidates: string[]): string {
  const ranked = [...candidates, "#0b0b0b", "#ffffff"].sort((a, b) => contrast(fill, b) - contrast(fill, a));
  return ranked.find((c) => contrast(fill, c) >= 4.5) ?? ranked[0]!;
}

const tx = (spec: TextSpec, extra = "") => textElement(spec).replace("<text ", `<text ${extra} `);
const has = (m: MetricView | undefined): m is MetricView => m !== undefined && m.value !== "—";

/** Per-canvas natural sizes; story is 1080x1920, portrait 1080x1350, square 1080x1080. */
const PROFILE = {
  story: { mast: 250, big: 440, pill: 72 },
  portrait: { mast: 215, big: 340, pill: 64 },
  square: { mast: 165, big: 280, pill: 54 },
};

/** Up to `max` items, evenly spread, always keeping the last. */
function sample<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  if (max <= 1) return [items[items.length - 1]!];
  return Array.from({ length: max }, (_, i) => items[Math.round((i * (items.length - 1)) / (max - 1))]!);
}

/** A 16-point burst, the corner flash of a magazine cover. */
function burst(cx: number, cy: number, r: number, fill: string): string {
  const pts: string[] = [];
  for (let i = 0; i < 32; i += 1) {
    const a = (i * Math.PI) / 16 - Math.PI / 2, rad = i % 2 === 0 ? r : r * .9;
    pts.push(`${f(cx + Math.cos(a) * rad)},${f(cy + Math.sin(a) * rad)}`);
  }
  return `<polygon points="${pts.join(" ")}" fill="${fill}"/>`;
}

function render(model: ShareCardModel, ctx: Parameters<ShareStyle["render"]>[1]): string {
  const { measure, fontFaceCss } = ctx;
  const { width: W, height: H, theme, backdrop } = model;
  const size = H >= 1900 ? "story" : H >= 1300 ? "portrait" : "square";
  const P = PROFILE[size];
  const u = W / 1080;
  const m = size === "square" ? 56 : 64;
  const solid = backdrop === "theme";
  const ink = theme.ink, muted = theme.muted;
  const parts: string[] = [];
  const defs: string[] = [];
  // Share Video: blocks rise in during the intro, then the route draws at the run's real pace while numbers count and splits appear.
  const progress = ctx.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const kOf = (view: MetricView) => momentK(model, view.metric, drawn);
  const count = (view: MetricView, final: string, size: number) => countFit(final, kOf(view), { weight: 700, italic: true }, size, measure);
  let from = 0;
  const seal = (order: number) => { parts.push(enter(progress, order, parts.splice(from).join(""))); from = parts.length; };

  // Masthead.
  const mastText = fitText(model.title.toUpperCase(), { weight: 700, italic: true }, P.mast, W - 2 * m, measure, .3);
  const mastBase = m + mastText.size * .8;
  const ruleY = mastBase + mastText.size * .1 + 18;
  const issueSize = 28 * u;
  const headBottom = ruleY + issueSize + 40;

  // Cover story block, pinned to the bottom.
  const [main, time] = model.hero;
  const kicker = main ? `${main.value}${has(main) && main.unit ? ` ${main.unit.toUpperCase()}` : ""}${has(time) ? ` IN ${time.value}` : ""}` : "";
  const pillTop = H - m - P.pill;
  const pillSize = P.pill * .5;
  const pillText = fitText(kicker, { weight: 700, italic: true }, pillSize, W - 2 * m - 56, measure, .6);
  const pillW = measure(pillText.text, { weight: 700, italic: true, size: pillText.size }) + 56;
  const big = main ? fitNumber(main.value, { weight: 700, italic: true }, P.big, W - 2 * m, measure) : null;
  const bigBase = pillTop - (size === "square" ? 18 : 30);
  const bigTop = big ? bigBase - big.size * .74 : pillTop;

  // Side columns between masthead and cover story.
  const y0 = headBottom + (size === "square" ? 24 : 36);
  const y1 = bigTop - (size === "square" ? 22 : 36);
  const zoneH = Math.max(0, y1 - y0);
  const cw = (W - 2 * m) * .31;
  const pad = 22;

  // Backdrop dressing.
  if (solid) {
    defs.push(`<radialGradient id="cv-glow" cx="${W / 2}" cy="${f((y0 + y1) / 2)}" r="${f(W * .75)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${theme.accent}" stop-opacity=".34"/><stop offset=".55" stop-color="${theme.accent}" stop-opacity=".1"/><stop offset="1" stop-color="${theme.accent}" stop-opacity="0"/></radialGradient>`);
    parts.push(`<rect width="${W}" height="${H}" fill="url(#cv-glow)"/>`);
  } else {
    defs.push(`<linearGradient id="cv-top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.surface}" stop-opacity=".82"/><stop offset="1" stop-color="${theme.surface}" stop-opacity="0"/></linearGradient>`);
    defs.push(`<linearGradient id="cv-bot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.surface}" stop-opacity="0"/><stop offset="1" stop-color="${theme.surface}" stop-opacity=".85"/></linearGradient>`);
    parts.push(`<rect width="${W}" height="${f(headBottom + 40)}" fill="url(#cv-top)"/>`);
    parts.push(`<rect y="${f(bigTop - 60)}" width="${W}" height="${f(H - bigTop + 60)}" fill="url(#cv-bot)"/>`);
  }
  from = parts.length;

  parts.push(tx({ x: m, y: mastBase, text: mastText.text, size: mastText.size, fill: ink, weight: 700, italic: true }));
  parts.push(`<rect x="${m}" y="${f(ruleY)}" width="${W - 2 * m}" height="${f(4 * u)}" fill="${theme.accent}"/>`);
  const issueY = ruleY + 4 * u + issueSize + 8;
  const issue = model.date ? `ISSUE ${model.date}` : "";
  const brand = model.brandMark ? model.brandMark.toUpperCase() : "";
  const brandFit = fitText(brand, { weight: 500, italic: false }, issueSize, (W - 2 * m) * .5, measure, .6);
  if (issue) parts.push(tx({ x: m, y: issueY, text: issue, size: issueSize, fill: ink, weight: 500 }, 'letter-spacing="3"'));
  if (brand) parts.push(tx({ x: W - m, y: issueY, text: brandFit.text, size: brandFit.size, fill: muted, weight: 500, anchor: "end" }, 'letter-spacing="3"'));
  seal(0);

  const panel = (x: number, top: number, h: number) =>
    solid || h <= 0 ? "" : `<rect x="${f(x - pad)}" y="${f(top - 16)}" width="${f(cw + 2 * pad)}" height="${f(h + 32)}" rx="28" fill="${theme.surface}" fill-opacity=".72"/>`;

  // Left: route inset on top, cover lines (non-pace secondaries) at the bottom.
  const flashMetric = model.secondary.find((s) => s.metric === "pace" && has(s));
  const lines = model.secondary.filter((s) => s !== flashMetric);
  const hasRoute = model.route !== null && model.route.length > 0;
  if (zoneH > 0) {
    const lx = m;
    const rowCap = 170 * u;
    const routeH = hasRoute ? Math.min(cw * .95, zoneH * (lines.length ? .4 : .7)) : 0;
    const rowH = lines.length ? Math.min(rowCap, (zoneH - routeH - (routeH ? 18 : 0)) / lines.length) : 0;
    const rowsH = rowH * lines.length;
    parts.push(panel(lx, y0, routeH), panel(lx, y1 - rowsH, rowsH));
    if (routeH > 0) {
      const box = { x: lx, y: y0, width: cw, height: routeH }, sw = Math.max(6, routeH * .045);
      parts.push(routeMap(model.route!, box, sw, mapLayer(model)));
      parts.push(routeElements(model.route!, mapRouteBox(box, mapLayer(model)), { line: ink, start: muted, end: theme.accent, rim: solid ? theme.background : theme.surface }, sw, drawn));
    }
    const rowsTop = y1 - rowsH;
    for (const [i, s] of lines.entries()) {
      const top = rowsTop + i * rowH;
      const bx = lx, tx0 = lx + 20;
      const vs = Math.min(rowH * .5, 86 * u);
      const ls = Math.max(18, vs * .36);
      const contentH = ls + 12 + vs * .75, off = (rowH - contentH) / 2;

      const unitSize = vs * .42;
      const unit = has(s) ? s.unit : "";
      const unitW = unit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + 10 : 0;
      const val = fitNumber(s.value, { weight: 700, italic: true }, vs, cw - 20 - unitW, measure);
      parts.push(`<rect x="${bx}" y="${f(top + off)}" width="${f(6 * u)}" height="${f(contentH)}" fill="${theme.accent}"/>`);
      parts.push(tx({ x: tx0, y: top + off + ls * .85, text: s.label.toUpperCase(), size: ls, fill: muted, weight: 500 }, 'letter-spacing="2"'));
      const base = top + off + contentH;
      const live = count(s, val.text, val.size);
      parts.push(textElement({ x: tx0, y: base, text: live.text, size: live.size, fill: ink, weight: 700, italic: true }));
      if (unit) parts.push(textElement({ x: tx0 + measure(val.text, { weight: 700, italic: true, size: val.size }) + 10, y: base, text: unit, size: unitSize, fill: muted, weight: 500 }));
    }
  }
  seal(2);

  // Right: splits teaser on top, corner flash at the bottom.
  if (zoneH > 0) {
    const rx = W - m;
    const flashR = flashMetric ? Math.min(150 * u, zoneH * .27, cw * .5) : 0;
    const flashGap = flashR ? 20 : 0;
    const splitsH = zoneH - 2 * flashR - flashGap;
    const hdr = 40 * u;
    const rowMin = 38 * u;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const fits = splits ? Math.floor((splitsH - hdr) / rowMin) : 0;
    const shownCount = splits && fits >= 1 ? Math.min(fits, splits.length) : 0;
    const shownRowH = shownCount ? Math.min(92 * u, (splitsH - hdr) / shownCount) : 0;
    parts.push(panel(rx - cw, y0, shownCount ? hdr + shownCount * shownRowH : 0));
    if (splits && fits >= 1) {
      const shown = sample(splits, fits);
      const rowH = Math.min(92 * u, (splitsH - hdr) / shown.length);
      const sz = Math.min(rowH * .64, 44 * u);
      const labelSize = fitText(shown.reduce((a, b) => (b.label.length > a.length ? b.label : a), ""), { weight: 500, italic: false }, sz * .8, cw * .44, measure, .5).size;
      parts.push(tx({ x: rx, y: y0 + hdr * .7, text: "SPLITS", size: Math.min(26 * u, hdr * .7), fill: muted, weight: 500, anchor: "end" }, 'letter-spacing="4"'));
      for (const [i, s] of shown.entries()) {
        // A row fades in once the line passes its km mark.
        const reveal = splitShown(splits, drawn, splits.indexOf(s));
        if (!(reveal > 0)) continue;
        const top = y0 + hdr + i * rowH;
        const last = i === shown.length - 1;
        const time = fitNumber(s.time, { weight: 700, italic: true }, sz, cw * .54, measure);
        const base = top + rowH * .5 + sz * .36;
        const row = `<rect x="${f(rx - cw)}" y="${f(top)}" width="${f(cw)}" height="${f(2 * u)}" fill="${muted}" fill-opacity=".5"/>`
          + textElement({ x: rx - cw, y: base, text: s.label, size: labelSize, fill: last ? ink : muted, weight: 500 })
          + textElement({ x: rx, y: base, text: time.text, size: time.size, fill: ink, weight: 700, italic: true, anchor: "end" });
        parts.push(fade(reveal, row));
      }
    }
    if (flashMetric && flashR > 0) {
      const cx = rx - flashR, cy = y1 - flashR;
      const flashInk = onColor(theme.accent, theme.background, theme.ink, theme.surface);
      parts.push(burst(cx, cy, flashR, theme.accent));
      const inner = flashR * 1.35;
      const val = fitNumber(flashMetric.value, { weight: 700, italic: true }, flashR * .62, inner, measure);
      parts.push(tx({ x: cx, y: cy - val.size * .52, text: flashMetric.label.toUpperCase(), size: Math.max(14, flashR * .15), fill: flashInk, weight: 500, anchor: "middle" }, 'letter-spacing="2"'));
      const live = count(flashMetric, val.text, val.size);
      parts.push(textElement({ x: cx, y: cy + val.size * .32, text: live.text, size: live.size, fill: flashInk, weight: 700, italic: true, anchor: "middle" }));
      if (flashMetric.unit) parts.push(textElement({ x: cx, y: cy + val.size * .32 + flashR * .26, text: flashMetric.unit, size: Math.max(14, flashR * .19), fill: flashInk, weight: 500, anchor: "middle" }));
    }
  }
  seal(3);

  // Cover story.
  if (big) {
    const liveBig = count(main!, big.text, big.size);
    parts.push(textElement({ x: m - big.size * .03, y: bigBase, text: liveBig.text, size: liveBig.size, fill: ink, weight: 700, italic: true }));
  }
  seal(1);
  if (kicker) {
    const pillInk = onColor(theme.accent, theme.background, theme.ink, theme.surface);
    parts.push(`<rect x="${m}" y="${f(pillTop)}" width="${f(pillW)}" height="${P.pill}" rx="${P.pill / 2}" fill="${theme.accent}"/>`);
    const shownKicker = main ? `${countUp(main.value, kOf(main))}${has(main) && main.unit ? ` ${main.unit.toUpperCase()}` : ""}${has(time) ? ` IN ${countUp(time.value, kOf(time))}` : ""}` : "";
    parts.push(textElement({ x: m + 28, y: pillTop + P.pill / 2 + pillText.size * .36, text: q < 1 ? shownKicker : pillText.text, size: pillText.size, fill: pillInk, weight: 700, italic: true }));
  }
  seal(4);

  const body = (defs.length ? `<defs>${defs.join("")}</defs>` : "") + parts.join("");
  return svgDocument(model, { measure, fontFaceCss }, body);
}

export const cover: ShareStyle = { id: "cover", name: "Cover", render };
