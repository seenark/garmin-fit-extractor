import { useState } from "react";
import type { ShareInput } from "../../lib/share-card/model";
import type { ShareOptions, ShareStyleId } from "../../lib/share-card/options";
import { SHARE_SIZES } from "../../lib/share-card/options";
import { SHARE_STYLE_GROUPS, SHARE_STYLE_NAMES, shareStyleGroup } from "../../lib/share-card/styles";
import { useCenterChecked } from "./use-center-checked";
import { useStyleThumbnails } from "./use-style-thumbnails";

interface Props { value: ShareStyleId; onChange: (style: ShareStyleId) => void; input: ShareInput; options: ShareOptions; photo: ImageBitmap | null }

export function StyleStrip({ value, onChange, input, options, photo }: Props) {
  const [group, setGroup] = useState(() => shareStyleGroup(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setGroup(shareStyleGroup(value));
  }
  const open = SHARE_STYLE_GROUPS.find((g) => g.id === group) ?? SHARE_STYLE_GROUPS[0];
  const thumbnails = useStyleThumbnails(input, options, photo, open.styles);
  const { width, height } = SHARE_SIZES[options.size];
  const groups = useCenterChecked<HTMLDivElement>([open.id]);
  const styles = useCenterChecked<HTMLDivElement>([value, open.id, options.size]);
  return <div className="share-style-picker">
    <div ref={groups} className="share-strip share-groups" role="radiogroup" aria-label="กลุ่มสไตล์">
      {SHARE_STYLE_GROUPS.map((g) => <button key={g.id} type="button" role="radio" aria-checked={g.id === open.id} className="share-chip" onClick={() => setGroup(g.id)}>{g.name}</button>)}
    </div>
    <div ref={styles} className="share-strip share-styles" role="radiogroup" aria-label="สไตล์ภาพ">
      {open.styles.map((id) => <button key={id} type="button" role="radio" aria-checked={id === value} aria-label={SHARE_STYLE_NAMES[id]} className="share-style" onClick={() => onChange(id)}>
        <span className="share-thumb" style={{ aspectRatio: `${width} / ${height}` }}>{thumbnails[id] ? <img src={thumbnails[id]} alt="" /> : null}</span>
        <span>{SHARE_STYLE_NAMES[id]}</span>
      </button>)}
    </div>
  </div>;
}
