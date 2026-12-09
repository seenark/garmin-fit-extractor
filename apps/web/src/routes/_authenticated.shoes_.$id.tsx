import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import "../shoes.css";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";
import { ShoeSheet } from "../components/shoe-sheet";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { formatDate, formatKm, formatNumber } from "../lib/formatters";
import { useOffline } from "../lib/offline";
import { deleteShoe, getShoe, saveShoe } from "../lib/shoes-api";

export const Route = createFileRoute("/_authenticated/shoes_/$id")({
  staticData: { parent: { to: "/shoes", title: "รองเท้า", label: "กลับไปรองเท้า" } },
  loader: ({ params }) => getShoe(params.id),
  component: ShoeDetailPage,
});

function ShoeDetailPage() {
  const shoe = Route.useLoaderData();
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, after: () => Promise<unknown>, failure: string) {
    setBusy(true); setError(null);
    try { await action(); await after(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : failure); setBusy(false); setConfirming(false); }
  }
  const toggleRetired = () => run(
    () => saveShoe({ brand: shoe.brand, model: shoe.model, nickname: shoe.nickname, size: shoe.size, startingDistanceMeters: shoe.startingDistanceMeters, retired: !shoe.retired }, shoe.id),
    async () => { await router.invalidate(); setBusy(false); },
    "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
  const remove = () => run(() => deleteShoe(shoe.id), async () => { await router.invalidate(); await router.navigate({ to: "/shoes" }); }, "ลบรองเท้าไม่สำเร็จ ลองใหม่อีกครั้ง");

  return <div className="page-stack shoes-page">
    <NavBar title={shoe.displayName} actions={<button type="button" className="secondary" onClick={() => setEditing(true)}>แก้ไข</button>} />
    <LargeTitle title={shoe.displayName} subtitle={shoe.retired ? "เลิกใช้แล้ว" : undefined} />
    <section className="card shoe-stats" data-testid="shoe-detail">
      {shoe.nickname ? <p>{shoe.brand} {shoe.model}</p> : null}
      <span className="shoe-total" data-testid="shoe-total">{formatKm(shoe.totalDistanceMeters)} กม.</span>
      <p data-testid="shoe-stats">{shoe.activityCount} กิจกรรม{shoe.lastUsedDate ? ` · ล่าสุด ${formatDate(shoe.lastUsedDate)}` : ""}</p>
      <div className="dialog-actions">
        <button type="button" className="secondary" disabled={busy || offline} title={reason} onClick={() => { void toggleRetired(); }}>{shoe.retired ? "กลับมาใช้" : "เลิกใช้"}</button>
        <button type="button" className="danger" disabled={busy || offline} title={reason} onClick={() => setConfirming(true)}>ลบรองเท้า</button>
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
    </section>
    <section className="card card-list" aria-label="กิจกรรมที่ใช้รองเท้าคู่นี้">
      {shoe.activities.length === 0 ? <p className="muted">ยังไม่มีกิจกรรมที่ใช้รองเท้าคู่นี้</p> : <ul className="runs-list" data-testid="shoe-activities">
        {shoe.activities.map(a => <li key={a.id} className="runs-row">
          <Link className="runs-row-link list-row" to="/extractions/$id" params={{ id: a.id }} search={{ offset: 0, order: "desc" }}>
            <span className="list-row-main"><span className="list-row-title">{a.localDate ? formatDate(a.localDate) : a.startTime}</span></span>
            <span className="list-row-value">{a.distanceMeters === null ? "—" : `${formatNumber(a.distanceMeters / 1000)} กม.`}</span>
          </Link>
        </li>)}
      </ul>}
    </section>
    {editing ? <ShoeSheet shoe={shoe} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void router.invalidate(); }} /> : null}
    {confirming ? <ConfirmDeleteDialog title="ลบรองเท้า"
      description={`การลบ ${shoe.displayName} จะลบการใช้งานรองเท้า ${shoe.usageCount} รายการออกจากกิจกรรม และกู้คืนไม่ได้`}
      confirmLabel="ลบรองเท้า" busy={busy} onConfirm={() => { void remove(); }} onCancel={() => setConfirming(false)} /> : null}
  </div>;
}
