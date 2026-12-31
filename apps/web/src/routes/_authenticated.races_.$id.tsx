import { Link, createFileRoute, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Back } from "../components/back";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { RunActionsMenu } from "../components/run-actions-menu";
import { Sheet } from "../components/sheet";
import { EventCover } from "../components/races/event-cover";
import { EventPicker } from "../components/races/event-picker";
import { EventSheet } from "../components/races/event-sheet";
import { eventParent, RACES_PARENT } from "../lib/back";
import { previousPath } from "../lib/nav-history";
import { useOffline } from "../lib/offline";
import { addRaceEntry, deleteRaceEvent, getRaceEvent, hideRaceEvent, mergeRaceEvent, restoreRaceEvent, reviewRaceEvent } from "../lib/races/api";
import { raceFailure } from "../lib/races/cabinet";
import { dateRange, shortDate } from "../lib/races/dates";
import { areaName, distanceLabel, distanceList, placeName, raceTime, startLabel } from "../lib/races/format";
import type { RaceEvent, RaceEventReview, RaceHistoryRow, RaceProposal, RaceStatus } from "../lib/races/types";
import "../races.css";

export const Route = createFileRoute("/_authenticated/races_/$id")({
  staticData: { parent: RACES_PARENT },
  loader: ({ params }) => getRaceEvent(params.id),
  errorComponent: EventError,
  component: EventPage,
});

/** Read once: live history has already moved on while this page is leaving. */
function EventBack({ date }: { date?: string }) {
  const router = useRouter();
  const [parent] = useState(() => eventParent(previousPath(router.history)));
  return <Back parent={parent} search={parent.to === "/calendar" ? { date } : undefined} />;
}

function EventError({ error }: ErrorComponentProps) {
  return <div className="page-stack">
    <NavBar title="งานวิ่ง" leading={<EventBack />} />
    <p className="error" role="alert">{raceFailure(error, "โหลดงานวิ่งไม่สำเร็จ ลองใหม่อีกครั้ง")}</p>
  </div>;
}

const STATUS: Record<RaceStatus, string> = { planned: "กำลังจะแข่ง", finished: "จบ", dnf: "ไม่จบ", dns: "ไม่ได้ลงวิ่ง" };
const PROPOSAL: Record<RaceProposal["status"], string> = { pending: "รอผู้ดูแลตรวจ", approved: "ได้รับอนุมัติแล้ว", rejected: "ไม่ได้รับอนุมัติ" };
const ACTION: Record<RaceHistoryRow["action"], string> = { added: "เพิ่มงาน", edited: "แก้ไข", hidden: "ซ่อน", restored: "เลิกซ่อน", merged: "รวมงาน", reverted: "กู้คืนเวอร์ชันเก่า" };
const at = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short" });

type Panel =
  | { kind: "edit" } | { kind: "distance" } | { kind: "delete" } | { kind: "hide" } | { kind: "merge" }
  | { kind: "merging"; into: RaceEvent } | { kind: "restore"; row: RaceHistoryRow };

function EventPage() {
  const { event, entry, canEditDirectly, canModerate, proposal, runners } = Route.useLoaderData();
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [review, setReview] = useState<RaceEventReview | null>(null);

  // Who added the event, whether it is hidden and its history: moderators only, asked again after every change.
  useEffect(() => {
    if (!canModerate) return;
    let current = true;
    reviewRaceEvent(event.id).then(
      (answer) => { if (current) setReview(answer); },
      (cause) => { if (current) setError(raceFailure(cause, "โหลดข้อมูลผู้ดูแลไม่สำเร็จ")); },
    );
    return () => { current = false; };
  }, [canModerate, event]);
  const moderated = review?.event.id === event.id ? review : null;

  async function act(action: () => Promise<void>) {
    setPanel(null); setBusy(true); setError(null); setNotice(null);
    try { await action(); }
    catch (cause) {
      setError(raceFailure(cause, "ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง"));
      await router.invalidate();
    }
    finally { setBusy(false); }
  }
  const openEntry = (id: string) => router.navigate({ to: "/cabinet/entries/$id", params: { id } });
  const join = (distanceId: string | null) => act(async () => {
    const added = await addRaceEntry(event.id, distanceId ? { distanceId } : {});
    await openEntry(added.id);
  });
  const remove = () => act(async () => {
    const done = await deleteRaceEvent(event.id);
    if (done.result !== "deleted") { await router.invalidate(); return; }
    await router.navigate({ to: "/races", replace: true });
  });
  const hide = (hidden: boolean) => act(async () => { await hideRaceEvent(event.id, hidden); await router.invalidate(); });
  const merge = (into: RaceEvent) => act(async () => {
    const { event: survivor, conflicts } = await mergeRaceEvent(event.id, into.id);
    await router.navigate({ to: "/races/$id", params: { id: survivor.id }, replace: true });
    setNotice(conflicts ? `รวมงานแล้ว มีข้อมูลต่างกัน ${conflicts} รายการ เก็บค่าของงานนี้ไว้` : "รวมงานแล้ว");
  });
  const restore = (row: RaceHistoryRow) => act(async () => { await restoreRaceEvent(event.id, row.id); await router.invalidate(); setNotice("กู้คืนแล้ว"); });

  const writes = { disabled: busy || offline, title: reason };
  const surface = event.surface === "road" ? "ถนน" : event.surface === "trail" ? "เทรล" : null;

  return <div className="page-stack race-page" data-testid="event-page">
    <NavBar title={event.name} leading={<EventBack date={event.firstDate} />} actions={<RunActionsMenu title="จัดการงานวิ่ง" testId="event-actions-sheet" items={[
      { key: "edit", label: canEditDirectly ? "แก้ไขงาน" : "เสนอแก้ไข", onSelect: () => setPanel({ kind: "edit" }), ...writes },
      { key: "delete", label: canEditDirectly ? "ลบงาน" : "เสนอให้ลบ", onSelect: () => setPanel({ kind: "delete" }), danger: true, ...writes },
    ]} />} />
    <EventCover key={event.id} event={event} size="hero" />
    <LargeTitle title={event.name} subtitle={[dateRange(event.firstDate, event.lastDate), surface].filter(Boolean).join(" · ")} />

    <p className="race-place">{placeName(event)}
      {event.pin ? <a className="tap-row" href={`https://www.google.com/maps/search/?api=1&query=${event.pin.lat},${event.pin.lon}`} target="_blank" rel="noopener noreferrer">เปิดแผนที่จุดปล่อยตัว</a> : null}
      {event.link ? <a className="tap-row" href={event.link} target="_blank" rel="noopener noreferrer">เว็บไซต์งาน</a> : null}
    </p>

    <section aria-labelledby="race-distances-title">
      <h2 id="race-distances-title" className="race-label">ระยะแข่ง</h2>
      <ul className="race-lines">
        {event.distances.map((d) => <li key={d.id}>
          <b>{distanceLabel(d.meters)}</b>
          <span className="race-row-sub">{[d.name, startLabel(d)].filter(Boolean).join(" · ")}</span>
        </li>)}
      </ul>
    </section>

    {notice ? <p className="race-note" role="status">{notice}</p> : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
    {proposal ? <p className="race-proposal" data-status={proposal.status} role="status">ข้อเสนอ{proposal.kind === "delete" ? "ลบงาน" : "แก้ไข"}ของคุณ: {PROPOSAL[proposal.status]}</p> : null}

    <div className="race-actions">
      {entry
        ? <Link className="button" to="/cabinet/entries/$id" params={{ id: entry.id }}>ดูการแข่งของฉัน</Link>
        : <button type="button" {...writes} aria-busy={busy} onClick={() => { if (event.distances.length > 1) setPanel({ kind: "distance" }); else void join(event.distances[0]?.id ?? null); }}>ลงแข่งงานนี้</button>}
    </div>

    {runners.length ? <section aria-labelledby="race-runners-title">
      <h2 id="race-runners-title" className="race-label">นักวิ่งในงานนี้</h2>
      <ul className="race-rows">
        {runners.map((runner, i) => <li key={`${runner.cabinetId}-${i}`}>
          <Link className="race-row" to="/runners/$id" params={{ id: runner.cabinetId }}>
            {runner.pictureUrl ? <img className="race-face" src={runner.pictureUrl} alt="" /> : <span className="race-face" aria-hidden="true">{Array.from(runner.name)[0]}</span>}
            <span className="race-row-text">
              <span className="race-row-title">{runner.name}</span>
              <span className="race-row-sub">{[runner.distanceMeters === null ? null : distanceLabel(runner.distanceMeters), runner.timeSeconds === null ? null : raceTime(runner.timeSeconds), STATUS[runner.status]].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="race-chev" aria-hidden="true">›</span>
          </Link>
        </li>)}
      </ul>
    </section> : null}

    {canModerate ? <section className="race-moderate" aria-labelledby="race-tools-title">
      <h2 id="race-tools-title" className="race-label">เครื่องมือผู้ดูแล</h2>
      {moderated ? <p className="race-note">{[moderated.hidden ? "งานนี้ถูกซ่อนอยู่" : null, moderated.adder ? `เพิ่มโดย ${moderated.adder.displayName ?? ""} ${moderated.adder.email}` : null].filter(Boolean).join(" · ")}</p> : null}
      <div className="race-actions">
        {moderated ? <button type="button" className="secondary" {...writes} onClick={() => (moderated.hidden ? void hide(false) : setPanel({ kind: "hide" }))}>{moderated.hidden ? "เลิกซ่อน" : "ซ่อนงาน"}</button> : null}
        <button type="button" className="secondary" {...writes} onClick={() => setPanel({ kind: "merge" })}>รวมกับงานอื่น</button>
        <Link className="button quiet" to="/races/moderate">ข้อเสนอรอตรวจ</Link>
      </div>
      {moderated?.history.length ? <details className="race-more">
        <summary>ประวัติการแก้ไข ({moderated.history.length})</summary>
        <ul className="race-lines">
          {moderated.history.map((row) => <li key={row.id}>
            <b>{ACTION[row.action]}</b>
            <span className="race-row-sub">{[at.format(new Date(row.at)), row.byAdmin ? "Admin" : row.actor ? row.actor.displayName ?? row.actor.email : null].filter(Boolean).join(" · ")}</span>
            <span className="race-row-sub">{[row.snapshot.name, shortDate(row.snapshot.firstDate), areaName({ province: row.snapshot.province ?? null, city: row.snapshot.city ?? null, country: row.snapshot.country ?? null }), distanceList(row.snapshot.distances)].filter(Boolean).join(" · ")}</span>
            <button type="button" className="quiet" {...writes} aria-label={`กู้คืนเวอร์ชันเมื่อ ${at.format(new Date(row.at))}`} onClick={() => setPanel({ kind: "restore", row })}>กู้คืนเวอร์ชันนี้</button>
          </li>)}
        </ul>
      </details> : null}
    </section> : null}

    {panel?.kind === "edit" ? <EventSheet event={event} preset={{}} onClose={() => { setPanel(null); void router.invalidate(); }} onSaved={(saved) => {
      setPanel(null); setError(null); setNotice(saved ? "บันทึกแล้ว" : "ส่งข้อเสนอแล้ว"); void router.invalidate();
    }} /> : null}
    {panel?.kind === "distance" ? <Sheet title="เลือกระยะที่ลงแข่ง" onClose={() => setPanel(null)} testId="race-distance-sheet">
      <div className="race-chips">
        {event.distances.map((d) => <button key={d.id} type="button" className="race-chip" {...writes} onClick={() => void join(d.id)}>{[d.name, distanceLabel(d.meters)].filter(Boolean).join(" ")}</button>)}
      </div>
    </Sheet> : null}
    {panel?.kind === "delete" ? <ConfirmDeleteDialog title={canEditDirectly ? "ลบงานวิ่งนี้?" : "เสนอให้ลบงานวิ่งนี้?"}
      description={canEditDirectly ? `“${event.name}” จะหายจากปฏิทินของทุกคน และกู้คืนไม่ได้` : `ผู้ดูแลจะตรวจก่อน “${event.name}” ยังอยู่จนกว่าจะอนุมัติ`}
      confirmLabel={canEditDirectly ? "ลบงาน" : "ส่งข้อเสนอ"} busy={busy} onConfirm={() => void remove()} onCancel={() => setPanel(null)} /> : null}
    {panel?.kind === "hide" ? <ConfirmDeleteDialog title="ซ่อนงานวิ่งนี้?" description={`“${event.name}” จะหายจากปฏิทินและการค้นหา คนที่ลงแข่งไว้ยังเห็น`}
      confirmLabel="ซ่อนงาน" busy={busy} onConfirm={() => void hide(true)} onCancel={() => setPanel(null)} /> : null}
    {panel?.kind === "merge" ? <Sheet title="รวมงานนี้เข้ากับ" onClose={() => setPanel(null)} testId="race-merge-sheet">
      <EventPicker around={event.firstDate} suggestions={[]} meters={null} eventOnly exclude={event.id} busy={busy} onPick={(into) => setPanel({ kind: "merging", into })} />
    </Sheet> : null}
    {panel?.kind === "merging" ? <ConfirmDeleteDialog title="รวมงานซ้ำ?"
      description={`“${event.name}” (${dateRange(event.firstDate, event.lastDate)}) จะถูกรวมเข้ากับ “${panel.into.name}” (${dateRange(panel.into.firstDate, panel.into.lastDate)}) การแข่ง ไฟล์ และรันทั้งหมดย้ายไปที่ “${panel.into.name}” ย้อนกลับไม่ได้`}
      confirmLabel="รวมงาน" busy={busy} onConfirm={() => void merge(panel.into)} onCancel={() => setPanel(null)} /> : null}
    {panel?.kind === "restore" ? <ConfirmDeleteDialog title="กู้คืนเวอร์ชันนี้?" description={`ข้อมูลของ “${event.name}” จะกลับเป็นของ ${at.format(new Date(panel.row.at))}`}
      confirmLabel="กู้คืน" busy={busy} onConfirm={() => void restore(panel.row)} onCancel={() => setPanel(null)} /> : null}
  </div>;
}
