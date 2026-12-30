// The runner's Medal Cabinet: what is ahead, the medals, and Race runs still waiting for an event.
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import "../cabinet.css";
import { Back } from "../components/back";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { EntryRow, PbShelf } from "../components/races/cabinet-entry-row";
import { CabinetSettings } from "../components/races/cabinet-settings";
import { EventPicker } from "../components/races/event-picker";
import { EventSheet } from "../components/races/event-sheet";
import { Sheet } from "../components/sheet";
import { ApiError } from "../lib/api";
import { previousPath } from "../lib/nav-history";
import { useOffline } from "../lib/offline";
import { confirmRunRace, getMyRaces } from "../lib/races/api";
import { raceFailure, splitEntries } from "../lib/races/cabinet";
import { raceToday, shortDate } from "../lib/races/dates";
import { distanceLabel, distanceName, raceTime } from "../lib/races/format";
import { eventPreset, startProvince } from "../lib/races/run-preset";
import type { RaceEvent, RaceEventInput, UnlinkedRace } from "../lib/races/types";
import { getRun } from "../lib/runs-api";

const HOME_PARENT = { to: "/", title: "วันนี้", label: "กลับไปหน้าแรก" };
const HISTORY_PARENT = { to: "/history", title: "Runs", label: "กลับไป Runs" };
const entryPath = (id: string) => `/cabinet/entries/${id}`;

export const Route = createFileRoute("/_authenticated/cabinet")({
  staticData: { parent: HOME_PARENT },
  loader: getMyRaces,
  component: CabinetPage,
});

interface Pick { run: UnlinkedRace; eventId: string; distanceId: string | null }

function CabinetPage() {
  const { entries, unlinkedRaces, pbs, cabinet } = Route.useLoaderData();
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [settings, setSettings] = useState(false);
  const [filter, setFilter] = useState<string | null>(null);
  const [picking, setPicking] = useState<UnlinkedRace | null>(null);
  const [adding, setAdding] = useState<{ run: UnlinkedRace; preset: Partial<RaceEventInput> } | null>(null);
  const [replacing, setReplacing] = useState<Pick | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { upcoming, past } = splitEntries(entries, raceToday());
  const groups = [...new Set(past.flatMap((e) => (e.distance ? [e.distance.meters] : [])).sort((a, b) => a - b).map(distanceName))];
  // A group that emptied after a reload must not leave the list filtered to nothing.
  const active = filter !== null && groups.includes(filter) ? filter : null;
  const shown = active === null ? past : past.filter((e) => e.distance && distanceName(e.distance.meters) === active);
  const years = [...new Set(shown.map((e) => e.raceDate.slice(0, 4)))];
  const medals = past.filter((e) => e.status === "finished").length;

  async function confirm(pick: Pick, replace = false) {
    setBusy(true); setError(null); setPicking(null); setAdding(null);
    try {
      await confirmRunRace(pick.run.activityId, pick.eventId, pick.distanceId, replace);
      setReplacing(null);
      await router.invalidate();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "RACE_ENTRY_HAS_RUN") setReplacing(pick);
      else { setReplacing(null); setError(raceFailure(cause)); }
    } finally {
      setBusy(false);
    }
  }

  async function add(run: UnlinkedRace) {
    setPicking(null); setBusy(true);
    const province = await getRun(run.activityId).then(startProvince).catch(() => null);
    setBusy(false);
    setAdding({ run, preset: eventPreset(run.localDate, run.distanceMeters, province) });
  }

  const added = (event: RaceEvent | null) => {
    const { run } = adding!;
    setAdding(null);
    if (event) void confirm({ run, eventId: event.id, distanceId: event.distances.length === 1 ? event.distances[0]!.id : null });
  };

  const back = previousPath(router.history) === HISTORY_PARENT.to ? HISTORY_PARENT : HOME_PARENT;
  return <div className="page-stack cabinet-page" data-testid="cabinet">
    <NavBar title="ตู้เหรียญ" leading={<Back parent={back} />} actions={<>
      <Link className="cabinet-nav-link" to="/runners">ค้นหานักวิ่ง</Link>
      <button type="button" className="quiet" onClick={() => setSettings(true)}>ตั้งค่า</button>
    </>} />
    <LargeTitle title={cabinet.name ?? "ตู้เหรียญ"} trailing={null}
      subtitle={[`${medals} เหรียญ`, cabinet.name ? (cabinet.isPublic ? "public" : "private") : "ยังไม่ตั้งชื่อ คนอื่นจึงยังไม่เห็น"].join(" · ")} />
    {error ? <p className="error" role="alert">{error}</p> : null}

    {entries.length === 0 && unlinkedRaces.length === 0 ? <section className="cabinet-section" data-testid="cabinet-empty">
      <p>ยังไม่มีการแข่งในตู้</p>
      <p className="cabinet-note">เริ่มจากเลือกงานวิ่งในปฏิทิน หรือตั้งประเภทของรันเป็น Race แล้วผูกกับงานจากหน้ารันนั้น</p>
      <Link className="button cabinet-link" to="/calendar">เปิดปฏิทิน</Link>
      <Link className="button secondary cabinet-link" to="/history" search={{ order: "desc" }}>เลือกจาก Runs</Link>
    </section> : null}

    {upcoming.length ? <section className="cabinet-section" data-testid="cabinet-upcoming" aria-labelledby="cabinet-upcoming-title">
      <header className="cabinet-head"><h2 id="cabinet-upcoming-title">กำลังจะแข่ง</h2></header>
      <ul className="cabinet-shelf">{upcoming.map((entry) => <li key={entry.id}><EntryRow entry={entry} to={entryPath(entry.id)} /></li>)}</ul>
    </section> : null}

    <PbShelf pbs={pbs} href={entryPath} />

    {past.length ? <section className="cabinet-section" data-testid="cabinet-past" aria-labelledby="cabinet-past-title">
      <header className="cabinet-head"><h2 id="cabinet-past-title">แข่งแล้ว</h2></header>
      {groups.length > 1 ? <div className="cabinet-chips" role="group" aria-label="กรองตามระยะ">
        {[null, ...groups].map((group) => <button key={group ?? ""} type="button" className="quiet" aria-pressed={active === group} onClick={() => setFilter(group)}>{group ?? "ทั้งหมด"}</button>)}
      </div> : null}
      {years.map((year) => <div key={year} className="cabinet-section">
        <h3>{Number(year) + 543}</h3>
        <ul className="cabinet-shelf">{shown.filter((e) => e.raceDate.startsWith(year)).map((entry) => <li key={entry.id}><EntryRow entry={entry} to={entryPath(entry.id)} /></li>)}</ul>
      </div>)}
    </section> : null}

    {unlinkedRaces.length ? <section className="cabinet-section" data-testid="cabinet-unlinked" aria-labelledby="cabinet-unlinked-title">
      <header className="cabinet-head"><h2 id="cabinet-unlinked-title">ยังไม่ระบุงาน</h2></header>
      <ul className="unlinked-list">
        {unlinkedRaces.map((run) => {
          // What the app already chose comes first; it is confirmed the same way as a suggestion.
          const chosen = run.race.link === "auto" && run.race.event ? { event: run.race.event, distanceId: run.race.distanceId, reasons: ["ระบบเลือกให้"] } : null;
          const offers = chosen ? [chosen] : run.race.suggestions;
          return <li key={run.activityId} className="unlinked-card">
            <p>
              <Link to="/extractions/$id" params={{ id: run.activityId }} search={{ order: "desc" }}>
                {[shortDate(run.localDate), run.distanceMeters === null ? null : distanceLabel(run.distanceMeters)].filter(Boolean).join(" · ")}
              </Link>
              {run.timerSeconds === null ? null : <span className="cabinet-note"> · {raceTime(run.timerSeconds)}</span>}
            </p>
            {offers.map(({ event, distanceId, reasons }) => <div key={event.id} className="unlinked-suggestion">
              <span><b>{event.name}</b><span className="cabinet-note">{reasons.join(" · ")}</span></span>
              <button type="button" disabled={busy || offline} title={reason} aria-label={`ใช่ ${event.name}`} onClick={() => { void confirm({ run, eventId: event.id, distanceId }); }}>ใช่งานนี้</button>
            </div>)}
            <div className="unlinked-actions">
              <button type="button" className="secondary" disabled={busy || offline} title={reason} onClick={() => setPicking(run)}>เลือกงานเอง</button>
            </div>
          </li>;
        })}
      </ul>
    </section> : null}

    {settings ? <CabinetSettings cabinet={cabinet} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); void router.invalidate(); }} /> : null}

    {picking ? <Sheet title="เลือกงานวิ่ง" onClose={() => setPicking(null)} testId="cabinet-picker">
      <EventPicker around={picking.localDate} suggestions={picking.race.suggestions} meters={picking.distanceMeters} busy={busy}
        onPick={(event, distanceId) => { void confirm({ run: picking, eventId: event.id, distanceId }); }}
        onAdd={() => { void add(picking); }} />
    </Sheet> : null}

    {adding ? <EventSheet event={null} preset={adding.preset}
      onClose={() => setAdding(null)} onSaved={added} /> : null}

    {replacing ? <Sheet title="งานนี้มีกิจกรรมผูกอยู่แล้ว" onClose={() => setReplacing(null)} testId="cabinet-replace">
      <p>การแข่งของคุณในงานนี้ผูกกับกิจกรรมอื่นอยู่ ต้องการใช้กิจกรรมวันที่ {shortDate(replacing.run.localDate)} แทนไหม กิจกรรมเดิมไม่ถูกลบ</p>
      <button type="button" disabled={busy || offline} title={reason} aria-busy={busy} onClick={() => { void confirm(replacing, true); }}>ใช้กิจกรรมนี้แทน</button>
      <button type="button" className="quiet" disabled={busy} onClick={() => setReplacing(null)}>ยกเลิก</button>
    </Sheet> : null}
  </div>;
}
