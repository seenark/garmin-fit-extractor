import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import "../../races.css";
import { useOffline } from "../../lib/offline";
import { nextRaceDays } from "../../lib/races/cabinet";
import { dateRange, raceToday } from "../../lib/races/dates";
import { areaName, distanceList } from "../../lib/races/format";
import type { NextRace } from "../../lib/races/types";
import type { Load } from "../dashboard";
import { EventCover } from "./event-cover";
import { EventSheet } from "./event-sheet";

export function NextRaceCard({ next }: { next: Load<NextRace | null> }) {
  return <section className="next-race" data-testid="next-race" aria-label="งานวิ่งที่ใกล้ที่สุด">
    <div className="next-race-body">
      {next.state === "loading" ? <div className="dash-skeleton" role="status" aria-busy="true"><span className="dash-sr">กำลังโหลดงานวิ่ง…</span><i /><i /><i /></div>
        : next.state === "error" ? <p className="next-race-note dash-note" role="alert">โหลดงานวิ่งไม่สำเร็จ ลองรีเฟรชหน้านี้อีกครั้ง</p>
        : next.data ? <Race next={next.data} />
        : <NoRace />}
    </div>
    <Link className="next-race-all" to="/races">ดูงานทั้งหมด</Link>
  </section>;
}

function Race({ next }: { next: NextRace }) {
  const { event } = next;
  const content = <>
    <span aria-hidden="true"><EventCover event={event} size="row" /></span>
    <span className="next-race-text">
      <span className="next-race-name">{event.name}</span>
      <span className="next-race-sub">{dateRange(event.firstDate, event.lastDate)}</span>
      <span className="next-race-sub">{[areaName(event), distanceList(event.distances)].filter(Boolean).join(" · ")}</span>
      <span className="next-race-status">
        <b>{nextRaceDays(next, raceToday())}</b>
        {next.reason === "entered" ? <span className="race-badge">ลงแข่ง</span> : null}
        {next.reason === "near" ? <span className="race-reasons">ใกล้ที่คุณวิ่งบ่อย</span> : null}
      </span>
    </span>
  </>;
  return next.reason === "entered"
    ? <Link className="next-race-link" to="/cabinet/entries/$id" params={{ id: next.entry.id }}>{content}</Link>
    : <Link className="next-race-link" to="/races/$id" params={{ id: event.id }}>{content}</Link>;
}

function NoRace() {
  const { offline, reason } = useOffline();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  return <div className="next-race-note">
    <p>ยังไม่มีงานที่กำลังจะมา</p>
    <button type="button" className="secondary" disabled={offline} title={reason} onClick={() => setAdding(true)}>เพิ่มงานวิ่ง</button>
    {adding ? <EventSheet event={null} preset={{}} onClose={() => setAdding(false)}
      onSaved={(event) => { setAdding(false); if (event) void navigate({ to: "/races/$id", params: { id: event.id } }); }} /> : null}
  </div>;
}
