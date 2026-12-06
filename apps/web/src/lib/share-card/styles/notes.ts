import { svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText } from "../text";
import { countFit, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

interface Profile { top: number; bar: number; tool: number; home: number; margin: number }
const PROFILE: Record<ShareSize, Profile> = {
  story: { top: 70, bar: 112, tool: 130, home: 44, margin: 56 },
  portrait: { top: 30, bar: 98, tool: 112, home: 30, margin: 48 },
  square: { top: 20, bar: 86, tool: 98, home: 22, margin: 44 },
};

const f = (v: number) => Math.round(v * 10) / 10;
const secs = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);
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

interface Block { h(s: number): number; draw(x: number, y: number, w: number, s: number): string }

export const notes: ShareStyle = {
  id: "notes",
  name: "Notes",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, backdrop } = model;
    const P = PROFILE[model.size];
    const M = P.margin, inner = width - 2 * M;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const onAccent = contrast(theme.accent, theme.background) >= contrast(theme.accent, theme.ink) ? theme.background : theme.ink;
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const paper = backdrop === "theme" ? 1 : .9;
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    // Share Video: the note header and blocks rise in one by one, then the pencil route draws, figures count and splits tick off as reached.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && splits ? distanceAt(splits, q) : q;
    const stats = [...model.hero, ...model.secondary].filter((m) => m.value !== "—");
    const parts: string[] = [];

    // Segment pace per split from the cumulative times and km marks.
    const rows = splits?.map((sp, i) => {
      const km = parseFloat(sp.label), prevKm = i ? parseFloat(splits[i - 1]!.label) : 0;
      const dt = secs(sp.time) - (i ? secs(splits[i - 1]!.time) : 0), dk = km - prevKm;
      return { km: String(Math.round(km * 100) / 100), label: sp.label.toLowerCase(), time: sp.time, pace: dt > 0 && dk > 0 ? clock(dt / dk) : "—" };
    }) ?? null;

    // ---- Blocks (heights linear in scale s) ----
    const bullets: Block = {
      h: (s) => stats.length * 66 * s,
      draw(x, y, w, s) {
        return stats.map((m, i) => {
          const base = y + i * 66 * s + 45 * s, fs = 42 * s;
          const name = m.label.charAt(0) + m.label.slice(1).toLowerCase();
          const nameFit = fitText(name, regular, fs, w * .5, measure, .6);
          const nameW = measure(nameFit.text, { ...regular, size: nameFit.size });
          const unit = m.unit;
          const unitW = unit ? measure(unit, { ...regular, size: fs * .62 }) + 8 * s : 0;
          const vx = x + 36 * s + nameW + 22 * s;
          const v = fitNumber(m.value, bold, fs * 1.05, Math.max(40, x + w - vx - unitW), measure);
          const vw = measure(v.text, { ...bold, size: v.size });
          const counted = countFit(v.text, momentK(model, m.metric, drawn), bold, v.size, measure);
          return `<circle cx="${f(x + 10 * s)}" cy="${f(base - 14 * s)}" r="${f(6.5 * s)}" fill="${theme.ink}"/>`
            + textElement({ x: x + 36 * s, y: base, text: nameFit.text, size: nameFit.size, fill: theme.muted, weight: 500 })
            + textElement({ x: vx, y: base, text: counted.text, size: counted.size, fill: theme.ink, weight: 700, italic: true })
            + (unit ? textElement({ x: vx + vw + 8 * s, y: base, text: unit, size: fs * .62, fill: theme.muted, weight: 500 }) : "");
        }).join("");
      },
    };
    const checklist: Block = {
      h: (s) => (rows?.length ?? 0) * 72 * s,
      draw(x, y, w, s) {
        return rows!.map((r, i) => {
          const cy = y + i * 72 * s + 36 * s, fs = 40 * s, rad = 20 * s;
          const timeFit = fitNumber(r.time, bold, fs, w * .4, measure);
          const timeW = measure(timeFit.text, { ...bold, size: timeFit.size });
          const label = fitText(`Reached ${r.label}`, regular, fs, w - 2 * rad - 44 * s - timeW, measure, .6);
          return fade(splitShown(splits!, drawn, i), `<circle cx="${f(x + rad)}" cy="${f(cy)}" r="${f(rad)}" fill="${theme.accent}"/>`
            + `<path d="M${f(x + rad * .5)} ${f(cy + rad * .04)}L${f(x + rad * .86)} ${f(cy + rad * .42)}L${f(x + rad * 1.5)} ${f(cy - rad * .42)}" fill="none" stroke="${onAccent}" stroke-width="${f(4.5 * s)}" stroke-linecap="round" stroke-linejoin="round"/>`
            + textElement({ x: x + 2 * rad + 20 * s, y: cy + fs * .34, text: label.text, size: label.size, fill: theme.ink, weight: 500 })
            + textElement({ x: x + w, y: cy + fs * .34, text: timeFit.text, size: timeFit.size, fill: theme.muted, weight: 700, italic: true, anchor: "end" }));
        }).join("");
      },
    };
    const table: Block = {
      h: (s) => ((rows?.length ?? 0) + 1) * 62 * s,
      draw(x, y, w, s) {
        const rh = 62 * s, fs = 33 * s, n = rows!.length + 1;
        const cols = [0, .26, .62, 1].map((k) => x + w * k);
        const line = `stroke="${theme.muted}" stroke-opacity=".55" stroke-width="${f(2 * s)}"`;
        let out = `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(n * rh)}" rx="${f(14 * s)}" fill="${theme.surface}" ${line}/>`;
        for (let i = 1; i < n; i++) out += `<path d="M${f(x)} ${f(y + i * rh)}H${f(x + w)}" ${line}/>`;
        for (const cx of [cols[1]!, cols[2]!]) out += `<path d="M${f(cx)} ${f(y)}V${f(y + n * rh)}" ${line}/>`;
        const cell = (c: number, r: number, text: string, num: boolean, fill: string) => {
          const maxW = cols[c + 1]! - cols[c]! - 28 * s;
          const t = num ? fitNumber(text, bold, fs, maxW, measure) : fitText(text, regular, fs * .85, maxW, measure, .6);
          return textElement({ x: cols[c]! + 14 * s, y: y + r * rh + rh * .5 + t.size * .34, text: t.text, size: t.size, fill, weight: num ? 700 : 500, italic: num });
        };
        ["KM", "TIME", "PACE /KM"].forEach((h, c) => { out += cell(c, 0, h, false, theme.muted); });
        rows!.forEach((r, i) => {
          const last = i === rows!.length - 1;
          out += fade(splitShown(splits!, drawn, i), [r.km, r.time, r.pace].map((v, c) => cell(c, i + 1, v, true, last ? accentInk : theme.ink)).join(""));
        });
        return out;
      },
    };
    const drawing: Block = {
      h: (s) => 440 * s,
      draw(x, y, w, s) {
        const box = { x, y: y + 10 * s, width: w, height: 420 * s };
        const rb = mapRouteBox(box, mapLayer(model));
        const pass = (b: typeof box, sw: number, o: number) => `<g opacity="${o}">${routeElements(route!, b, { line: accentInk, start: accentInk, end: accentInk }, sw, drawn)}</g>`;
        // Two offset passes read as a pencil going over the same line twice.
        return routeMap(route!, box, 8 * s, mapLayer(model)) + pass(rb, 8 * s, .85) + pass({ ...rb, x: rb.x + 3 * s, y: rb.y + 2 * s }, 3.5 * s, .55);
      },
    };

    const blocks: Block[] = [];
    if (stats.length) blocks.push(bullets);
    if (rows) blocks.push(checklist, table);
    if (route) blocks.push(drawing);

    // ---- Scale and column split ----
    const gap = 34, colGap = 44;
    const bodyTop = P.top + P.bar, bodyBottom = height - P.tool - P.home;
    const colH = (bs: Block[], s: number) => bs.reduce((a, b, i) => a + b.h(s) + (i ? gap * s : 0), 0);
    let k = blocks.length;
    if (model.size !== "story") {
      let best = colH(blocks, 1);
      for (let i = 1; i < blocks.length; i++) {
        const m = Math.max(colH(blocks.slice(0, i), 1), colH(blocks.slice(i), 1));
        if (m < best * .85) { best = m; k = i; }
      }
    }
    const left = blocks.slice(0, k), right = blocks.slice(k);
    const headH = 18 + 36 + 124 + 14, footH = model.brandMark ? 60 : 0;
    const need = headH + Math.max(colH(left, 1), colH(right, 1)) + footH + 20;
    const s = Math.max(.5, Math.min(1.25, (bodyBottom - bodyTop) / need));

    // ---- Paper ----
    parts.push(`<rect y="${bodyTop}" width="${width}" height="${bodyBottom - bodyTop}" fill="${theme.surface}" fill-opacity="${paper}"/>`);
    const pitch = 66 * s;
    for (let y = bodyTop + headH * s + pitch; y < bodyBottom - 4; y += pitch) parts.push(`<path d="M${M} ${f(y)}H${width - M}" stroke="${theme.muted}" stroke-opacity=".12" stroke-width="2"/>`);

    // ---- Top bar ----
    const cy = P.top + P.bar / 2;
    parts.push(`<rect width="${width}" height="${bodyTop}" fill="${theme.surface}" fill-opacity="${backdrop === "theme" ? 1 : .94}"/>`);
    parts.push(`<path d="M${M + 26} ${f(cy - 24)}L${M + 4} ${f(cy)}L${M + 26} ${f(cy + 24)}" fill="none" stroke="${accentInk}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`);
    parts.push(textElement({ x: M + 46, y: cy + 16, text: "Notes", size: 46, fill: accentInk, weight: 500 }));
    const ex = width - M - 28;
    parts.push(`<circle cx="${ex}" cy="${f(cy)}" r="27" fill="none" stroke="${accentInk}" stroke-width="5"/>${[-12, 0, 12].map((d) => `<circle cx="${ex + d}" cy="${f(cy)}" r="3.6" fill="${accentInk}"/>`).join("")}`);
    const sx = ex - 100;
    parts.push(`<path d="M${sx - 18} ${f(cy - 4)}V${f(cy + 24)}H${sx + 18}V${f(cy - 4)}M${sx - 7} ${f(cy - 4)}H${sx - 18}M${sx + 7} ${f(cy - 4)}H${sx + 18}M${sx} ${f(cy + 12)}V${f(cy - 30)}M${sx - 11} ${f(cy - 19)}L${sx} ${f(cy - 30)}L${sx + 11} ${f(cy - 19)}" fill="none" stroke="${accentInk}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);

    // ---- Toolbar ----
    const tTop = bodyBottom, tcy = tTop + P.tool / 2;
    parts.push(`<rect y="${tTop}" width="${width}" height="${height - tTop}" fill="${theme.surface}" fill-opacity="${backdrop === "theme" ? 1 : .94}"/>`);
    parts.push(`<path d="M0 ${tTop}H${width}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`);
    const g = 46, st = `fill="none" stroke="${accentInk}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"`;
    const c1 = width * .125, c2 = width * .375, c3 = width * .625, c4 = width * .875;
    parts.push(`<circle cx="${f(c1)}" cy="${f(tcy)}" r="${g * .5}" ${st}/><path d="M${f(c1 - g * .22)} ${f(tcy + 1)}L${f(c1 - g * .04)} ${f(tcy + g * .18)}L${f(c1 + g * .26)} ${f(tcy - g * .16)}" ${st}/>`);
    parts.push(`<rect x="${f(c2 - g * .62)}" y="${f(tcy - g * .38)}" width="${f(g * 1.24)}" height="${f(g * .86)}" rx="9" ${st}/><circle cx="${f(c2)}" cy="${f(tcy + g * .05)}" r="${f(g * .22)}" ${st}/><path d="M${f(c2 - g * .22)} ${f(tcy - g * .38)}L${f(c2 - g * .12)} ${f(tcy - g * .56)}H${f(c2 + g * .12)}L${f(c2 + g * .22)} ${f(tcy - g * .38)}" ${st}/>`);
    parts.push(`<g transform="translate(${f(c3)} ${f(tcy)}) rotate(40)"><rect x="${-g * .15}" y="${-g * .55}" width="${g * .3}" height="${g * .7}" rx="3" ${st}/><path d="M${-g * .15} ${g * .15}L0 ${g * .55}L${g * .15} ${g * .15}" ${st}/></g>`);
    parts.push(`<path d="M${f(c4 + g * .2)} ${f(tcy - g * .5)}H${f(c4 - g * .36)}Q${f(c4 - g * .52)} ${f(tcy - g * .5)} ${f(c4 - g * .52)} ${f(tcy - g * .34)}V${f(tcy + g * .34)}Q${f(c4 - g * .52)} ${f(tcy + g * .5)} ${f(c4 - g * .36)} ${f(tcy + g * .5)}H${f(c4 + g * .36)}Q${f(c4 + g * .52)} ${f(tcy + g * .5)} ${f(c4 + g * .52)} ${f(tcy + g * .34)}V${f(tcy)}" ${st}/><path d="M${f(c4 + g * .5)} ${f(tcy - g * .56)}L${f(c4 - g * .06)} ${f(tcy + g * .02)}" fill="none" stroke="${accentInk}" stroke-width="9" stroke-linecap="round"/>`);
    parts.push(`<rect x="${f((width - 320) / 2)}" y="${f(height - P.home / 2 - 5)}" width="320" height="10" rx="5" fill="${theme.ink}" fill-opacity=".5"/>`);

    // ---- Note header ----
    const headStart = parts.length;
    let y = bodyTop + 18 * s;
    if (model.date) parts.push(textElement({ x: width / 2, y: y + 28 * s, text: model.date, size: 28 * s, fill: theme.muted, weight: 500, anchor: "middle" }));
    y += 36 * s;
    const title = fitText(model.title, bold, 92 * s, inner, measure, .5);
    parts.push(textElement({ x: M, y: y + 92 * s, text: title.text, size: title.size, fill: theme.ink, weight: 700, italic: true }));
    y += 124 * s + 14 * s;
    parts.push(enter(progress, 0, parts.splice(headStart).join("")));

    // ---- Columns ----
    const two = right.length > 0 && left.length > 0;
    const colW = two ? (inner - colGap) / 2 : inner;
    let order = 0;
    const place = (bs: Block[], x: number) => {
      let cy2 = y;
      for (const b of bs) { order += 1; parts.push(enter(progress, order, b.draw(x, cy2, colW, s))); cy2 += b.h(s) + gap * s; }
    };
    place(left, M);
    place(right, two ? M + colW + colGap : M);

    if (model.brandMark) {
      const bm = fitText(model.brandMark, regular, 28 * s, inner, measure, .6);
      parts.push(textElement({ x: width / 2, y: bodyBottom - 22 * s, text: bm.text, size: bm.size, fill: theme.muted, weight: 500, anchor: "middle" }));
    }

    return svgDocument(model, ctx, parts.join(""));
  },
};
