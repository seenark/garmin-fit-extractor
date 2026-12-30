import { useId, useState, type ChangeEvent, type CompositionEvent, type ReactNode } from "react";
import { HIDEABLE_CARDS } from "../../lib/year-wrap/cards/registry";
import type { MapDetail } from "../../lib/real-map/detail";
import { ART_TEXT_MAX, cleanArtText, cleanTagline, CLIP_SECONDS, RACE_SECONDS, type ClipId, type PhotoClipOptions, type WrapFormat, type WrapOptions } from "../../lib/year-wrap/options";
import { BackgroundPicker } from "../share/background-picker";
import { PhotoCrop } from "../share/photo-crop";
import { ThemeChips } from "../share/theme-chips";
import { Sheet } from "../sheet";

interface Props {
  options: WrapOptions;
  photo: ImageBitmap | null;
  /** The format on screen. */
  format: WrapFormat;
  /** Year Races only: the clip's length and the fields that name its Races. */
  races?: { total: number; names: ReactNode };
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
const DETAILS: { id: MapDetail; name: string }[] = [
  { id: "full", name: "เต็ม" }, { id: "streets", name: "ถนนกับอาคาร" }, { id: "route", name: "เฉพาะเส้นทาง" },
];
/** The clips whose length is a setting; Year Races takes its length from its Races. */
type TimedClipId = Exclude<ClipId, "races">;

const CLIP_TOGGLES: { readonly [Id in TimedClipId]: readonly { key: BooleanKey<WrapOptions[Id]>; name: string }[] } = {
  lines: [{ key: "glow", name: "เส้นเรืองแสง" }, { key: "month", name: "เดือน" }, { key: "elevation", name: "ความสูงสะสม" }],
  months: [{ key: "elevation", name: "ความสูงสะสม" }, { key: "globe", name: "ลูกโลกปิดท้าย" }],
  grid: [{ key: "elevation", name: "ความสูงสะสม" }],
  cover: [], art: [], provinces: [],
};
type BooleanKey<T> = { [Key in keyof T]: T[Key] extends boolean ? Key : never }[keyof T];

/** Every look option of the format on screen, in one sheet over its player. */
export function WrapSettings({ options, photo, format, races, onChange, onPhoto, onClose }: Props) {
  const brand = <label className="share-toggle">
    <span>Brand Mark</span>
    <input type="checkbox" checked={options.brand} onChange={(event) => onChange({ brand: event.currentTarget.checked })} />
  </label>;
  return <Sheet title="ตั้งค่า" onClose={onClose} testId="wrap-settings-sheet">
    <div className="wrap-settings">
      {format === "races" ? races && <RacesSettings options={options} onChange={onChange} brand={brand} {...races} />
        : format !== "story" ? <ClipSettings id={format} options={options} photo={photo} onChange={onChange} onPhoto={onPhoto} brand={brand} /> : <>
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

function SecondsSection({ label, value, range, note, onChange }: { label: string; value: number; range: { min: number; max: number; step: number }; note?: string; onChange: (seconds: number) => void }) {
  const id = useId();
  return <section className="share-section">
    <div className="share-section-head">
      <h3><label htmlFor={id}>{label}</label></h3>
      <output htmlFor={id}>{value} วินาที</output>
    </div>
    <input id={id} className="wrap-range" type="range" {...range} value={value} aria-valuetext={`${value} วินาที`} aria-describedby={note ? `${id}-note` : undefined}
      onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
    {note ? <p id={`${id}-note`} className="share-hint">{note}</p> : null}
  </section>;
}

/** 'รวม 46 วินาที', in minutes once past one. */
function totalLength(seconds: number): string {
  const whole = Math.round(seconds);
  if (whole <= 60) return `รวม ${whole} วินาที`;
  const rest = whole % 60;
  return `รวม ${Math.floor(whole / 60)} นาที${rest ? ` ${rest} วินาที` : ""}`;
}

function RacesSettings({ options, onChange, brand, total, names }: Pick<Props, "options" | "onChange"> & NonNullable<Props["races"]> & { brand: ReactNode }) {
  const look = options.races;
  const patch = (change: Partial<typeof look>) => onChange({ races: { ...look, ...change } });
  return <>
    <section className="share-section"><h3>ธีมสี</h3>
      <ThemeChips value={look.themeId} onChange={(themeId) => patch({ themeId })} />
    </section>
    <SecondsSection label="เวลาต่อสนาม" value={look.secondsPerRace} range={RACE_SECONDS} note={totalLength(total)} onChange={(secondsPerRace) => patch({ secondsPerRace })} />
    <section className="share-section"><h3>รายละเอียดแผนที่</h3>
      <div className="share-strip" role="radiogroup" aria-label="รายละเอียดแผนที่">
        {DETAILS.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={id === look.detail} className="share-chip" onClick={() => patch({ detail: id })}>{name}</button>)}
      </div>
    </section>
    <div className="share-panel wrap-settings-panel">
      <label className="share-toggle">
        <span>เวลาที่วิ่ง</span>
        <input type="checkbox" checked={look.time} onChange={(event) => patch({ time: event.currentTarget.checked })} />
      </label>
      {brand}
    </div>
    {names}
  </>;
}

function ClipSettings<Id extends TimedClipId>({ id, options, photo, onChange, onPhoto, brand }: Pick<Props, "options" | "photo" | "onChange" | "onPhoto"> & { id: Id; brand: ReactNode }) {
  const look = options[id];
  const patch = (change: object) => onChange({ [id]: { ...look, ...change } });
  const words = id === "cover" || id === "art" ? options[id] as PhotoClipOptions : null;
  return <>
    <section className="share-section"><h3>ธีมสี</h3>
      <ThemeChips value={look.themeId} onChange={(themeId) => patch({ themeId })} />
    </section>
    {words ? <section className="share-section"><h3>พื้นหลัง</h3>
      <BackgroundPicker opaque value={words.background} photo={photo} onChange={(background) => patch({ background })} onPhoto={onPhoto} />
      {photo && words.background === "photo" ? <PhotoCrop options={words} onChange={patch} /> : null}
    </section> : null}
    <SecondsSection label="ความยาว" value={look.seconds} range={{ ...CLIP_SECONDS, step: 1 }} onChange={(seconds) => patch({ seconds })} />
    {id === "lines" ? <TextSection label="ข้อความปิดท้าย" hint="ใส่ * ครอบคำที่อยากให้เป็นสีเน้น" value={options.lines.tagline} clean={cleanTagline} onChange={(tagline) => patch({ tagline })} /> : null}
    {id === "cover" ? <TextSection label="ข้อความ" hint="เว้นว่างได้" value={options.cover.text} clean={cleanTagline} onChange={(text) => patch({ text })} /> : null}
    {id === "art" ? <TextSection label="ข้อความ" hint={`สูงสุด ${ART_TEXT_MAX.lines} บรรทัด บรรทัดละ ${ART_TEXT_MAX.line} ตัวอักษร เว้นว่างได้`} rows={ART_TEXT_MAX.lines} value={options.art.text} clean={cleanArtText} onChange={(text) => patch({ text })} /> : null}
    <div className="share-panel wrap-settings-panel">
      {CLIP_TOGGLES[id].map(({ key, name }) => <label key={String(key)} className="share-toggle">
        <span>{name}</span>
        <input type="checkbox" checked={look[key] as boolean} onChange={(event) => patch({ [key]: event.currentTarget.checked })} />
      </label>)}
      {brand}
    </div>
  </>;
}

function TextSection({ label, hint, value, rows, clean, onChange }: { label: string; hint: string; value: string; rows?: number; clean: (text: string) => string; onChange: (text: string) => void }) {
  const id = useId();
  // The text of an input method still composing: cutting it then would break the composition, so it is cleaned once composed.
  const [composing, setComposing] = useState<string | null>(null);
  const commit = (text: string) => {
    setComposing(null);
    onChange(clean(text));
  };
  const field = {
    id, className: "wrap-text", value: composing ?? value, "aria-describedby": `${id}-hint`,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const { value: text } = event.currentTarget;
      if ((event.nativeEvent as InputEvent).isComposing) setComposing(text);
      else commit(text);
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => commit(event.currentTarget.value),
  };
  return <section className="share-section"><h3><label htmlFor={id}>{label}</label></h3>
    {rows ? <textarea {...field} rows={rows} /> : <input {...field} type="text" />}
    <p id={`${id}-hint`} className="share-hint">{hint}</p>
  </section>;
}
