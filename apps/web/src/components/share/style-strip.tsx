import { useState } from "react";
import type { ShareInput } from "../../lib/share-card/model";
import type { ShareOptions, ShareStyleId } from "../../lib/share-card/options";
import { SHARE_STYLE_GROUPS, SHARE_STYLE_NAMES, shareStyleGroup } from "../../lib/share-card/styles";
import type { FlyoverBlock } from "./use-flyover";
import { useCenterChecked } from "./use-center-checked";
import { useStyleThumbnails } from "./use-style-thumbnails";

const BLOCKED: Record<FlyoverBlock, { short: string; full: string }> = {
  no_gps: { short: "ต้องมี GPS", full: "กิจกรรมนี้ไม่มี GPS จึงใช้ Flyover ไม่ได้" },
  outside_thailand: { short: "เฉพาะในไทย", full: "Flyover ใช้ได้กับรันในประเทศไทยเท่านั้น" },
};

interface Props { value: ShareStyleId; onChange: (style: ShareStyleId) => void; input: ShareInput; options: ShareOptions; photo: ImageBitmap | null; /** Why Flyover cannot be picked. */ flyoverBlocked: FlyoverBlock | null }

export function StyleStrip({ value, onChange, input, options, photo, flyoverBlocked }: Props) {
  const [group, setGroup] = useState(() => shareStyleGroup(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setGroup(shareStyleGroup(value));
  }
  const open = SHARE_STYLE_GROUPS.find((g) => g.id === group) ?? SHARE_STYLE_GROUPS[0];
  const thumbnails = useStyleThumbnails(input, options, photo, open.styles);
  const groups = useCenterChecked<HTMLDivElement>([open.id]);
  const styles = useCenterChecked<HTMLDivElement>([value, open.id, options.size]);
  return <div className="share-style-picker">
    <div ref={groups} className="share-strip share-groups" role="radiogroup" aria-label="กลุ่มสไตล์">
      {SHARE_STYLE_GROUPS.map((g) => <button key={g.id} type="button" role="radio" aria-checked={g.id === open.id} className="share-chip" onClick={() => setGroup(g.id)}>{g.name}</button>)}
    </div>
    <div ref={styles} className="share-strip share-styles" role="radiogroup" aria-label="สไตล์ภาพ">
      {open.styles.map((id) => {
        const blocked = id === "flyover" && flyoverBlocked ? BLOCKED[flyoverBlocked] : null;
        return <button key={id} type="button" role="radio" aria-checked={id === value} aria-label={SHARE_STYLE_NAMES[id]} aria-describedby={blocked ? "share-flyover-reason" : undefined} disabled={blocked !== null} className="share-style" onClick={() => onChange(id)}>
          <span className="share-thumb">{thumbnails[id] ? <img src={thumbnails[id]} alt="" /> : null}{blocked ? <span className="share-thumb-reason">{blocked.short}</span> : null}</span>
          {blocked ? <span id="share-flyover-reason" hidden>{blocked.full}</span> : null}
          <span>{SHARE_STYLE_NAMES[id]}</span>
        </button>;
      })}
    </div>
  </div>;
}
