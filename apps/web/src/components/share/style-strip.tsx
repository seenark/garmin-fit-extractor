import type { ShareInput } from "../../lib/share-card/model";
import type { ShareOptions, ShareStyleId } from "../../lib/share-card/options";
import { SHARE_SIZES } from "../../lib/share-card/options";
import { SHARE_STYLES } from "../../lib/share-card/styles";
import { useStyleThumbnails } from "./use-style-thumbnails";

interface Props { value: ShareStyleId; onChange: (style: ShareStyleId) => void; input: ShareInput; options: ShareOptions; photo: ImageBitmap | null }

export function StyleStrip({ value, onChange, input, options, photo }: Props) {
  const thumbnails = useStyleThumbnails(input, options, photo);
  const { width, height } = SHARE_SIZES[options.size];
  return <div className="share-strip share-styles" role="radiogroup" aria-label="สไตล์ภาพ">
    {Object.values(SHARE_STYLES).map((style) => <button key={style.id} type="button" role="radio" aria-checked={style.id === value} aria-label={style.name} className="share-style" onClick={() => onChange(style.id)}>
      <span className="share-thumb" style={{ aspectRatio: `${width} / ${height}` }}>{thumbnails[style.id] ? <img src={thumbnails[style.id]} alt="" /> : null}</span>
      <span>{style.name}</span>
    </button>)}
  </div>;
}
