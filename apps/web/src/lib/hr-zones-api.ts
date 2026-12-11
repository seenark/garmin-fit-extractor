import { sharedGet } from "./prefetch";
import { responseOrError } from "./runs-api";

const URL = "/api/v2/settings/hr-zones";
export interface UserHrZones { boundariesBpm: number[] | null; setBy: "user" | "ai" | null; reason: string | null }
async function call(init?: RequestInit): Promise<UserHrZones> {
  return (await responseOrError(await sharedGet(URL, { ...init, credentials: "same-origin", cache: "no-store" }))).json();
}
export const getUserHrZones = () => call();
/** null clears the override. */
export const saveUserHrZones = (boundariesBpm: number[] | null) => call({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ boundariesBpm }) });
/** Comma/space separated whole bpm; returns null when empty or not 2-8 ascending values in 30-240. */
export function parseHrEdges(text: string): number[] | null {
  const edges = text.split(/[\s,]+/).filter(Boolean).map(Number);
  return edges.length >= 2 && edges.length <= 8 && edges.every((e, i) => Number.isInteger(e) && e >= 30 && e <= 240 && (i === 0 || e > edges[i - 1])) ? edges : null;
}

export type HrZoneSource = "device" | "custom" | "lthr";
export interface HrZoneSourceView { source: HrZoneSource; lthrBpm: number | null }
async function sourceCall(init?: RequestInit): Promise<HrZoneSourceView> {
  return (await responseOrError(await sharedGet("/api/v2/settings/hr-zone-source", { ...init, credentials: "same-origin", cache: "no-store" }))).json();
}
export const getHrZoneSource = () => sourceCall();
export const saveHrZoneSource = (source: HrZoneSource) => sourceCall({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source }) });

export interface LtZoneTime { lthrBpm: number; windowDays: number; runCount: number; zones: Array<{ zone: number; lowerBpm: number | null; upperBpmExclusive: number | null; seconds: number }> }
/** Rejects with an ApiError when there is no current LTHR. */
export async function getLtZoneTime(): Promise<LtZoneTime> {
  return (await responseOrError(await fetch("/api/v2/lt/zone-time", { credentials: "same-origin", cache: "no-store" }))).json();
}
