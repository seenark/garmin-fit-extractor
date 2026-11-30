import { createFileRoute } from "@tanstack/react-router";
import { GarminConnectionSettings } from "../components/garmin-connection";

export const Route = createFileRoute("/_authenticated/settings")({ component: SettingsPage });

function SettingsPage() {
  return <div className="page-stack">
    <h1>ตั้งค่า</h1>
    <GarminConnectionSettings />
  </div>;
}
