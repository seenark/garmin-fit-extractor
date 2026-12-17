import { bestOf, monthsOf, yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, f, km, MARGIN, tag, THAI_MONTHS } from "./layout";
import { textElement } from "../../share-card/draw";

export interface MonthlyData { months: number[]; bestMonth: number; bestMonthMeters: number }

export const monthly: WrapCardDef<"monthly", MonthlyData> = {
  id: "monthly", title: "ระยะรายเดือน", steps: 0,
  build(input) {
    const { rows, totals } = yearFacts(input);
    if (totals.distanceMeters <= 0) return null;
    const months = monthsOf(rows);
    const bestMonth = bestOf(months);
    return { months, bestMonth, bestMonthMeters: months[bestMonth]! };
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    const { theme, kit, inner } = lay;
    const ch = 520, n = 12, gap = 14;
    const bw = (inner - gap * (n - 1)) / n;
    const max = Math.max(...data.months, 1);
    let markup = "";
    for (const [i, meters] of data.months.entries()) {
      const x = MARGIN + i * (bw + gap);
      const has = meters > 0;
      const h = Math.max(has ? 8 : 3, (meters / max) * ch * lay.grow(i, n));
      const best = i === data.bestMonth;
      markup += `<rect x="${f(x)}" y="${f(lay.y + ch - h)}" width="${f(bw)}" height="${f(h)}" rx="${f(Math.min(kit.barRadius(bw), h / 2))}" fill="${has ? best ? theme.accent2 : theme.accent : theme.muted}" fill-opacity="${has ? 1 : .3}"/>`
        + textElement({ x: x + bw / 2, y: lay.y + ch + 36, text: String(i + 1), size: 26, fill: best ? theme.ink : theme.muted, weight: 500, anchor: "middle" });
    }
    lay.add(tag("chart", markup));
    lay.y += ch + 70;
    lay.bigNumber("bestMonth", km(data.bestMonthMeters), "กม.", kit.bigSize * .6);
    lay.caption("bestMonthName", `เดือน${THAI_MONTHS[data.bestMonth]}ไกลที่สุด`, theme.muted, 40);
    return lay.finish();
  },
};
