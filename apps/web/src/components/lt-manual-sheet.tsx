import { useState, type FormEvent } from "react";
import "../lt-sheet.css";
import { chooseLtCurrent } from "../lib/lt-api";
import { useOffline } from "../lib/offline";
import { Sheet } from "./sheet";

/** "5:30" -> 330 seconds per km; null when it is not minutes:seconds. */
function parsePace(text: string): number | null {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Type an LTHR and/or threshold pace you already know (lab, coach). Shown as "กรอกเอง". */
export function LtManualSheet({ onSaved, onClose }: { onSaved: () => Promise<void>; onClose: () => void }) {
  const { offline, reason } = useOffline();
  const [lthr, setLthr] = useState("");
  const [pace, setPace] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const lthrBpm = lthr.trim() ? Number(lthr) : undefined;
    const ltPaceSecondsPerKm = pace.trim() ? parsePace(pace) ?? NaN : undefined;
    if ((lthrBpm === undefined && ltPaceSecondsPerKm === undefined)
      || (lthrBpm !== undefined && !(lthrBpm >= 80 && lthrBpm <= 230))
      || (ltPaceSecondsPerKm !== undefined && !(ltPaceSecondsPerKm >= 120 && ltPaceSecondsPerKm <= 900))) {
      setError("กรอก LTHR เป็นตัวเลข 80–230 และ/หรือเพซเป็นนาที:วินาที เช่น 5:30 (ช่วง 2:00–15:00)");
      return;
    }
    setBusy(true); setError(null);
    try { await chooseLtCurrent({ source: "manual", lthrBpm, ltPaceSecondsPerKm, reason: note.trim() || undefined }); await onSaved(); onClose(); }
    catch { setError("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); setBusy(false); }
  }

  return <Sheet title="กรอกค่าเอง" onClose={onClose} closeButton={false}>
    <p className="muted">ใช้เมื่อคุณรู้ค่าอยู่แล้ว เช่น จากห้องแล็บหรือโค้ช จะแสดงเป็น “กรอกเอง” กรอกอย่างใดอย่างหนึ่งหรือทั้งสองอย่างก็ได้</p>
    <form className="lt-manual" onSubmit={(event) => { void submit(event); }}>
      <div className="lt-fields">
        <label>LTHR (ครั้งต่อนาที) <input name="lthr" value={lthr} onChange={(event) => setLthr(event.target.value)} inputMode="numeric" placeholder="เช่น 165" /></label>
        <label>เพซ LT (นาที:วินาที ต่อ กม.) <input name="pace" value={pace} onChange={(event) => setPace(event.target.value)} placeholder="เช่น 5:30" /></label>
        <label>หมายเหตุ (ไม่บังคับ) <input name="note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /></label>
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="submit" disabled={busy || offline} title={reason} aria-busy={busy}>บันทึกค่าที่กรอก</button>
        <button className="secondary" type="button" onClick={onClose}>ยกเลิก</button>
      </div>
    </form>
  </Sheet>;
}
