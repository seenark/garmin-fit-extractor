import { Link, createFileRoute, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useState } from "react";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { decideRaceProposal, hideRaceEvent, listModeratedEvents, listRaceProposals } from "../lib/races/api";
import { dateRange, shortDate } from "../lib/races/dates";
import { distanceLabel, startLabel } from "../lib/races/format";
import { provinceName } from "../lib/races/provinces";
import type { RaceDistance, RaceProposalReview } from "../lib/races/types";
import "../races.css";

export const Route = createFileRoute("/_authenticated/races_/moderate")({
  staticData: { parent: { to: "/calendar", title: "แผนซ้อม", label: "กลับไปแผนซ้อม" } },
  loader: async () => {
    const [proposals, hidden] = await Promise.all([listRaceProposals(), listModeratedEvents("", true)]);
    return { proposals, hidden };
  },
  errorComponent: ModerateError,
  component: ModeratePage,
});

function ModerateError({ error }: ErrorComponentProps) {
  return <div className="page-stack">
    <NavBar title="ดูแลงานวิ่ง" />
    <p className="error" role="alert">{error instanceof ApiError ? formatApiError(error) : "โหลดข้อเสนอไม่สำเร็จ ลองใหม่อีกครั้ง"}</p>
  </div>;
}

const FIELDS: Record<string, string> = {
  name: "ชื่องาน", firstDate: "วันแรก", lastDate: "วันสุดท้าย", province: "จังหวัด", country: "ประเทศ", city: "เมือง", venue: "สถานที่",
  pin: "พิกัด", surface: "เส้นทาง", link: "ลิงก์", coverId: "ภาพปก", distances: "ระยะ",
};

/** One side of a change, in the words the event page uses. */
function Value({ field, value }: { field: string; value: unknown }) {
  if (value === null || value === undefined || value === "") return <span className="race-note">ไม่มี</span>;
  switch (field) {
    case "firstDate":
    case "lastDate": return shortDate(value as string);
    case "province": return provinceName(value as string);
    case "surface": return value === "road" ? "ถนน" : "เทรล";
    case "pin": { const pin = value as { lat: number; lon: number }; return `${pin.lat}, ${pin.lon}`; }
    case "coverId": return <img className="race-diff-image" src={`/api/v2/race-images/${encodeURIComponent(value as string)}`} alt="ภาพปก" />;
    case "distances": return <ul className="race-diff-list">{(value as RaceDistance[]).map((d, i) =>
      <li key={d.id ?? i}>{[d.name, distanceLabel(d.meters), startLabel(d)].filter(Boolean).join(" · ")}</li>)}</ul>;
    default: return String(value);
  }
}

function ModeratePage() {
  const { proposals, hidden } = Route.useLoaderData();
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [confirming, setConfirming] = useState<{ proposal: RaceProposalReview; decision: "approve" | "reject" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(action: () => Promise<unknown>) {
    setConfirming(null); setBusy(true); setError(null);
    try { await action(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง"); }
    // Either way the list may have moved on: someone else decided, or the event is gone.
    finally { await router.invalidate(); setBusy(false); }
  }
  const writes = { disabled: busy || offline, title: reason };

  return <div className="page-stack race-page">
    <NavBar title="ดูแลงานวิ่ง" />
    <LargeTitle title="ดูแลงานวิ่ง" />
    {error ? <p className="error" role="alert">{error}</p> : null}

    <section data-testid="race-proposals" aria-labelledby="race-proposals-title">
      <h2 id="race-proposals-title" className="race-label">ข้อเสนอรอตรวจ ({proposals.length})</h2>
      {proposals.length === 0 ? <p className="race-note">ไม่มีข้อเสนอรอตรวจ</p> : null}
      <ul className="race-proposals">
        {proposals.map((proposal) => <li key={proposal.id}>
          <article aria-label={`${proposal.kind === "delete" ? "เสนอลบ" : "เสนอแก้ไข"} ${proposal.event.name}`}>
            <h3><Link className="tap-row" to="/races/$id" params={{ id: proposal.event.id }}>{proposal.event.name}</Link></h3>
            <p className="race-row-sub">{[proposal.kind === "delete" ? "เสนอให้ลบ" : "เสนอแก้ไข", dateRange(proposal.event.firstDate, proposal.event.lastDate),
              proposal.proposer ? `${proposal.proposer.displayName ?? ""} ${proposal.proposer.email}`.trim() : null, shortDate(proposal.createdAt.slice(0, 10))].filter(Boolean).join(" · ")}</p>
            {Object.entries(proposal.changes).map(([field, change]) => <dl key={field} className="race-diff">
              <dt>{FIELDS[field] ?? field}</dt>
              <dd><span className="race-diff-side">เดิม</span><Value field={field} value={change.from} /></dd>
              <dd data-new><span className="race-diff-side">ใหม่</span><Value field={field} value={change.to} /></dd>
            </dl>)}
            <div className="race-actions">
              <button type="button" {...writes} onClick={() => (proposal.kind === "delete" ? setConfirming({ proposal, decision: "approve" }) : void act(() => decideRaceProposal(proposal.id, "approve")))}>อนุมัติ</button>
              <button type="button" className="quiet race-danger" {...writes} onClick={() => setConfirming({ proposal, decision: "reject" })}>ไม่อนุมัติ</button>
            </div>
          </article>
        </li>)}
      </ul>
    </section>

    <section aria-labelledby="race-hidden-title">
      <h2 id="race-hidden-title" className="race-label">งานที่ซ่อนไว้ ({hidden.length})</h2>
      {hidden.length === 0 ? <p className="race-note">ไม่มีงานที่ซ่อนไว้</p> : null}
      <ul className="race-lines">
        {hidden.map((event) => <li key={event.id}>
          <Link className="tap-row" to="/races/$id" params={{ id: event.id }}>{event.name}</Link>
          <span className="race-row-sub">{dateRange(event.firstDate, event.lastDate)}</span>
          <button type="button" className="quiet" {...writes} aria-label={`เลิกซ่อน ${event.name}`} onClick={() => void act(() => hideRaceEvent(event.id, false))}>เลิกซ่อน</button>
        </li>)}
      </ul>
    </section>

    {confirming ? <ConfirmDeleteDialog
      title={confirming.decision === "reject" ? "ไม่อนุมัติข้อเสนอนี้?" : "อนุมัติการลบงาน?"}
      description={confirming.decision === "reject" ? `“${confirming.proposal.event.name}” จะคงเดิม` : `“${confirming.proposal.event.name}” จะถูกลบ และกู้คืนไม่ได้`}
      confirmLabel={confirming.decision === "reject" ? "ไม่อนุมัติ" : "อนุมัติการลบ"} busy={busy}
      onConfirm={() => void act(() => decideRaceProposal(confirming.proposal.id, confirming.decision))} onCancel={() => setConfirming(null)} /> : null}
  </div>;
}
