import type { KeyboardEvent, ReactNode } from "react";
import type { ShareInput } from "../../lib/share-card/model";
import type { ShareOptions } from "../../lib/share-card/options";
import { SHARE_STYLE_MAP_CONTEXT } from "../../lib/share-card/styles";
import { BackgroundPicker } from "./background-picker";
import { FlyoverSettings } from "./flyover-settings";
import { MapToggle } from "./map-toggle";
import { MetricSlots } from "./metric-slots";
import { PhotoCrop } from "./photo-crop";
import { RouteToggle } from "./route-toggle";
import { SizeChips } from "./size-chips";
import { SplitsToggle } from "./splits-toggle";
import { StyleStrip } from "./style-strip";
import { ThemeChips } from "./theme-chips";
import { TitleField } from "./title-field";
import type { FlyoverBlock } from "./use-flyover";
import type { MapProblem } from "./use-map-context";

export type ToolId = "style" | "theme" | "background" | "size" | "metrics" | "title" | "map" | "display";

export interface ToolContext {
  pinned: ShareInput;
  options: ShareOptions;
  photo: ImageBitmap | null;
  map: { loading: boolean; problem: MapProblem | null };
  defaultTitle: string;
  onChange: (patch: Partial<ShareOptions>) => void;
  onStyle: (style: ShareOptions["style"]) => void;
  flyoverBlocked: FlyoverBlock | null;
  onPhoto: (photo: ImageBitmap) => void;
}

const icon = (...paths: string[]): ReactNode => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths.map((d) => <path key={d} d={d} />)}</svg>;

function mapBlocked({ options, pinned }: ToolContext): string | null {
  return !SHARE_STYLE_MAP_CONTEXT[options.style] ? "สไตล์นี้ยังไม่รองรับแผนที่"
    : pinned.routeShape === null ? "กิจกรรมนี้ไม่มี GPS จึงไม่มีแผนที่"
    : !options.showRoute ? "เปิดแสดงรูปทรงเส้นทางก่อน จึงจะมีแผนที่" : null;
}

/** Tool bar order is the key order. Each tool owns its label, icon and the controls its panel shows. */
const TOOLS: Record<ToolId, { label: string; icon: ReactNode; panel: (c: ToolContext) => ReactNode }> = {
  style: { label: "สไตล์", icon: icon("M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"),
    panel: (c) => <StyleStrip value={c.options.style} onChange={c.onStyle} input={c.pinned} options={c.options} photo={c.photo} flyoverBlocked={c.flyoverBlocked} /> },
  theme: { label: "ธีม", icon: icon("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 3v18"),
    panel: (c) => <ThemeChips value={c.options.theme} onChange={(theme) => c.onChange({ theme })} /> },
  background: { label: "พื้นหลัง", icon: icon("M4 5h16v14H4z", "m4 16 5-5 4 4 3-3 4 4", "M9 9h.01"),
    panel: (c) => <>
      <BackgroundPicker value={c.options.background} photo={c.photo} onChange={(background) => c.onChange({ background })} onPhoto={c.onPhoto} locked={c.options.style === "flyover" ? "Flyover ใช้แผนที่เป็นพื้นหลัง" : undefined} />
      {c.photo && c.options.background === "photo" && c.options.style !== "flyover" ? <PhotoCrop options={c.options} onChange={c.onChange} /> : null}
    </> },
  size: { label: "ขนาด", icon: icon("M6 2v14a2 2 0 0 0 2 2h14", "M18 22V8a2 2 0 0 0-2-2H2"),
    panel: (c) => <SizeChips value={c.options.size} onChange={(size) => c.onChange({ size })} /> },
  metrics: { label: "ตัวเลข", icon: icon("M4 9h16", "M4 15h16", "M10 3 8 21", "M16 3l-2 18"),
    panel: (c) => <MetricSlots source={c.pinned} hero={c.options.hero} secondary={c.options.secondary} onChange={c.onChange} /> },
  title: { label: "ชื่อ", icon: icon("M4 7V4h16v3", "M9 20h6", "M12 4v16"),
    panel: (c) => <TitleField value={c.options.title} defaultTitle={c.defaultTitle} onChange={(title) => c.onChange({ title })} /> },
  map: { label: "แผนที่", icon: icon("M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z", "M9 3v15", "M15 6v15"),
    panel: (c) => c.options.style === "flyover" ? <FlyoverSettings options={c.options} onChange={c.onChange} /> : <MapToggle options={c.options} blocked={mapBlocked(c)} loading={c.map.loading} problem={c.map.problem} routeAvailable={c.pinned.routeShape !== null && c.options.showRoute} onChange={c.onChange} /> },
  display: { label: "แสดง", icon: icon("M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"),
    panel: (c) => <>
      <RouteToggle checked={c.options.showRoute} available={c.pinned.routeShape !== null} onChange={(showRoute) => c.onChange({ showRoute })} locked={c.options.style === "flyover" ? "Flyover แสดงเส้นทางเสมอ" : undefined} />
      <SplitsToggle checked={c.options.showSplits} onChange={(showSplits) => c.onChange({ showSplits })} locked={c.options.style === "flyover" ? "Flyover ไม่มีที่สำหรับตารางเวลาสะสม" : undefined} />
      <label className="share-toggle">
        <span>แสดงโลโก้ Runner’s Garage</span>
        <input type="checkbox" checked={c.options.showBrandMark} onChange={(event) => c.onChange({ showBrandMark: event.currentTarget.checked })} />
      </label>
    </> },
};
const TOOL_IDS = Object.keys(TOOLS) as ToolId[];
const tabId = (id: ToolId) => `share-tab-${id}`;

export function ShareToolBar({ value, onChange }: { value: ToolId; onChange: (tool: ToolId) => void }) {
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
    {TOOL_IDS.map((id) => <button key={id} id={tabId(id)} type="button" role="tab" aria-selected={id === value} aria-controls="share-tool-panel" tabIndex={id === value ? 0 : -1} className="quiet share-tool" onClick={() => onChange(id)}>
      {TOOLS[id].icon}<span>{TOOLS[id].label}</span>
    </button>)}
  </div>;
}

export function ShareToolPanel({ tool, context }: { tool: ToolId; context: ToolContext }) {
  return <div key={tool} id="share-tool-panel" className="share-panel" role="tabpanel" aria-labelledby={tabId(tool)}>{TOOLS[tool].panel(context)}</div>;
}
