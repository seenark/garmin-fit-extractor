import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { PlanDialog, type PlanEditing } from "../components/plan-dialog";
import { EmptyCard, RunCard, WorkoutCard } from "../components/workout-card";
import { ApiError } from "../lib/api";
import { WEEKDAYS, addDays, dayInfo, dayLabel, isDay, longDate, todayIso, weekDays, weekStart, weekTitle, type DayInfo } from "../lib/calendar-model";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { deletePhase, deleteWorkout, getPlan, saveWorkout, type PlanRange, type PlannedWorkout, type TrainingPhase, type WorkoutKind } from "../lib/plan-api";
import "../calendar.css";

const PHASE_COLORS = ["var(--color-zone-blue)", "var(--color-zone-green)", "var(--color-zone-orange)", "var(--color-zone-purple)"];
const MAX_MARKS = 3;

/** Selected day and view live in the URL so back and refresh keep the place. Without a date the page opens on today. */
interface CalendarSearch { date?: string; view?: "week" }
function validateSearch(search: Record<string, unknown>): CalendarSearch {
  return { date: isDay(search.date) ? search.date : undefined, view: search.view === "week" ? "week" : undefined };
}

export const Route = createFileRoute("/_authenticated/calendar")({
  validateSearch,
  component: CalendarPage,
});

function Marker({ kind, done }: { kind: WorkoutKind; done: boolean }) {
  return <span className="cal-mark" data-kind={kind} data-done={done || undefined} aria-hidden="true" />;
}

function CalendarPage() {
  const today = todayIso();
  const selected = Route.useSearch().date ?? today;
  const navigate = Route.useNavigate();
  const start = weekStart(selected);
  const days = weekDays(selected);
  const [from, to] = [days[0], days[6]];
  const [plan, setPlan] = useState<(PlanRange & { from: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlanEditing | null>(null);
  const [deleting, setDeleting] = useState<PlanEditing | null>(null);
  const [busy, setBusy] = useState(false);
  const { offline, reason } = useOffline();

  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    try {
      const range = await getPlan(from, to);
      if (isCurrent()) { setPlan({ ...range, from }); setError(null); }
    } catch (cause) {
      if (isCurrent()) setError(cause instanceof ApiError ? formatApiError(cause) : "โหลดตารางซ้อมไม่สำเร็จ");
    }
  }, [from, to]);
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [load]);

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
      await saveWorkout({ date: w.date, kind: w.kind, slot: w.slot, title: w.title, purpose: w.purpose, targetDurationSeconds: w.targetDurationSeconds, targetDistanceMeters: w.targetDistanceMeters, intensity: w.intensity, notes: w.notes, completedManually: !w.completedManually }, w.id);
      await load();
    } catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); }
  }

  // Dates in the URL: the default (today) stays out of it.
  const go = (day: string) => void navigate({ search: { date: day === today ? undefined : day } });
  const onStripKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    go(addDays(selected, step));
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-cal-day][aria-pressed='true']")?.focus());
  };

  // Until this week's answer arrives the strip and card stay blank instead of showing a false empty day.
  const ready = plan !== null && plan.from === from;
  const infoOf = (day: string): DayInfo => dayInfo(
    ready ? plan.workouts.filter(w => w.date === day) : [],
    ready ? plan.runs.filter(r => r.localDate === day && r.matchedWorkoutId === null) : [],
  );
  const phaseOf = (day: string): TrainingPhase | undefined => ready ? plan.phases.find(p => p.startDate <= day && day <= p.endDate) : undefined;
  const phaseColor = (phase: TrainingPhase | undefined) => phase && plan ? PHASE_COLORS[plan.phases.indexOf(phase) % PHASE_COLORS.length] : undefined;
  const week = ready ? plan.weeks.find(w => w.weekStart === start) : undefined;

  const info = infoOf(selected);
  const phase = phaseOf(selected);
  const total = info.workouts.length + info.runs.length;
  const countable = info.marks.filter(m => m.kind !== "Rest");
  const add = () => setEditing({ type: "workout", item: null, date: selected });
  const emptyTitle = selected === today ? "วันนี้ยังว่าง" : selected < today ? "วันนี้ไม่มีบันทึก" : "ยังไม่ได้วางแผนวันนี้";

  return <div className="page-stack calendar-page"><section className="cal-root" aria-labelledby="calendar-title">
    <header className="cal-header">
      <div className="cal-heading">
        <h1 id="calendar-title" className="cal-title">{weekTitle(start)}</h1>
        {ready && week ? <p className="cal-summary">{week.plannedDistanceMeters > 0
          ? `วิ่งไป ${(week.actualDistanceMeters / 1000).toFixed(1)} จาก ${(week.plannedDistanceMeters / 1000).toFixed(1)} กม.`
          : `วิ่งไป ${(week.actualDistanceMeters / 1000).toFixed(1)} กม.`}</p> : null}
      </div>
      <div className="cal-nav">
        <button type="button" className="secondary cal-today" onClick={() => go(today)}>วันนี้</button>
        <button type="button" className="secondary cal-step" aria-label="สัปดาห์ก่อนหน้า" onClick={() => go(addDays(selected, -7))}>‹</button>
        <button type="button" className="secondary cal-step" aria-label="สัปดาห์ถัดไป" onClick={() => go(addDays(selected, 7))}>›</button>
      </div>
    </header>
    {error ? <p className="error" role="alert">{error}</p> : null}

    <div className="cal-strip" role="group" aria-label="สัปดาห์นี้" onKeyDown={onStripKey}>
      <span className="cal-pill" style={{ ["--i" as string]: Math.max(0, days.indexOf(selected)) }} aria-hidden="true" />
      <div className="cal-strip-days">
        {days.map((day, i) => {
          const d = infoOf(day);
          const isSel = day === selected;
          const shown = d.marks.slice(0, MAX_MARKS);
          return <button key={day} type="button" className="quiet cal-btn cal-scell" data-cal-day data-selected={isSel || undefined} data-today={day === today || undefined}
            aria-pressed={isSel} aria-current={day === today ? "date" : undefined} aria-label={dayLabel(day, d, today, isSel)} tabIndex={isSel ? 0 : -1} onClick={() => go(day)}>
            <span className="cal-wd" aria-hidden="true">{WEEKDAYS[i]}</span>
            <span className="cal-daynum" aria-hidden="true">{Number(day.slice(8))}</span>
            <span className="cal-marks" aria-hidden="true">
              {shown.map(m => <Marker key={m.key} kind={m.kind} done={m.done} />)}
              {d.marks.length > MAX_MARKS ? <span className="cal-more">+{d.marks.length - MAX_MARKS}</span> : null}
            </span>
            <span className="cal-sband" style={{ background: phaseColor(phaseOf(day)) ?? "transparent" }} aria-hidden="true" />
          </button>;
        })}
      </div>
    </div>
    <p className="cal-legend" aria-hidden="true">
      <span><Marker kind="Run" done /> วิ่ง</span><span><Marker kind="Strength" done /> เวท</span><span><Marker kind="Rest" done /> พัก</span>
      <span className="cal-legend-note"><Marker kind="Run" done /> ทำแล้ว <Marker kind="Run" done={false} /> ยังเป็นแผน</span>
    </p>

    <div className="cal-day" aria-live="polite" aria-busy={!ready}>
      <div className="cal-dayhead">
        <h2 className="cal-daytitle">{longDate(selected)}{selected === today ? <span className="cal-badge">วันนี้</span> : null}</h2>
        {ready ? <p className="cal-daysub">
          {total === 0 ? "ยังไม่มีรายการ" : `${total} รายการ${countable.length ? ` · ทำแล้ว ${countable.filter(m => m.done).length}/${countable.length}` : ""}`}
          {phase ? <span className="cal-phase" style={{ ["--cal-phase" as string]: phaseColor(phase) }}> · <span className="cal-phase-dot" aria-hidden="true" />ช่วง{phase.name}</span> : null}
        </p> : null}
      </div>
      {!ready ? (error ? null : <p className="cal-soft">กำลังโหลดตารางซ้อม…</p>) : <div className="cal-cards">
        {total === 0 ? <EmptyCard title={emptyTitle} offline={offline} reason={reason} onAdd={add} /> : <>
          {info.workouts.map(w => <WorkoutCard key={w.id} workout={w} today={today} hrZones={plan.hrZones} offline={offline} reason={reason}
            onEdit={() => setEditing({ type: "workout", item: w, date: w.date })} onToggleDone={() => void toggleCompleted(w)} />)}
          {info.runs.map(r => <RunCard key={r.id} run={r} />)}
          <button type="button" className="secondary cal-add" disabled={offline} title={reason} onClick={add}>เพิ่มรายการ</button>
        </>}
      </div>}
    </div>

    {editing ? <PlanDialog editing={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} onDelete={() => setDeleting(editing)} /> : null}
    {deleting ? <ConfirmDeleteDialog title="ลบรายการนี้?" description={deleting.type === "workout" ? (deleting.item as PlannedWorkout).title : (deleting.item as TrainingPhase).name} confirmLabel="ลบรายการ" busy={busy} onConfirm={confirmDelete} onCancel={() => setDeleting(null)} />
      : null}
  </section></div>;
}
