import { yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { distanceCaption, tripComparison } from "./copy";
import { createLayout, km } from "./layout";

export interface DistanceData { distanceMeters: number; caption: string; trip: string | null }

export const distance: WrapCardDef<"distance", DistanceData> = {
  id: "distance", title: "ระยะทั้งปี", steps: 0,
  build(input) {
    const meters = yearFacts(input).totals.distanceMeters;
    if (!(meters > 0)) return null;
    return { distanceMeters: meters, caption: distanceCaption(meters / 1000), trip: tripComparison(meters / 1000) };
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.bigNumber("distance", km(data.distanceMeters), "กม.");
    lay.caption("caption", data.caption, lay.theme.accent, 64);
    if (data.trip) lay.caption("trip", data.trip, lay.theme.muted, 40);
    return lay.finish();
  },
};
