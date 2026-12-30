// The only way a Race Event's cover is drawn: its image shown whole over a blurred fill of itself, or, without one,
// a paper card made from the event's name, date, place and distances.
import "../../races.css";
import { dateRange, dayOfMonth, shortMonth } from "../../lib/races/dates";
import { areaName, distanceList } from "../../lib/races/format";
import type { RaceEvent } from "../../lib/races/types";

const TONES = 6;
/** The same event always gets the same paper. */
const tone = (id: string) => [...id].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) >>> 0, 0) % TONES;

export function EventCover({ event, size, src }: { event: RaceEvent; size: "row" | "card" | "hero"; src?: string | null }) {
  const image = src ?? event.cover?.url;
  if (image) {
    return <div className="race-cover" data-size={size} data-testid="event-cover">
      <img className="race-cover-fill" src={image} alt="" aria-hidden="true" />
      <img className="race-cover-image" src={image} alt={`ภาพปก ${event.name}`} loading={size === "hero" ? undefined : "lazy"} decoding="async" />
    </div>;
  }
  const dates = dateRange(event.firstDate, event.lastDate);
  const area = areaName(event);
  const distances = distanceList(event.distances);
  return <div className="race-cover race-drawn" data-size={size} data-tone={tone(event.id)} data-testid="event-cover" role="img"
    aria-label={[event.name, dates, area, distances].filter(Boolean).join(" · ")}>
    <svg className="race-drawn-hills" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      <path className="race-drawn-far" d="M0 24 C14 10 26 12 40 22 C56 33 68 6 84 10 C92 12 97 18 100 20 L100 40 L0 40 Z" />
      <path className="race-drawn-near" d="M0 34 C18 24 34 28 50 33 C66 38 82 22 100 28 L100 40 L0 40 Z" />
    </svg>
    {size === "row"
      ? <span className="race-drawn-text" aria-hidden="true"><b className="race-drawn-day">{dayOfMonth(event.firstDate)}</b><span>{shortMonth(event.firstDate)}</span></span>
      : <span className="race-drawn-text" aria-hidden="true">
        <span className="race-drawn-date">{dates}</span>
        <span className="race-drawn-name">{event.name}</span>
        {area ? <span>{area}</span> : null}
        {distances ? <span className="race-drawn-distances">{distances}</span> : null}
      </span>}
  </div>;
}
