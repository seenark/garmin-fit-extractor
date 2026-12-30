// The photos, certificates and documents of one Race Entry: add, see, share, remove.
import { useEffect, useState, useSyncExternalStore } from "react";
import "../../cabinet.css";
import { formatApiError } from "../../lib/copy";
import { useOffline } from "../../lib/offline";
import { deleteRaceFile, saveRaceEntry, saveRaceFile } from "../../lib/races/api";
import { formatBytes, raceFailure } from "../../lib/races/cabinet";
import { defaultCategory, entryUploads, FILE_ACCEPT, isPdfFile, type PickedFile } from "../../lib/races/files";
import type { RaceEntry, RaceFile, RaceFileCategory } from "../../lib/races/types";
import { ConfirmDeleteDialog } from "../confirm-delete-dialog";
import { Sheet } from "../sheet";
import { PhotoViewer } from "./photo-viewer";

const CATEGORIES: [RaceFileCategory, string][] = [["photo", "รูปถ่าย"], ["certificate", "ใบประกาศ"], ["document", "เอกสารก่อนแข่ง"]];
const HIDDEN_COPY = "คนอื่นจะไม่เห็นรูปนี้ เพราะเบราว์เซอร์ที่อัปโหลดแปลง HEIC ไม่ได้";
const isPdf = (file: RaceFile) => file.contentType === "application/pdf";

function audience({ file, category }: PickedFile): string {
  if (category === "document") return "เห็นเฉพาะคุณ";
  if (isPdfFile(file)) return "คนอื่นเห็นได้ตามต้นฉบับ เมื่อการแข่งนี้เปิดให้เห็น อาจมีชื่อจริง เบอร์โทร หรือ QR อยู่ข้างใน";
  return "คนอื่นเห็นได้ เมื่อการแข่งนี้เปิดให้เห็น";
}
const categoryOptions = CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>);

export function EntryFiles({ entry, usage, onChanged }: { entry: RaceEntry; usage: { bytes: number; limitBytes: number }; onChanged: () => Promise<unknown> }) {
  const queue = entryUploads(entry.id);
  const uploads = useSyncExternalStore(queue.subscribe, queue.snapshot);
  const { offline, reason } = useOffline();
  const [viewing, setViewing] = useState<number | null>(null);
  const [picked, setPicked] = useState<PickedFile[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<RaceFile | null>(null);
  const [publishing, setPublishing] = useState<RaceFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A stored upload stays in the list until the reloaded entry holds its file.
  const stored = uploads.filter((upload) => upload.fileId !== null);
  const unseen = stored.filter((upload) => !entry.files.some((file) => file.id === upload.fileId)).map((upload) => upload.fileId).join();
  useEffect(() => {
    if (!unseen) return;
    let waiting = true;
    // The first reload may join one that began before this file was stored, so ask again, one at a time and only a few times.
    void (async () => { for (let ask = 0; ask < 3 && waiting; ask++) await onChanged(); })();
    return () => { waiting = false; };
  }, [unseen]);
  useEffect(() => {
    for (const upload of stored) if (entry.files.some((file) => file.id === upload.fileId)) queue.dismiss(upload.key);
  }, [entry.files, uploads]);

  const photos = entry.files.filter((file) => !isPdf(file) && file.hasCopy);
  const selected = entry.files.find((file) => file.id === open) ?? null;

  async function change(action: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try {
      await action();
      await onChanged();
      setOpen(null); setDeleting(null); setPublishing(null);
    } catch (cause) {
      setError(raceFailure(cause));
      setDeleting(null); setPublishing(null);
    } finally {
      setBusy(false);
    }
  }

  function setPublic(file: RaceFile, isPublic: boolean) {
    if (isPublic && isPdf(file)) { setOpen(null); setPublishing(file); }
    else void change(() => saveRaceFile(file.id, { isPublic }));
  }

  return <section className="cabinet-section" data-testid="entry-files" aria-labelledby="entry-files-title">
    <header className="cabinet-head">
      <h2 id="entry-files-title">ไฟล์ของการแข่งนี้</h2>
      <label className="button entry-upload" data-testid="entry-upload" aria-disabled={offline} title={reason}>
        เพิ่มไฟล์
        <input type="file" className="visually-hidden" multiple accept={FILE_ACCEPT} disabled={offline}
          onChange={(event) => {
            if (event.target.files?.length) setPicked(Array.from(event.target.files, (file) => ({ file, category: defaultCategory(file) })));
            event.target.value = "";
          }} />
      </label>
    </header>
    <p className="cabinet-note">JPEG, PNG, WebP, HEIC หรือ PDF ไฟล์ละไม่เกิน 20 MB</p>

    {uploads.length ? <ul className="upload-list" aria-label="กำลังอัปโหลด">
      {uploads.map((upload) => <li key={upload.key} className="upload-row" data-state={upload.state}>
        <span className="upload-name">{upload.name}</span>
        {upload.state === "failed" ? <>
          <span className="upload-error" role="alert">{formatApiError(upload.error)}</span>
          <span className="upload-actions">
            <button type="button" className="quiet" disabled={offline} title={reason} onClick={() => queue.retry(upload.key)}>ลองใหม่</button>
            <button type="button" className="quiet" onClick={() => queue.dismiss(upload.key)}>เอาออก</button>
          </span>
        </> : <progress max={1} value={upload.progress} aria-label={`อัปโหลด ${upload.name}`} />}
      </li>)}
    </ul> : null}

    {error && !selected ? <p className="error" role="alert">{error}</p> : null}

    {entry.files.length === 0 ? <p className="cabinet-note">ยังไม่มีไฟล์ เก็บรูปวันแข่ง ใบประกาศ หรือใบรับสมัครไว้ที่นี่</p> : null}
    {CATEGORIES.map(([category, label]) => {
      const files = entry.files.filter((file) => file.category === category);
      if (files.length === 0) return null;
      return <div key={category} className="file-group">
        <h3>{label}</h3>
        <ul className="file-grid">
          {files.map((file) => <li key={file.id} className="file-tile" data-testid="race-file">
            {isPdf(file)
              ? <a className="file-face" href={file.url} target="_blank" rel="noopener"><b>PDF</b><span className="file-name">{file.name}</span></a>
              : file.hasCopy
                ? <button type="button" className="file-face" aria-label={`ดูรูป ${file.name}`} onClick={() => setViewing(photos.indexOf(file))}><img src={file.url} alt="" loading="lazy" decoding="async" /></button>
                : <a className="file-face" href={`${file.url}?original=1&download=1`} download><b>HEIC</b><span className="file-name">{file.name}</span></a>}
            {!file.hasCopy && !isPdf(file) ? <p className="file-warning">{HIDDEN_COPY}</p> : null}
            <button type="button" className="quiet file-more" aria-haspopup="dialog" aria-label={`จัดการ ${file.name}`} onClick={() => { setError(null); setOpen(file.id); }}>
              {file.isPublic ? "public" : "private"}{file.id === entry.coverFileId ? " · ปก" : ""} •••
            </button>
          </li>)}
        </ul>
      </div>;
    })}

    <p className="cabinet-note file-usage">ใช้พื้นที่ {formatBytes(usage.bytes)} จาก {formatBytes(usage.limitBytes)}
      <progress max={usage.limitBytes} value={usage.bytes} aria-label="พื้นที่ที่ใช้" />
    </p>

    {picked ? <Sheet title="ส่งไฟล์" onClose={() => setPicked(null)} testId="upload-sheet" closeButton={false}>
      {picked.length > 1 ? <label className="field-label file-label">หมวดของทุกไฟล์
        <select className="field-control" value={picked.every((item) => item.category === picked[0]!.category) ? picked[0]!.category : ""}
          onChange={(event) => setPicked(picked.map((item) => ({ ...item, category: event.target.value as RaceFileCategory })))}>
          <option value="" disabled>หลายหมวด</option>
          {categoryOptions}
        </select>
      </label> : null}
      <ul className="upload-list">
        {picked.map((item, i) => <li key={i} className="upload-row">
          <label className="field-label file-label"><span className="upload-name">{item.file.name}</span>
            <select className="field-control" aria-label={`หมวดของ ${item.file.name}`} value={item.category}
              onChange={(event) => setPicked(picked.map((other, j) => (j === i ? { ...other, category: event.target.value as RaceFileCategory } : other)))}>
              {categoryOptions}
            </select>
          </label>
          <p className="cabinet-note">{audience(item)}</p>
        </li>)}
      </ul>
      <button type="button" disabled={offline} title={reason} onClick={() => { queue.add(picked); setPicked(null); }}>ส่งไฟล์</button>
      <button type="button" className="quiet" onClick={() => setPicked(null)}>ยกเลิก</button>
    </Sheet> : null}

    {selected ? <Sheet title={selected.name} onClose={() => setOpen(null)} testId="file-sheet">
      <label className="switch-row">ให้คนอื่นเห็นไฟล์นี้
        <input type="checkbox" role="switch" checked={selected.isPublic} disabled={busy || offline} onChange={(event) => setPublic(selected, event.target.checked)} />
      </label>
      {!selected.hasCopy && !isPdf(selected) ? <p className="cabinet-note">{HIDDEN_COPY}</p> : null}
      <label className="field-label file-label">หมวด
        <select className="field-control" value={selected.category} disabled={busy || offline} onChange={(event) => { void change(() => saveRaceFile(selected.id, { category: event.target.value as RaceFileCategory })); }}>
          {categoryOptions}
        </select>
      </label>
      {!isPdf(selected) && selected.hasCopy ? <button type="button" className="secondary" disabled={busy || offline} title={reason}
        onClick={() => { void change(() => saveRaceEntry(entry.id, { coverFileId: selected.id === entry.coverFileId ? null : selected.id })); }}>
        {selected.id === entry.coverFileId ? "เลิกใช้เป็นปก" : "ใช้เป็นปกการแข่งของฉัน"}
      </button> : null}
      <a className="button secondary" href={`${selected.url}?original=1&download=1`} download>ดาวน์โหลดต้นฉบับ ({formatBytes(selected.sizeBytes)})</a>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <button type="button" className="danger" disabled={busy || offline} title={reason} onClick={() => { setOpen(null); setDeleting(selected); }}>ลบไฟล์</button>
    </Sheet> : null}

    {publishing ? <Sheet title="เปิด PDF ให้คนอื่นเห็น" onClose={() => setPublishing(null)} testId="pdf-warning">
      <p>PDF ถูกส่งให้คนอื่นตามต้นฉบับ อาจมีชื่อจริง เบอร์โทร ที่อยู่ เลข BIB หรือ QR รับของอยู่ข้างใน เปิดดูให้แน่ใจก่อน</p>
      <button type="button" disabled={busy || offline} aria-busy={busy} title={reason} onClick={() => { void change(() => saveRaceFile(publishing.id, { isPublic: true })); }}>ตรวจแล้ว ให้คนอื่นเห็น</button>
      <button type="button" className="quiet" disabled={busy} onClick={() => setPublishing(null)}>ยกเลิก</button>
    </Sheet> : null}

    {deleting ? <ConfirmDeleteDialog title="ลบไฟล์" description={`ลบ ${deleting.name} แล้วกู้คืนไม่ได้`} confirmLabel="ลบไฟล์" busy={busy}
      onConfirm={() => { void change(() => deleteRaceFile(deleting.id)); }} onCancel={() => setDeleting(null)} /> : null}

    {viewing !== null ? <PhotoViewer files={photos} index={viewing} onClose={() => setViewing(null)} downloadOriginal /> : null}
  </section>;
}
