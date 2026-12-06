import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, partialStroke, splitShown } from "../video";
import type { ShareStyle } from "./index";

interface Profile { margin: number; meta: number; value: number; split: number; gap: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { margin: 64, meta: 27, value: 70, split: 42, gap: 34 },
  portrait: { margin: 48, meta: 24, value: 54, split: 34, gap: 26 },
  square: { margin: 40, meta: 21, value: 42, split: 28, gap: 18 },
};

const CAP = 0.72; // Kanit cap height / font size
const f = (v: number) => Math.round(v * 10) / 10;

function luminance(hex: string): number {
  const d = hex.replace("#", "");
  const full = d.length === 3 ? [...d].map((c) => c + c).join("") : d;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const c = parseInt(full.slice(at, at + 2), 16) / 255;
    return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + .05) / (lo + .05);
};

export const campaign: ShareStyle = {
  id: "campaign",
  name: "Campaign",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, inner = width - 2 * M;
    const flat = backdrop === "theme";
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const sub = flat ? theme.muted : theme.ink;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const parts: string[] = [];
    // Share Video: blocks fade and rise in one after another, then the route draws, numbers count and splits are reached.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;
    /** Wraps everything pushed since `at` in a group that fades and rises in as `order` comes up; nothing before it, untouched after. */
    const reveal = (at: number, order: number) => {
      parts.push(enter(progress, order, parts.splice(at).join("")));
    };

    const heroLines = model.hero;
    const secondary = model.secondary.filter((m) => m.value !== "—");
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;

    const tracked = (text: string, x: number, y: number, size: number, anchor: "start" | "end" = "start") =>
      textElement({ x, y, text, size, fill: sub, weight: 500, anchor }).replace("<text ", `<text letter-spacing="${f(size * .12)}" `);
    const trackedW = (text: string, size: number) => measure(text, { ...regular, size }) + text.length * size * .12;
    const pill = (x: number, y: number, w: number, h: number) =>
      flat ? "" : `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(h / 2)}" fill="${theme.surface}" fill-opacity=".88"/>`;

    // ---- Corner meta (top) ----
    const ms = P.meta;
    const topH = ms * 1.9;
    const topLeft = model.date ?? "";
    const topRight = model.brandMark ? fitText(model.brandMark.toUpperCase(), regular, ms, inner * .5, measure, .6).text : "";
    if (topLeft) {
      const w = trackedW(topLeft, ms);
      parts.push(pill(M - ms * .8, M, w + ms * 1.6, topH), tracked(topLeft, M, M + topH / 2 + ms * .35, ms));
    }
    if (topRight) {
      const w = trackedW(topRight, ms);
      parts.push(pill(width - M - w - ms * .8, M, w + ms * 1.6, topH), tracked(topRight, width - M, M + topH / 2 + ms * .35, ms, "end"));
    }
    const regionTop = M + topH + P.gap;

    // ---- Bottom: product tag line, splits, secondary (built upward) ----
    let b = height - M;
    const tg = ms * 1.35, tagH = tg * 1.7;
    const tagFit = fitText(model.title, regular, tg, inner - ms * 3.4, measure, .55);
    const tagW = measure(tagFit.text, { ...regular, size: tagFit.size }) + ms * 3.4;
    parts.push(pill(M - ms * .8, b - tagH, tagW + ms * .6, tagH));
    parts.push(`<rect x="${M}" y="${f(b - tagH / 2 - tg * .38)}" width="${f(ms * .5)}" height="${f(tg * .76)}" fill="${theme.accent}"/>`);
    parts.push(textElement({ x: M + ms * 1.3, y: b - tagH / 2 + tg * .34, text: tagFit.text, size: tagFit.size, fill: sub, weight: 500 }));
    reveal(0, 0);
    b -= tagH + P.gap;

    const pad = flat ? 0 : ms * .9;
    const ix = M + pad, iw = inner - 2 * pad;
    const infoParts: string[] = [];
    let infoH = 0;
    if (splits) {
      const cols = splits.length <= 4 ? splits.length : splits.length <= 8 ? 4 : 5;
      const rows = Math.ceil(splits.length / cols);
      const cw = iw / cols, ch = P.split * 2.3;
      const top = b - rows * ch;
      infoParts.push(`<path d="M${f(ix)} ${f(top)}H${f(ix + iw)}" stroke="${sub}" stroke-opacity=".45" stroke-width="3"${partialStroke(drawn)}/>`);
      for (const [i, s] of splits.entries()) {
        // A split fades in once the line passes its km mark.
        const shown = splitShown(splits, drawn, i);
        if (!(shown > 0)) continue;
        const x = ix + (i % cols) * cw, y = top + Math.floor(i / cols) * ch;
        const last = i === splits.length - 1;
        const t = fitNumber(s.time, bold, P.split, cw - 14, measure);
        const item = tracked(s.label, x, y + ch * .36, ms * .85)
          + textElement({ x, y: y + ch * .36 + t.size * .95 + 6, text: t.text, size: t.size, fill: last ? (flat ? theme.accent : theme.ink) : theme.ink, weight: 700, italic: true });
        infoParts.push(shown >= 1 ? item : `<g opacity="${shown.toFixed(3)}">${item}</g>`);
      }
      infoH += rows * ch;
      b = top - P.gap * .5;
    }
    if (secondary.length > 0) {
      const cw = iw / secondary.length, ch = P.value * 1.9;
      const top = b - ch;
      for (const [i, m] of secondary.entries()) {
        const x = ix + i * cw;
        infoParts.push(tracked(m.label, x, top + ms * .9, ms * .85));
        const unit = m.unit ? ` ${m.unit.toUpperCase()}` : "";
        const unitSize = P.value * .36;
        const num = fitNumber(m.value, bold, P.value, cw - 14 - (unit ? measure(unit, { ...regular, size: unitSize }) : 0), measure);
        const nx = x;
        const live = countFit(num.text, m.metric === "distance" ? drawn : q, bold, num.size, measure);
        infoParts.push(textElement({ x: nx, y: top + ms * .9 + num.size * 1.05 + 8, text: live.text, size: live.size, fill: theme.ink, weight: 700, italic: true }));
        if (unit) infoParts.push(textElement({ x: nx + measure(num.text, { ...bold, size: num.size }) + 4, y: top + ms * .9 + num.size * 1.05 + 8, text: unit, size: unitSize, fill: sub, weight: 500 }));
      }
      infoH += ch;
      b = top - P.gap * .5;
    }
    const infoAt = parts.length;
    if (infoH > 0 && !flat) {
      const top = b + P.gap * .5 - pad * .6, bottom = height - M - tagH - P.gap + pad * .6;
      parts.push(`<rect x="${M}" y="${f(top)}" width="${inner}" height="${f(bottom - top)}" rx="${f(ms)}" fill="${theme.surface}" fill-opacity=".88"/>`);
    }
    parts.push(...infoParts);
    reveal(infoAt, 1 + heroLines.length + 1);
    const regionBottom = b - P.gap * .5;

    // ---- Headline stack ----
    type Line = { text: string; draw: (size: number) => { text: string; size: number }; accent: boolean };
    const lines: Line[] = heroLines.map((m) => {
      const text = m.value === "—" ? "—" : `${m.value} ${m.unit}`.trim().toUpperCase();
      return { text, accent: false, draw: (size) => {
        if (m.value === "—") return { text, size };
        const live = countFit(m.value, m.metric === "distance" ? drawn : q, bold, size, measure);
        return { text: `${live.text} ${m.unit}`.trim().toUpperCase(), size: live.size };
      } };
    });
    lines.push({ text: "DONE.", draw: (size) => ({ text: "DONE.", size }), accent: true });

    const blockPad = (size: number) => size * .14;
    const sized = lines.map((l) => {
      const w = inner - (l.accent ? 2 * inner * .03 : 0);
      const fit = fitNumber(l.text, bold, 400, w * .97, measure);
      return { ...l, size: fit.size };
    });
    const heightOf = (l: { size: number; accent: boolean }, k: number) => (l.accent ? l.size * CAP + 2 * blockPad(l.size) : l.size * CAP) * k;
    const gap0 = P.gap * .8;
    const avail = regionBottom - regionTop;
    const natural = sized.reduce((s, l) => s + heightOf(l, 1), 0) + gap0 * (sized.length - 1);
    const k = Math.min(1, avail / natural);
    const total = natural * k;
    const extra = sized.length > 1 ? Math.min((avail - total) / (sized.length - 1), M * 1.4) : 0;
    const usedH = total + extra * (sized.length - 1);
    let y = regionTop + Math.max(0, (avail - usedH) / 2);

    const placed = sized.map((l) => { const h = heightOf(l, k), at = y; y += h + gap0 * k + extra; return { ...l, size: l.size * k, h, y: at }; });
    for (const [i, l] of placed.entries()) {
      if (flat || l.accent) continue;
      const at = parts.length;
      parts.push(`<rect x="${f(M - ms * .5)}" y="${f(l.y - ms * .5)}" width="${f(inner + ms)}" height="${f(l.h + ms)}" fill="${theme.surface}" fill-opacity=".82"/>`);
      reveal(at, 1 + i);
    }
    if (route) {
      const at = parts.length;
      const box = { x: M, y: regionTop, width: inner, height: avail }, sw = model.size === "story" ? 7 : 6;
      parts.push(routeMap(route, box, sw, mapLayer(model)) + routeElements(route, { x: M, y: regionTop, width: inner, height: avail }, { line: theme.ink, start: theme.ink, end: theme.accent, rim: theme.background }, model.size === "story" ? 7 : 6, drawn)
        .replace('<g data-share-route="">', '<g data-share-route="" opacity=".6">'));
      reveal(at, 1);
    }
    for (const [i, l] of placed.entries()) {
      const at = parts.length;
      const live = l.draw(l.size);
      if (l.accent) {
        parts.push(`<rect x="${M}" y="${f(l.y)}" width="${inner}" height="${f(l.h)}" fill="${theme.accent}"/>`);
        parts.push(textElement({ x: M + inner * .03, y: l.y + blockPad(l.size / k) * k + l.size * CAP, text: live.text, size: live.size, fill: onAccent, weight: 700, italic: true }));
      } else {
        parts.push(textElement({ x: M, y: l.y + l.size * CAP, text: live.text, size: live.size, fill: theme.ink, weight: 700, italic: true }));
      }
      reveal(at, 1 + i);
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
