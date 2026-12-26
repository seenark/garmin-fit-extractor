import { useId, useState, type ReactNode } from "react";
import { HIDEABLE_CARDS } from "../../lib/year-wrap/cards/registry";
import { cleanTagline, LINES_SECONDS, type LinesOptions, type WrapFormat, type WrapOptions } from "../../lib/year-wrap/options";
import { BackgroundPicker } from "../share/background-picker";
import { PhotoCrop } from "../share/photo-crop";
import { ThemeChips } from "../share/theme-chips";
import { Sheet } from "../sheet";

interface Props {
  options: WrapOptions;
  photo: ImageBitmap | null;
  /** The year holds a drawable run, so Year Lines can be chosen. */
  linesAvailable: boolean;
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

const FORMATS: { id: WrapFormat; name: string }[] = [
  { id: "story", name: "สตอรี่" }, { id: "lines", name: "เส้นทางทั้งปี" },
];
const LINES_TOGGLES: { key: "glow" | "month" | "elevation"; name: string }[] = [
  { key: "glow", name: "เส้นเรืองแสง" }, { key: "month", name: "เดือน" }, { key: "elevation", name: "ความสูงสะสม" },
];

/** Every look option of the wrap, in one sheet over the player: the format first, then that format's own options. */
export function WrapSettings({ options, photo, linesAvailable, onChange, onPhoto, onClose }: Props) {
  const brand = <label className="share-toggle">
    <span>Brand Mark</span>
    <input type="checkbox" checked={options.brand} onChange={(event) => onChange({ brand: event.currentTarget.checked })} />
  </label>;
  return <Sheet title="ตั้งค่า" onClose={onClose} testId="wrap-settings-sheet">
    <div className="wrap-settings">
      {linesAvailable ? <section className="share-section"><h3>รูปแบบ</h3>
        <div className="share-strip" role="radiogroup" aria-label="รูปแบบ">
          {FORMATS.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={id === options.format} className="share-chip" onClick={() => onChange({ format: id })}>{name}</button>)}
        </div>
      </section> : null}
      {linesAvailable && options.format === "lines" ? <LinesSettings lines={options.lines} onChange={(patch) => onChange({ lines: { ...options.lines, ...patch } })} brand={brand} /> : <>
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
          {brand}
        </div>
      </>}
    </div>
  </Sheet>;
}

function LinesSettings({ lines, onChange, brand }: { lines: LinesOptions; onChange: (patch: Partial<LinesOptions>) => void; brand: ReactNode }) {
  const id = useId();
  // The text of an input method still composing: cutting it then would break the composition, so it is cleaned once composed.
  const [composing, setComposing] = useState<string | null>(null);
  const commit = (text: string) => {
    setComposing(null);
    onChange({ tagline: cleanTagline(text) });
  };
  return <>
    <section className="share-section"><h3>ธีมสี</h3>
      <ThemeChips value={lines.themeId} onChange={(themeId) => onChange({ themeId })} />
    </section>
    <section className="share-section">
      <div className="share-section-head">
        <h3><label htmlFor={`${id}-seconds`}>ความยาว</label></h3>
        <output htmlFor={`${id}-seconds`}>{lines.seconds} วินาที</output>
      </div>
      <input id={`${id}-seconds`} className="wrap-range" type="range" min={LINES_SECONDS.min} max={LINES_SECONDS.max} step={1} value={lines.seconds} aria-valuetext={`${lines.seconds} วินาที`}
        onChange={(event) => onChange({ seconds: event.currentTarget.valueAsNumber })} />
    </section>
    <section className="share-section"><h3><label htmlFor={`${id}-tagline`}>ข้อความปิดท้าย</label></h3>
      <input id={`${id}-tagline`} className="wrap-text" type="text" value={composing ?? lines.tagline} aria-describedby={`${id}-hint`}
        onChange={(event) => {
          const { value } = event.currentTarget;
          if ((event.nativeEvent as InputEvent).isComposing) setComposing(value);
          else commit(value);
        }}
        onCompositionEnd={(event) => commit(event.currentTarget.value)} />
      <p id={`${id}-hint`} className="share-hint">ใส่ * ครอบคำที่อยากให้เป็นสีเน้น</p>
    </section>
    <div className="share-panel wrap-settings-panel">
      {LINES_TOGGLES.map(({ key, name }) => <label key={key} className="share-toggle">
        <span>{name}</span>
        <input type="checkbox" checked={lines[key]} onChange={(event) => onChange({ [key]: event.currentTarget.checked })} />
      </label>)}
      {brand}
    </div>
  </>;
}
