import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { formatKm } from "../lib/formatters";
import { useOffline } from "../lib/offline";
import { listShoes, setRunShoes, type Shoe, type ShoeUsage } from "../lib/shoes-api";
import { ShoeEmblem } from "./emblem";
import { Sheet } from "./sheet";
import "../shoes.css";

/** Picker sheet for the Shoe of one activity: one shoe for the whole activity, or none. A Garmin-assigned (Auto) shoe is confirmed in one tap. */
export function ShoePickerSheet({ activityId, usages, onClose, onChanged }: { activityId: string; usages: ShoeUsage[]; onClose: () => void; onChanged: () => void }) {
  const { offline, reason } = useOffline();
  const [shoes, setShoes] = useState<Shoe[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whole = usages.find(u => u.distanceMeters === null);
  useEffect(() => { listShoes().then(setShoes, () => { setShoes([]); setError("โหลดรายการรองเท้าไม่สำเร็จ"); }); }, []);

  async function choose(shoeId: string) {
    setBusy(true); setError(null);
    try { await setRunShoes(activityId, shoeId ? [{ shoeId }] : []); onClose(); onChanged(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกรองเท้าไม่สำเร็จ ลองใหม่อีกครั้ง"); setBusy(false); }
  }

  return <Sheet title="เลือกรองเท้า" onClose={onClose} testId="shoe-picker">
    {whole?.source === "Auto" ? <button type="button" data-testid="shoe-confirm" disabled={busy || offline} title={reason} onClick={() => { void choose(whole.shoeId); }}>ยืนยัน {whole.displayName}</button> : null}
    <ul className="shoe-sheet-list">
      {(shoes ?? []).filter(s => !s.retired || s.id === whole?.shoeId).map(s => <li key={s.id}>
        <button type="button" className="shoe-row" disabled={busy || offline} title={reason} aria-pressed={s.id === whole?.shoeId} onClick={() => { void choose(s.id); }}>
          <ShoeEmblem shoeId={s.id} photoUrl={s.photoUrl} />
          <span className="shoe-row-body">
            <span className="shoe-row-text"><span className="shoe-row-title">{s.displayName}</span><span className="shoe-row-sub">{formatKm(s.totalDistanceMeters)} กม.</span></span>
            {s.id === whole?.shoeId ? <span className="shoe-row-check" aria-hidden="true">✓</span> : null}
          </span>
        </button>
      </li>)}
      {usages.length ? <li><button type="button" className="shoe-row" disabled={busy || offline} title={reason} onClick={() => { void choose(""); }}>
        <span className="shoe-row-body"><span className="shoe-row-text"><span className="shoe-row-title">ไม่ระบุรองเท้า</span></span></span>
      </button></li> : null}
    </ul>
    {shoes?.length === 0 && !error ? <p className="muted">ยังไม่มีรองเท้า เพิ่มได้ที่หน้ารองเท้า</p> : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
  </Sheet>;
}

/** Shoe chip of one activity: shows its shoe(s) or an empty state; a tap opens the picker. */
export function ShoeChip({ activityId, usages, onChanged }: { activityId: string; usages: ShoeUsage[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const label = usages.length ? usages.map(u => u.displayName).join(" + ") : "ยังไม่ระบุรองเท้า";
  return <>
    <button type="button" className={usages.length ? "shoe-chip" : "shoe-chip shoe-chip-empty"} data-testid="shoe-chip" onClick={() => setOpen(true)}>
      {label}{usages.some(u => u.source === "Auto") ? <span className="shoe-chip-auto" data-testid="shoe-chip-auto"> · อัตโนมัติ</span> : null}
    </button>
    {open ? <ShoePickerSheet activityId={activityId} usages={usages} onClose={() => setOpen(false)} onChanged={onChanged} /> : null}
  </>;
}
