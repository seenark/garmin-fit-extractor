# A Year Wrap format

Paths are under `apps/web/src/`. Year Lines is a complete example: `lib/year-wrap/lines*.ts` and `components/year-wrap/year-lines.tsx`.

- **Model**: pure functions, from the year's rows to a story and from seconds to what is on screen. The final figures equal the year's totals exactly, whatever the rounding on the way.
- **Drawing**: SVG for cards. Use a 2D canvas when a frame holds hundreds of marks, and keep finished marks on a layer that is only added to (ADR 0018).
- **Player**: reuse `wrap-shared.tsx` for the top bar, press-and-hold and saving.
- **Options**: each format has its own block in `options.ts`; each field is validated alone, so one bad stored value resets only itself.
- **Choice screen**: `wrap-chooser.tsx`, shown on opening a year. The chosen format lives in the URL (`?format=`).

A format hides itself in a year without the data it needs. With one format left, the year opens straight into it.

## The third format

The choice screen is written for two formats and does not scroll. The user approved this plan for the third; delete this section once it is built:

- a two-column gallery that scrolls, in a fixed order, with a "ใหม่" badge on the newest;
- one registry in which each format gives its name, preview, player, settings and whether a year can play it;
- previews drawn only when scrolled into view;
- past about eight formats, group them under headings such as video and still.

## Real years to try

A year with 5 runs and one with 300; runs in several towns; runs without GPS; no elevation; a year still in progress.
