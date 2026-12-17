import { HIDEABLE_CARDS } from "../../lib/year-wrap/cards/registry";
import type { WrapOptions } from "../../lib/year-wrap/options";
import { BackgroundPicker } from "../share/background-picker";
import { PhotoCrop } from "../share/photo-crop";
import { ThemeChips } from "../share/theme-chips";
import { Sheet } from "../sheet";

interface Props {
  options: WrapOptions;
  photo: ImageBitmap | null;
  onChange: (patch: Partial<WrapOptions>) => void;
  onPhoto: (photo: ImageBitmap) => void;
  onClose: () => void;
}

const STYLES: { id: WrapOptions["style"]; name: string }[] = [
  { id: "paper", name: "Paper" }, { id: "glass", name: "Glass" }, { id: "minimal", name: "Minimal" },
];
const LAYOUTS: { id: WrapOptions["routeLayout"]; name: string }[] = [
  { id: "separate", name: "แยกทีละรัน" }, { id: "overlay", name: "ซ้อนบนแผนที่เดียว" },
];

/** Every look option of the wrap, in one sheet over the story. */
export function WrapSettings({ options, photo, onChange, onPhoto, onClose }: Props) {
  return <Sheet title="ตั้งค่า" onClose={onClose} testId="wrap-settings-sheet">
    <div className="wrap-settings">
      <section className="share-section"><h3>ธีมสี</h3>
        <ThemeChips value={options.themeId} onChange={(themeId) => onChange({ themeId })} />
      </section>
      <section className="share-section"><h3>สไตล์ภาพ</h3>
        <div className="share-strip" role="radiogroup" aria-label="สไตล์ภาพ">
          {STYLES.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={id === options.style} className="share-chip" onClick={() => onChange({ style: id })}>{name}</button>)}
        </div>
      </section>
      <section className="share-section"><h3>พื้นหลัง</h3>
        <BackgroundPicker value={options.background} photo={photo} onChange={(background) => onChange({ background })} onPhoto={onPhoto} />
        {photo && options.background === "photo" ? <PhotoCrop options={options} onChange={onChange} /> : null}
      </section>
      <div className="share-panel wrap-settings-panel">
        {HIDEABLE_CARDS.map(({ id, title }) => <label key={id} className="share-toggle">
          <span>{title}</span>
          <input type="checkbox" checked={options.show[id]} onChange={(event) => onChange({ show: { ...options.show, [id]: event.currentTarget.checked } })} />
        </label>)}
        {options.show.routes ? <div className="share-strip" role="radiogroup" aria-label="รูปแบบเส้นทาง">
          {LAYOUTS.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={id === options.routeLayout} className="share-chip" onClick={() => onChange({ routeLayout: id })}>{name}</button>)}
        </div> : null}
        <label className="share-toggle">
          <span>Brand Mark</span>
          <input type="checkbox" checked={options.brand} onChange={(event) => onChange({ brand: event.currentTarget.checked })} />
        </label>
      </div>
    </div>
  </Sheet>;
}
