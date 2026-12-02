import { hasMetricValue, SHARE_METRIC_IDS, type MetricSource, type ShareMetric } from "../../lib/share-card/metrics";
import type { ShareOptions } from "../../lib/share-card/options";

const NAMES: Record<ShareMetric, string> = {
  distance: "ระยะทาง", timer: "เวลา", pace: "Pace เฉลี่ย", heartRate: "HR เฉลี่ย",
  power: "Power เฉลี่ย", elevationGain: "ความสูงสะสม", cadence: "Cadence เฉลี่ย",
};
const HERO_LABELS = ["ตัวใหญ่ 1", "ตัวใหญ่ 2"] as const;
const SECONDARY_LABELS = ["ตัวเล็ก 1", "ตัวเล็ก 2", "ตัวเล็ก 3"] as const;
const HIDDEN = "";

interface Props {
  source: MetricSource;
  hero: ShareOptions["hero"];
  secondary: ShareOptions["secondary"];
  disabled: boolean;
  onChange: (patch: Pick<ShareOptions, "hero"> | Pick<ShareOptions, "secondary">) => void;
}

/** Drawer section "ตัวเลขบนภาพ": which metric fills each hero and secondary slot. */
export function MetricSlots({ source, hero, secondary, disabled, onChange }: Props) {
  const options = SHARE_METRIC_IDS.map((metric) => <option key={metric} value={metric}>
    {NAMES[metric]}{hasMetricValue(metric, source) ? "" : " · ไม่มีข้อมูล"}
  </option>);
  return <section className="share-section" aria-labelledby="share-metrics-heading" data-testid="share-metric-slots">
    <h3 id="share-metrics-heading">ตัวเลขบนภาพ</h3>
    <fieldset className="share-slots" disabled={disabled}>
    {hero.map((value, index) => <label key={`hero-${index}`}>
      {HERO_LABELS[index]}
      <select value={value} onChange={(event) => onChange({ hero: hero.map((current, at) => at === index ? event.currentTarget.value as ShareMetric : current) as ShareOptions["hero"] })}>{options}</select>
    </label>)}
    {secondary.map((value, index) => <label key={`secondary-${index}`}>
      {SECONDARY_LABELS[index]}
      <select value={value ?? HIDDEN} onChange={(event) => onChange({ secondary: secondary.map((current, at) => at === index ? event.currentTarget.value || null : current) as ShareOptions["secondary"] })}>
        <option value={HIDDEN}>ซ่อน</option>
        {options}
      </select>
    </label>)}
    </fieldset>
  </section>;
}
