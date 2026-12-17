import { longestWeekStreak, yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout } from "./layout";

export interface ConsistencyData { streakWeeks: number }

export const consistency: WrapCardDef<"consistency", ConsistencyData> = {
  id: "consistency", title: "ความต่อเนื่อง", steps: 0,
  build: (input) => ({ streakWeeks: longestWeekStreak(yearFacts(input).rows) }),
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.bigNumber("streak", String(data.streakWeeks), "สัปดาห์");
    lay.caption("streakNote", "วิ่งติดต่อกันอย่างน้อยสัปดาห์ละครั้ง", lay.theme.muted, 40);
    return lay.finish();
  },
};
