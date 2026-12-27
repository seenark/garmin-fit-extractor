import { useId, useState, type ReactNode } from "react";
import { HIDEABLE_CARDS } from "../../lib/year-wrap/cards/registry";
import { cleanTagline, CLIP_SECONDS, type LinesOptions, type MonthsOptions, type WrapFormat, type WrapOptions } from "../../lib/year-wrap/options";
import { BackgroundPicker } from "../share/background-picker";
import { PhotoCrop } from "../share/photo-crop";
import { ThemeChips } from "../share/theme-chips";
import { Sheet } from "../sheet";

interface Props {
  options: WrapOptions;
  photo: ImageBitmap | null;
  /** The format on screen. */
  format: WrapFormat;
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

const LINES_TOGGLES: { key: "glow" | "month" | "elevation"; name: string }[] = [
  { key: "glow", name: "เส้นเรืองแสง" }, { key: "month", name: "เดือน" }, { key: "elevation", name: "ความสูงสะสม" },
];

const MONTHS_TOGGLES: { key: "elevation" | "globe"; name: string }[] = [
  { key: "elevation", name: "ความสูงสะสม" }, { key: "globe", name: "ลูกโลกปิดท้าย" },
];

/** Every look option of the format on screen, in one sheet over its player. */
export function WrapSettings({ options, photo, format, onChange, onPhoto, onClose }: Props) {
  const brand = <label className="share-toggle">
    <span>Brand Mark</span>
    <input type="checkbox" checked={options.brand} onChange={(event) => onChange({ brand: event.currentTarget.checked })} />
  </label>;
  return <Sheet title="ตั้งค่า" onClose={onClose} testId="wrap-settings-sheet">
    <div className="wrap-settings">
      {format === "lines" ? <LinesSettings lines={options.lines} onChange={(patch) => onChange({ lines: { ...options.lines, ...patch } })} brand={brand} />
        : format === "months" ? <MonthsSettings months={options.months} onChange={(patch) => onChange({ months: { ...options.months, ...patch } })} brand={brand} /> : <>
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

function SecondsSection({ value, onChange }: { value: number; onChange: (seconds: number) => void }) {
  const id = useId();
  return <section className="share-section">
    <div className="share-section-head">
      <h3><label htmlFor={id}>ความยาว</label></h3>
      <output htmlFor={id}>{value} วินาที</output>
    </div>
    <input id={id} className="wrap-range" type="range" min={CLIP_SECONDS.min} max={CLIP_SECONDS.max} step={1} value={value} aria-valuetext={`${value} วินาที`}
      onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
  </section>;
}

function MonthsSettings({ months, onChange, brand }: { months: MonthsOptions; onChange: (patch: Partial<MonthsOptions>) => void; brand: ReactNode }) {
  return <>
    <section className="share-section"><h3>ธีมสี</h3>
      <ThemeChips value={months.themeId} onChange={(themeId) => onChange({ themeId })} />
    </section>
    <SecondsSection value={months.seconds} onChange={(seconds) => onChange({ seconds })} />
    <div className="share-panel wrap-settings-panel">
      {MONTHS_TOGGLES.map(({ key, name }) => <label key={key} className="share-toggle">
        <span>{name}</span>
        <input type="checkbox" checked={months[key]} onChange={(event) => onChange({ [key]: event.currentTarget.checked })} />
      </label>)}
      {brand}
    </div>
  </>;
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
    <SecondsSection value={lines.seconds} onChange={(seconds) => onChange({ seconds })} />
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
