import { yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { thaiDate } from "./copy";
import { createLayout, km } from "./layout";

export interface FirstRunData { localDate: string; distanceMeters: number | null }

export const firstRun: WrapCardDef<"firstRun", FirstRunData> = {
  id: "firstRun", title: "ก้าวแรกของปี", steps: 0,
  build(input) {
    let first: (typeof input.rows)[number] | null = null;
    for (const row of yearFacts(input).rows) if (first === null || row.localDate < first.localDate) first = row;
    return first && { localDate: first.localDate, distanceMeters: first.distanceMeters };
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.caption("lead", "ปีนี้เริ่มวิ่งครั้งแรกเมื่อ", lay.theme.muted, 42);
    lay.bigNumber("date", thaiDate(data.localDate), "", lay.kit.bigSize * .8);
    if (data.distanceMeters) lay.caption("distance", `ระยะ ${km(data.distanceMeters)} กม. แล้วทุกอย่างก็เริ่มต้น`, lay.theme.accent, 42);
    return lay.finish();
  },
};
