// One Planned Workout, or one unplanned Run Activity, as a row in the selected day's list.
import { Link } from "@tanstack/react-router";
import { KIND_LABEL, isDone, km, minutes, pace, parseIntensity } from "../lib/calendar-model";
import type { PlanHrZones, PlanRun, PlannedWorkout } from "../lib/plan-api";
import { WorkoutKindEmblem } from "./emblem";

const REST_NOTE = "การพักก็คือการซ้อม";

const Check = () => (
  <svg className="cal-check" viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
);

const join = (parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(" · ");
const result = (distance: number | null, seconds: number | null) =>
  join([distance !== null && km(distance), seconds !== null && minutes(seconds), distance && seconds ? `เพซ ${pace(distance, seconds)}` : null]);

function Body({ workout: w, sub, done }: { workout: PlannedWorkout; sub: string; done: boolean }) {
  return <>
    <WorkoutKindEmblem source={{ workoutKind: w.kind, runType: w.runTypeName, title: w.title }} tint={w.runTypeColor} />
    <span className="cal-row-text">
      <span className="cal-row-title">{w.title}{w.author === "AI" ? <span className="cal-ai" data-testid="ai-badge">AI</span> : null}</span>
      <span className="cal-row-sub">{sub}</span>
    </span>
    {done ? <span className="cal-row-done"><Check /><span className="cal-sr">ทำแล้ว</span></span> : null}
  </>;
}

interface WorkoutRowProps {
  workout: PlannedWorkout;
  hrZones: PlanHrZones;
  /** The done tick is disabled while offline; `reason` is the tooltip. Opening the sheet to read is not. */
  offline: boolean;
  reason: string | undefined;
  onOpen: () => void;
  onToggleDone: () => void;
  toggling: boolean;
}

/** A run that is done opens its Run Activity; everything else opens the plan sheet. A Strength workout also has a tick to mark it done. */
export function WorkoutRow({ workout: w, hrZones, offline, reason, onOpen, onToggleDone, toggling }: WorkoutRowProps) {
  const done = isDone(w);
  const intensity = w.kind === "Run" ? parseIntensity(w.intensity, hrZones) : null;
  const a = w.matchedActivity;
  const planned = join([
    w.slot, w.kind === "Rest" ? null : KIND_LABEL[w.kind],
    w.targetDistanceMeters !== null && km(w.targetDistanceMeters), w.targetDurationSeconds !== null && minutes(w.targetDurationSeconds),
    intensity && (intensity.bpm ? `${intensity.label} (${intensity.bpm} ครั้ง/นาที)` : intensity.label),
  ]) || (w.kind === "Rest" ? REST_NOTE : KIND_LABEL[w.kind]);
  const sub = w.kind === "Run" && done && a ? join([w.slot, result(a.distanceMeters, a.timerTimeSeconds)]) : planned;
  const label = `${KIND_LABEL[w.kind]} ${w.title}${done ? " ทำแล้ว" : ""}${w.author === "AI" ? " สร้างโดย AI" : ""}`;

  return <li className="cal-row" data-testid="cal-row" data-kind={w.kind} data-done={done || undefined}>
    {w.kind === "Run" && w.matchedRunActivityId
      ? <Link className="cal-row-main" to="/extractions/$id" params={{ id: w.matchedRunActivityId }} search={{ order: "desc" }} aria-label={label}><Body workout={w} sub={sub} done /></Link>
      : <button type="button" className="cal-row-main" aria-label={label} onClick={onOpen}><Body workout={w} sub={sub} done={done && w.kind !== "Strength"} /></button>}
    {w.kind === "Strength"
      ? <button type="button" className="cal-tick" role="checkbox" aria-checked={done} aria-label={`ทำเสร็จแล้ว ${w.title}`} disabled={offline || toggling} aria-busy={toggling} title={reason} onClick={onToggleDone}><Check /></button>
      : null}
  </li>;
}

/** A Run Activity nobody planned. */
export function RunRow({ run }: { run: PlanRun }) {
  return <li className="cal-row" data-testid="cal-row" data-kind="Run" data-done>
    <Link className="cal-row-main" to="/extractions/$id" params={{ id: run.id }} search={{ order: "desc" }} aria-label="วิ่งนอกแผน ทำแล้ว">
      <WorkoutKindEmblem source={{ workoutKind: "Run" }} />
      <span className="cal-row-text">
        <span className="cal-row-title">วิ่งนอกแผน</span>
        <span className="cal-row-sub">{result(run.distanceMeters, run.timerTimeSeconds)}</span>
      </span>
      <span className="cal-row-done"><Check /><span className="cal-sr">ทำแล้ว</span></span>
    </Link>
  </li>;
}
