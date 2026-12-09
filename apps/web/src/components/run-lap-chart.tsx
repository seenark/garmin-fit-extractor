import { useMemo } from "react";
import { formatDuration, formatHeartRate, formatKm, formatPaceTick } from "../lib/formatters";
import { autoLapMeters, buildLapChart, paceDifference, triggerText } from "../lib/lap-chart";
import type { RunLap } from "../lib/runs-types";

const kmText = (meters: number): string => `${formatKm(meters)} กม.`;

/** Laps as rows: number, pace and heart rate, and a bar whose length compares the lap's speed with the other laps. */
export function RunLapChart({ laps }: { laps: readonly RunLap[] }) {
  const model = useMemo(() => buildLapChart(laps), [laps]);
  const autoMeters = useMemo(() => autoLapMeters(model.columns), [model]);
  const { columns, averagePace, fastest, slowest } = model;

  return <section className="rd-section rd-laps" aria-labelledby="rd-laps-title">
    <header className="rd-head">
      <h2 id="rd-laps-title">Lap</h2>
      {columns.length ? <span className="rd-sub">{columns.length} lap</span> : null}
    </header>
    {!columns.length ? <p className="rd-note">ไม่มี Lap ที่บันทึกไว้</p> : <ol className="rd-rows rd-lap-rows">
      {columns.map((column, i) => {
        const diff = paceDifference(column.pace, averagePace);
        const compare = diff === null ? null : diff === 0 ? "เท่ากับเฉลี่ย" : `${diff < 0 ? "เร็ว" : "ช้า"}กว่าเฉลี่ย ${Math.abs(diff)} วิ`;
        const trigger = column.lap.trigger === "manual" ? triggerText(column.lap.trigger, autoMeters) : null;
        const tag = i === fastest && columns.length > 1 ? "เร็วที่สุด" : i === slowest ? "ช้าที่สุด" : null;
        return <li key={column.lap.index} className="rd-row rd-lap" data-fastest={i === fastest && columns.length > 1 ? "" : undefined}>
          <span className="rd-lap-no">{column.number}</span>
          <span className="rd-row-body">
            <span className="rd-row-text">
              <span className="rd-lap-pace">{formatPaceTick(column.pace)}<small> /กม. · HR {formatHeartRate(column.lap.summary.averageHeartRateBpm)}</small>{tag ? <em className="rd-lap-tag">{tag}</em> : null}</span>
              <span className="rd-row-sub">{[kmText(column.meters), formatDuration(column.lap.summary.timerTimeSeconds), compare, trigger].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="rd-lap-bar" aria-hidden="true"><i style={{ inlineSize: `${column.height}%` }} /></span>
          </span>
        </li>;
      })}
    </ol>}
  </section>;
}
