import { createFileRoute } from "@tanstack/react-router";
import { Dashboard } from "../components/dashboard";
import { useAutoSync } from "../components/garmin-sync";
import { Landing } from "../components/landing";
import { Route as RootRoute } from "./__root";

export const Route = createFileRoute("/_authenticated/")({ component: HomeRoute });

function HomeRoute() {
  const { user } = RootRoute.useLoaderData();
  return user ? <HomePage /> : <Landing />;
}

function HomePage() {
  useAutoSync();
  return <Dashboard />;
}
