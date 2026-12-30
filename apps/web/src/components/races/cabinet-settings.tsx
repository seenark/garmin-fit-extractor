// The Medal Cabinet's name, picture and whether other runners can find it.
import { useState, type FormEvent } from "react";
import "../../cabinet.css";
import { useOffline } from "../../lib/offline";
import { saveMyCabinet, uploadRaceImage } from "../../lib/races/api";
import { raceFailure } from "../../lib/races/cabinet";
import { toJpeg } from "../../lib/races/files";
import type { MyCabinet, RaceImage } from "../../lib/races/types";
import { Sheet } from "../sheet";

export function CabinetSettings({ cabinet, onClose, onSaved }: { cabinet: MyCabinet; onClose: () => void; onSaved: () => void }) {
  const [isPublic, setPublic] = useState(cabinet.isPublic);
  const [picture, setPicture] = useState<RaceImage | null>(cabinet.picture);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const { offline, reason } = useOffline();

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError(null);
    try {
      let jpeg: Blob;
      try { jpeg = await toJpeg(file); } catch { setError("ใช้รูปนี้ไม่ได้ เลือกรูป JPEG, PNG หรือ WebP อื่น"); return; }
      setPicture(await uploadRaceImage(jpeg));
    } catch (cause) {
      setError(raceFailure(cause, "อัปโหลดรูปไม่สำเร็จ ลองใหม่อีกครั้ง"));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    setBusy(true); setError(null);
    try {
      await saveMyCabinet({
        ...(name ? { name } : {}),
        isPublic,
        ...(picture?.id !== cabinet.picture?.id ? { pictureId: picture?.id ?? null } : {}),
      });
      onSaved();
    } catch (cause) {
      setError(raceFailure(cause));
      setBusy(false);
    }
  }

  const copy = () => navigator.clipboard.writeText(`${window.location.origin}/runners/${cabinet.id}`)
    .then(() => setCopied("คัดลอกลิงก์แล้ว"), () => setCopied("คัดลอกไม่สำเร็จ"));

  return <Sheet title="ตั้งค่าตู้เหรียญ" onClose={onClose} testId="cabinet-settings" closeButton={false}>
    <form className="plan-form" onSubmit={(event) => { void submit(event); }}>
      {cabinet.name ? null : <div className="cabinet-explain">
        <p><b>ตั้งชื่อแล้ว นักวิ่งทุกคนที่เข้าสู่ระบบจะค้นหาคุณเจอ</b> (เมื่อเปิด public และมีการแข่งที่คนอื่นเห็นได้อย่างน้อยหนึ่งรายการ)</p>
        <p>เขาเห็น: ชื่อและรูปของตู้ การแข่งที่เป็น public หลังวันแข่ง ระยะ เวลา อันดับ PB และรูปกับใบประกาศที่เป็น public</p>
        <p>ที่ยังเป็นของคุณคนเดียว: อีเมล ชื่อ Google หัวใจ GPS กิจกรรมวิ่ง เอกสารก่อนแข่ง เลข BIB และการแข่งที่ยังไม่ถึง (เว้นแต่คุณเปิดเอง)</p>
      </div>}
      <label className="field-label">ชื่อตู้เหรียญ<input name="name" minLength={2} maxLength={40} required={cabinet.name !== null} defaultValue={cabinet.name ?? ""} placeholder="เช่น ต้น วิ่งช้า" autoComplete="off" /></label>
      <div className="field-label">รูปประจำตู้ (ไม่บังคับ)
        {picture ? <img className="cabinet-picture" src={picture.url} alt="รูปประจำตู้" /> : null}
        <input type="file" accept="image/*" aria-label="เลือกรูปประจำตู้" disabled={busy || offline} onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ""; }} />
        {picture ? <button className="quiet" type="button" onClick={() => setPicture(null)}>ลบรูป</button> : null}
      </div>
      <label className="switch-row">เปิดให้นักวิ่งคนอื่นเห็น (public)
        <input type="checkbox" role="switch" checked={isPublic} onChange={(event) => setPublic(event.target.checked)} />
      </label>
      {cabinet.name ? <div>
        <button type="button" className="secondary" onClick={() => { void copy(); }}>คัดลอกลิงก์ตู้เหรียญ</button>
        <p className="cabinet-note" role="status">{copied ?? "คนที่เปิดลิงก์ต้องเข้าสู่ระบบก่อน"}</p>
      </div> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="submit" disabled={busy || offline} title={reason} aria-busy={busy}>บันทึก</button>
        <button className="quiet" type="button" disabled={busy} onClick={onClose}>ยกเลิก</button>
      </div>
    </form>
  </Sheet>;
}
