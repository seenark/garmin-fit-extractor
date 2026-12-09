import { useEffect, useRef, useState } from "react";
import { Sheet } from "./sheet";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { formatDateTime } from "../lib/formatters";
import { useOffline } from "../lib/offline";
import { ClipboardExportError, createRunExportSession, ExportChangedError, ExportExpiredError } from "../lib/run-export";
import type { RunExportPreview, RunExportSession } from "../lib/run-export";
import type { RunExportMode, RunExportSnapshot, RunPrivacyOmission } from "../lib/runs-types";
import { RunExportTextReadError } from "../lib/runs-api";

interface ExportProps { activityIds: string[]; historyReady?: boolean; /** Offer just one export mode (run detail opens one sheet per mode); default both. */ only?: RunExportMode; /** Rendered inside the export Sheet: no card chrome, no heading (the sheet title is the heading). */ inSheet?: boolean; }
interface ModeProps extends Omit<ExportProps, "inSheet" | "only"> { mode: RunExportMode; includeLocation: boolean; includeDeviceIdentifiers: boolean; }
type Action = "prepare" | "preview" | "copy" | "download";
const OMISSION: Record<RunPrivacyOmission["category"], { label: string; reason: string }> = {
  location: { label: "ข้อมูลตำแหน่ง", reason: "ละไว้เพราะไม่ได้เลือกรวมข้อมูลตำแหน่ง" },
  deviceIdentifiers: { label: "ตัวระบุอุปกรณ์", reason: "ละไว้เพราะไม่ได้เลือกรวมตัวระบุอุปกรณ์" },
  unclassified: { label: "ข้อมูลที่ยังไม่จัดหมวด", reason: "ละไว้เพื่อความปลอดภัย เพราะระบบยังไม่รู้ว่าเป็นข้อมูลประเภทใด" },
};

function exportError(error: unknown): string {
  if (error instanceof ClipboardExportError) return "คัดลอกไม่สำเร็จ ดาวน์โหลด snapshot เดิมได้ ข้อมูลที่เลือกยังอยู่ครบ";
  if (error instanceof RunExportTextReadError) return error.reason === "capacity"
    ? `เบราว์เซอร์ไม่สามารถอ่าน JSON ขนาด ${error.byteLength.toLocaleString("th-TH")} bytes เป็นข้อความทั้งหมดได้เพราะข้อจำกัดขนาดข้อความ ยังไม่ได้คัดลอก ดาวน์โหลด snapshot เดิมแบบเต็มได้`
    : `อ่าน JSON ขนาด ${error.byteLength.toLocaleString("th-TH")} bytes ไม่ครบถ้วน ยังไม่ได้คัดลอก ดาวน์โหลด snapshot เดิมได้`;
  if (error instanceof ExportExpiredError || (error instanceof ApiError && error.status === 410)) return "Snapshot หมดอายุหรือถูกเพิกถอนแล้ว กดสร้าง snapshot ใหม่ก่อนส่งออกอีกครั้ง";
  if (error instanceof ApiError) return `${formatApiError(error)} ยังไม่ได้ส่งออกอะไร และรายการที่เลือกยังอยู่ครบ`;
  return "ส่งออกไม่สำเร็จ ลองอีกครั้ง รายการที่เลือกยังอยู่ครบ";
}

function ModeExport({ activityIds, mode, includeLocation, includeDeviceIdentifiers, historyReady = true }: ModeProps) {
  const { offline, reason } = useOffline();
  const session = useRef<RunExportSession | null>(null);
  const selectionKey = JSON.stringify(activityIds);
  const [snapshot, setSnapshot] = useState<RunExportSnapshot>();
  const [preview, setPreview] = useState<RunExportPreview>();
  const [busy, setBusy] = useState<Action>();
  const [completed, setCompleted] = useState<Action>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const current = createRunExportSession(activityIds, includeLocation, includeDeviceIdentifiers);
    session.current = current;
    return () => { current.invalidate(); session.current = null; };
  }, [selectionKey, includeLocation, includeDeviceIdentifiers]);
  useEffect(() => {
    if (!snapshot) return;
    const deadline = Date.parse(snapshot.expiresAt);
    const timer = window.setTimeout(() => setExpired(deadline <= Date.now()), Math.min(2_147_483_647, Math.max(0, deadline - Date.now())));
    return () => window.clearTimeout(timer);
  }, [snapshot]);

  async function perform(action: Action) {
    const current = session.current;
    if (!current) return;
    setBusy(action);
    setCompleted(undefined);
    setMessage("");
    setError("");
    try {
      if (action === "prepare") setSnapshot(await current.prepare(mode));
      if (action === "preview") setPreview(await current.preview(mode));
      if (action === "copy") {
        await current.copy(mode, (text) => navigator.clipboard.writeText(text));
        setMessage("คัดลอก JSON จาก snapshot นี้แล้ว");
      }
      if (action === "download") {
        const url = await current.download(mode);
        const link = document.createElement("a");
        link.href = url;
        link.download = `runs-${mode}.json`;
        document.body.append(link);
        link.click();
        link.remove();
        setMessage("ส่งคำขอดาวน์โหลดให้เบราว์เซอร์แล้ว");
      }
      setCompleted(action);
    } catch (cause) {
      if (cause instanceof ExportChangedError) return;
      if (cause instanceof ExportExpiredError || (cause instanceof ApiError && cause.status === 410)) setExpired(true);
      setError(exportError(cause));
    } finally {
      if (session.current === current) setBusy(undefined);
    }
  }

  return <section className="run-export-mode" aria-label={`ส่งออก ${mode === "coach" ? "Coach JSON" : "Full JSON"}`}>
    <h3>{mode === "coach" ? "Coach JSON" : "Full JSON"}</h3>
    <p>{mode === "coach" ? "ข้อมูลสำหรับโค้ช v2: ช่วง 30 วินาทีพร้อม min/max, สถิติต่อ lap, เวลาใน HR zone, แผนซ้อมที่จับคู่ และป้ายบอกที่มาของค่า" : "ข้อมูลดิบที่ถอดจากไฟล์ FIT ข้อมูลที่จัดรูปแล้ว และผลวิเคราะห์ ตามส่วนที่ระบบถอดได้"}</p>
    {!snapshot ? <button type="button" disabled={!!busy || offline || activityIds.length === 0 || !historyReady} title={reason} aria-busy={busy === "prepare"} onClick={() => perform("prepare")}>
      {busy === "prepare" ? "กำลังสร้าง snapshot…" : `เตรียม ${mode === "coach" ? "Coach" : "Full"} JSON`}
    </button> : <>
      <dl className="run-export-metadata">
        <div><dt>รายการที่ตรึงไว้</dt><dd>{activityIds.length.toLocaleString("th-TH")} กิจกรรม</dd></div>
        <div><dt>ขนาด JSON</dt><dd>{snapshot.byteLength.toLocaleString("th-TH")} bytes</dd></div>
        <div><dt>สร้างเมื่อ</dt><dd><time dateTime={snapshot.generatedAt}>{formatDateTime(snapshot.generatedAt)}</time></dd></div>
        <div><dt>หมดอายุ</dt><dd><time dateTime={snapshot.expiresAt}>{formatDateTime(snapshot.expiresAt)}</time></dd></div>
      </dl>
      <p className="run-export-note">Snapshot ตรึง revisions และ generatedAt ไว้ Copy และ Download ใช้ snapshot เดียวกัน แม้ข้อมูลกิจกรรมจะประมวลผลใหม่</p>
      {!preview && <>
        <p className="muted">ตรวจ token ก่อน Copy โดยไม่โหลด JSON ทั้งหมด ดาวน์โหลดไฟล์เต็มได้จาก snapshot เดียวกัน</p>
        <button type="button" className="secondary" disabled={!!busy || offline || expired} title={reason} aria-busy={busy === "preview"} onClick={() => perform("preview")}>
          {busy === "preview" ? "กำลังตรวจ snapshot…" : "ตรวจ snapshot ก่อน Copy"}
        </button>
      </>}
      <div className="run-export-omissions">
        <h4>รายการที่ละไว้จริงใน snapshot</h4>
        {(preview?.omissions ?? snapshot.privacyOmissions).length === 0 ? <p>ไม่มีรายการที่ละไว้ตามข้อมูลจากเซิร์ฟเวอร์</p> : <ul>{(preview?.omissions ?? snapshot.privacyOmissions).map((omission, index) => <li key={`${omission.category}-${index}`}>
          <strong>{OMISSION[omission.category].label}</strong> · {omission.count.toLocaleString("th-TH")} ค่า
          <span>{OMISSION[omission.category].reason}</span>
        </li>)}</ul>}
      </div>
      <div className="run-export-buttons">
        <button type="button" className="secondary" disabled={!preview || !!busy || offline || expired} title={reason} aria-busy={busy === "copy"} data-state={completed === "copy" ? "success" : error ? "error" : undefined} onClick={() => perform("copy")}>
          {busy === "copy" ? "กำลังคัดลอก…" : `Copy ${mode === "coach" ? "Coach" : "Full"} JSON`}
        </button>
        <button type="button" className="secondary" disabled={!!busy || offline || expired} title={reason} aria-busy={busy === "download"} data-state={completed === "download" ? "success" : error ? "error" : undefined} onClick={() => perform("download")}>
          {busy === "download" ? "กำลังดาวน์โหลด…" : `Download ${mode === "coach" ? "Coach" : "Full"} JSON`}
        </button>
      </div>
      {expired && <p role="alert" className="error-text">Snapshot หมดอายุหรือถูกเพิกถอนแล้ว ต้องสร้าง snapshot ใหม่ก่อนส่งออก</p>}
    </>}
    <p role="status" className="run-export-status">{message}</p>
    {error && <p role="alert" className="error-text">{error}</p>}
  </section>;
}

export function RunExportActions({ activityIds, historyReady = true, inSheet = false, only }: ExportProps) {
  const { offline, reason } = useOffline();
  const [includeLocation, setIncludeLocation] = useState(false);
  const [includeDeviceIdentifiers, setIncludeDeviceIdentifiers] = useState(false);
  const [generation, setGeneration] = useState(0);
  const key = JSON.stringify([activityIds, includeLocation, includeDeviceIdentifiers, generation]);
  return <section className={inSheet ? "run-export-actions run-export-sheet-body" : "card run-export-actions"} aria-label="ส่งออกกิจกรรมที่เลือก">
    <div className="section-heading">{inSheet ? null : <h2>ส่งออก JSON</h2>}<span className="muted">เลือกไว้ {activityIds.length.toLocaleString("th-TH")} กิจกรรม</span></div>
    {activityIds.length === 0 && <p>เลือกกิจกรรมอย่างน้อย 1 รายการเพื่อส่งออก ไม่มีการเลือกทั้งหมดให้อัตโนมัติ</p>}
    {!historyReady && <p role="status">ผลวิเคราะห์ประวัติของรายการที่เลือกยังไม่พร้อมสำหรับ snapshot ใหม่ ต้องรอให้การประมวลผลประวัติพร้อมก่อน ไม่ใช่สถานะข้อมูลไม่พอประเมิน LT รายการที่เลือกยังอยู่ครบ และ snapshot ที่เตรียมไว้ยังคง revisions และ generatedAt เดิม</p>}
    <fieldset className="run-export-privacy">
      <legend>ข้อมูลส่วนตัวใน JSON</legend>
      <label><input type="checkbox" checked={includeLocation} onChange={(event) => setIncludeLocation(event.target.checked)} /> รวมข้อมูลตำแหน่ง</label>
      <label><input type="checkbox" checked={includeDeviceIdentifiers} onChange={(event) => setIncludeDeviceIdentifiers(event.target.checked)} /> รวมตัวระบุอุปกรณ์</label>
      <p>ทั้งสองตัวเลือกปิดไว้เริ่มต้น เปลี่ยนรายการที่เลือกหรือตัวเลือกนี้แล้วต้องเตรียม snapshot ใหม่ รายการที่ละไว้ไม่แสดงค่าที่ถูกซ่อน</p>
    </fieldset>
    <div key={key} className="run-export-modes">
      {(["coach", "full"] as const).filter((mode) => !only || mode === only).map((mode) => <ModeExport key={mode} mode={mode} activityIds={activityIds} historyReady={historyReady} includeLocation={includeLocation} includeDeviceIdentifiers={includeDeviceIdentifiers} />)}
    </div>
    <button type="button" className="quiet" disabled={offline || activityIds.length === 0 || !historyReady} title={reason} onClick={() => setGeneration((value) => value + 1)}>สร้าง snapshot ใหม่</button>
  </section>;
}

/** Select-mode bar: the selected count and the one primary action. Privacy, mode and snapshot steps open in a sheet from here. */
export function RunExportBar({ activityIds, historyReady = true }: Omit<ExportProps, "inSheet" | "only">) {
  const [open, setOpen] = useState(false);
  return <>
    <section className="runs-export-bar" aria-label="แถบส่งออก">
      <span className="runs-export-count" aria-live="polite">เลือกไว้ {activityIds.length.toLocaleString("th-TH")} กิจกรรม</span>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>ส่งออก JSON</button>
    </section>
    {open ? <Sheet title="ส่งออก JSON" testId="export-sheet" onClose={() => setOpen(false)}>
      <RunExportActions activityIds={activityIds} historyReady={historyReady} inSheet />
    </Sheet> : null}
  </>;
}
