import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { fitRoute } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, distanceAt, fade, partialStroke, splitGrown, splitShown } from "../video";
import type { ShareStyle } from "./index";

interface Profile {
  margin: number; top: number; bottom: number; title: number; date: number;
  heroH: number; secH: number; value: number; label: number; pill: number; room: number; row: number;
}
const PROFILE: Record<ShareSize, Profile> = {
  story: { margin: 64, top: 110, bottom: 110, title: 76, date: 34, heroH: 420, secH: 140, value: 150, label: 34, pill: 30, room: 120, row: 250 },
  portrait: { margin: 60, top: 70, bottom: 70, title: 60, date: 28, heroH: 190, secH: 100, value: 120, label: 28, pill: 26, room: 100, row: 170 },
  square: { margin: 56, top: 52, bottom: 52, title: 50, date: 24, heroH: 170, secH: 84, value: 96, label: 24, pill: 22, room: 84, row: 120 },
};

const f = (v: number) => Math.round(v * 10) / 10;
const seconds = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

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

/** Catmull-Rom spline through the points, as cubic Béziers. */
function smoothPath(points: readonly [number, number][]): string {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))]!;
  let d = `M${f(points[0]![0])} ${f(points[0]![1])}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

/** Point at `fraction` of the polyline's length. */
function along(points: readonly [number, number][], fraction: number): [number, number] {
  const lengths = [0];
  for (let i = 1; i < points.length; i += 1) lengths.push(lengths[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
  const target = Math.min(1, Math.max(0, fraction)) * lengths[lengths.length - 1]!;
  let i = 1;
  while (i < points.length - 1 && lengths[i]! < target) i += 1;
  const span = lengths[i]! - lengths[i - 1]!;
  const t = span > 0 ? (target - lengths[i - 1]!) / span : 0;
  const [a, b] = [points[i - 1]!, points[i]!];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Faint contour rings: decoration only, no data. */
function contours(cx: number, cy: number, reach: number, stroke: string): string {
  const out: string[] = [];
  for (let ring = 0; ring < 9; ring += 1) {
    const base = reach * (.12 + ring * .115);
    const pts: string[] = [];
    for (let k = 0; k < 90; k += 1) {
      const a = (k / 90) * Math.PI * 2;
      const r = base * (1 + .13 * Math.sin(2 * a + ring * .5) + .07 * Math.sin(3 * a + 1.7 + ring * .3) + .04 * Math.sin(5 * a + ring));
      pts.push(`${f(cx + Math.cos(a) * r * 1.15)} ${f(cy + Math.sin(a) * r)}`);
    }
    out.push(`<path d="M${pts.join("L")}Z" fill="none" stroke="${stroke}" stroke-opacity="${ring % 3 === 0 ? .2 : .11}" stroke-width="${ring % 3 === 0 ? 3 : 2}" stroke-linejoin="round"/>`);
  }
  return out.join("");
}

interface Run { text: string; size: number; unit: string; unitSize: number; unitW: number; width: number }
function run(view: MetricView, size: number, maxW: number, measure: TextMeasure): Run {
  const unit = view.unit !== "" && view.value !== "—" ? view.unit : "";
  const unitSize = size * .34;
  const unitW = unit ? measure(unit, { weight: 500, italic: false, size: unitSize }) + 10 : 0;
  const v = fitNumber(view.value, { weight: 700, italic: true }, size, maxW - unitW, measure);
  const width = measure(v.text, { weight: 700, italic: true, size: v.size });
  return { text: v.text, size: v.size, unit, unitSize: v.size * .34, unitW: unit ? measure(unit, { weight: 500, italic: false, size: v.size * .34 }) + 10 : 0, width };
}

export const trail: ShareStyle = {
  id: "trail",
  name: "Trail",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin;
    const inner = width - 2 * M;
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const bare = !route && !splits;
    const hero = model.hero.slice(0, 2);
    // Share Video: the route draws at the run's real pace; distance counts with the line, other numbers with time.
    const progress = ctx.progress ?? 1;
    const drawn = progress < 1 && splits ? distanceAt(splits, progress) : progress;
    const count = (view: MetricView, r: Run) => countFit(r.text, view.metric === "distance" ? drawn : progress, { weight: 700, italic: true }, r.size, measure);
    const dash = partialStroke(drawn);
    const parts: string[] = [];
    parts.push(`<defs><linearGradient id="tr-grad" gradientUnits="userSpaceOnUse" x1="${M}" y1="0" x2="${width - M}" y2="0"><stop offset="0" stop-color="${theme.accent}"/><stop offset="1" stop-color="${theme.accent2}"/></linearGradient></defs>`);

    // Header.
    const titleBase = P.top + P.title * .8;
    const dateBase = P.top + P.title + P.date * 1.35;
    const sub = backdrop === "theme" ? theme.muted : theme.ink;
    const brand = model.brandMark ? fitText(model.brandMark, { weight: 500, italic: false }, P.date, inner * .6, measure, .6) : null;
    const brandW = brand ? measure(brand.text, { weight: 500, italic: false, size: brand.size }) : 0;
    const dateW = model.date ? measure(model.date, { weight: 500, italic: false, size: P.date }) : 0;
    const title = fitText(model.title.toLocaleUpperCase("en-US"), { weight: 700, italic: true }, P.title, inner, measure, .55);
    parts.push(textElement({ x: M, y: titleBase, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true }));
    if (model.date) parts.push(textElement({ x: M, y: dateBase, text: model.date, size: P.date, fill: sub, weight: 500 }));
    if (brand) {
      const room = inner - (dateW ? dateW + 40 : 0);
      const b = brandW > room ? fitText(brand.text, { weight: 500, italic: false }, brand.size, room, measure, .5) : brand;
      parts.push(textElement({ x: M + inner, y: dateBase, text: b.text, size: b.size, fill: sub, weight: 500, anchor: "end" }));
    }
    const headerBottom = model.date || brand ? dateBase : P.top + P.title;

    // Bottom panel: hero pair on top, secondary row beneath. Bare cards move the hero pair into the map area.
    const secondary = model.secondary.slice(0, 3);
    const panelH = (bare ? 0 : P.heroH) + (secondary.length ? P.secH : 0);
    const panelTop = height - P.bottom - panelH;
    const gap = P.room * .3;
    const regionTop = headerBottom + gap * .6;
    const regionBottom = (panelH ? panelTop : height - P.bottom) - gap;
    const regionH = regionBottom - regionTop;

    // Graticule + contours behind everything.
    {
      const step = Math.round(width / 9);
      const lines: string[] = [];
      for (let x = M % step; x <= width; x += step) lines.push(`M${x} 0V${height}`);
      for (let y = regionTop % step; y <= height; y += step) lines.push(`M0 ${f(y)}H${width}`);
      parts.push(`<path d="${lines.join("")}" stroke="${theme.muted}" stroke-opacity=".12" stroke-width="2" fill="none"/>`);
      parts.push(contours(width / 2, regionTop + regionH / 2, Math.hypot(width, regionH) * .55, theme.muted));
    }

    if (route) {
      const rx = P.room * 1.1, ry = P.room * .6;
      const box = { x: M + rx, y: regionTop + ry, width: inner - 2 * rx, height: regionH - 2 * ry };
      const pts = fitRoute(route, box, 0);
      const d = smoothPath(pts);
      const sw = Math.max(12, width / 80);
      parts.push(`<path d="${d}" fill="none" stroke="${theme.accent}" stroke-opacity=".14" stroke-width="${f(sw * 4.2)}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`);
      parts.push(`<path d="${d}" fill="none" stroke="${theme.accent}" stroke-opacity=".28" stroke-width="${f(sw * 2.4)}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`);
      parts.push(`<path d="${d}" fill="none" stroke="url(#tr-grad)" stroke-width="${f(sw)}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`);

      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      const total = splits ? parseFloat(splits[splits.length - 1]!.label) : NaN;
      const pills: string[] = [];
      const dots: string[] = [];
      for (const [i, split] of (splits ?? []).entries()) {
        const km = parseFloat(split.label);
        const final = i === splits!.length - 1;
        const fraction = final ? 1 : Number.isFinite(km) && total > 0 ? km / total : (i + 1) / splits!.length;
        const [px, py] = along(pts, fraction);
        const ps = P.pill;
        const w1 = measure(split.label, { weight: 500, italic: false, size: ps * .8 });
        const w2 = measure(split.time, { weight: 700, italic: true, size: ps });
        const flag = final ? ps * 1.05 : 0;
        const pw = Math.max(w1, w2) + ps * 1.1 + flag, ph = ps * 2.15;
        let dx = px - cx, dy = py - cy;
        const len = Math.hypot(dx, dy);
        if (len < 1) { dx = 0; dy = -1; } else { dx /= len; dy /= len; }
        const reach = Math.abs(dx) * pw / 2 + Math.abs(dy) * ph / 2 + sw * 1.4 + 10;
        const qx = Math.min(width - M - pw / 2, Math.max(M + pw / 2, px + dx * reach));
        const qy = Math.min(regionBottom - ph / 2, Math.max(regionTop + ph / 2, py + dy * reach));
        const fill = final ? theme.accent : theme.surface;
        const ink = final ? onAccent : theme.ink;
        const dot = `<circle cx="${f(px)}" cy="${f(py)}" r="${f(sw * .75)}" fill="${theme.background}" stroke="${final ? theme.accent2 : theme.ink}" stroke-width="${f(sw * .32)}"/>`;
        const tx = qx + flag / 2;
        const pill: string[] = [];
        pill.push(`<rect x="${f(qx - pw / 2)}" y="${f(qy - ph / 2)}" width="${f(pw)}" height="${f(ph)}" rx="${f(ph * .3)}" fill="${fill}" fill-opacity="${final ? 1 : .94}" stroke="${final ? theme.accent : theme.muted}" stroke-opacity="${final ? 0 : .45}" stroke-width="2"/>`);
        if (final) {
          // Chequered finish flag glyph: pole + 3x2 cells.
          const c = ps * .26, fx = qx - pw / 2 + ps * .5, fy = qy - c * 1.6;
          pill.push(`<path d="M${f(fx)} ${f(fy)}V${f(fy + c * 3.2)}" stroke="${onAccent}" stroke-width="${f(c * .28)}" stroke-linecap="round"/>`);
          for (let r = 0; r < 2; r += 1) for (let k = 0; k < 3; k += 1) pill.push(`<rect x="${f(fx + k * c)}" y="${f(fy + r * c)}" width="${f(c)}" height="${f(c)}" fill="${onAccent}" fill-opacity="${(r + k) % 2 ? 1 : .35}"/>`);
        }
        pill.push(textElement({ x: tx, y: qy - ph * .06 - ps * .02, text: split.label, size: ps * .8, fill: final ? onAccent : theme.muted, weight: 500, anchor: "middle" }));
        pill.push(textElement({ x: tx, y: qy + ph * .34, text: split.time, size: ps, fill: ink, weight: 700, italic: true, anchor: "middle" }));
        // Each split fades in as the line reaches it.
        const shown = splitShown(splits!, drawn, i);
        dots.push(fade(shown, dot));
        pills.push(fade(shown, pill.join("")));
      }
      parts.push(...dots);

      // Start ring; the finish flag lives in the last pill.
      const [sx, sy] = pts[0]!;
      parts.push(`<circle cx="${f(sx)}" cy="${f(sy)}" r="${f(sw * 1.25)}" fill="${theme.background}" stroke="${theme.accent}" stroke-width="${f(sw * .5)}"/>`);
      parts.push(...pills);
    } else if (splits) {
      const rowH = Math.min(P.row, regionH / splits.length);
      const top = regionTop + (regionH - rowH * splits.length) / 2;
      const fs = rowH * .3;
      const labelW = Math.max(...splits.map((s) => measure(s.label, { weight: 500, italic: false, size: fs }))) + 24;
      const timeW = Math.max(...splits.map((s) => measure(s.time, { weight: 700, italic: true, size: fs * 1.15 }))) + 24;
      const barX = M + labelW, barW = inner - labelW - timeW;
      const segs = splits.map((s, i) => {
        const km = parseFloat(s.label) - (i ? parseFloat(splits[i - 1]!.label) : 0);
        const sec = seconds(s.time) - (i ? seconds(splits[i - 1]!.time) : 0);
        return Number.isFinite(km) && km > 0 && sec > 0 ? sec / km : NaN;
      });
      const fastest = Math.min(...segs.filter(Number.isFinite));
      for (const [i, s] of splits.entries()) {
        const y = top + i * rowH, mid = y + rowH / 2, bh = rowH * .62;
        const final = i === splits.length - 1;
        const frac = Number.isFinite(segs[i]!) ? Math.max(.4, fastest / segs[i]!) : 1;
        // Each bar grows while the runner covers its kilometre.
        const grown = splitGrown(splits, drawn, i);
        parts.push(`<rect x="${barX}" y="${f(mid - bh / 2)}" width="${f(barW)}" height="${f(bh)}" rx="${f(bh * .3)}" fill="${theme.surface}" fill-opacity=".6"/>`);
        parts.push(`<rect x="${barX}" y="${f(mid - bh / 2)}" width="${f(barW * frac * grown)}" height="${f(bh)}" rx="${f(bh * .3)}" fill="${final ? theme.accent2 : theme.accent}"/>`);
        parts.push(textElement({ x: M, y: mid + fs * .36, text: s.label, size: fs, fill: theme.muted, weight: 500 }));
        if (Number.isFinite(segs[i]!) && grown >= 1) {
          const pace = `${clock(segs[i]!)} /KM`;
          const p = fitText(pace, { weight: 700, italic: true }, fs * .95, barW * frac - 36, measure, .6);
          parts.push(textElement({ x: barX + 20, y: mid + p.size * .36, text: p.text, size: p.size, fill: final ? theme.background : onAccent, weight: 700, italic: true }));
        }
        if (grown >= 1) parts.push(textElement({ x: M + inner, y: mid + fs * .42, text: s.time, size: fs * 1.15, fill: final ? theme.accent : theme.ink, weight: 700, italic: true, anchor: "end" }));
      }
    } else {
      // Nothing to draw: the hero pair fills the area.
      const rows = hero.length || 1;
      const rh = regionH / rows;
      for (const [i, view] of hero.entries()) {
        const size = Math.min(rh * .62, 420);
        const r = run(view, size, inner, measure);
        const base = regionTop + rh * i + rh * .78;
        const left = M;
        parts.push(textElement({ x: left, y: regionTop + rh * i + rh * .12 + P.label * .3, text: view.label, size: P.label, fill: theme.muted, weight: 500 }));
        const counted = count(view, r);
        parts.push(textElement({ x: left, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true }));
        if (r.unit) parts.push(textElement({ x: left + r.width + 10, y: base, text: r.unit, size: r.unitSize, fill: theme.muted, weight: 500 }));
      }
    }

    // Panel.
    if (panelH > 0) {
      parts.push(`<rect x="${M}" y="${f(panelTop)}" width="${inner}" height="${f(panelH)}" rx="${f(P.heroH * .13)}" fill="${theme.surface}" fill-opacity="${backdrop === "theme" ? .72 : .8}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`);
      const pad = Math.min(P.heroH * .2, 48);
      const stacked = model.size === "story" && hero.length > 1;
      if (!bare && hero.length > 0) {
        const colW = stacked ? inner - 2 * pad - 260 : hero.length > 1 ? (inner - 2 * pad) / 2 - pad / 2 : inner - 2 * pad;
        const size = Math.min(...hero.map((v) => run(v, P.value, colW, measure).size));
        for (const [i, view] of hero.entries()) {
          const r = run(view, size, colW, measure);
          const right = stacked || i === 1;
          const left = right ? M + inner - pad - r.width - r.unitW : M + pad;
          const rowH = P.heroH / (stacked ? hero.length : 1);
          const rowTop = panelTop + (stacked ? rowH * i : 0);
          const base = rowTop + rowH - pad * (stacked ? 1.05 : .95);
          const labelY = stacked ? rowTop + rowH / 2 + P.label * .35 : panelTop + pad + P.label * .75;
          parts.push(textElement({ x: right && !stacked ? M + inner - pad : M + pad, y: labelY, text: view.label, size: P.label, fill: theme.muted, weight: 500, anchor: right && !stacked ? "end" : "start" }));
          if (stacked && i > 0) parts.push(`<path d="M${f(M + pad)} ${f(rowTop)}H${f(M + inner - pad)}" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`);
          const counted = count(view, r);
          parts.push(textElement({ x: left, y: base, text: counted.text, size: counted.size, fill: i === 0 ? theme.accent : theme.ink, weight: 700, italic: true }));
          if (r.unit) parts.push(textElement({ x: left + r.width + 10, y: base, text: r.unit, size: r.unitSize, fill: theme.muted, weight: 500 }));
        }
      }
      if (secondary.length) {
        const y = panelTop + (bare ? 0 : P.heroH);
        if (!bare) parts.push(`<path d="M${f(M + pad)} ${f(y)}H${f(M + inner - pad)}" stroke="${theme.muted}" stroke-opacity=".4" stroke-width="2"/>`);
        const col = (inner - 2 * pad) / secondary.length;
        const vs = P.secH * .36;
        for (const [i, view] of secondary.entries()) {
          const x = M + pad + col * i;
          if (i > 0) parts.push(`<path d="M${f(x - 12)} ${f(y + P.secH * .22)}V${f(y + P.secH * .78)}" stroke="${theme.muted}" stroke-opacity=".35" stroke-width="2"/>`);
          const label = fitText(view.label, { weight: 500, italic: false }, vs * .62, col - 36, measure, .6);
          parts.push(textElement({ x, y: y + P.secH * .38, text: label.text, size: label.size, fill: theme.muted, weight: 500 }));
          const r = run(view, vs, col - 36, measure);
          const base = y + P.secH * .78;
          const counted = count(view, r);
          parts.push(textElement({ x, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true }));
          if (r.unit) parts.push(textElement({ x: x + r.width + 8, y: base, text: r.unit, size: r.unitSize, fill: theme.muted, weight: 500 }));
        }
      }
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
