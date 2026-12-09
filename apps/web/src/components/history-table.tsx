import { Link } from "@tanstack/react-router";
import { memo, useEffect, useMemo, useRef } from "react";
import type { RunOrder, RunSummary } from "../lib/runs-types";
import { formatPaceTick } from "../lib/formatters";
import { groupByMonth, type RunsList } from "../lib/runs-list";
import { Chevron } from "./chevron";
import { WorkoutKindEmblem } from "./emblem";
import { ShoeChip } from "./shoe-chip";
import { RunProcessingStatus } from "./run-processing-status";
import "../runs.css";

// The month heading already says month and year, so a row shows day, month and start time.
const rowTime = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const rowDate = (startTime: string | null) => {
  const date = startTime ? new Date(startTime) : null;
  return date && !Number.isNaN(date.getTime()) ? rowTime.format(date) : "—";
};

interface HistoryTableProps {
  list: RunsList;
  order: RunOrder;
  selectMode: boolean;
  selected: ReadonlySet<string>;
  onSelect: (id: string, selected: boolean) => void;
  /** Reads the next page; the table calls it when its end scrolls near. */
  onLoadMore: () => void;
  loadingMore: boolean;
  loadError: string | null;
  onAddFiles: () => void;
  /** A run's shoe changed: its row needs the new Shoe Usage. */
  onChanged: () => void;
}

interface RowProps { run: RunSummary; order: RunOrder; selectMode: boolean; checked: boolean; onSelect: (id: string, selected: boolean) => void; onChanged: () => void }

/** One Run Activity: emblem, Run Type (or "กิจกรรมวิ่ง"), date and pace, the big distance. Memoised so a long list does not re-render for one tick. */
const RunRow = memo(function RunRow({ run, order, selectMode, checked, onSelect, onChanged }: RowProps) {
  const { summary } = run;
  return <li className="runs-row" data-selected={checked ? "" : undefined}>
    <div className="runs-row-line">
      {selectMode ? <label className="runs-check"><input type="checkbox" aria-label={`เลือกกิจกรรม ${run.id}`} checked={checked} onChange={event => onSelect(run.id, event.target.checked)} /><span className="runs-circle" aria-hidden="true" /></label> : null}
      <Link className="runs-row-link" to="/extractions/$id" params={{ id: run.id }} search={{ order }}>
        <WorkoutKindEmblem source={{ runType: run.runType }} />
        <span className="runs-row-body">
          <span className="runs-row-text">
            <strong className="runs-row-title" data-testid={run.runType ? "run-type-label" : undefined}>{run.runType || "กิจกรรมวิ่ง"}</strong>
            <span className="runs-row-sub">{rowDate(run.startTime)}{summary.averagePaceSecondsPerKm === null ? null : <> · <span className="runs-pace">{formatPaceTick(summary.averagePaceSecondsPerKm)} /กม.</span></>}</span>
            {run.possibleDuplicate ? <span className="runs-row-sub">อาจเป็นการวิ่งเดียวกัน · ยังเป็นกิจกรรมแยก</span> : null}
            {run.processing.status === "ready" ? null : <RunProcessingStatus processing={run.processing} />}
          </span>
          <span className="runs-row-value runs-num">{summary.distanceMeters === null ? "—" : (summary.distanceMeters / 1000).toFixed(2)}<small>กม.</small></span>
          <Chevron />
        </span>
      </Link>
    </div>
    {run.sourceUnavailable ? null : <ShoeChip activityId={run.id} usages={run.shoeUsages ?? []} onChanged={onChanged} />}
  </li>;
});

export function HistoryTable({ list, order, selectMode, selected, onSelect, onLoadMore, loadingMore, loadError, onAddFiles, onChanged }: HistoryTableProps) {
  const months = useMemo(() => groupByMonth(list.items), [list.items]);
  const more = useRef<HTMLDivElement>(null);
  const hasMore = list.items.length < list.total;
  const loadMore = useRef(onLoadMore);
  loadMore.current = onLoadMore;
  // A fresh observer per loaded page reports the sentinel again, so a short page keeps loading until the screen is full.
  useEffect(() => {
    const target = more.current;
    if (!target || !hasMore || loadError) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) loadMore.current(); }, { rootMargin: "0px 0px 800px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadError, list.items.length]);

  if (list.items.length === 0) return <section className="runs-empty"><h2>ยังไม่มีกิจกรรมวิ่ง</h2><p>เพิ่มไฟล์ FIT หรือ ZIP จาก Garmin หรือเชื่อม Garmin จากปุ่มด้านบน แล้วกิจกรรมจะขึ้นที่นี่</p><button type="button" onClick={onAddFiles}>เพิ่มไฟล์</button></section>;
  return <div className="runs-history" data-testid="history-table" aria-label="ประวัติกิจกรรมวิ่ง" role="region">
    {months.map(month => <section key={month.key} className="runs-month" data-testid="runs-month">
      <h2 className="runs-month-head">{month.label}</h2>
      <ul className="runs-list">
        {month.items.map(run => <RunRow key={run.id} run={run} order={order} selectMode={selectMode} checked={selected.has(run.id)} onSelect={onSelect} onChanged={onChanged} />)}
      </ul>
    </section>)}
    <div className="runs-more" ref={more} data-testid="runs-more">
      {loadError ? <p role="alert">{loadError} <button type="button" className="quiet" onClick={onLoadMore}>ลองอีกครั้ง</button></p>
        : loadingMore ? <p role="status">กำลังโหลด…</p>
        : hasMore ? null : <p>ครบทุกกิจกรรมแล้ว</p>}
    </div>
  </div>;
}
