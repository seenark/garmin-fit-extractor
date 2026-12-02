import { SHARE_STYLES } from "../../lib/share-card/styles";
import type { ShareStyleId } from "../../lib/share-card/options";

export function StyleStrip({ value, onChange }: { value: ShareStyleId; onChange: (style: ShareStyleId) => void }) {
  return <div className="share-strip" role="radiogroup" aria-label="สไตล์ภาพ">
    {Object.values(SHARE_STYLES).map((style) => <button key={style.id} type="button" role="radio" aria-checked={style.id === value} className="share-chip" onClick={() => onChange(style.id)}>{style.name}</button>)}
  </div>;
}
