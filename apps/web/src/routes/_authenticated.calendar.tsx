import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { PlanSheet, type PlanEditing } from "../components/plan-sheet";
import { RunTypesSheet } from "../components/run-types-sheet";
import { WeeklyPlanChart } from "../components/weekly-plan-chart";
import { EmptyCard, RunCard, WorkoutCard } from "../components/workout-card";
import { ApiError } from "../lib/api";
import { WEEKDAYS, addDays, dayInfo, dayLabel, isDay, isDone, longDate, monthGrid, monthOf, monthTitle, phaseSegments, shiftMonth, todayIso, weekDays, weekStart, weekTitle, type DayInfo } from "../lib/calendar-model";
import { dragAxis, swipeStep } from "../lib/calendar-swipe";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { deletePhase, deleteWorkout, getPlan, saveWorkout, type PlanRange, type PlannedWorkout, type TrainingPhase, type WorkoutKind } from "../lib/plan-api";
import "../calendar.css";

const PHASE_COLORS = ["var(--color-zone-blue)", "var(--color-zone-green)", "var(--color-zone-orange)", "var(--color-zone-purple)"];
const MAX_MARKS = 3;
const SLIDE_MS = 280;
const SPRING_MS = 200;
const FADE_MS = 150;

const FALLBACK = { "--ease-out": "cubic-bezier(0.16, 1, 0.3, 1)", "--ease-in": "cubic-bezier(0.7, 0, 0.84, 0)", "--dur-short": "220ms", "--dur-medium": "300ms" } as const;
type Token = keyof typeof FALLBACK;
const tokenCache = new Map<Token, string>();
/** Motion tokens from tokens.css, read once; WAAPI cannot take `var()` in easing or duration. */
const token = (name: Token) => {
  let value = tokenCache.get(name);
  if (value === undefined) { value = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || FALLBACK[name]; tokenCache.set(name, value); }
  return value;
};
const tokenMs = (name: "--dur-short" | "--dur-medium") => parseFloat(token(name));
/** Stable per Training Phase, so the week strip and the month grid (which load different ranges) colour it alike. */
const phaseTone = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % PHASE_COLORS.length;

// Day changes animate through WAAPI (transform/opacity only) so a new tap can cancel the one in flight.
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const animate = (el: Element | null | undefined, keyframes: Keyframe[], options: KeyframeAnimationOptions) => el?.animate(keyframes, { easing: token("--ease-out"), ...options }) ?? null;
interface Leaving { id: number; dir: 1 | -1; from: number; node: ReactNode }
/** A month <-> week change in flight: `rect` is the tapped month row (into the week) or the week strip (back to the month); `month` is the grid shown while it runs. */
interface Flip { target: "week" | "month"; dir: "in" | "out"; rect: DOMRect; height: number; month: string }

/** Selected day and view live in the URL so back and refresh keep the place. Without a date the page opens on today; the month view shows the month of that date. */
interface CalendarSearch { date?: string; view?: "month" }
function validateSearch(search: Record<string, unknown>): CalendarSearch {
  return { date: isDay(search.date) ? search.date : undefined, view: search.view === "month" ? "month" : undefined };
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
  const search = Route.useSearch();
  const selected = search.date ?? today;
  const view = search.view ?? "week";
  const navigate = Route.useNavigate();
  const start = weekStart(selected);
  const days = weekDays(selected);
  const [plan, setPlan] = useState<(PlanRange & { from: string; to: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlanEditing | null>(null);
  const [deleting, setDeleting] = useState<PlanEditing | null>(null);
  const [managingTypes, setManagingTypes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const [stripDir, setStripDir] = useState<-1 | 0 | 1>(0);
  const [monthDir, setMonthDir] = useState<-1 | 0 | 1>(0);
  const [trans, setTrans] = useState<Flip | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const monthLayer = useRef<HTMLElement>(null);
  const weekLayer = useRef<HTMLDivElement>(null);
  const stripEl = useRef<HTMLDivElement>(null);
  const flip = useRef<Flip | null>(null);
  const flipToken = useRef(0);
  const flipAnims = useRef<(Animation | null)[]>([]);
  const mdrag = useRef<{ x: number; y: number; id: number; lock: "x" | "y" | null } | null>(null);
  const trackEl = useRef<HTMLDivElement>(null);
  const currentEl = useRef<HTMLDivElement>(null);
  const fromX = useRef(0);
  const heightNow = useRef<number | null>(null);
  const lastPanel = useRef<{ day: string; node: ReactNode; height: number } | null>(null);
  const slideId = useRef(0);
  const anims = useRef<(Animation | null)[]>([]);
  const drag = useRef<{ x: number; y: number; id: number; lock: "x" | "y" | null } | null>(null);
  const { offline, reason } = useOffline();
  const [menu, setMenu] = useState(false);
  const menuEl = useRef<HTMLDivElement>(null);
  const plusEl = useRef<HTMLButtonElement>(null);
  // The + menu closes on Escape or a press anywhere outside it.
  useEffect(() => {
    if (!menu) return;
    const away = (event: globalThis.PointerEvent) => { const t = event.target as Node; if (!menuEl.current?.contains(t) && !plusEl.current?.contains(t)) setMenu(false); };
    const esc = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") { setMenu(false); plusEl.current?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [menu]);
  // Focus goes back to + first, so the sheet's own focus return lands on a button that still exists.
  const openFromMenu = (next: PlanEditing) => { setMenu(false); plusEl.current?.focus(); setEditing(next); };

  // Month <-> week morph: while it runs both layers are on screen. `pending` covers the render between the tap and the effect that starts it.
  const pending = flip.current?.target === view ? flip.current : null;
  const morph = trans ?? pending;
  const shownMonth = morph?.month ?? monthOf(selected);
  const grid = useMemo(() => monthGrid(shownMonth), [shownMonth]);
  const showMonth = view === "month" || morph !== null;
  const showWeek = view === "week" || morph !== null;
  const [from, to] = view === "month" ? [grid[0], grid[grid.length - 1]] : [days[0], days[6]];
  const planRef = useRef(plan);
  planRef.current = plan;
  const rangeRef = useRef({ from, to });
  rangeRef.current = { from, to };
  const covered = (p: typeof plan) => p !== null && p.from <= from && to <= p.to;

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
  // A month's answer already holds every week in it, so opening one of its weeks needs no new request.
  useEffect(() => {
    let current = true;
    if (!covered(planRef.current)) void load(() => current);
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
    setToggling(w.id);
    try {
      await saveWorkout({ date: w.date, kind: w.kind, slot: w.slot, title: w.title, purpose: w.purpose, runTypeId: w.runTypeId, targetDurationSeconds: w.targetDurationSeconds, targetDistanceMeters: w.targetDistanceMeters, intensity: w.intensity, notes: w.notes, completedManually: !w.completedManually }, w.id);
      await load();
    } catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    finally { setToggling(null); }
  }

  // Dates in the URL: the default (today) stays out of it.
  // Before the day changes, note where the card sits (drag or mid-slide) and how tall the track is: the slide starts from there.
  const go = (day: string) => {
    if (day === selected) return;
    const cur = currentEl.current;
    fromX.current = cur && trackEl.current ? cur.getBoundingClientRect().left - trackEl.current.getBoundingClientRect().left : 0;
    heightNow.current = trackEl.current?.offsetHeight ?? null;
    if (weekStart(day) !== start) setStripDir(day > selected ? 1 : -1);
    void navigate({ search: { date: day === today ? undefined : day } });
  };
  const onStripKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    go(addDays(selected, step));
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-cal-day][aria-pressed='true']")?.focus());
  };

  // ---- month <-> week: the tapped row slides to the strip's place (and back) while everything else fades; reduced motion crossfades ----
  const toDate = (day: string) => (day === today ? undefined : day);
  const stageHeight = () => stage.current?.offsetHeight ?? 0;
  function enterWeek(day: string, row: Element | null) {
    if (!row) return;
    flip.current = { target: "week", dir: "in", rect: row.getBoundingClientRect(), height: stageHeight(), month: shownMonth };
    setStripDir(0);
    void navigate({ search: { date: toDate(day) } });
  }
  function openMonth() {
    if (!stripEl.current) return;
    flip.current = { target: "month", dir: "out", rect: stripEl.current.getBoundingClientRect(), height: stageHeight(), month: monthOf(selected) };
    anims.current.forEach(a => a?.cancel());
    setLeaving(null);
    setMonthDir(0);
    void navigate({ search: { date: toDate(selected), view: "month" } });
  }
  const selectedRow = () => monthLayer.current?.querySelector("[data-cal-mrow][data-tapped]") ?? null;
  const goMonth = (day: string, dir: -1 | 0 | 1, replace = false) => {
    setMonthDir(dir);
    void navigate({ search: { date: toDate(day), view: "month" }, replace });
  };
  const stepMonth = (delta: -1 | 1) => {
    const next = shiftMonth(monthOf(selected), delta);
    goMonth(monthOf(today) === next ? today : `${next}-01`, delta);
  };
  const monthToday = () => goMonth(today, monthOf(today) === monthOf(selected) ? 0 : today > selected ? 1 : -1);
  const onGridKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const day = addDays(selected, step);
    goMonth(day, monthOf(day) === monthOf(selected) ? 0 : step > 0 ? 1 : -1, true);
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-cal-mday][data-selected]")?.focus());
  };

  useLayoutEffect(() => {
    const f = flip.current;
    flip.current = null;
    flipAnims.current.forEach(a => a?.cancel());
    const id = ++flipToken.current;
    const st = stage.current;
    // A view change with no morph of its own (browser Back/Forward) must not inherit the fill-forwards state of one still running.
    if (!f || f.target !== view) {
      flipAnims.current = [];
      if (st) st.style.minHeight = "";
      setTrans(null);
      return;
    }
    if (st) st.style.minHeight = `${f.height}px`;
    const [incoming, outgoing] = f.target === "week" ? [weekLayer.current, monthLayer.current] : [monthLayer.current, weekLayer.current];
    const rows = [...(monthLayer.current?.querySelectorAll<HTMLElement>("[data-cal-mrow]") ?? [])];
    const tapped = rows.findIndex(r => r.dataset.tapped !== undefined);
    const strip = stripEl.current;
    const chrome = monthLayer.current?.querySelectorAll(".cal-mweekdays, .cal-mrest") ?? [];
    const dayBody = weekLayer.current?.querySelector(".cal-day");
    const medium = tokenMs("--dur-medium");
    const short = tokenMs("--dur-short");
    const late = { duration: short, delay: medium - short, fill: "backwards" } as const; // enters after the movers; ends with them
    const exit = { easing: token("--ease-in"), fill: "forwards" } as const;
    const list: (Animation | null)[] = [];
    if (reducedMotion()) {
      list.push(animate(incoming, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS }), animate(outgoing, [{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: "forwards" }));
    } else if (f.dir === "in") {
      const dy = strip ? f.rect.top - strip.getBoundingClientRect().top : 0;
      list.push(animate(strip, [{ transform: `translateY(${dy}px)`, opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: "none", opacity: 1 }], { duration: medium }));
      list.push(animate(dayBody, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], late));
      rows.forEach((r, i) => list.push(i === tapped
        ? animate(r, [{ transform: "none", opacity: 1 }, { transform: `translateY(${-dy}px)`, opacity: 0 }], { duration: medium, ...exit })
        : animate(r, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateY(${i < tapped ? -10 : 10}px)` }], { duration: short, ...exit })));
      chrome.forEach(el => list.push(animate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: short, ...exit })));
    } else {
      const dy = rows[tapped] ? f.rect.top - rows[tapped].getBoundingClientRect().top : 0;
      rows.forEach((r, i) => list.push(i === tapped
        ? animate(r, [{ transform: `translateY(${dy}px)`, opacity: 0 }, { opacity: 1, offset: 0.6 }, { transform: "none", opacity: 1 }], { duration: medium })
        : animate(r, [{ opacity: 0, transform: `translateY(${i < tapped ? -10 : 10}px)` }, { opacity: 1, transform: "none" }], late)));
      chrome.forEach(el => list.push(animate(el, [{ opacity: 0 }, { opacity: 1 }], late)));
      list.push(animate(strip, [{ transform: "none", opacity: 1 }, { transform: `translateY(${-dy}px)`, opacity: 0 }], { duration: medium, ...exit }));
      list.push(animate(dayBody, [{ opacity: 1 }, { opacity: 0 }], { duration: short, ...exit }));
    }
    flipAnims.current = list;
    setTrans(f);
    void Promise.allSettled(list.flatMap(a => (a ? [a.finished] : []))).then(() => {
      if (flipToken.current !== id) return;
      if (st) st.style.minHeight = "";
      setTrans(null);
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-cal-day][aria-pressed='true'], [data-cal-mday][data-selected]")?.focus({ preventScroll: true }));
    });
  }, [view]);

  // ---- month swipe: a sideways flick changes the month; vertical movement stays page scroll (touch-action: pan-y) ----
  const onMonthDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    mdrag.current = { x: event.clientX, y: event.clientY, id: event.pointerId, lock: null };
  };
  const onMonthMove = (event: PointerEvent) => {
    const d = mdrag.current;
    if (!d || d.id !== event.pointerId || d.lock !== null) return;
    d.lock = dragAxis(event.clientX - d.x, event.clientY - d.y);
    if (d.lock === "x") event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onMonthUp = (event: PointerEvent) => {
    const d = mdrag.current;
    mdrag.current = null;
    if (!d || d.id !== event.pointerId || d.lock !== "x") return;
    const step = swipeStep(event.clientX - d.x, event.currentTarget.getBoundingClientRect().width);
    if (step !== 0) stepMonth(step);
  };

  // Until this week's answer arrives the strip and card stay blank instead of showing a false empty day.
  const ready = plan !== null && plan.from <= from && to <= plan.to;
  const infoOf = (day: string): DayInfo => dayInfo(
    ready ? plan.workouts.filter(w => w.date === day) : [],
    ready ? plan.runs.filter(r => r.localDate === day && r.matchedWorkoutId === null) : [],
  );
  const phaseOf = (day: string): TrainingPhase | undefined => ready ? plan.phases.find(p => p.startDate <= day && day <= p.endDate) : undefined;
  const phaseColor = (phase: TrainingPhase | undefined) => phase ? PHASE_COLORS[phaseTone(phase.id)] : undefined;
  const week = ready ? plan.weeks.find(w => w.weekStart === start) : undefined;

  const info = infoOf(selected);
  const phase = phaseOf(selected);
  const total = info.workouts.length + info.runs.length;
  const countable = info.marks.filter(m => m.kind !== "Rest");
  const add = () => setEditing({ type: "workout", item: null, date: selected });
  const emptyTitle = selected === today ? "วันนี้ยังว่าง" : selected < today ? "วันนี้ไม่มีบันทึก" : "ยังไม่ได้วางแผนวันนี้";
  const panel = <>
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
          onEdit={() => setEditing({ type: "workout", item: w, date: w.date })} onToggleDone={() => void toggleCompleted(w)} toggling={toggling === w.id} />)}
        {info.runs.map(r => <RunCard key={r.id} run={r} />)}
        <button type="button" className="secondary cal-add" disabled={offline} title={reason} onClick={add}>เพิ่มรายการ</button>
      </>}
    </div>}
  </>;

  // ---- day change: the card slides in chronological direction; the track is pinned to its height until the slide ends ----
  useLayoutEffect(() => {
    const prev = lastPanel.current;
    const track = trackEl.current;
    lastPanel.current = { day: selected, node: panel, height: track?.offsetHeight ?? 0 };
    if (!prev || prev.day === selected || !track || morph) return;
    // Mid-slide the track is already pinned; keep it rather than measuring the in-between state.
    anims.current.forEach(a => a?.cancel());
    if (!track.style.height) track.style.height = `${heightNow.current ?? prev.height}px`;
    heightNow.current = null;
    const id = ++slideId.current;
    const from = fromX.current;
    fromX.current = 0;
    setLeaving({ id, dir: selected > prev.day ? 1 : -1, from, node: prev.node });
  });
  useLayoutEffect(() => {
    if (!leaving) return;
    const track = trackEl.current;
    const cur = currentEl.current;
    const out = track?.querySelector<HTMLElement>("[data-cal-leaving]");
    const width = track?.offsetWidth ?? 0;
    const list = reducedMotion()
      ? [animate(cur, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS }), animate(out, [{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: "forwards" })]
      : [animate(cur, [{ transform: `translateX(${leaving.dir * width}px)` }, { transform: "none" }], { duration: SLIDE_MS }),
        animate(out, [{ transform: `translateX(${leaving.from}px)` }, { transform: `translateX(${-leaving.dir * width}px)` }], { duration: SLIDE_MS, fill: "forwards" })];
    anims.current = list;
    void Promise.allSettled(list.flatMap(a => (a ? [a.finished] : []))).then(() => {
      if (slideId.current !== leaving.id) return;
      if (track) track.style.height = "";
      setLeaving(null);
    });
  }, [leaving]);

  // ---- swipe: the card follows the finger, a short drag springs back; vertical movement is left to page scroll (touch-action: pan-y) ----
  const onDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId, lock: null };
  };
  const onMove = (event: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const dx = event.clientX - d.x;
    if (d.lock === null) {
      d.lock = dragAxis(dx, event.clientY - d.y);
      if (d.lock === "x") {
        event.currentTarget.setPointerCapture(event.pointerId);
        anims.current.forEach(a => a?.cancel());
      }
    }
    if (d.lock === "x" && !reducedMotion() && currentEl.current) currentEl.current.style.transform = `translateX(${dx}px)`;
  };
  const onUp = (event: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== event.pointerId || d.lock !== "x") return;
    const dx = event.clientX - d.x;
    const step = swipeStep(dx, trackEl.current?.offsetWidth ?? 0);
    const cur = currentEl.current;
    if (step !== 0) { go(addDays(selected, step)); return; }
    if (cur) {
      cur.style.transform = "";
      if (!reducedMotion()) anims.current = [animate(cur, [{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: SPRING_MS })];
    }
  };
  const onCancel = () => {
    drag.current = null;
    if (currentEl.current) currentEl.current.style.transform = "";
  };

  const monthItems = ready ? plan.workouts.filter(w => monthOf(w.date) === shownMonth && w.kind !== "Rest") : [];
  const segments = phaseSegments(grid, ready ? plan.phases : []);
  const tappedRow = Math.max(0, Math.floor(grid.indexOf(selected) / 7));
  const monthView = view === "month";

  const summary = monthView
    ? (ready ? (monthItems.length ? `ทำแล้ว ${monthItems.filter(isDone).length} จาก ${monthItems.length} รายการ` : "เดือนนี้ยังไม่มีแผน") : null)
    : (ready && week ? (week.plannedDistanceMeters > 0
      ? `วิ่งไป ${(week.actualDistanceMeters / 1000).toFixed(1)} จาก ${(week.plannedDistanceMeters / 1000).toFixed(1)} กม.`
      : `วิ่งไป ${(week.actualDistanceMeters / 1000).toFixed(1)} กม.`) : null);

  const heading = monthView ? monthTitle(shownMonth) : weekTitle(start);
  return <div className="page-stack calendar-page cal-root">
    <LargeTitle title={heading} subtitle={<span className="cal-summary">{summary ?? "\u00a0"}</span>} />
    <NavBar
      title={heading}
      actions={<>
        {monthView
          ? <button type="button" className="quiet cal-btn cal-viewlink" onClick={() => enterWeek(selected, selectedRow())}>ดูทีละสัปดาห์</button>
          : <button type="button" className="quiet cal-btn cal-viewlink" onClick={openMonth}>ดูทั้งเดือน</button>}
        <div className="cal-plus-wrap">
          <button ref={plusEl} type="button" className="secondary cal-plus" aria-label="เพิ่ม" aria-expanded={menu} aria-controls="cal-add-menu" disabled={offline} title={reason} onClick={() => setMenu(open => !open)}>+</button>
          {menu ? <div ref={menuEl} id="cal-add-menu" className="cal-menu">
            <button type="button" className="quiet cal-btn" onClick={() => openFromMenu({ type: "workout", item: null, date: selected })}>เพิ่มรายการซ้อม</button>
            <button type="button" className="quiet cal-btn" onClick={() => openFromMenu({ type: "phase", item: null, date: selected })}>เพิ่มช่วงฝึก</button>
            <button type="button" className="quiet cal-btn" onClick={() => { setMenu(false); plusEl.current?.focus(); setManagingTypes(true); }}>จัดการประเภท</button>
          </div> : null}
        </div>
      </>}
    />
    <div className="cal-pager" role="group" aria-label="เลื่อนช่วงเวลา">
      <button type="button" className="secondary cal-step" aria-label={monthView ? "เดือนก่อนหน้า" : "สัปดาห์ก่อนหน้า"} onClick={() => (monthView ? stepMonth(-1) : go(addDays(selected, -7)))}>‹</button>
      <button type="button" className="secondary cal-today" onClick={() => (monthView ? monthToday() : go(today))}>วันนี้</button>
      <button type="button" className="secondary cal-step" aria-label={monthView ? "เดือนถัดไป" : "สัปดาห์ถัดไป"} onClick={() => (monthView ? stepMonth(1) : go(addDays(selected, 7)))}>›</button>
    </div>
    {error ? <p className="error" role="alert">{error}</p> : null}

    <div ref={stage} className="cal-stage">
      {showMonth ? <section ref={monthLayer} className="cal-layer" data-leaving={!monthView || undefined} aria-label={`ปฏิทิน ${monthTitle(shownMonth)}`}
        aria-hidden={!monthView || undefined} inert={!monthView}>
        <div className="card cal-mcard">
          <div className="cal-mweekdays" aria-hidden="true">{WEEKDAYS.map(d => <span key={d}>{d}</span>)}</div>
          <div key={shownMonth} className="cal-mgrid" data-dir={monthDir || undefined} onKeyDown={onGridKey}
            onPointerDown={onMonthDown} onPointerMove={onMonthMove} onPointerUp={onMonthUp} onPointerCancel={() => { mdrag.current = null; }}>
            {segments.map((row, w) => <div key={grid[w * 7]} className="cal-mrow" data-cal-mrow data-tapped={w === tappedRow || undefined}>
              {grid.slice(w * 7, w * 7 + 7).map((day, c) => {
                const d = infoOf(day);
                const isSel = day === selected;
                const shown = d.marks.slice(0, MAX_MARKS);
                return <button key={day} type="button" className="quiet cal-btn cal-mcell" style={{ gridColumn: c + 1 }} data-cal-mday
                  data-selected={isSel || undefined} data-today={day === today || undefined} data-outside={monthOf(day) !== shownMonth || undefined}
                  aria-pressed={isSel} aria-current={day === today ? "date" : undefined} aria-label={dayLabel(day, d, today, isSel)} tabIndex={isSel ? 0 : -1}
                  onClick={event => enterWeek(day, event.currentTarget.closest("[data-cal-mrow]"))}>
                  <span className="cal-daynum" aria-hidden="true">{Number(day.slice(8))}</span>
                  <span className="cal-marks" aria-hidden="true">
                    {shown.map(m => <Marker key={m.key} kind={m.kind} done={m.done} />)}
                    {d.marks.length > MAX_MARKS ? <span className="cal-more">+{d.marks.length - MAX_MARKS}</span> : null}
                  </span>
                </button>;
              })}
              {/* Phase bands: the seam for opening a phase's edit sheet from its name. */}
              {row.map(s => <div key={s.phase.id} className="cal-mband" data-cal-phase={s.phase.id} style={{ gridColumn: `${s.from + 1} / ${s.to + 2}`, ["--cal-phase" as string]: phaseColor(s.phase) }}>
                {s.showName ? <button type="button" className="quiet cal-btn cal-mphase" aria-label={`แก้ไขช่วงฝึก ${s.phase.name}`} disabled={offline} title={reason}
                  onClick={() => setEditing({ type: "phase", item: s.phase, date: s.phase.startDate })}><span>{s.phase.name}</span></button> : null}
              </div>)}
            </div>)}
          </div>
        </div>
        <div className="cal-mrest">
          <p className="cal-legend" aria-hidden="true">
            <span><Marker kind="Run" done /> วิ่ง</span><span><Marker kind="Strength" done /> เวท</span><span><Marker kind="Rest" done /> พัก</span>
            <span className="cal-legend-note"><Marker kind="Run" done /> ทำแล้ว <Marker kind="Run" done={false} /> ยังเป็นแผน</span>
          </p>
          {ready ? <WeeklyPlanChart weeks={plan.weeks} /> : null}
        </div>
      </section> : null}

      {showWeek ? <div ref={weekLayer} className="cal-layer" data-leaving={monthView || undefined} aria-hidden={monthView || undefined} inert={monthView}>
    <div ref={stripEl} className="cal-strip card" role="group" aria-label="สัปดาห์นี้" onKeyDown={onStripKey}>
      <span className="cal-pill" style={{ ["--i" as string]: Math.max(0, days.indexOf(selected)) }} aria-hidden="true" />
      <div key={start} className="cal-strip-days" data-dir={stripDir || undefined}>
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
      <div ref={trackEl} className="cal-track" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}>
        {leaving ? <div key={`out-${leaving.id}`} className="cal-panel cal-panel-leaving" data-cal-leaving aria-hidden="true" inert>{leaving.node}</div> : null}
        <div key={selected} ref={currentEl} className="cal-panel" data-cal-current>{panel}</div>
      </div>
    </div>
      </div> : null}
    </div>

    {editing ? <PlanSheet editing={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} onDelete={() => setDeleting(editing)} /> : null}
    {managingTypes ? <RunTypesSheet onClose={() => setManagingTypes(false)} onChanged={() => void load()} /> : null}
    {deleting ? <ConfirmDeleteDialog title={deleting.type === "workout" ? "ลบรายการซ้อมนี้?" : "ลบช่วงฝึกนี้?"} description={deleting.type === "workout" ? (deleting.item as PlannedWorkout).title : (deleting.item as TrainingPhase).name} confirmLabel="ลบรายการ" busy={busy} onConfirm={confirmDelete} onCancel={() => setDeleting(null)} />
      : null}
  </div>;
}
