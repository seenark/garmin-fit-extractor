import { isUpToToday } from "../model";
import type { WrapCardDef } from "./contract";
import { thaiDate } from "./copy";
import { createLayout } from "./layout";

export interface OpeningData { year: number; /** The viewer's today while the year is not over, else null. */ until: string | null }

export const opening: WrapCardDef<"opening", OpeningData> = {
  id: "opening", title: "เปิดปี", fixed: true, steps: 0,
  build: (input) => ({ year: input.year, until: isUpToToday(input.year, input.today) ? input.today : null }),
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.y += 120;
    lay.caption("ready", "พร้อมยัง?", lay.theme.ink, 120);
    lay.caption("year", `ปี ${data.year} ของคุณ`, lay.theme.accent, 76);
    if (ctx.upToToday && data.until) lay.caption("until", `ถึง ${thaiDate(data.until)}`, lay.theme.muted, 44);
    return lay.finish();
  },
};
