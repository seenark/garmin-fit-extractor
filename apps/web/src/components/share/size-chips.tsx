import { SHARE_SIZES, type ShareSize } from "../../lib/share-card/options";

const SIZE_LABELS: Record<ShareSize, string> = {
  story: "9:16 Story",
  portrait: "4:5",
  square: "1:1",
};

export function SizeChips({ value, onChange }: { value: ShareSize; onChange: (size: ShareSize) => void }) {
  return <div className="share-strip" role="radiogroup" aria-label="ขนาดภาพ">
    {(Object.keys(SHARE_SIZES) as ShareSize[]).map((size) => <button key={size} type="button" role="radio" aria-checked={size === value} className="share-chip" onClick={() => onChange(size)}>
      <span className="share-ratio" style={{ aspectRatio: `${SHARE_SIZES[size].width} / ${SHARE_SIZES[size].height}` }} aria-hidden="true" />{SIZE_LABELS[size]} {SHARE_SIZES[size].width}×{SHARE_SIZES[size].height}
    </button>)}
  </div>;
}
