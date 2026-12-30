import { ApiError } from "./api";
import { sharedGet } from "./prefetch";
import type { ApiErrorDetail } from "./api-types";
import type { MapFrameResponse } from "./share-card/map-context";
import type { RaceName } from "./summary-card/summary-api";
import type { RunDetail, RunTypeSource, RunExportMode, RunExportSnapshot, RunImportResult, RunOrder, RunPage } from "./runs-types";
const BASE = "/api/v2/runs";
export async function responseOrError(response: Response): Promise<Response> {
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: ApiErrorDetail } | null;
    throw new ApiError(response.status, body?.error ?? { code: "REQUEST_FAILED", message: "The request could not be completed." });
  }
  return response;
}
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return (await responseOrError(await sharedGet(path, { ...init, credentials: "same-origin", cache: "no-store" }))).json() as Promise<T>;
}
/** The Runs URL keeps only the order; an `offset` from an old link is ignored. */
export function validateHistorySearch(search: Record<string, unknown>): { order: RunOrder } {
  return { order: search.order === "asc" ? "asc" : "desc" };
}
export function listRuns({ limit = 50, offset = 0, order = "desc" }: { limit?: number; offset?: number; order?: RunOrder } = {}): Promise<RunPage> {
  return request(`${BASE}?limit=${limit}&offset=${offset}&sort=startTime&order=${order}`);
}
export function getRun(id: string): Promise<RunDetail> { return request(`${BASE}/${encodeURIComponent(id)}`); }
/** Owner-only geographic frame of the run's Route Shape, fetched when Map Context is first switched on. Never cached by the shared GET helper. */
export async function getMapFrame(id: string): Promise<MapFrameResponse> {
  return (await responseOrError(await fetch(`${BASE}/${encodeURIComponent(id)}/map-frame`, { credentials: "same-origin", cache: "no-store" }))).json() as Promise<MapFrameResponse>;
}
export async function deleteRun(id: string): Promise<void> { await responseOrError(await fetch(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "same-origin" })); }
export function reprocessRun(id: string): Promise<{ activityId: string; status: "queued" }> { return request(`${BASE}/${encodeURIComponent(id)}/reprocess`, { method: "POST" }); }
/** Sets (a Run Type id) or clears (null) the run's own Run Type, stored with source user; answers with the effective one. */
export async function setRunType(id: string, runTypeId: string | null): Promise<{ runType: string | null; runTypeId: string | null; runTypeSource: RunTypeSource | null }> {
  return (await responseOrError(await fetch(`${BASE}/${encodeURIComponent(id)}/run-type`, { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runTypeId }) }))).json();
}
/** Sets or clears (null) the runner's own Race Name; answers with the effective one, so clearing may bring back a shared name. */
export async function setRaceName(id: string, raceName: string | null): Promise<RaceName | null> {
  const response = await responseOrError(await fetch(`${BASE}/${encodeURIComponent(id)}/race-name`, { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raceName }) }));
  return (await response.json() as { raceName: RaceName | null }).raceName;
}
export function importRuns(files: File[]): Promise<RunImportResult> {
  const form = new FormData();
  for (const file of files) form.append("files", file, file.name);
  return request(`${BASE}/imports`, { method: "POST", body: form });
}
export function createRunExport(activityIds: string[], mode: RunExportMode, includeLocation = false, includeDeviceIdentifiers = false): Promise<RunExportSnapshot> {
  return request(`${BASE}/exports`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ activityIds, mode, includeLocation, includeDeviceIdentifiers }) });
}
export function runExportUrl(snapshot: RunExportSnapshot): string {
  const expected = `${BASE}/exports/${encodeURIComponent(snapshot.token)}`;
  if (snapshot.downloadUrl !== expected) throw new Error("Invalid export download URL");
  return expected;
}
export class RunExportTextReadError extends Error {
  readonly reason: "capacity" | "incomplete";
  constructor(readonly byteLength: number, cause: unknown) {
    const capacityExceeded = cause instanceof RangeError;
    super(capacityExceeded
      ? `The browser cannot read the complete ${byteLength}-byte snapshot as text. Download the complete same snapshot instead.`
      : `Reading the complete ${byteLength}-byte snapshot failed. Download the same snapshot instead.`, { cause });
    this.reason = capacityExceeded ? "capacity" : "incomplete";
  }
}
export async function readRunExport(snapshot: RunExportSnapshot): Promise<string> {
  const response = await responseOrError(await fetch(runExportUrl(snapshot), { credentials: "same-origin", cache: "no-store" }));
  try { return await response.text(); } catch (cause) { throw new RunExportTextReadError(snapshot.byteLength, cause); }
}
export async function validateRunExport(snapshot: RunExportSnapshot): Promise<void> {
  await responseOrError(await fetch(runExportUrl(snapshot), { method: "HEAD", credentials: "same-origin", cache: "no-store" }));
}
