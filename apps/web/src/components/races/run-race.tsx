import { Link, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import "../../race-names.css";
import { ApiError } from "../../lib/api";
import { formatApiError } from "../../lib/copy";
import { isRaceRunType } from "../../lib/emblem";
import { formatKm } from "../../lib/formatters";
import { useOffline } from "../../lib/offline";
import { confirmRunRace, getRunRace, rejectRunRace } from "../../lib/races/api";
import type { RaceEvent, RaceEventInput, RaceName, RaceSuggestion, RunRace } from "../../lib/races/types";
import { lonLat } from "../../lib/real-map/camera";
import { getMapFrame } from "../../lib/runs-api";
import type { RunDetail } from "../../lib/runs-types";
import type { LinkedRaceEvent } from "../../lib/summary-card/summary-api";
import { thaiDate } from "../../lib/year-wrap/cards/copy";
import { loadProvinces, provinceAt } from "../../lib/year-wrap/provinces-map";
import { Sheet } from "../sheet";
import { RaceNameInput, useRaceNames } from "../year-wrap/race-names";
import { EventCover } from "./event-cover";
import { EventPicker } from "./event-picker";
import { EventSheet } from "./event-sheet";

/** A run's place in the race library, loaded on its own. `version` changes when the server may answer differently. */
function useRunRace(run: string, version: string) {
  const [state, setState] = useState<{ race: RunRace | null; error: string | null }>({ race: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    getRunRace(run).then(
      (race) => { if (active) setState({ race, error: null }); },
      (cause) => { if (active) setState((previous) => ({ ...previous, error: formatApiError(cause instanceof ApiError ? cause : null) })); },
    );
    return () => { active = false; };
  }, [run, version, attempt]);
  return {
    ...state,
    set: useCallback((race: RunRace) => setState({ race, error: null }), []),
    rename: useCallback((raceName: RaceName | null) => setState((previous) => previous.race ? { ...previous, race: { ...previous.race, raceName } } : previous), []),
    retry: () => setAttempt((previous) => previous + 1),
  };
}

/** The organiser's distances a recording most likely ran: a new event is prefilled with the nominal one, not the watch's. */
function nominalMeters(meters: number): number {
  return [5000, 10_000, 21_100, 42_195].find((nominal) => Math.abs(meters - nominal) <= nominal * 0.03) ?? Math.round(meters / 100) * 100;
}

function closestDistance(event: RaceEvent, meters: number | null): string | null {
  if (meters === null) return event.distances.length === 1 ? event.distances[0]!.id : null;
  return [...event.distances].sort((a, b) => Math.abs(a.meters - meters) - Math.abs(b.meters - meters))[0]?.id ?? null;
}

interface ChoiceInput {
  run: string; date: string | null; meters: number | null; suggestions: RaceSuggestion[];
  /** ISO code of the province the run started in, for a new event; null when unknown. */
  province: () => Promise<string | null>;
  onChanged: (race: RunRace) => void;
}

/** Everything that changes which Race Event a run is: confirm, turn down, search, add. `dialogs` must be rendered. */
function useEventChoice({ run, date, meters, suggestions, province, onChanged }: ChoiceInput) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [preset, setPreset] = useState<Partial<RaceEventInput> | null>(null);
  const [replacing, setReplacing] = useState<{ eventId: string; distanceId: string | null } | null>(null);
  const { offline, reason } = useOffline();

  async function write(action: () => Promise<RunRace>, replaceable?: { eventId: string; distanceId: string | null }) {
    setBusy(true); setError(null);
    try {
      onChanged(await action());
      setReplacing(null);
    } catch (cause) {
      // The runner's entry for this event already holds another run: ask before taking its place.
      if (replaceable && cause instanceof ApiError && cause.code === "RACE_ENTRY_HAS_RUN") setReplacing(replaceable);
      else { setReplacing(null); setError(formatApiError(cause instanceof ApiError ? cause : null)); }
    } finally { setBusy(false); }
  }

  const confirm = (eventId: string, distanceId: string | null) => { void write(() => confirmRunRace(run, eventId, distanceId), { eventId, distanceId }); };

  async function add() {
    setPicking(false); setBusy(true);
    const iso = await province().catch(() => null);
    setBusy(false);
    setPreset({
      ...(date ? { firstDate: date, lastDate: date } : {}),
      ...(iso ? { province: iso } : {}),
      ...(meters === null ? {} : { distances: [{ meters: nominalMeters(meters) }] }),
    });
  }

  const dialogs = <>
    {picking ? <Sheet title="เลือกงานวิ่ง" testId="run-race-picker" onClose={() => setPicking(false)}>
      <EventPicker around={date} suggestions={suggestions} meters={meters} busy={busy || offline} onAdd={() => { void add(); }}
        onPick={(event, distanceId) => { setPicking(false); confirm(event.id, distanceId); }} />
    </Sheet> : null}
    {preset ? <EventSheet event={null} preset={preset} onClose={() => setPreset(null)}
      onSaved={(event) => { setPreset(null); if (event) confirm(event.id, closestDistance(event, meters)); }} /> : null}
    {replacing ? <Sheet title="แทนกิจกรรมเดิมไหม" testId="run-race-replace" closeButton={false} onClose={() => setReplacing(null)}>
      <p className="rd-note">การแข่งของคุณในงานนี้ผูกกับกิจกรรมอื่นอยู่แล้ว ถ้าใช้กิจกรรมนี้แทน กิจกรรมเดิมจะไม่ใช่งานนี้อีก</p>
      <div className="dialog-actions">
        <button type="button" disabled={busy || offline} title={reason} aria-busy={busy}
          onClick={() => { void write(() => confirmRunRace(run, replacing.eventId, replacing.distanceId, true)); }}>ใช้กิจกรรมนี้แทน</button>
        <button type="button" className="quiet" disabled={busy} onClick={() => setReplacing(null)}>ยกเลิก</button>
      </div>
    </Sheet> : null}
  </>;

  return {
    busy, error, dialogs, confirm,
    disabled: busy || offline, reason,
    reject: () => { void write(() => rejectRunRace(run)); },
    pick: () => setPicking(true),
    add: () => { void add(); },
  };
}

const distanceText = (event: RaceEvent, distanceId: string | null) => {
  const chosen = event.distances.find((distance) => distance.id === distanceId);
  return (chosen ? [chosen] : event.distances).map((distance) => [distance.name, `${formatKm(distance.meters)} km`].filter(Boolean).join(" ")).join(", ");
};

/** The `งานวิ่ง` section of the run page. A run that is not a Race shows only the question about a strong match. */
export function RunRaceSection({ detail }: { detail: RunDetail }) {
  const router = useRouter();
  const isRace = !!detail.runType && isRaceRunType(detail.runType);
  const source = useRunRace(detail.id, `${detail.runTypeId ?? detail.runType ?? ""}|${detail.revisionId ?? ""}`);
  const { race, rename } = source;
  const meters = detail.summary.distanceMeters;
  const choice = useEventChoice({
    run: detail.id, date: detail.localDate, meters, suggestions: race?.suggestions ?? [],
    province: async () => {
      const start = detail.routeShape?.points[0];
      if (!start) return null;
      const frame = await getMapFrame(detail.id);
      return frame.status === "available" ? provinceAt(await loadProvinces(), ...lonLat(start, frame.frame))?.iso ?? null : null;
    },
    // Confirming may set the Run Type, which the page above this section shows.
    onChanged: (next) => { source.set(next); void router.invalidate(); },
  });
  const names = useRaceNames(useCallback((_: string, raceName: RaceName | null) => rename(raceName), [rename]));
  const { disabled, reason } = choice;
  const error = choice.error ? <p className="error" role="alert">{choice.error}</p> : null;

  if (!isRace) {
    const question = race?.question;
    return <>
      {question ? <aside className="run-race-question" data-testid="run-race-question">
        <p>นี่คืองาน <Link to="/races/$id" params={{ id: question.event.id }}>{question.event.name}</Link> ใช่ไหม</p>
        <div className="run-race-actions">
          <button type="button" disabled={disabled} title={reason} onClick={() => choice.confirm(question.event.id, question.distanceId)}>ใช่ งานนี้</button>
          <button type="button" className="quiet" disabled={disabled} title={reason} onClick={choice.reject}>ไม่ใช่</button>
        </div>
        {error}
      </aside> : null}
      {choice.dialogs}
    </>;
  }

  const event = race?.event;
  return <section className="rd-section run-race" data-testid="run-race" aria-labelledby="run-race-title" aria-busy={!race && !source.error}>
    <header className="rd-head"><h2 id="run-race-title">งานวิ่ง</h2>{race?.link === "auto" ? <span className="rd-sub">ระบบเลือกให้</span> : null}</header>
    {/* One height for every state, so what loads later does not move the charts below. */}
    <div className="run-race-slot">
      {!race ? (source.error
        ? <p className="rd-note" role="alert">{source.error} <button type="button" className="quiet" onClick={source.retry}>ลองอีกครั้ง</button></p>
        : <p className="rd-note" role="status">กำลังโหลดงานวิ่ง…</p>)
        : event ? <>
          <Link className="run-race-event" to="/races/$id" params={{ id: event.id }}>
            <EventCover event={event} size="row" />
            <span className="rd-row-text"><span className="run-race-name">{event.name}</span><span className="rd-row-sub">{distanceText(event, race.distanceId)}</span></span>
          </Link>
          <div className="run-race-actions">
            {race.link === "auto" ? <>
              <button type="button" disabled={disabled} title={reason} onClick={() => choice.confirm(event.id, race.distanceId)}>ใช่ งานนี้</button>
              <button type="button" className="quiet" disabled={disabled} title={reason} onClick={choice.reject}>ไม่ใช่</button>
            </> : <>
              {race.entryId ? <Link className="button secondary" to="/cabinet/entries/$id" params={{ id: race.entryId }}>ดูการแข่งของฉัน</Link> : null}
              <button type="button" className="quiet" disabled={disabled} title={reason} onClick={choice.reject}>เลิกผูกงาน</button>
            </>}
          </div>
        </>
        : race.suggestions.length ? <ul className="run-race-suggestions" aria-label="งานที่อาจใช่">
          {race.suggestions.map((suggestion) => <li key={suggestion.event.id}>
            <button type="button" className="secondary" disabled={disabled} title={reason} onClick={() => choice.confirm(suggestion.event.id, suggestion.distanceId)}>
              <span className="run-race-name">{suggestion.event.name}</span>
              <span className="rd-row-sub">{thaiDate(suggestion.event.firstDate)} · {distanceText(suggestion.event, suggestion.distanceId)}</span>
              <span className="run-race-reasons">{suggestion.reasons.join(" · ")}</span>
            </button>
          </li>)}
        </ul>
        : <p className="rd-note">ยังไม่ได้เลือกงานวิ่ง</p>}
    </div>
    <div className="run-race-actions">
      <button type="button" className="secondary" disabled={!race || disabled} title={reason} onClick={choice.pick}>เลือกงานเอง</button>
      <button type="button" className="quiet" disabled={!race || disabled} title={reason} onClick={choice.add}>เพิ่มงานใหม่</button>
    </div>
    {error}
    <RaceNameInput run={detail.id} label="ชื่อที่ใช้เฉพาะคุณ" placeholder={race?.raceName?.source === "event" ? race.raceName.name : ""}
      raceName={race?.raceName ?? null} names={names} disabled={!race} />
    {choice.dialogs}
  </section>;
}

/** A Race's event in the Year Races settings, with a way to change it. */
export function RaceEventChange({ run, date, meters, province, onChanged }: {
  run: string; date: string; meters: number | null; province: string;
  onChanged: (raceName: RaceName | null, raceEvent: LinkedRaceEvent | null) => void;
}) {
  const source = useRunRace(run, "");
  const { race } = source;
  const choice = useEventChoice({
    run, date, meters, suggestions: race?.suggestions ?? [], province: async () => province,
    onChanged: (next) => {
      source.set(next);
      onChanged(next.raceName, next.event && next.link
        ? { id: next.event.id, distanceMeters: next.event.distances.find(({ id }) => id === next.distanceId)?.meters ?? null, link: next.link }
        : null);
    },
  });
  return <div className="race-name-event">
    <span className="race-name-event-text">
      <span>{race ? race.event?.name ?? "ยังไม่ได้เลือกงาน" : source.error ? "โหลดงานวิ่งไม่สำเร็จ" : "กำลังโหลดงานวิ่ง…"}</span>
      {race?.link === "auto" ? <small>ระบบเลือกให้</small> : null}
    </span>
    {!race && source.error
      ? <button type="button" className="quiet" onClick={source.retry}>โหลดใหม่</button>
      : <button type="button" className="quiet" disabled={!race || choice.disabled} title={choice.reason} onClick={choice.pick}>{race?.event ? "เปลี่ยนงาน" : "เลือกงาน"}</button>}
    {choice.error ? <p className="error" role="alert">{choice.error}</p> : null}
    {choice.dialogs}
  </div>;
}
