import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import "../share.css";
import "../summary.css";
import { SummaryScreen } from "../components/summary/summary-screen";

/** The Summary Range lives in the URL as `from` and `to`; a value that is not a string stays out, and the screen explains what is wrong. */
interface SummarySearch { from?: string; to?: string }
const text = (value: unknown) => typeof value === "string" && value !== "" ? value : undefined;

export const Route = createFileRoute("/_authenticated/summary")({
  staticData: { parent: { to: "/calendar", title: "ปฏิทิน", label: "กลับไปปฏิทิน" } },
  validateSearch: (search: Record<string, unknown>): SummarySearch => ({ from: text(search.from), to: text(search.to) }),
  component: SummaryRoute,
});

function SummaryRoute() {
  const { from, to } = Route.useSearch();
  const navigate = Route.useNavigate();
  const onRange = useCallback((nextFrom: string, nextTo: string) => { void navigate({ search: { from: nextFrom, to: nextTo }, replace: true }); }, [navigate]);
  return <SummaryScreen from={from} to={to} onRange={onRange} />;
}
