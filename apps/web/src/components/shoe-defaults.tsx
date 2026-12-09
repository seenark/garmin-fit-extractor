import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { listRunTypes, type RunType } from "../lib/plan-api";
import { getShoeDefaults, setShoeDefault, type Shoe, type ShoeDefaults } from "../lib/shoes-api";

/** "คู่ประจำ": the shoe a new Garmin Sync activity gets, per Run Type, falling back to "ทั่วไป". */
export function ShoeDefaults({ shoes }: { shoes: Shoe[] }) {
  const { offline, reason } = useOffline();
  const [types, setTypes] = useState<RunType[] | null>(null);
  const [defaults, setDefaults] = useState<ShoeDefaults | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { Promise.all([listRunTypes(), getShoeDefaults()]).then(([t, d]) => { setTypes(t); setDefaults(d); }, () => setError("โหลดคู่ประจำไม่สำเร็จ")); }, []);
  async function change(runTypeId: string | null, shoeId: string) {
    setError(null);
    try {
      await setShoeDefault(runTypeId, shoeId || null);
      setDefaults(await getShoeDefaults());
    } catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกคู่ประจำไม่สำเร็จ ลองใหม่อีกครั้ง"); }
  }
  if (!types || !defaults) return error ? <section className="card"><p className="error" role="alert">{error}</p></section> : null;
  const rows: { key: string; id: string | null; name: string; value: string }[] = [
    { key: "general", id: null, name: "ทั่วไป", value: defaults.general ?? "" },
    ...types.map(t => ({ key: t.id, id: t.id, name: t.name, value: defaults.runTypes[t.id] ?? "" })),
  ];
  return <section className="card shoe-defaults" aria-label="คู่ประจำ" data-testid="shoe-defaults">
    <h2>คู่ประจำ</h2>
    <p className="muted">กิจกรรมใหม่จาก Garmin Sync ได้รองเท้าคู่นี้โดยอัตโนมัติ ตามประเภทของแผนที่จับคู่ ถ้าไม่มีใช้คู่ “ทั่วไป”</p>
    {rows.map(row => <label key={row.key} className="shoe-default-row" data-testid="shoe-default-row">
      <span>{row.name}</span>
      <select value={row.value} disabled={offline} title={reason} onChange={e => { void change(row.id, e.target.value); }}>
        <option value="">ไม่ตั้ง</option>
        {shoes.map(s => <option key={s.id} value={s.id}>{s.displayName}</option>)}
      </select>
    </label>)}
    {error ? <p className="error" role="alert">{error}</p> : null}
  </section>;
}
