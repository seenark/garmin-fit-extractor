// What a recorded run says about the Race Event it was, to start a new one from.
import { lonLat } from "../real-map/camera";
import { getMapFrame } from "../runs-api";
import type { RunDetail } from "../runs-types";
import { loadProvinces, provinceAt } from "../year-wrap/provinces-map";
import type { RaceEventInput } from "./types";

/** The organiser's distances a recording most likely ran: a new event is prefilled with the nominal one, not the watch's. */
function nominalMeters(meters: number): number {
  return [5000, 10_000, 21_100, 42_195].find((nominal) => Math.abs(meters - nominal) <= nominal * 0.03) ?? Math.round(meters / 100) * 100;
}

/** ISO code of the province the run started in; null when unknown. */
export async function startProvince({ id, routeShape }: Pick<RunDetail, "id" | "routeShape">): Promise<string | null> {
  const start = routeShape?.points[0];
  if (!start) return null;
  const frame = await getMapFrame(id);
  return frame.status === "available" ? provinceAt(await loadProvinces(), ...lonLat(start, frame.frame))?.iso ?? null : null;
}

export function eventPreset(date: string | null, meters: number | null, province: string | null): Partial<RaceEventInput> {
  return {
    ...(date ? { firstDate: date, lastDate: date } : {}),
    ...(province ? { province } : {}),
    ...(meters === null ? {} : { distances: [{ meters: nominalMeters(meters) }] }),
  };
}
