import type { KeyboardEvent, ReactNode } from "react";
import type { SummaryItem, SummaryRangeError } from "../../lib/summary-card/model";
import { SUMMARY_ITEMS } from "../../lib/summary-card/model";
import type { SummaryOptions } from "../../lib/summary-card/options";
import { BackgroundPicker } from "../share/background-picker";
import { PhotoCrop } from "../share/photo-crop";
import { SizeChips } from "../share/size-chips";
import { ThemeChips } from "../share/theme-chips";
import { RangePicker } from "./range-picker";

export type SummaryToolId = "range" | "style" | "theme" | "background" | "size" | "display";

export interface SummaryToolContext {
  from: string | undefined;
  to: string | undefined;
  rangeError: SummaryRangeError | null;
  options: SummaryOptions;
  photo: ImageBitmap | null;
  onRange: (from: string, to: string) => void;
  onChange: (patch: Partial<SummaryOptions>) => void;
  onPhoto: (photo: ImageBitmap) => void;
}

const ITEM_LABELS: Record<SummaryItem, string> = {
  distance: "ระยะรวม", time: "เวลารวม", count: "จำนวนครั้ง", pace: "เพซเฉลี่ย", elevation: "ความสูงสะสม",
  chart: "กราฟ", runTypes: "Run Type", routes: "Route Shape", brand: "Brand Mark",
};
const STYLES: { id: SummaryOptions["style"]; name: string }[] = [
  { id: "paper", name: "Paper" }, { id: "glass", name: "Glass" }, { id: "minimal", name: "Minimal" },
];
const LAYOUTS: { id: SummaryOptions["routeLayout"]; name: string }[] = [
  { id: "separate", name: "แยกทีละรัน" }, { id: "overlay", name: "ซ้อนบนแผนที่เดียว" },
];

const icon = (...paths: string[]): ReactNode => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths.map((d) => <path key={d} d={d} />)}</svg>;

/** Tool bar order is the key order. Each tool owns its label, icon and the controls its panel shows. */
const TOOLS: Record<SummaryToolId, { label: string; icon: ReactNode; panel: (c: SummaryToolContext) => ReactNode }> = {
  range: { label: "ช่วงวันที่", icon: icon("M4 6h16v14H4z", "M4 10h16", "M8 3v4", "M16 3v4"),
    panel: (c) => <RangePicker from={c.from} to={c.to} error={c.rangeError} onChange={c.onRange} /> },
  style: { label: "สไตล์", icon: icon("M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"),
    panel: (c) => <div className="share-strip" role="radiogroup" aria-label="สไตล์ภาพ">
      {STYLES.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={id === c.options.style} className="share-chip" onClick={() => c.onChange({ style: id })}>{name}</button>)}
    </div> },
  theme: { label: "ธีม", icon: icon("M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2s0-2 1.5-2h2a3 3 0 0 0 3-3c0-5-4-9-8-9z"),
    panel: (c) => <ThemeChips value={c.options.themeId} onChange={(themeId) => c.onChange({ themeId })} /> },
  background: { label: "พื้นหลัง", icon: icon("M3 5h18v14H3z", "M3 16l5-5 4 4 3-3 6 6"),
    panel: (c) => <>
      <BackgroundPicker value={c.options.background} photo={c.photo} onChange={(background) => c.onChange({ background })} onPhoto={c.onPhoto} />
      {c.photo && c.options.background === "photo" ? <PhotoCrop options={c.options} onChange={c.onChange} /> : null}
    </> },
  size: { label: "ขนาด", icon: icon("M4 4h16v16H4z", "M9 4v16"),
    panel: (c) => <SizeChips value={c.options.size} onChange={(size) => c.onChange({ size })} /> },
  display: { label: "แสดง", icon: icon("M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"),
    panel: (c) => <>
      {SUMMARY_ITEMS.map((item) => <label key={item} className="share-toggle">
        <span>{ITEM_LABELS[item]}</span>
        <input type="checkbox" checked={c.options.show[item]} onChange={(event) => c.onChange({ show: { ...c.options.show, [item]: event.currentTarget.checked } })} />
      </label>)}
      {c.options.show.routes ? <div className="share-strip" role="radiogroup" aria-label="รูปแบบเส้นทาง">
        {LAYOUTS.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={id === c.options.routeLayout} className="share-chip" onClick={() => c.onChange({ routeLayout: id })}>{name}</button>)}
      </div> : null}
    </> },
};
const TOOL_IDS = Object.keys(TOOLS) as SummaryToolId[];
const tabId = (id: SummaryToolId) => `summary-tab-${id}`;

export function SummaryToolBar({ value, onChange }: { value: SummaryToolId; onChange: (tool: SummaryToolId) => void }) {
  function onKeyDown(event: KeyboardEvent) {
    const at = TOOL_IDS.indexOf(value);
    const next = event.key === "ArrowRight" ? (at + 1) % TOOL_IDS.length : event.key === "ArrowLeft" ? (at + TOOL_IDS.length - 1) % TOOL_IDS.length
      : event.key === "Home" ? 0 : event.key === "End" ? TOOL_IDS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    onChange(TOOL_IDS[next]!);
    document.getElementById(tabId(TOOL_IDS[next]!))?.focus();
  }
  return <div className="share-tools" role="tablist" aria-label="เครื่องมือ" onKeyDown={onKeyDown}>
    {TOOL_IDS.map((id) => <button key={id} id={tabId(id)} type="button" role="tab" aria-selected={id === value} aria-controls="summary-tool-panel" tabIndex={id === value ? 0 : -1} className="quiet share-tool" onClick={() => onChange(id)}>
      {TOOLS[id].icon}<span>{TOOLS[id].label}</span>
    </button>)}
  </div>;
}

export function SummaryToolPanel({ tool, context }: { tool: SummaryToolId; context: SummaryToolContext }) {
  return <div key={tool} id="summary-tool-panel" className="share-panel" role="tabpanel" aria-labelledby={tabId(tool)}>{TOOLS[tool].panel(context)}</div>;
}
