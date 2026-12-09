import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import "../shoes.css";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";
import { ShoesUnassigned } from "../components/shoes-unassigned";
import { listUnassigned } from "../lib/shoes-api";

const LIMIT = 20;

export const Route = createFileRoute("/_authenticated/shoes_/unassigned")({
  staticData: { parent: { to: "/shoes", title: "รองเท้า", label: "กลับไปรองเท้า" } },
  validateSearch: (search: Record<string, unknown>) => {
    const offset = Number(search.offset);
    return { offset: Number.isInteger(offset) && offset > 0 ? offset : 0 };
  },
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => listUnassigned(deps.offset, LIMIT),
  component: UnassignedPage,
});

function UnassignedPage() {
  const page = Route.useLoaderData();
  const router = useRouter();
  const navigate = Route.useNavigate();
  // The last row of a later page leaves once assigned; step back instead of showing an empty page.
  useEffect(() => { if (page.items.length === 0 && page.offset > 0) void navigate({ search: { offset: Math.max(0, page.offset - page.limit) }, replace: true }); }, [page, navigate]);
  return <div className="page-stack shoes-page">
    <NavBar title="ยังไม่ระบุ" />
    <LargeTitle title="ยังไม่ระบุรองเท้า" subtitle={`${page.total} กิจกรรม · แตะเพื่อเลือกคู่`} />
    <ShoesUnassigned page={page} onChanged={() => { void router.invalidate(); }} />
  </div>;
}
