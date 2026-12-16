import { createFileRoute } from "@tanstack/react-router";
import "../share.css";
import "../summary.css";
import "../year-wrap.css";
import { ShareModal } from "../components/share/share-modal";
import { WrapScreen } from "../components/year-wrap/wrap-screen";

export const Route = createFileRoute("/_authenticated/wrap/$year")({
  staticData: { parent: { to: "/calendar", title: "ปฏิทิน", label: "กลับไปปฏิทิน" } },
  component: WrapRoute,
});

function WrapRoute() {
  const { year } = Route.useParams();
  if (!/^\d{4}$/.test(year)) {
    return <ShareModal search={{}} testId="year-wrap-screen" closeLabel="ปิด">
      <div className="share-stage summary-empty"><p role="alert">ปีไม่ถูกต้อง</p></div>
    </ShareModal>;
  }
  return <WrapScreen year={Number(year)} />;
}
