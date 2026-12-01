import { formatNumber, formatPaceTick } from "../lib/formatters";
import { lapRows } from "../lib/run-detail";
import type { RunLap } from "../lib/runs-types";

/** Recorded Garmin Laps only; the bar in each row is that lap's pace, longer = faster. */
export function RunLapTable({ laps }: { laps: readonly RunLap[] }) {
  const rows = lapRows(laps);
  return <section className="card run-laps" aria-label="ตาราง Lap">
    <h2>Lap</h2>
    {rows.length ? <div className="run-laps-scroll"><table>
      <thead><tr><th scope="col">Lap</th><th scope="col">ระยะ (ม.)</th><th scope="col">Pace (นาที/กม.)</th><th scope="col">HR (bpm)</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.index}>
        <th scope="row">{row.index + 1}</th>
        <td>{formatNumber(row.distanceMeters)}</td>
        <td><div className="lap-pace"><span className="lap-pace-value">{formatPaceTick(row.paceSecondsPerKm)}</span>{row.barPercent === null ? null : <span className="lap-pace-track" aria-hidden="true"><span className="lap-pace-bar" style={{ width: `${row.barPercent}%` }} /></span>}</div></td>
        <td>{row.heartRateBpm === null ? "—" : Math.round(row.heartRateBpm)}</td>
      </tr>)}</tbody>
    </table></div> : <p className="muted">ไม่มี Lap ที่บันทึกไว้</p>}
  </section>;
}
