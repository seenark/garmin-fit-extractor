import { useEffect, useState } from "react";
import { getPlan, type PlanWeek } from "../lib/plan-api";
import { WeeklyPlanChart } from "./weekly-plan-chart";

const WEEKS = 8;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Plan-vs-actual bars for the last WEEKS Monday-start weeks, ending with the current one. */
function overviewRange(now = new Date()): [string, string] {
  const monday = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const from = new Date(monday); from.setUTCDate(from.getUTCDate() - 7 * (WEEKS - 1));
  const to = new Date(monday); to.setUTCDate(to.getUTCDate() + 6);
  return [iso(from), iso(to)];
}

export function OverviewPlanWeeks() {
  const [weeks, setWeeks] = useState<PlanWeek[] | null>(null);
  useEffect(() => {
    // The chart is an extra on the overview: a failed load shows nothing rather than an error.
    void getPlan(...overviewRange()).then((plan) => setWeeks(plan.weeks), () => setWeeks(null));
  }, []);
  return weeks?.length ? <WeeklyPlanChart weeks={weeks} /> : null;
}
