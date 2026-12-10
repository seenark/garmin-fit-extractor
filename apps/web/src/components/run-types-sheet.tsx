import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { deleteRunType, listRunTypes, updateRunType, type RunType } from "../lib/plan-api";
import { COLOR_KEYS, PATTERN_KEYS, PATTERNS, runTypeStyleVars } from "../lib/run-type-style";
import "../run-type-style.css";
import { ConfirmDeleteDialog } from "./confirm-delete-dialog";
import { PatternTile, type TileRoute } from "./pattern-tile";
import { Sheet } from "./sheet";

/** A made-up loop, so the preview shows how a route sits on the pattern. */
const SAMPLE_ROUTE: TileRoute = Array.from({ length: 41 }, (_, i) => {
  const a = (i / 40) * Math.PI * 2;
  return [0.5 + Math.cos(a) * 0.32 + Math.sin(a * 3) * 0.03, 0.45 + Math.sin(a) * 0.26] as const;
});

/** Rename, restyle and delete the runner's Run Types. Deleting clears the type from workouts that use it. */
export function RunTypesSheet({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [types, setTypes] = useState<RunType[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<RunType | null>(null);
  const [styling, setStyling] = useState<{ id: string; pattern: string; color: string } | null>(null);
  const { offline, reason } = useOffline();
  useEffect(() => { listRunTypes().then(setTypes, () => { setTypes([]); setError("โหลดประเภทไม่สำเร็จ"); }); }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await action(); onChanged(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    finally { setBusy(false); }
  }
  const rename = (t: RunType) => run(async () => {
    const saved = await updateRunType(t.id, { name: drafts[t.id] ?? t.name });
    setTypes(list => list?.map(x => (x.id === t.id ? saved : x)) ?? null);
    setDrafts(({ [t.id]: _, ...rest }) => rest);
  });
  const restyle = (t: RunType, pattern: string, color: string) => run(async () => {
    const saved = await updateRunType(t.id, { pattern, color });
    setTypes(list => list?.map(x => (x.id === t.id ? saved : x)) ?? null);
    setStyling(null);
  });
  const remove = (t: RunType) => run(async () => {
    await deleteRunType(t.id);
    setTypes(list => list?.filter(x => x.id !== t.id) ?? null);
    setDeleting(null);
  });

  return <Sheet title="จัดการประเภท" onClose={onClose} testId="run-types-sheet">
    <p className="section-note">ลบประเภทแล้ว รายการซ้อมที่ใช้ประเภทนั้นจะไม่มีประเภท และรองเท้าเริ่มต้นของประเภทนั้นจะถูกลบออก</p>
    {error ? <p className="error" role="alert">{error}</p> : null}
    <ul className="plan-form rt-list" data-testid="run-types-list">
      {types?.map(t => {
        const value = drafts[t.id] ?? t.name;
        const editing = styling?.id === t.id ? styling : null;
        return <li key={t.id} className="rt-edit-item">
          <div className="rt-row">
            <button type="button" className="rt-tile-button" aria-label={`ลายและสี ${t.name}`} aria-expanded={!!editing} onClick={() => setStyling(editing ? null : { id: t.id, pattern: t.pattern, color: t.color })}>
              <PatternTile pattern={t.pattern} color={t.color} size="sm" />
            </button>
            <input aria-label={`ชื่อประเภท ${t.name}`} value={value} maxLength={50} onChange={e => setDrafts(d => ({ ...d, [t.id]: e.target.value }))} />
          </div>
          <div className="rt-actions">
            <button className="secondary" type="button" disabled={busy || offline || !value.trim() || value.trim() === t.name} title={reason} onClick={() => void rename(t)}>บันทึกชื่อ</button>
            <button className="danger" type="button" disabled={busy || offline} title={reason} aria-label={`ลบประเภท ${t.name}`} onClick={() => setDeleting(t)}>ลบ</button>
          </div>
          {editing ? <div className="rt-edit" data-testid="run-type-style-editor">
            <div className="rt-row">
              <PatternTile pattern={editing.pattern} color={editing.color} route={SAMPLE_ROUTE} size="lg" testId="run-type-preview" />
              <b>{t.name}</b>
            </div>
            <div className="rt-style">
              <span className="field-label">ลาย</span>
              <div className="rt-patterns">
                {PATTERN_KEYS.map(key => <button key={key} type="button" className="rt-pattern" aria-pressed={editing.pattern === key} onClick={() => setStyling({ ...editing, pattern: key })}>
                  <PatternTile pattern={key} color={editing.color} route={SAMPLE_ROUTE} />{PATTERNS[key].label}
                </button>)}
              </div>
            </div>
            <div className="rt-style">
              <span className="field-label">สี</span>
              <div className="rt-swatches">
                {COLOR_KEYS.map(key => <button key={key} type="button" className="rt-swatch" aria-label={`สี ${key}`} aria-pressed={editing.color === key} style={runTypeStyleVars(key)} onClick={() => setStyling({ ...editing, color: key })} />)}
              </div>
            </div>
            <button className="secondary" type="button" disabled={busy || offline || (editing.pattern === t.pattern && editing.color === t.color)} title={reason} onClick={() => void restyle(t, editing.pattern, editing.color)}>บันทึกลายและสี</button>
          </div> : null}
        </li>;
      })}
    </ul>
    {deleting ? <ConfirmDeleteDialog title={`ลบประเภท ${deleting.name}?`} description="รายการซ้อมที่ใช้ประเภทนี้จะไม่มีประเภท และรองเท้าเริ่มต้นของประเภทนี้จะถูกลบออก" confirmLabel="ลบประเภท" busy={busy} onConfirm={() => { void remove(deleting); }} onCancel={() => setDeleting(null)} /> : null}
  </Sheet>;
}
