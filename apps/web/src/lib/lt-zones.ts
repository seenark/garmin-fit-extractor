import { ApiError } from "./api";
import { getLtZoneTime, type LtZoneTime } from "./hr-zones-api";

export type LtZonesLoad = { state: "ready"; data: LtZoneTime } | { state: "none" } | { state: "failed" };
export type LtZone = LtZoneTime["zones"][number];

/** The LTHR zones and 4-week time share; "none" when there is no current LTHR yet. */
export async function loadLtZones(): Promise<LtZonesLoad> {
  try { return { state: "ready", data: await getLtZoneTime() }; }
  catch (cause) { return cause instanceof ApiError && cause.status === 409 ? { state: "none" } : { state: "failed" }; }
}
