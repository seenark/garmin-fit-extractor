// One race on the cabinet shelf, and the personal bests above it. Used for the runner's own cabinet and for others'.
import { Link } from "@tanstack/react-router";
import "../../cabinet.css";
import { daysLeftText, medalTone, splitEntries } from "../../lib/races/cabinet";
import { raceToday, shortDate } from "../../lib/races/dates";
import { distanceName, raceTime } from "../../lib/races/format";
import type { RaceEntry, RacePb, SeenEntry } from "../../lib/races/types";
import { EventCover } from "./event-cover";

/** The runner's own photo for a race: the file they chose, or the one the server picked for others. */
export function entryCoverUrl(entry: RaceEntry | SeenEntry): string | null {
  if ("coverUrl" in entry) return entry.coverUrl;
  return entry.files.find((file) => file.id === entry.coverFileId)?.url ?? null;
}

/** The medal of a finished race, in its distance's colour. */
export function Medal({ meters }: { meters: number | null }) {
  const name = meters === null ? null : distanceName(meters);
  return <span className="medal" data-tone={medalTone(meters)} role="img" aria-label={name === null ? "เหรียญ" : `เหรียญ ${name}`}>
    <span aria-hidden="true">{name ?? "★"}</span>
  </span>;
}

export function EntryRow({ entry, to }: { entry: RaceEntry | SeenEntry; to: string }) {
  const today = raceToday();
  const upcoming = splitEntries([entry], today).upcoming.length > 0;
  const meters = entry.distance?.meters ?? null;
  const result = upcoming ? daysLeftText(entry.raceDate, today)
    : entry.status === "dnf" ? "DNF · ไม่จบการแข่ง"
    : entry.status === "dns" ? "DNS · ไม่ได้ลงวิ่ง"
    : entry.status === "planned" ? "ยังไม่ได้บันทึกผล"
    : entry.timeSeconds === null ? "จบการแข่ง" : raceTime(entry.timeSeconds);
  return <Link className="cabinet-slot" to={to} data-testid="race-entry-row" data-status={entry.status}>
    {entry.status === "finished" ? <span className="cabinet-slot-medal"><Medal meters={meters} /></span> : null}
    <span className="cabinet-slot-cover" aria-hidden="true"><EventCover event={entry.event} size="row" src={entryCoverUrl(entry)} /></span>
    <span className="cabinet-slot-text">
      <span className="cabinet-slot-name">{entry.event.name}</span>
      <span className="cabinet-slot-sub">{[shortDate(entry.raceDate), meters === null ? null : distanceName(meters)].filter(Boolean).join(" · ")}</span>
      <span className="cabinet-slot-result">{result}{entry.isPb ? <b className="cabinet-pb-tag">PB</b> : null}</span>
    </span>
  </Link>;
}

/** Best time per distance. With `href` each plaque opens the race it was set at. */
export function PbShelf({ pbs, href }: { pbs: RacePb[]; href?: (entryId: string) => string }) {
  if (pbs.length === 0) return null;
  return <section className="cabinet-section" aria-label="สถิติดีที่สุดแต่ละระยะ">
    <header className="cabinet-head"><h2>PB</h2></header>
    <ul className="pb-shelf" data-testid="cabinet-pbs">
    {pbs.map((pb) => {
      const body = <><span className="pb-plaque-label">{distanceName(pb.meters)}</span><span className="pb-plaque-time">{raceTime(pb.timeSeconds)}</span></>;
      return <li key={pb.label} data-tone={medalTone(pb.meters)}>
        {href ? <Link className="pb-plaque" to={href(pb.entryId)}>{body}</Link> : <span className="pb-plaque">{body}</span>}
      </li>;
    })}
    </ul>
  </section>;
}
