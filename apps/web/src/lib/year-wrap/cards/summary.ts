import { bestOf, longestWeekStreak, monthsOf, yearFacts, type WrapTotals } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, km, statsOf, THAI_MONTHS } from "./layout";

export interface SummaryData extends WrapTotals { streakWeeks: number; bestMonth: number | null }

export const summary: WrapCardDef<"summary", SummaryData> = {
  id: "summary", title: "สรุปทั้งปี", fixed: true, steps: 0,
  build(input) {
    const { rows, totals } = yearFacts(input);
    return { ...totals, streakWeeks: longestWeekStreak(rows), bestMonth: totals.distanceMeters > 0 ? bestOf(monthsOf(rows)) : null };
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.bigNumber("distance", km(data.distanceMeters), "กม.", lay.kit.bigSize * .8);
    lay.statGrid(statsOf(data, true));
    if (data.bestMonth !== null) lay.caption("bestMonthName", `เดือน${THAI_MONTHS[data.bestMonth]}ไกลที่สุด`, lay.theme.muted, 36);
    lay.caption("streak", `ต่อเนื่องสูงสุด ${data.streakWeeks} สัปดาห์`, lay.theme.muted, 36);
    return lay.finish();
  },
};
