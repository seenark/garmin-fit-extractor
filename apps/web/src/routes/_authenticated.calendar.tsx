import { Link, createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { WeeklyPlanChart } from "../components/weekly-plan-chart";
import { PlanDialog, type PlanEditing } from "../components/plan-dialog";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { formatDuration } from "../lib/formatters";
import { AUTHOR_LABEL, deletePhase, deleteWorkout, getPlan, saveWorkout, type PlanRange, type PlannedWorkout, type TrainingPhase } from "../lib/plan-api";

const WEEKDAYS = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
const MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const KIND_LABEL = { Run: "วิ่ง", Strength: "เวท", Rest: "พัก" } as const;

// Dates are plain YYYY-MM-DD strings; arithmetic runs in UTC so the viewer's timezone never shifts a day.
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
function thisMonth() { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}`; }
function validateSearch(search: Record<string, unknown>): { month?: string } {
  return { month: typeof search.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month) ? search.month : undefined };
}
function shiftMonth(month: string, delta: number) {
  const d = utc(`${month}-01`); d.setUTCMonth(d.getUTCMonth() + delta); return iso(d).slice(0, 7);
}
function gridDays(month: string): string[] {
  const first = utc(`${month}-01`);
  const start = new Date(first); start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const last = new Date(first); last.setUTCMonth(last.getUTCMonth() + 1); last.setUTCDate(0);
  const weeks = Math.ceil(((last.getTime() - start.getTime()) / 86_400_000 + 1) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => { const d = new Date(start); d.setUTCDate(start.getUTCDate() + i); return iso(d); });
}

export const Route = createFileRoute("/_authenticated/calendar")({
  validateSearch,
  component: CalendarPage,
});

function CalendarPage() {
  const month = Route.useSearch().month ?? thisMonth();
  const navigate = Route.useNavigate();
  const days = gridDays(month);
  const [from, to] = [days[0], days[days.length - 1]];
  const [plan, setPlan] = useState<PlanRange | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlanEditing | null>(null);
  const [deleting, setDeleting] = useState<PlanEditing | null>(null);
  const [busy, setBusy] = useState(false);
  const { offline, reason } = useOffline();

  const load = useCallback(async () => {
    try { setPlan(await getPlan(from, to)); setError(null); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "โหลดตารางซ้อมไม่สำเร็จ"); }
  }, [from, to]);
  useEffect(() => { void load(); }, [load]);

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      if (deleting.type === "workout" && deleting.item) await deleteWorkout(deleting.item.id);
      if (deleting.type === "phase" && deleting.item) await deletePhase(deleting.item.id);
      setDeleting(null); setEditing(null); await load();
    } catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "ลบรายการไม่สำเร็จ"); setDeleting(null); }
    finally { setBusy(false); }
  }

  async function toggleCompleted(w: PlannedWorkout) {
    try {
      await saveWorkout({ date: w.date, kind: w.kind, slot: w.slot, title: w.title, targetDurationSeconds: w.targetDurationSeconds, targetDistanceMeters: w.targetDistanceMeters, intensity: w.intensity, notes: w.notes, completedManually: !w.completedManually }, w.id);
      await load();
    } catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); }
  }

  const go = (m: string) => navigate({ search: { month: m } });
  const [year, monthIndex] = month.split("-").map(Number);
  const workoutsOn = (day: string) => plan?.workouts.filter(w => w.date === day) ?? [];
  const phasesOn = (day: string) => plan?.phases.filter(p => p.startDate <= day && day <= p.endDate) ?? [];
  const unmatchedRunsOn = (day: string) => plan?.runs.filter(r => r.localDate === day && r.matchedWorkoutId === null) ?? [];

  return <div className="page-stack calendar-page"><section className="card calendar" aria-labelledby="calendar-title">
    <div className="section-heading">
      <h1 id="calendar-title">ปฏิทินซ้อม · {MONTHS[monthIndex - 1]} {year + 543}</h1>
      <div className="calendar-actions">
        <button className="secondary" type="button" onClick={() => go(shiftMonth(month, -1))}>เดือนก่อน</button>
        <button className="secondary" type="button" onClick={() => go(thisMonth())}>เดือนนี้</button>
        <button className="secondary" type="button" onClick={() => go(shiftMonth(month, 1))}>เดือนถัดไป</button>
        <button type="button" disabled={offline} title={reason} onClick={() => setEditing({ type: "workout", item: null, date: `${month}-01` })}>เพิ่มรายการ</button>
      </div>
    </div>
    {error ? <p className="error" role="alert">{error}</p> : null}
    <div className="calendar-grid" role="grid" aria-label="ปฏิทินซ้อมรายเดือน">
      <div className="calendar-row" role="row">{WEEKDAYS.map(d => <div key={d} className="calendar-weekday" role="columnheader">{d}</div>)}</div>
      {Array.from({ length: days.length / 7 }, (_, week) => <div key={week} className="calendar-row" role="row" data-tone={week % 2 ? "teal" : "pink"}>
        {days.slice(week * 7, week * 7 + 7).map((day, column) => {
          const phases = phasesOn(day);
          return <div key={day} className="calendar-day" role="gridcell" data-date={day} data-outside={day.slice(0, 7) !== month}>
            <button className="calendar-add quiet" type="button" disabled={offline} title={reason} aria-label={`เพิ่มรายการวันที่ ${day}`} onClick={() => setEditing({ type: "workout", item: null, date: day })}><span className="calendar-dow">{WEEKDAYS[column]} </span>{Number(day.slice(8))}</button>
            {phases.map(p => <button key={p.id} type="button" className="calendar-phase" disabled={offline} title={offline ? reason : p.notes ?? undefined} aria-label={`ช่วงฝึก ${p.name}`} onClick={() => setEditing({ type: "phase", item: p, date: day })}>
              {p.startDate === day || column === 0 ? p.name : "\u00a0"}
            </button>)}
            <ul className="calendar-items">{workoutsOn(day).map(w => <li key={w.id}>
              <button type="button" className="calendar-workout" data-kind={w.kind} disabled={offline} title={reason} onClick={() => setEditing({ type: "workout", item: w, date: day })}>
                <span className="calendar-badges"><span>{KIND_LABEL[w.kind]}</span><span data-author={w.author}>{AUTHOR_LABEL[w.author]}</span>{w.slot ? <span>{w.slot}</span> : null}</span>
                <span className="calendar-title">{w.title}</span>
              </button>
              {w.kind === "Run" ? <p className="section-note" data-done={w.matchedRunActivityId !== null}>
                {w.matchedActivity ? `ทำแล้ว${w.matchedActivity.distanceMeters === null ? "" : ` · ${(w.matchedActivity.distanceMeters / 1000).toFixed(2)} กม.`}${w.matchedActivity.timerTimeSeconds === null ? "" : ` · เวลาจับ ${formatDuration(w.matchedActivity.timerTimeSeconds)}`}${w.matchSource === "Manual" ? " (จับคู่เอง)" : ""}` : "ยังไม่ได้ทำ"}
              </p> : null}
              {w.kind === "Strength" ? <label className="runs-check"><input type="checkbox" checked={w.completedManually} disabled={offline} title={reason} onChange={() => void toggleCompleted(w)} /><span>ทำแล้ว</span></label> : null}
            </li>)}{unmatchedRunsOn(day).map(r => <li key={r.id}>
              <Link className="calendar-run" to="/extractions/$id" params={{ id: r.id }} search={{ offset: 0, order: "desc" }}>
                <span className="calendar-badges"><span>วิ่ง</span></span>
                <span className="calendar-title">{r.distanceMeters === null ? "กิจกรรมวิ่ง" : `${(r.distanceMeters / 1000).toFixed(2)} กม.`}{r.timerTimeSeconds === null ? "" : ` · เวลาจับ ${formatDuration(r.timerTimeSeconds)}`}</span>
              </Link>
            </li>)}</ul>
          </div>;
        })}
      </div>)}
    </div>
    {editing ? <PlanDialog editing={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} onDelete={() => setDeleting(editing)} /> : null}
    {deleting ? <ConfirmDeleteDialog title="ลบรายการนี้?" description={deleting.type === "workout" ? (deleting.item as PlannedWorkout).title : (deleting.item as TrainingPhase).name} confirmLabel="ลบรายการ" busy={busy} onConfirm={confirmDelete} onCancel={() => setDeleting(null)} /> : null}
  </section>
  {plan ? <WeeklyPlanChart weeks={plan.weeks} /> : null}
  </div>;
}
