import { yearFacts, type WrapTotals } from "../model";
import type { WrapCardDef } from "./contract";
import { thaiDate } from "./copy";
import { createLayout, km, statsOf } from "./layout";

export interface SummaryData extends WrapTotals { today: string }

export const summary: WrapCardDef<"summary", SummaryData> = {
  id: "summary", title: "สรุปทั้งปี", fixed: true, steps: 0,
  build: (input) => ({ ...yearFacts(input).totals, today: input.today }),
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.bigNumber("distance", km(data.distanceMeters), "กม.", lay.kit.bigSize * .8);
    lay.statGrid(statsOf(data, false));
    if (ctx.upToToday) lay.caption("until", `ถึง ${thaiDate(data.today)}`, lay.theme.muted, 36);
    return lay.finish();
  },
};
