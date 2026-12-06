import { svgDocument, textElement, type TextSpec } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareRenderContext } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

/** "Now playing" screen: art tile, scrubber with split notches, transport row, stats and a lyrics-style split card. */
const PROFILE: Record<ShareCardModel["size"], { margin: number; mx: number; pad: number; side: boolean }> = {
  story: { margin: 70, mx: 52, pad: 52, side: false },
  portrait: { margin: 40, mx: 44, pad: 44, side: true },
  square: { margin: 34, mx: 34, pad: 40, side: true },
};
const HDR = 56, SCRUB = 84, TRANS = 132, STRIP = 100, CARD_BASE = 76, ROW = 56, GAP = 26, MAX_ROWS = 7;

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
/** The candidate that reads best on every given ground. */
const pick = (grounds: string[], candidates: string[]) =>
  candidates.reduce((best, c) => Math.min(...grounds.map((g) => contrast(c, g))) > Math.min(...grounds.map((g) => contrast(best, g))) ? c : best);

const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

function render(model: ShareCardModel, share: ShareRenderContext): string {
  const { measure } = share;
  // Share Video: blocks rise in one after another, then the route draws, numbers count, the scrubber plays and splits appear.
  const progress = share.progress ?? 1;
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
  const rise = (order: number, markup: string) => enter(progress, order, markup, 40);
  const { theme, width, height, backdrop } = model;
  const P = PROFILE[model.size];
  const surface = theme.surface, ink = theme.ink;
  const dim = contrast(theme.muted, surface) >= 4 ? theme.muted : ink;
  const accentOn = contrast(theme.accent, surface) >= 3 ? theme.accent : ink;
  const artInk = pick([theme.accent, theme.accent2], [ink, theme.background, surface, "#fff", "#000"]);
  const btnInk = pick([theme.accent], [theme.background, surface, ink, "#fff", "#000"]);

  const T = (spec: TextSpec, ls = 0) => ls ? textElement(spec).replace("<text ", `<text letter-spacing="${ls}" `) : textElement(spec);
  const fitted = (text: string, weight: 500 | 700, size: number, maxWidth: number, ls = 0) =>
    fitText(text, { weight, italic: weight === 700 }, size, Math.max(40, maxWidth - ls * [...text].length), measure, .5);
  /** Value with a smaller unit after it, left-aligned; shrinks as one when too wide. */
  const valueUnit = (x: number, y: number, value: string, unit: string, size: number, maxWidth: number, fill: string, k = 1) => {
    const unitText = value === "—" ? "" : unit;
    const gap = unitText ? size * .14 : 0, uBase = size * .46;
    const uW = unitText ? measure(unitText, { weight: 500, italic: false, size: uBase }) + gap : 0;
    const fit = fitNumber(value, { weight: 700, italic: true }, size, maxWidth - uW, measure);
    const ratio = fit.size / size;
    const vW = measure(fit.text, { weight: 700, italic: true, size: fit.size });
    const counted = countFit(fit.text, k, { weight: 700, italic: true }, fit.size, measure);
    return T({ x, y, text: counted.text, size: counted.size, fill, weight: 700, italic: true })
      + (unitText ? T({ x: x + vW + gap * ratio, y, text: unitText, size: uBase * ratio, fill, weight: 500 }) : "");
  };

  const splits = model.splits && model.splits.length > 0 ? model.splits : null;
  const time = model.hero[1]?.value ?? null;
  const dist = model.hero[0] ?? null;
  const artist = [model.date, model.brandMark].filter(Boolean).join(" · ");
  const metaH = artist ? 110 : 66;

  // ---- vertical budget ----
  const W = width - 2 * P.mx, cw = W - 2 * P.pad;
  const avail = height - 2 * P.margin - 2 * P.pad;
  const strip = model.secondary.length > 0 ? STRIP : 0;
  const layoutOf = (r: number) => {
    const n = splits?.length ?? 0, cols = n <= r ? 1 : 2, vis = Math.min(n, cols * r);
    return { cols, vis, rows: Math.ceil(vis / cols) };
  };
  const cardH = (rows: number) => rows > 0 ? CARD_BASE + rows * ROW : 0;
  const sideBase = Math.round(cw * .43), sideMax = Math.round(cw * .47);
  // Stack: art + five stacked blocks. Side: art and meta/scrub/transport share one body row.
  const fixedBlocks = P.side ? [HDR, 0, ...(strip ? [strip] : [])] : [HDR, 0, metaH, SCRUB, TRANS, ...(strip ? [strip] : [])];
  const fixedH = fixedBlocks.reduce((a, b) => a + b, 0);
  const artWant = P.side ? sideBase : cw;
  const artMin = P.side ? sideBase : Math.round(cw * .72);
  let card = { cols: 1, vis: 0, rows: 0 };
  const nBlocks = (withCard: boolean) => fixedBlocks.length + (withCard ? 1 : 0);
  if (splits) {
    for (let r = MAX_ROWS; r >= 2; r -= 1) {
      const l = layoutOf(r);
      if (avail - fixedH - cardH(l.rows) - (nBlocks(true) - 1) * GAP >= artMin) { card = l; break; }
    }
  }
  const gaps = (nBlocks(card.rows > 0) - 1) * GAP;
  const room = avail - fixedH - cardH(card.rows) - gaps;
  const art = Math.round(Math.max(P.side ? sideBase : 200, Math.min(P.side ? sideMax : cw, room)));
  const spare = Math.max(0, room - art);
  const gap = GAP + Math.min(GAP, spare / Math.max(1, nBlocks(card.rows > 0) - 1));
  const contentH = fixedH + art + cardH(card.rows) + (nBlocks(card.rows > 0) - 1) * gap;
  const panelH = contentH + 2 * P.pad;
  const px = P.mx, py = (height - panelH) / 2;
  const x0 = px + P.pad;
  let y = py + P.pad;

  let body = "";
  let head = "";

  // ---- header ----
  {
    const cy = y + HDR / 2;
    head += `<path d="M${f(x0 + 2)} ${f(cy - 6)}L${f(x0 + 14)} ${f(cy + 6)}L${f(x0 + 26)} ${f(cy - 6)}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
    head += [0, 1, 2].map((i) => `<circle cx="${f(x0 + cw - 28 + i * 14)}" cy="${f(cy)}" r="4.5" fill="${ink}"/>`).join("");
    const ctx = fitted("PLAYING FROM YOUR RUNS", 500, 22, cw - 170, 3);
    head += T({ x: x0 + cw / 2, y: cy + 8, text: ctx.text, size: ctx.size, fill: dim, weight: 500, anchor: "middle" }, 3);
    body += rise(0, head);
    y += HDR + gap;
  }

  // ---- pieces ----
  const artTile = (ax: number, ay: number, s: number) => {
    const clip = `<clipPath id="pl-clip"><rect x="${f(ax)}" y="${f(ay)}" width="${s}" height="${s}" rx="${f(s * .06)}"/></clipPath>`;
    let out = `<rect x="${f(ax)}" y="${f(ay)}" width="${s}" height="${s}" rx="${f(s * .06)}" fill="url(#pl-art)"/>${clip}<g clip-path="url(#pl-clip)">`;
    out += [.3, .5, .72].map((k) => `<circle cx="${f(ax + s * .86)}" cy="${f(ay + s * .12)}" r="${f(s * k)}" fill="none" stroke="${artInk}" stroke-opacity=".13" stroke-width="3"/>`).join("");
    const pad = s * .09, inner = s - 2 * pad;
    const typeH = dist ? s * .3 : 0;
    if (model.route && model.route.length > 0) {
      const box = { x: ax + pad, y: ay + pad, width: inner, height: s - 2 * pad - typeH }, sw = Math.max(8, s * .017), map = mapLayer(model);
      // The art is a flat accent colour, so the roads take the text ink that is picked to read on it.
      out += routeMap(model.route, box, sw, map && { ...map, ink: artInk, muted: artInk });
      out += routeElements(model.route, mapRouteBox(box, map && { ...map, ink: artInk, muted: artInk }), { line: artInk, start: artInk, end: artInk, rim: theme.accent }, sw, drawn);
    }
    if (dist) {
      const big = model.route && model.route.length > 0 ? s * .25 : s * .36;
      out += valueUnit(ax + pad, model.route && model.route.length > 0 ? ay + s - pad - s * .02 : ay + s / 2 + big * .36, dist.value, dist.unit, big, inner, artInk, momentK(model, dist.metric, drawn));
    }
    return out + "</g>";
  };

  const meta = (mx: number, my: number, w: number) => {
    const tw = w - 56;
    const title = fitted(model.title, 700, w < 560 ? 48 : 56, tw);
    let out = T({ x: mx, y: my + 54, text: title.text, size: title.size, fill: ink, weight: 700, italic: true });
    if (artist) {
      const a = fitted(artist, 500, 28, tw);
      out += T({ x: mx, y: my + 100, text: a.text, size: a.size, fill: dim, weight: 500 });
    }
    const ccx = mx + w - 20, ccy = my + 38;
    return out + `<circle cx="${f(ccx)}" cy="${f(ccy)}" r="20" fill="${accentOn}"/><path d="M${f(ccx - 8)} ${f(ccy)}L${f(ccx - 2)} ${f(ccy + 7)}L${f(ccx + 9)} ${f(ccy - 7)}" fill="none" stroke="${surface}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`;
  };

  const scrubber = (sx: number, sy: number, w: number) => {
    const bar = sy + 16, knobR = 15, end = sx + w - knobR, at = sx + (end - sx) * q;
    let out = `<rect x="${f(sx)}" y="${f(bar - 5)}" width="${f(w)}" height="10" rx="5" fill="${ink}" fill-opacity=".18"/>`
      + `<rect x="${f(sx)}" y="${f(bar - 5)}" width="${f(at - sx)}" height="10" rx="5" fill="${accentOn}"/>`;
    const total = time ? seconds(time) : NaN;
    if (splits && Number.isFinite(total) && total > 0) {
      for (const split of splits) {
        const t = seconds(split.time) / total;
        if (Number.isFinite(t) && t > .02 && t < .98 && t <= q) out += `<circle cx="${f(sx + (end - sx) * t)}" cy="${f(bar)}" r="3.5" fill="${surface}"/>`;
      }
    }
    out += `<circle cx="${f(at)}" cy="${f(bar)}" r="${knobR}" fill="${ink}"/>`;
    out += T({ x: sx, y: sy + 64, text: "0:00", size: 26, fill: dim, weight: 500 });
    if (time) {
      const counted = countFit(time, momentK(model, model.hero[1]!.metric, drawn), { weight: 500, italic: false }, 26, measure);
      out += T({ x: sx + w, y: sy + 64, text: counted.text, size: counted.size, fill: dim, weight: 500, anchor: "end" });
    }
    return out;
  };

  const transport = (tx: number, ty: number, w: number) => {
    const step = w / 5, k = Math.min(1, step / 130), cy = ty + TRANS / 2, cx = tx + w / 2;
    const g = (dx: number, scale: number, inner: string) => `<g transform="translate(${f(cx + dx * step)} ${f(cy)}) scale(${f(scale)})">${inner}</g>`;
    const stroke = (c: string) => `fill="none" stroke="${c}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"`;
    const skip = (c: string) => `<rect x="-18" y="-14" width="5" height="28" rx="2.5" fill="${c}"/><path d="M16 -15L-8 0L16 15Z" fill="${c}" stroke="${c}" stroke-width="3" stroke-linejoin="round"/>`;
    const shuffle = `<g ${stroke(accentOn)}><path d="M-18 -10H-10C-2 -10 2 10 10 10H16"/><path d="M-18 10H-10C-6 10 -3 8 -1 5"/><path d="M3 -5C5 -8 7 -10 10 -10H16"/><path d="M11 -16L18 -10L11 -4"/><path d="M11 4L18 10L11 16"/></g>`;
    const repeat = `<g ${stroke(accentOn)}><path d="M-18 2V-2a8 8 0 0 1 8 -8H14"/><path d="M8 -16L15 -10L8 -4"/><path d="M18 -2V2a8 8 0 0 1 -8 8H-14"/><path d="M-8 4L-15 10L-8 16"/></g>`;
    const button = `<circle r="58" fill="${theme.accent}"/><rect x="-16" y="-18" width="11" height="36" rx="3.5" fill="${btnInk}"/><rect x="5" y="-18" width="11" height="36" rx="3.5" fill="${btnInk}"/>`;
    return g(-2, k * 1.05, shuffle) + g(-1, k * 1.15, skip(ink)) + g(0, k, button)
      + g(1, k * 1.15, `<g transform="scale(-1 1)">${skip(ink)}</g>`) + g(2, k * 1.05, repeat);
  };

  const statStrip = (sx: number, sy: number, w: number) => {
    const n = model.secondary.length, g = 16, cell = (w - g * (n - 1)) / n;
    return model.secondary.map((m, i) => {
      const cx = sx + i * (cell + g), label = fitted(m.label.toUpperCase(), 500, 20, cell - 36, 2);
      return `<rect x="${f(cx)}" y="${f(sy)}" width="${f(cell)}" height="${STRIP}" rx="24" fill="${ink}" fill-opacity=".07"/>`
        + T({ x: cx + 20, y: sy + 33, text: label.text, size: label.size, fill: dim, weight: 500 }, 2)
        + valueUnit(cx + 20, sy + 80, m.value, m.unit, 42, cell - 40, ink, momentK(model, m.metric, drawn));
    }).join("");
  };

  const lyricCard = (lx: number, ly: number, w: number) => {
    const h = cardH(card.rows), padX = 38;
    let out = `<rect x="${f(lx)}" y="${f(ly)}" width="${f(w)}" height="${h}" rx="34" fill="url(#pl-lyr)"/>`
      + `<g fill="${artInk}">`;
    out += `<g opacity=".75">${T({ x: lx + padX, y: ly + 52, text: "SPLITS", size: 22, fill: artInk, weight: 500 }, 4)}</g>`;
    const shown = splits!.slice(-card.vis), perCol = card.rows, colW = (w - 2 * padX - (card.cols - 1) * 44) / card.cols;
    const size = card.cols === 1 ? 38 : 34;
    const offset = splits!.length - shown.length;
    for (const [i, split] of shown.entries()) {
      if (splitShown(splits!, drawn, offset + i) <= 0) continue;
      const col = Math.floor(i / perCol), row = i % perCol;
      const cx = lx + padX + col * (colW + 44), by = ly + 62 + row * ROW + 40;
      const last = i === shown.length - 1;
      const t = T({ x: cx, y: by, text: split.label, size, fill: artInk, weight: 700, italic: true })
        + T({ x: cx + colW, y: by, text: split.time, size, fill: artInk, weight: 700, italic: true, anchor: "end" });
      out += last ? t : `<g opacity=".62">${t}</g>`;
    }
    return out + "</g>";
  };

  // ---- body ----
  if (P.side) {
    const rx = x0 + art + 36, rw = cw - art - 36;
    body += rise(0, artTile(x0, y, art));
    body += rise(1, meta(rx, y, rw));
    body += rise(2, scrubber(rx, y + (art - SCRUB) / 2 + 6, rw));
    body += rise(3, transport(rx, y + art - TRANS + 6, rw));
    y += art + gap;
  } else {
    body += rise(1, artTile(x0 + (cw - art) / 2, y, art));
    y += art + gap;
    body += rise(2, meta(x0, y, cw));
    y += metaH + gap;
    body += rise(3, scrubber(x0, y, cw));
    y += SCRUB + gap;
    body += rise(4, transport(x0, y, cw));
    y += TRANS + gap;
  }
  if (strip) { body += rise(5, statStrip(x0, y, cw)); y += strip + gap; }
  if (card.rows > 0) body += rise(6, lyricCard(x0, y, cw));

  const defs = `<defs>`
    + `<linearGradient id="pl-art" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.accent}"/><stop offset="1" stop-color="${theme.accent2}"/></linearGradient>`
    + `<linearGradient id="pl-lyr" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.accent}"/><stop offset="1" stop-color="${theme.accent2}"/></linearGradient></defs>`;
  const shadow = backdrop === "photo" ? "" : `<rect x="${px}" y="${f(py)}" width="${W}" height="${f(panelH)}" rx="48" transform="translate(6 10)" fill="#000" fill-opacity=".22"/>`;
  const panel = `<rect x="${px}" y="${f(py)}" width="${W}" height="${f(panelH)}" rx="48" fill="${surface}" stroke="${ink}" stroke-opacity=".12" stroke-width="2"/>`;
  return svgDocument(model, share, defs + shadow + panel + body);
}

export const playing: ShareStyle = { id: "playing", name: "Playing", render };
