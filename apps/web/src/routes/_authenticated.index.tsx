import { createFileRoute } from "@tanstack/react-router";
import { Dashboard } from "../components/dashboard";
import { useAutoSync } from "../components/garmin-sync";
import { Landing } from "../components/landing";
import { datePlus, getLatestSync, weekStart } from "../lib/garmin-api";
import { getLtCurrent } from "../lib/lt-api";
import { getPlan } from "../lib/plan-api";
import { speculate } from "../lib/prefetch";
import { listRuns } from "../lib/runs-api";
import { Route as RootRoute } from "./__root";

export const Route = createFileRoute("/_authenticated/")({
  // Starts the cards' requests now; they join them when they render. Nothing is awaited, so the page never waits on data.
  loader: ({ cause }) => { if (cause !== "stay") speculate(() => listRuns({ limit: 1 }), () => getPlan(weekStart(), datePlus(28)), getLtCurrent, getLatestSync); },
  component: HomeRoute,
});

function HomeRoute() {
  const { user } = RootRoute.useLoaderData();
  return user ? <HomePage /> : <Landing />;
}

function HomePage() {
  useAutoSync();
  return <Dashboard />;
}
