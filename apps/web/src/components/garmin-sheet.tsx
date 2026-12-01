import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { getGarminConnection, onOpenGarminSheet, type GarminConnection } from "../lib/garmin-api";
import { GarminConnectionPanel } from "./garmin-connection";
import { GarminSyncPanel } from "./garmin-sync";
import { Sheet } from "./sheet";
import "../garmin.css";

/** The one Garmin sheet: connect, change or delete the key, sync and backfill. Opened with openGarminSheet(). */
export function GarminSheet() {
  const [open, setOpen] = useState(false);
  useEffect(() => onOpenGarminSheet(() => setOpen(true)), []);
  return open ? <SheetBody onClose={() => setOpen(false)} /> : null;
}

function SheetBody({ onClose }: { onClose: () => void }) {
  const [connection, setConnection] = useState<GarminConnection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => getGarminConnection().then(setConnection, cause =>
    setError(cause instanceof ApiError ? formatApiError(cause) : "โหลดสถานะ Garmin ไม่สำเร็จ")), []);
  useEffect(() => { void load(); }, [load]);
  // An expired or unreadable key cannot sync, so only the key form shows.
  const canSync = connection?.status === "connected" || connection?.status === "expiring";
  return <Sheet title="Garmin" onClose={onClose} testId="garmin-sheet">
    <p className="muted">เชื่อมบัญชี Garmin เพื่อดึงกิจกรรมวิ่งเข้ามาที่นี่ได้เอง ไม่ต้องดาวน์โหลดไฟล์</p>
    {error ? <p className="error" role="alert">{error}</p> : null}
    {connection ? <GarminConnectionPanel connection={connection} onChanged={load} /> : error ? null : <p className="muted">กำลังโหลด…</p>}
    {canSync ? <GarminSyncPanel /> : null}
  </Sheet>;
}
