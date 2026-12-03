import { useEffect, useRef, useSyncExternalStore } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { reasonMessage } from "../lib/reason-copy";
import { useOffline } from "../lib/offline";
import {
  GARMIN_CHANGED_EVENT, GARMIN_SYNC_EVENT, getGarminConnection, getLatestSync, isSyncActive, startGarminSync, syncSummary, type GarminConnection, type SyncJob, type SyncLatest,
} from "../lib/garmin-api";

const POLL_MS = 1500;
const STATE_LABEL = {
  queued: "รอเริ่ม", running: "กำลังดึงจาก Garmin", succeeded: "ดึงเสร็จแล้ว", partial: "ดึงเสร็จบางส่วน", failed: "ดึงไม่สำเร็จ",
} as const;

interface SyncStore { latest: SyncLatest | null; error: string | null }
const EMPTY_STORE: SyncStore = { latest: null, error: null };
let store = EMPTY_STORE;
const listeners = new Set<() => void>();
let stopPolling: (() => void) | null = null;

function publish(next: Partial<SyncStore>) {
  if (listeners.size === 0) return; // a late response after the last subscriber left must not leak into the next session
  store = { ...store, ...next };
  listeners.forEach(listener => listener());
}
function loadLatest() {
  return getLatestSync().then(latest => publish({ latest, error: null }), cause =>
    publish({ error: cause instanceof ApiError ? formatApiError(cause) : "โหลดสถานะการดึงข้อมูลไม่สำเร็จ" }));
}
function setLatest(next: SyncLatest | ((current: SyncLatest | null) => SyncLatest)) {
  publish({ latest: typeof next === "function" ? next(store.latest) : next });
}

/** One fetch, one poll and one event listener for every subscriber; the first subscriber starts them, the last stops them. */
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    void loadLatest();
    const timer = window.setInterval(() => { if (isSyncActive(store.latest?.job ?? null)) void loadLatest(); }, POLL_MS);
    const refresh = () => { void loadLatest(); };
    window.addEventListener(GARMIN_SYNC_EVENT, refresh);
    stopPolling = () => { window.clearInterval(timer); window.removeEventListener(GARMIN_SYNC_EVENT, refresh); };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) { stopPolling?.(); stopPolling = null; store = EMPTY_STORE; }
  };
}
const snapshot = () => store;

/** Latest sync job from the shared store: polled while it runs and refreshed whenever any surface starts a sync. */
export function useLatestSync() {
  const { latest, error } = useSyncExternalStore(subscribe, snapshot);
  return { latest, setLatest, error, active: isSyncActive(latest?.job ?? null) };
}

interface ConnectionStore { connection: GarminConnection | null; error: string | null }
const EMPTY_CONNECTION: ConnectionStore = { connection: null, error: null };
let connectionStore = EMPTY_CONNECTION;
const connectionListeners = new Set<() => void>();
let pending: Promise<void> | null = null;
let fetchSeq = 0;

function publishConnection(next: ConnectionStore) {
  if (connectionListeners.size === 0) return;
  connectionStore = next;
  connectionListeners.forEach(listener => listener());
}
/** Starts a fetch; only the newest one may publish, so a stale answer cannot overwrite a fresher one. */
function refreshConnection() {
  const seq = ++fetchSeq;
  const request: Promise<void> = getGarminConnection().then(
    connection => { if (seq === fetchSeq) publishConnection({ connection, error: null }); },
    cause => { if (seq === fetchSeq) publishConnection({ connection: null, error: cause instanceof ApiError ? formatApiError(cause) : "โหลดสถานะ Garmin ไม่สำเร็จ" }); },
  ).finally(() => { if (pending === request) pending = null; });
  pending = request;
  return request;
}
/** Resolves once the connection in the store is current: joins the fetch in flight, or starts one. */
export const settleGarminConnection = () => pending ?? refreshConnection();

function subscribeConnection(listener: () => void) {
  connectionListeners.add(listener);
  if (connectionListeners.size === 1) {
    void refreshConnection();
    window.addEventListener(GARMIN_CHANGED_EVENT, refreshConnection);
  }
  return () => {
    connectionListeners.delete(listener);
    if (connectionListeners.size === 0) {
      window.removeEventListener(GARMIN_CHANGED_EVENT, refreshConnection);
      connectionStore = EMPTY_CONNECTION; pending = null; fetchSeq++;
    }
  };
}
const connectionSnapshot = () => connectionStore;

/** The one shared Garmin key status: one fetch for every surface, refreshed once when the key changes. */
export function useGarminConnectionState() {
  return useSyncExternalStore(subscribeConnection, connectionSnapshot);
}

/** Garmin key status; null while loading, "error" when it cannot be loaded. */
export function useGarminConnection() {
  const { connection, error } = useGarminConnectionState();
  return error ? "error" as const : connection;
}

/**
 * Starts one incremental sync when Runs or Home opens (connected, online, synced before).
 * The server limits it to once per 5 minutes and answers with the latest job, so there is no error to show.
 * `onDone` fires when a running sync finishes.
 */
export function useAutoSync(onDone?: () => void) {
  const { offline } = useOffline();
  const { latest, active } = useLatestSync();
  const started = useRef(false);
  const wasActive = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  const connection = useGarminConnection();
  useEffect(() => {
    if (started.current || latest === null || offline || connection === null) return;
    started.current = true;
    if (connection !== "error" && (connection.status === "connected" || connection.status === "expiring")) void startGarminSync("incremental").catch(() => {});
  }, [latest, offline, connection]);
  useEffect(() => {
    if (wasActive.current && !active) done.current?.();
    wasActive.current = active;
  }, [active]);
}

/** Last sync status in the Garmin sheet: state, time range, counts and the failed or skipped activities. Starting a sync lives in GarminSyncButton. */
export function GarminSyncStatus() {
  const { latest, error, active } = useLatestSync();
  const job: SyncJob | null = latest?.job ?? null;
  return <section className="garmin-sync" aria-labelledby="garmin-sync-title" data-testid="garmin-sync">
    <h3 id="garmin-sync-title">ซิงก์ล่าสุด</h3>
    {error ? <p className="error" role="alert">{error}</p> : null}
    {job ? <p data-testid="garmin-sync-status" aria-live="polite">
      <strong>{STATE_LABEL[job.state]}</strong> · {job.from} ถึง {job.to}
      {job.found > 0 || !active ? <> · {syncSummary(job)}</> : null}
      {job.error ? <> · {formatApiError({ code: job.error, message: "" })}</> : null}
    </p> : <p className="muted">ยังไม่เคยซิงก์</p>}
    {job && !active && job.failures.length > 0 ? <div data-testid="garmin-sync-failures">
      <p className="muted">กิจกรรมที่ดึงไม่สำเร็จ กดซิงก์ Garmin อีกครั้งเพื่อลองใหม่เฉพาะรายการเหล่านี้</p>
      <ul>
        {job.failures.map(failure => <li key={failure.garminActivityId}>
          กิจกรรม {failure.garminActivityId} · {reasonMessage(failure.reason)}
        </li>)}
      </ul>
    </div> : null}
    {job && !active && job.skipped.length > 0 ? <div data-testid="garmin-sync-skipped">
      <p className="muted">กิจกรรมที่ข้ามไป</p>
      <ul>
        {job.skipped.map(item => <li key={item.garminActivityId}>
          กิจกรรม {item.garminActivityId} · {reasonMessage(item.reason)}
        </li>)}
      </ul>
    </div> : null}
  </section>;
}
