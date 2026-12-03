import { describe, expect, test } from "bun:test";
import type { GarminConnection, SyncJob, SyncLatest } from "./garmin-api";
import { agoLabel, cooldownEnd, deriveSyncState, syncButtonView } from "./sync-state";

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const connection = (status: GarminConnection["status"]): GarminConnection => ({ status, keyExpiresOn: null, daysLeft: null });
const job = (state: SyncJob["state"]) => ({ state }) as SyncJob;
const latest = (over: Partial<SyncLatest> = {}): SyncLatest => ({ job: null, lastSuccessSyncAt: null, nextIncrementalAt: null, ...over });

describe("deriveSyncState", () => {
  test("loading until the connection and the latest sync are known", () => {
    expect(deriveSyncState(null, null, NOW)).toEqual({ kind: "loading" });
    expect(deriveSyncState(null, latest(), NOW)).toEqual({ kind: "loading" });
    expect(deriveSyncState(connection("connected"), null, NOW)).toEqual({ kind: "loading" });
  });
  test("no key connects, even before the latest sync is known", () => {
    expect(deriveSyncState(connection("none"), null, NOW)).toEqual({ kind: "connect" });
    expect(deriveSyncState(connection("none"), latest(), NOW)).toEqual({ kind: "connect" });
  });
  test("expired, re-entry and unreadable keys point to key management", () => {
    for (const status of ["expired", "needs_reentry"] as const) expect(deriveSyncState(connection(status), latest(), NOW)).toEqual({ kind: "manage-key" });
    expect(deriveSyncState("error", null, NOW)).toEqual({ kind: "manage-key" });
  });
  test("connected and expiring keys are ready with the last success", () => {
    const at = "2026-12-03T09:00:00.000Z";
    for (const status of ["connected", "expiring"] as const) expect(deriveSyncState(connection(status), latest({ lastSuccessSyncAt: at }), NOW)).toEqual({ kind: "ready", lastSuccessSyncAt: at });
    expect(deriveSyncState(connection("connected"), latest(), NOW)).toEqual({ kind: "ready", lastSuccessSyncAt: null });
  });
  test("queued and running jobs are running, finished ones are not", () => {
    for (const state of ["queued", "running"] as const) expect(deriveSyncState(connection("connected"), latest({ job: job(state) }), NOW)).toEqual({ kind: "running" });
    for (const state of ["succeeded", "partial", "failed"] as const) expect(deriveSyncState(connection("connected"), latest({ job: job(state) }), NOW).kind).toBe("ready");
  });
  test("running wins over cooldown", () => {
    const next = new Date(NOW + 60_000).toISOString();
    expect(deriveSyncState(connection("connected"), latest({ job: job("running"), nextIncrementalAt: next }), NOW)).toEqual({ kind: "running" });
  });
  test("cooldown lasts until nextIncrementalAt exactly", () => {
    const l = (offset: number) => latest({ nextIncrementalAt: new Date(NOW + offset).toISOString() });
    expect(deriveSyncState(connection("connected"), l(1), NOW)).toEqual({ kind: "cooldown" });
    expect(deriveSyncState(connection("connected"), l(0), NOW).kind).toBe("ready");
    expect(deriveSyncState(connection("connected"), l(-1), NOW).kind).toBe("ready");
  });
});

describe("cooldownEnd", () => {
  test("is the parsed time, or null when there is nothing to wait for", () => {
    expect(cooldownEnd(latest({ nextIncrementalAt: "2026-12-03T10:05:00.000Z" }))).toBe(NOW + 300_000);
    expect(cooldownEnd(latest())).toBeNull();
    expect(cooldownEnd(null)).toBeNull();
    expect(cooldownEnd(latest({ nextIncrementalAt: "garbage" }))).toBeNull();
  });
});

describe("agoLabel", () => {
  const ago = (ms: number) => agoLabel(new Date(NOW - ms).toISOString(), NOW);
  test("steps from just now to minutes, hours and days", () => {
    expect(ago(59_999)).toBe("ล่าสุด เมื่อสักครู่");
    expect(ago(60_000)).toBe("ล่าสุด 1 นาทีที่แล้ว");
    expect(ago(59 * 60_000)).toBe("ล่าสุด 59 นาทีที่แล้ว");
    expect(ago(60 * 60_000)).toBe("ล่าสุด 1 ชั่วโมงที่แล้ว");
    expect(ago(24 * 3600_000)).toBe("ล่าสุด 1 วันที่แล้ว");
    expect(agoLabel(new Date(NOW + 5000).toISOString(), NOW)).toBe("ล่าสุด เมื่อสักครู่");
  });
});

describe("syncButtonView", () => {
  test("each state has its label and hint", () => {
    expect(syncButtonView({ kind: "connect" }, NOW)).toEqual({ label: "เชื่อม Garmin", hint: null });
    expect(syncButtonView({ kind: "running" }, NOW)).toEqual({ label: "กำลังซิงก์…", hint: null });
    expect(syncButtonView({ kind: "cooldown" }, NOW)).toEqual({ label: "ดึงย้อนหลัง", hint: "ซิงก์แล้วเมื่อสักครู่" });
    expect(syncButtonView({ kind: "ready", lastSuccessSyncAt: new Date(NOW - 5 * 60_000).toISOString() }, NOW)).toEqual({ label: "ซิงก์ Garmin", hint: "ล่าสุด 5 นาทีที่แล้ว" });
    expect(syncButtonView({ kind: "ready", lastSuccessSyncAt: null }, NOW)).toEqual({ label: "ซิงก์ Garmin", hint: null });
    expect(syncButtonView({ kind: "manage-key" }, NOW).label).toBe("ซิงก์ Garmin");
    expect(syncButtonView({ kind: "loading" }, NOW).label).toBe("ซิงก์ Garmin");
  });
});
