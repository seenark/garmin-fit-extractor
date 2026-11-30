import { useMemo, useState } from "react";
import { barY, defineChart, group } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import type { PlanWeek } from "../lib/plan-api";

type Metric = "distance" | "time";
const SHORT_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const weekLabel = (start: string) => `${Number(start.slice(8))} ${SHORT_MONTHS[Number(start.slice(5, 7)) - 1]}`;
const value = (w: PlanWeek, side: "planned" | "actual", metric: Metric) =>
  side === "planned" ? (metric === "distance" ? w.plannedDistanceMeters / 1000 : w.plannedDurationSeconds / 60)
    : (metric === "distance" ? w.actualDistanceMeters / 1000 : w.actualTimerTimeSeconds / 60);
const format = (n: number, metric: Metric) => metric === "distance" ? `${n.toFixed(1)} กม.` : `${Math.round(n)} นาที`;
const theme = { background: "transparent", foreground: "var(--color-ink)", muted: "var(--color-muted)", grid: "var(--color-rule)" };

interface Bar { week: string; series: "แผน" | "ทำจริง"; value: number }

/** Planned (outlined paper) vs actual (pace colour) per Monday-start week; a week with no Run plan shows actual only. */
export function WeeklyPlanChart({ weeks }: { weeks: readonly PlanWeek[] }) {
  const [metric, setMetric] = useState<Metric>("distance");
  const bars = useMemo(() => weeks.flatMap((w): Bar[] => [
    ...(w.plannedRuns > 0 ? [{ week: weekLabel(w.weekStart), series: "แผน" as const, value: value(w, "planned", metric) }] : []),
    { week: weekLabel(w.weekStart), series: "ทำจริง" as const, value: value(w, "actual", metric) },
  ]), [weeks, metric]);
  const definition = useMemo(() => defineChart({
    marks: [barY(bars, {
      x: "week", y: "value", z: "series", layout: group({ padding: 0.1 }), inset: 2,
      fill: (bar: Bar) => bar.series === "แผน" ? "var(--color-paper-3)" : "var(--color-pace)",
      stroke: (bar: Bar) => bar.series === "แผน" ? "var(--color-rule-strong)" : "var(--color-pace)",
      strokeWidth: 2,
      strokeDasharray: (bar: Bar) => bar.series === "แผน" ? "5 3" : "none",
    })],
    scales: {
      x: { scale: () => scaleBand<string>().domain(weeks.map((w) => weekLabel(w.weekStart))).padding(0.2) },
      y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format: (v) => String(Math.round(Number(v))) } } },
    },
    theme, margin: { left: 44, right: 12, top: 12, bottom: 32 }, focus: false, tooltip: false,
  }), [bars, weeks]);

  return <section className="card weekly-plan" aria-labelledby="weekly-plan-title">
    <div className="section-heading">
      <h2 id="weekly-plan-title">แผนเทียบที่ทำจริงรายสัปดาห์</h2>
      <div className="calendar-actions" role="group" aria-label="หน่วยของแท่ง">
        <button type="button" className="secondary" aria-pressed={metric === "distance"} onClick={() => setMetric("distance")}>ระยะทาง (กม.)</button>
        <button type="button" className="secondary" aria-pressed={metric === "time"} onClick={() => setMetric("time")}>เวลาจับ (นาที)</button>
      </div>
    </div>
    <p className="section-note weekly-legend"><span data-series="plan">แผน</span><span data-series="actual">ทำจริง</span> · สัปดาห์เริ่มวันจันทร์ · นับเฉพาะการวิ่ง</p>
    <div className="weekly-plan-chart" data-metric={metric}>
      <Chart definition={definition} ariaLabel={`แท่งรายสัปดาห์ ${metric === "distance" ? "ระยะทาง" : "เวลาจับ"}`} height={200} tabIndex={-1} />
    </div>
    <ul className="weekly-plan-values">{weeks.map((w) => <li key={w.weekStart} data-week={w.weekStart}>
      <strong>{weekLabel(w.weekStart)}</strong>
      <span>{w.plannedRuns > 0 ? `แผน ${format(value(w, "planned", metric), metric)}` : "ไม่มีแผน"}</span>
      <span>ทำจริง {format(value(w, "actual", metric), metric)}</span>
    </li>)}</ul>
  </section>;
}
