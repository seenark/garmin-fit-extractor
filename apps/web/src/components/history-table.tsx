import { Link, useRouter } from "@tanstack/react-router";
import type { RunOrder, RunPage } from "../lib/runs-types";
import { formatDateTime, formatNumber, formatPaceTick } from "../lib/formatters";
import { Chevron } from "./chevron";
import { ShoeChip } from "./shoe-chip";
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
  const router = useRouter();
  if (page.items.length === 0 && page.offset === 0) return <section className="card empty-state"><h2>ยังไม่มีกิจกรรมวิ่ง</h2><p>เพิ่มไฟล์ FIT หรือ ZIP จาก Garmin หรือเชื่อม Garmin จากเมนู + ด้านบน แล้วกิจกรรมจะขึ้นที่นี่</p><button type="button" className="secondary" onClick={onAddFiles}>เพิ่มไฟล์</button></section>;
  return <section className="card card-list runs-history" aria-label="ประวัติกิจกรรมวิ่ง">
    <ul className="runs-list" data-testid="history-table">
      {page.items.map(item => <li key={item.id} className="runs-row">
        {selectMode ? <label className="runs-check"><input type="checkbox" aria-label={`เลือกกิจกรรม ${item.id}`} checked={selected.has(item.id)} onChange={event => onSelect(item.id, event.target.checked)} /></label> : null}
        <Link className="runs-row-link list-row" to="/extractions/$id" params={{ id: item.id }} search={search}>
          <span className="list-row-main">
            <span className="list-row-title">{formatDateTime(item.startTime)}</span>
            <span className="list-row-sub">Pace {formatPaceTick(item.summary.averagePaceSecondsPerKm)} /กม. · HR {item.summary.averageHeartRateBpm === null ? "—" : formatNumber(item.summary.averageHeartRateBpm)}</span>
            {item.runType ? <span className="list-row-sub" data-testid="run-type-label">{item.runType}</span> : null}
            {item.possibleDuplicate ? <span className="list-row-sub">อาจเป็นการวิ่งเดียวกัน · ยังเป็นกิจกรรมแยก</span> : null}
            {item.processing.status === "ready" ? null : <RunProcessingStatus processing={item.processing} />}
          </span>
          <span className="list-row-value">{item.summary.distanceMeters === null ? "—" : `${formatNumber(item.summary.distanceMeters / 1000)} กม.`}</span>
          <Chevron />
        </Link>
        {item.sourceUnavailable ? null : <ShoeChip activityId={item.id} usages={item.shoeUsages ?? []} onChanged={() => { void router.invalidate(); }} />}
      </li>)}
    </ul>
    <div className="pagination"><button className="secondary" type="button" disabled={page.offset === 0} onClick={() => onPageChange(Math.max(0, page.offset - page.limit))}>ก่อนหน้า</button><span>{page.items.length ? page.offset + 1 : 0}–{Math.min(page.offset + page.items.length, page.total)} จาก {page.total}</span><button className="secondary" type="button" disabled={page.offset + page.limit >= page.total} onClick={() => onPageChange(page.offset + page.limit)}>ถัดไป</button></div>
  </section>;
}
