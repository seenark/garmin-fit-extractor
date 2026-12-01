import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import { formatApiError, syncFailureMessage, syncSkipMessage } from "../lib/copy";
import { useOffline } from "../lib/offline";
import {
  getLatestSync, isSyncActive, startGarminSync, syncSummary, type SyncJob, type SyncLatest,
} from "../lib/garmin-api";

const POLL_MS = 1500;
const STATE_LABEL = {
  queued: "รอเริ่ม", running: "กำลังดึงจาก Garmin", succeeded: "ดึงเสร็จแล้ว", partial: "ดึงเสร็จบางส่วน", failed: "ดึงไม่สำเร็จ",
} as const;

function datePlus(days: number) {
  const d = new Date(); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "ดึงจาก Garmin": incremental from the last success (first time asks for a range) or an explicit backfill range. */
export function GarminSyncPanel() {
  const { offline, reason } = useOffline();
  const [latest, setLatest] = useState<SyncLatest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(() => datePlus(-28));
  const [to, setTo] = useState(() => datePlus(0));
  const job: SyncJob | null = latest?.job ?? null;
  const active = isSyncActive(job);
  const firstTime = latest !== null && latest.lastSuccessSyncAt === null;

  const load = useCallback(() => getLatestSync().then(setLatest, cause =>
    setError(cause instanceof ApiError ? formatApiError(cause) : "โหลดสถานะการดึงข้อมูลไม่สำเร็จ")), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => { void load(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [active, load]);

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

  return <section className="card garmin-sync" aria-labelledby="garmin-sync-title" data-testid="garmin-sync">
    <h2 id="garmin-sync-title">ดึงจาก Garmin</h2>
    <p className="muted">ดึงกิจกรรมวิ่งจาก Garmin Connect โดยตรง ระบบข้ามกิจกรรมที่ดึงแล้วหรือไม่ใช่การวิ่ง และกิจกรรมที่ลบไปแล้วจะไม่กลับมา การอัปโหลด ZIP ด้วยมือยังใช้ได้ตามเดิม</p>
    {firstTime
      ? <form className="garmin-form" onSubmit={submit("incremental", true)}>
        <p className="muted">ยังไม่เคยดึงสำเร็จ เลือกช่วงวันที่ที่ต้องการดึงครั้งแรก</p>
        {rangeFields}
        <div className="dialog-actions"><button type="submit" disabled={busy || active || offline} title={reason}>ดึงจาก Garmin</button></div>
      </form>
      : <div className="dialog-actions">
        <button type="button" disabled={busy || active || offline || latest === null} title={reason} onClick={() => void start("incremental", false)}>ดึงจาก Garmin</button>
      </div>}
    {!firstTime && latest ? <details className="garmin-backfill">
      <summary>ดึงย้อนหลังเป็นช่วงวันที่</summary>
      <form className="garmin-form" onSubmit={submit("backfill", true)}>
        {rangeFields}
        <div className="dialog-actions"><button type="submit" className="secondary" disabled={busy || active || offline} title={reason}>ดึงย้อนหลัง</button></div>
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
          กิจกรรม {failure.garminActivityId} · {syncFailureMessage(failure.reason)}
          {syncFailureMessage(failure.reason) === failure.reason ? null : <> <code>{failure.reason}</code></>}
        </li>)}
      </ul>
    </div> : null}
    {job && !active && job.skipped.length > 0 ? <div data-testid="garmin-sync-skipped">
      <p className="muted">กิจกรรมที่ข้ามไป</p>
      <ul>
        {job.skipped.map(item => <li key={item.garminActivityId}>
          กิจกรรม {item.garminActivityId} · {syncSkipMessage(item.reason)} <code>{item.reason}</code>
        </li>)}
      </ul>
    </div> : null}
  </section>;
}
