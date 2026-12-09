import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { type RunType } from "../lib/plan-api";
import { setShoeDefault, type Shoe, type ShoeDefaults as Defaults } from "../lib/shoes-api";
import { ShoeEmblem } from "./emblem";
import { Sheet } from "./sheet";

interface DefaultRow { key: string; id: string | null; name: string; shoeId: string }

/** "คู่ประจำ": the shoe a new Garmin Sync activity gets, per Run Type, falling back to "ทั่วไป". A row opens a picker sheet. */
export function ShoeDefaults({ shoes, types, defaults }: { shoes: Shoe[]; types: RunType[]; defaults: Defaults }) {
  const { offline, reason } = useOffline();
  const router = useRouter();
  const [picking, setPicking] = useState<DefaultRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows: DefaultRow[] = [
    { key: "general", id: null, name: "ทั่วไป", shoeId: defaults.general ?? "" },
    ...types.map(t => ({ key: t.id, id: t.id, name: t.name, shoeId: defaults.runTypes[t.id] ?? "" })),
  ];
  const nameOf = (shoeId: string) => shoes.find(s => s.id === shoeId)?.displayName;

  async function change(row: DefaultRow, shoeId: string) {
    setError(null);
    try {
      await setShoeDefault(row.id, shoeId || null);
      await router.invalidate();
      setPicking(null);
    } catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกคู่ประจำไม่สำเร็จ ลองใหม่อีกครั้ง"); }
  }

  return <section className="shoe-section" aria-label="คู่ประจำ" data-testid="shoe-defaults">
    <div className="shoe-section-head"><h2>คู่ประจำ</h2></div>
    <p className="shoe-prose">กิจกรรมใหม่จาก Garmin Sync ได้รองเท้าคู่นี้โดยอัตโนมัติ ตามประเภทของแผนที่จับคู่ ถ้าไม่มีใช้คู่ “ทั่วไป”</p>
    <ul className="shoe-rows">
      {rows.map(row => <li key={row.key}>
        <button type="button" className="shoe-row shoe-row-compact" data-testid="shoe-default-row" disabled={offline} title={reason} onClick={() => { setError(null); setPicking(row); }}>
          <span className="shoe-row-body">
            <span className="shoe-row-text"><span className="shoe-row-title">{row.name}</span></span>
            <span className="shoe-row-meta" data-testid="shoe-default-value">{nameOf(row.shoeId) ?? "ไม่ตั้ง"}</span>
            <span className="shoe-row-chev" aria-hidden="true">›</span>
          </span>
        </button>
      </li>)}
    </ul>
    {error && !picking ? <p className="error" role="alert">{error}</p> : null}
    {picking ? <Sheet title={`คู่ประจำ: ${picking.name}`} onClose={() => setPicking(null)} testId="shoe-default-picker">
      <ul className="shoe-sheet-list">
        {shoes.map(s => <li key={s.id}>
          <button type="button" className="shoe-row" aria-pressed={s.id === picking.shoeId} disabled={offline} title={reason} onClick={() => { void change(picking, s.id); }}>
            <ShoeEmblem shoeId={s.id} photoUrl={s.photoUrl} />
            <span className="shoe-row-body">
              <span className="shoe-row-text"><span className="shoe-row-title">{s.displayName}</span></span>
              {s.id === picking.shoeId ? <span className="shoe-row-check" aria-hidden="true">✓</span> : null}
            </span>
          </button>
        </li>)}
        <li><button type="button" className="shoe-row" aria-pressed={!picking.shoeId} disabled={offline} title={reason} onClick={() => { void change(picking, ""); }}>
          <span className="shoe-row-body"><span className="shoe-row-text"><span className="shoe-row-title">ไม่ตั้ง</span></span>{!picking.shoeId ? <span className="shoe-row-check" aria-hidden="true">✓</span> : null}</span>
        </button></li>
      </ul>
      {shoes.length === 0 ? <p className="muted">ยังไม่มีรองเท้า เพิ่มได้ด้านบน</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </Sheet> : null}
  </section>;
}
