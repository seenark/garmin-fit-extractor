import { createFileRoute } from "@tanstack/react-router";
import "../runners.css";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { EntryRow, PbShelf } from "../components/races/cabinet-entry-row";
import { RunnerFace } from "../components/races/runner-row";
import { getCabinet } from "../lib/races/api";
import type { SeenEntry } from "../lib/races/types";

export const Route = createFileRoute("/_authenticated/runners_/$id")({
  staticData: { parent: { to: "/runners", title: "นักวิ่ง", label: "กลับไปนักวิ่ง" } },
  loader: ({ params }) => getCabinet(params.id),
  component: RunnerPage,
});

function RunnerPage() {
  const { cabinet, entries, pbs } = Route.useLoaderData();
  const entryPath = (entryId: string) => `/runners/${encodeURIComponent(cabinet.id)}/entries/${encodeURIComponent(entryId)}`;
  const years = new Map<string, SeenEntry[]>();
  for (const entry of [...entries].sort((a, b) => b.raceDate.localeCompare(a.raceDate))) {
    const year = entry.raceDate.slice(0, 4);
    const group = years.get(year);
    if (group) group.push(entry);
    else years.set(year, [entry]);
  }
  return <div className="page-stack runners-page" data-testid="runner-page">
    <NavBar title={cabinet.name} />
    <LargeTitle title={cabinet.name} trailing={<RunnerFace id={cabinet.id} name={cabinet.name} picture={cabinet.picture} />} />
    {pbs.length ? <PbShelf pbs={pbs} href={entryPath} /> : null}
    {entries.length === 0 ? <p className="runner-sub">ยังไม่มีรายการแข่ง</p> : null}
    {[...years].map(([year, group]) => <section key={year}>
      <h2 className="runner-year">{Number(year) + 543}</h2>
      <ul className="cabinet-shelf">
        {group.map((entry) => <li key={entry.id}><EntryRow entry={entry} to={entryPath(entry.id)} /></li>)}
      </ul>
    </section>)}
  </div>;
}
