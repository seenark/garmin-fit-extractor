import { useEffect, useState } from "react";
import "../lt-sheet.css";
import { formatDate } from "../lib/formatters";
import { datePlus } from "../lib/garmin-api";
import { WORKOUT_NOTE } from "../lib/lt-protocol";
import { useOffline } from "../lib/offline";
import { getPlan, saveWorkout } from "../lib/plan-api";
import { Sheet } from "./sheet";

/** Adds an LT Test Run with the full steps in its notes, on the next free day unless the runner picks another. */
export function LtPlanSheet({ onClose }: { onClose: () => void }) {
  const { offline, reason } = useOffline();
  const [date, setDate] = useState(datePlus(1));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Default to the next day with nothing planned; keep tomorrow if the plan cannot be read.
  useEffect(() => {
    let live = true;
    getPlan(datePlus(1), datePlus(30)).then((plan) => {
      const taken = new Set(plan.workouts.map((w) => w.date));
      for (let i = 1; i <= 30; i++) if (!taken.has(datePlus(i))) { if (live) setDate((d) => (d === datePlus(1) ? datePlus(i) : d)); return; }
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  async function add() {
    setBusy(true); setMessage(null);
    try {
      await saveWorkout({
        date, kind: "Run", slot: null, title: "LT Test Run", purpose: null, runTypeId: null, targetDurationSeconds: 55 * 60, targetDistanceMeters: null,
        intensity: "หนักแต่คุมได้", notes: WORKOUT_NOTE, completedManually: false,
      });
      setMessage({ ok: true, text: `เพิ่มลงแผนซ้อมวันที่ ${formatDate(date)} แล้ว` });
    } catch {
      setMessage({ ok: false, text: "เพิ่มลงแผนซ้อมไม่สำเร็จ ลองใหม่อีกครั้ง" });
    } finally { setBusy(false); }
  }

  const added = message?.ok === true;
  return <Sheet title="เพิ่ม LT Test Run ลงแผน" onClose={onClose} closeButton={false}>
    <p className="muted">เพิ่ม LT Test Run พร้อมขั้นตอนทั้งหมดไว้ในโน้ตของแผนซ้อม</p>
    <div className="lt-fields">
      <label>วันที่จะเทสต์ <input type="date" value={date} min={datePlus(0)} onChange={(event) => setDate(event.target.value)} /></label>
    </div>
    {message ? <p className={message.ok ? "muted" : "error"} role={message.ok ? "status" : "alert"}>{message.text}</p> : null}
    <div className="dialog-actions">
      {added ? null : <button type="button" disabled={busy || offline || !date} title={reason} aria-busy={busy} onClick={() => { void add(); }}>เพิ่มลงแผนซ้อม</button>}
      <button className="secondary" type="button" onClick={onClose}>{added ? "ปิด" : "ยกเลิก"}</button>
    </div>
  </Sheet>;
}
