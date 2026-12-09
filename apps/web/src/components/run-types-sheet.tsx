import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { deleteRunType, listRunTypes, renameRunType, type RunType } from "../lib/plan-api";
import { ConfirmDeleteDialog } from "./confirm-delete-dialog";
import { Sheet } from "./sheet";

/** Rename and delete the runner's Run Types. Deleting clears the type from workouts that use it. */
export function RunTypesSheet({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [types, setTypes] = useState<RunType[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<RunType | null>(null);
  const { offline, reason } = useOffline();
  useEffect(() => { listRunTypes().then(setTypes, () => { setTypes([]); setError("โหลดประเภทไม่สำเร็จ"); }); }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await action(); onChanged(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    finally { setBusy(false); }
  }
  const rename = (t: RunType) => run(async () => {
    const saved = await renameRunType(t.id, drafts[t.id] ?? t.name);
    setTypes(list => list?.map(x => (x.id === t.id ? saved : x)) ?? null);
    setDrafts(({ [t.id]: _, ...rest }) => rest);
  });
  const remove = (t: RunType) => run(async () => {
    await deleteRunType(t.id);
    setTypes(list => list?.filter(x => x.id !== t.id) ?? null);
    setDeleting(null);
  });

  return <Sheet title="จัดการประเภท" onClose={onClose} testId="run-types-sheet">
    <p className="section-note">ลบประเภทแล้ว รายการซ้อมที่ใช้ประเภทนั้นจะไม่มีประเภท และรองเท้าเริ่มต้นของประเภทนั้นจะถูกลบออก</p>
    {error ? <p className="error" role="alert">{error}</p> : null}
    <ul className="plan-form" data-testid="run-types-list">
      {types?.map(t => {
        const value = drafts[t.id] ?? t.name;
        return <li key={t.id} className="dialog-actions">
          <input aria-label={`ชื่อประเภท ${t.name}`} value={value} maxLength={50} onChange={e => setDrafts(d => ({ ...d, [t.id]: e.target.value }))} />
          <button className="secondary" type="button" disabled={busy || offline || !value.trim() || value.trim() === t.name} title={reason} onClick={() => void rename(t)}>บันทึกชื่อ</button>
          <button className="danger" type="button" disabled={busy || offline} title={reason} aria-label={`ลบประเภท ${t.name}`} onClick={() => setDeleting(t)}>ลบ</button>
        </li>;
      })}
    </ul>
    {deleting ? <ConfirmDeleteDialog title={`ลบประเภท ${deleting.name}?`} description="รายการซ้อมที่ใช้ประเภทนี้จะไม่มีประเภท และรองเท้าเริ่มต้นของประเภทนี้จะถูกลบออก" confirmLabel="ลบประเภท" busy={busy} onConfirm={() => { void remove(deleting); }} onCancel={() => setDeleting(null)} /> : null}
  </Sheet>;
}
