import { ApiError } from "./api";
import type { ApiErrorDetail } from "./api-types";

const URL = "/api/v2/settings/hr-zones";
async function call(init?: RequestInit): Promise<{ boundariesBpm: number[] | null }> {
  const response = await fetch(URL, { ...init, credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: ApiErrorDetail } | null;
    throw new ApiError(response.status, body?.error ?? { code: "REQUEST_FAILED", message: "The request could not be completed." });
  }
  return response.json();
}
export const getUserHrZones = () => call();
/** null clears the override. */
export const saveUserHrZones = (boundariesBpm: number[] | null) => call({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ boundariesBpm }) });
/** Comma/space separated whole bpm; returns null when empty or not 2-8 ascending values in 30-240. */
export function parseHrEdges(text: string): number[] | null {
  const edges = text.split(/[\s,]+/).filter(Boolean).map(Number);
  return edges.length >= 2 && edges.length <= 8 && edges.every((e, i) => Number.isInteger(e) && e >= 30 && e <= 240 && (i === 0 || e > edges[i - 1])) ? edges : null;
}
