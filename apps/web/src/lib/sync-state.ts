import { isSyncActive, type GarminConnection, type SyncLatest } from "./garmin-api";

/** What the one Garmin sync button shows and does; derived, never stored. */
export type SyncButtonState =
  | { kind: "loading" }
  | { kind: "connect" }
  | { kind: "manage-key" }
  | { kind: "running" }
  | { kind: "cooldown" }
  | { kind: "ready"; lastSuccessSyncAt: string | null };

/**
 * `connection` is null while loading and "error" when it cannot be read; `latest` is null until the first answer.
 * Running wins over cooldown: a job in flight is what the user must see. Cooldown ends exactly at `nextIncrementalAt`.
 */
export function deriveSyncState(connection: GarminConnection | "error" | null, latest: SyncLatest | null, now: number): SyncButtonState {
  if (connection === null) return { kind: "loading" };
  if (connection === "error") return { kind: "manage-key" };
  if (connection.status === "none") return { kind: "connect" };
  if (connection.status !== "connected" && connection.status !== "expiring") return { kind: "manage-key" };
  if (latest === null) return { kind: "loading" };
  if (isSyncActive(latest.job)) return { kind: "running" };
  if (latest.nextIncrementalAt !== null && now < Date.parse(latest.nextIncrementalAt)) return { kind: "cooldown" };
  return { kind: "ready", lastSuccessSyncAt: latest.lastSuccessSyncAt };
}

/** Milliseconds since the epoch at which a cooldown ends, or null when there is none to wait for. */
export function cooldownEnd(latest: SyncLatest | null): number | null {
  const end = latest?.nextIncrementalAt ? Date.parse(latest.nextIncrementalAt) : NaN;
  return Number.isNaN(end) ? null : end;
}

/** "ล่าสุด x นาทีที่แล้ว" */
export function agoLabel(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "ล่าสุด เมื่อสักครู่";
  if (minutes < 60) return `ล่าสุด ${minutes} นาทีที่แล้ว`;
  if (minutes < 60 * 24) return `ล่าสุด ${Math.floor(minutes / 60)} ชั่วโมงที่แล้ว`;
  return `ล่าสุด ${Math.floor(minutes / (60 * 24))} วันที่แล้ว`;
}

export function syncButtonView(state: SyncButtonState, now: number): { label: string; hint: string | null } {
  switch (state.kind) {
    case "connect": return { label: "เชื่อม Garmin", hint: null };
    case "running": return { label: "กำลังซิงก์…", hint: null };
    case "cooldown": return { label: "ดึงย้อนหลัง", hint: "ซิงก์แล้วเมื่อสักครู่" };
    case "ready": return { label: "ซิงก์ Garmin", hint: state.lastSuccessSyncAt ? agoLabel(state.lastSuccessSyncAt, now) : null };
    case "loading":
    case "manage-key": return { label: "ซิงก์ Garmin", hint: null };
  }
}
