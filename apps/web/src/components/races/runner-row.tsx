// One runner in the cabinet list, and the face that stands for a runner. Parts with no data are left out.
import { Link } from "@tanstack/react-router";
import "../../runners.css";
import { daysUntil, raceToday, shortDate } from "../../lib/races/dates";
import { distanceName, raceTime } from "../../lib/races/format";
import type { CabinetRow, RaceImage } from "../../lib/races/types";
import { EventCover } from "./event-cover";

const TONES = 5;

/** The chosen picture, or the first letter on a colour that follows the cabinet id. */
export function RunnerFace({ id, name, picture }: { id: string; name: string; picture: RaceImage | null }) {
  if (picture) return <img className="runner-face" src={picture.url} alt="" loading="lazy" decoding="async" />;
  const tone = [...id].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) >>> 0, 0) % TONES;
  return <span className="runner-face" data-tone={tone} aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>;
}

/** "วันนี้", "2 วันก่อน": how long ago, counted in Bangkok days. */
function ago(timestamp: string): string {
  const days = -daysUntil(raceToday(new Date(timestamp)));
  if (days <= 0) return "วันนี้";
  if (days === 1) return "เมื่อวาน";
  if (days < 7) return `${days} วันก่อน`;
  if (days < 30) return `${Math.floor(days / 7)} สัปดาห์ก่อน`;
  if (days < 365) return `${Math.floor(days / 30)} เดือนก่อน`;
  return `${Math.floor(days / 365)} ปีก่อน`;
}

export function RunnerRow({ runner }: { runner: CabinetRow }) {
  const counts = [
    runner.finishedCount ? `จบแล้ว ${runner.finishedCount} งาน` : null,
    runner.finishedThisYear ? `ปีนี้ ${runner.finishedThisYear} งาน` : null,
  ].filter(Boolean).join(" · ");
  return <li className="runner-card" data-testid="runner-row">
    <div className="runner-head">
      <RunnerFace id={runner.id} name={runner.name} picture={runner.picture} />
      <div className="runner-who">
        {/* Stretched over the card; the covers sit above it. */}
        <Link className="runner-link" to="/runners/$id" params={{ id: runner.id }}>{runner.name}</Link>
        {counts ? <span className="runner-sub">{counts}</span> : null}
      </div>
      <time className="runner-sub runner-when" dateTime={runner.updatedAt}>{ago(runner.updatedAt)}</time>
    </div>
    {runner.pbs.length ? <ul className="runner-pbs" aria-label="สถิติดีที่สุด">
      {runner.pbs.map((pb) => <li key={pb.label}><span>{distanceName(pb.meters)}</span> <b>{raceTime(pb.timeSeconds)}</b></li>)}
    </ul> : null}
    {runner.covers.length ? <ul className="runner-covers">
      {runner.covers.map((cover) => <li key={cover.entryId}>
        <Link to="/runners/$id/entries/$entryId" params={{ id: runner.id, entryId: cover.entryId }} aria-label={cover.event.name}>
          <EventCover event={cover.event} size="card" src={cover.coverUrl} />
        </Link>
      </li>)}
    </ul> : null}
    {runner.latest ? <p className="runner-sub runner-latest">ล่าสุด: {runner.latest.name} · {shortDate(runner.latest.date)}</p> : null}
  </li>;
}
