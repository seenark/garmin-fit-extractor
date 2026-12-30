# A Share Style for one run

Paths are under `apps/web/src/lib/share-card/`. BS21 (PR #37) is a complete example.

1. Add the id to `ShareStyleId` in `options.ts`.
2. Write `styles/<id>.ts` exporting a `ShareStyle`: `render(model, ctx)` returns an SVG string.
3. Register it in `styles/index.ts`: display name, loader, one picker group, and `NO_ROUTE_STYLES` if it draws no Route Shape.

What a style must hold, checked by `styles.test.ts` for every registered style:

- draws every metric the runner chose, at all three sizes;
- draws a bare run (no route, no splits) without broken values.

Motion: `ctx.progress` runs 0 to 1. Absent means the still, and 1 must draw the same image. The SVG is rasterised for every video frame, so keep filters and node counts low.

A moving picture under the words, such as the real map in Flyover: the style returns SVG with a clear background, `useShareCardSource` gives the frame source a `backdrop`, and both take their camera from one pure module (`flyover.ts`). Which options such a style ignores lives in `optionsInForce`. See ADR 0021.

A reference is usually 9:16 only. Decide what gives way at 4:5 and 1:1 before building. Backgrounds can be a photo or transparent, so text must stay readable without the theme's own background.

Background reading: ADR 0011 (styles, themes, Route Shape), ADR 0012 (video), ADR 0013 (Map Context).
