import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import "../shoes.css";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { ShoeEmblem } from "../components/emblem";
import { ShareIconButton } from "../components/share-icon-button";
import { RunIcon } from "../components/run-icon";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";
import { Sheet } from "../components/sheet";
import { ShoeSheet } from "../components/shoe-sheet";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { formatDate, formatKm, formatNumber, formatPaceTick } from "../lib/formatters";
import { useOffline } from "../lib/offline";
import { weightedPace } from "../lib/shoe-card/pace";
import { deleteShoe, getShoe, saveShoe } from "../lib/shoes-api";

export const Route = createFileRoute("/_authenticated/shoes_/$id")({
  staticData: { parent: { to: "/shoes", title: "รองเท้า", label: "กลับไปรองเท้า" } },
  loader: ({ params }) => getShoe(params.id),
  component: ShoeDetailPage,
});

type Panel = "actions" | "edit" | "delete" | null;

function ShoeDetailPage() {
  const shoe = Route.useLoaderData();
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, after: () => Promise<unknown>, failure: string) {
    setBusy(true); setError(null);
    try { await action(); await after(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : failure); setBusy(false); setPanel(null); }
  }
  const toggleRetired = () => { setPanel(null); return run(
    () => saveShoe({ brand: shoe.brand, model: shoe.model, nickname: shoe.nickname, size: shoe.size, startingDistanceMeters: shoe.startingDistanceMeters, retired: !shoe.retired }, shoe.id),
    async () => { await router.invalidate(); setBusy(false); },
    "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง"); };
  const remove = () => run(() => deleteShoe(shoe.id), async () => { await router.invalidate(); await router.navigate({ to: "/shoes" }); }, "ลบรองเท้าไม่สำเร็จ ลองใหม่อีกครั้ง");

  const own = shoe.totalDistanceMeters - shoe.startingDistanceMeters;
  const averagePace = weightedPace(shoe.activities);
  const subtitle = [shoe.nickname ? `${shoe.brand} ${shoe.model}` : null, shoe.size ? `ไซส์ ${shoe.size}` : null, shoe.retired ? "เลิกใช้แล้ว" : null].filter(Boolean).join(" · ");

  return <div className="page-stack shoes-page">
    <NavBar title={shoe.displayName} actions={<>
      <ShareIconButton onClick={() => { void router.navigate({ to: "/shoes/$id/share", params: { id: shoe.id } }); }} />
      <button type="button" className="quiet shoe-nav-more" aria-label="เพิ่มเติม" aria-haspopup="dialog" onClick={() => setPanel("actions")}>•••</button>
    </>} />
    <LargeTitle title={shoe.displayName} subtitle={subtitle || undefined} trailing={<ShoeEmblem shoeId={shoe.id} photoUrl={shoe.photoUrl} size="lg" />} />
    <div className="shoe-big" data-testid="shoe-detail">
      <span className="shoe-total" data-testid="shoe-total">{formatKm(shoe.totalDistanceMeters)} <small>กม.</small></span>
    </div>
    <div className="shoe-stats" data-testid="shoe-stats">
      <div className="shoe-stat"><p className="shoe-stat-label">ใช้ไปแล้ว</p><p className="shoe-stat-value">{shoe.activityCount} <small>กิจกรรม</small></p></div>
      <div className="shoe-stat"><p className="shoe-stat-label">ระยะเฉลี่ย</p><p className="shoe-stat-value">{shoe.activityCount ? formatNumber(own / shoe.activityCount / 1000) : "—"} <small>กม.</small></p></div>
      <div className="shoe-stat"><p className="shoe-stat-label">เพซเฉลี่ย</p><p className="shoe-stat-value">{formatPaceTick(averagePace)} <small>/กม.</small></p></div>
      <div className="shoe-stat"><p className="shoe-stat-label">ใช้ล่าสุด</p><p className="shoe-stat-value">{shoe.lastUsedDate ? formatDate(shoe.lastUsedDate) : "—"}</p></div>
    </div>
    {error ? <p className="error" role="alert">{error}</p> : null}
    <section className="shoe-section" aria-label="กิจกรรมที่ใช้รองเท้าคู่นี้">
      <div className="shoe-section-head"><h2>Run กับคู่นี้</h2><span className="shoe-section-note">{shoe.activities.length} ครั้ง</span></div>
      {shoe.activities.length === 0 ? <p className="shoe-empty">ยังไม่มีกิจกรรมที่ใช้รองเท้าคู่นี้</p> : <ul className="shoe-rows" data-testid="shoe-activities">
        {shoe.activities.map(a => <li key={a.id}>
          <Link className="shoe-row" to="/extractions/$id" params={{ id: a.id }} search={{ order: "desc" }}>
            <RunIcon run={a} />
            <span className="shoe-row-body">
              <span className="shoe-row-text">
                <span className="shoe-row-title">{a.localDate ? formatDate(a.localDate) : a.startTime}</span>
                {a.summary.averagePaceSecondsPerKm === null ? null : <span className="shoe-row-sub">{formatPaceTick(a.summary.averagePaceSecondsPerKm)} /กม.</span>}
              </span>
              <span className="shoe-total">{a.distanceMeters === null ? "—" : formatNumber(a.distanceMeters / 1000)} <small>กม.</small></span>
              <span className="shoe-row-chev" aria-hidden="true">›</span>
            </span>
          </Link>
        </li>)}
      </ul>}
    </section>
    {panel === "actions" ? <Sheet title={shoe.displayName} onClose={() => setPanel(null)} testId="shoe-actions">
      <ul className="shoe-sheet-list">
        <li><button type="button" className="shoe-row" disabled={offline} title={reason} onClick={() => setPanel("edit")}><span className="shoe-row-body"><span className="shoe-row-text"><span className="shoe-row-title">แก้ไข</span></span></span></button></li>
        <li><button type="button" className="shoe-row" disabled={busy || offline} title={reason} onClick={() => { void toggleRetired(); }}><span className="shoe-row-body"><span className="shoe-row-text"><span className="shoe-row-title">{shoe.retired ? "กลับมาใช้" : "เลิกใช้"}</span></span></span></button></li>
        <li><button type="button" className="shoe-row shoe-danger" disabled={busy || offline} title={reason} onClick={() => setPanel("delete")}><span className="shoe-row-body"><span className="shoe-row-text"><span className="shoe-row-title">ลบรองเท้า</span></span></span></button></li>
      </ul>
    </Sheet> : null}
    {panel === "edit" ? <ShoeSheet shoe={shoe} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); void router.invalidate(); }} /> : null}
    {panel === "delete" ? <ConfirmDeleteDialog title="ลบรองเท้า"
      description={`การลบ ${shoe.displayName} จะลบการใช้งานรองเท้า ${shoe.usageCount} รายการออกจากกิจกรรม และกู้คืนไม่ได้`}
      confirmLabel="ลบรองเท้า" busy={busy} onConfirm={() => { void remove(); }} onCancel={() => setPanel(null)} /> : null}
  </div>;
}
