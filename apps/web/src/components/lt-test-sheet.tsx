import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import "../lt.css";
import "../lt-sheet.css";
import "../forms.css";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { formatHeartRate, formatPace } from "../lib/formatters";
import { ltCheckCopy, ltWindowCopy, previewLtTest, saveLtTest, type LtPreviewResult } from "../lib/lt-api";
import { useOffline } from "../lib/offline";
import { Sheet } from "./sheet";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/** Preview of the Field-test Threshold from one run; nothing is saved until the runner confirms. */
export function LtTestSheet({ activityId, onClose }: { activityId: string; onClose: () => void }) {
  const [result, setResult] = useState<LtPreviewResult | null>(null);
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState("");
  const [startMinute, setStartMinute] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { offline, reason } = useOffline();

  useEffect(() => {
    let current = true;
    previewLtTest(activityId, startMinute).then(
      (value) => { if (current) { setResult(value); setError(null); } },
      (cause) => { if (current) setError(cause instanceof ApiError ? formatApiError(cause) : "คำนวณไม่สำเร็จ ลองใหม่อีกครั้ง"); },
    );
    return () => { current = false; };
  }, [activityId, startMinute]);

  async function save(confirm: boolean) {
    setBusy(true); setError(null);
    try { await saveLtTest(activityId, confirm, startMinute); setSaved(true); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    finally { setBusy(false); }
  }

  const preview = result?.preview;
  const needsConfirmation = preview?.status === "needs-confirmation";
  const askStart = preview?.window === null;
  const draftMinute = draft.trim() === "" ? Number.NaN : Number(draft);
  return <Sheet title="ใช้ run นี้คำนวณ LT" onClose={onClose} closeButton={false}>
    {error ? <p className="error" role="alert">{error}</p> : null}
    {!preview && !error ? <p aria-busy="true">กำลังคำนวณ…</p> : null}
    {preview?.window ? <>
      <p>ช่วง 20 นาทีของเทสต์: นาทีที่ {clock(preview.window.startSeconds)} ถึง {clock(preview.window.endSeconds)} ({ltWindowCopy[preview.window.method]})</p>
      <dl className="lt-metrics">
        <div><dt>LTHR</dt><dd>{formatHeartRate(preview.lthrBpm === null ? null : Math.round(preview.lthrBpm))}</dd></div>
        <div><dt>เพซ LT</dt><dd>{formatPace(preview.ltPaceSecondsPerKm)}</dd></div>
      </dl>
    </> : null}
    {preview?.checks.length ? <ul className="lt-checks">{preview.checks.map((check) => <li key={JSON.stringify(check)}>{ltCheckCopy(check)}</li>)}</ul> : null}
    {needsConfirmation && !saved ? <p>ผลนี้ยังไม่สมบูรณ์ตามเกณฑ์ หากต้องการใช้ต่อ ระบบจะเก็บโน้ตไว้กับค่านี้ให้เสมอ</p> : null}
    {askStart && !saved ? <form className="lt-start" onSubmit={(event) => { event.preventDefault(); if (draftMinute >= 0) setStartMinute(draftMinute); }}>
      <label>ช่วงเทสต์เริ่มนาทีที่ <input className="field-control" type="number" inputMode="decimal" min="0" step="any" value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
      <button type="submit" disabled={!(draftMinute >= 0)}>คำนวณจากนาทีนี้</button>
    </form> : null}
    {saved ? <p role="status">บันทึกแล้ว ค่าปัจจุบันของคุณคือผลเทสต์นี้ · <Link to="/lt" onClick={onClose}>ไปหน้า LT</Link></p> : null}
    <div className="dialog-actions">
      {preview && preview.status !== "unusable" && !saved
        ? <button type="button" disabled={busy || offline} title={reason} aria-busy={busy} onClick={() => { void save(needsConfirmation); }}>{needsConfirmation ? "ใช้ผลนี้ต่อ" : "บันทึกเป็นค่า LT"}</button>
        : null}
      <button className="secondary" type="button" onClick={onClose}>{saved ? "ปิด" : "ยกเลิก"}</button>
    </div>
  </Sheet>;
}
