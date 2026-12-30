# A Year Wrap format

Paths are under `apps/web/src/`. Year Months is a complete example: `lib/year-wrap/months*.ts`. A format that is one clip on a canvas is listed once in `lib/year-wrap/clips.ts`; the player, saving and the choice screen follow from that entry.

- **Model**: pure functions, from the year's rows to a story and from seconds to what is on screen. The final figures equal the year's totals exactly, whatever the rounding on the way.
- **Drawing**: SVG for cards. Use a 2D canvas when a frame holds hundreds of marks, and keep finished marks on a layer that is only added to (`clip-canvas.ts`, ADR 0018).
- **Player**: a clip plays in `year-clip.tsx` as it is. Anything else reuses `wrap-shared.tsx` for the top bar, press-and-hold and saving.
- **Photo**: `clip-photo.ts` draws the runner's photo behind a clip and returns colours that read on it; Year Cover and Year Art use it. Try a pure white and a pure black photo.
- **Places**: `provinces-map.ts` gives the Thai province of a point. Test Account runs start at sea, so they have none.
- **Length**: `Clip.seconds(options)` gives a clip its length. Year Races is as long as its Races need; most formats return their own `seconds` option.
- **Real map**: `lib/real-map/map.ts` draws the self-hosted streets behind a canvas clip, tilted or flat, in Color Theme colours; `camera.ts` beside it holds the maths and `playback.ts` the look-ahead and edge fade. Year Races' painter has `ready` and `whenReady`, so the player holds its clock and the exporter waits until every tile is there. The choice screen uses `createPreview`, which fetches no tiles.
- **Options**: each format has its own block in `options.ts`; each field is validated alone, so one bad stored value resets only itself.
- **Choice screen**: `wrap-chooser.tsx`, shown on opening a year. `NEWEST` lists the formats with the "ใหม่" badge: put yours there and take out the ones from an earlier release. Past about eight formats, group them under headings such as video and still. The chosen format lives in the URL (`?format=`).

A format hides itself in a year without the data it needs. Year Cover needs only a run, so every year offers at least the story and that.

## Real years to try

A year with 5 runs and one with 300; runs in several towns; runs without GPS; no elevation; a year still in progress.
