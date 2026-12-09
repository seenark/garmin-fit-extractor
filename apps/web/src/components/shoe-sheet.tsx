import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { deleteShoePhoto, putShoePhoto, saveShoe, type Shoe } from "../lib/shoes-api";
import { Sheet } from "./sheet";

const blank = (v: string) => v.trim() || null;

const MAX_PHOTO_BYTES = 300 * 1024;
const MAX_LONG_SIDE = 1024;

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));

/** Resize to <=1024px on the long side and re-encode (WebP, else JPEG) under 300 KiB. Canvas output carries no EXIF. */
export async function preparePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    for (let scale = Math.min(1, MAX_LONG_SIDE / Math.max(bitmap.width, bitmap.height)); scale > 0.2; scale *= 0.75) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const type of ["image/webp", "image/jpeg"]) {
        for (const quality of [0.85, 0.7, 0.55, 0.4]) {
          const blob = await encode(canvas, type, quality);
          if (!blob || blob.type !== type) break; // browser cannot encode this type
          if (blob.size <= MAX_PHOTO_BYTES) return blob;
        }
      }
    }
    throw new Error("photo too large");
  } finally { bitmap.close(); }
}

/** Add (shoe null) or edit a Shoe. Brand and model are required; the rest is optional. */
export function ShoeSheet({ shoe, onClose, onSaved }: { shoe: Shoe | null; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { offline, reason } = useOffline();
  // undefined = unchanged, null = remove, Blob = replace (applied on save).
  const [photo, setPhoto] = useState<Blob | null | undefined>(undefined);
  const [preview, setPreview] = useState<string | null>(shoe?.photoUrl ?? null);
  useEffect(() => () => { if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview); }, [preview]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const blob = await preparePhoto(file);
      setPhoto(blob); setPreview(URL.createObjectURL(blob));
    } catch {
      setError("ใช้รูปนี้ไม่ได้ เลือกรูป JPEG, PNG หรือ WebP อื่น");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (name: string) => String(f.get(name) ?? "");
    const km = text("km").trim();
    setBusy(true); setError(null);
    try {
      const saved = await saveShoe({
        brand: text("brand"), model: text("model"), nickname: blank(text("nickname")), size: blank(text("size")),
        startingDistanceMeters: km ? Math.round(Number(km) * 1000) : 0,
      }, shoe?.id);
      if (photo) await putShoePhoto(saved.id, photo);
      else if (photo === null && shoe?.photoUrl) await deleteShoePhoto(saved.id);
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
      <div className="field-label">รูปรองเท้า (ไม่บังคับ)
        {preview ? <img className="shoe-photo" data-testid="shoe-photo-preview" src={preview} alt={`รูปรองเท้า ${shoe?.displayName ?? ""}`.trim()} /> : null}
        <input type="file" accept="image/*" aria-label="เลือกรูปรองเท้า" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
        {preview ? <button className="secondary" type="button" onClick={() => { setPhoto(null); setPreview(null); }}>ลบรูป</button> : null}
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="submit" disabled={busy || offline} title={reason} aria-busy={busy}>บันทึก</button>
        <button className="secondary" type="button" disabled={busy} onClick={onClose}>ยกเลิก</button>
      </div>
    </form>
  </Sheet>;
}
