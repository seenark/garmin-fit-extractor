import { thaiDay } from "../../summary-card/model";
import { formatPaceTick } from "../../formatters";
import type { SummaryRow } from "../../summary-card/summary-api";
import { yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, km } from "./layout";

export interface LongestData { distanceMeters: number; localDate: string; paceSecondsPerKm: number | null }

export function longestOf(rows: readonly SummaryRow[]): LongestData | null {
  let best: SummaryRow | null = null;
  for (const row of rows) {
    const meters = row.distanceMeters ?? 0;
    if (meters > 0 && (best === null || meters > best.distanceMeters! || meters === best.distanceMeters && row.localDate < best.localDate)) best = row;
  }
  if (!best || !best.distanceMeters) return null;
  const pace = best.timerTimeSeconds !== null ? best.timerTimeSeconds / (best.distanceMeters / 1000) : null;
  return { distanceMeters: best.distanceMeters, localDate: best.localDate, paceSecondsPerKm: pace };
}

export const longest: WrapCardDef<"longest", LongestData> = {
  id: "longest", title: "รันที่ไกลที่สุด", steps: 0,
  build: (input) => longestOf(yearFacts(input).rows),
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    lay.bigNumber("distance", km(data.distanceMeters), "กม.");
    lay.caption("date", thaiDay(data.localDate), lay.theme.ink, 56);
    if (data.paceSecondsPerKm !== null) lay.caption("pace", `เพซ ${formatPaceTick(data.paceSecondsPerKm)} /กม.`, lay.theme.accent, 48);
    return lay.finish();
  },
};
