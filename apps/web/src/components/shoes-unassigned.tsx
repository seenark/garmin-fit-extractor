import { useCallback, useEffect, useState } from "react";
import { formatDateTime, formatKm } from "../lib/formatters";
import { listUnassigned, type UnassignedPage } from "../lib/shoes-api";
import { ShoeChip } from "./shoe-chip";

/** Filter "ยังไม่ระบุรองเท้า": activities with no Shoe Usage, newest first, paged. Assigning a shoe drops the row. */
export function ShoesUnassigned({ onChanged }: { onChanged?: () => void }) {
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<UnassignedPage | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { listUnassigned(offset).then(p => { setPage(p); setFailed(false); }, () => setFailed(true)); }, [offset]);
  useEffect(load, [load]);
  // The last row of a later page can vanish after assignment; step back instead of showing an empty page.
  useEffect(() => { if (page && page.items.length === 0 && page.offset > 0) setOffset(Math.max(0, page.offset - page.limit)); }, [page]);
  if (failed) return <section className="card"><p className="error" role="alert">โหลดรายการไม่สำเร็จ</p></section>;
  if (!page) return null;
  return <section className="card shoes-unassigned" aria-label="ยังไม่ระบุรองเท้า" data-testid="shoes-unassigned">
    <h2>ยังไม่ระบุรองเท้า ({page.total})</h2>
    {page.total === 0 ? <p className="muted">ทุกกิจกรรมมีรองเท้าแล้ว</p> : <ul className="shoes-unassigned-list">
      {page.items.map(item => <li key={item.id} data-testid="unassigned-row">
        <span>{item.startTime ? formatDateTime(item.startTime) : "—"}{item.summary.distanceMeters === null ? "" : ` · ${formatKm(item.summary.distanceMeters)} กม.`}</span>
        <ShoeChip activityId={item.id} usages={item.shoeUsages} onChanged={() => { load(); onChanged?.(); }} />
      </li>)}
    </ul>}
    {page.total > page.limit ? <div className="pagination"><button className="secondary" type="button" disabled={page.offset === 0} onClick={() => setOffset(Math.max(0, page.offset - page.limit))}>ก่อนหน้า</button><span>{page.offset + 1}–{Math.min(page.offset + page.items.length, page.total)} จาก {page.total}</span><button className="secondary" type="button" disabled={page.offset + page.limit >= page.total} onClick={() => setOffset(page.offset + page.limit)}>ถัดไป</button></div> : null}
  </section>;
}
