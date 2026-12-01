import { Link } from "@tanstack/react-router";
import type { RunOrder, RunPage } from "../lib/runs-types";
import { formatDateTime, formatDuration, formatHeartRate, formatNumber, formatPace } from "../lib/formatters";
import { RunProcessingStatus } from "./run-processing-status";
import "../runs.css";
interface HistoryTableProps {
  page: RunPage;
  search: { offset: number; order: RunOrder };
  selectMode: boolean;
  selected: ReadonlySet<string>;
  onSelect: (id: string, selected: boolean) => void;
  onPageChange: (offset: number) => void;
  onAddFiles: () => void;
}
export function HistoryTable({ page, search, selectMode, selected, onSelect, onPageChange, onAddFiles }: HistoryTableProps) {
  if (page.items.length === 0 && page.offset === 0) return <section className="card empty-state"><h2>ยังไม่มีกิจกรรมวิ่ง</h2><p>เพิ่มไฟล์ FIT หรือ ZIP จาก Garmin หรือเชื่อม Garmin จากเมนู + ด้านบน แล้วกิจกรรมจะขึ้นที่นี่</p><button type="button" className="secondary" onClick={onAddFiles}>เพิ่มไฟล์</button></section>;
  return <section className="card runs-history" aria-label="ประวัติกิจกรรมวิ่ง">
    <ul className="runs-list" data-testid="history-table">
      {page.items.map(item => <li key={item.id} className="runs-row">
        {selectMode ? <label className="runs-check"><input type="checkbox" aria-label={`เลือกกิจกรรม ${item.id}`} checked={selected.has(item.id)} onChange={event => onSelect(item.id, event.target.checked)} /></label> : null}
        <Link className="runs-row-link" to="/extractions/$id" params={{ id: item.id }} search={search}>
          <span className="runs-row-date">{formatDateTime(item.startTime)}</span>
          {item.possibleDuplicate ? <span className="section-note">อาจเป็นการวิ่งเดียวกัน · ยังเป็นกิจกรรมแยก</span> : null}
          <dl className="runs-row-stats">
            <div><dt>ระยะทาง</dt><dd>{item.summary.distanceMeters === null ? "ไม่มีข้อมูล" : `${formatNumber(item.summary.distanceMeters / 1000)} กม.`}</dd></div>
            <div><dt>เวลาจับ</dt><dd>{formatDuration(item.summary.timerTimeSeconds)}</dd></div>
            <div><dt>Pace เฉลี่ย</dt><dd>{formatPace(item.summary.averagePaceSecondsPerKm)}</dd></div>
            <div><dt>HR เฉลี่ย</dt><dd>{formatHeartRate(item.summary.averageHeartRateBpm)}</dd></div>
          </dl>
          {item.processing.status === "ready" ? null : <RunProcessingStatus processing={item.processing} />}
        </Link>
      </li>)}
    </ul>
    <div className="pagination"><button className="secondary" type="button" disabled={page.offset === 0} onClick={() => onPageChange(Math.max(0, page.offset - page.limit))}>ก่อนหน้า</button><span>{page.items.length ? page.offset + 1 : 0}–{Math.min(page.offset + page.items.length, page.total)} จาก {page.total}</span><button className="secondary" type="button" disabled={page.offset + page.limit >= page.total} onClick={() => onPageChange(page.offset + page.limit)}>ถัดไป</button></div>
  </section>;
}
