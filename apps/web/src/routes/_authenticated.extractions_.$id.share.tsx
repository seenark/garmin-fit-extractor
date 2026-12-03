import { Link, createFileRoute, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import "../share.css";
import { PageHeader } from "../components/page-header";
import { ShareScreen } from "../components/share/share-screen";
import { getRun, validateHistorySearch } from "../lib/runs-api";

// `extractions_` leaves this route outside the detail page's Outlet: the share screen replaces the page, it does not nest in it.
export const Route = createFileRoute("/_authenticated/extractions_/$id/share")({
  validateSearch: validateHistorySearch,
  loader: ({ params }) => getRun(params.id),
  component: ShareRoute,
});

function ShareRoute() {
  const detail = Route.useLoaderData();
  const search = validateHistorySearch(useLocation().search);
  const router = useRouter();
  const processing = detail.processing.status === "queued" || detail.processing.status === "processing";
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => { void router.invalidate(); }, 3000);
    return () => window.clearInterval(timer);
  }, [processing, router]);

  if (!detail.revisionId || detail.sourceUnavailable || !detail.view) {
    return <div className="share-screen" data-testid="share-unavailable">
      <PageHeader title="แชร์โซเชียล" leading={<Link className="share-back" to="/extractions/$id" params={{ id: detail.id }} search={search}><span aria-hidden="true">‹</span> กลับ</Link>} />
      <section className="card share-notice">
        <p>{processing ? "สร้างภาพได้เมื่อประมวลผลกิจกรรมนี้เสร็จ" : detail.sourceUnavailable ? "กิจกรรมนี้นำเข้าไว้ก่อนระบบปัจจุบัน จึงสร้างภาพแชร์ไม่ได้" : "ยังไม่มีข้อมูลสำหรับสร้างภาพของกิจกรรมนี้"}</p>
        <Link className="button quiet" to="/extractions/$id" params={{ id: detail.id }} search={search}>กลับไปกิจกรรม</Link>
      </section>
    </div>;
  }
  return <ShareScreen key={detail.id} detail={{ ...detail, revisionId: detail.revisionId }} back={search} />;
}
