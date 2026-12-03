import { useEffect, useState } from "react";
import { onOpenGarminSheet } from "../lib/garmin-api";
import { GarminConnectionPanel } from "./garmin-connection";
import { GarminSyncStatus, useGarminConnectionState } from "./garmin-sync";
import { Sheet } from "./sheet";
import "../garmin.css";

/** The one Garmin sheet: connect, change or delete the key, and the last sync status. Opened with openGarminSheet(). */
export function GarminSheet() {
  const [open, setOpen] = useState(false);
  useEffect(() => onOpenGarminSheet(() => setOpen(true)), []);
  return open ? <SheetBody onClose={() => setOpen(false)} /> : null;
}

function SheetBody({ onClose }: { onClose: () => void }) {
  const { connection, error } = useGarminConnectionState();
  // An expired or unreadable key has no sync status to show, so only the key form shows.
  const canSync = connection?.status === "connected" || connection?.status === "expiring";
  return <Sheet title="Garmin" onClose={onClose} testId="garmin-sheet">
    <p className="muted">เชื่อมบัญชี Garmin เพื่อดึงกิจกรรมวิ่งเข้ามาที่นี่ได้เอง ไม่ต้องดาวน์โหลดไฟล์</p>
    {error ? <p className="error" role="alert">{error}</p> : null}
    {connection ? <GarminConnectionPanel connection={connection} /> : error ? null : <p className="muted">กำลังโหลด…</p>}
    {canSync ? <GarminSyncStatus /> : null}
  </Sheet>;
}
