import type { RaceName } from "../races/types";
import type { MapFrameResponse } from "../share-card/map-context";
import { sharedGet } from "../prefetch";
import { responseOrError } from "../runs-api";

export interface SummaryRunType { id: string; name: string; color: string; pattern: string }
/** The Race Event a run is linked to: confirmed by the runner or chosen by the app. `distanceMeters` is the organiser's, null when none is chosen. */
export interface LinkedRaceEvent { id: string; distanceMeters: number | null; link: "confirmed" | "auto" }
/** One Shoe Usage of a run: the shoe and the distance it carried (a whole-activity usage is the run's own distance). */
export interface SummaryShoe { id: string; distanceMeters: number | null }
export interface SummaryRow {
  id: string; localDate: string; legacy: boolean;
  distanceMeters: number | null; timerTimeSeconds: number | null; elevationGainMeters: number | null;
  runType: SummaryRunType | null;
  /** Null for a run that is not a Race and for a Race nobody has named. */
  raceName?: RaceName | null;
  raceEvent?: LinkedRaceEvent | null;
  shoes: SummaryShoe[];
  routeShape: { points: [number, number][] } | null;
  mapFrame: MapFrameResponse;
}
export interface SummaryResponse { from: string; to: string; items: SummaryRow[] }

export async function getSummary(from: string, to: string): Promise<SummaryResponse> {
  const response = await responseOrError(await sharedGet(`/api/v2/runs/summary?from=${from}&to=${to}`, { credentials: "same-origin", cache: "no-store" }));
  return response.json() as Promise<SummaryResponse>;
}
