import { attribution, routesMarkup } from "../../summary-card/render";
import type { SummaryModel } from "../../summary-card/model";
import { yearFacts } from "../model";
import type { WrapCardDef } from "./contract";
import { createLayout, MARGIN, tag } from "./layout";

/** Route Shapes of the year under the Summary Card's rules: the picked runs for separate cells, all of them for the overlay. */
export type RoutesData = Pick<SummaryModel, "separateRoutes" | "overlay">;

export const routes: WrapCardDef<"routes", RoutesData> = {
  id: "routes", title: "เส้นทางวิ่ง", steps: 0,
  build(input) {
    const { separateRoutes, overlay } = yearFacts(input).summary;
    return separateRoutes.length > 0 ? { separateRoutes, overlay } : null;
  },
  render(data, frame, ctx) {
    const lay = createLayout(ctx, frame, this.title);
    const block = routesMarkup({
      routes: data.separateRoutes, overlay: data.overlay, layout: ctx.options.routeLayout, maps: ctx.maps ?? { separate: new Map(), overlay: null },
      theme: lay.theme, kit: lay.kit, x: MARGIN, y: lay.y, inner: lay.inner, maxHeight: lay.H - lay.band - lay.y - 50, grow: lay.grow,
    });
    if (block.height > 0) {
      lay.add(tag("routes", block.markup + attribution(lay.theme, lay.W - MARGIN, lay.y + block.height)));
      lay.y += block.height + 50;
    }
    return lay.finish();
  },
};
