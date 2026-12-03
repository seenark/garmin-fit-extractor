// The "Card" look for one day's training: emblem beside the title, sections ทำไม / ทำยังไง / ผล split by hairlines.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { GENERIC_FEEL, KIND_LABEL, isDone, km, minutes, noteSteps, pace, parseIntensity } from "../lib/calendar-model";
import { AUTHOR_LABEL, type PlanHrZones, type PlanRun, type PlannedWorkout } from "../lib/plan-api";
import { WorkoutEmblem, type EmblemKind } from "./workout-emblem";

const ZONE_COLORS = ["var(--color-zone-gray)", "var(--color-zone-blue)", "var(--color-zone-green)", "var(--color-zone-orange)", "var(--color-zone-red)"];
const REST_WHY = "การพักก็คือการซ้อม";
const STRENGTH_FEEL = "กล้ามเนื้อล้าได้ แต่ท่าต้องเป๊ะ หยุดทันทีถ้าเจ็บแปลบ";

const CheckIcon = ({ size = 12 }: { size?: number }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
);

function Frame({ kind, done, label, title, ariaLabel, ai, children }: { kind: EmblemKind; done?: boolean; label: string; title: string; ariaLabel: string; ai?: boolean; children: ReactNode }) {
  return <article className="card cal-card" data-kind={kind} data-done={done || undefined} aria-label={ai ? `${ariaLabel} สร้างโดย ${AUTHOR_LABEL.AI}` : ariaLabel}>
    <header className="cal-card-head">
      <span className="cal-card-emblem" aria-hidden="true"><WorkoutEmblem kind={kind} /></span>
      <div className="cal-card-titles">
        <p className="cal-label">{label}</p>
        <h3 className="cal-card-title">{title}</h3>
      </div>
      {ai || done ? <span className="cal-badges">
        {ai ? <span className="cal-ai-badge" data-testid="ai-badge">{AUTHOR_LABEL.AI}</span> : null}
        {done ? <span className="cal-done-badge"><CheckIcon /> ทำแล้ว</span> : null}
      </span> : null}
    </header>
    {children}
  </article>;
}

const Section = ({ label, children }: { label: string; children: ReactNode }) => <section className="cal-sec">
  <h4 className="cal-label">{label}</h4>
  {children}
</section>;

function Compare({ plan, distance, seconds }: { plan: string; distance: number | null; seconds: number | null }) {
  return <div className="cal-compare">
    <div><span>แผน</span><b>{plan}</b></div>
    <div data-actual><span>วิ่งจริง</span><b>{distance !== null ? km(distance) : "—"}{seconds !== null ? ` · ${minutes(seconds)}` : ""}</b>
      {distance && seconds ? <small>เพซเฉลี่ย {pace(distance, seconds)}</small> : null}</div>
  </div>;
}

interface WorkoutCardProps {
  workout: PlannedWorkout;
  today: string;
  hrZones: PlanHrZones;
  /** Editing entry points are disabled while offline; `reason` is the tooltip. */
  offline: boolean;
  reason: string | undefined;
  onEdit: () => void;
  onToggleDone: () => void;
  toggling?: boolean;
}

export function WorkoutCard({ workout: w, today, hrZones, offline, reason, onEdit, onToggleDone, toggling = false }: WorkoutCardProps) {
  const done = isDone(w);
  const intensity = w.kind === "Run" ? parseIntensity(w.intensity, hrZones) : null;
  const steps = noteSteps(w.notes);
  const purpose = w.purpose?.trim() || null;
  const slot = w.slot ? ` · ${w.slot}` : "";
  const edit = <div className="cal-actions">
    {w.kind === "Strength" ? <button type="button" className="quiet cal-btn cal-toggle" aria-pressed={done} disabled={offline || toggling} aria-busy={toggling} title={reason} onClick={onToggleDone}>
      {done ? <CheckIcon size={14} /> : null} ทำเสร็จแล้ว
    </button> : null}
    <button type="button" className="quiet cal-btn cal-edit" aria-label={`แก้ไข ${w.title}`} disabled={offline} title={reason} onClick={onEdit}>แก้ไข</button>
  </div>;

  if (w.kind === "Rest") {
    return <Frame kind="Rest" ai={w.author === "AI"} label={`${KIND_LABEL.Rest}${slot}`} title={w.title} ariaLabel={`พัก ${w.title}`}>
      <Section label="ทำไม"><p className="cal-why">{purpose ?? REST_WHY}</p></Section>
      {steps.length > 0 ? <Section label="ทำยังไง"><Steps steps={steps} /></Section> : null}
      {edit}
    </Frame>;
  }

  const stats: { label: string; value: string }[] = [];
  if (w.targetDistanceMeters !== null) stats.push({ label: "ระยะ", value: km(w.targetDistanceMeters) });
  if (w.targetDurationSeconds !== null) stats.push({ label: "เวลา", value: minutes(w.targetDurationSeconds) });
  if (intensity) stats.push({ label: "ความหนัก", value: intensity.label });
  const a = w.matchedActivity;
  const ai = w.author === "AI";

  return <Frame kind={w.kind} done={done} ai={ai} label={`${KIND_LABEL[w.kind]}${slot}`} title={w.title} ariaLabel={`${KIND_LABEL[w.kind]} ${w.title}${done ? " ทำแล้ว" : ""}`}>
    {purpose ? <Section label="ทำไม"><p className="cal-why">{purpose}</p></Section> : null}
    {stats.length > 0 || intensity || steps.length > 0 ? <Section label="ทำยังไง">
      {stats.length > 0 ? <dl className="cal-stats">{stats.map(s => <div key={s.label}><dt>{s.label}</dt><dd>{s.value}</dd></div>)}</dl> : null}
      {intensity ? <div className="cal-effort">
        {intensity.zones ? <>
          <div className="cal-meter" aria-hidden="true">
            {[1, 2, 3, 4, 5].map(z => <span key={z} data-on={z >= intensity.zones!.lo && z <= intensity.zones!.hi || undefined} style={{ ["--zc" as string]: ZONE_COLORS[z - 1] }}><em>Z{z}</em></span>)}
          </div>
          {intensity.bpm ? <p className="cal-hr"><span className="cal-hr-num">{intensity.bpm}</span> ครั้ง/นาที <span className="cal-soft">(หัวใจ)</span></p> : null}
        </> : null}
        <p className="cal-feel"><b>รู้สึกประมาณ</b> {intensity.feel}</p>
      </div> : null}
      {steps.length > 0 ? <Steps steps={steps} /> : null}
    </Section> : null}
    <Section label="ผล">
      {w.kind === "Run" && done && a ? <Compare plan={w.targetDistanceMeters !== null ? km(w.targetDistanceMeters) : w.targetDurationSeconds !== null ? minutes(w.targetDurationSeconds) : "ไม่ได้ตั้ง"} distance={a.distanceMeters} seconds={a.timerTimeSeconds} /> : null}
      {w.kind === "Run" && done && !a ? <p className="cal-ok"><CheckIcon size={14} /> ทำแล้ว</p> : null}
      {w.kind === "Run" && !done ? (w.date >= today
        ? <p className="cal-hint"><b>ความรู้สึกตอนวิ่ง</b> {intensity?.feel ?? GENERIC_FEEL}</p>
        : <p className="cal-soft">ยังไม่พบการวิ่งที่ตรงกับรายการนี้</p>) : null}
      {w.kind === "Strength" ? (done
        ? <p className="cal-ok"><CheckIcon size={14} /> ทำแล้ว{w.targetDurationSeconds !== null ? ` · ${minutes(w.targetDurationSeconds)}` : ""}</p>
        : <p className="cal-hint"><b>ความรู้สึกตอนเล่น</b> {STRENGTH_FEEL}</p>) : null}
    </Section>
    {edit}
  </Frame>;
}

function Steps({ steps }: { steps: string[] }) {
  return <ol className="cal-steps">{steps.map((s, i) => <li key={i}><span className="cal-step-n" aria-hidden="true">{i + 1}</span><span>{s}</span></li>)}</ol>;
}

/** A Run Activity nobody planned. */
export function RunCard({ run }: { run: PlanRun }) {
  return <Frame kind="Run" done label={`${KIND_LABEL.Run} · ไม่ได้อยู่ในแผน`} title="วิ่งนอกแผน" ariaLabel="วิ่งนอกแผน ทำแล้ว">
    <Section label="ผล"><Compare plan="ไม่ได้ตั้งไว้" distance={run.distanceMeters} seconds={run.timerTimeSeconds} /></Section>
    <div className="cal-actions"><Link className="cal-link" to="/extractions/$id" params={{ id: run.id }} search={{ offset: 0, order: "desc" }}>ดูรายละเอียดการวิ่ง</Link></div>
  </Frame>;
}

export function EmptyCard({ title, offline, reason, onAdd }: { title: string; offline: boolean; reason: string | undefined; onAdd: () => void }) {
  return <article className="card cal-card" data-kind="Empty" aria-label="วันที่ยังว่าง">
    <header className="cal-card-head">
      <span className="cal-card-emblem" aria-hidden="true"><WorkoutEmblem kind="Empty" /></span>
      <div className="cal-card-titles">
        <p className="cal-label">ยังไม่มีรายการซ้อม</p>
        <h3 className="cal-card-title">{title}</h3>
      </div>
    </header>
    <p className="cal-rest-note">จะพักเต็มวันหรือเพิ่มการซ้อมเองก็ได้ ไม่มีอะไรผิด</p>
    <div className="cal-actions" data-solo>
      <button type="button" className="secondary cal-add" disabled={offline} title={reason} onClick={onAdd}>เพิ่มรายการ</button>
    </div>
  </article>;
}
