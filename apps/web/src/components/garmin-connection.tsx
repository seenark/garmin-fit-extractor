import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import {
  GARMIN_CHANGED_EVENT, GARMIN_KEY_URL, deleteGarminConnection, getGarminConnection, needsWarning,
  saveGarminConnection, warningText, type GarminConnection,
} from "../lib/garmin-api";

const PRESETS = [30, 90, 180, 365];
const STATUS_LABEL = { none: "ยังไม่เชื่อมต่อ", connected: "เชื่อมต่อแล้ว", expiring: "ใกล้หมดอายุ", expired: "หมดอายุแล้ว", needs_reentry: "ต้องใส่ key ใหม่" } as const;

function datePlus(days: number) {
  const d = new Date(); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Settings section: connect, replace or delete the Garmin Personal API key. */
export function GarminConnectionSettings() {
  const [connection, setConnection] = useState<GarminConnection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { offline, reason } = useOffline();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [expiresOn, setExpiresOn] = useState(() => datePlus(90));

  const load = useCallback(() => getGarminConnection().then(setConnection, cause =>
    setError(cause instanceof ApiError ? formatApiError(cause) : "โหลดสถานะ Garmin ไม่สำเร็จ")), []);
  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<unknown>, failure: string) {
    setBusy(true); setError(null);
    try { await action(); await load(); return true; }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : failure); return false; }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const key = String(new FormData(form).get("apiKey") ?? "");
    if (await run(() => saveGarminConnection(key, expiresOn), "บันทึก key ไม่สำเร็จ ลองใหม่อีกครั้ง")) {
      form.reset(); setEditing(false);
    }
  }

  const connected = connection && connection.status !== "none";
  // The stored key no longer decrypts: only a fresh key helps, so the form opens by itself.
  const unreadable = connection?.status === "needs_reentry";
  return <section className="card garmin-settings" aria-labelledby="garmin-settings-title" data-testid="garmin-settings">
    <h2 id="garmin-settings-title">เชื่อมต่อ Garmin</h2>
    <p>ใช้ Garmin Personal API key เพื่อดึงกิจกรรมวิ่งจาก Garmin Connect สร้าง key ได้ที่{" "}
      <a href={GARMIN_KEY_URL} target="_blank" rel="noreferrer">หน้า Personal API token ของ Garmin</a>{" "}
      (key แสดงครั้งเดียว และ Garmin ไม่บอกวันหมดอายุทางระบบ จึงต้องกรอกวันหมดอายุที่เลือกไว้เอง)
    </p>
    {connection ? <p data-testid="garmin-status">
      สถานะ: <strong>{STATUS_LABEL[connection.status]}</strong>
      {connected && !unreadable ? <> · หมดอายุ {connection.keyExpiresOn} · เหลือ {connection.daysLeft} วัน</> : null}
    </p> : null}
    {connection && needsWarning(connection) ? <p className="error" role="alert">{warningText(connection)}</p> : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
    {connection && (!connected || editing || unreadable) ? <form className="garmin-form" onSubmit={submit}>
      <label className="field-label">Personal API key
        <input name="apiKey" type="password" autoComplete="off" required />
      </label>
      <label className="field-label">ช่วงอายุ key
        <select defaultValue="" onChange={e => e.target.value && setExpiresOn(datePlus(Number(e.target.value)))}>
          <option value="">กำหนดเอง</option>
          {PRESETS.map(d => <option key={d} value={d}>{d === 365 ? "1 ปี" : `${d} วัน`} นับจากวันนี้</option>)}
        </select>
      </label>
      <label className="field-label">วันหมดอายุ
        <input type="date" required value={expiresOn} min={datePlus(0)} onChange={e => setExpiresOn(e.target.value)} />
      </label>
      <div className="dialog-actions">
        <button type="submit" disabled={busy || offline} title={reason}>{connected ? "เปลี่ยน key" : "เชื่อมต่อ"}</button>
        {editing ? <button type="button" className="quiet" onClick={() => setEditing(false)}>ยกเลิก</button> : null}
      </div>
    </form> : null}
    {connected && !editing && !unreadable ? <div className="dialog-actions">
      <button type="button" className="secondary" disabled={busy || offline} title={reason} onClick={() => setEditing(true)}>เปลี่ยน key</button>
      <button type="button" className="quiet" disabled={busy || offline} title={reason}
        onClick={() => { if (window.confirm("ลบ Garmin API key ที่บันทึกไว้?")) void run(deleteGarminConnection, "ลบ key ไม่สำเร็จ"); }}>ลบ key</button>
    </div> : null}
  </section>;
}

/** Site-wide warning shown in the shell when the key is expiring or expired. */
export function GarminKeyBanner() {
  const [connection, setConnection] = useState<GarminConnection | null>(null);
  useEffect(() => {
    const load = () => getGarminConnection().then(setConnection, () => setConnection(null));
    void load();
    window.addEventListener(GARMIN_CHANGED_EVENT, load);
    return () => window.removeEventListener(GARMIN_CHANGED_EVENT, load);
  }, []);
  if (!connection || !needsWarning(connection)) return null;
  return <p className="error garmin-banner" role="status" data-testid="garmin-banner">
    {warningText(connection)} <a href="/settings">ไปที่ตั้งค่า</a>
  </p>;
}
