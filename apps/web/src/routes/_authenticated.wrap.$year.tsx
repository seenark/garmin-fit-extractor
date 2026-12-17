import { createFileRoute } from "@tanstack/react-router";
import "../share.css";
import "../summary.css";
import "../year-wrap.css";
import { WrapMessage, WrapScreen } from "../components/year-wrap/wrap-screen";

export const Route = createFileRoute("/_authenticated/wrap/$year")({
  staticData: { parent: { to: "/calendar", title: "ปฏิทิน", label: "กลับไปปฏิทิน" } },
  component: WrapRoute,
});

function WrapRoute() {
  const { year } = Route.useParams();
  if (!/^\d{4}$/.test(year)) return <WrapMessage><p role="alert">ปีไม่ถูกต้อง</p></WrapMessage>;
  return <WrapScreen year={Number(year)} />;
}
