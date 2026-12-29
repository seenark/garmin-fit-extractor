import { useRef, useState } from "react";
import type { ShareBackground } from "../../lib/share-card/options";
import { loadSharePhoto } from "../../lib/share-card/photo";

const BACKGROUNDS: { id: ShareBackground; name: string }[] = [
  { id: "theme", name: "ธีม" },
  { id: "photo", name: "ภาพถ่าย" },
  { id: "transparent", name: "โปร่งใส" },
];

interface Props {
  opaque?: boolean;
  value: ShareBackground;
  photo: ImageBitmap | null;
  onChange: (background: ShareBackground) => void;
  onPhoto: (photo: ImageBitmap) => void;
}

/** Background chips plus the local photo input. The photo is decoded in the browser and never uploaded; a rejected file leaves the previous photo in place. */
export function BackgroundPicker({ opaque = false, value, photo, onChange, onPhoto }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    try {
      onPhoto(await loadSharePhoto(file));
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "อ่านภาพไม่สำเร็จ");
    }
  }

  function choose(id: ShareBackground) {
    onChange(id);
    if (id === "photo" && !photo) input.current?.click();
  }

  return <div className="share-background">
    <div className="share-strip" role="radiogroup" aria-label="พื้นหลัง">
      {BACKGROUNDS.filter(({ id }) => !opaque || id !== "transparent").map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={id === value} className="share-chip" onClick={() => choose(id)}>{name}</button>)}
    </div>
    {value === "photo" ? <button type="button" className="secondary" onClick={() => input.current?.click()}>{photo ? "เปลี่ยนภาพถ่าย" : "เลือกภาพถ่าย"}</button> : null}
    <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp" aria-label="ไฟล์ภาพถ่าย" onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      void pick(file);
    }} />
    {error ? <p className="share-status" role="alert">{error}</p> : null}
  </div>;
}
