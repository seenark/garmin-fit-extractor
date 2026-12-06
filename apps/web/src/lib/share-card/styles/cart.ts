import { svgDocument, textElement } from "../draw";
import type { MetricView } from "../metrics";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import { countFit, countUp, distanceAt, drawPhase, enter, fade, partialStroke, splitMark, splitShown, momentK } from "../video";
import type { ShareStyle } from "./index";

const TOP: Record<ShareSize, number> = { story: 56, portrait: 24, square: 0 };
const M = 32, G = 18, BAR = 112, HEAD = 60, PAD = 22, NR = 12;

const f = (v: number) => Math.round(v * 10) / 10;
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1).toLowerCase() : s);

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

interface Block { min: number; max: number; draw(y: number, h: number): string }

export const cart: ShareStyle = {
  id: "cart",
  name: "Cart",
  render(model: ShareCardModel, ctx): string {
    const { measure } = ctx;
    const { width, height, theme, size } = model;
    const regular = { weight: 500 as const, italic: false };
    const bold = { weight: 700 as const, italic: true };
    const onOf = (bg: string) => (contrast(bg, theme.background) >= contrast(bg, theme.ink) ? theme.background : theme.ink);
    const onAccent = onOf(theme.accent), onAccent2 = onOf(theme.accent2);
    const accentInk = contrast(theme.accent, theme.surface) >= 2.2 ? theme.accent : theme.ink;
    const tint = mix(theme.surface, theme.ink, .07);
    const route = model.route && model.route.length > 1 ? model.route : null;
    const splits = model.splits && model.splits.length > 0 ? model.splits : null;
    const dist = model.hero.find((m) => m.metric === "distance") ?? model.hero[0] ?? null;
    const timer = model.hero.find((m) => m.metric === "timer" && m !== dist) ?? null;
    const rest = [...model.hero.filter((m) => m !== dist && m !== timer), ...model.secondary];
    const tickets = rest.filter((m) => m.metric === "pace" || m.metric === "heartRate");
    const extras = rest.filter((m) => m.metric !== "pace" && m.metric !== "heartRate");
    const tp = TOP[size];
    // Share Video: the cards rise in one after another, then the tracker ticks off each split as the route draws and figures count.
    const progress = ctx.progress ?? 1;
    const q = drawPhase(progress);
    const drawn = q < 1 && splits ? distanceAt(splits, q) : q;
    const kOf = (m: MetricView) => momentK(model, m.metric, drawn);

    const withUnit = (v: MetricView, s: number, maxW: number) => {
      const unit = v.unit !== "" && v.value !== "—" ? v.unit : "";
      const uw = unit ? measure(unit, { ...regular, size: s * .4 }) + 8 : 0;
      const n = fitNumber(v.value, bold, s, maxW - uw, measure);
      const us = n.size * .4;
      const w = measure(n.text, { ...bold, size: n.size });
      return { n, unit, us, w, total: w + (unit ? measure(unit, { ...regular, size: us }) + 8 : 0) };
    };
    const card = (x: number, y: number, w: number, h: number) =>
      `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="24" fill="${theme.surface}" fill-opacity=".96" stroke="${theme.muted}" stroke-opacity=".28" stroke-width="2"/>`;
    const head = (x: number, y: number, label: string) =>
      `<rect x="${f(x + PAD)}" y="${f(y + HEAD / 2 - 14)}" width="7" height="28" rx="3.5" fill="${theme.accent}"/>`
      + textElement({ x: x + PAD + 22, y: y + HEAD / 2 + 10, text: label, size: 30, fill: theme.ink, weight: 700, italic: true });
    const check = (cx: number, cy: number, r: number, col: string) =>
      `<path d="M${f(cx - r * .45)} ${f(cy + r * .02)}L${f(cx - r * .1)} ${f(cy + r * .38)}L${f(cx + r * .5)} ${f(cy - r * .36)}" fill="none" stroke="${col}" stroke-width="${f(r * .26)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    const runner = (cx: number, cy: number, d: number, stroke: string) => {
      const p = (x: number, y: number) => `${f(cx + x * d)} ${f(cy + y * d)}`;
      const path = `M${p(.03, -.14)}L${p(-.04, .08)}M${p(0, -.08)}L${p(.16, -.02)}L${p(.22, -.13)}M${p(0, -.08)}L${p(-.14, -.01)}L${p(-.2, -.11)}M${p(-.04, .08)}L${p(.1, .16)}L${p(.08, .3)}M${p(-.04, .08)}L${p(-.14, .2)}L${p(-.27, .18)}`;
      return `<circle cx="${f(cx + .07 * d)}" cy="${f(cy - .26 * d)}" r="${f(d * .09)}" fill="${stroke}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="${f(d * .075)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    };
    const bolt = (cx: number, cy: number, s: number, fill: string) =>
      `<path d="M${f(cx + s * .1)} ${f(cy - s * .55)}L${f(cx - s * .38)} ${f(cy + s * .08)}H${f(cx - s * .04)}L${f(cx - s * .14)} ${f(cy + s * .55)}L${f(cx + s * .38)} ${f(cy - s * .1)}H${f(cx + s * .04)}Z" fill="${fill}" stroke="${fill}" stroke-width="${f(s * .06)}" stroke-linejoin="round"/>`;
    const glyph = (metric: string, cx: number, cy: number, s: number, col: string) => {
      if (metric === "heartRate") return `<path d="M${f(cx)} ${f(cy + s * .42)}C${f(cx - s * .75)} ${f(cy - .02 * s)} ${f(cx - s * .38)} ${f(cy - s * .6)} ${f(cx)} ${f(cy - s * .2)}C${f(cx + s * .38)} ${f(cy - s * .6)} ${f(cx + s * .75)} ${f(cy - .02 * s)} ${f(cx)} ${f(cy + s * .42)}Z" fill="${col}"/>`;
      return `<path d="M${f(cx - s * .5)} ${f(cy + s * .35)}A${f(s * .5)} ${f(s * .5)} 0 1 1 ${f(cx + s * .5)} ${f(cy + s * .35)}" fill="none" stroke="${col}" stroke-width="${f(s * .16)}" stroke-linecap="round"/><path d="M${f(cx)} ${f(cy + s * .2)}L${f(cx + s * .3)} ${f(cy - s * .2)}" stroke="${col}" stroke-width="${f(s * .16)}" stroke-linecap="round"/>`;
    };

    const build = (Wd: number): Block[] => {
      const x = M, inner = Wd - 2 * M, blocks: Block[] = [];

      // ---- Shipping tracker: one step per split ----
      if (splits) {
        const n = splits.length;
        const rowsN = n <= 6 ? 1 : n <= 16 ? Math.ceil(n / 6) : Math.ceil(n / 10);
        const per = Math.ceil(n / rowsN);
        blocks.push({
          min: HEAD + 16 + rowsN * 112, max: HEAD + 16 + rowsN * 150,
          draw(y, h) {
            const rowH = (h - HEAD - 16) / rowsN, cellW = (inner - 2 * PAD) / per;
            const ls = Math.min(...splits.map((s) => fitNumber(s.label, regular, 26, cellW - 6, measure).size));
            const ts = Math.min(...splits.map((s) => fitNumber(s.time, bold, 30, cellW - 6, measure).size));
            const out = [card(x, y, inner, h), head(x, y, "Splits")];
            out.push(textElement({ x: x + inner - PAD, y: y + HEAD / 2 + 10, text: splits[n - 1]!.label, size: 26, fill: accentInk, weight: 700, italic: true, anchor: "end" }));
            for (let r = 0; r < rowsN; r++) {
              const cells = splits.slice(r * per, (r + 1) * per);
              const top = y + HEAD + 8 + r * rowH + Math.max(0, (rowH - 110) / 2);
              const dy = top + 22, cx = (j: number) => x + PAD + cellW * (j + .5);
              if (cells.length > 1) {
                const first = r * per, lastIdx = first + cells.length - 1;
                const reach = drawn >= 1 ? 1 : Math.min(1, Math.max(0, (drawn - splitMark(splits, first)) / (splitMark(splits, lastIdx) - splitMark(splits, first))));
                out.push(`<path d="M${f(cx(0))} ${f(dy)}H${f(cx(cells.length - 1))}" stroke="${theme.accent}" stroke-width="6" stroke-linecap="round"${partialStroke(reach || 0)}/>`);
              }
              cells.forEach((s, j) => {
                const last = r * per + j === n - 1, rad = last ? 22 : 17;
                out.push(fade(splitShown(splits, drawn, r * per + j), `<circle cx="${f(cx(j))}" cy="${f(dy)}" r="${rad}" fill="${last ? theme.accent2 : theme.accent}" stroke="${theme.surface}" stroke-width="4"/>${check(cx(j), dy, rad, last ? onAccent2 : onAccent)}`
                  + textElement({ x: cx(j), y: dy + 52, text: s.label, size: ls, fill: theme.muted, weight: 500, anchor: "middle" })
                  + textElement({ x: cx(j), y: dy + 52 + ts * 1.15, text: s.time, size: ts, fill: theme.ink, weight: 700, italic: true, anchor: "middle" })));
              });
            }
            return out.join("");
          },
        });
      }

      // ---- Shop row + item row ----
      {
        const shopH = model.brandMark ? 76 : 0;
        blocks.push({
          min: shopH + 2 * PAD + 170, max: shopH + 2 * PAD + 270,
          draw(y, h) {
            const out = [card(x, y, inner, h)];
            if (model.brandMark) {
              const cy = y + shopH / 2 + 4, sx = x + PAD;
              out.push(`<path d="M${f(sx)} ${f(cy - 4)}V${f(cy + 18)}H${f(sx + 36)}V${f(cy - 4)}M${f(sx - 3)} ${f(cy - 4)}L${f(sx + 4)} ${f(cy - 18)}H${f(sx + 32)}L${f(sx + 39)} ${f(cy - 4)}Z" fill="none" stroke="${theme.ink}" stroke-width="4" stroke-linejoin="round"/>`);
              const tag = "Finisher", tagS = 20, tagW = measure(tag, { ...regular, size: tagS }) + 22;
              const nx = sx + 56, nameW = inner - PAD - 56 - tagW - 12 - 40 - PAD;
              const nm = fitText(model.brandMark, regular, 30, nameW, measure, .6);
              const nw = measure(nm.text, { ...regular, size: nm.size });
              out.push(textElement({ x: nx, y: cy + 10, text: nm.text, size: nm.size, fill: theme.ink, weight: 500 }));
              out.push(`<rect x="${f(nx + nw + 12)}" y="${f(cy - 15)}" width="${f(tagW)}" height="30" rx="7" fill="${theme.accent}"/>`
                + textElement({ x: nx + nw + 12 + tagW / 2, y: cy + 7, text: tag, size: tagS, fill: onAccent, weight: 500, anchor: "middle" }));
              out.push(`<path d="M${f(x + inner - PAD - 14)} ${f(cy - 14)}L${f(x + inner - PAD)} ${f(cy)}L${f(x + inner - PAD - 14)} ${f(cy + 14)}" fill="none" stroke="${theme.muted}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);
              out.push(`<path d="M${f(x + PAD)} ${f(y + shopH)}H${f(x + inner - PAD)}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`);
            }
            const S = h - shopH - 2 * PAD, tx = x + PAD, ty = y + shopH + PAD;
            out.push(`<rect x="${f(tx)}" y="${f(ty)}" width="${f(S)}" height="${f(S)}" rx="16" fill="${tint}" stroke="${theme.muted}" stroke-opacity=".3" stroke-width="2"/>`);
            const rbox = { x: tx + 14, y: ty + 14, width: S - 28, height: S - 28 }, rsw = Math.max(7, S / 28);
            out.push(route
              ? routeMap(route, rbox, rsw, mapLayer(model)) + routeElements(route, mapRouteBox(rbox, mapLayer(model)), { line: accentInk, start: theme.muted, end: theme.accent2, rim: theme.surface }, rsw, drawn)
              : `<circle cx="${f(tx + S / 2)}" cy="${f(ty + S / 2)}" r="${f(S * .34)}" fill="${theme.accent}"/>${runner(tx + S / 2, ty + S / 2, S * .6, onAccent)}`);
            const ix = tx + S + 24, iw = x + inner - PAD - ix;
            const t = fitText(model.title, regular, 38, iw, measure, .55);
            out.push(textElement({ x: ix, y: ty + 36, text: t.text, size: t.size, fill: theme.ink, weight: 500 }));
            if (dist) {
              const txtOf = (counted: boolean) => `${cap(dist.label)}: ${counted ? countUp(dist.value, momentK(model, dist.metric, drawn)) : dist.value}${dist.unit && dist.value !== "—" ? ` ${dist.unit}` : ""}`;
              const txt = txtOf(false);
              const v = fitText(txt, regular, 26, iw - 28, measure, .55);
              const vw = measure(v.text, { ...regular, size: v.size }) + 28;
              out.push(`<rect x="${f(ix)}" y="${f(ty + 56)}" width="${f(vw)}" height="${f(v.size * 1.6)}" rx="8" fill="${tint}"/>`
                + textElement({ x: ix + 14, y: ty + 56 + v.size * 1.15, text: q < 1 && v.text === txt ? txtOf(true) : v.text, size: v.size, fill: theme.muted, weight: 500 }));
            }
            out.push(textElement({ x: x + inner - PAD, y: ty + S - 4, text: "x1", size: 32, fill: theme.muted, weight: 500, anchor: "end" }));
            return out.join("");
          },
        });
      }

      // ---- Voucher tickets: pace + heart rate ----
      if (tickets.length > 0) {
        const m = tickets.length, gap = 14, w = (inner - (m - 1) * gap) / m;
        blocks.push({
          min: 120, max: 150,
          draw(y, h) {
            const out: string[] = [];
            tickets.forEach((v, i) => {
              const tx = x + i * (w + gap), stub = Math.min(h * .78, w * .3), dx = tx + stub, r = 16;
              const path = `M${f(tx + r)} ${f(y)}H${f(dx - NR)}A${NR} ${NR} 0 0 0 ${f(dx + NR)} ${f(y)}H${f(tx + w - r)}A${r} ${r} 0 0 1 ${f(tx + w)} ${f(y + r)}V${f(y + h - r)}A${r} ${r} 0 0 1 ${f(tx + w - r)} ${f(y + h)}H${f(dx + NR)}A${NR} ${NR} 0 0 0 ${f(dx - NR)} ${f(y + h)}H${f(tx + r)}A${r} ${r} 0 0 1 ${f(tx)} ${f(y + h - r)}V${f(y + r)}A${r} ${r} 0 0 1 ${f(tx + r)} ${f(y)}Z`;
              const id = `cart-v${i}`;
              out.push(`<clipPath id="${id}"><rect x="${f(tx - 2)}" y="${f(y - 2)}" width="${f(stub + 2)}" height="${f(h + 4)}"/></clipPath>`);
              out.push(`<path d="${path}" fill="${mix(theme.surface, theme.accent, .14)}" stroke="${theme.accent}" stroke-width="2.5"/>`);
              out.push(`<path d="${path}" fill="${theme.accent}" clip-path="url(#${id})"/>`);
              out.push(`<path d="M${f(dx)} ${f(y + NR + 8)}V${f(y + h - NR - 8)}" stroke="${theme.accent}" stroke-width="3" stroke-dasharray="7 7"/>`);
              out.push(glyph(v.metric, tx + stub / 2, y + h / 2, Math.min(stub * .5, h * .4), onAccent));
              const bx = dx + 20, bw = tx + w - 16 - bx, ls = Math.min(24, h * .2);
              const lab = fitText(v.label, regular, ls, bw, measure, .6);
              const val = withUnit(v, h * .4, bw);
              out.push(textElement({ x: bx, y: y + h * .32, text: lab.text, size: lab.size, fill: theme.muted, weight: 500 }));
              const base = y + h * .78;
              const live = countFit(val.n.text, kOf(v), bold, val.n.size, measure);
              out.push(textElement({ x: bx, y: base, text: live.text, size: live.size, fill: theme.ink, weight: 700, italic: true }));
              if (val.unit) out.push(textElement({ x: bx + val.w + 8, y: base, text: val.unit, size: val.us, fill: theme.muted, weight: 500 }));
            });
            return out.join("");
          },
        });
      }

      // ---- Flash countdown tiles: time ----
      if (timer) {
        const partsOf = (value: string) => value.includes(":") ? value.split(":").map((p) => p.padStart(2, "0")) : [value];
        const parts = partsOf(timer.value);
        blocks.push({
          min: HEAD + 100 + 22, max: HEAD + 170 + 22,
          draw(y, h) {
            const out = [card(x, y, inner, h)];
            out.push(`<circle cx="${f(x + PAD + 16)}" cy="${f(y + HEAD / 2)}" r="22" fill="${theme.accent}"/>${bolt(x + PAD + 16, y + HEAD / 2, 28, onAccent)}`);
            out.push(textElement({ x: x + PAD + 52, y: y + HEAD / 2 + 10, text: timer.label, size: 30, fill: theme.ink, weight: 700, italic: true }));
            const bh = h - HEAD - 30, cg = 34, p = parts.length, counted = partsOf(countUp(timer.value, momentK(model, timer.metric, drawn)));
            const bw = Math.min(260, (inner - 2 * PAD - (p - 1) * cg) / p);
            const tot = p * bw + (p - 1) * cg, sx = x + (inner - tot) / 2, by = y + HEAD + 8;
            const sz = Math.min(...parts.map((t) => fitNumber(t, bold, bh * .66, bw - 20, measure).size));
            parts.forEach((t, i) => {
              const bx = sx + i * (bw + cg);
              out.push(`<rect x="${f(bx)}" y="${f(by)}" width="${f(bw)}" height="${f(bh)}" rx="16" fill="${theme.ink}"/>`);
              out.push(`<path d="M${f(bx)} ${f(by + bh / 2)}H${f(bx + bw)}" stroke="${theme.surface}" stroke-opacity=".22" stroke-width="3"/>`);
              const live = counted[i] ?? t, liveW = measure(live, { ...bold, size: sz }), finalW = measure(t, { ...bold, size: sz });
              out.push(textElement({ x: bx + bw / 2, y: by + bh / 2 + sz * .36, text: live, size: liveW > finalW ? sz * finalW / liveW : sz, fill: theme.surface, weight: 700, italic: true, anchor: "middle" }));
              if (i < p - 1) {
                const mx = bx + bw + cg / 2;
                out.push(`<circle cx="${f(mx)}" cy="${f(by + bh / 2 - 14)}" r="5.5" fill="${theme.ink}"/><circle cx="${f(mx)}" cy="${f(by + bh / 2 + 14)}" r="5.5" fill="${theme.ink}"/>`);
              }
            });
            return out.join("");
          },
        });
      }

      // ---- Order summary ----
      {
        const rows: [string, string, string][] = [];
        if (timer) rows.push(["Time", timer.value, countUp(timer.value, momentK(model, timer.metric, drawn))]);
        for (const m of extras) { const tail = m.unit && m.value !== "—" ? ` ${m.unit}` : ""; rows.push([cap(m.label), `${m.value}${tail}`, `${countUp(m.value, kOf(m))}${tail}`]); }
        if (splits) rows.push(["Splits", String(splits.length), String(splits.filter((_, i) => splitShown(splits, drawn, i) >= 1).length)]);
        const RH = 52;
        blocks.push({
          min: HEAD + rows.length * RH + 20 + 104 + 12, max: HEAD + rows.length * RH + 20 + 170 + 12,
          draw(y, h) {
            const out = [card(x, y, inner, h), head(x, y, "Run summary")];
            rows.forEach(([k, , v], i) => {
              const by = y + HEAD + i * RH + RH * .66;
              out.push(textElement({ x: x + PAD, y: by, text: k, size: 28, fill: theme.muted, weight: 500 }));
              out.push(textElement({ x: x + inner - PAD, y: by, text: v, size: 30, fill: theme.ink, weight: 700, italic: true, anchor: "end" }));
            });
            const dy = y + HEAD + rows.length * RH + 10;
            out.push(`<path d="M${f(x + PAD)} ${f(dy)}H${f(x + inner - PAD)}" stroke="${theme.muted}" stroke-opacity=".5" stroke-width="2.5" stroke-dasharray="9 8"/>`);
            if (dist) {
              const ty = dy + 10, tH = y + h - 12 - ty, label = dist.metric === "distance" ? "Total distance" : `Total ${dist.label.toLowerCase()}`, ls = 30;
              const lw = measure(label, { ...regular, size: ls }) + 24;
              const v = withUnit(dist, Math.min(tH * .78, 150), inner - 2 * PAD - lw);
              const base = ty + tH / 2 + v.n.size * .36;
              out.push(textElement({ x: x + PAD, y: ty + tH / 2 + ls * .34, text: label, size: ls, fill: theme.ink, weight: 500 }));
              const live = countFit(v.n.text, momentK(model, dist.metric, drawn), bold, v.n.size, measure);
              out.push(textElement({ x: x + inner - PAD - (v.unit ? measure(v.unit, { ...regular, size: v.us }) + 8 : 0), y: base, text: live.text, size: live.size, fill: accentInk, weight: 700, italic: true, anchor: "end" }));
              if (v.unit) out.push(textElement({ x: x + inner - PAD, y: base, text: v.unit, size: v.us, fill: theme.muted, weight: 500, anchor: "end" }));
            }
            return out.join("");
          },
        });
      }
      return blocks;
    };

    // Heights do not depend on width, so size once at design width, then rebuild at the scaled width.
    const probe = build(width);
    const fixed = tp + BAR + G + (probe.length + 1) * G + (size === "story" ? 40 : 0);
    const k = Math.min(1, height / (fixed + probe.reduce((s, b) => s + b.min, 0)));
    const Wd = width / k, Hd = height / k;
    const blocks = build(Wd);
    const mins = blocks.map((b) => b.min);
    const caps = blocks.map((b) => b.max - b.min);
    let slack = Hd - fixed - mins.reduce((s, v) => s + v, 0);
    const capSum = caps.reduce((s, v) => s + v, 0);
    const heights = [...mins];
    if (slack > 0 && capSum > 0) {
      const add = Math.min(slack, capSum);
      caps.forEach((c, i) => { heights[i]! += add * c / capSum; });
      slack -= add;
    }
    const gap = G + Math.max(0, slack) / (blocks.length + 1);

    const out: string[] = [];
    // Header bar
    const barBottom = tp + BAR, cy = tp + BAR / 2;
    out.push(`<rect width="${f(Wd)}" height="${barBottom}" fill="${theme.accent}"/>`);
    out.push(`<path d="M${M + 26} ${f(cy - 24)}L${M + 4} ${f(cy)}L${M + 26} ${f(cy + 24)}" fill="none" stroke="${onAccent}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`);
    const dateW = model.date ? measure(model.date, { ...regular, size: 28 }) : 0;
    const tx = M + 66, tfit = fitText("Run Complete", bold, 46, Wd - M - tx - (dateW ? dateW + 40 : 0) - M, measure, .6);
    out.push(textElement({ x: tx, y: cy + tfit.size * .34, text: tfit.text, size: tfit.size, fill: onAccent, weight: 700, italic: true }));
    if (model.date) out.push(textElement({ x: Wd - M, y: cy + 10, text: model.date, size: 28, fill: onAccent, weight: 500, anchor: "end" }));

    let y = barBottom + gap;
    blocks.forEach((b, i) => { out.push(enter(progress, i, b.draw(y, heights[i]!))); y += heights[i]! + gap; });

    return svgDocument(model, ctx, `<g transform="scale(${k.toFixed(4)})">${out.join("")}</g>`);
  },
};
