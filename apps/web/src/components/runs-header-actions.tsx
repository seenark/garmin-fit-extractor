import { useEffect, useRef, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { openGarminSheet, startGarminSync } from "../lib/garmin-api";
import { useOffline } from "../lib/offline";
import { AddFilesSheet } from "./add-files-sheet";
import { useGarminConnection, useLatestSync } from "./garmin-sync";
import "../garmin.css";

function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "ล่าสุด เมื่อสักครู่";
  if (minutes < 60) return `ล่าสุด ${minutes} นาทีที่แล้ว`;
  if (minutes < 60 * 24) return `ล่าสุด ${Math.floor(minutes / 60)} ชั่วโมงที่แล้ว`;
  return `ล่าสุด ${Math.floor(minutes / (60 * 24))} วันที่แล้ว`;
}

/** Runs header: one sync button and the "+" menu (add files, Garmin settings). */
export function RunsHeaderActions() {
  const connection = useGarminConnection();
  const { latest, setLatest, active } = useLatestSync();
  const { offline, reason } = useOffline();
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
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

  const status = connection === "error" ? undefined : connection?.status;
  const ready = status === "connected" || status === "expiring";
  const last = latest?.lastSuccessSyncAt ?? null;
  // Not connected: the sheet handles it. Otherwise sync right away, even before the first success.
  const direct = ready;
  async function sync() {
    if (!direct) { openGarminSheet(); return; }
    setError(null); setStarting(true);
    try { const job = await startGarminSync("incremental"); setLatest({ lastSuccessSyncAt: last, job, nextIncrementalAt: latest?.nextIncrementalAt ?? null }); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "เริ่มซิงก์ไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    finally { setStarting(false); }
  }
  return <>
    <div className="runs-header-actions">
      <button type="button" className="secondary garmin-sync-button" data-testid="runs-sync" disabled={active || starting || connection === null || (direct && offline)} title={direct ? reason : undefined} aria-busy={active || starting} onClick={() => void sync()}>
        <span>{active ? "กำลังซิงก์…" : "ซิงก์ Garmin"}</span>
        {last ? <small data-testid="runs-sync-last">{ago(last)}</small> : null}
      </button>
      <div className="runs-add-menu" ref={root}>
        <button ref={plus} type="button" className="secondary" aria-haspopup="menu" aria-expanded={menu} aria-label="เพิ่ม" onClick={() => setMenu(!menu)}>+</button>
        {menu ? <div className="runs-add-list" role="menu">
          <button type="button" role="menuitem" className="quiet" onClick={() => openFrom(() => setAdding(true))}>เพิ่มไฟล์</button>
          <button type="button" role="menuitem" className="quiet" onClick={() => openFrom(openGarminSheet)}>ดึงย้อนหลังจาก Garmin</button>
        </div> : null}
      </div>
    </div>
    {error ? <p className="error" role="alert">{error}</p> : null}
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
