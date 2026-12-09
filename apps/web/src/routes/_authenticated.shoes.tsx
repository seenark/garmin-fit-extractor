import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import "../shoes.css";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";
import { ShoeEmblem } from "../components/emblem";
import { ShoeDefaults } from "../components/shoe-defaults";
import { ShoeSheet } from "../components/shoe-sheet";
import { formatDate, formatKm } from "../lib/formatters";
import { listRunTypes } from "../lib/plan-api";
import { getShoeDefaults, listShoes, listUnassigned, type Shoe } from "../lib/shoes-api";

export const Route = createFileRoute("/_authenticated/shoes")({
  loader: async () => {
    const [shoes, unassigned, types, defaults] = await Promise.all([listShoes(), listUnassigned(0, 1), listRunTypes(), getShoeDefaults()]);
    return { shoes, unassignedTotal: unassigned.total, types, defaults };
  },
  component: ShoesPage,
});

function ShoeRow({ shoe }: { shoe: Shoe }) {
  return <li>
    <Link to="/shoes/$id" params={{ id: shoe.id }} className="shoe-row" data-testid="shoe-card">
      <ShoeEmblem shoeId={shoe.id} photoUrl={shoe.photoUrl} />
      <span className="shoe-row-body">
        <span className="shoe-row-text">
          <span className="shoe-row-title" data-testid="shoe-card-title">{shoe.displayName}</span>
          <span className="shoe-row-sub">{shoe.activityCount} กิจกรรม{shoe.lastUsedDate ? ` · ล่าสุด ${formatDate(shoe.lastUsedDate)}` : ""}</span>
        </span>
        <span className="shoe-total" data-testid="shoe-total">{formatKm(shoe.totalDistanceMeters)}{" "}<small>กม.</small></span>
        <span className="shoe-row-chev" aria-hidden="true">›</span>
      </span>
    </Link>
  </li>;
}

function ShoesPage() {
  const { shoes, unassignedTotal, types, defaults } = Route.useLoaderData();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const active = shoes.filter(s => !s.retired);
  const retired = shoes.filter(s => s.retired);
  return <div className="page-stack shoes-page">
    <NavBar title="รองเท้า" actions={<button type="button" className="quiet shoe-nav-add" aria-label="เพิ่มรองเท้า" onClick={() => setEditing(true)}>+</button>} />
    <LargeTitle title="รองเท้า" subtitle={`${active.length} คู่ใช้งาน${retired.length ? ` · ${retired.length} คู่เลิกใช้` : ""}`} />
    <ul className="shoe-rows">
      <li>
        <Link to="/shoes/unassigned" search={{ offset: 0 }} className="shoe-row" data-testid="shoes-unassigned-link">
          <span className="shoe-row-body">
            <span className="shoe-row-text">
              <span className="shoe-row-title">ยังไม่ระบุรองเท้า</span>
              <span className="shoe-row-sub">เลือกคู่ให้กิจกรรมที่ยังไม่มี</span>
            </span>
            <span className="shoe-badge" data-testid="shoes-unassigned-count" data-zero={unassignedTotal === 0 ? "" : undefined}>{unassignedTotal}</span>
            <span className="shoe-row-chev" aria-hidden="true">›</span>
          </span>
        </Link>
      </li>
    </ul>
    <section className="shoe-section" aria-label="ใช้งานอยู่" data-testid="active-shoes">
      <div className="shoe-section-head"><h2>ใช้งานอยู่</h2></div>
      {active.length === 0 ? <p className="shoe-empty">ยังไม่มีรองเท้า กด + เพื่อเพิ่ม แล้วเลือกคู่ที่ใช้จากหน้ากิจกรรมวิ่ง</p> : <ul className="shoe-rows">{active.map(shoe => <ShoeRow key={shoe.id} shoe={shoe} />)}</ul>}
    </section>
    <ShoeDefaults shoes={active} types={types} defaults={defaults} />
    {retired.length ? <section className="shoe-section shoe-retired" aria-label="เลิกใช้แล้ว" data-testid="retired-shoes">
      <div className="shoe-section-head"><h2>เลิกใช้แล้ว</h2></div>
      <ul className="shoe-rows">{retired.map(shoe => <ShoeRow key={shoe.id} shoe={shoe} />)}</ul>
    </section> : null}
    {editing ? <ShoeSheet shoe={null} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void router.invalidate(); }} /> : null}
  </div>;
}
