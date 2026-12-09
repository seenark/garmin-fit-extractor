import { createFileRoute, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import "../share.css";
import { ShareModal } from "../components/share/share-modal";
import { ShareScreen } from "../components/share/share-screen";
import { getRun, validateHistorySearch } from "../lib/runs-api";

// `extractions_` leaves this route outside the detail page's Outlet: the share screen replaces the page, it does not nest in it.
export const Route = createFileRoute("/_authenticated/extractions_/$id/share")({
  staticData: { parent: { to: "/extractions/$id", title: "กิจกรรมวิ่ง", label: "กลับ" } },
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
    return <ShareModal search={search} testId="share-unavailable" closeLabel="ปิด">
      <section className="share-notice share-unavailable">
        <h1>แชร์โซเชียล</h1>
        <p>{processing ? "สร้างภาพได้เมื่อประมวลผลกิจกรรมนี้เสร็จ" : detail.sourceUnavailable ? "กิจกรรมนี้นำเข้าไว้ก่อนระบบปัจจุบัน จึงสร้างภาพแชร์ไม่ได้" : "ยังไม่มีข้อมูลสำหรับสร้างภาพของกิจกรรมนี้"}</p>
      </section>
    </ShareModal>;
  }
  return <ShareScreen key={detail.id} detail={{ ...detail, revisionId: detail.revisionId }} back={search} />;
}
