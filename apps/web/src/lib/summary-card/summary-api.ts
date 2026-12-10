import type { MapFrameResponse } from "../share-card/map-context";
import { sharedGet } from "../prefetch";
import { responseOrError } from "../runs-api";

export interface SummaryRunType { id: string; name: string; color: string; pattern: string }
export interface SummaryRow {
  id: string; localDate: string; legacy: boolean;
  distanceMeters: number | null; timerTimeSeconds: number | null; elevationGainMeters: number | null;
  runType: SummaryRunType | null;
  routeShape: { points: [number, number][] } | null;
  mapFrame: MapFrameResponse;
}
export interface SummaryResponse { from: string; to: string; items: SummaryRow[] }

export async function getSummary(from: string, to: string): Promise<SummaryResponse> {
  const response = await responseOrError(await sharedGet(`/api/v2/runs/summary?from=${from}&to=${to}`, { credentials: "same-origin", cache: "no-store" }));
  return response.json() as Promise<SummaryResponse>;
}
