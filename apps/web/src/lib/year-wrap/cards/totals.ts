import { comparesPreviousYear, inYear, yearFacts, type WrapTotals } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, statsOf } from "./layout";

export interface TotalsData extends WrapTotals {
  /** Whole-percent distance change against the previous year; null when not comparable. */
  distanceChangePercent: number | null;
}

export const totals: WrapCardDef<"totals", TotalsData> = {
  id: "totals", title: "ภาพรวมของปี", steps: 0,
  build(input) {
    const previous = comparesPreviousYear(input.year, input.today) ? input.previousYears.find((p) => p.year === input.year - 1) : undefined;
    const before = previous ? inYear(previous.rows, input.year - 1).reduce((sum, row) => sum + (row.distanceMeters ?? 0), 0) : 0;
    const now = yearFacts(input).totals;
    return { ...now, distanceChangePercent: before > 0 ? Math.round((now.distanceMeters - before) / before * 100) : null };
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.statGrid(statsOf(data, false));
    if (data.distanceChangePercent !== null) {
      const sign = data.distanceChangePercent > 0 ? "+" : "";
      lay.caption("change", `${sign}${data.distanceChangePercent}% ระยะรวมเทียบปี ${ctx.year - 1}`, lay.theme.accent, 44);
    }
    return lay.finish();
  },
};
