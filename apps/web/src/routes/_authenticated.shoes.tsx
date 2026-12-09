import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import "../shoes.css";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";
import { ShoeDefaults } from "../components/shoe-defaults";
import { ShoesUnassigned } from "../components/shoes-unassigned";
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
    <NavBar title="รองเท้า" actions={<button type="button" onClick={() => setEditing("new")}>เพิ่มรองเท้า</button>} />
    <LargeTitle title="รองเท้า" subtitle="ระยะรวมของรองเท้าแต่ละคู่" />
    {shoes.length === 0 ? <section className="card"><p className="muted">ยังไม่มีรองเท้า กด “เพิ่มรองเท้า” แล้วเลือกคู่ที่ใช้จากหน้ากิจกรรมวิ่ง</p></section> : null}
    {[{ title: null, list: shoes.filter(s => !s.retired) }, { title: "เลิกใช้", list: shoes.filter(s => s.retired) }].map(({ title, list }) => title && list.length === 0 ? null : <section key={title ?? "active"} className="page-stack" data-testid={title ? "retired-shoes" : "active-shoes"}>
      {title ? <h2>{title}</h2> : null}
      <div className="shoe-list">
        {list.map(shoe => <Link key={shoe.id} to="/shoes/$id" params={{ id: shoe.id }} className="card shoe-card" data-testid="shoe-card">
          {shoe.photoUrl ? <img className="shoe-photo" data-testid="shoe-card-photo" src={shoe.photoUrl} alt={`รูปรองเท้า ${shoe.displayName}`} loading="lazy" /> : null}
          <h2>{shoe.displayName}</h2>
          {shoe.nickname ? <p>{shoe.brand} {shoe.model}</p> : null}
          <span className="shoe-total" data-testid="shoe-total">{formatKm(shoe.totalDistanceMeters)} กม.</span>
          <p>{shoe.activityCount} กิจกรรม{shoe.lastUsedDate ? ` · ล่าสุด ${formatDate(shoe.lastUsedDate)}` : ""}</p>
        </Link>)}
      </div>
    </section>)}
    <ShoeDefaults key={shoes.map(s => `${s.id}${s.retired}`).join()} shoes={shoes.filter(s => !s.retired)} />
    <ShoesUnassigned onChanged={() => { void router.invalidate(); }} />
    {editing ? <ShoeSheet shoe={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void router.invalidate(); }} /> : null}
  </div>;
}
