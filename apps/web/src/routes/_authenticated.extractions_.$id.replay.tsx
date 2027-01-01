import { createFileRoute, useLocation } from "@tanstack/react-router";
import { ReplayScreen } from "../components/race-replay/replay-screen";
import { ShareModal } from "../components/share/share-modal";
import "../share.css";
import { getRaceReplay } from "../lib/race-replay/api";
import { loadScene } from "../lib/race-replay/scenes";
import { validateHistorySearch } from "../lib/runs-api";

// `extractions_` leaves this route outside the run page's Outlet, as the share screen's.
export const Route = createFileRoute("/_authenticated/extractions_/$id/replay")({
  staticData: { parent: { to: "/extractions/$id", title: "กิจกรรมวิ่ง", label: "กลับ" } },
  validateSearch: validateHistorySearch,
  loader: async ({ params }) => {
    const data = await getRaceReplay(params.id);
    return data.status === "available" ? { data, scene: await loadScene(data.scene) } : { data, scene: null };
  },
  // The track holds real coordinates and is large: nothing keeps it once the page is left.
  gcTime: 0,
  preload: false,
  component: ReplayRoute,
});

function ReplayRoute() {
  const { data, scene } = Route.useLoaderData();
  const search = validateHistorySearch(useLocation().search);
  if (data.status === "available" && scene) return <ReplayScreen data={data} scene={scene} back={search} />;
  return <ShareModal search={search} testId="race-replay-unavailable" label="ย้อนเส้นทางงานวิ่ง" closeLabel="ปิด">
    <section className="share-notice share-unavailable">
      <h1>ย้อนเส้นทางงานวิ่ง</h1>
      <p>รันนี้ยังไม่มีฉากให้ย้อนดู ตอนนี้ใช้ได้กับ Bangsaen21 2026</p>
    </section>
  </ShareModal>;
}
