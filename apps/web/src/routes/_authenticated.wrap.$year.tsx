import { createFileRoute } from "@tanstack/react-router";
import "../share.css";
import "../summary.css";
import "../year-wrap.css";
import "../race-names.css";
import { WrapMessage, WrapScreen } from "../components/year-wrap/wrap-screen";
import type { WrapFormat } from "../lib/year-wrap/options";

// Listed here, not imported: this file is in the main bundle, and options.ts would bring every card with it.
const FORMATS: readonly WrapFormat[] = ["story", "lines", "months", "grid", "cover", "art", "provinces", "races"];

export const Route = createFileRoute("/_authenticated/wrap/$year")({
  // No format: the runner is asked for one.
  validateSearch: (search: Record<string, unknown>): { format?: WrapFormat } => ({ format: FORMATS.find((format) => format === search.format) }),
  staticData: { parent: { to: "/calendar", title: "ปฏิทิน", label: "กลับไปปฏิทิน" } },
  component: WrapRoute,
});

function WrapRoute() {
  const { year } = Route.useParams();
  const { format } = Route.useSearch();
  if (!/^\d{4}$/.test(year)) return <WrapMessage><p role="alert">ปีไม่ถูกต้อง</p></WrapMessage>;
  return <WrapScreen year={Number(year)} format={format} />;
}
