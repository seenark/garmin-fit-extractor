import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { top: number; bottom: number; margin: number; head: number; tag: number; label: number; row: number; cta: number; chip: number; gap: number; sw: number; tileMin: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { top: 84, bottom: 92, margin: 60, head: 168, tag: 36, label: 28, row: 84, cta: 200, chip: 108, gap: 32, sw: 56, tileMin: 360 },
  portrait: { top: 46, bottom: 50, margin: 50, head: 128, tag: 30, label: 24, row: 62, cta: 150, chip: 84, gap: 24, sw: 44, tileMin: 220 },
  square: { top: 34, bottom: 34, margin: 44, head: 96, tag: 26, label: 20, row: 44, cta: 106, chip: 62, gap: 20, sw: 34, tileMin: 130 },
};

const f = (v: number) => Math.round(v * 10) / 10;

export const drop: ShareStyle = {
  id: "drop",
  name: "Drop",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, inner = width - 2 * M, G = P.gap;
    const solid = backdrop === "theme";
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const ok = (v: { value: string } | undefined | null) => (v && v.value !== "—" ? v : null);
    const dist = model.hero.find((m) => m.metric === "distance") ?? null;
    const tim = model.hero.find((m) => m.metric === "timer") ?? null;
    const distV = ok(dist), timV = ok(tim);
    const rows = [...model.hero, ...model.secondary].filter((m) => m !== dist && m !== tim && m.value !== "—");
    const pace = ok(model.secondary.find((m) => m.metric === "pace"));
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const cta = timV ?? distV;
    const parts: string[] = [];
    // Share Video: blocks fade and rise in one after another, then the route draws, numbers count and chips appear as their km is reached.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    /** Wraps everything pushed since `at` in the intro of block `order`. */
    const reveal = (at: number, order: number) => { parts.push(enter(progress, order, parts.splice(at).join(""))); };

    const panel = (y: number, h: number) => solid ? "" : `<rect x="${M - 14}" y="${f(y - 10)}" width="${inner + 28}" height="${f(h + 20)}" fill="${theme.surface}" fill-opacity=".94"/>`;
    const pill = (x: number, y: number, w: number, h: number) => solid ? "" : `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${theme.surface}" fill-opacity=".9"/>`;

    // ---- Heights ----
    const hdrH = P.tag * 1.5;
    const paceUnit = model.secondary.find((m) => m.metric === "pace")?.unit;
    const taglineAt = (d: number, p: number) => [distV ? `${countUp(distV.value, d)} ${dist!.unit}` : "", pace ? `${countUp(pace.value, p)} ${paceUnit}` : ""].filter(Boolean).join("  /  ");
    const tagline = taglineAt(1, 1);
    const headH = P.head * .74 + (tagline ? P.tag * 1.6 : P.tag * .4);

    // chip grid: widen the grid before shrinking chips; every split stays visible
    const n = splits?.length ?? 0;
    const chipBudget = height * (model.size === "square" ? .15 : .17);
    let cols = Math.min(n, 5), chipH = P.chip;
    if (n > 0) {
      while (cols < Math.min(n, 12) && Math.ceil(n / cols) * (chipH + 10) > chipBudget) cols += 1;
      const rowsN = Math.ceil(n / cols);
      chipH = Math.min(chipH, (chipBudget - (rowsN - 1) * 10) / rowsN);
      chipH = Math.max(chipH, 44);
    }
    const chipRows = n > 0 ? Math.ceil(n / cols) : 0;
    const labelH = P.label * 1.8;
    const sizeH = n > 0 ? labelH + chipRows * chipH + (chipRows - 1) * 10 : 0;
    const colourH = P.sw;
    const selH = colourH + (n > 0 ? G * .7 + sizeH : 0);
    const detH = rows.length > 0 ? labelH + rows.length * P.row : 0;
    const ctaH = cta ? P.cta : 0;

    const blocks = [headH, selH, detH, ctaH].filter((h) => h > 0);
    const fixed = hdrH + blocks.reduce((a, b) => a + b, 0) + G * (blocks.length + 1);
    const tileH = Math.max(P.tileMin, height - P.top - P.bottom - fixed);
    let y = P.top;

    // ---- Header: date + account ----
    {
      const at = parts.length;
      const cy = y + hdrH / 2, s = P.tag * .8, ph = hdrH * .9;
      const dW = model.date ? measure(model.date, { ...regular, size: s }) : 0;
      if (model.date) {
        parts.push(pill(M - 12, cy - ph / 2, dW + 24, ph));
        parts.push(textElement({ x: M, y: cy + s * .36, text: model.date, size: s, fill: theme.ink, weight: 500 }));
      }
      if (model.brandMark) {
        const maxW = inner - dW - (dW ? 60 : 0) - 24;
        const b = fitText(model.brandMark, regular, s, maxW, measure, .6);
        const bw = measure(b.text, { ...regular, size: b.size });
        parts.push(pill(width - M - bw - 12, cy - ph / 2, bw + 24, ph));
        parts.push(textElement({ x: width - M, y: cy + b.size * .36, text: b.text, size: b.size, fill: solid ? theme.muted : theme.ink, weight: 500, anchor: "end" }));
      }
      reveal(at, 0);
      y += hdrH + G;
    }

    // ---- Headline ----
    {
      const at = parts.length;
      parts.push(panel(y, headH));
      const t = fitText(model.title.toUpperCase(), bold, P.head, inner, measure, .35);
      parts.push(textElement({ x: M, y: y + P.head * .74, text: t.text, size: t.size, fill: theme.ink, weight: 700, italic: true }));
      if (tagline) {
        const ty = y + P.head * .74 + P.tag * 1.3;
        parts.push(`<rect x="${M}" y="${f(ty - P.tag * .62)}" width="${f(P.tag * .62)}" height="${f(P.tag * .62)}" fill="${theme.accent}"/>`);
        const tg = fitText(tagline.toUpperCase(), regular, P.tag, inner - P.tag, measure, .6);
        parts.push(textElement({ x: M + P.tag * .62 + 14, y: ty, text: tg.text === tagline.toUpperCase() ? taglineAt(momentK(model, "distance", drawn), momentK(model, "pace", drawn)).toUpperCase() : tg.text, size: tg.size, fill: theme.ink, weight: 500 }));
      }
      reveal(at, 1);
      y += headH + G;
    }

    // ---- Product tile: route on a light tile ----
    {
      const pad = G;
      const at = parts.length;
      parts.push(`<rect x="${M}" y="${f(y)}" width="${inner}" height="${f(tileH)}" fill="${theme.surface}" stroke="${theme.ink}" stroke-opacity=".35" stroke-width="2"/>`);
      const digits = (s: string) => s.replace(/\D/g, "").slice(-4).padStart(4, "0");
      const codeAt = (d: number, p: number) => ["RUN", distV && countUp(distV.value, d), (pace ?? timV) ? digits(countUp((pace ?? timV)!.value, p)) : null].filter(Boolean).join("-");
      const code = codeAt(1, 1);
      const cs = P.tag * .85;
      const cf = fitText(code, regular, cs, inner - 2 * pad, measure, .6);
      parts.push(textElement({ x: M + pad, y: y + pad + cs * .8, text: cf.text === code ? codeAt(momentK(model, "distance", drawn), momentK(model, pace ? "pace" : "timer", drawn)) : cf.text, size: cf.size, fill: theme.muted, weight: 500 }));
      const codeH = pad + cs * 1.3;
      if (route) {
        const priceH = distV ? Math.min(tileH * .26, P.head * .8) : 0;
        const box = { x: M + pad, y: y + codeH, width: inner - 2 * pad, height: tileH - codeH - priceH - pad * .4 };
        const sw = Math.max(8, Math.min(14, box.height / 24));
        parts.push(routeMap(route, box, sw, mapLayer(model)), routeElements(route, mapRouteBox(box, mapLayer(model)), { line: theme.ink, start: theme.accent, end: theme.accent2, rim: theme.ink }, sw, drawn));
        if (distV) {
          const ps = priceH * .72, uW = dist!.unit ? measure(dist!.unit, { ...regular, size: ps * .36 }) + 12 : 0;
          const v = fitNumber(distV.value, bold, ps, inner - 2 * pad - uW, measure);
          const base = y + tileH - pad;
          const c = countFit(v.text, momentK(model, "distance", drawn), bold, v.size, measure);
          parts.push(textElement({ x: M + pad, y: base, text: c.text, size: c.size, fill: theme.ink, weight: 700, italic: true }));
          parts.push(textElement({ x: M + pad + measure(v.text, { ...bold, size: v.size }) + 12, y: base, text: dist!.unit, size: v.size * .36, fill: theme.muted, weight: 500 }));
          parts.push(textElement({ x: M + inner - pad, y: base, text: dist!.label, size: cs * .8, fill: theme.muted, weight: 500, anchor: "end" }));
        }
      } else if (distV) {
        const ps = Math.min(tileH * .5, P.head * 1.5), uW = dist!.unit ? measure(dist!.unit, { ...regular, size: ps * .3 }) + 14 : 0;
        const v = fitNumber(distV.value, bold, ps, inner - 2 * pad - uW, measure);
        const vw = measure(v.text, { ...bold, size: v.size });
        const x0 = M + (inner - vw - uW) / 2, base = y + tileH / 2 + v.size * .35;
        const c = countFit(v.text, momentK(model, "distance", drawn), bold, v.size, measure);
        parts.push(textElement({ x: x0, y: base, text: c.text, size: c.size, fill: theme.ink, weight: 700, italic: true }));
        if (dist!.unit) parts.push(textElement({ x: x0 + vw + 14, y: base, text: dist!.unit, size: v.size * .3, fill: theme.muted, weight: 500 }));
      }
      reveal(at, 2);
      y += tileH + G;
    }

    // ---- Colour swatches + size chips ----
    {
      const at = parts.length;
      parts.push(panel(y, selH));
      const ls = P.label;
      parts.push(textElement({ x: M, y: y + P.sw / 2 + ls * .36, text: "COLOUR", size: ls, fill: theme.muted, weight: 500 }));
      const swX = M + measure("COLOUR", { ...regular, size: ls }) + 28;
      [theme.accent, theme.accent2, theme.ink, theme.muted].forEach((c, i) => {
        const x = swX + i * (P.sw + 14);
        parts.push(`<rect x="${f(x)}" y="${f(y)}" width="${P.sw}" height="${P.sw}" fill="${c}" stroke="${theme.ink}" stroke-opacity=".3" stroke-width="2"/>`);
        if (i === 0) parts.push(`<rect x="${f(x - 6)}" y="${f(y - 6)}" width="${P.sw + 12}" height="${P.sw + 12}" fill="none" stroke="${theme.ink}" stroke-width="4"/>`);
      });
      if (splits) {
        const sy = y + colourH + G * .7;
        parts.push(textElement({ x: M, y: sy + ls * 1.05, text: "SIZE", size: ls, fill: theme.muted, weight: 500 }));
        parts.push(textElement({ x: M + inner, y: sy + ls * 1.05, text: "KM", size: ls, fill: theme.muted, weight: 500, anchor: "end" }));
        const cg = 10, cw = (inner - (cols - 1) * cg) / cols, top = sy + labelH;
        splits.forEach((s, i) => {
          // A chip appears once the route passes its km mark.
          const shown = splitShown(splits, drawn, i);
          if (!(shown > 0)) return;
          const chipAt = parts.length;
          const cx = M + (i % cols) * (cw + cg), cy = top + Math.floor(i / cols) * (chipH + cg);
          const last = i === splits.length - 1;
          const fg = last ? theme.background : theme.ink;
          parts.push(`<rect x="${f(cx)}" y="${f(cy)}" width="${f(cw)}" height="${f(chipH)}" fill="${last ? theme.ink : "none"}" stroke="${theme.ink}" stroke-width="2.5"/>`);
          const label = s.label.replace(/\s*KM$/i, "");
          const l = fitNumber(label, bold, chipH * .4, cw - 14, measure);
          const t = fitNumber(s.time, regular, chipH * .24, cw - 14, measure);
          parts.push(textElement({ x: cx + cw / 2, y: cy + chipH * .46, text: l.text, size: l.size, fill: fg, weight: 700, italic: true, anchor: "middle" }));
          parts.push(textElement({ x: cx + cw / 2, y: cy + chipH * .82, text: t.text, size: t.size, fill: last ? theme.background : theme.muted, weight: 500, anchor: "middle" }));
          parts.push(fade(shown, parts.splice(chipAt).join("")));
        });
      }
      reveal(at, 3);
      y += selH + G;
    }

    // ---- Details accordion ----
    if (rows.length > 0) {
      const at = parts.length;
      parts.push(panel(y, detH));
      const ls = P.label;
      parts.push(textElement({ x: M, y: y + ls * 1.05, text: "DETAILS", size: ls, fill: theme.muted, weight: 500 }));
      let ry = y + labelH;
      for (const r of rows) {
        const cy = ry + P.row / 2, s = P.row * .4, ic = P.row * .17, px = M + inner - ic - 2;
        parts.push(`<path d="M${M} ${f(ry)}H${M + inner}" stroke="${theme.ink}" stroke-opacity=".4" stroke-width="2"/>`);
        parts.push(`<path d="M${f(px - ic)} ${f(cy)}H${f(px + ic)}M${f(px)} ${f(cy - ic)}V${f(cy + ic)}" stroke="${theme.ink}" stroke-width="4"/>`);
        parts.push(textElement({ x: M, y: cy + s * .36, text: r.label, size: s, fill: theme.ink, weight: 500 }));
        const vr = px - ic - 28;
        const uW = r.unit ? measure(r.unit, { ...regular, size: s * .8 }) + 8 : 0;
        const lw = measure(r.label, { ...regular, size: s });
        const v = fitNumber(r.value, bold, s * 1.15, vr - uW - M - lw - 24, measure);
        if (r.unit) parts.push(textElement({ x: vr, y: cy + s * .36, text: r.unit, size: s * .8, fill: theme.muted, weight: 500, anchor: "end" }));
        const c = countFit(v.text, momentK(model, r.metric, drawn), bold, v.size, measure);
        parts.push(textElement({ x: vr - uW, y: cy + v.size * .32, text: c.text, size: c.size, fill: theme.ink, weight: 700, italic: true, anchor: "end" }));
        ry += P.row;
      }
      parts.push(`<path d="M${M} ${f(ry)}H${M + inner}" stroke="${theme.ink}" stroke-opacity=".4" stroke-width="2"/>`);
      reveal(at, 4);
      y += detH + G;
    }

    // ---- CTA bar ----
    if (cta) {
      const at = parts.length;
      const h = P.cta, pad = G;
      parts.push(`<rect x="${M}" y="${f(y)}" width="${inner}" height="${h}" fill="${theme.ink}"/>`);
      const ar = h * .2, ax = M + inner - pad - ar * 1.6, ay = y + h / 2;
      parts.push(`<path d="M${f(ax - ar)} ${f(ay)}H${f(ax + ar)}M${f(ax + ar * .1)} ${f(ay - ar * .9)}L${f(ax + ar)} ${f(ay)}L${f(ax + ar * .1)} ${f(ay + ar * .9)}" fill="none" stroke="${theme.background}" stroke-width="${f(h * .05)}" stroke-linecap="square"/>`);
      const ls = h * .15;
      parts.push(textElement({ x: M + pad, y: y + pad + ls * .6, text: (timV ? tim! : dist!).label, size: ls, fill: theme.background, weight: 500 }));
      const v = fitNumber(cta.value, bold, h * .52, inner - 2 * pad - ar * 3.6, measure);
      const c = countFit(v.text, momentK(model, timV ? "timer" : "distance", drawn), bold, v.size, measure);
      parts.push(textElement({ x: M + pad, y: y + h - pad * .8, text: c.text, size: c.size, fill: theme.background, weight: 700, italic: true }));
      if (!timV && dist!.unit) parts.push(textElement({ x: M + pad + measure(v.text, { ...bold, size: v.size }) + 12, y: y + h - pad * .8, text: dist!.unit, size: v.size * .34, fill: theme.background, weight: 500 }));
      reveal(at, 5);
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
