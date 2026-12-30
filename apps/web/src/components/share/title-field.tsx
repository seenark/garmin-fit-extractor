import { clampTitle, TITLE_PRESETS } from "../../lib/share-card/title";

interface Props {
  /** null = the default title. */
  value: string | null;
  /** What the card shows while `value` is null: the Race Name, else the matched workout title, else "RUN". */
  defaultTitle: string;
  onChange: (title: string | null) => void;
}

export function TitleField({ value, defaultTitle, onChange }: Props) {
  return <section className="share-section" aria-labelledby="share-title-heading">
    <div className="share-section-head">
      <h3 id="share-title-heading">ชื่อกิจกรรม</h3>
      <button type="button" className="quiet" disabled={value === null} onClick={() => onChange(null)}>ใช้ค่าเริ่มต้น</button>
    </div>
    <input type="text" aria-labelledby="share-title-heading" value={value ?? ""} placeholder={defaultTitle}
      onChange={(event) => { const text = clampTitle(event.currentTarget.value); onChange(text.trim() === "" ? null : text); }} />
    <div className="share-strip share-presets" role="group" aria-label="ชื่อสำเร็จรูป">
      {TITLE_PRESETS.map((preset) => <button key={preset} type="button" className="share-chip" aria-pressed={value === preset} onClick={() => onChange(preset)}>{preset}</button>)}
    </div>
  </section>;
}
