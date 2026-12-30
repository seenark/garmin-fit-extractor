// Search the race library and choose an event and one of its distances.
import { useEffect, useState } from "react";
import "../../forms.css";
import "../../races.css";
import { ApiError } from "../../lib/api";
import { formatApiError } from "../../lib/copy";
import { useOffline } from "../../lib/offline";
import { searchRaceEvents } from "../../lib/races/api";
import { dateRange } from "../../lib/races/dates";
import { areaName, distanceLabel, distanceList } from "../../lib/races/format";
import type { RaceDistance, RaceEvent, RaceSuggestion } from "../../lib/races/types";
import { EventCover } from "./event-cover";

const TYPING_PAUSE_MS = 250;

interface EventPickerProps {
  /** Rank by closeness to this day; with it, events show before anything is typed. */
  around: string | null;
  suggestions: RaceSuggestion[];
  /** The run's distance, to point at the nearest one an event offers. */
  meters: number | null;
  onPick: (event: RaceEvent, distanceId: string | null) => void;
  /** Offers adding an event the library does not have. */
  onAdd?: () => void;
  busy: boolean;
  /** Choose the event alone, without asking for a distance. */
  eventOnly?: boolean;
  /** An event that cannot be chosen, such as the one being merged away. */
  exclude?: string;
}

const nearest = (distances: RaceDistance[], meters: number | null) =>
  meters === null ? undefined : distances.reduce<RaceDistance | undefined>((best, d) => (!best || Math.abs(d.meters - meters) < Math.abs(best.meters - meters) ? d : best), undefined);

export function EventPicker({ around, suggestions, meters, onPick, onAdd, busy, eventOnly, exclude }: EventPickerProps) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ query: string; events: RaceEvent[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { offline, reason } = useOffline();
  const query = text.trim();
  const searching = query !== "" || around !== null;

  useEffect(() => {
    if (!searching) return;
    let current = true;
    const timer = window.setTimeout(() => {
      searchRaceEvents(query, around).then(
        (events) => { if (current) { setFound({ query, events }); setError(null); } },
        (cause) => { if (current) setError(cause instanceof ApiError ? formatApiError(cause) : "ค้นหางานวิ่งไม่สำเร็จ ลองใหม่อีกครั้ง"); },
      );
    }, query ? TYPING_PAUSE_MS : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [query, around, searching]);

  const disabled = busy || offline;
  const row = (event: RaceEvent, distanceId: string | null, reasons: string[], key: string) => {
    const only = distanceId ?? (event.distances.length === 1 ? event.distances[0]!.id : null);
    const asks = !eventOnly && only === null;
    const close = asks ? nearest(event.distances, meters) : undefined;
    const chosen = event.distances.find((d) => d.id === only);
    return <li key={key}>
      <button type="button" className="race-row" disabled={disabled} title={reason} aria-expanded={asks ? open === key : undefined}
        onClick={() => { if (asks) setOpen(open === key ? null : key); else onPick(event, eventOnly ? null : only); }}>
        <span aria-hidden="true"><EventCover event={event} size="row" /></span>
        <span className="race-row-text">
          <span className="race-row-title">{event.name}</span>
          <span className="race-row-sub">{[dateRange(event.firstDate, event.lastDate), areaName(event), !eventOnly && chosen ? distanceLabel(chosen.meters) : distanceList(event.distances)].filter(Boolean).join(" · ")}</span>
          {reasons.length ? <span className="race-reasons">{reasons.join(" · ")}</span> : null}
        </span>
      </button>
      {asks && open === key ? <div className="race-chips" role="group" aria-label={`เลือกระยะของ ${event.name}`}>
        {event.distances.map((d) => <button key={d.id} type="button" className="race-chip" data-near={d.id === close?.id || undefined} disabled={disabled} title={reason}
          onClick={() => onPick(event, d.id)}>{[d.name, distanceLabel(d.meters)].filter(Boolean).join(" ")}{d.id === close?.id ? <span className="race-chip-note"> ใกล้กับที่วิ่ง</span> : null}</button>)}
      </div> : null}
    </li>;
  };

  const suggested = suggestions.filter((s) => s.event.id !== exclude);
  const results = searching ? found?.events.filter((e) => e.id !== exclude && (query !== "" || !suggested.some((s) => s.event.id === e.id))) : undefined;

  return <div className="race-picker" data-testid="event-picker" aria-busy={busy}>
    {suggested.length && !query ? <section aria-label="งานที่น่าจะใช่">
      <h3 className="race-label">น่าจะใช่</h3>
      <ul className="race-rows">{suggested.map((s) => row(s.event, s.distanceId, s.reasons, `s-${s.event.id}`))}</ul>
    </section> : null}
    <label className="field-label">ค้นหางานวิ่ง
      <input className="field-control" type="search" value={text} maxLength={100} placeholder="ชื่องาน" autoComplete="off" enterKeyHint="search"
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
    </label>
    {error ? <p className="error" role="alert">{error}</p> : null}
    <div aria-live="polite">
      {results?.length ? <ul className="race-rows">{results.map((e) => row(e, null, [], e.id))}</ul> : null}
      {searching && !error && found === null ? <p className="race-note">กำลังค้นหา…</p> : null}
      {results?.length === 0 && found?.query === query && (query || !suggested.length) ? <p className="race-note">ไม่พบงานวิ่ง</p> : null}
    </div>
    {onAdd ? <button type="button" className="quiet" disabled={disabled} title={reason} onClick={onAdd}>ไม่พบงานนี้ เพิ่มงานวิ่ง</button> : null}
  </div>;
}
