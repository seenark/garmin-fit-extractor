import { Link } from "@tanstack/react-router";
import { createContext, useContext, useEffect, useState } from "react";
import "../dashboard.css";
import { useRememberedHeight } from "../lib/remembered-height";
import { datePlus, needsWarning, openGarminSheet, warningText, weekStart } from "../lib/garmin-api";
import { formatDate, formatDateTime, formatDuration, formatHeartRate, formatPace } from "../lib/formatters";
import { getPlan, type PlanRange, type PlannedWorkout } from "../lib/plan-api";
import { listRuns } from "../lib/runs-api";
import type { RunSummary } from "../lib/runs-types";
import { AI_GUIDE_ID } from "./ai-guide";
import { Chevron } from "./chevron";
import { LtDashboardCard } from "./lt-dashboard-card";
import { NavBar } from "./nav-bar";
import { LargeTitle } from "./large-title";
import { GarminSyncButton } from "./garmin-sync-button";
import { useAutoSync, useGarminConnection, useLatestSync } from "./garmin-sync";
import { PullToRefresh } from "./pull-to-refresh";
import { WeeklyPlanChart } from "./weekly-plan-chart";

const km = (meters: number | null) => meters === null ? "ไม่มีข้อมูล" : `${(meters / 1000).toFixed(2)} กม.`;
const WORKOUT_KIND = { Run: "วิ่ง", Strength: "เสริมแรง", Rest: "พัก" } as const;

/** Bumped by pull-to-refresh; every card reloads while keeping what it shows. */
const ReloadContext = createContext(0);

type Load<T> = { state: "loading" } | { state: "error" } | { state: "ready"; data: T };

/** One request per card; a failed card says so without taking the others down. */
function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: "loading" });
  const reloads = useContext(ReloadContext);
  useEffect(() => {
    let live = true;
    load().then((data) => live && setResult({ state: "ready", data }), () => live && setResult({ state: "error" }));
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, reloads]);
  return result;
}

/** Each card reserves the height its content had on the last visit (or a measured default), so loading and failed states never move what is below. */
function Card({ id, title, ready, tone, list, children }: { id: string; title: string; ready: boolean; tone?: string; list?: boolean; children: React.ReactNode }) {
  const { ref, style } = useRememberedHeight<HTMLDivElement>(id, ready);
  return <section className="dash-section">
    <h2 className="section-label" id={`dash-${id}-title`}>{title}</h2>
    <div ref={ref} style={style} className={`card dash-card dash-size-${id}${list ? " card-list" : ""}`} data-tone={tone} role="group" aria-labelledby={`dash-${id}-title`} data-testid={`dash-${id}`}>
      {children}
    </div>
  </section>;
}

const Pending = () => <div className="dash-skeleton" role="status" aria-busy="true">
  <span className="dash-sr">กำลังโหลด…</span>
  <i /><i /><i />
</div>;
const Failed = ({ what }: { what: string }) => <p className="dash-note" role="alert">โหลด{what}ไม่สำเร็จ ลองรีเฟรชหน้านี้อีกครั้ง</p>;

function LatestRun() {
  const result = useLoad(() => listRuns({ limit: 1 }));
  return <Card id="latest-run" title="Run ล่าสุด" list ready={result.state !== "loading"}>
    {result.state === "loading" ? <Pending /> : result.state === "error" ? <Failed what="run ล่าสุด" /> : <LatestRunBody run={result.data.items[0]} />}
  </Card>;
}

function LatestRunBody({ run }: { run: RunSummary | undefined }) {
  if (!run) return <div className="dash-empty">
    <p>ยังไม่มี run ในบัญชีนี้</p>
    <p className="dash-note">ซิงก์จาก Garmin ด้านล่าง หรือเพิ่มไฟล์ FIT ในหน้า Runs แล้ว run แรกจะมาแสดงที่นี่</p>
    <Link className="button secondary" to="/history" search={{ offset: 0, order: "desc" }}>ไปหน้า Runs</Link>
  </div>;
  const { summary } = run;
  return <Link className="dash-run list-row" to="/extractions/$id" params={{ id: run.id }} search={{ offset: 0, order: "desc" }} data-testid="dash-run-link">
    <span className="dash-run-body">
      <span className="dash-run-date">{formatDateTime(run.startTime)}</span>
      <strong className="dash-run-distance">{km(summary.distanceMeters)}</strong>
      <dl className="dash-run-stats">
        <div><dt>Pace</dt><dd>{formatPace(summary.averagePaceSecondsPerKm)}</dd></div>
        <div><dt>หัวใจเฉลี่ย</dt><dd>{formatHeartRate(summary.averageHeartRateBpm)}</dd></div>
      </dl>
    </span>
    <Chevron />
  </Link>;
}

function Plan() {
  const monday = weekStart();
  const result = useLoad(() => getPlan(monday, datePlus(28)), [monday]);
  return <>
    <Card id="week" title="สัปดาห์นี้" tone="peach" ready={result.state !== "loading"}>
      {result.state === "loading" ? <Pending /> : result.state === "error" ? <Failed what="แผนซ้อม" /> : <WeekBody plan={result.data} monday={monday} />}
    </Card>
    <Card id="next" title="แผนซ้อมถัดไป" tone="green" list ready={result.state !== "loading"}>
      {result.state === "loading" ? <Pending /> : result.state === "error" ? <Failed what="แผนซ้อม" /> : <NextWorkouts workouts={result.data.workouts} />}
    </Card>
  </>;
}

function WeekBody({ plan, monday }: { plan: PlanRange; monday: string }) {
  const week = plan.weeks.find((w) => w.weekStart === monday);
  const actual = week?.actualDistanceMeters ?? 0;
  const planned = week?.plannedDistanceMeters ?? 0;
  return <>
    <p className="dash-week-actual"><strong>{km(actual)}</strong> <span>ที่วิ่งแล้ว</span></p>
    {week && week.plannedRuns > 0
      ? <>
        <WeeklyPlanChart weeks={[week]} />
        <p className="dash-note">แผน {km(planned)} · เหลืออีก {km(Math.max(0, planned - actual))}</p>
      </>
      : <div className="dash-empty">
        <p>สัปดาห์นี้ยังไม่มีแผนวิ่ง</p>
        <p className="dash-note">วางแผนซ้อมแล้วระยะที่วิ่งจริงจะเทียบกับแผนให้อัตโนมัติ</p>
        <Link className="button secondary" to="/calendar" search={{}}>วางแผนซ้อม</Link>
      </div>}
  </>;
}

function NextWorkouts({ workouts }: { workouts: PlannedWorkout[] }) {
  const today = datePlus(0);
  const next = workouts
    .filter((w) => w.date >= today && w.kind !== "Rest" && !w.completedManually && !w.matchedRunActivityId)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 3);
  if (!next.length) return <div className="dash-empty">
    <p>ยังไม่มีแผนซ้อมที่รออยู่</p>
    <p className="dash-note">เพิ่มวันซ้อมในปฏิทิน แล้ว 3 รายการถัดไปจะขึ้นที่นี่</p>
    <Link className="button secondary" to="/calendar" search={{}}>เปิดแผนซ้อม</Link>
  </div>;
  return <ul className="dash-workouts">{next.map((w) => <li key={w.id} data-testid="dash-workout">
    <Link className="list-row" to="/calendar" search={{}}>
      <time className="list-row-lead dash-workout-date" dateTime={w.date}>{formatDate(w.date)}</time>
      <span className="list-row-main">
        <strong className="list-row-title">{w.title}</strong>
        <span className="list-row-sub">
          {[WORKOUT_KIND[w.kind], w.targetDistanceMeters ? km(w.targetDistanceMeters) : null, w.targetDurationSeconds ? formatDuration(w.targetDurationSeconds) : null].filter(Boolean).join(" · ")}
        </span>
      </span>
      <Chevron />
    </Link>
  </li>)}</ul>;
}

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
  return <Card id="garmin" title="Garmin" ready={settled}>{body}</Card>;
}

function AiLink() {
  return <Card id="ai" title="เชื่อมกับ AI" tone="pink" list ready>
    <p className="dash-note dash-ai-note">ให้ผู้ช่วย AI อย่าง Claude อ่านการวิ่งและช่วยวางแผนซ้อมให้</p>
    <Link to="/settings" hash={AI_GUIDE_ID} className="list-row">
      <span className="list-row-main"><span className="list-row-title">ดูวิธีเชื่อมกับ AI</span></span>
      <Chevron />
    </Link>
  </Card>;
}

/** Signed-in home: only what each card shows is loaded; the run detail payload is never fetched. A finished sync reloads the cards, as a pull does. */
export function Dashboard() {
  const [reloads, setReloads] = useState(0);
  useAutoSync(() => setReloads(count => count + 1));
  return <PullToRefresh reload={() => setReloads(count => count + 1)}><ReloadContext value={reloads}><div className="dashboard" data-testid="dashboard">
    <NavBar title="Runner’s Garage" />
    <LargeTitle title="Runner’s Garage" subtitle="by น้ำเน่ารันคลับ" />
    <div className="dash-grid">
      <LatestRun />
      <Plan />
      <LtDashboardCard reloads={reloads} />
      <GarminStatus />
      <AiLink />
    </div>
  </div></ReloadContext></PullToRefresh>;
}
