// Race Events on the calendar: the flag on a day, and the day's events under its plan.
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import "../../races.css";
import { areaName, distanceList } from "../../lib/races/format";
import type { CalendarRaceEvent, RaceEvent } from "../../lib/races/types";
import { EventCover } from "./event-cover";

const SHOWN = 3;

/** What a day's cell says about its races. */
export interface DayRaces { count: number; mine: boolean }

/** A pennant on a day that has Race Events, apart from the plan's dots; filled in the accent when the runner is entered. */
export const RaceFlag = ({ races }: { races: DayRaces }) =>
  <svg className="race-flag" data-mine={races.mine || undefined} data-testid="race-flag" viewBox="0 0 10 12" width="10" height="12" aria-hidden="true"><path d="M1.5 11.5V1.2" /><path d="M1.5 1.5H9L7 4l2 2.5H1.5Z" /></svg>;

/** Said after the day's own label. */
export const raceFlagLabel = (races: DayRaces) => (races.count ? ` มีงานวิ่ง ${races.count} งาน${races.mine ? " รวมงานที่คุณลงแข่ง" : ""}` : "");

export function EventRow({ event, dates }: { event: RaceEvent & { mine: boolean }; dates?: string }) {
  return <Link className="race-row" data-mine={event.mine || undefined} to="/races/$id" params={{ id: event.id }}>
    <span aria-hidden="true"><EventCover event={event} size="row" /></span>
    <span className="race-row-text">
      <span className="race-row-title">{event.name}</span>
      {dates ? <span className="race-row-sub">{dates}</span> : null}
      <span className="race-row-sub">{[areaName(event), distanceList(event.distances)].filter(Boolean).join(" · ")}</span>
      {event.mine ? <span className="race-badge">ลงแข่ง</span> : null}
    </span>
    <span className="race-chev" aria-hidden="true">›</span>
  </Link>;
}

/** `events` arrive already ordered: entered first, then nearby, then by name. */
export function DayEvents({ events }: { events: CalendarRaceEvent[] }) {
  const [all, setAll] = useState(false);
  if (events.length === 0) return null;
  return <section className="race-day" data-testid="day-races" aria-labelledby="day-races-title">
    <h3 id="day-races-title">งานวิ่งวันนี้</h3>
    <ul className="race-rows">
      {(all ? events : events.slice(0, SHOWN)).map((event) => <li key={event.id}><EventRow event={event} /></li>)}
    </ul>
    {!all && events.length > SHOWN ? <button type="button" className="quiet race-all" onClick={() => setAll(true)}>ดูทั้งหมด ({events.length})</button> : null}
  </section>;
}
