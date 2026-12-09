import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { RunOrder } from "../lib/runs-types";
import { openGarminSheet } from "../lib/garmin-api";
import { AddFilesSheet } from "./add-files-sheet";
import { openBackfillSheet } from "./backfill-sheet";
import { GarminSyncButton } from "./garmin-sync-button";
import { useGarminConnection } from "./garmin-sync";
import { Sheet } from "./sheet";
import "../garmin.css";

const ORDERS: ReadonlyArray<{ order: RunOrder; label: string }> = [
  { order: "desc", label: "ใหม่สุดก่อน" },
  { order: "asc", label: "เก่าสุดก่อน" },
];

/** Runs nav bar, right side: sort (a sheet), the one Garmin sync icon and "+" (a sheet with add files and Garmin backfill). */
export function RunsHeaderActions({ order, onOrder }: { order: RunOrder; onOrder: (order: RunOrder) => void }) {
  const [sheet, setSheet] = useState<"sort" | "add" | null>(null);
  const [adding, setAdding] = useState(false);
  const plus = useRef<HTMLButtonElement>(null);
  // The sheet's own rows unmount with it; park focus on "+" first so the next sheet returns it there.
  const openFrom = (open: () => void) => { flushSync(() => setSheet(null)); plus.current?.focus(); open(); };

  return <>
    <button type="button" className="quiet runs-nav-icon" aria-haspopup="dialog" aria-label="เรียงลำดับ" data-testid="runs-sort" onClick={() => setSheet("sort")}>
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5" /></svg>
    </button>
    <GarminSyncButton testId="runs-sync" icon />
    <button ref={plus} type="button" className="quiet runs-nav-icon" aria-haspopup="dialog" aria-label="เพิ่ม" onClick={() => setSheet("add")}>
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" /></svg>
    </button>
    {sheet === "sort" ? <Sheet title="เรียงลำดับ" testId="runs-sort-sheet" onClose={() => setSheet(null)}>
      <div className="runs-sheet-group" role="radiogroup" aria-label="เรียงลำดับ">
        {ORDERS.map(option => <button key={option.order} type="button" role="radio" aria-checked={option.order === order} className="runs-sheet-row" onClick={() => { setSheet(null); onOrder(option.order); }}>
          <span>{option.label}</span>
          {option.order === order ? <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg> : null}
        </button>)}
      </div>
    </Sheet> : null}
    {sheet === "add" ? <Sheet title="เพิ่ม" testId="runs-add-sheet" onClose={() => setSheet(null)}>
      <div className="runs-sheet-group">
        <button type="button" className="runs-sheet-row" onClick={() => openFrom(() => setAdding(true))}>เพิ่มไฟล์</button>
        <button type="button" className="runs-sheet-row" onClick={() => openFrom(() => openBackfillSheet())}>ดึงย้อนหลังจาก Garmin</button>
      </div>
    </Sheet> : null}
    <AddFilesSheet open={adding} onClose={() => setAdding(false)} />
  </>;
}

/** Explains the sync icon on Runs until a Garmin key is connected. */
export function GarminInviteCard() {
  const connection = useGarminConnection();
  if (connection === "error" || connection?.status !== "none") return null;
  return <section className="garmin-invite" data-testid="garmin-invite">
    <p className="muted">ดึงกิจกรรมวิ่งจาก Garmin Connect เข้ามาโดยตรง ตั้งค่าครั้งเดียวใช้ได้เลย <button type="button" className="quiet garmin-invite-link" onClick={() => openGarminSheet()}>เชื่อม Garmin</button></p>
  </section>;
}
