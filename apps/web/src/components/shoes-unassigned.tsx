import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { RunIcon } from "./run-icon";
import { ShoePickerSheet } from "./shoe-chip";
import { formatDateTime, formatKm } from "../lib/formatters";
import type { UnassignedPage } from "../lib/shoes-api";
import "../shoes.css";

/** Activities with no Shoe Usage, newest first. A row opens the picker; once assigned, the row leaves the list. */
export function ShoesUnassigned({ page, onChanged }: { page: UnassignedPage; onChanged: () => void }) {
  const [picking, setPicking] = useState<UnassignedPage["items"][number] | null>(null);
  const prev = Math.max(0, page.offset - page.limit);
  return <div data-testid="shoes-unassigned">
    {page.total === 0 ? <p className="shoe-empty">ทุกกิจกรรมมีรองเท้าแล้ว</p> : <ul className="shoe-rows">
      {page.items.map(item => <li key={item.id} data-testid="unassigned-row">
        <button type="button" className="shoe-row" data-testid="shoe-chip" onClick={() => setPicking(item)}>
          <RunIcon run={item} />
          <span className="shoe-row-body">
            <span className="shoe-row-text">
              <span className="shoe-row-title">{item.startTime ? formatDateTime(item.startTime) : "—"}</span>
              <span className="shoe-row-sub">{item.summary.distanceMeters === null ? "—" : `${formatKm(item.summary.distanceMeters)} กม.`}</span>
            </span>
            <span className="shoe-row-action">เลือก</span>
          </span>
        </button>
      </li>)}
    </ul>}
    {page.total > page.limit ? <div className="shoe-pager">
      {page.offset === 0 ? <span /> : <Link className="button quiet" to="/shoes/unassigned" search={{ offset: prev }}>ก่อนหน้า</Link>}
      <span>{page.offset + 1}–{Math.min(page.offset + page.items.length, page.total)} จาก {page.total}</span>
      {page.offset + page.limit >= page.total ? <span /> : <Link className="button quiet" to="/shoes/unassigned" search={{ offset: page.offset + page.limit }}>ถัดไป</Link>}
    </div> : null}
    {picking ? <ShoePickerSheet activityId={picking.id} usages={picking.shoeUsages} onClose={() => setPicking(null)} onChanged={onChanged} /> : null}
  </div>;
}
