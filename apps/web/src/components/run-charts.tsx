import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { defineChart, lineY, ruleX, type ChartRenderContext } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import "../charts.css";
import type { RunSeriesPoint, RunView } from "../lib/runs-types";
import { buildRunChartData, hasMetric, inspectRunPoint, lapBoundaryKm, metricDomain, type RunChartMetric, type RunChartRow } from "../lib/run-chart-data";
import { formatPace, formatPaceTick } from "../lib/formatters";

const metrics: { key: RunChartMetric; label: string; unit: string; color: string; read: (point: RunSeriesPoint) => string }[] = [
  { key: "pace", label: "Pace", unit: "นาที/กม.", color: "var(--color-pace)", read: (p) => formatPace(p.paceSecondsPerKm) },
  { key: "heartRate", label: "HR", unit: "bpm", color: "var(--color-hr)", read: (p) => p.heartRateBpm === null ? "ไม่มีข้อมูล" : `${Math.round(p.heartRateBpm)} bpm` },
  { key: "cadence", label: "Cadence", unit: "ก้าว/นาที", color: "var(--color-cadence)", read: (p) => p.cadenceStepsPerMinute === null ? "ไม่มีข้อมูล" : `${Math.round(p.cadenceStepsPerMinute)} ก้าว/นาที` },
  { key: "elevation", label: "ความสูง", unit: "ม.", color: "var(--color-elevation)", read: (p) => p.altitudeMeters === null ? "ไม่มีข้อมูล" : `${Math.round(p.altitudeMeters)} ม.` },
];
const kmText = (value: number) => `${value.toFixed(2)} กม.`;

export function RunCharts({ view }: { view: RunView }) {
  const id = useId();
  const data = useMemo(() => buildRunChartData(view.series), [view.series]);
  const laps = useMemo(() => lapBoundaryKm(data, view.laps), [data, view.laps]);
  const [key, setKey] = useState<RunChartMetric>("pace");
  const [selected, setSelected] = useState<number | null>(null);
  const rendered = useRef<ChartRenderContext<RunChartRow, number, number> | null>(null);
  const metric = metrics.find((m) => m.key === key)!;
  const domainY = useMemo(() => metricDomain(data.rows, key), [data.rows, key]);
  const point = selected === null ? null : data.points[selected] ?? null;

  const definition = useMemo(() => {
    const [low, high] = domainY ?? [0, 1];
    const [from, to] = data.domain ?? [0, 1];
    return defineChart({
      marks: [
        lineY(data.rows, { id: key, x: "km", y: key, points: true, stroke: metric.color, strokeWidth: 2 }),
        ruleX(laps, { id: "lap-boundaries", stroke: "var(--color-ink-2)", strokeDasharray: "4 5", strokeOpacity: 0.35 }),
        ruleX(point ? [point.distanceMeters! / 1000] : [], { id: "inspector", stroke: "var(--color-focus)", strokeWidth: 1.5 }),
      ],
      scales: {
        x: { scale: scaleLinear().domain([from, Math.max(to, from + 0.01)]), axis: { ticks: { format: (value) => `${Number(value).toFixed(1)}` } } },
        y: { scale: scaleLinear().domain([low, high]), reverse: key === "pace", grid: true, axis: { ticks: { format: (value) => key === "pace" ? formatPaceTick(Number(value)) : String(Math.round(Number(value))) } } },
      },
      theme: { background: "transparent", foreground: "var(--color-ink)", muted: "var(--color-muted)", grid: "var(--color-rule)" },
      margin: { left: 48, right: 12, top: 12, bottom: 28 },
      clip: true,
      focus: false,
      tooltip: false,
    });
  }, [data, domainY, key, laps, metric.color, point]);

  const inspectPointer = (event: PointerEvent<HTMLDivElement>) => {
    const context = rendered.current;
    if (!context) return;
    const bounds = context.svg.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * context.scene.width / bounds.width;
    const plot = context.scene.chart;
    if (x < plot.x || x > plot.x + plot.width) return;
    const atKm = context.scene.scales.x?.invert?.(x);
    const index = typeof atKm === "number" ? inspectRunPoint(data, atKm) : null;
    if (index !== null) setSelected(index);
  };
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = data.points.length - 1;
    const next = event.key === "ArrowRight" ? Math.min(last, (selected ?? -1) + 1)
      : event.key === "ArrowLeft" ? Math.max(0, (selected ?? 1) - 1)
      : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (next === null) return;
    event.preventDefault();
    setSelected(next);
  };

  return <section className="rd-section runs-charts" aria-labelledby={`${id}-title`}>
    <header className="rd-head"><h2 id={`${id}-title`}>กราฟ</h2></header>
    {data.domain ? <>
      <div className="segmented runs-chart-switch" role="radiogroup" aria-label="เลือกข้อมูลที่แสดง">
        {metrics.map((m) => <button key={m.key} type="button" role="radio" aria-checked={m.key === key} onClick={() => setKey(m.key)}>{m.label}</button>)}
      </div>
      <p className="runs-chart-readout" role="status" aria-live="polite" aria-atomic="true">
        {point ? <><strong>{kmText(point.distanceMeters! / 1000)}</strong> · {metric.read(point)}</> : <span className="muted">แตะหรือลากบนกราฟ เพื่อดูค่าที่แต่ละกิโลเมตร</span>}
      </p>
      {hasMetric(data.rows, key)
        ? <div className="runs-chart-interaction" tabIndex={0} role="group" aria-label={`ตรวจ ${metric.label} ตามระยะทาง`} aria-description="ลูกศรซ้าย/ขวาเลือกจุด" onKeyDown={step} onPointerMove={inspectPointer} onPointerDown={inspectPointer}>
          <Chart definition={definition} ariaLabel={`${metric.label} ตามระยะทาง (กม.)`} ariaDescription="เส้นประจางคือจุดเริ่มรอบ ช่วงที่ไม่มีข้อมูลหรือหยุดพักเส้นจะขาด" height={220} tabIndex={-1} onRender={(context) => { rendered.current = context; }} />
        </div>
        : <p className="muted runs-chart-empty">ไม่มีข้อมูล {metric.label} ในกิจกรรมนี้</p>}
      <p className="runs-chart-axis muted">แกนนอน: ระยะทาง (กม.) · หน่วย: {metric.unit}</p>
    </> : <p className="runs-chart-empty">ไม่มีข้อมูลระยะทางตามเวลา จึงไม่สร้างกราฟ</p>}
  </section>;
}
