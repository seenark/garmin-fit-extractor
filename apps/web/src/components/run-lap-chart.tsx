import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { formatDuration, formatHeartRate, formatPace, formatPaceTick } from "../lib/formatters";
import { autoLapMeters, buildLapChart, compareText, triggerText, type LapColumn } from "../lib/lap-chart";
import type { RunLap } from "../lib/runs-types";

const kmText = (meters: number): string => `${(meters / 1000).toFixed(2)} กม.`;

function lapSummary(column: LapColumn, averagePace: number | null, autoMeters: number | null): string {
  const trigger = triggerText(column.lap.trigger, autoMeters);
  return `Lap ${column.number}, ${kmText(column.meters)}, ${formatDuration(column.lap.summary.timerTimeSeconds)}, pace ${formatPace(column.pace)}, หัวใจ ${formatHeartRate(column.lap.summary.averageHeartRateBpm)}, ${compareText(column.pace, averagePace).text}${trigger ? `, ${trigger}` : ""}`;
}

/** One fixed-height column chart for all Garmin Laps: taller = faster, width = distance, dashed line = average pace. */
export function RunLapChart({ laps }: { laps: readonly RunLap[] }) {
  const model = useMemo(() => buildLapChart(laps), [laps]);
  const autoMeters = useMemo(() => autoLapMeters(model.columns), [model]);
  const [pick, setPick] = useState<{ laps: readonly RunLap[]; index: number } | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const { columns, averagePace, averageHeight, fastest, slowest, totalMeters } = model;

  if (!columns.length) {
    return <section className="card lap-column" aria-labelledby="lap-column-title">
      <h2 id="lap-column-title">Lap</h2>
      <p className="lap-column-empty">ไม่มี Lap ที่บันทึกไว้</p>
    </section>;
  }

  const selected = pick && pick.laps === laps ? Math.min(pick.index, columns.length - 1) : fastest;
  const select = (index: number) => setPick({ laps, index: Math.max(0, Math.min(columns.length - 1, index)) });
  const column = columns[selected];
  const compare = compareText(column.pace, averagePace);
  const trigger = triggerText(column.lap.trigger, autoMeters);
  const hasManual = columns.some((c) => c.lap.trigger === "manual");

  const indexAt = (clientX: number): number => {
    const slots = plot.current?.children;
    if (!slots) return selected;
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < slots.length; i++) {
      const rect = slots[i].getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right) return i;
      const distance = Math.min(Math.abs(clientX - rect.left), Math.abs(clientX - rect.right));
      if (distance < bestDistance) { bestDistance = distance; best = i; }
    }
    return best;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    pressed.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    select(indexAt(event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" || pressed.current) select(indexAt(event.clientX));
  };
  const onPointerUp = () => { pressed.current = false; };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 };
    if (event.key in step) select(selected + step[event.key]);
    else if (event.key === "Home") select(0);
    else if (event.key === "End") select(columns.length - 1);
    else return;
    event.preventDefault();
  };

  return <section className="card lap-column" aria-labelledby="lap-column-title">
    <h2 id="lap-column-title">Lap</h2>
    <p className="lap-column-intro">Lap คือท่อนย่อยของการวิ่ง (ปกติท่อนละ 1 กม.) ใช้ดูว่าช่วงไหนคุณวิ่งเร็วขึ้นหรือช้าลง</p>

    <div className="lap-column-chart">
      <div className="lap-column-plotwrap">
        <div
          ref={plot}
          className="lap-column-plot"
          role="slider"
          tabIndex={0}
          aria-label="เลือก Lap ดูรายละเอียด"
          aria-orientation="horizontal"
          aria-valuemin={1}
          aria-valuemax={columns.length}
          aria-valuenow={column.number}
          aria-valuetext={lapSummary(column, averagePace, autoMeters)}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {columns.map((c, i) => <div key={c.lap.index} className="lap-column-slot" style={{ flexGrow: c.widthWeight }} data-selected={i === selected ? "" : undefined}>
            <span
              className="lap-column-bar"
              data-faster={averagePace !== null && c.pace !== null && c.pace < averagePace ? "" : undefined}
              style={{ height: `${c.height}%`, animationDelay: `${Math.min(i * 4, 60)}ms` }}
            />
          </div>)}
        </div>
        {averageHeight === null ? null : <div className="lap-column-avg" style={{ bottom: `${averageHeight}%` }} aria-hidden="true">
          <span className="lap-column-avg-label">เฉลี่ย {formatPaceTick(averagePace)}</span>
        </div>}
      </div>

      <div className="lap-column-marks" aria-hidden="true">
        {columns.map((c) => <span key={c.lap.index} className="lap-column-mark" style={{ flexGrow: c.widthWeight }}>
          {c.lap.trigger === "manual" ? <i className="lap-column-dot" /> : null}
        </span>)}
      </div>
      <div className="lap-column-axis" aria-hidden="true">
        <span>0</span>
        <span>{kmText(totalMeters)}</span>
      </div>
    </div>

    <p className="lap-column-caption">
      <span className="lap-column-key lap-column-key-fast" aria-hidden="true" />แท่งสูง = วิ่งเร็วกว่าเฉลี่ย
      <span className="lap-column-key lap-column-key-slow" aria-hidden="true" />แท่งเตี้ย = ช้ากว่า
      · แท่งกว้าง = ท่อนยาว · เส้นประ = pace เฉลี่ยทั้งวัน
      {hasManual ? <> · <i className="lap-column-dot lap-column-dot-inline" aria-hidden="true" /> = ท่อนที่คุณกด Lap เอง</> : null}
      <br />ความสูงแท่งใช้เทียบ Lap กันเท่านั้น (ฐานกราฟไม่ได้เริ่มที่ศูนย์)
    </p>

    <div className="lap-column-detail" aria-live="polite" aria-atomic="true">
      <div className="lap-column-detail-head">
        <button type="button" className="lap-column-step" onClick={() => select(selected - 1)} disabled={selected === 0} aria-label="Lap ก่อนหน้า">‹</button>
        <div className="lap-column-title" key={column.number}>
          <strong>Lap {column.number}</strong>
          <span className="lap-column-dist">{kmText(column.meters)}</span>
          {selected === fastest && columns.length > 1 ? <span className="lap-column-tag lap-column-tag-fast">เร็วที่สุด</span> : null}
          {selected === slowest ? <span className="lap-column-tag">ช้าที่สุด</span> : null}
        </div>
        <button type="button" className="lap-column-step" onClick={() => select(selected + 1)} disabled={selected === columns.length - 1} aria-label="Lap ถัดไป">›</button>
      </div>
      <dl className="lap-column-stats" key={`s${column.number}`}>
        <div><dt>เวลา</dt><dd>{formatDuration(column.lap.summary.timerTimeSeconds)}</dd></div>
        <div><dt>Pace (นาทีต่อกม.)</dt><dd>{formatPaceTick(column.pace)}</dd></div>
        <div><dt>หัวใจเฉลี่ย</dt><dd>{column.lap.summary.averageHeartRateBpm === null ? "—" : `${Math.round(column.lap.summary.averageHeartRateBpm)} ครั้ง/นาที`}</dd></div>
      </dl>
      <p className="lap-column-compare" data-tone={compare.tone}>{compare.text}</p>
      <p className="lap-column-trigger">{trigger}</p>
      <p className="lap-column-hint">แตะหรือลากนิ้วบนกราฟเพื่อเลือก Lap</p>
    </div>

    <ol className="lap-column-sr" aria-label="สรุปทุก Lap">
      {columns.map((c) => <li key={c.lap.index}>{lapSummary(c, averagePace, autoMeters)}</li>)}
    </ol>
  </section>;
}
