import type { ShareOptions } from "../../lib/share-card/options";

type Crop = Pick<ShareOptions, "cropX" | "cropY">;

interface Props {
  options: Crop;
  onChange: (patch: Partial<Crop>) => void;
}

/** Drawer section: where the photo is cropped. Only meaningful while a photo is the background. */
export function PhotoCrop({ options, onChange }: Props) {
  return <section className="share-section share-crop" aria-labelledby="share-crop-heading">
    <h3 id="share-crop-heading">ภาพพื้นหลัง</h3>
    <label><span>ตำแหน่งแนวนอน</span>
      <input type="range" min={0} max={100} step={1} value={Math.round(options.cropX * 100)} aria-label="ตำแหน่งภาพแนวนอน" onChange={(event) => onChange({ cropX: Number(event.currentTarget.value) / 100 })} />
    </label>
    <label><span>ตำแหน่งแนวตั้ง</span>
      <input type="range" min={0} max={100} step={1} value={Math.round(options.cropY * 100)} aria-label="ตำแหน่งภาพแนวตั้ง" onChange={(event) => onChange({ cropY: Number(event.currentTarget.value) / 100 })} />
    </label>
  </section>;
}
