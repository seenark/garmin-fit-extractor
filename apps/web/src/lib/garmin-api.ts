import { sharedGet } from "./prefetch";
import { responseOrError } from "./runs-api";

export type GarminStatus = "none" | "connected" | "expiring" | "expired" | "needs_reentry";
export interface GarminConnection { status: GarminStatus; keyExpiresOn: string | null; daysLeft: number | null }

export const GARMIN_KEY_URL = "https://connect.garmin.com/app/settings/personalApiToken";
// The sheet, the Runs header and the site-wide banner stay in sync through these window events.
export const GARMIN_CHANGED_EVENT = "garmin-connection-changed";
export const GARMIN_SYNC_EVENT = "garmin-sync-started";
const OPEN_SHEET_EVENT = "garmin-sheet-open";
/** The single <GarminSheet/> in the shell listens for this. */
export const openGarminSheet = () => window.dispatchEvent(new Event(OPEN_SHEET_EVENT));
export const onOpenGarminSheet = (handler: () => void) => {
  window.addEventListener(OPEN_SHEET_EVENT, handler);
  return () => window.removeEventListener(OPEN_SHEET_EVENT, handler);
};

export function datePlus(days: number) {
  const d = new Date(); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Monday-start week containing today; the dashboard plan covers it plus four weeks ahead. */
export const weekStart = () => datePlus(-((new Date().getDay() + 6) % 7));

async function request<T>(init?: RequestInit, path = "/api/v2/garmin/connection"): Promise<T> {
  const response = await responseOrError(await sharedGet(path, { credentials: "same-origin", cache: "no-store", ...init }));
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
export interface SyncLatest { job: SyncJob | null; lastSuccessSyncAt: string | null; nextIncrementalAt: string | null }

export const isSyncActive = (job: SyncJob | null) => job?.state === "queued" || job?.state === "running";

export const getLatestSync = () => request<SyncLatest>(undefined, "/api/v2/garmin/sync/latest");
export const getSyncJob = (id: string) => request<SyncJob>(undefined, `/api/v2/garmin/sync/${id}`);
/** Without a range the server continues from the last succeeded sync; the first sync pulls the last 30 days. */
export const startGarminSync = async (kind: "incremental" | "backfill", range?: { from: string; to: string }) => {
  const job = await request<SyncJob>({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, ...range }) }, "/api/v2/garmin/sync");
  window.dispatchEvent(new Event(GARMIN_SYNC_EVENT));
  return job;
};

export function syncSummary(job: SyncJob): string {
  const { imported, duplicate, unsupported, failed } = job.counts;
  return `นำเข้า ${imported} · ซ้ำ ${duplicate} · ไม่รองรับ ${unsupported} · ไม่สำเร็จ ${failed}`;
}
