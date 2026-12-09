import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { listShoes, setRunShoes, type Shoe, type ShoeUsage } from "../lib/shoes-api";

/** Shoe section of the run page: one shoe for the whole activity, saved as a Manual whole-activity Shoe Usage. */
export function RunShoes({ activityId, usages }: { activityId: string; usages: ShoeUsage[] }) {
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [shoes, setShoes] = useState<Shoe[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listShoes().then(setShoes, () => setShoes([])); }, []);
  const whole = usages.find(u => u.distanceMeters === null);
  const split = usages.length > 0 && !whole;

  async function choose(shoeId: string) {
    setBusy(true); setError(null);
    try { await setRunShoes(activityId, shoeId ? [{ shoeId }] : []); await router.invalidate(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกรองเท้าไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    finally { setBusy(false); }
  }

  return <section className="card run-card run-shoes" aria-label="รองเท้า" data-testid="run-shoes">
    <h2>รองเท้า</h2>
    {split ? <p className="section-note">{usages.map(u => u.displayName).join(" + ")} (แบ่งระยะ)</p> : null}
    <label className="field-label">รองเท้าทั้งกิจกรรม
      <select value={whole?.shoeId ?? ""} disabled={busy || offline} title={reason} onChange={e => { void choose(e.target.value); }}>
        <option value="">{split ? "เลือกคู่เดียว…" : "ไม่ระบุ"}</option>
        {shoes.filter(s => !s.retired || s.id === whole?.shoeId).map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
      </select>
    </label>
    {whole?.source === "Auto" ? <p className="section-note">อัตโนมัติ</p> : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
  </section>;
}
