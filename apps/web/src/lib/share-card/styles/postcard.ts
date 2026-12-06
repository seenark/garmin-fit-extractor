import { escapeXml, svgDocument, textElement } from "../draw";
import type { ShareCardModel } from "../model";
import type { ShareSize } from "../options";
import type { ShareRenderContext } from "./index";
import { mapLayer } from "./parts/map";
import { mapRouteBox, routeElements, routeMap } from "./parts/route";
import { fitNumber, fitText, type TextMeasure } from "../text";
import type { ShareStyle } from "./index";
import { countFit, distanceAt, drawPhase, enter, fade, splitShown, momentK } from "../video";

const PROFILE: Record<ShareSize, { cardW: number; top: number; bottom: number; gap: number; backH: number; pad: number; tall: boolean }> = {
  story: { cardW: 940, top: 110, bottom: 110, gap: 54, backH: 640, pad: 54, tall: true },
  portrait: { cardW: 960, top: 66, bottom: 66, gap: 44, backH: 580, pad: 46, tall: false },
  square: { cardW: 980, top: 40, bottom: 40, gap: 44, backH: 450, pad: 40, tall: false },
};
const FRONT_ANGLE = -2, BACK_ANGLE = -1.2;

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

const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

/** Per-split pace in seconds/km from the cumulative labels/times; null when the labels do not parse. */
function segmentPaces(splits: NonNullable<ShareCardModel["splits"]>): number[] | null {
  let km = 0, time = 0;
  const out: number[] = [];
  for (const split of splits) {
    const nextKm = parseFloat(split.label), nextTime = seconds(split.time);
    if (!(nextKm > km) || !Number.isFinite(nextTime) || nextTime < time) return null;
    out.push((nextTime - time) / (nextKm - km));
    km = nextKm; time = nextTime;
  }
  return out;
}
const clock = (total: number) => `${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}`;

/** Title as one line, or two balanced word lines sharing one size; Thai (no spaces) shrinks then ellipsizes. */
function wrapTitle(title: string, maxWidth: number, size: number, measure: TextMeasure): { lines: string[]; size: number } {
  const font = { weight: 700 as const, italic: true };
  const words = title.split(/\s+/).filter(Boolean);
  if (measure(title, { ...font, size }) <= maxWidth || words.length < 2) {
    const one = fitText(title, font, size, maxWidth, measure, .45);
    return { lines: [one.text], size: one.size };
  }
  let best: [string, string] | null = null, bestWidth = Infinity;
  for (let cut = 1; cut < words.length; cut += 1) {
    const pair: [string, string] = [words.slice(0, cut).join(" "), words.slice(cut).join(" ")];
    const widest = Math.max(...pair.map((line) => measure(line, { ...font, size })));
    if (widest < bestWidth) { best = pair; bestWidth = widest; }
  }
  const fitted = best!.map((line) => fitText(line, font, size, maxWidth, measure, .5));
  const common = Math.min(...fitted.map((line) => line.size));
  return { lines: fitted.map((line) => line.text), size: common };
}

function wave(x0: number, x1: number, y: number, amp: number, length: number): string {
  const count = Math.max(1, Math.ceil((x1 - x0) / (length / 2)));
  return `M${f(x0)} ${f(y)}q${f(length / 4)} ${f(-amp)} ${f(length / 2)} 0` + `t${f(length / 2)} 0`.repeat(count - 1);
}

/** Perforated stamp edge: card-coloured holes punched along all four sides. */
function perforation(x: number, y: number, w: number, h: number, radius: number): string {
  const along = (length: number) => Math.max(2, Math.round(length / (radius * 2.7)));
  const hole = (cx: number, cy: number) => `M${f(cx - radius)} ${f(cy)}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0`;
  let d = "";
  const nx = along(w), ny = along(h);
  for (let i = 0; i <= nx; i += 1) d += hole(x + i * w / nx, y) + hole(x + i * w / nx, y + h);
  for (let i = 1; i < ny; i += 1) d += hole(x, y + i * h / ny) + hole(x + w, y + i * h / ny);
  return d;
}

type MetricView = ShareCardModel["hero"][number];

function render(model: ShareCardModel, { measure, fontFaceCss, progress = 1 }: ShareRenderContext): string {
  const { theme, width, height, title, date, route, splits, brandMark, hero, secondary } = model;
  const p = PROFILE[model.size];
  const t = (x: number, y: number, text: string, size: number, fill: string, weight: 500 | 700 = 500, anchor: "start" | "middle" | "end" = "start") =>
    textElement({ x, y, text, size, fill, weight, italic: weight === 700, anchor });
  const onAccent = contrast(theme.accent, "#ffffff") >= contrast(theme.accent, "#111111") ? "#ffffff" : "#111111";
  // Share Video: the front then the back card rise in during the intro; then the route draws at the run's real pace, numbers count and split lines appear.
  const q = drawPhase(progress);
  const drawn = q < 1 && model.splits ? distanceAt(model.splits, q) : q;

  const rows = [...hero.slice(1), ...secondary];
  const paces = splits ? segmentPaces(splits) : null;
  const hasBack = rows.length > 0 || (splits?.length ?? 0) > 0;
  const x0 = (width - p.cardW) / 2;
  const avail = height - p.top - p.bottom;
  const frontH = hasBack ? avail - p.gap - p.backH : avail;
  const backH = p.backH;
  const frontY = p.top, backY = p.top + frontH + p.gap;

  // ---- front: headline, stamp, postmark, cancellation waves ----
  const front = (w: number, h: number): string => {
    const out: string[] = [];
    const pad = p.pad;
    const stampH0 = p.tall ? 0 : h - 2 * pad;
    const stampW = p.tall ? w * .74 : Math.min(stampH0 * .78, w * .4);
    const greetSize = p.tall ? 54 : model.size === "square" ? 34 : 40;
    const titleSize = p.tall ? 132 : model.size === "square" ? 92 : 96;
    const headW = p.tall ? w - 2 * pad : w - 2 * pad - stampW - 40;
    const head = wrapTitle(title, headW, titleSize, measure);
    const greet = fitText("Greetings from", { weight: 500, italic: false }, greetSize, headW, measure, .6);
    out.push(t(pad, pad + greet.size * .85, greet.text, greet.size, theme.muted));
    const titleTop = pad + greet.size * 1.3;
    head.lines.forEach((line, index) => out.push(t(pad, titleTop + head.size * (.85 + index * 1.02), line, head.size, theme.ink, 700)));
    const headBottom = titleTop + head.size * (.85 + (head.lines.length - 1) * 1.02) + head.size * .2;

    const stampY = p.tall ? headBottom + 34 : pad;
    const stampH = p.tall ? h - stampY - pad : stampH0;
    const stampX = w - pad - stampW;

    // postmark geometry first: the waves run from the card edge into it
    const r = Math.min(stampW * .4, stampH * .3, p.tall ? 170 : 150);
    const pcx = stampX + stampW * .04, pcy = Math.min(stampY + stampH * .74, h - 16 - r);

    const lines = [0, 1, 2, 3].map((i) => `<path d="${wave(pad, pcx, pcy - 54 + i * 36, 7, 46)}" fill="none" stroke="${theme.accent2}" stroke-width="4" stroke-linecap="round" opacity=".85"/>`);
    out.push(lines.join(""));

    // stamp
    const inset = 18;
    const caption = hero[0]?.label ?? "";
    const stamp: string[] = [
      `<g transform="rotate(1.6 ${f(stampX + stampW / 2)} ${f(stampY + stampH / 2)})">`,
      `<rect x="${f(stampX)}" y="${f(stampY)}" width="${f(stampW)}" height="${f(stampH)}" fill="${theme.accent}"/>`,
      `<path d="${perforation(stampX, stampY, stampW, stampH, 9)}" fill="${theme.surface}"/>`,
      `<rect x="${f(stampX + inset)}" y="${f(stampY + inset)}" width="${f(stampW - 2 * inset)}" height="${f(stampH - 2 * inset)}" fill="none" stroke="${onAccent}" stroke-opacity=".6" stroke-width="3"/>`,
    ];
    const innerX = stampX + inset + 14, innerY = stampY + inset + 14, innerW = stampW - 2 * (inset + 14);
    const capSize = Math.min(30, stampH * .07);
    const routeH = stampH - 2 * (inset + 14) - capSize * 1.8;
    if (route && route.length > 1) {
      const sw = Math.max(8, Math.min(innerW, routeH) * .035);
      const map = mapLayer(model), routeBox = { x: innerX, y: innerY, width: innerW, height: routeH };
      const layer = map && { ...map, ink: onAccent, muted: onAccent };
      stamp.push(routeMap(route, routeBox, sw, layer));
      stamp.push(routeElements(route, mapRouteBox(routeBox, layer), { line: onAccent, start: onAccent, end: onAccent, rim: theme.accent }, sw, drawn));
    } else {
      const cx = stampX + stampW / 2, cy = innerY + routeH / 2;
      for (let ring = 1; ring <= 6; ring += 1) stamp.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(Math.min(innerW, routeH) / 12 * ring)}" fill="none" stroke="${onAccent}" stroke-opacity=".5" stroke-width="3"/>`);
    }
    if (caption) {
      const cap = fitText(caption, { weight: 700, italic: true }, capSize, innerW, measure, .6);
      stamp.push(t(stampX + stampW - inset - 14, stampY + stampH - inset - 14 - capSize * .1, cap.text, cap.size, onAccent, 700, "end"));
    }
    stamp.push("</g>");
    out.push(stamp.join(""));

    // postmark
    const rb = r * .7, circ = 2 * Math.PI * rb;
    const token = date ?? hero[0]?.label ?? title;
    let ringSize = r * .2;
    const unit = `${token} • `;
    const k = Math.max(1, Math.round(circ / measure(unit, { weight: 500, italic: false, size: ringSize })));
    const ringText = unit.repeat(k);
    const natural = measure(ringText, { weight: 500, italic: false, size: ringSize });
    if (natural > circ) ringSize *= circ / natural * .98;
    const spacing = (circ - measure(ringText, { weight: 500, italic: false, size: ringSize })) / [...ringText].length;
    const main = hero[0];
    const inner = r * .6;
    const value = main ? fitNumber(main.value, { weight: 700, italic: true }, r * .52, inner * 1.6, measure) : null;
    const mark = [
      `<g transform="rotate(-12 ${f(pcx)} ${f(pcy)})">`,
      `<circle cx="${f(pcx)}" cy="${f(pcy)}" r="${f(r)}" fill="${theme.surface}" fill-opacity=".93" stroke="${theme.accent2}" stroke-width="5"/>`,
      `<circle cx="${f(pcx)}" cy="${f(pcy)}" r="${f(inner)}" fill="none" stroke="${theme.accent2}" stroke-width="3"/>`,
      `<path id="pc-ring" d="M${f(pcx - rb)} ${f(pcy)}a${f(rb)} ${f(rb)} 0 1 1 ${f(rb * 2)} 0a${f(rb)} ${f(rb)} 0 1 1 ${f(-rb * 2)} 0" fill="none"/>`,
      `<text font-family="Kanit, sans-serif" font-size="${f(ringSize)}" font-weight="500" letter-spacing="${f(spacing)}" fill="${theme.ink}"><textPath href="#pc-ring">${escapeXml(ringText)}</textPath></text>`,
    ];
    if (value && main) {
      const hasUnit = main.value !== "—" && main.unit;
      const counted = countFit(value.text, momentK(model, main.metric, drawn), { weight: 700, italic: true }, value.size, measure);
      mark.push(t(pcx, pcy + (hasUnit ? value.size * .22 : value.size * .35), counted.text, counted.size, theme.ink, 700, "middle"));
      if (hasUnit) mark.push(t(pcx, pcy + inner * .72, main.unit, r * .2, theme.muted, 500, "middle"));
    }
    mark.push("</g>");
    out.push(mark.join(""));
    return out.join("");
  };

  // ---- back: splits as a ruled message, stats as address lines ----
  const back = (w: number, h: number): string => {
    const out: string[] = [];
    const pad = p.pad;
    const footer = brandMark ? 44 : 0;
    const top = pad, bottom = h - pad - footer;
    const boxH = bottom - top;
    const split = splits && splits.length > 0 && rows.length > 0;
    const mid = w / 2;
    const rule = (x1: number, x2: number, y: number) => `<line x1="${f(x1)}" y1="${f(y)}" x2="${f(x2)}" y2="${f(y)}" stroke="${theme.ink}" stroke-opacity=".28" stroke-width="2.5"/>`;

    if (rows.length > 0) {
      const ax1 = split ? mid + 30 : pad, ax2 = w - pad;
      const rowH = boxH / rows.length;
      rows.forEach((row: MetricView, index) => {
        const y = top + (index + 1) * rowH - 12;
        const hasUnit = row.value !== "—" && row.unit;
        const labelSize = Math.min(32, rowH * .26), unitSize = Math.min(34, rowH * .28);
        const valueMax = Math.min(rowH * .56, 86);
        const label = fitText(row.label, { weight: 500, italic: false }, labelSize, (ax2 - ax1) * .34, measure, .6);
        const labelW = measure(label.text, { weight: 500, italic: false, size: label.size });
        const unitW = hasUnit ? measure(row.unit, { weight: 500, italic: false, size: unitSize }) + 10 : 0;
        const value = fitNumber(row.value, { weight: 700, italic: true }, valueMax, ax2 - ax1 - labelW - unitW - 24, measure);
        out.push(rule(ax1, ax2, y + 10));
        out.push(t(ax1, y - 2, label.text, label.size, theme.muted));
        if (hasUnit) out.push(t(ax2, y - 2, row.unit, unitSize, theme.muted, 500, "end"));
        const counted = countFit(value.text, momentK(model, row.metric, drawn), { weight: 700, italic: true }, value.size, measure);
        out.push(t(ax2 - unitW, y - 2, counted.text, counted.size, theme.ink, 700, "end"));
      });
    }

    if (splits && splits.length > 0) {
      const bx1 = pad, bx2 = split ? mid - 30 : w - pad;
      const maxRows = Math.max(1, Math.floor(boxH / 48));
      const cols = Math.ceil(splits.length / maxRows), perCol = Math.ceil(splits.length / cols);
      const rowH = boxH / perCol, colW = (bx2 - bx1 - (cols - 1) * 28) / cols;
      splits.forEach((entry, index) => {
        const col = Math.floor(index / perCol), row = index % perCol;
        const cx1 = bx1 + col * (colW + 28), cx2 = cx1 + colW;
        const y = top + (row + 1) * rowH - 12;
        const labelSize = Math.min(32, rowH * .3);
        const time = fitNumber(entry.time, { weight: 700, italic: true }, Math.min(rowH * .46, 60), colW * .5, measure);
        const line = [rule(cx1, cx2, y + 10), t(cx1, y - 2, entry.label, labelSize, theme.muted), t(cx2, y - 2, time.text, time.size, theme.ink, 700, "end")];
        const pace = paces?.[index];
        if (cols === 1 && pace !== undefined) {
          const paceSize = Math.min(28, rowH * .26), text = `${clock(pace)} /KM`;
          const paceEnd = cx2 - measure(entry.time, { weight: 700, italic: true, size: time.size }) - 22;
          const free = paceEnd - cx1 - measure(entry.label, { weight: 500, italic: false, size: labelSize }) - 14;
          if (measure(text, { weight: 500, italic: false, size: paceSize }) <= free) line.push(t(paceEnd, y - 2, text, paceSize, theme.muted, 500, "end"));
        }
        out.push(fade(splitShown(splits, drawn, index), line.join("")));
      });
    }

    if (split) out.push(`<line x1="${f(mid)}" y1="${f(top)}" x2="${f(mid)}" y2="${f(bottom)}" stroke="${theme.ink}" stroke-opacity=".28" stroke-width="2.5"/>`);
    if (brandMark) {
      const brand = fitText(brandMark, { weight: 500, italic: false }, 26, w - 2 * pad, measure, .6);
      out.push(t(w / 2, h - pad + 4, brand.text, brand.size, theme.muted, 500, "middle"));
    }
    return out.join("");
  };

  const card = (y: number, h: number, angle: number, draw: (w: number, h: number) => string) => {
    const transform = `translate(${f(x0 + p.cardW / 2)} ${f(y + h / 2)}) rotate(${angle})`;
    return {
      base: `<rect transform="${transform}" x="${-p.cardW / 2}" y="${f(-h / 2)}" width="${p.cardW}" height="${f(h)}" rx="10" fill="${theme.surface}" stroke="${theme.ink}" stroke-opacity=".18" stroke-width="2"/>`,
      content: `<g transform="${transform} translate(${-p.cardW / 2} ${f(-h / 2)})">${draw(p.cardW, h)}</g>`,
    };
  };
  const cards = [card(frontY, frontH, FRONT_ANGLE, front)];
  if (hasBack) cards.push(card(backY, backH, BACK_ANGLE, back));

  const shadow = '<filter id="pc-shadow" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="16" stdDeviation="18" flood-color="#000" flood-opacity=".38"/></filter>';
  const body = `<defs>${shadow}</defs><g filter="url(#pc-shadow)">${cards.map((c, i) => enter(progress, i * 2, c.base)).join("")}</g>${cards.map((c, i) => enter(progress, i * 2, c.content)).join("")}`;
  return svgDocument(model, { measure, fontFaceCss }, body);
}

export const postcard: ShareStyle = { id: "postcard", name: "Postcard", render };
