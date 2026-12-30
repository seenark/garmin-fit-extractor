import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { NavBar } from "../components/nav-bar";
import { ShareIconButton } from "../components/share-icon-button";
import { YearPicker } from "../components/year-wrap/year-picker";
import { LargeTitle } from "../components/large-title";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { DayEvents, RaceFlag, raceFlagLabel } from "../components/races/day-events";
import { EventSheet } from "../components/races/event-sheet";
import { PlanSheet, type PlanEditing } from "../components/plan-sheet";
import { RunTypesSheet } from "../components/run-types-sheet";
import { Sheet } from "../components/sheet";
import { WeekStrip, type WeekStripHandle } from "../components/week-strip";
import { WeeklyPlanChart } from "../components/weekly-plan-chart";
import { RunRow, WorkoutRow } from "../components/workout-row";
import { ApiError } from "../lib/api";
import { WEEKDAYS, addDays, dayInfo, dayLabel, isDay, isDone, longDate, monthGrid, monthOf, monthTitle, phaseSegments, shiftMonth, todayIso, weekStart, weekTitle, type DayInfo } from "../lib/calendar-model";
import { dragAxis, pageTarget } from "../lib/calendar-swipe";
import { formatApiError } from "../lib/copy";
import { PLAN_TODAY_EVENT } from "../lib/tab-memory";
import { VelocityTracker } from "../lib/motion";
import { useOffline } from "../lib/offline";
import { deletePhase, deleteWorkout, getPlan, saveWorkout, type PlanRange, type PlannedWorkout, type TrainingPhase } from "../lib/plan-api";
import { listRaceEvents } from "../lib/races/api";
import { coversDay } from "../lib/races/dates";
import type { CalendarRaceEvent } from "../lib/races/types";
import "../calendar.css";

const PHASE_COLORS = ["var(--color-zone-blue)", "var(--color-zone-green)", "var(--color-zone-orange)", "var(--color-zone-purple)"];
const MAX_DOTS = 3;
/** Stable per Training Phase, so the week and the month (which load different ranges) colour it alike. */
const phaseTone = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % PHASE_COLORS.length;
const phaseColor = (phase: TrainingPhase | undefined) => phase ? PHASE_COLORS[phaseTone(phase.id)] : undefined;

/** Selected day and view live in the URL so back and refresh keep the place. Without a date the page opens on today; the month view shows the month of that date. */
interface CalendarSearch { date?: string; view?: "month" }
function validateSearch(search: Record<string, unknown>): CalendarSearch {
  return { date: isDay(search.date) ? search.date : undefined, view: search.view === "month" ? "month" : undefined };
}

export const Route = createFileRoute("/_authenticated/calendar")({
  validateSearch,
  component: CalendarPage,
});

const Icon = ({ children }: { children: ReactNode }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;

function CalendarPage() {
  const today = todayIso();
  const search = Route.useSearch();
  const selected = search.date ?? today;
  const view = search.view ?? "week";
  const monthView = view === "month";
  const navigate = Route.useNavigate();
  const start = weekStart(selected);
  const month = monthOf(selected);
  const grid = useMemo(() => monthGrid(month), [month]);
  const [plan, setPlan] = useState<(PlanRange & { from: string; to: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlanEditing | null>(null);
  const [deleting, setDeleting] = useState<PlanEditing | null>(null);
  const [adding, setAdding] = useState(false);
  const [managingTypes, setManagingTypes] = useState(false);
  const [busy, setBusy] = useState(false);
  const { offline, reason } = useOffline();

  // The shown week reads its own days; the swipe strip also paints the weeks either side, so those load with it.
  const [visFrom, visTo] = monthView ? [grid[0], grid[grid.length - 1]] : [start, addDays(start, 6)];
  const [from, to] = monthView ? [visFrom, visTo] : [addDays(start, -7), addDays(start, 13)];
  const rangeRef = useRef({ from, to });
  rangeRef.current = { from, to };
  const planRef = useRef(plan);
  planRef.current = plan;

  // Race Events load beside the plan, never ahead of it: a failure here costs the flags and the day's races only.
  const [races, setRaces] = useState<{ from: string; to: string; events: CalendarRaceEvent[] } | null>(null);
  const [racesFailed, setRacesFailed] = useState(false);
  const [racesVersion, setRacesVersion] = useState(0);
  const [addingRace, setAddingRace] = useState(false);
  const racesRef = useRef<{ loaded: typeof races; version: number }>({ loaded: null, version: 0 });
  racesRef.current.loaded = races;
  useEffect(() => {
    const { loaded, version } = racesRef.current;
    if (loaded && version === racesVersion && loaded.from <= from && to <= loaded.to) return;
    let current = true;
    listRaceEvents(from, to).then(
      (events) => { if (current) { racesRef.current.version = racesVersion; setRaces({ from, to, events }); setRacesFailed(false); } },
      () => { if (current) setRacesFailed(true); },
    );
    return () => { current = false; };
  }, [from, to, racesVersion]);
  const eventsOn = (day: string) => races?.events.filter((event) => coversDay(event, day)) ?? [];
  const racesOf = (day: string) => {
    const events = eventsOn(day);
    return { count: events.length, mine: events.some((event) => event.mine) };
  };

  // Every reload (first load and after each save, toggle or delete) is dropped when the page has moved to another range meanwhile.
  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    const stillHere = () => isCurrent() && rangeRef.current.from === from && rangeRef.current.to === to;
    try {
      const range = await getPlan(from, to);
      if (stillHere()) { setPlan({ ...range, from, to }); setError(null); }
    } catch (cause) {
      if (stillHere()) setError(cause instanceof ApiError ? formatApiError(cause) : "โหลดตารางซ้อมไม่สำเร็จ");
    }
  }, [from, to]);
  useEffect(() => {
    let current = true;
    const p = planRef.current;
    if (!(p !== null && p.from <= from && to <= p.to)) void load(() => current);
    return () => { current = false; };
  }, [load, from, to]);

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
    setToggling(w.id);
    try {
      await saveWorkout({ date: w.date, kind: w.kind, slot: w.slot, title: w.title, purpose: w.purpose, runTypeId: w.runTypeId, targetDurationSeconds: w.targetDurationSeconds, targetDistanceMeters: w.targetDistanceMeters, intensity: w.intensity, notes: w.notes, completedManually: !w.completedManually }, w.id);
      await load();
    } catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    finally { setToggling(null); }
  }

  // Dates in the URL: the default (today) stays out of it.
  const toDate = (day: string) => (day === today ? undefined : day);
  const goDay = (day: string, next: "week" | "month" = view) => {
    if (day === selected && next === view) return;
    void navigate({ search: { date: toDate(day), view: next === "month" ? "month" : undefined } });
  };
  // วันนี้: the week strip turns its page with the spring first when today is in another week, then the URL returns to the default.
  const strip = useRef<WeekStripHandle>(null);
  const goToday = () => {
    if (selected === today) return;
    const here = weekStart(today);
    if (monthView || here === start || !strip.current) { goDay(today); return; }
    strip.current.slide(here < start ? -1 : 1, () => goDay(today));
  };
  const goTodayRef = useRef(goToday);
  goTodayRef.current = goToday;
  useEffect(() => {
    const on = () => goTodayRef.current();
    window.addEventListener(PLAN_TODAY_EVENT, on);
    return () => window.removeEventListener(PLAN_TODAY_EVENT, on);
  }, []);
  const stepMonth = (delta: -1 | 1) => {
    const next = shiftMonth(month, delta);
    goDay(monthOf(today) === next ? today : `${next}-01`, "month");
  };
  const onGridKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    void navigate({ search: { date: toDate(addDays(selected, step)), view: "month" }, replace: true });
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-cal-mday][data-selected]")?.focus());
  };

  // A sideways flick on the month grid turns the month; vertical movement stays page scroll (touch-action: pan-y).
  const flick = useRef<{ id: number; x: number; y: number; axis: "x" | "y" | null; tracker: VelocityTracker; lastT: number } | null>(null);
  const swallowClick = useRef(false);
  const onGridDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const tracker = new VelocityTracker();
    tracker.add(event.clientX, event.timeStamp);
    flick.current = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: null, tracker, lastT: event.timeStamp };
  };
  const onGridMove = (event: PointerEvent) => {
    const f = flick.current;
    if (!f || f.id !== event.pointerId) return;
    f.tracker.add(event.clientX, event.timeStamp);
    f.lastT = event.timeStamp;
    if (f.axis === null) {
      f.axis = dragAxis(event.clientX - f.x, event.clientY - f.y);
      if (f.axis === "x") event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const onGridUp = (event: PointerEvent) => {
    const f = flick.current;
    flick.current = null;
    if (!f || f.id !== event.pointerId || f.axis !== "x" || event.type === "pointercancel") return;
    swallowClick.current = true;
    setTimeout(() => { swallowClick.current = false; });
    const step = pageTarget(event.clientX - f.x, event.timeStamp - f.lastT > 100 ? 0 : f.tracker.velocity(), event.currentTarget.getBoundingClientRect().width);
    if (step !== 0) stepMonth(step);
  };

  // Until the shown range's answer arrives the lists stay blank instead of showing a false empty day.
  const ready = plan !== null && plan.from <= visFrom && visTo <= plan.to;
  const infoOf = (day: string): DayInfo => dayInfo(
    plan ? plan.workouts.filter(w => w.date === day) : [],
    plan ? plan.runs.filter(r => r.localDate === day && r.matchedWorkoutId === null) : [],
  );
  const phaseOf = (day: string): TrainingPhase | undefined => plan?.phases.find(p => p.startDate <= day && day <= p.endDate);
  const week = ready ? plan.weeks.find(w => w.weekStart === start) : undefined;
  const info = infoOf(selected);
  const phase = ready ? phaseOf(selected) : undefined;
  const total = info.workouts.length + info.runs.length;
  const countable = info.marks.filter(m => m.kind !== "Rest");
  const add = () => setEditing({ type: "workout", item: null, date: selected });

  const weekKm = (meters: number) => (meters / 1000).toFixed(1);
  const monthItems = ready ? plan.workouts.filter(w => monthOf(w.date) === month && w.kind !== "Rest") : [];
  const title = monthTitle(month);
  // Share the shown week (Monday to Sunday) or month; there is nothing to summarize without a run in exactly that range.
  const [shareFrom, shareTo] = monthView ? [`${month}-01`, addDays(`${shiftMonth(month, 1)}-01`, -1)] : [start, addDays(start, 6)];
  const shareRuns = plan ? plan.runs.filter(r => shareFrom <= r.localDate && r.localDate <= shareTo).length : 0;
  const shareButton = <ShareIconButton disabled={!ready || shareRuns === 0} title={ready && shareRuns === 0 ? "ไม่มีการวิ่งในช่วงนี้" : undefined}
    onClick={() => void navigate({ to: "/summary", search: { from: shareFrom, to: shareTo } })} />;

  return <div className="page-stack calendar-page cal-root">
    <LargeTitle title={title} eyebrow={monthView ? "ทั้งเดือน" : weekTitle(start)} />
    <NavBar title={title} actions={<>
      {shareButton}
      <YearPicker />
      {selected !== today ? <button type="button" className="cal-text-btn" onClick={goToday}>วันนี้</button> : null}
      <button type="button" className="cal-icon-btn" aria-label={monthView ? "ดูทีละสัปดาห์" : "ดูทั้งเดือน"} onClick={() => goDay(selected, monthView ? "week" : "month")}>
        {monthView
          ? <Icon><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 14.5h8" /></Icon>
          : <Icon><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" /></Icon>}
      </button>
      <button type="button" className="cal-icon-btn" aria-label="เพิ่ม" disabled={offline} title={reason} onClick={() => setAdding(true)}><Icon><path d="M12 5v14M5 12h14" /></Icon></button>
    </>} />
    {error ? <p className="error" role="alert">{error}</p> : null}

    {monthView ? <section key="month" className="cal-fade cal-month" aria-label={`ปฏิทิน ${title}`}>
      <div className="cal-month-nav">
        <h2>{title}</h2>
        <span>
          <button type="button" className="cal-icon-btn" aria-label="เดือนก่อนหน้า" onClick={() => stepMonth(-1)}><Icon><path d="M15 5l-7 7 7 7" /></Icon></button>
          <button type="button" className="cal-icon-btn" aria-label="เดือนถัดไป" onClick={() => stepMonth(1)}><Icon><path d="M9 5l7 7-7 7" /></Icon></button>
        </span>
      </div>
      <div className="cal-mweekdays" aria-hidden="true">{WEEKDAYS.map(d => <span key={d}>{d}</span>)}</div>
      <div key={month} className="cal-mgrid" onKeyDown={onGridKey} onPointerDown={onGridDown} onPointerMove={onGridMove} onPointerUp={onGridUp} onPointerCancel={onGridUp}
        onClickCapture={event => { if (swallowClick.current) { event.stopPropagation(); event.preventDefault(); swallowClick.current = false; } }}>
        {phaseSegments(grid, ready ? plan.phases : []).map((row, w) => <div key={grid[w * 7]} className="cal-mrow">
          {grid.slice(w * 7, w * 7 + 7).map((day, c) => {
            const d = infoOf(day);
            const isSel = day === selected;
            const dots = d.marks.filter(m => m.kind !== "Rest");
            const race = racesOf(day);
            return <button key={day} type="button" className="cal-day-btn" style={{ gridColumn: c + 1 }} data-cal-mday
              data-selected={isSel || undefined} data-today={day === today || undefined} data-outside={monthOf(day) !== month || undefined}
              aria-pressed={isSel} aria-current={day === today ? "date" : undefined} aria-label={dayLabel(day, d, today, isSel) + raceFlagLabel(race)} tabIndex={isSel ? 0 : -1}
              onClick={() => goDay(day, "week")}>
              <span className="cal-num" aria-hidden="true">{Number(day.slice(8))}</span>
              <span className="cal-dots" aria-hidden="true">
                {dots.slice(0, MAX_DOTS).map(m => <i key={m.key} data-done={m.done || undefined} />)}
                {dots.length > MAX_DOTS ? <span className="cal-more">+</span> : null}
              </span>
              {race.count ? <RaceFlag races={race} /> : null}
            </button>;
          })}
          {row.map(s => <div key={s.phase.id} className="cal-mband" data-cal-phase={s.phase.id} style={{ gridColumn: `${s.from + 1} / ${s.to + 2}`, ["--cal-phase" as string]: phaseColor(s.phase) }}>
            {s.showName ? <button type="button" className="cal-mphase" aria-label={`แก้ไขช่วงฝึก ${s.phase.name}`} disabled={offline} title={reason}
              onClick={() => setEditing({ type: "phase", item: s.phase, date: s.phase.startDate })}><span>{s.phase.name}</span></button> : null}
          </div>)}
        </div>)}
      </div>
      <p className="cal-legend" aria-hidden="true"><i className="cal-key" data-done /> ทำแล้ว <i className="cal-key" /> ยังเป็นแผน</p>
      <p className="cal-month-sum">{ready ? (monthItems.length ? `ทำแล้ว ${monthItems.filter(isDone).length} จาก ${monthItems.length} รายการ` : "เดือนนี้ยังไม่มีแผน") : "\u00a0"}</p>
      {ready ? <WeeklyPlanChart weeks={plan.weeks} /> : null}
    </section> : <section key="week" className="cal-fade" aria-label="สัปดาห์">
      <WeekStrip ref={strip} start={start} selected={selected} today={today} info={infoOf} races={racesOf} onSelect={goDay} onPage={delta => goDay(addDays(selected, 7 * delta))} />
      <div className="cal-summary" aria-live="polite">
        <p className="cal-sum-line">
          <span className="cal-sum-km">{week
            ? <><b className="cal-km">{weekKm(week.actualDistanceMeters)}</b>{week.plannedDistanceMeters > 0 ? <> / {weekKm(week.plannedDistanceMeters)}</> : null} กม.</>
            : "\u00a0"}</span>
          {phase ? <span className="cal-phase" style={{ ["--cal-phase" as string]: phaseColor(phase) }}><span className="cal-phase-dot" aria-hidden="true" />ช่วง{phase.name}</span> : null}
        </p>
        <div className="cal-bar" role="progressbar" aria-label="ระยะที่วิ่งเทียบกับแผน" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={week && week.plannedDistanceMeters > 0 ? Math.min(100, Math.round(week.actualDistanceMeters / week.plannedDistanceMeters * 100)) : 0}>
          <i style={{ width: `${week && week.plannedDistanceMeters > 0 ? Math.min(100, week.actualDistanceMeters / week.plannedDistanceMeters * 100) : 0}%` }} />
        </div>
      </div>

      <section className="cal-day" aria-busy={!ready}>
        <div className="cal-head">
          <h2>{longDate(selected)}</h2>
          {selected === today ? <span className="cal-head-note">วันนี้</span> : null}
        </div>
        {!ready ? <div className="cal-rows-wait">{error ? null : <p className="cal-soft">กำลังโหลดตารางซ้อม…</p>}</div> : <div key={selected} className="cal-list">
          <p className="cal-daysub">{total === 0 ? "ยังไม่มีรายการ" : `${total} รายการ${countable.length ? ` · ทำแล้ว ${countable.filter(m => m.done).length}/${countable.length}` : ""}`}</p>
          {total === 0 ? <p className="cal-empty">{selected === today ? "วันนี้ยังว่าง" : selected < today ? "วันนี้ไม่มีบันทึก" : "ยังไม่ได้วางแผนวันนี้"} · จะพักเต็มวันหรือเพิ่มการซ้อมเองก็ได้</p> : <ul className="cal-rows">
            {info.workouts.map(w => <WorkoutRow key={w.id} workout={w} hrZones={plan.hrZones} offline={offline} reason={reason}
              onOpen={() => setEditing({ type: "workout", item: w, date: w.date })} onToggleDone={() => void toggleCompleted(w)} toggling={toggling === w.id} />)}
            {info.runs.map(r => <RunRow key={r.id} run={r} />)}
          </ul>}
          <button type="button" className="cal-text-btn cal-add" disabled={offline} title={reason} onClick={add}>เพิ่มรายการ</button>
        </div>}
      </section>
      <DayEvents key={selected} events={eventsOn(selected)} />
      {racesFailed ? <p className="race-note">โหลดงานวิ่งไม่สำเร็จ <button type="button" className="cal-text-btn" onClick={() => setRacesVersion((v) => v + 1)}>ลองใหม่</button></p> : null}
    </section>}

    {adding ? <Sheet title="เพิ่ม" onClose={() => setAdding(false)} testId="cal-add-sheet">
      <ul className="cal-actions">
        <li><button type="button" onClick={() => { setAdding(false); setEditing({ type: "workout", item: null, date: selected }); }}>เพิ่มรายการซ้อม</button></li>
        <li><button type="button" onClick={() => { setAdding(false); setEditing({ type: "phase", item: null, date: selected }); }}>เพิ่มช่วงฝึก</button></li>
        <li><button type="button" onClick={() => { setAdding(false); setAddingRace(true); }}>เพิ่มงานวิ่ง</button></li>
        <li><button type="button" onClick={() => { setAdding(false); setManagingTypes(true); }}>จัดการประเภท</button></li>
      </ul>
    </Sheet> : null}
    {addingRace ? <EventSheet event={null} preset={{ firstDate: selected, lastDate: selected }} onClose={() => setAddingRace(false)}
      onSaved={(event) => { setAddingRace(false); setRacesVersion((v) => v + 1); if (event) goDay(event.firstDate, "week"); }} /> : null}
    {editing ? <PlanSheet editing={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} onDelete={() => setDeleting(editing)} /> : null}
    {managingTypes ? <RunTypesSheet onClose={() => setManagingTypes(false)} onChanged={() => void load()} /> : null}
    {deleting ? <ConfirmDeleteDialog title={deleting.type === "workout" ? "ลบรายการซ้อมนี้?" : "ลบช่วงฝึกนี้?"} description={deleting.type === "workout" ? (deleting.item as PlannedWorkout).title : (deleting.item as TrainingPhase).name} confirmLabel="ลบรายการ" busy={busy} onConfirm={confirmDelete} onCancel={() => setDeleting(null)} />
      : null}
  </div>;
}
