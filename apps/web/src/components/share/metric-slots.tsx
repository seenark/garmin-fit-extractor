import { hasMetricValue, SHARE_METRIC_IDS, SHARE_METRICS, type MetricSource, type ShareMetric } from "../../lib/share-card/metrics";
import type { ShareOptions } from "../../lib/share-card/options";

const NAMES: Record<ShareMetric, string> = {
  distance: "ระยะทาง", timer: "เวลา (Timer Time)", pace: "pace เฉลี่ย", heartRate: "HR เฉลี่ย",
  power: "power เฉลี่ย", elevationGain: "elevation gain", cadence: "cadence เฉลี่ย",
};
const HERO_LABELS = ["ช่องหลัก 1", "ช่องหลัก 2"] as const;
const SECONDARY_LABELS = ["ช่องรอง 1", "ช่องรอง 2", "ช่องรอง 3"] as const;
const HIDDEN = "";

interface Props {
  source: MetricSource;
  hero: ShareOptions["hero"];
  secondary: ShareOptions["secondary"];
  disabled: boolean;
  onChange: (patch: Pick<ShareOptions, "hero"> | Pick<ShareOptions, "secondary">) => void;
}

/** Drawer section "ค่าที่แสดง": which metric fills each hero and secondary slot. */
export function MetricSlots({ source, hero, secondary, disabled, onChange }: Props) {
  const options = SHARE_METRIC_IDS.map((metric) => <option key={metric} value={metric}>
    {NAMES[metric]} ({SHARE_METRICS[metric].label}){hasMetricValue(metric, source) ? "" : " · ไม่มีข้อมูล"}
  </option>);
  return <fieldset className="share-slots" data-testid="share-metric-slots" disabled={disabled}>
    <legend>ค่าที่แสดง</legend>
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
  </fieldset>;
}
