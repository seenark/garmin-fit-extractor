import type { MapLevel, ShareOptions } from "../../lib/share-card/options";
import type { MapProblem } from "./use-map-context";

const PROBLEM_TEXT: Record<MapProblem, string> = {
  no_gps: "กิจกรรมนี้ไม่มี GPS จึงไม่มีแผนที่",
  outside_coverage: "เส้นทางนี้อยู่นอกประเทศไทย จึงยังไม่มีแผนที่",
  tiles_unavailable: "แผนที่ยังไม่พร้อม ลองใหม่ภายหลัง",
  render_failed: "แผนที่ยังไม่พร้อม ลองใหม่ภายหลัง",
};

interface Props {
  options: ShareOptions;
  /** Why the switch cannot be used right now, from what is known without asking the server. */
  blocked: string | null;
  loading: boolean;
  problem: MapProblem | null;
  disabled: boolean;
  onChange: (patch: Partial<ShareOptions>) => void;
}

/** Map Context switch with its two 5-step sliders. A failed or unavailable map leaves the switch off and says why. */
export function MapToggle({ options, blocked, loading, problem, disabled, onChange }: Props) {
  const permanent = problem === "no_gps" || problem === "outside_coverage";
  const hint = blocked ?? (problem ? PROBLEM_TEXT[problem] : loading ? "กำลังสร้างแผนที่…" : null);
  const checked = options.mapContext && blocked === null && !problem;
  const slider = (label: string, key: "mapFade" | "mapRoundness") => <label className="share-map-level"><span>{label}</span>
    <input type="range" min={1} max={5} step={1} value={options[key]} aria-label={label} disabled={disabled} onChange={(event) => onChange({ [key]: Number(event.currentTarget.value) as MapLevel })} />
  </label>;
  return <div className="share-toggle-group">
    <label className="share-toggle">
      <span>แสดงแผนที่ด้านหลังเส้นทาง</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled || blocked !== null || permanent} aria-describedby={hint ? "share-map-hint" : undefined} onChange={(event) => onChange({ mapContext: event.currentTarget.checked })} />
    </label>
    {hint ? <p id="share-map-hint" className="share-hint" role={problem ? "alert" : "status"}>{hint}</p> : null}
    {checked ? <div className="share-map-levels">{slider("ความจาง", "mapFade")}{slider("ความกลม", "mapRoundness")}</div> : null}
  </div>;
}
