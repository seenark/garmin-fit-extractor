import { createLayout, km } from "./layout";
import type { WrapCardDef } from "./contract";
import { yearFacts } from "../model";

export interface CoverData { distanceMeters: number }

export const cover: WrapCardDef<"cover", CoverData> = {
  id: "cover", title: "ระยะรวมทั้งปี", fixed: true, steps: 0,
  build: (input) => ({ distanceMeters: yearFacts(input).totals.distanceMeters }),
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.bigNumber("distance", km(data.distanceMeters), "กม.");
    lay.caption("year", String(ctx.year), lay.theme.accent, 120);
    return lay.finish();
  },
};
