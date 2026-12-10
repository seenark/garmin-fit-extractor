import { DEFAULT_SHARE_OPTIONS, type ShareOptions } from "../../lib/share-card/options";
import { RulerDial } from "./ruler-dial";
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
  /** The card draws a route, so a plate under it means something. */
  routeAvailable: boolean;
  onChange: (patch: Partial<ShareOptions>) => void;
}

/** Map Context switch with its two ruler dials. A failed or unavailable map leaves the switch off and says why. */
export function MapToggle({ options, blocked, loading, problem, routeAvailable, onChange }: Props) {
  const permanent = problem === "no_gps" || problem === "outside_coverage";
  const hint = blocked ?? (problem ? PROBLEM_TEXT[problem] : loading ? "กำลังสร้างแผนที่…" : null);
  const checked = options.mapContext && blocked === null && !problem;
  // A plate only helps where the card background would swallow the route.
  const backdrop = options.background !== "theme";
  const dial = (label: string, key: "mapFade" | "mapRoundness" | "routeBackdrop", disabled = blocked !== null || permanent || loading) =>
    <RulerDial label={label} value={options[key] * 100} defaultValue={DEFAULT_SHARE_OPTIONS[key] * 100} disabled={disabled} onChange={(value) => onChange({ [key]: value / 100 })} />;
  return <div className="share-toggle-group">
    <label className="share-toggle">
      <span>แสดงแผนที่ด้านหลังเส้นทาง</span>
      <input type="checkbox" role="switch" checked={checked} disabled={blocked !== null || permanent} aria-describedby={hint ? "share-map-hint" : undefined} onChange={(event) => onChange({ mapContext: event.currentTarget.checked })} />
    </label>
    {hint ? <p id="share-map-hint" className="share-hint" role={problem ? "alert" : "status"}>{hint}</p> : null}
    {checked || backdrop ? <div className="share-map-levels">
      {checked ? <>{dial("ความจาง", "mapFade")}{dial("ความกลม", "mapRoundness")}</> : null}
      {backdrop ? dial("พื้นหลังเส้นทาง", "routeBackdrop", !routeAvailable) : null}
    </div> : null}
  </div>;
}
