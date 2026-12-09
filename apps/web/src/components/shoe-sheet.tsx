import { useState, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { saveShoe, type Shoe } from "../lib/shoes-api";
import { Sheet } from "./sheet";

const blank = (v: string) => v.trim() || null;

/** Add (shoe null) or edit a Shoe. Brand and model are required; the rest is optional. */
export function ShoeSheet({ shoe, onClose, onSaved }: { shoe: Shoe | null; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { offline, reason } = useOffline();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (name: string) => String(f.get(name) ?? "");
    const km = text("km").trim();
    setBusy(true); setError(null);
    try {
      await saveShoe({
        brand: text("brand"), model: text("model"), nickname: blank(text("nickname")), size: blank(text("size")),
        startingDistanceMeters: km ? Math.round(Number(km) * 1000) : 0,
      }, shoe?.id);
      onSaved();
    } catch (cause) {
      setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
      setBusy(false);
    }
  }

  return <Sheet title={shoe ? "แก้ไขรองเท้า" : "เพิ่มรองเท้า"} onClose={onClose} testId="shoe-sheet" closeButton={false}>
    <form className="plan-form" onSubmit={(e) => { void submit(e); }}>
      <label className="field-label">ยี่ห้อ<input name="brand" required maxLength={100} defaultValue={shoe?.brand ?? ""} placeholder="เช่น Nike" /></label>
      <label className="field-label">รุ่น<input name="model" required maxLength={100} defaultValue={shoe?.model ?? ""} placeholder="เช่น Pegasus 41" /></label>
      <label className="field-label">ชื่อเล่น (ไม่บังคับ)<input name="nickname" maxLength={100} defaultValue={shoe?.nickname ?? ""} /></label>
      <label className="field-label">ไซส์ (ไม่บังคับ)<input name="size" maxLength={50} defaultValue={shoe?.size ?? ""} placeholder="เช่น US 9.5" /></label>
      <label className="field-label">ระยะเริ่มต้น (กม.) (ไม่บังคับ)<input name="km" type="number" inputMode="decimal" min="0" step="any" defaultValue={shoe?.startingDistanceMeters ? shoe.startingDistanceMeters / 1000 : ""} /></label>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="submit" disabled={busy || offline} title={reason} aria-busy={busy}>บันทึก</button>
        <button className="secondary" type="button" disabled={busy} onClick={onClose}>ยกเลิก</button>
      </div>
    </form>
  </Sheet>;
}
