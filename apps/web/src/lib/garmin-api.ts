import { ApiError } from "./api";
import type { ApiErrorDetail } from "./api-types";

export type GarminStatus = "none" | "connected" | "expiring" | "expired";
export interface GarminConnection { status: GarminStatus; keyExpiresOn: string | null; daysLeft: number | null }

export const GARMIN_KEY_URL = "https://connect.garmin.com/app/settings/personalApiToken";
// Settings and the site-wide banner stay in sync through this window event.
export const GARMIN_CHANGED_EVENT = "garmin-connection-changed";

async function request<T>(init?: RequestInit): Promise<T> {
  const response = await fetch("/api/v2/garmin/connection", { credentials: "same-origin", cache: "no-store", ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: ApiErrorDetail } | null;
    throw new ApiError(response.status, body?.error ?? { code: "REQUEST_FAILED", message: "The request could not be completed." });
  }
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

export const needsWarning = (c: GarminConnection | null) => c?.status === "expiring" || c?.status === "expired";

export function warningText(c: GarminConnection): string {
  if (c.status === "expired") return "Garmin API key หมดอายุแล้ว ใส่ key ใหม่เพื่อดึงข้อมูลต่อ";
  return c.daysLeft === 0 ? "Garmin API key หมดอายุวันนี้" : `Garmin API key จะหมดอายุในอีก ${c.daysLeft} วัน`;
}
