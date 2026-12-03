import { useEffect, useRef, useState } from "react";
import { openGarminSheet } from "../lib/garmin-api";
import { AddFilesSheet } from "./add-files-sheet";
import { openBackfillSheet } from "./backfill-sheet";
import { GarminSyncButton } from "./garmin-sync-button";
import { useGarminConnection } from "./garmin-sync";
import "../garmin.css";

/** Runs header: one sync button and the "+" menu (add files, Garmin backfill). */
export function RunsHeaderActions() {
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  // The menu item unmounts with the menu; park focus on "+" so the sheet returns it there.
  const openFrom = (open: () => void) => { setMenu(false); plus.current?.focus(); open(); };
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setMenu(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setMenu(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [menu]);

  return <>
    <div className="runs-header-actions">
      <GarminSyncButton testId="runs-sync" />
      <div className="runs-add-menu" ref={root}>
        <button ref={plus} type="button" className="secondary" aria-haspopup="menu" aria-expanded={menu} aria-label="เพิ่ม" onClick={() => setMenu(!menu)}>+</button>
        {menu ? <div className="runs-add-list" role="menu">
          <button type="button" role="menuitem" className="quiet" onClick={() => openFrom(() => setAdding(true))}>เพิ่มไฟล์</button>
          <button type="button" role="menuitem" className="quiet" onClick={() => openFrom(() => openBackfillSheet())}>ดึงย้อนหลังจาก Garmin</button>
        </div> : null}
      </div>
    </div>
    <AddFilesSheet open={adding} onClose={() => setAdding(false)} />
  </>;
}

/** Invite shown on Runs only until a Garmin key is connected. */
export function GarminInviteCard() {
  const connection = useGarminConnection();
  if (connection === "error" || connection?.status !== "none") return null;
  return <section className="card garmin-invite" data-testid="garmin-invite">
    <h2>เชื่อม Garmin</h2>
    <p className="muted">ดึงกิจกรรมวิ่งจาก Garmin Connect เข้ามาโดยตรง ตั้งค่าครั้งเดียวใช้ได้เลย</p>
    <button type="button" onClick={openGarminSheet}>เชื่อม Garmin</button>
  </section>;
}
