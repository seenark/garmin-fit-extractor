// One Race Entry of the runner's own: result, who sees it, and its files.
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import "../cabinet.css";
import { Back } from "../components/back";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { entryCoverUrl, Medal } from "../components/races/cabinet-entry-row";
import { EntryFiles } from "../components/races/entry-files";
import { EntrySheet, STATUS_LABEL } from "../components/races/entry-sheet";
import { EventCover } from "../components/races/event-cover";
import { ApiError } from "../lib/api";
import { previousPath } from "../lib/nav-history";
import { useOffline } from "../lib/offline";
import { deleteRaceEntry, getMyRaces, saveRaceEntry } from "../lib/races/api";
import { daysLeftText, raceFailure, visibilitySentence } from "../lib/races/cabinet";
import { raceToday, shortDate } from "../lib/races/dates";
import { distanceName, placeName, raceTime } from "../lib/races/format";
import type { RaceEntryFields, RaceStatus } from "../lib/races/types";

const HOME_PARENT = { to: "/", title: "วันนี้", label: "กลับไปหน้าแรก" };

export const Route = createFileRoute("/_authenticated/cabinet_/entries/$id")({
  staticData: { parent: { to: "/cabinet", title: "ตู้เหรียญ", label: "กลับไปตู้เหรียญ" } },
  // The cabinet answer holds the entry together with what this page says about it: who can see it and the space used.
  loader: async ({ params }) => {
    const races = await getMyRaces();
    const entry = races.entries.find((e) => e.id === params.id);
    if (!entry) throw new ApiError(404, { code: "NOT_FOUND", message: "Race Entry not found." });
    return { entry, cabinet: races.cabinet, usage: races.usage };
  },
  component: EntryPage,
});

const SWITCHES = [["isPublic", "ให้คนอื่นเห็นการแข่งนี้"], ["showBeforeRace", "ให้เห็นก่อนวันแข่ง"], ["showBib", "ให้เห็นเลข BIB"]] as const;

function EntryPage() {
  const { entry, cabinet, usage } = Route.useLoaderData();
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = raceToday();
  const meters = entry.distance?.meters ?? null;
  // `sync`: resolve only when a load has finished, not at once because one is already running.
  const reload = () => router.invalidate({ sync: true });

  async function save(fields: Partial<RaceEntryFields>) {
    setBusy(true); setError(null);
    try { await saveRaceEntry(entry.id, fields); await reload(); }
    catch (cause) { setError(raceFailure(cause)); }
    finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true); setError(null);
    try {
      await deleteRaceEntry(entry.id);
      await router.navigate({ to: "/cabinet", replace: true });
      await reload();
    } catch (cause) {
      setError(raceFailure(cause, "ลบไม่สำเร็จ ลองใหม่อีกครั้ง"));
      setBusy(false); setDeleting(false);
    }
  }

  const facts = ([
    ["ผล", entry.status === "planned" ? (entry.raceDate >= today ? daysLeftText(entry.raceDate, today) : "ยังไม่ได้บันทึก") : STATUS_LABEL[entry.status]],
    ["เวลา", entry.timeSeconds === null ? null : `${raceTime(entry.timeSeconds)}${entry.timeSource === "watch" ? " (จากนาฬิกา)" : ""}`],
    ["BIB", entry.bib],
    ["อันดับรวม", entry.rankOverall],
    ["อันดับตามเพศ", entry.rankGender],
    ["อันดับกลุ่มอายุ", entry.rankAgeGroup],
  ] as const).filter(([, value]) => value !== null);

  return <div className="page-stack cabinet-page" data-testid="entry-page">
    <NavBar title={entry.event.name} leading={<Back parent={previousPath(router.history) === HOME_PARENT.to ? HOME_PARENT : undefined} />} />
    <EventCover event={entry.event} size="hero" src={entryCoverUrl(entry)} />
    <LargeTitle title={entry.event.name} trailing={entry.status === "finished" ? <Medal meters={meters} /> : null}
      subtitle={[shortDate(entry.raceDate), meters === null ? null : distanceName(meters), placeName(entry.event), entry.isPb ? "PB" : null].filter(Boolean).join(" · ")} />

    <section className="cabinet-section" aria-labelledby="entry-result-title">
      <header className="cabinet-head">
        <h2 id="entry-result-title">ผลการแข่ง</h2>
        <button type="button" className="secondary" disabled={offline} title={reason} onClick={() => setEditing(true)}>แก้ไขผล</button>
      </header>
      <dl className="entry-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {entry.status === "planned" && entry.raceDate <= today ? <div className="cabinet-chips" role="group" aria-label="บันทึกผล">
        {(["finished", "dnf", "dns"] as RaceStatus[]).map((status) => <button key={status} type="button" className="quiet" disabled={busy || offline} title={reason}
          onClick={() => { void save({ status }); }}>{STATUS_LABEL[status]}</button>)}
      </div> : null}
      {entry.raceReplay && entry.activityId ? <Link className="button cabinet-link" to="/extractions/$id/replay" params={{ id: entry.activityId }} search={{ order: "desc" }}>ย้อนเส้นทางงานวิ่ง 3 มิติ</Link> : null}
      <Link className="button secondary cabinet-link" to="/races/$id" params={{ id: entry.event.id }}>ดูงานวิ่ง</Link>
      {entry.activityId ? <Link className="button secondary cabinet-link" to="/extractions/$id" params={{ id: entry.activityId }} search={{ order: "desc" }}>ดูกิจกรรมวิ่ง</Link> : null}
    </section>

    <section className="cabinet-section" aria-labelledby="entry-visibility-title">
      <header className="cabinet-head"><h2 id="entry-visibility-title">ใครเห็นได้</h2></header>
      <p className="visibility-now" role="status">{visibilitySentence(entry, cabinet, today)}</p>
      {SWITCHES.map(([field, label]) => <label key={field} className="switch-row">{label}
        <input type="checkbox" role="switch" checked={entry[field]} disabled={busy || offline} title={reason} onChange={(event) => { void save({ [field]: event.target.checked } as Partial<RaceEntryFields>); }} />
      </label>)}
    </section>

    {error ? <p className="error" role="alert">{error}</p> : null}
    <EntryFiles entry={entry} usage={usage} onChanged={reload} />
    <button type="button" className="danger" disabled={busy || offline} title={reason} onClick={() => setDeleting(true)}>ลบการแข่งนี้</button>

    {editing ? <EntrySheet entry={entry} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); }} /> : null}
    {deleting ? <ConfirmDeleteDialog title="ลบการแข่งนี้" confirmLabel="ลบการแข่ง" busy={busy}
      description={`ผลการแข่งและไฟล์ ${entry.files.length} ไฟล์จะถูกลบและกู้คืนไม่ได้ กิจกรรมวิ่งและงานวิ่งยังอยู่`}
      onConfirm={() => { void remove(); }} onCancel={() => setDeleting(false)} /> : null}
  </div>;
}
