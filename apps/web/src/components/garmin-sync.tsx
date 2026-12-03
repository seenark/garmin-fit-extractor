import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { reasonMessage } from "../lib/reason-copy";
import { useOffline } from "../lib/offline";
import {
  GARMIN_CHANGED_EVENT, GARMIN_SYNC_EVENT, datePlus, getGarminConnection, getLatestSync, isSyncActive, startGarminSync, syncSummary, type GarminConnection, type SyncJob, type SyncLatest,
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
const setError = (error: string | null) => publish({ error });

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
  return { latest, setLatest, error, setError, active: isSyncActive(latest?.job ?? null) };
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
  useEffect(() => {
    if (started.current || latest === null || offline) return;
    started.current = true;
    // Never synced: the first pull needs a date range, which only the sheet asks for.
    if (latest.lastSuccessSyncAt === null) return;
    void getGarminConnection()
      .then(c => (c.status === "connected" || c.status === "expiring" ? startGarminSync("incremental") : undefined))
      .catch(() => {});
  }, [latest, offline]);
  useEffect(() => {
    if (wasActive.current && !active) done.current?.();
    wasActive.current = active;
  }, [active]);
}

/** Sync part of the Garmin sheet: incremental from the last success (first time asks for a range) or an explicit backfill range. */
export function GarminSyncPanel() {
  const { offline, reason } = useOffline();
  const { latest, setLatest, error, setError, active } = useLatestSync();
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(() => datePlus(-28));
  const [to, setTo] = useState(() => datePlus(0));
  const job: SyncJob | null = latest?.job ?? null;
  const firstTime = latest !== null && latest.lastSuccessSyncAt === null;

  async function start(kind: "incremental" | "backfill", withRange: boolean) {
    setBusy(true); setError(null);
    try {
      const started = await startGarminSync(kind, withRange ? { from, to } : undefined);
      setLatest(current => ({ lastSuccessSyncAt: current?.lastSuccessSyncAt ?? null, job: started }));
    } catch (cause) {
      setError(cause instanceof ApiError ? formatApiError(cause) : "เริ่มดึงข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally { setBusy(false); }
  }

  const rangeFields = <>
    <label className="field-label">ตั้งแต่วันที่
      <input type="date" name="sync-from" required value={from} max={to} onChange={e => setFrom(e.target.value)} />
    </label>
    <label className="field-label">ถึงวันที่
      <input type="date" name="sync-to" required value={to} min={from} max={datePlus(1)} onChange={e => setTo(e.target.value)} />
    </label>
  </>;
  const submit = (kind: "incremental" | "backfill", withRange: boolean) => (event: FormEvent) => {
    event.preventDefault(); void start(kind, withRange);
  };

  return <section className="garmin-sync" aria-labelledby="garmin-sync-title" data-testid="garmin-sync">
    <h3 id="garmin-sync-title">ดึงกิจกรรมจาก Garmin</h3>
    <p className="muted">ดึงกิจกรรมวิ่งจาก Garmin Connect โดยตรง ระบบข้ามกิจกรรมที่ดึงแล้วหรือไม่ใช่การวิ่ง และกิจกรรมที่ลบไปแล้วจะไม่กลับมา </p>
    {firstTime
      ? <form className="garmin-form" onSubmit={submit("incremental", true)}>
        <p className="muted">ยังไม่เคยดึงสำเร็จ เลือกช่วงวันที่ที่ต้องการดึงครั้งแรก</p>
        {rangeFields}
        <div className="dialog-actions"><button type="submit" disabled={busy || active || offline} title={reason} aria-busy={busy || active}>ดึงจาก Garmin</button></div>
      </form>
      : <div className="dialog-actions">
        <button type="button" disabled={busy || active || offline || latest === null} title={reason} aria-busy={busy || active} onClick={() => void start("incremental", false)}>ดึงจาก Garmin</button>
      </div>}
    {!firstTime && latest ? <details className="garmin-backfill">
      <summary>ดึงย้อนหลังเป็นช่วงวันที่</summary>
      <form className="garmin-form" onSubmit={submit("backfill", true)}>
        {rangeFields}
        <div className="dialog-actions"><button type="submit" className="secondary" disabled={busy || active || offline} title={reason} aria-busy={busy || active}>ดึงย้อนหลัง</button></div>
      </form>
    </details> : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
    {job ? <p data-testid="garmin-sync-status" aria-live="polite">
      <strong>{STATE_LABEL[job.state]}</strong> · {job.from} ถึง {job.to}
      {job.found > 0 || !active ? <> · {syncSummary(job)}</> : null}
      {job.error ? <> · {formatApiError({ code: job.error, message: "" })}</> : null}
    </p> : null}
    {job && !active && job.failures.length > 0 ? <div data-testid="garmin-sync-failures">
      <p className="muted">กิจกรรมที่ดึงไม่สำเร็จ กดปุ่มดึงจาก Garmin อีกครั้งเพื่อลองใหม่เฉพาะรายการเหล่านี้</p>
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
