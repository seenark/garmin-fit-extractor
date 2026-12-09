import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import type { RunLap } from "../lib/runs-types";
import { Sheet } from "./sheet";
import { listShoes, setRunShoes, type Shoe, type ShoeUsage } from "../lib/shoes-api";

type Mode = "single" | "laps" | "km";
interface KmRow { shoeId: string; km: string }

const modeLabels: Record<Mode, string> = { single: "คู่เดียว", laps: "ตาม lap", km: "พิมพ์ กม." };
const km = (meters: number | null | undefined) => `${((meters ?? 0) / 1000).toFixed(2)} กม.`;
const shoeError = (cause: unknown) => cause instanceof ApiError ? formatApiError(cause) : "บันทึกรองเท้าไม่สำเร็จ ลองใหม่อีกครั้ง";

/** The shoe cell of the run's stat grid: the shoe's name ("name +N" for a split), and a tap opens the Shoe Usage editor in a sheet. */
export function RunShoes({ activityId, usages, laps = [] }: { activityId: string; usages: ShoeUsage[]; laps?: readonly RunLap[] }) {
  const [open, setOpen] = useState(false);
  const first = usages.find(u => u.distanceMeters === null) ?? usages[0];
  const label = first ? `${first.displayName}${usages.length > 1 ? ` +${usages.length - 1}` : ""}` : "เลือกรองเท้า";
  return <>
    <button type="button" className="rd-stat rd-stat-shoe" aria-haspopup="dialog" data-testid="run-shoe-cell" onClick={() => setOpen(true)}>
      <span className="rd-stat-label">รองเท้า</span>
      <span className="rd-stat-text" data-empty={first ? undefined : ""}>{label}</span>
    </button>
    {open ? <Sheet title="รองเท้า" testId="run-shoes" onClose={() => setOpen(false)}><ShoeUsageEditor activityId={activityId} usages={usages} laps={laps} /></Sheet> : null}
  </>;
}

/** One shoe for the whole activity, or fixed distances split across shoes by Garmin Lap or km. */
function ShoeUsageEditor({ activityId, usages, laps }: { activityId: string; usages: ShoeUsage[]; laps: readonly RunLap[] }) {
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [shoes, setShoes] = useState<Shoe[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whole = usages.find(u => u.distanceMeters === null);
  const split = usages.length > 0 && !whole;
  const [mode, setMode] = useState<Mode>(split ? "km" : "single");
  const [rows, setRows] = useState<KmRow[]>(() => split ? usages.map(u => ({ shoeId: u.shoeId, km: String((u.distanceMeters ?? 0) / 1000) })) : [{ shoeId: "", km: "" }]);
  const [lapShoes, setLapShoes] = useState<string[]>([]);
  useEffect(() => { listShoes().then(setShoes, () => setShoes([])); }, []);
  const assigned = new Set(usages.map(u => u.shoeId));
  const pickable = shoes.filter(s => !s.retired || assigned.has(s.id));
  const disabled = busy || offline;

  async function save(body: { shoeId: string; distanceMeters?: number | null }[]) {
    setBusy(true); setError(null);
    try { await setRunShoes(activityId, body); await router.invalidate(); }
    catch (cause) { setError(shoeError(cause)); }
    finally { setBusy(false); }
  }

  function saveLaps() {
    const sums = new Map<string, number>();
    laps.forEach((lap, i) => { const id = lapShoes[i]; if (id) sums.set(id, (sums.get(id) ?? 0) + (lap.summary.distanceMeters ?? 0)); });
    void save([...sums].filter(([, m]) => m > 0).map(([shoeId, m]) => ({ shoeId, distanceMeters: Math.round(m * 100) / 100 })));
  }

  function saveKm() {
    const body = rows.filter(r => r.shoeId).map(r => ({ shoeId: r.shoeId, distanceMeters: Number(r.km) * 1000 }));
    if (body.some(r => !(r.distanceMeters > 0))) { setError("ใส่ระยะเป็นกิโลเมตรมากกว่า 0 ให้ครบทุกแถว"); return; }
    void save(body);
  }

  const options = pickable.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>);

  return <div className="run-shoes">
    <div role="radiogroup" aria-label="วิธีบันทึกรองเท้า" className="segmented">
      {(Object.keys(modeLabels) as Mode[]).map(m =>
        <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "active" : ""} onClick={() => { setMode(m); setError(null); }}>{modeLabels[m]}</button>)}
    </div>
    {split ? <p className="section-note" data-testid="shoe-split-summary">{usages.map(u => `${u.displayName} ${km(u.distanceMeters)}`).join(" + ")} (แบ่งระยะ)</p> : null}
    {mode === "single" ? <>
      <label className="field-label">รองเท้าทั้งกิจกรรม
        <select value={whole?.shoeId ?? ""} disabled={disabled} title={reason} onChange={e => { void save(e.target.value ? [{ shoeId: e.target.value }] : []); }}>
          <option value="">{split ? "เลือกคู่เดียว…" : "ไม่ระบุ"}</option>
          {options}
        </select>
      </label>
      {whole?.source === "Auto" ? <p className="section-note">อัตโนมัติ</p> : null}
    </> : null}
    {mode === "laps" ? <>
      {laps.length === 0 ? <p className="section-note">กิจกรรมนี้ไม่มีข้อมูล lap</p> : <ul className="rd-sheet-list" data-testid="shoe-lap-list">
        {laps.map((lap, i) => <li key={lap.index} className="list-row">
          <label className="field-label">Lap {i + 1} · {km(lap.summary.distanceMeters)}
            <select value={lapShoes[i] ?? ""} disabled={disabled} title={reason} onChange={e => setLapShoes(prev => { const next = [...prev]; next[i] = e.target.value; return next; })}>
              <option value="">ไม่ระบุ</option>
              {options}
            </select>
          </label>
        </li>)}
      </ul>}
      <button type="button" className="button" disabled={disabled || laps.length === 0} title={reason} onClick={saveLaps}>บันทึกตาม lap</button>
    </> : null}
    {mode === "km" ? <>
      {rows.map((row, i) => <div key={i} className="list-row" data-testid="shoe-km-row">
        <select aria-label={`รองเท้าแถว ${i + 1}`} value={row.shoeId} disabled={disabled} onChange={e => setRows(prev => prev.map((r, j) => j === i ? { ...r, shoeId: e.target.value } : r))}>
          <option value="">เลือกรองเท้า…</option>
          {options}
        </select>
        <input aria-label={`ระยะแถว ${i + 1} (กม.)`} inputMode="decimal" value={row.km} disabled={disabled} onChange={e => setRows(prev => prev.map((r, j) => j === i ? { ...r, km: e.target.value } : r))} />
        <button type="button" disabled={disabled || rows.length === 1} onClick={() => setRows(prev => prev.filter((_, j) => j !== i))}>ลบ</button>
      </div>)}
      <button type="button" disabled={disabled} onClick={() => setRows(prev => [...prev, { shoeId: "", km: "" }])}>เพิ่มแถว</button>
      <button type="button" className="button" disabled={disabled} title={reason} onClick={saveKm}>บันทึกระยะ</button>
    </> : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
  </div>;
}
