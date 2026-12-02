import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { routeElements } from "./parts/route";
import { fitNumber, fitText } from "../text";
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
      infoParts.push(`<path d="M${f(ix)} ${f(top)}H${f(ix + iw)}" stroke="${sub}" stroke-opacity=".45" stroke-width="3"/>`);
      for (const [i, s] of splits.entries()) {
        const x = ix + (i % cols) * cw, y = top + Math.floor(i / cols) * ch;
        const last = i === splits.length - 1;
        infoParts.push(tracked(s.label, x, y + ch * .36, ms * .85));
        const t = fitNumber(s.time, bold, P.split, cw - 14, measure);
        infoParts.push(textElement({ x, y: y + ch * .36 + t.size * .95 + 6, text: t.text, size: t.size, fill: last ? (flat ? theme.accent : theme.ink) : theme.ink, weight: 700, italic: true }));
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
        infoParts.push(textElement({ x: nx, y: top + ms * .9 + num.size * 1.05 + 8, text: num.text, size: num.size, fill: theme.ink, weight: 700, italic: true }));
        if (unit) infoParts.push(textElement({ x: nx + measure(num.text, { ...bold, size: num.size }) + 4, y: top + ms * .9 + num.size * 1.05 + 8, text: unit, size: unitSize, fill: sub, weight: 500 }));
      }
      infoH += ch;
      b = top - P.gap * .5;
    }
    if (infoH > 0 && !flat) {
      const top = b + P.gap * .5 - pad * .6, bottom = height - M - tagH - P.gap + pad * .6;
      parts.push(`<rect x="${M}" y="${f(top)}" width="${inner}" height="${f(bottom - top)}" rx="${f(ms)}" fill="${theme.surface}" fill-opacity=".88"/>`);
    }
    parts.push(...infoParts);
    const regionBottom = b - P.gap * .5;

    // ---- Headline stack ----
    const lines: { text: string; accent: boolean }[] = heroLines.map((m) => ({ text: m.value === "—" ? "—" : `${m.value} ${m.unit}`.trim().toUpperCase(), accent: false }));
    lines.push({ text: "DONE.", accent: true });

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
    if (!flat) for (const l of placed) if (!l.accent) parts.push(`<rect x="${f(M - ms * .5)}" y="${f(l.y - ms * .5)}" width="${f(inner + ms)}" height="${f(l.h + ms)}" fill="${theme.surface}" fill-opacity=".82"/>`);
    if (route) {
      parts.push(routeElements(route, { x: M, y: regionTop, width: inner, height: avail }, { line: theme.ink, start: theme.ink, end: theme.accent, rim: theme.background }, model.size === "story" ? 7 : 6)
        .replace('<g data-share-route="">', '<g data-share-route="" opacity=".6">'));
    }
    for (const l of placed) {
      if (l.accent) {
        parts.push(`<rect x="${M}" y="${f(l.y)}" width="${inner}" height="${f(l.h)}" fill="${theme.accent}"/>`);
        parts.push(textElement({ x: M + inner * .03, y: l.y + blockPad(l.size / k) * k + l.size * CAP, text: l.text, size: l.size, fill: onAccent, weight: 700, italic: true }));
      } else {
        parts.push(textElement({ x: M, y: l.y + l.size * CAP, text: l.text, size: l.size, fill: theme.ink, weight: 700, italic: true }));
      }
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
