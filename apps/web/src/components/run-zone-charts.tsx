import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { barY, defineChart } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import type { RunHrZones, RunLap } from "../lib/runs-types";
import { formatDuration, formatPace, formatPaceTick } from "../lib/formatters";

interface Bar { label: string; value: number; }
const theme = { background: "transparent", foreground: "var(--color-ink)", muted: "var(--color-muted)", grid: "var(--color-rule)" };

function BarChart({ bars, color, ariaLabel, yTick }: { bars: Bar[]; color: string; ariaLabel: string; yTick: (value: number) => string }) {
  const definition = useMemo(() => defineChart({
    marks: [barY(bars, { x: "label", y: "value", inset: 3, fill: color })],
    scales: {
      x: { scale: () => scaleBand<string>().domain(bars.map((bar) => bar.label)).padding(0.16) },
      y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format: (value) => yTick(Number(value)) } } },
    },
    theme, margin: { left: 58, right: 16, top: 12, bottom: 32 }, focus: false, tooltip: false,
  }), [bars, color, yTick]);
  return <Chart definition={definition} ariaLabel={ariaLabel} height={180} tabIndex={-1} />;
}

const paceTick = (value: number) => formatPaceTick(value);
const durationTick = (value: number) => `${Math.round(value / 60)} น.`;

/** Recorded Garmin Laps only; laps without a recorded pace are omitted, never filled in. */
export function LapPaceChart({ laps }: { laps: readonly RunLap[] }) {
  const bars = useMemo(() => laps.flatMap((lap) => typeof lap.summary.averagePaceSecondsPerKm === "number" ? [{ label: `Lap ${lap.index + 1}`, value: lap.summary.averagePaceSecondsPerKm }] : []), [laps]);
  return <section className="card runs-lap-pace" aria-label="Pace ต่อ Lap">
    <h2>Pace ต่อ Lap</h2>
    {bars.length ? <>
      <p className="muted">ค่าเฉลี่ยจาก recorded lap summary · นาทีต่อกิโลเมตร · แท่งสั้นกว่าคือเร็วกว่า</p>
      <BarChart bars={bars} color="var(--color-pace)" ariaLabel="Pace ต่อ Lap" yTick={paceTick} />
      <ul className="runs-zone-values">{bars.map((bar) => <li key={bar.label}>{bar.label}: {formatPace(bar.value)}</li>)}</ul>
    </> : <p className="muted">ไม่มี Pace ต่อ Lap ที่บันทึกไว้</p>}
  </section>;
}

const SOURCE = { device: "ขอบเขตจากนาฬิกา (บันทึกในไฟล์ FIT)", user: "ขอบเขตที่คุณกำหนดเองในหน้าตั้งค่า" } as const;

function bucketLabel(index: number, count: number): string {
  return index === 0 ? "ต่ำกว่า Z1" : index === count - 1 ? `สูงกว่า Z${count - 2}` : `Z${index}`;
}

export function HrZoneChart({ zones }: { zones: RunHrZones | null | undefined }) {
  const bars = useMemo(() => zones?.buckets?.flatMap((bucket) => bucket.seconds === null ? [] : [{ label: bucketLabel(bucket.index, zones.buckets.length), value: bucket.seconds }]) ?? [], [zones]);
  return <section className="card runs-hr-zones" aria-label="เวลาใน HR Zone">
    <h2>เวลาใน HR Zone</h2>
    {!zones ? <p className="muted">ยังไม่มีผลวิเคราะห์สำหรับ HR Zone</p>
      : zones.source === "unknown" ? <p data-testid="hr-zones-unknown">ไม่ทราบ — ไฟล์นี้ไม่มีขอบเขต HR Zone จากนาฬิกา และยังไม่ได้ตั้งค่าเอง จึงไม่แสดงตัวเลข (ตั้งค่าได้ที่หน้า <Link to="/settings">ตั้งค่า</Link>)</p>
      : <>
        <p className="muted">{SOURCE[zones.source]} · Derived Analysis: นับเวลาจากบันทึกที่ต่อเนื่อง ไม่รวมช่วง timer หยุดและช่องว่างข้อมูล</p>
        {bars.length ? <BarChart bars={bars} color="var(--color-hr)" ariaLabel="เวลาในแต่ละ HR Zone" yTick={durationTick} /> : <p className="muted">ยังไม่มีผลเวลาใน zone ให้คำนวณใหม่ในหน้ากิจกรรมนี้</p>}
        <table className="runs-zone-values"><thead><tr><th scope="col">Zone</th><th scope="col">bpm</th><th scope="col">คำนวณจากบันทึก</th>{zones.source === "device" && <th scope="col">นาฬิกาบันทึก</th>}</tr></thead>
          <tbody>{zones.buckets.map((bucket) => <tr key={bucket.index}><th scope="row">{bucketLabel(bucket.index, zones.buckets.length)}</th>
            <td>{bucket.lowerBpm === null ? "<" : bucket.lowerBpm}{bucket.upperBpmExclusive === null ? "+" : `–${bucket.upperBpmExclusive}`}</td>
            <td>{formatDuration(bucket.seconds)}</td>{zones.source === "device" && <td>{formatDuration(bucket.deviceSeconds)}</td>}</tr>)}</tbody></table>
      </>}
  </section>;
}
