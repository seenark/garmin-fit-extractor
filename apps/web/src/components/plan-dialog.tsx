import { useState, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { savePhase, saveWorkout, type PlannedWorkout, type TrainingPhase, type WorkoutKind } from "../lib/plan-api";

export type PlanEditing =
  | { type: "workout"; item: PlannedWorkout | null; date: string }
  | { type: "phase"; item: TrainingPhase | null; date: string };

interface Props { editing: PlanEditing; onClose: () => void; onSaved: () => void; onDelete: () => void }

const blank = (v: string) => v.trim() || null;

export function PlanDialog({ editing, onClose, onSaved, onDelete }: Props) {
  const isNew = editing.item === null;
  const [type, setType] = useState(editing.type);
  const w = editing.type === "workout" ? editing.item : null;
  const p = editing.type === "phase" ? editing.item : null;
  const [kind, setKind] = useState<WorkoutKind>(w?.kind ?? "Run");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (name: string) => String(f.get(name) ?? "");
    setBusy(true); setError(null);
    try {
      if (type === "workout") {
        const minutes = text("minutes").trim(), km = text("km").trim();
        await saveWorkout({
          date: text("date"), kind, slot: blank(text("slot")), title: text("title"),
          targetDurationSeconds: minutes ? Math.round(Number(minutes) * 60) : null,
          targetDistanceMeters: km ? Math.round(Number(km) * 1000) : null,
          intensity: blank(text("intensity")), notes: blank(text("notes")),
          completedManually: kind === "Strength" && f.get("completed") === "on",
        }, w?.id);
      } else {
        await savePhase({ name: text("name"), startDate: text("startDate"), endDate: text("endDate"), notes: blank(text("notes")) }, p?.id);
      }
      onSaved();
    } catch (cause) {
      setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
      setBusy(false);
    }
  }

  return <div className="dialog-backdrop">
    <form className="card dialog-card plan-form" role="dialog" aria-modal="true" aria-labelledby="plan-dialog-title" onSubmit={submit}>
      <h2 id="plan-dialog-title">{isNew ? "เพิ่มรายการ" : "แก้ไขรายการ"}</h2>
      {isNew ? <label className="field-label">ชนิดรายการ
        <select value={type} onChange={e => setType(e.target.value as "workout" | "phase")}>
          <option value="workout">การซ้อม</option><option value="phase">ช่วงฝึก (Training Phase)</option>
        </select>
      </label> : null}
      {type === "workout" ? <>
        <label className="field-label">วันที่<input name="date" type="date" required defaultValue={w?.date ?? editing.date} /></label>
        <label className="field-label">ประเภท
          <select value={kind} onChange={e => setKind(e.target.value as WorkoutKind)}>
            <option value="Run">วิ่ง</option><option value="Strength">เวท</option><option value="Rest">พัก</option>
          </select>
        </label>
        <label className="field-label">ช่วงเวลา<input name="slot" maxLength={100} defaultValue={w?.slot ?? ""} placeholder="เช่น เช้ามืด" /></label>
        <label className="field-label">ชื่อรายการ<input name="title" required maxLength={200} defaultValue={w?.title ?? ""} /></label>
        <label className="field-label">เป้าหมาย (นาที)<input name="minutes" type="number" min="1" step="any" defaultValue={w?.targetDurationSeconds ? w.targetDurationSeconds / 60 : ""} /></label>
        <label className="field-label">เป้าหมาย (กม.)<input name="km" type="number" min="0.001" step="any" defaultValue={w?.targetDistanceMeters ? w.targetDistanceMeters / 1000 : ""} /></label>
        <label className="field-label">ความหนัก<input name="intensity" maxLength={100} defaultValue={w?.intensity ?? ""} placeholder="เช่น Z2, 60%" /></label>
        <label className="field-label">โน้ต<textarea name="notes" maxLength={2000} rows={3} defaultValue={w?.notes ?? ""} /></label>
        {kind === "Strength" ? <label className="runs-check"><input name="completed" type="checkbox" defaultChecked={w?.completedManually ?? false} /><span>ทำแล้ว</span></label> : null}
        {w ? <p className="section-note">สร้างโดย {w.author === "AI" ? "AI" : "ผู้ใช้"}</p> : null}
      </> : <>
        <label className="field-label">ชื่อช่วงฝึก<input name="name" required maxLength={100} defaultValue={p?.name ?? ""} /></label>
        <label className="field-label">เริ่ม<input name="startDate" type="date" required defaultValue={p?.startDate ?? editing.date} /></label>
        <label className="field-label">สิ้นสุด<input name="endDate" type="date" required defaultValue={p?.endDate ?? editing.date} /></label>
        <label className="field-label">โน้ต<textarea name="notes" maxLength={2000} rows={3} defaultValue={p?.notes ?? ""} /></label>
        {p ? <p className="section-note">สร้างโดย {p.author === "AI" ? "AI" : "ผู้ใช้"}</p> : null}
      </>}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="submit" disabled={busy} aria-busy={busy}>บันทึก</button>
        <button className="secondary" type="button" disabled={busy} onClick={onClose}>ยกเลิก</button>
        {isNew ? null : <button className="danger" type="button" disabled={busy} onClick={onDelete}>ลบ</button>}
      </div>
    </form>
  </div>;
}
