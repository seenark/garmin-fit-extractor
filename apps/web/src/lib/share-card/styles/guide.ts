import { svgDocument, textElement } from "../draw";
import type { MetricView, ShareMetric } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, distanceAt, drawPhase, enter, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { u: number; margin: number; top: number; maxFrac: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { u: 1, margin: 36, top: 70, maxFrac: .68 },
  portrait: { u: .8, margin: 32, top: 36, maxFrac: .7 },
  square: { u: .62, margin: 28, top: 26, maxFrac: .76 },
};

const f = (v: number) => Math.round(v * 10) / 10;
const seconds = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);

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

/** Line glyph centred on (cx, cy) inside a square of side s. */
function glyph(metric: ShareMetric, cx: number, cy: number, s: number, c: string): string {
  const p = (x: number, y: number) => `${f(cx + x * s)} ${f(cy + y * s)}`;
  const stroke = `fill="none" stroke="${c}" stroke-width="${f(s * .1)}" stroke-linecap="round" stroke-linejoin="round"`;
  switch (metric) {
    case "distance":
      return `<path d="M${p(-.35, .35)}C${p(.15, .35)} ${p(.15, 0)} ${p(-.1, 0)}S${p(-.1, -.35)} ${p(.35, -.35)}" ${stroke}/><circle cx="${f(cx - .35 * s)}" cy="${f(cy + .35 * s)}" r="${f(s * .1)}" fill="${c}"/><circle cx="${f(cx + .35 * s)}" cy="${f(cy - .35 * s)}" r="${f(s * .1)}" fill="${c}"/>`;
    case "timer":
      return `<circle cx="${f(cx)}" cy="${f(cy + .08 * s)}" r="${f(s * .38)}" ${stroke}/><path d="M${p(-.1, -.42)}L${p(.1, -.42)}M${p(0, .08)}L${p(.15, -.12)}" ${stroke}/>`;
    case "pace":
      return `<path d="M${p(-.4, .3)}A${f(s * .45)} ${f(s * .45)} 0 1 1 ${p(.4, .3)}" ${stroke}/><path d="M${p(0, .12)}L${p(.2, -.15)}" ${stroke}/><circle cx="${f(cx)}" cy="${f(cy + .12 * s)}" r="${f(s * .07)}" fill="${c}"/>`;
    case "heartRate":
      return `<path d="M${p(0, .4)}C${p(-.62, -.02)} ${p(-.34, -.5)} ${p(0, -.18)}C${p(.34, -.5)} ${p(.62, -.02)} ${p(0, .4)}Z" fill="${c}" stroke="${c}" stroke-width="${f(s * .06)}" stroke-linejoin="round"/>`;
    case "power":
      return `<path d="M${p(.1, -.45)}L${p(-.25, .1)}L${p(0, .1)}L${p(-.1, .45)}L${p(.25, -.1)}L${p(0, -.1)}Z" fill="${c}" stroke="${c}" stroke-width="${f(s * .05)}" stroke-linejoin="round"/>`;
    case "cadence":
      return `<path d="M${p(-.3, -.1)}L${p(0, -.4)}L${p(.3, -.1)}M${p(-.3, .3)}L${p(0, 0)}L${p(.3, .3)}" ${stroke}/>`;
    case "elevationGain":
      return `<path d="M${p(-.45, .35)}L${p(-.12, -.2)}L${p(.08, .1)}L${p(.2, -.05)}L${p(.45, .35)}Z" ${stroke}/>`;
  }
}

export const guide: ShareStyle = {
  id: "guide",
  name: "Guide",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    // Share Video: the map controls, sheet and tiles rise in one after another, then the route draws, numbers count and split rows appear.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const live = (m: MetricView) => momentK(model, m.metric, drawn);
    const { width: W, height: H, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const { u, margin: M } = P;
    const parts: string[] = [];
    const bold = { weight: 700 as const, italic: true };
    const regular = { weight: 500 as const, italic: false };
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const sheetC = mix(theme.surface, theme.background, .55);
    const groupC = theme.surface;
    const hair = (extra = "") => `stroke="${theme.muted}" stroke-opacity=".28" stroke-width="2"${extra}`;

    // ---- Data ----
    const all = [...model.hero, ...model.secondary].filter((m) => m.value !== "—");
    const tileOrder: ShareMetric[] = ["distance", "timer", "pace", "heartRate"];
    const tiles = tileOrder.map((k) => all.find((m) => m.metric === k)).filter((m): m is MetricView => !!m);
    const rows = all.filter((m) => !tiles.includes(m));
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const route = model.route && model.route.length > 1 ? model.route : null;

    // ---- Sheet geometry ----
    const sx = M, sw = W - 2 * M, sBottom = H - M;
    const px = 34 * u, gx = sx + px, gw = sw - 2 * px;
    const headH = 20 * u + 64 * u + 46 * u + 28 * u;
    const tileBlock = tiles.length ? 14 * u + 190 * u + 52 * u : 0;
    const rowsGap = rows.length ? 22 * u : 0;
    const splitHead = splits ? 22 * u + 40 * u : 0;
    const fixed = headH + tileBlock + (rows.length || splits ? 14 * u : 0) + rowsGap + splitHead + 26 * u - (rows.length && splits ? 0 : rowsGap);
    const maxS = H * P.maxFrac;
    const rhMax = 86 * u, rhMin = 62 * u;
    let cols = 1, rh = rhMax;
    const splitRows = (c: number) => (splits ? Math.ceil(splits.length / c) : 0);
    for (cols = 1; cols <= 4; cols++) {
      const total = rows.length + splitRows(cols);
      if (total === 0) break;
      rh = Math.min(rhMax, (maxS - fixed) / total);
      if (rh >= rhMin) break;
    }
    if (cols > 4) cols = 4;
    rh = Math.max(rh, 28 * u);
    const sH = fixed + (rows.length + splitRows(cols)) * rh;
    const sTop = sBottom - sH;

    // ---- Map ----
    if (backdrop === "theme") {
      const road = mix(theme.background, theme.surface, .9);
      const c = 170 * u, gap = 26 * u, rx = 22 * u;
      const tints = [mix(theme.background, theme.ink, .05), mix(theme.background, theme.accent2, .14), mix(theme.background, theme.accent, .1)];
      const park = mix(theme.background, theme.accent2, .26);
      const water = mix(theme.background, theme.accent, .22);
      const blocks: string[] = [];
      for (let i = -3; i * c < W * 1.5; i++) {
        for (let j = -3; j * c < H * 1.2; j++) {
          const h = (Math.imul(i + 11, 73856093) ^ Math.imul(j + 17, 19349663)) >>> 0;
          const r = h % 100;
          const fill = r < 11 ? park : r < 19 ? water : tints[h % 3]!;
          const bw = c - gap - (h >> 7) % 3 * 8 * u, bh = c - gap - (h >> 11) % 3 * 8 * u;
          const x = i * c, y = j * c;
          blocks.push(`<rect x="${f(x)}" y="${f(y + 11 * u)}" width="${f(bw)}" height="${f(bh)}" rx="${f(rx)}" fill="${mix(fill, theme.ink, .1)}"/><rect x="${f(x)}" y="${f(y)}" width="${f(bw)}" height="${f(bh)}" rx="${f(rx)}" fill="${fill}"/>`);
        }
      }
      parts.push(`<rect width="${W}" height="${H}" fill="${road}"/>`);
      if (!model.map) parts.push(`<g transform="rotate(-14 ${W / 2} ${H * .35})">${blocks.join("")}<path d="M${-W * .3} ${H * .55}C${W * .2} ${H * .2} ${W * .7} ${H * .6} ${W * 1.3} ${H * .15}" fill="none" stroke="${road}" stroke-width="${f(44 * u)}" stroke-linecap="round"/></g>`);
    }

    let from = parts.length;
    /** Wraps everything drawn since the previous call in the intro of block `order`. */
    const rise = (order: number) => { parts.push(enter(progress, order, parts.splice(from).join(""))); from = parts.length; };
    // ---- Floating map controls ----
    {
      const cw = 96 * u, ch = 196 * u, cx = W - M - cw, cy = P.top;
      parts.push(`<rect x="${f(cx)}" y="${f(cy)}" width="${f(cw)}" height="${f(ch)}" rx="${f(30 * u)}" fill="${theme.surface}" fill-opacity=".94"/>`);
      parts.push(`<path d="M${f(cx + 18 * u)} ${f(cy + ch / 2)}H${f(cx + cw - 18 * u)}" ${hair()}/>`);
      const g1x = cx + cw / 2, g1y = cy + ch / 4, g2y = cy + ch * .75, gs = 46 * u;
      parts.push(`<circle cx="${f(g1x)}" cy="${f(g1y)}" r="${f(gs * .42)}" fill="none" stroke="${theme.ink}" stroke-width="${f(gs * .1)}"/><path d="M${f(g1x)} ${f(g1y - gs * .06)}V${f(g1y + gs * .2)}" stroke="${theme.ink}" stroke-width="${f(gs * .1)}" stroke-linecap="round"/><circle cx="${f(g1x)}" cy="${f(g1y - gs * .22)}" r="${f(gs * .06)}" fill="${theme.ink}"/>`);
      parts.push(`<path d="M${f(g1x + gs * .38)} ${f(g2y - gs * .4)}L${f(g1x - gs * .02)} ${f(g2y + gs * .4)}L${f(g1x - gs * .06)} ${f(g2y + gs * .06)}L${f(g1x - gs * .4)} ${f(g2y + gs * .02)}Z" fill="${theme.ink}" stroke="${theme.ink}" stroke-width="${f(gs * .06)}" stroke-linejoin="round"/>`);
    }

    rise(0);
    // ---- Route ----
    if (route) {
      const sw1 = 14 * u, sw2 = sw1 + 11 * u, d = 2 * (sw2 - sw1);
      const bx = M + 40 * u, bw = W - 2 * bx - 90 * u;
      const by = P.top + 30 * u, bh = Math.max(120, sTop - 40 * u - by);
      const box = { x: bx, y: by, width: bw, height: bh };
      parts.push(routeMap(route, box, sw1, mapLayer(model)));
      const rb = mapRouteBox(box, mapLayer(model));
      parts.push(routeElements(route, { x: rb.x - d, y: rb.y - d, width: rb.width + 2 * d, height: rb.height + 2 * d }, { line: theme.surface, start: theme.surface, end: theme.surface }, sw2, drawn, false));
      parts.push(routeElements(route, rb, { line: theme.accent, start: theme.ink, end: theme.accent2 }, sw1, drawn));
    }

    from = parts.length;
    // ---- Sheet ----
    parts.push(`<rect x="${f(sx)}" y="${f(sTop + 10 * u)}" width="${f(sw)}" height="${f(sH)}" rx="${f(56 * u)}" fill="${theme.ink}" fill-opacity=".1"/>`);
    parts.push(`<rect x="${f(sx)}" y="${f(sTop)}" width="${f(sw)}" height="${f(sH)}" rx="${f(56 * u)}" fill="${sheetC}" fill-opacity=".97"/>`);
    parts.push(`<rect x="${f(sx + sw / 2 - 40 * u)}" y="${f(sTop + 14 * u)}" width="${f(80 * u)}" height="${f(8 * u)}" rx="${f(4 * u)}" fill="${theme.muted}" fill-opacity=".55"/>`);

    // title + subtitle + close
    const closeR = 30 * u, closeX = sx + sw - px - closeR;
    const titleY = sTop + 20 * u + 64 * u, subY = titleY + 46 * u;
    const title = fitText(model.title, bold, 64 * u, closeX - closeR - 20 * u - gx, measure, .5);
    parts.push(textElement({ x: gx, y: titleY, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true }));
    const subText = ["Run", model.date, model.brandMark].filter(Boolean).join(" · ");
    const sub = fitText(subText, regular, 34 * u, closeX - closeR - 20 * u - gx, measure, .6);
    parts.push(textElement({ x: gx, y: subY, text: sub.text, size: sub.size, fill: theme.muted, weight: 500 }));
    const ccy = titleY - 14 * u;
    parts.push(`<circle cx="${f(closeX)}" cy="${f(ccy)}" r="${f(closeR)}" fill="${theme.muted}" fill-opacity=".22"/><path d="M${f(closeX - closeR * .32)} ${f(ccy - closeR * .32)}L${f(closeX + closeR * .32)} ${f(ccy + closeR * .32)}M${f(closeX + closeR * .32)} ${f(ccy - closeR * .32)}L${f(closeX - closeR * .32)} ${f(ccy + closeR * .32)}" stroke="${theme.muted}" stroke-width="${f(6 * u)}" stroke-linecap="round"/>`);

    rise(1);
    // action tiles
    let y = sTop + headH + 14 * u;
    if (tiles.length) {
      const tg = 18 * u, tw = (gw - (tiles.length - 1) * tg) / tiles.length, th = 190 * u;
      for (const [i, m] of tiles.entries()) {
        const tx = gx + i * (tw + tg), cx = tx + tw / 2, first = i === 0;
        const ink = first ? onAccent : theme.ink, gc = first ? onAccent : accentInk;
        parts.push(`<rect x="${f(tx)}" y="${f(y)}" width="${f(tw)}" height="${f(th)}" rx="${f(th * .26)}" fill="${first ? theme.accent : groupC}"${first ? "" : ` stroke="${theme.muted}" stroke-opacity=".2" stroke-width="2"`}/>`);
        parts.push(glyph(m.metric, cx, y + th * .3, th * .28, gc));
        const s0 = th * .3, inW = tw - 24 * u;
        const unit = m.unit;
        const unitW = (size: number) => unit ? measure(unit, { ...regular, size: size * .42 }) + 6 * u : 0;
        const v = fitNumber(m.value, bold, s0, inW - unitW(s0), measure);
        const total = measure(v.text, { ...bold, size: v.size }) + unitW(v.size);
        const vx = cx - total / 2;
        const c = countFit(v.text, live(m), bold, v.size, measure);
        parts.push(textElement({ x: vx, y: y + th * .86, text: c.text, size: c.size, fill: ink, weight: 700, italic: true }));
        if (unit) parts.push(textElement({ x: vx + total - unitW(v.size) + 6 * u, y: y + th * .86, text: unit, size: v.size * .42, fill: ink, weight: 500 }));
        const cap = fitText(m.label, regular, 30 * u, tw + 8 * u, measure, .6);
        parts.push(textElement({ x: cx, y: y + th + 38 * u, text: cap.text, size: cap.size, fill: theme.muted, weight: 500, anchor: "middle" }));
        rise(2 + i);
      }
      y += 190 * u + 52 * u;
    }
    if (rows.length || splits) y += 14 * u;

    const group = (top: number, n: number, h: number) => `<rect x="${f(gx)}" y="${f(top)}" width="${f(gw)}" height="${f(n * h)}" rx="${f(30 * u)}" fill="${groupC}" stroke="${theme.muted}" stroke-opacity=".2" stroke-width="2"/>`;
    const pad = 26 * u;

    // detail rows
    if (rows.length) {
      parts.push(group(y, rows.length, rh));
      const chip = rh * .62;
      for (const [i, m] of rows.entries()) {
        const ry = y + i * rh, mid = ry + rh / 2;
        parts.push(`<rect x="${f(gx + pad)}" y="${f(mid - chip / 2)}" width="${f(chip)}" height="${f(chip)}" rx="${f(chip * .28)}" fill="${theme.accent}"/>${glyph(m.metric, gx + pad + chip / 2, mid, chip * .7, onAccent)}`);
        const vs = rh * .5, us = vs * .56;
        const unit = m.unit, uW = unit ? measure(unit, { ...regular, size: us }) + 8 * u : 0;
        const v = fitNumber(m.value, bold, vs, gw * .4 - uW, measure);
        const vr = gx + gw - pad;
        const c = countFit(v.text, live(m), bold, v.size, measure);
        parts.push(textElement({ x: vr - uW, y: mid + v.size * .35, text: c.text, size: c.size, fill: theme.ink, weight: 700, italic: true, anchor: "end" }));
        if (unit) parts.push(textElement({ x: vr, y: mid + v.size * .35, text: unit, size: us, fill: theme.muted, weight: 500, anchor: "end" }));
        const lx = gx + pad + chip + 20 * u;
        const lab = fitText(m.label, regular, rh * .42, vr - uW - measure(v.text, { ...bold, size: v.size }) - 20 * u - lx, measure, .5);
        parts.push(textElement({ x: lx, y: mid + lab.size * .35, text: lab.text, size: lab.size, fill: theme.ink, weight: 500 }));
        if (i < rows.length - 1) parts.push(`<path d="M${f(lx)} ${f(ry + rh)}H${f(gx + gw)}" ${hair()}/>`);
      }
      y += rows.length * rh + rowsGap;
      rise(2 + tiles.length);
    }

    // splits
    if (splits) {
      parts.push(textElement({ x: gx + pad, y: y + 28 * u, text: "SPLITS", size: 26 * u, fill: theme.muted, weight: 500 }));
      y += 40 * u;
      const nr = splitRows(cols), cw = gw / cols;
      parts.push(group(y, nr, rh));
      for (let c = 1; c < cols; c++) parts.push(`<path d="M${f(gx + c * cw)} ${f(y + 14 * u)}V${f(y + nr * rh - 14 * u)}" ${hair()}/>`);
      for (let r = 1; r < nr; r++) parts.push(`<path d="M${f(gx + pad)} ${f(y + r * rh)}H${f(gx + gw - pad)}" ${hair()}/>`);
      const runTime = seconds(splits[splits.length - 1]!.time);
      for (const [i, s] of splits.entries()) {
        const at = seconds(s.time) / runTime;
        if (q < 1 && (Number.isFinite(at) ? at : (i + 1) / splits.length) > q) continue;
        const col = i % cols, row = Math.floor(i / cols);
        const x0 = gx + col * cw, mid = y + row * rh + rh / 2, last = i === splits.length - 1;
        const time = fitNumber(s.time, bold, rh * .5, cw * .58, measure);
        const right = x0 + cw - pad * .8;
        parts.push(textElement({ x: right, y: mid + time.size * .35, text: time.text, size: time.size, fill: last ? accentInk : theme.ink, weight: 700, italic: true, anchor: "end" }));
        const lab = fitText(s.label, regular, rh * .4, right - measure(time.text, { ...bold, size: time.size }) - 12 * u - (x0 + pad * .8), measure, .5);
        parts.push(textElement({ x: x0 + pad * .8, y: mid + lab.size * .35, text: lab.text, size: lab.size, fill: theme.muted, weight: 500 }));
      }
    }

    rise(3 + tiles.length);

    return svgDocument(model, ctx, parts.join(""));
  },
};
