import type { KeyboardEvent, ReactNode } from "react";
import { SHOE_CARD_ITEMS, type ShoeCardItem } from "../../lib/shoe-card/model";
import type { ShoeCardOptions } from "../../lib/shoe-card/options";
import { BackgroundPicker } from "../share/background-picker";
import { PhotoCrop } from "../share/photo-crop";
import { SizeChips } from "../share/size-chips";
import { ThemeChips } from "../share/theme-chips";

export type ShoeToolId = "style" | "theme" | "background" | "size" | "display";

export interface ShoeToolContext {
  options: ShoeCardOptions;
  photo: ImageBitmap | null;
  retired: boolean;
  onChange: (patch: Partial<ShoeCardOptions>) => void;
  onPhoto: (photo: ImageBitmap) => void;
}

const ITEM_LABELS: Record<ShoeCardItem, string> = {
  photo: "รูปรองเท้า", name: "ชื่อ", distance: "ระยะรวม", count: "จำนวนครั้ง", pace: "เพซเฉลี่ย",
  dates: "ช่วงวันที่ใช้", longest: "วิ่งไกลสุด", runTypes: "ระยะตาม Run Type", retired: "ป้ายปลดระวาง", brand: "Brand Mark",
};
const STYLES: { id: ShoeCardOptions["style"]; name: string }[] = [
  { id: "paper", name: "Paper" }, { id: "glass", name: "Glass" }, { id: "minimal", name: "Minimal" },
];

const icon = (...paths: string[]): ReactNode => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths.map((d) => <path key={d} d={d} />)}</svg>;

const TOOLS: Record<ShoeToolId, { label: string; icon: ReactNode; panel: (c: ShoeToolContext) => ReactNode }> = {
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
      {SHOE_CARD_ITEMS.filter((item) => item !== "retired" || c.retired).map((item) => <label key={item} className="share-toggle">
        <span>{ITEM_LABELS[item]}</span>
        <input type="checkbox" checked={c.options.show[item]} onChange={(event) => c.onChange({ show: { ...c.options.show, [item]: event.currentTarget.checked } })} />
      </label>)}
    </> },
};
const TOOL_IDS = Object.keys(TOOLS) as ShoeToolId[];
const tabId = (id: ShoeToolId) => `shoe-tab-${id}`;

export function ShoeToolBar({ value, onChange }: { value: ShoeToolId; onChange: (tool: ShoeToolId) => void }) {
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
    {TOOL_IDS.map((id) => <button key={id} id={tabId(id)} type="button" role="tab" aria-selected={id === value} aria-controls="shoe-tool-panel" tabIndex={id === value ? 0 : -1} className="quiet share-tool" onClick={() => onChange(id)}>
      {TOOLS[id].icon}<span>{TOOLS[id].label}</span>
    </button>)}
  </div>;
}

export function ShoeToolPanel({ tool, context }: { tool: ShoeToolId; context: ShoeToolContext }) {
  return <div key={tool} id="shoe-tool-panel" className="share-panel" role="tabpanel" aria-labelledby={tabId(tool)}>{TOOLS[tool].panel(context)}</div>;
}
