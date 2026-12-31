import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import "../dashboard.css";
import { todayIso } from "../lib/calendar-model";
import { useRememberedHeight } from "../lib/remembered-height";
import { datePlus, needsWarning, openGarminSheet, warningText, weekStart } from "../lib/garmin-api";
import { formatDate, formatDateTime, formatDuration, formatPaceTick } from "../lib/formatters";
import { getLtCurrent } from "../lib/lt-api";
import { getPlan, type PlanRange } from "../lib/plan-api";
import { listRuns } from "../lib/runs-api";
import { wrapShortcutYear } from "../lib/year-wrap/model";
import { listRunYears } from "../lib/year-wrap/years";
import type { RunPage, RunSummary } from "../lib/runs-types";
import { AI_GUIDE_ID } from "./ai-guide";
import { Chevron } from "./chevron";
import { WorkoutKindEmblem } from "./emblem";
import { RunIcon } from "./run-icon";
import { Landscape } from "./landscape";
import { LtSummary } from "./lt-dashboard-card";
import { getMyRaces, getNextRace } from "../lib/races/api";
import { splitEntries } from "../lib/races/cabinet";
import { raceToday } from "../lib/races/dates";
import type { MyRaces } from "../lib/races/types";
import { EntryRow } from "./races/cabinet-entry-row";
import { NextRaceCard } from "./races/next-race-card";
import { NavBar } from "./nav-bar";
import { LargeTitle } from "./large-title";
import { GarminSyncButton } from "./garmin-sync-button";
import { useAutoSync, useGarminConnection, useLatestSync } from "./garmin-sync";
import { PullToRefresh } from "./pull-to-refresh";

const MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const DAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const KIND_LABEL = { Run: "วิ่ง", Strength: "เสริมแรง", Rest: "พัก" } as const;
const RUN_ROWS = 3;

const km = (meters: number) => `${(meters / 1000).toFixed(2)} กม.`;
const kmShort = (meters: number) => `${Number((meters / 1000).toFixed(1))} กม.`;
const todayLabel = (now: Date) => `${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;
/** Days left in the Monday-start week, today included. */
const daysLeft = (now: Date) => 7 - ((now.getDay() + 6) % 7);

export type Load<T> = { state: "loading" } | { state: "error" } | { state: "ready"; data: T };

/** One request per section; a failed section says so without taking the others down. A reload keeps what is shown until the new answer arrives. */
function useLoad<T>(load: () => Promise<T>, reloads: number, deps: unknown[] = []): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: "loading" });
  useEffect(() => {
    let live = true;
    load().then((data) => live && setResult({ state: "ready", data }), () => live && setResult({ state: "error" }));
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, reloads]);
  return result;
}

/** A heading with an optional link at its end, a hairline above, then the section's rows. */
function Section({ id, title, more, children }: { id: string; title: string; more?: React.ReactNode; children: React.ReactNode }) {
  return <section className="dash-section" data-testid={`dash-${id}`} aria-labelledby={`dash-${id}-title`}>
    <header className="dash-head">
      <h2 id={`dash-${id}-title`}>{title}</h2>
      {more}
    </header>
    {children}
  </section>;
}

const Failed = ({ what }: { what: string }) => <p className="dash-note" role="alert">โหลด{what}ไม่สำเร็จ ลองรีเฟรชหน้านี้อีกครั้ง</p>;

/** This week's distance against the plan, over the paper-cut landscape (a moonlit night in the dark theme). Its height is fixed by the landscape, so loading never moves the page. */
function Hero({ plan, monday, now }: { plan: Load<PlanRange>; monday: string; now: Date }) {
  const week = plan.state === "ready" ? plan.data.weeks.find((w) => w.weekStart === monday) : undefined;
  const actual = week?.actualDistanceMeters ?? 0;
  const hasPlan = !!week && week.plannedRuns > 0;
  // Plans are often written as durations with no distance on most runs, so time is the like-for-like measure whenever the plan has any.
  const byTime = hasPlan && week.plannedDurationSeconds > 0;
  const planned = !hasPlan ? 0 : byTime ? week.plannedDurationSeconds : week.plannedDistanceMeters;
  const done = byTime ? week.actualTimerTimeSeconds : actual;
  const show = (value: number) => byTime ? formatDuration(value) : kmShort(value);
  const known = plan.state === "ready";
  return <div className="dash-hero" data-testid="dash-week">
    <Landscape />
    <div className="dash-hero-copy">
      <p className="eyebrow">สัปดาห์นี้</p>
      <p className="dash-hero-km dash-num" aria-label={known ? `ระยะที่วิ่งแล้ว ${km(actual)}` : "กำลังโหลด"}>{known ? (actual / 1000).toFixed(1) : "–"}<small>กม.</small></p>
      {plan.state === "error" ? <p className="dash-hero-line" role="alert">โหลดแผนซ้อมไม่สำเร็จ</p>
        : known && !planned ? <p className="dash-hero-line">สัปดาห์นี้ยังไม่มีแผนวิ่ง · <Link className="dash-hero-link" to="/calendar" search={{}}>วางแผนซ้อม</Link></p>
        : <p className="dash-hero-line">{!known ? " " : done > planned ? `จากแผน ${show(planned)} · เกินแผน ${show(done - planned)}` : `จากแผน ${show(planned)} · เหลือ ${daysLeft(now)} วัน`}</p>}
      {planned ? <div className="strip" role="progressbar" aria-label="ระยะสัปดาห์นี้เทียบกับแผน" aria-valuemin={0} aria-valuemax={planned} aria-valuenow={Math.min(done, planned)} data-over={done > planned || undefined}><i style={{ inlineSize: `${Math.min(100, (done / planned) * 100)}%` }} /></div> : <div className="strip" aria-hidden="true" />}
    </div>
  </div>;
}

function LatestRuns({ runs }: { runs: Load<RunPage> }) {
  const all = <Link className="dash-more" to="/history" search={{ order: "desc" }}>ดูทั้งหมด</Link>;
  return <Section id="latest-run" title="รันล่าสุด" more={all}>
    {runs.state === "error" ? <Failed what="run ล่าสุด" />
      : runs.state === "ready" && runs.data.items.length ? <ul className="dash-rows">{runs.data.items.slice(0, RUN_ROWS).map((run) => <RunRow key={run.id} run={run} />)}</ul>
      : <div className="dash-empty">
        <p>ยังไม่มี run ในบัญชีนี้</p>
        <p className="dash-note">ซิงก์จาก Garmin ด้านล่าง หรือเพิ่มไฟล์ FIT ในหน้า Runs แล้ว run แรกจะมาแสดงที่นี่</p>
      </div>}
  </Section>;
}

function RunRow({ run }: { run: RunSummary }) {
  const { summary } = run;
  return <li>
    <Link className="dash-row" to="/extractions/$id" params={{ id: run.id }} search={{ order: "desc" }} data-testid="dash-run-link">
      <RunIcon run={run} />
      <span className="dash-row-body">
        <span className="dash-row-text">
          <strong className="dash-row-title">{run.runType || "กิจกรรมวิ่ง"}</strong>
          <span className="dash-row-sub">{formatDate(run.startTime)}{summary.averagePaceSecondsPerKm === null ? "" : ` · ${formatPaceTick(summary.averagePaceSecondsPerKm)} /กม.`}</span>
        </span>
        <span className="dash-row-value dash-num">{summary.distanceMeters === null ? "—" : (summary.distanceMeters / 1000).toFixed(2)}<small>กม.</small></span>
        <Chevron />
      </span>
    </Link>
  </li>;
}

const dayLabel = (date: string) => date === datePlus(0) ? "วันนี้" : date === datePlus(1) ? "พรุ่งนี้" : formatDate(date);

function NextWorkouts({ plan }: { plan: Load<PlanRange> }) {
  const today = datePlus(0);
  const next = plan.state === "ready" ? plan.data.workouts
    .filter((w) => w.date >= today && w.kind !== "Rest" && !w.completedManually && !w.matchedRunActivityId)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 3) : [];
  const all = <Link className="dash-more" to="/calendar" search={{}}>แผนซ้อม</Link>;
  return <Section id="next" title="แผนซ้อมถัดไป" more={all}>
    {plan.state === "error" ? <Failed what="แผนซ้อม" />
      : next.length ? <ul className="dash-rows">{next.map((w) => <li key={w.id} data-testid="dash-workout">
        <Link className="dash-row" to="/calendar" search={{ date: w.date }}>
          <WorkoutKindEmblem source={{ workoutKind: w.kind, runType: w.runTypeName, title: w.title }} tint={w.runTypeColor} />
          <span className="dash-row-body">
            <span className="dash-row-text">
              <strong className="dash-row-title">{w.title}</strong>
              <span className="dash-row-sub">
                {[dayLabel(w.date), w.runTypeName ?? KIND_LABEL[w.kind], w.targetDistanceMeters ? km(w.targetDistanceMeters) : null, w.targetDurationSeconds ? formatDuration(w.targetDurationSeconds) : null].filter(Boolean).join(" · ")}
              </span>
            </span>
            <Chevron />
          </span>
        </Link>
      </li>)}</ul>
      : <div className="dash-empty">
        <p>ยังไม่มีแผนซ้อมที่รออยู่</p>
        <p className="dash-note">เพิ่มวันซ้อมในปฏิทิน แล้ว 3 รายการถัดไปจะขึ้นที่นี่</p>
      </div>}
  </Section>;
}

/** Year Wrap shortcut, shown from 1 December to 15 January when that year has runs. */
function YearWrapLink({ year }: { year: number }) {
  return <Section id="wrap" title="สรุปทั้งปี">
    <ul className="dash-rows">
      <li><Link to="/wrap/$year" params={{ year: String(year) }} className="dash-row dash-wrap-link">
        <span className="dash-row-body">
          <span className="dash-row-text">
            <strong className="dash-row-title">{year} Wrap ✦</strong>
            <span className="dash-row-sub">สรุปการวิ่งทั้งปีเป็นภาพให้แชร์</span>
          </span>
          <Chevron />
        </span>
      </Link></li>
    </ul>
  </Section>;
}

const Pending = () => <div className="dash-skeleton" role="status" aria-busy="true">
  <span className="dash-sr">กำลังโหลด…</span>
  <i /><i /><i />
</div>;

function GarminStatus() {
  const connection = useGarminConnection();
  const { latest, active, error } = useLatestSync();
  let body: React.ReactNode;
  let settled = true;
  if (connection === "error" || (connection !== null && connection.status !== "none" && latest === null && error)) body = <Failed what="สถานะ Garmin" />;
  else if (connection === null || (connection.status !== "none" && latest === null)) { settled = false; body = <Pending />; }
  else if (connection.status === "none") body = <div className="dash-empty">
    <p>ยังไม่ได้เชื่อม Garmin</p>
    <p className="dash-note">ใส่ Garmin API key ครั้งเดียว แล้ว run ใหม่จะเข้ามาเองโดยไม่ต้องอัปโหลดไฟล์</p>
    <GarminSyncButton testId="dash-sync" />
  </div>;
  else body = <>
    {active
      ? <p role="status">กำลังดึงข้อมูลจาก Garmin…</p>
      : latest?.lastSuccessSyncAt
        ? <p>ซิงก์ล่าสุด <time dateTime={latest.lastSuccessSyncAt}>{formatDateTime(latest.lastSuccessSyncAt)}</time></p>
        : <p>ยังไม่เคยซิงก์ กดซิงก์เพื่อดึง 30 วันล่าสุด</p>}
    {latest?.job?.state === "failed" && !active ? <p className="dash-note" role="alert">การซิงก์ครั้งล่าสุดไม่สำเร็จ ลองซิงก์อีกครั้ง</p> : null}
    {needsWarning(connection) ? <p className="dash-note" role="alert">{warningText(connection)}</p> : null}
    <div className="dash-garmin-actions">
      <GarminSyncButton testId="dash-sync" />
      <button type="button" className="quiet" onClick={openGarminSheet}>ตั้งค่า Garmin</button>
    </div>
  </>;
  // Loading, failed and loaded share the height the box had last time, so the sync status arriving does not move the AI entry below it.
  const { ref, style } = useRememberedHeight<HTMLDivElement>("garmin", settled);
  return <Section id="garmin" title="Garmin">
    <div ref={ref} style={style} className="dash-garmin">{body}</div>
  </Section>;
}

function AiLink() {
  return <Section id="ai" title="เชื่อมกับ AI">
    <ul className="dash-rows">
      <li><Link to="/settings" hash={AI_GUIDE_ID} className="dash-row">
        <span className="dash-row-body">
          <span className="dash-row-text">
            <strong className="dash-row-title">ดูวิธีเชื่อมกับ AI</strong>
            <span className="dash-row-sub">ให้ผู้ช่วย AI อย่าง Claude อ่านการวิ่งและช่วยวางแผนซ้อมให้</span>
          </span>
          <Chevron />
        </span>
      </Link></li>
    </ul>
  </Section>;
}

/** The latest medal, and the way into the Medal Cabinet. */
function CabinetSection({ races }: { races: Load<MyRaces> }) {
  const entry = races.state === "ready" ? splitEntries(races.data.entries, raceToday()).past.find((e) => e.status === "finished") : undefined;
  return <Section id="cabinet" title="ตู้เหรียญ" more={<Link className="dash-more" to="/cabinet">เปิดตู้</Link>}>
    {races.state === "error" ? <Failed what="ตู้เหรียญ" />
      : entry ? <ul className="cabinet-shelf"><li><EntryRow entry={entry} to={`/cabinet/entries/${entry.id}`} /></li></ul>
      : <p className="dash-note">ยังไม่มีเหรียญ</p>}
  </Section>;
}

/**
 * Signed-in home. Runs, plan and Field-test Threshold load in parallel and the sections under the landscape appear together once all
 * three have answered, so nothing visible moves as data arrives. The race card above has a height of its own and loads by itself. The run detail payload is never fetched. A finished sync reloads the data, as a pull does.
 */
export function Dashboard() {
  const [reloads, setReloads] = useState(0);
  useAutoSync(() => setReloads(count => count + 1));
  const monday = weekStart();
  const runs = useLoad(() => listRuns({ limit: RUN_ROWS }), reloads);
  const plan = useLoad(() => getPlan(monday, datePlus(28)), reloads, [monday]);
  const lt = useLoad(getLtCurrent, reloads);
  const races = useLoad(getMyRaces, reloads);
  const nextRace = useLoad(getNextRace, reloads);
  const now = new Date();
  const wrapYear = wrapShortcutYear(todayIso(now));
  // The shortcut appears when its small years request answers; the rest of the body never waits for it.
  const years = useLoad(() => wrapYear === null ? Promise.resolve([]) : listRunYears(), reloads, [wrapYear]);
  const settled = runs.state !== "loading" && plan.state !== "loading" && lt.state !== "loading" && races.state !== "loading";
  const { ref, style } = useRememberedHeight<HTMLDivElement>("home-body", settled);
  return <PullToRefresh reload={() => setReloads(count => count + 1)}><div className="dashboard" data-testid="dashboard">
    <NavBar title="วันนี้" />
    <LargeTitle title="วันนี้" eyebrow={todayLabel(now)} />
    <NextRaceCard next={nextRace} />
    <Hero plan={plan} monday={monday} now={now} />
    <div ref={ref} style={style} className={settled ? "dash-body" : "dash-body dash-body-loading"}>
      {settled ? <>
        {wrapYear !== null && years.state === "ready" && years.data.includes(wrapYear) ? <YearWrapLink year={wrapYear} /> : null}
        <LatestRuns runs={runs} />
        <NextWorkouts plan={plan} />
        <CabinetSection races={races} />
        <Section id="lt" title="LT ของคุณ">
          {lt.state === "ready" ? <LtSummary current={lt.data.current} /> : <Failed what="ค่า LT" />}
        </Section>
        <GarminStatus />
        <AiLink />
      </> : <Pending />}
    </div>
  </div></PullToRefresh>;
}
