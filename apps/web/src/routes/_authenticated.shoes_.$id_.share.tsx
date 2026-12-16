import { createFileRoute } from "@tanstack/react-router";
import "../share.css";
import { ShoeCardScreen } from "../components/shoe-card/shoe-card-screen";
import { getShoe } from "../lib/shoes-api";

// `shoes_` and `$id_` leave this route outside the shoe page's Outlet: the share screen replaces the page, it does not nest in it.
export const Route = createFileRoute("/_authenticated/shoes_/$id_/share")({
  staticData: { parent: { to: "/shoes/$id", title: "รองเท้า", label: "กลับ" } },
  loader: ({ params }) => getShoe(params.id),
  component: ShoeCardRoute,
});

function ShoeCardRoute() {
  const shoe = Route.useLoaderData();
  return <ShoeCardScreen key={shoe.id} shoe={shoe} />;
}
