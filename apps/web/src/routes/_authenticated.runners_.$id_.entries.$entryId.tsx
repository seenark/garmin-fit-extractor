import { Link, createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import "../runners.css";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { EventCover } from "../components/races/event-cover";
import { PhotoViewer } from "../components/races/photo-viewer";
import { formatPaceTick } from "../lib/formatters";
import { getSeenEntry } from "../lib/races/api";
import { shortDate } from "../lib/races/dates";
import { areaName, distanceName, raceTime } from "../lib/races/format";
import type { RaceFileCategory, RaceStatus } from "../lib/races/types";

export const Route = createFileRoute("/_authenticated/runners_/$id_/entries/$entryId")({
  staticData: { parent: { to: "/runners/$id", title: "นักวิ่ง", label: "กลับไปหน้านักวิ่ง" } },
  loader: ({ params }) => getSeenEntry(params.id, params.entryId),
  component: SeenEntryPage,
});

const STATUS: Record<RaceStatus, string> = { planned: "กำลังจะแข่ง", finished: "จบ", dnf: "ไม่จบ (DNF)", dns: "ไม่ได้ลง (DNS)" };
const CATEGORY: Record<RaceFileCategory, string> = { photo: "รูป", certificate: "ใบประกาศ", document: "เอกสารก่อนแข่ง" };

function SeenEntryPage() {
  const entry = Route.useLoaderData();
  const [viewing, setViewing] = useState<number | null>(null);
  const images = entry.files.filter((file) => file.contentType.startsWith("image/"));
  const documents = entry.files.filter((file) => !file.contentType.startsWith("image/"));
  const results: [string, string | number | null][] = [
    ["ระยะ", entry.distance ? (entry.distance.name ?? distanceName(entry.distance.meters)) : null],
    ["ผล", STATUS[entry.status]],
    [entry.timeSource === "watch" ? "เวลา (จากนาฬิกา)" : "เวลาทางการ", entry.timeSeconds === null ? null : raceTime(entry.timeSeconds)],
    ["เพซ", entry.paceSecondsPerKm === null ? null : `${formatPaceTick(entry.paceSecondsPerKm)} /กม.`],
    ["อันดับรวม", entry.rankOverall],
    ["อันดับตามเพศ", entry.rankGender],
    ["อันดับตามรุ่นอายุ", entry.rankAgeGroup],
    ["BIB", entry.bib],
  ];
  return <div className="page-stack runners-page" data-testid="runner-entry">
    <NavBar title={entry.event.name} />
    <LargeTitle title={entry.event.name} subtitle={[shortDate(entry.raceDate), areaName(entry.event)].filter(Boolean).join(" · ")} trailing={null} />
    <EventCover event={entry.event} size="hero" src={entry.coverUrl} />
    {entry.isPb ? <p className="runner-badge">สถิติดีที่สุด (PB)</p> : null}
    <dl className="runner-results">
      {results.filter(([, value]) => value !== null).map(([label, value]) => <div key={label}>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>)}
    </dl>
    <Link className="button secondary" to="/races/$id" params={{ id: entry.event.id }}>ดูงานวิ่ง</Link>
    {images.length ? <ul className="runner-photos">
      {images.map((file, index) => <li key={file.id}>
        <button type="button" aria-label={`เปิด${CATEGORY[file.category]} ${index + 1}`} onClick={() => setViewing(index)}>
          <img src={file.url} alt="" loading="lazy" decoding="async" />
        </button>
      </li>)}
    </ul> : null}
    {documents.length ? <ul className="runner-documents">
      {documents.map((file, index) => <li key={file.id}>
        <a href={file.url} target="_blank" rel="noopener">{CATEGORY[file.category]} (PDF) {index + 1}</a>
      </li>)}
    </ul> : null}
    {viewing === null ? null : <PhotoViewer files={images} index={viewing} onClose={() => setViewing(null)} />}
  </div>;
}
