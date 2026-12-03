import { useState } from "react";

import { formatFileSize } from "../lib/formatters";
import { useOffline } from "../lib/offline";
import { validateFiles } from "../lib/upload-validation";
import { useRunImportContext } from "./run-import";
import { Sheet } from "./sheet";
import "../add-files.css";
import "../forms.css";

/** Picks the files and hands them to the Runs drop zone, which shows progress and the import summary after the sheet closes. */
export function AddFilesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <AddFilesBody onClose={onClose} /> : null;
}

function AddFilesBody({ onClose }: { onClose: () => void }) {
  const { offline, reason } = useOffline();
  const { busy, start, clear } = useRunImportContext();
  const [files, setFiles] = useState<File[]>([]);
  const problems = files.length > 0 ? validateFiles(files) : [];
  function submit() { onClose(); void start(files); }

  return <Sheet title="เพิ่มไฟล์" onClose={onClose}>
    <p className="section-note">เลือกไฟล์ .fit หรือ .zip จาก Garmin ที่ส่งออกแบบ Original · FIT หรือ ZIP · 1–10 ไฟล์ · ไฟล์ไม่ว่างและไม่เกิน 20 MiB ต่อไฟล์</p>
    <label className="file-picker"><span>เลือกไฟล์</span>
    <input
      aria-label="เลือกไฟล์ FIT หรือ ZIP"
      type="file"
      accept=".fit,.FIT,.zip,.ZIP"
      multiple
      disabled={busy || offline}
      title={reason}
      onChange={event => { clear(); setFiles(Array.from(event.target.files ?? [])); }}
    /></label>
    {files.length > 0 ? <ul className="file-list" aria-label="ไฟล์ที่เลือก">
      {files.map((file, index) => <li key={`${file.name}-${file.size}-${index}`} data-testid="selected-file">
        <span className="file-name">{file.name} <span className="file-size">{formatFileSize(file.size)}</span></span>
        <button className="remove-file small-destructive" type="button" aria-label={`เอาไฟล์ ${file.name} ออก`} disabled={busy || offline} title={reason}
          onClick={() => setFiles(files.filter((_, current) => current !== index))}>เอาออก</button>
      </li>)}
    </ul> : null}
    {problems.length > 0 ? <div className="inline-error" role="alert">{problems.map(problem => <div key={problem}>{problem}</div>)}</div> : null}
    <button type="button" data-testid="add-files-submit" disabled={busy || offline || files.length === 0 || problems.length > 0} title={reason} aria-busy={busy} onClick={submit}>
      {busy ? "กำลังนำเข้า…" : "นำเข้าไฟล์"}
    </button>
  </Sheet>;
}
