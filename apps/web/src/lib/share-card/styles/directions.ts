import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { fitRoute, mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitText } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile {
  margin: number; top: number; pill: number; chip: number; hs: number; vs: number; row: number; sc: number; gap: number; sheetMax: number; sw: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { margin: 36, top: 72, pill: 124, chip: 64, hs: 118, vs: 42, row: 88, sc: 66, gap: 26, sheetMax: .6, sw: 22 },
  portrait: { margin: 34, top: 34, pill: 106, chip: 56, hs: 96, vs: 36, row: 68, sc: 58, gap: 20, sheetMax: .62, sw: 18 },
  square: { margin: 30, top: 24, pill: 88, chip: 48, hs: 78, vs: 32, row: 54, sc: 50, gap: 14, sheetMax: .66, sw: 15 },
};

const f = (v: number) => Math.round(v * 10) / 10;
const reg = { weight: 500 as const, italic: false };
const bold = { weight: 700 as const, italic: true };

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

/** Neutral runner glyph centred on (cx, cy), scaled to diameter d. */
function runner(cx: number, cy: number, d: number, stroke: string): string {
  const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
  const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
  return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** Map pin whose tip sits at (cx, tip); h is the full height. */
function pin(cx: number, tip: number, h: number, fill: string, hole: string, rim: string): string {
  const r = h * .36, cy = tip - h + r;
  return `<path d="M${f(cx)} ${f(tip)}L${f(cx - r * .88)} ${f(cy + r * .48)}A${f(r)} ${f(r)} 0 1 1 ${f(cx + r * .88)} ${f(cy + r * .48)}Z" fill="${fill}" stroke="${rim}" stroke-width="${f(h * .06)}" stroke-linejoin="round"/><circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r * .4)}" fill="${hole}"/>`;
}

/** Turn-arrow glyph in a circle: straight / right / left, cycling. */
function turn(kind: number, cx: number, cy: number, r: number, stroke: string): string {
  const u = r, p = (x: number, y: number) => `${f(cx + x * u)} ${f(cy + y * u)}`;
  const s = Math.max(3, r * .17);
  const d = kind === 0 ? `M${p(0, .5)}V${p(0, -.5).split(" ")[1]}M${p(-.36, -.14)}L${p(0, -.54)}L${p(.36, -.14)}`
    : kind === 1 ? `M${p(-.3, .55)}V${p(0, -.15).split(" ")[1]}H${p(.3, 0).split(" ")[0]}M${p(.05, -.5)}L${p(.45, -.15)}L${p(.05, .2)}`
      : `M${p(.3, .55)}V${p(0, -.15).split(" ")[1]}H${p(-.3, 0).split(" ")[0]}M${p(-.05, -.5)}L${p(-.45, -.15)}L${p(-.05, .2)}`;
  return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${f(s)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

const show = (m: MetricView, k = 1) => (m.unit && m.value !== "—" ? `${countUp(m.value, k)} ${m.unit}` : countUp(m.value, k));

export const directions: ShareStyle = {
  id: "directions",
  name: "Directions",
  render(model, ctx): string {
    const { measure } = ctx;
    // Share Video: the search pill, chips and sheet rise in one after another, then the route is driven, numbers count and steps appear.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    const live = (m: MetricView) => momentK(model, m.metric, drawn);
    const { width: W, height: H, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, inner = W - 2 * M;
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const chipFill = mix(theme.surface, theme.ink, .09);
    const casing = theme.tone === "dark" ? mix(theme.accent, "#ffffff", .6) : mix(theme.accent, "#000000", .5);
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const hero = model.hero.filter((m) => m.value !== "—");
    const main = hero.find((m) => m.metric === "timer") ?? hero[0] ?? null;
    const paren = hero.find((m) => m !== main) ?? null;
    const stats = model.secondary.filter((m) => m.value !== "—");
    const parts: string[] = [];

    // ---- Map canvas (theme backdrop only; photo/transparent keep their own ground) ----
    if (backdrop === "theme") {
      const land = mix(theme.background, theme.muted, .16);
      const road = mix(theme.surface, theme.ink, .04);
      const park = mix(land, theme.accent, .22);
      const water = mix(land, theme.muted, .38);
      const maj: string[] = [], min: string[] = [];
      const ext = Math.max(W, H) * 1.4, o = -ext / 4;
      for (let v = o; v < ext; v += 300) maj.push(`M${v} ${o}V${ext}`);
      for (let v = o + 40; v < ext; v += 300) maj.push(`M${o} ${v}H${ext}`);
      for (let v = o + 150; v < ext; v += 300) min.push(`M${v} ${o}V${ext}`);
      for (let v = o + 190; v < ext; v += 150) min.push(`M${o} ${v}H${ext}`);
      parts.push(`<rect width="${W}" height="${H}" fill="${land}"/>`);
      if (!model.map) {
        parts.push(`<path d="M${-W * .1} ${H * .3}C${W * .3} ${H * .2} ${W * .55} ${H * .46} ${W * 1.1} ${H * .32}" fill="none" stroke="${water}" stroke-width="${f(W * .09)}" stroke-linecap="round"/><ellipse cx="${f(W * .86)}" cy="${f(H * .12)}" rx="${f(W * .14)}" ry="${f(H * .045)}" fill="${water}"/>`);
        parts.push(`<g transform="rotate(-14 ${W / 2} ${H / 2})" fill="none" stroke="${road}" stroke-linecap="round"><path d="${min.join("")}" stroke-width="10"/><path d="${maj.join("")}" stroke-width="26"/><path d="M${o} ${H * .7}L${ext} ${H * .2}" stroke-width="30"/></g>`);
        parts.push(`<rect x="${f(W * .06)}" y="${f(H * .36)}" width="${f(W * .3)}" height="${f(H * .1)}" rx="46" fill="${park}"/><ellipse cx="${f(W * .72)}" cy="${f(H * .2)}" rx="${f(W * .16)}" ry="${f(H * .05)}" fill="${park}"/><rect x="${f(W * .62)}" y="${f(H * .38)}" width="${f(W * .26)}" height="${f(H * .08)}" rx="40" fill="${park}"/>`);
      }
    }

    let from = parts.length;
    /** Wraps everything drawn since the previous call in a fading, rising group; blocks arrive in `order`. */
    const rise = (order: number) => {
      if (parts.length > from) parts.push(enter(progress, order, parts.splice(from).join(""), 40));
      from = parts.length;
    };
    // ---- Search pill ----
    const ph = P.pill, pcy = P.top + ph / 2;
    parts.push(`<rect x="${M}" y="${P.top}" width="${inner}" height="${ph}" rx="${ph / 2}" fill="${theme.surface}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`);
    const cr = ph * .17, cx0 = M + ph * .52;
    parts.push(`<path d="M${f(cx0 + cr * .5)} ${f(pcy - cr)}L${f(cx0 - cr * .6)} ${f(pcy)}L${f(cx0 + cr * .5)} ${f(pcy + cr)}" fill="none" stroke="${theme.ink}" stroke-width="${f(ph * .06)}" stroke-linecap="round" stroke-linejoin="round"/>`);
    const avD = ph * .72, avX = W - M - ph * .14 - avD / 2;
    parts.push(`<circle cx="${f(avX)}" cy="${f(pcy)}" r="${f(avD / 2)}" fill="${theme.accent}"/>${runner(avX, pcy, avD * .9, onAccent)}`);
    const tx = M + ph * .95, ts = ph * .42;
    const tfit = fitText(model.title, reg, ts, avX - avD / 2 - 24 - tx, measure, .6);
    parts.push(textElement({ x: tx, y: pcy + tfit.size * .34, text: tfit.text, size: tfit.size, fill: theme.ink, weight: 500 }));

    rise(0);
    // ---- Chips under the pill ----
    let mapTop = P.top + ph + 12;
    const crow: { text: string; maxW: number }[] = [];
    if (model.date) crow.push({ text: model.date, maxW: inner * .5 });
    if (model.brandMark) crow.push({ text: model.brandMark, maxW: inner });
    if (crow.length) {
      let x = M;
      const cs = P.chip * .5;
      for (const c of crow) {
        const remaining = W - M - x - 2 * P.chip * .4;
        const fit = fitText(c.text, reg, cs, Math.min(c.maxW, remaining), measure, .55);
        const w = measure(fit.text, { ...reg, size: fit.size }) + P.chip * .8;
        parts.push(`<rect x="${f(x)}" y="${mapTop}" width="${f(w)}" height="${P.chip}" rx="${P.chip / 2}" fill="${theme.surface}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`);
        parts.push(textElement({ x: x + P.chip * .4, y: mapTop + P.chip / 2 + fit.size * .34, text: fit.text, size: fit.size, fill: theme.ink, weight: 500 }));
        x += w + 12;
      }
      mapTop += P.chip + 12;
    }

    rise(1);
    // ---- Sheet geometry ----
    const handleH = 10, handleTop = 16;
    const headH = main ? P.hs * 1.02 : 0;
    const viaH = P.vs * 1.5;
    const chipsH = stats.length ? P.sc + P.gap : 0;
    const bottomPad = P.gap + 14;
    const fixed = handleTop + handleH + P.gap + headH + viaH + chipsH + (splits ? P.gap : 0) + bottomPad;
    const budget = Math.max(P.row * 2, P.sheetMax * H - fixed);
    let cols = 1, rowH = P.row, rows = 0;
    if (splits) {
      const n = splits.length;
      while (cols < 4 && Math.ceil(n / cols) * P.row > budget) cols += 1;
      rows = Math.ceil(n / cols);
      rowH = Math.min(P.row, budget / rows);
    }
    const sheetH = fixed + rows * rowH;
    const sheetTop = H - sheetH;
    const R = 46;
    parts.push(`<rect x="0" y="${f(sheetTop)}" width="${W}" height="${f(sheetH + R)}" rx="${R}" fill="${theme.surface}"/><path d="M0 ${f(sheetTop + R)}Q0 ${f(sheetTop)} ${R} ${f(sheetTop)}H${W - R}Q${W} ${f(sheetTop)} ${W} ${f(sheetTop + R)}" fill="none" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`);
    parts.push(`<rect x="${f((W - 96) / 2)}" y="${f(sheetTop + handleTop)}" width="96" height="${handleH}" rx="5" fill="${theme.muted}" fill-opacity=".55"/>`);
    rise(2);
    let y = sheetTop + handleTop + handleH + P.gap;

    // ---- Route on the map ----
    if (route) {
      const sw = P.sw, o = 7, pinH = sw * 5;
      const box = { x: M + sw * 2, y: mapTop + 20 + pinH, width: inner - sw * 4, height: Math.max(60, sheetTop - 28 - (mapTop + 20 + pinH)) };
      const rb = mapRouteBox(box, mapLayer(model));
      const fitted = fitRoute(route, rb, sw * 2);
      const a = fitted[0]!, b = fitted[fitted.length - 1]!;
      parts.push(routeMap(route, box, sw, mapLayer(model)));
      parts.push(routeElements(route, { x: rb.x - 4 * o, y: rb.y - 4 * o, width: rb.width + 8 * o, height: rb.height + 8 * o }, { line: casing, start: casing, end: casing }, sw + 2 * o, drawn, false));
      parts.push(routeElements(route, rb, { line: theme.accent, start: theme.accent, end: theme.accent2 }, sw, drawn));
      parts.push(`<circle cx="${f(a[0])}" cy="${f(a[1])}" r="${f(sw * 1.5)}" fill="${theme.surface}" stroke="${casing}" stroke-width="${f(sw * .55)}"/><circle cx="${f(a[0])}" cy="${f(a[1])}" r="${f(sw * .55)}" fill="${theme.accent}"/>`);
      if (drawn >= 1) parts.push(pin(b[0], b[1], pinH, theme.accent2, theme.surface, mix(theme.accent2, theme.tone === "dark" ? "#ffffff" : "#000000", .45)));
    }

    from = parts.length;
    // ---- Headline: time (distance) ----
    if (main) {
      const mUnit = main.unit ? ` ${main.unit}` : "";
      const pText = paren ? `(${show(paren)})` : "";
      const pLive = paren ? `(${show(paren, live(paren))})` : "";
      const w = (hs: number) => measure(main.value, { ...bold, size: hs }) + (mUnit ? measure(mUnit, { ...reg, size: hs * .4 }) : 0) + (pText ? 18 + measure(pText, { ...reg, size: hs * .5 }) : 0);
      const hs = P.hs * Math.min(1, inner / w(P.hs));
      let x = M;
      const liveMain = countFit(main.value, live(main), bold, hs, measure);
      parts.push(textElement({ x, y: y + hs * .82, text: liveMain.text, size: liveMain.size, fill: accentInk, weight: 700, italic: true }));
      x += measure(main.value, { ...bold, size: hs });
      if (mUnit) {
        parts.push(textElement({ x, y: y + hs * .82, text: mUnit, size: hs * .4, fill: accentInk, weight: 500 }));
        x += measure(mUnit, { ...reg, size: hs * .4 });
      }
      if (pText) parts.push(textElement({ x: x + 18, y: y + hs * .82, text: pLive, size: hs * .5, fill: theme.ink, weight: 500 }));
      y += headH;
    }
    const via = fitText(`via ${model.title}`, reg, P.vs, inner, measure, .6);
    parts.push(textElement({ x: M, y: y + P.vs * .95, text: via.text, size: via.size, fill: theme.muted, weight: 500 }));
    y += viaH;
    rise(3);

    // ---- Stat chips ----
    if (stats.length) {
      const pad = P.sc * .36, gapC = 12;
      const wAt = (m: MetricView, s: number) => measure(m.label, { ...reg, size: s * .52 }) + 12 + measure(m.value, { ...bold, size: s }) + (m.unit ? 8 + measure(m.unit, { ...reg, size: s * .52 }) : 0) + 2 * pad;
      const s0 = P.sc * .56;
      const total = stats.reduce((a, m) => a + wAt(m, s0), 0) + gapC * (stats.length - 1);
      const k = Math.min(1, inner / total), s = s0 * k;
      let x = M;
      for (const m of stats) {
        const w = wAt(m, s) * 1;
        parts.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(P.sc)}" rx="${f(P.sc / 2)}" fill="${chipFill}"/>`);
        const by = y + P.sc / 2 + s * .36;
        let cx = x + pad;
        parts.push(textElement({ x: cx, y: by, text: m.label, size: s * .52, fill: theme.muted, weight: 500 }));
        cx += measure(m.label, { ...reg, size: s * .52 }) + 12;
        const liveValue = countFit(m.value, live(m), bold, s, measure);
        parts.push(textElement({ x: cx, y: by, text: liveValue.text, size: liveValue.size, fill: theme.ink, weight: 700, italic: true }));
        cx += measure(m.value, { ...bold, size: s }) + 8;
        if (m.unit) parts.push(textElement({ x: cx, y: by, text: m.unit, size: s * .52, fill: theme.muted, weight: 500 }));
        x += w + gapC;
      }
      y += chipsH;
      rise(4);
    }

    // ---- Step list (splits) ----
    if (splits) {
      y += P.gap;
      const colGap = 36, colW = (inner - colGap * (cols - 1)) / cols;
      const gr = rowH * .36;
      splits.forEach((sp, i) => {
        const reached = splitShown(splits, drawn, i);
        if (!(reached > 0)) return;
        const rowStart = parts.length;
        const c = Math.floor(i / rows), r = i % rows;
        const x = M + c * (colW + colGap), ry = y + r * rowH, cy = ry + rowH / 2;
        const last = i === splits.length - 1;
        if (r > 0) parts.push(`<path d="M${f(x + rowH)} ${f(ry)}H${f(x + colW)}" stroke="${theme.muted}" stroke-opacity=".25" stroke-width="2"/>`);
        if (last) parts.push(pin(x + gr + 2, cy + gr * .9, gr * 2.1, theme.accent2, theme.surface, "none"));
        else parts.push(`<circle cx="${f(x + gr + 2)}" cy="${f(cy)}" r="${f(gr)}" fill="${chipFill}"/>${turn(i % 4 === 1 ? 1 : i % 4 === 3 ? 2 : 0, x + gr + 2, cy, gr, accentInk)}`);
        const ts2 = rowH * .5, tsz = ts2 * 1.02;
        const timeW = measure(sp.time, { ...bold, size: tsz });
        const tFit = timeW > colW * .5 ? tsz * colW * .5 / timeW : tsz;
        const timeWidth = measure(sp.time, { ...bold, size: tFit });
        const lx = x + 2 * gr + 24;
        const m = /^(\d+(?:\.\d+)?)\s+(\S+)$/.exec(sp.label);
        const label = m ? `${m[2]} ${m[1]}` : sp.label;
        const lf = fitText(label, reg, ts2, colW - (lx - x) - timeWidth - 14, measure, .55);
        parts.push(textElement({ x: lx, y: cy + lf.size * .34, text: lf.text, size: lf.size, fill: theme.ink, weight: 500 }));
        parts.push(textElement({ x: x + colW, y: cy + tFit * .34, text: sp.time, size: tFit, fill: last ? accentInk : theme.ink, weight: 700, italic: true, anchor: "end" }));
        parts.push(fade(reached, parts.splice(rowStart).join("")));
      });
    }

    rise(5);

    return svgDocument(model, ctx, parts.join(""));
  },
};
