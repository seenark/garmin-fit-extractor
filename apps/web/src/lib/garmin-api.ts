import { responseOrError } from "./runs-api";

export type GarminStatus = "none" | "connected" | "expiring" | "expired" | "needs_reentry";
export interface GarminConnection { status: GarminStatus; keyExpiresOn: string | null; daysLeft: number | null }

export const GARMIN_KEY_URL = "https://connect.garmin.com/app/settings/personalApiToken";
// Settings and the site-wide banner stay in sync through this window event.
export const GARMIN_CHANGED_EVENT = "garmin-connection-changed";

async function request<T>(init?: RequestInit, path = "/api/v2/garmin/connection"): Promise<T> {
  const response = await responseOrError(await fetch(path, { credentials: "same-origin", cache: "no-store", ...init }));
  return response.status === 204 ? (undefined as T) : response.json() as Promise<T>;
}

export const getGarminConnection = () => request<GarminConnection>();
export const saveGarminConnection = async (apiKey: string, keyExpiresOn: string) => {
  const result = await request<GarminConnection>({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey, keyExpiresOn }) });
  window.dispatchEvent(new Event(GARMIN_CHANGED_EVENT));
  return result;
};
export const deleteGarminConnection = async () => {
  await request<void>({ method: "DELETE" });
  window.dispatchEvent(new Event(GARMIN_CHANGED_EVENT));
};

export const needsWarning = (c: GarminConnection | null) => c?.status === "expiring" || c?.status === "expired" || c?.status === "needs_reentry";

export function warningText(c: GarminConnection): string {
  if (c.status === "needs_reentry") return "อ่าน Garmin API key ที่บันทึกไว้ไม่ได้ (ค่าลับของเซิร์ฟเวอร์เปลี่ยน) ใส่ key ใหม่เพื่อดึงข้อมูลต่อ";
  if (c.status === "expired") return "Garmin API key หมดอายุแล้ว ใส่ key ใหม่เพื่อดึงข้อมูลต่อ";
  return c.daysLeft === 0 ? "Garmin API key หมดอายุวันนี้" : `Garmin API key จะหมดอายุในอีก ${c.daysLeft} วัน`;
}

export type SyncState = "queued" | "running" | "succeeded" | "partial" | "failed";
export interface SyncFailure { garminActivityId: number; reason: string }
export interface SyncJob {
  id: string; kind: "incremental" | "backfill"; state: SyncState; from: string; to: string; found: number;
  counts: { imported: number; duplicate: number; unsupported: number; failed: number }; error: string | null;
  failures: SyncFailure[];
  skipped: SyncFailure[];
}
export interface SyncLatest { job: SyncJob | null; lastSuccessSyncAt: string | null }

export const isSyncActive = (job: SyncJob | null) => job?.state === "queued" || job?.state === "running";

export const getLatestSync = () => request<SyncLatest>(undefined, "/api/v2/garmin/sync/latest");
export const getSyncJob = (id: string) => request<SyncJob>(undefined, `/api/v2/garmin/sync/${id}`);
/** Without a range the server continues from the last succeeded sync; the first sync needs one. */
export const startGarminSync = (kind: "incremental" | "backfill", range?: { from: string; to: string }) =>
  request<SyncJob>({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, ...range }) }, "/api/v2/garmin/sync");

export function syncSummary(job: SyncJob): string {
  const { imported, duplicate, unsupported, failed } = job.counts;
  return `นำเข้า ${imported} · ซ้ำ ${duplicate} · ไม่รองรับ ${unsupported} · ไม่สำเร็จ ${failed}`;
}
