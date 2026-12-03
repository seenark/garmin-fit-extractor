import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import {
  EMPTY_SELECTION, PRESET_DAYS, addDays, formatLocalDate, inRange, isDayDisabled, monthGrid, parseLocalDate, presetRange, rangeDays, selectedRange, shiftMonth, tapDay, todayLocal,
  type DateRange, type Selection,
} from "../lib/date-range";
import { startGarminSync, type SyncJob } from "../lib/garmin-api";
import { useOffline } from "../lib/offline";
import { reasonMessage } from "../lib/reason-copy";
import { listRuns } from "../lib/runs-api";
import { useLatestSync } from "./garmin-sync";
import { Sheet } from "./sheet";
import "../backfill.css";

const OPEN_EVENT = "garmin-backfill-open";
interface OpenOptions { day?: string }

/** Opens the one Garmin Backfill sheet; `day` (YYYY-MM-DD) is shown selected in the single-day strip. */
export const openBackfillSheet = (options?: OpenOptions) => window.dispatchEvent(new CustomEvent<OpenOptions | undefined>(OPEN_EVENT, { detail: options }));

/** Mounted once for signed-in approved users; listens for openBackfillSheet(). */
export function BackfillSheet() {
  const [opened, setOpened] = useState<{ id: number; day?: string } | null>(null);
  useEffect(() => {
    let id = 0;
    const open = (event: Event) => setOpened({ id: ++id, day: (event as CustomEvent<OpenOptions | undefined>).detail?.day });
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, []);
  return opened ? <SheetBody key={opened.id} initialDay={opened.day} onClose={() => setOpened(null)} /> : null;
}

const STATE_LABEL = { queued: "รอเริ่ม", running: "กำลังดึงจาก Garmin", succeeded: "ดึงเสร็จแล้ว", partial: "ดึงเสร็จบางส่วน", failed: "ดึงไม่สำเร็จ" } as const;
const MODES = [["day", "วันเดียว"], ["range", "ช่วงวันที่"]] as const;
type Mode = (typeof MODES)[number][0];

const dayFormat = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { day: "numeric", month: "short", year: "numeric" });
const label = (day: string) => dayFormat.format(parseLocalDate(day));

function SheetBody({ initialDay, onClose }: { initialDay?: string; onClose: () => void }) {
  const today = useMemo(() => todayLocal(), []);
  const { offline, reason } = useOffline();
  const { latest, setLatest, active } = useLatestSync();
  const [mode, setMode] = useState<Mode>("day");
  const [picked, setPicked] = useState<string | null>(initialDay && initialDay <= today ? initialDay : null);
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  const [busy, setBusy] = useState<string | null>(null);
  const [startedHere, setStartedHere] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const job: SyncJob | null = latest?.job ?? null;
  const locked = busy !== null || active || offline || latest === null;

  // A finished job may have added runs: reload the dots.
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) setVersion(v => v + 1);
    wasActive.current = active;
  }, [active]);

  async function start(range: DateRange, key: string) {
    setBusy(key); setError(null);
    try {
      const started = await startGarminSync("backfill", range);
      setStartedHere(true);
      setLatest(current => ({ lastSuccessSyncAt: current?.lastSuccessSyncAt ?? null, nextIncrementalAt: current?.nextIncrementalAt ?? null, job: started }));
    } catch (cause) {
      setError(cause instanceof ApiError ? formatApiError(cause) : "เริ่มดึงข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally { setBusy(null); }
  }

  const modeSwitch = <div className="bf-seg" role="radiogroup" aria-label="วิธีเลือกวันที่">
    {MODES.map(([value, text]) => <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)}>{text}</button>)}
  </div>;
  const range = selectedRange(selection);

  return <Sheet title="ดึงย้อนหลัง" onClose={onClose} testId="backfill-sheet" header={modeSwitch}>
    <div className="bf-mode">{mode === "day" ? <>
      <p className="muted bf-hint">แตะวันที่ต้องการ ระบบดึงกิจกรรมวันนั้นจาก Garmin ทันที จุดคือวันที่มีกิจกรรมวิ่งอยู่แล้ว</p>
      <DayStrip today={today} picked={picked} version={version} locked={locked} busyDay={busy} onPick={day => { setPicked(day); void start({ from: day, to: day }, day); }} />
    </> : <>
      <div className="bf-presets" role="group" aria-label="ช่วงที่ใช้บ่อย">
        {PRESET_DAYS.map(days => {
          const preset = presetRange(days, today);
          const on = selection.start === preset.from && selection.end === preset.to;
          return <button key={days} type="button" className="secondary" aria-pressed={on} disabled={locked} title={reason} onClick={() => setSelection({ start: preset.from, end: preset.to })}>{days} วัน</button>;
        })}
      </div>
      <Calendar today={today} selection={selection} locked={locked} onTap={day => setSelection(current => tapDay(current, day, today))} initial={selection.end ?? selection.start ?? picked ?? today} />
      <p className="bf-range" data-testid="backfill-range" aria-live="polite">
        {range ? `${label(range.from)} – ${label(range.to)} · ${rangeDays(range)} วัน` : selection.start ? `เริ่ม ${label(selection.start)} · แตะวันสุดท้าย` : "แตะวันเริ่มต้น แล้วแตะวันสุดท้าย"}
      </p>
      <button type="button" data-testid="backfill-range-submit" disabled={locked || !range} title={reason} aria-busy={busy === "range"} onClick={() => range && void start(range, "range")}>ดึงช่วงนี้</button>
    </>}</div>
    <section className="bf-status" aria-live="polite" data-testid="backfill-status">
      {offline ? <p className="error">{reason}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {job && (active || startedHere) ? <Progress job={job} active={active} /> : null}
    </section>
  </Sheet>;
}

function Progress({ job, active }: { job: SyncJob; active: boolean }) {
  const { imported, duplicate, unsupported, failed } = job.counts;
  const cells: Array<[string, number]> = [["พบ", job.found], ["นำเข้า", imported], ["ซ้ำ", duplicate], ["ไม่รองรับ", unsupported], ["ไม่สำเร็จ", failed]];
  return <>
    <p><strong>{STATE_LABEL[job.state]}</strong> · {job.from === job.to ? label(job.from) : `${label(job.from)} – ${label(job.to)}`}</p>
    <dl className="bf-counts" data-testid="backfill-progress">
      {cells.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
    {job.error ? <p className="error">{formatApiError({ code: job.error, message: "" })}</p> : null}
    {!active && job.failures.length > 0 ? <ul className="bf-failures" data-testid="backfill-failures">
      {job.failures.map(failure => <li key={failure.garminActivityId}>กิจกรรม {failure.garminActivityId} · {reasonMessage(failure.reason)}</li>)}
    </ul> : null}
  </>;
}

const STRIP_CHUNK = 60;
const STRIP_LIMIT_DAYS = 3660;
const weekdayFormat = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { weekday: "short" });
const monthFormat = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { month: "short" });
const shortYearFormat = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { year: "2-digit" });
const longFormat = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** Run Activity dates from the runs list, newest first, paged back until `coverFrom` is reached. Reloads from the top when `version` changes. */
function useRunDays(coverFrom: string, version: number) {
  const [days, setDays] = useState<ReadonlySet<string>>(new Set());
  const state = useRef({ version: -1, offset: 0, oldest: null as string | null, done: false });
  useEffect(() => {
    const s = state.current;
    if (s.version !== version) Object.assign(s, { version, offset: 0, oldest: null, done: false });
    let cancelled = false;
    void (async () => {
      let fresh = new Set<string>();
      while (!cancelled && !s.done && (s.oldest === null || s.oldest > coverFrom)) {
        let page;
        try { page = await listRuns({ limit: 100, offset: s.offset, order: "desc" }); } catch { return; }
        if (cancelled) return;
        fresh = new Set(fresh);
        for (const run of page.items) {
          if (!run.startTime) continue;
          const day = formatLocalDate(new Date(run.startTime));
          fresh.add(day);
          if (s.oldest === null || day < s.oldest) s.oldest = day;
        }
        s.offset += page.items.length;
        s.done = page.items.length === 0 || s.offset >= page.total;
        setDays(current => new Set([...current, ...fresh]));
        fresh = new Set();
      }
    })();
    return () => { cancelled = true; };
  }, [coverFrom, version]);
  return days;
}

function DayStrip({ today, picked, version, locked, busyDay, onPick }: { today: string; picked: string | null; version: number; locked: boolean; busyDay: string | null; onPick: (day: string) => void }) {
  const [first, setFirst] = useState(() => {
    const recent = addDays(today, -(STRIP_CHUNK - 1));
    return picked && picked < recent ? addDays(picked, -14) : recent;
  });
  const days = useMemo(() => {
    const out: string[] = [];
    for (let day = first; day <= today; day = addDays(day, 1)) out.push(day);
    return out;
  }, [first, today]);
  const runDays = useRunDays(first, version);
  const strip = useRef<HTMLDivElement>(null);
  const width = useRef(0);
  const placed = useRef(false);
  const year = today.slice(0, 4);

  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    if (!placed.current) {
      placed.current = true;
      const target = picked ? el.querySelector<HTMLElement>(`[data-day="${picked}"]`) : null;
      el.scrollLeft = target ? target.offsetLeft - (el.clientWidth - target.offsetWidth) / 2 : el.scrollWidth;
    } else el.scrollLeft += el.scrollWidth - width.current;
    width.current = el.scrollWidth;
  }, [first, picked]);

  function onScroll() {
    const el = strip.current;
    if (el && el.scrollLeft < 160 && first > addDays(today, -STRIP_LIMIT_DAYS)) setFirst(addDays(first, -STRIP_CHUNK));
  }

  return <div className="bf-strip" ref={strip} onScroll={onScroll} data-testid="backfill-strip" role="group" aria-label="เลือกวันที่ ใหม่สุดอยู่ทางขวา">
    {days.map(day => {
      const date = parseLocalDate(day);
      const hasRun = runDays.has(day);
      return <button key={day} type="button" data-day={day} data-testid={`backfill-day-${day}`} className="bf-day" aria-pressed={picked === day} aria-busy={busyDay === day} disabled={locked}
        aria-label={`${longFormat.format(date)}${hasRun ? " มีกิจกรรมวิ่งแล้ว" : ""}`} onClick={() => onPick(day)}>
        <span className="bf-day-week">{weekdayFormat.format(date)}</span>
        <strong className="bf-day-num">{date.getDate()}</strong>
        <span className="bf-day-month">{monthFormat.format(date)}{day.slice(0, 4) === year ? "" : ` ${shortYearFormat.format(date)}`}</span>
        <span className="bf-dot" data-on={hasRun || undefined} aria-hidden="true" />
      </button>;
    })}
  </div>;
}

const weekHeads = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
const monthTitle = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { month: "long", year: "numeric" });

function Calendar({ today, selection, locked, onTap, initial }: { today: string; selection: Selection; locked: boolean; onTap: (day: string) => void; initial: string }) {
  const [view, setView] = useState(() => ({ year: Number(initial.slice(0, 4)), month: Number(initial.slice(5, 7)) }));
  const grid = useMemo(() => monthGrid(view.year, view.month), [view]);
  const atCurrent = view.year === Number(today.slice(0, 4)) && view.month === Number(today.slice(5, 7));
  const go = (by: number) => setView(shiftMonth(view.year, view.month, by));
  const prefix = `${view.year}-${String(view.month).padStart(2, "0")}`;
  return <div className="bf-cal" data-testid="backfill-calendar">
    <div className="bf-cal-head">
      <button type="button" className="quiet" aria-label="เดือนก่อนหน้า" onClick={() => go(-1)}>‹</button>
      <strong aria-live="polite">{monthTitle.format(new Date(view.year, view.month - 1, 1))}</strong>
      <button type="button" className="quiet" aria-label="เดือนถัดไป" disabled={atCurrent} onClick={() => go(1)}>›</button>
    </div>
    <div className="bf-cal-grid" role="grid">
      {weekHeads.map(head => <span key={head} className="bf-cal-weekday" aria-hidden="true">{head}</span>)}
      {grid.map(day => {
        if (!day.startsWith(prefix)) return <span key={day} className="bf-cal-gap" />;
        const edge = day === selection.start || day === selection.end;
        return <button key={day} type="button" data-testid={`backfill-cal-${day}`} className="bf-cal-day" data-in-range={inRange(day, selection) || undefined} data-edge={edge || undefined} data-today={day === today || undefined}
          aria-pressed={edge} aria-label={longFormat.format(parseLocalDate(day))} disabled={locked || isDayDisabled(day, selection, today)} onClick={() => onTap(day)}>
          {Number(day.slice(8))}
        </button>;
      })}
    </div>
  </div>;
}
