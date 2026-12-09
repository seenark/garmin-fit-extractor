import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import "../shoes.css";
import { PageHeader } from "../components/page-header";
import { ShoeSheet } from "../components/shoe-sheet";
import { formatDate, formatKm } from "../lib/formatters";
import { listShoes, type Shoe } from "../lib/shoes-api";

export const Route = createFileRoute("/_authenticated/shoes")({
  loader: async () => ({ shoes: await listShoes() }),
  component: ShoesPage,
});

function ShoesPage() {
  const { shoes } = Route.useLoaderData();
  const router = useRouter();
  const [editing, setEditing] = useState<Shoe | "new" | null>(null);
  return <div className="page-stack shoes-page">
    <PageHeader title="รองเท้า" subtitle="ระยะรวมของรองเท้าแต่ละคู่"
      actions={<button type="button" onClick={() => setEditing("new")}>เพิ่มรองเท้า</button>} />
    {shoes.length === 0 ? <section className="card"><p className="muted">ยังไม่มีรองเท้า กด “เพิ่มรองเท้า” แล้วเลือกคู่ที่ใช้จากหน้ากิจกรรมวิ่ง</p></section> : null}
    <div className="shoe-list">
      {shoes.map(shoe => <button key={shoe.id} type="button" className="card shoe-card" data-testid="shoe-card" onClick={() => setEditing(shoe)}>
        <h2>{shoe.displayName}</h2>
        {shoe.nickname ? <p>{shoe.brand} {shoe.model}</p> : null}
        <span className="shoe-total" data-testid="shoe-total">{formatKm(shoe.totalDistanceMeters)} กม.</span>
        <p>{shoe.activityCount} กิจกรรม{shoe.lastUsedDate ? ` · ล่าสุด ${formatDate(shoe.lastUsedDate)}` : ""}</p>
      </button>)}
    </div>
    {editing ? <ShoeSheet shoe={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void router.invalidate(); }} /> : null}
  </div>;
}
