import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { formatKm } from "../lib/formatters";
import { useOffline } from "../lib/offline";
import { AUTHOR_LABEL, createRunType, listRunTypes, savePhase, saveWorkout, setWorkoutMatch, type PlannedWorkout, type RunType, type TrainingPhase, type WorkoutKind } from "../lib/plan-api";
import { listRuns } from "../lib/runs-api";
import type { RunSummary } from "../lib/runs-types";
import { Sheet } from "./sheet";

/** What the sheet is open on: a new item for `date`, or an existing one. */
export type PlanEditing =
  | { type: "workout"; item: PlannedWorkout | null; date: string }
  | { type: "phase"; item: TrainingPhase | null; date: string };

interface Props { editing: PlanEditing; onClose: () => void; onSaved: () => void; onDelete: () => void }

const blank = (v: string) => v.trim() || null;
const failure = (cause: unknown, fallback: string) => (cause instanceof ApiError ? formatApiError(cause) : fallback);

/** One sheet for adding and editing both a Planned Workout and a Training Phase. */
export function PlanSheet({ editing, onClose, onSaved, onDelete }: Props) {
  const isNew = editing.item === null;
  const noun = editing.type === "workout" ? "รายการซ้อม" : "ช่วงฝึก";
  return <Sheet title={`${isNew ? "เพิ่ม" : "แก้ไข"}${noun}`} onClose={onClose} testId="plan-sheet" closeButton={false}>
    {editing.type === "workout"
      ? <WorkoutForm workout={editing.item} date={editing.date} onClose={onClose} onSaved={onSaved} onDelete={onDelete} />
      : <PhaseForm phase={editing.item} date={editing.date} onClose={onClose} onSaved={onSaved} onDelete={onDelete} />}
  </Sheet>;
}

interface FormShellProps { isNew: boolean; busy: boolean; error: string | null; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void; onDelete: () => void; children: ReactNode }

function FormShell({ isNew, busy, error, onSubmit, onClose, onDelete, children }: FormShellProps) {
  const { offline, reason } = useOffline();
  return <form className="plan-form" onSubmit={onSubmit}>
    {children}
    {error ? <p className="error" role="alert">{error}</p> : null}
    <div className="dialog-actions">
      <button type="submit" disabled={busy || offline} title={reason} aria-busy={busy}>บันทึก</button>
      <button className="secondary" type="button" disabled={busy} onClick={onClose}>ยกเลิก</button>
      {isNew ? null : <button className="danger" type="button" disabled={busy || offline} title={reason} aria-busy={busy} onClick={onDelete}>ลบ</button>}
    </div>
  </form>;
}

function WorkoutForm({ workout: w, date, onClose, onSaved, onDelete }: { workout: PlannedWorkout | null; date: string; onClose: () => void; onSaved: () => void; onDelete: () => void }) {
  const [kind, setKind] = useState<WorkoutKind>(w?.kind ?? "Run");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { offline, reason } = useOffline();

  const [types, setTypes] = useState<RunType[]>([]);
  const [typeId, setTypeId] = useState(w?.runTypeId ?? "");
  const [adding, setAdding] = useState(false);
  const [newType, setNewType] = useState("");
  useEffect(() => { listRunTypes().then(setTypes, () => setTypes([])); }, []);

  async function addType() {
    if (!newType.trim()) return;
    setBusy(true); setError(null);
    try {
      const created = await createRunType(newType);
      setTypes(list => [...list, created]); setTypeId(created.id); setAdding(false); setNewType("");
    } catch (cause) { setError(failure(cause, "เพิ่มประเภทไม่สำเร็จ ลองใหม่อีกครั้ง")); }
    finally { setBusy(false); }
  }

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [pick, setPick] = useState("");
  useEffect(() => {
    if (w?.kind === "Run") listRuns({ limit: 50 }).then(page => setRuns(page.items), () => setRuns([]));
  }, [w?.kind]);

  async function match(activityId: string | null) {
    if (!w) return;
    setBusy(true); setError(null);
    try { await setWorkoutMatch(w.id, activityId); onSaved(); }
    catch (cause) { setError(failure(cause, "จับคู่ไม่สำเร็จ ลองใหม่อีกครั้ง")); setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (name: string) => String(f.get(name) ?? "");
    const minutes = text("minutes").trim(), km = text("km").trim();
    setBusy(true); setError(null);
    try {
      await saveWorkout({
        date: text("date"), kind, slot: blank(text("slot")), title: text("title"), purpose: blank(text("purpose")), runTypeId: kind === "Run" && typeId ? typeId : null,
        targetDurationSeconds: minutes ? Math.round(Number(minutes) * 60) : null,
        targetDistanceMeters: km ? Math.round(Number(km) * 1000) : null,
        intensity: blank(text("intensity")), notes: blank(text("notes")),
        completedManually: kind === "Strength" && f.get("completed") === "on",
      }, w?.id);
      onSaved();
    } catch (cause) {
      setError(failure(cause, "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"));
      setBusy(false);
    }
  }

  // The folded part opens by itself when it already holds something, so nothing set earlier hides.
  const extraUsed = Boolean(w?.slot || w?.matchedActivity);
  return <FormShell isNew={w === null} busy={busy} error={error} onSubmit={submit} onClose={onClose} onDelete={onDelete}>
    <label className="field-label">ชื่อรายการ<input name="title" required maxLength={200} defaultValue={w?.title ?? ""} placeholder="เช่น Easy 6 กม." /></label>
    <label className="field-label">ประเภท
      <select value={kind} onChange={e => setKind(e.target.value as WorkoutKind)}>
        <option value="Run">วิ่ง</option><option value="Strength">เวท</option><option value="Rest">พัก</option>
      </select>
    </label>
    {kind === "Run" ? <div className="field-label">
      <label className="field-label">ประเภทการวิ่ง
        <select name="runType" value={adding ? "+" : typeId} onChange={e => { if (e.target.value === "+") setAdding(true); else { setAdding(false); setTypeId(e.target.value); } }}>
          <option value="">ไม่ระบุ</option>
          {types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          <option value="+">+ เพิ่มประเภท</option>
        </select>
      </label>
      {adding ? <div className="dialog-actions">
        <input aria-label="ชื่อประเภทใหม่" value={newType} maxLength={50} placeholder="เช่น Fartlek" onChange={e => setNewType(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void addType(); } }} />
        <button className="secondary" type="button" disabled={busy || offline || !newType.trim()} title={reason} onClick={() => void addType()}>เพิ่ม</button>
      </div> : null}
    </div> : null}
    <label className="field-label">วันที่<input name="date" type="date" required defaultValue={w?.date ?? date} /></label>
    <label className="field-label">ระยะ (กม.)<input name="km" type="number" inputMode="decimal" min="0.001" step="any" defaultValue={w?.targetDistanceMeters ? w.targetDistanceMeters / 1000 : ""} /></label>
    <label className="field-label">เวลา (นาที)<input name="minutes" type="number" inputMode="decimal" min="1" step="any" defaultValue={w?.targetDurationSeconds ? w.targetDurationSeconds / 60 : ""} /></label>
    <label className="field-label">ความหนัก<input name="intensity" maxLength={100} defaultValue={w?.intensity ?? ""} placeholder="เช่น Z2 หรือ 60%" /></label>
    <label className="field-label">ทำไมต้องซ้อมอันนี้<textarea name="purpose" maxLength={200} rows={2} defaultValue={w?.purpose ?? ""} /></label>
    <div className="plan-notes">
      <label className="field-label">โน้ต
        <textarea name="notes" maxLength={2000} rows={4} defaultValue={w?.notes ?? ""} aria-describedby="plan-notes-hint" />
      </label>
      <p id="plan-notes-hint" className="section-note">เขียนบรรทัดละขั้นตอน</p>
    </div>
    {kind === "Strength" ? <label className="runs-check"><input name="completed" type="checkbox" defaultChecked={w?.completedManually ?? false} /><span>ทำแล้ว</span></label> : null}
    <details className="plan-more" open={extraUsed || undefined}>
      <summary>เพิ่มเติม</summary>
      <div className="plan-more-body">
        <label className="field-label">ช่วงเวลา<input name="slot" maxLength={100} defaultValue={w?.slot ?? ""} placeholder="เช่น เช้ามืด" /></label>
        {w?.kind === "Run" ? <fieldset className="field-label">
          <legend>จับคู่กับกิจกรรมวิ่ง</legend>
          <p className="section-note">{w.matchedActivity ? `จับคู่แล้ว (${w.matchSource === "Manual" ? "เลือกเอง" : "อัตโนมัติ"}) · ${w.matchedActivity.startTime ?? w.matchedActivity.id}` : "ยังไม่ได้จับคู่"}</p>
          <select aria-label="เลือกกิจกรรมวิ่ง" value={pick} onChange={e => setPick(e.target.value)}>
            <option value="">เลือกกิจกรรม…</option>
            {runs.map(r => <option key={r.id} value={r.id}>{r.startTime ?? r.id}{r.summary.distanceMeters === null ? "" : ` · ${formatKm(r.summary.distanceMeters)} กม.`}</option>)}
          </select>
          <div className="dialog-actions">
            <button className="secondary" type="button" disabled={busy || offline || !pick} title={reason} aria-busy={busy} onClick={() => void match(pick)}>จับคู่</button>
            <button className="secondary" type="button" disabled={busy || offline || !w.matchedActivity} title={reason} aria-busy={busy} onClick={() => void match(null)}>ยกเลิกการจับคู่</button>
          </div>
        </fieldset> : null}
      </div>
    </details>
    {w ? <p className="section-note">สร้างโดย {AUTHOR_LABEL[w.author]}</p> : null}
  </FormShell>;
}

function PhaseForm({ phase: p, date, onClose, onSaved, onDelete }: { phase: TrainingPhase | null; date: string; onClose: () => void; onSaved: () => void; onDelete: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (name: string) => String(f.get(name) ?? "");
    setBusy(true); setError(null);
    try {
      await savePhase({ name: text("name"), startDate: text("startDate"), endDate: text("endDate"), notes: blank(text("notes")) }, p?.id);
      onSaved();
    } catch (cause) {
      setError(failure(cause, "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"));
      setBusy(false);
    }
  }

  return <FormShell isNew={p === null} busy={busy} error={error} onSubmit={submit} onClose={onClose} onDelete={onDelete}>
    <label className="field-label">ชื่อช่วงฝึก<input name="name" required maxLength={100} defaultValue={p?.name ?? ""} placeholder="เช่น สร้างฐาน" /></label>
    <label className="field-label">เริ่ม<input name="startDate" type="date" required defaultValue={p?.startDate ?? date} /></label>
    <label className="field-label">สิ้นสุด<input name="endDate" type="date" required defaultValue={p?.endDate ?? date} /></label>
    <label className="field-label">โน้ต<textarea name="notes" maxLength={2000} rows={3} defaultValue={p?.notes ?? ""} /></label>
    {p ? <p className="section-note">สร้างโดย {AUTHOR_LABEL[p.author]}</p> : null}
  </FormShell>;
}
