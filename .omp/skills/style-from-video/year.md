# A Year Wrap format

Paths are under `apps/web/src/`. Year Months is a complete example: `lib/year-wrap/months*.ts`. A format that is one clip on a canvas is listed once in `lib/year-wrap/clips.ts`; the player, saving and the choice screen follow from that entry.

- **Model**: pure functions, from the year's rows to a story and from seconds to what is on screen. The final figures equal the year's totals exactly, whatever the rounding on the way.
- **Drawing**: SVG for cards. Use a 2D canvas when a frame holds hundreds of marks, and keep finished marks on a layer that is only added to (`clip-canvas.ts`, ADR 0018).
- **Player**: a clip plays in `year-clip.tsx` as it is. Anything else reuses `wrap-shared.tsx` for the top bar, press-and-hold and saving.
- **Options**: each format has its own block in `options.ts`; each field is validated alone, so one bad stored value resets only itself.
- **Choice screen**: `wrap-chooser.tsx`, shown on opening a year. Move its "ใหม่" badge (`NEWEST`) to the format you add. Past about eight formats, group them under headings such as video and still. The chosen format lives in the URL (`?format=`).

A format hides itself in a year without the data it needs. With one format left, the year opens straight into it.

## Real years to try

A year with 5 runs and one with 300; runs in several towns; runs without GPS; no elevation; a year still in progress.
