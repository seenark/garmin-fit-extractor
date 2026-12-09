import { useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { listShoes, setRunShoes, type Shoe, type ShoeUsage } from "../lib/shoes-api";
import { Sheet } from "./sheet";
import "../shoes.css";

/** Shoe chip of one activity: shows its shoe(s) or an empty state; a tap picks ONE shoe for the whole activity. */
export function ShoeChip({ activityId, usages, onChanged }: { activityId: string; usages: ShoeUsage[]; onChanged: () => void }) {
  const { offline, reason } = useOffline();
  const [open, setOpen] = useState(false);
  const [shoes, setShoes] = useState<Shoe[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whole = usages.find(u => u.distanceMeters === null);
  const label = usages.length ? usages.map(u => u.displayName).join(" + ") : "ยังไม่ระบุรองเท้า";

  async function show() {
    setOpen(true); setError(null);
    try { setShoes(await listShoes()); } catch { setShoes([]); setError("โหลดรายการรองเท้าไม่สำเร็จ"); }
  }
  async function choose(shoeId: string) {
    setBusy(true); setError(null);
    try { await setRunShoes(activityId, shoeId ? [{ shoeId }] : []); setOpen(false); onChanged(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกรองเท้าไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" className={usages.length ? "shoe-chip" : "shoe-chip shoe-chip-empty"} data-testid="shoe-chip" onClick={() => { void show(); }}>
      {label}{usages.some(u => u.source === "Auto") ? <span className="shoe-chip-auto" data-testid="shoe-chip-auto"> · อัตโนมัติ</span> : null}
    </button>
    {open ? <Sheet title="เลือกรองเท้า" onClose={() => setOpen(false)} testId="shoe-picker">
      {whole?.source === "Auto" ? <button type="button" data-testid="shoe-confirm" disabled={busy || offline} title={reason} onClick={() => { void choose(whole.shoeId); }}>ยืนยัน {whole.displayName}</button> : null}
      <ul className="shoe-picker-list">
        {shoes.filter(s => !s.retired || s.id === whole?.shoeId).map(s => <li key={s.id}>
          <button type="button" className={s.id === whole?.shoeId ? "" : "secondary"} disabled={busy || offline} title={reason} aria-pressed={s.id === whole?.shoeId} onClick={() => { void choose(s.id); }}>{s.displayName}</button>
        </li>)}
        {usages.length ? <li><button type="button" className="secondary" disabled={busy || offline} title={reason} onClick={() => { void choose(""); }}>ไม่ระบุรองเท้า</button></li> : null}
      </ul>
      {shoes.length === 0 && !error ? <p className="muted">ยังไม่มีรองเท้า เพิ่มได้ที่หน้ารองเท้า</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </Sheet> : null}
  </>;
}
