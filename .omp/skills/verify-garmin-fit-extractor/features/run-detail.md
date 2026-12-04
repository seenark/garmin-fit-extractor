# Run detail

Summary metrics, charts, laps, HR zones for one activity.

## Sub-features
- 5 metric tiles (`.runs-metrics > .run-metric`), lap chart, HR zone bar, limitations list.
- `⋯` menu (`เมนูเพิ่มเติม`): reprocess, delete (typed confirm dialog `confirm-delete`); share icon → `/extractions/<id>/share`.

## How to get to it (user POV)
History → click a row.

## Driving it with Playwright
`bun --no-env-file $S/drive.ts detail`. Observable end state: URL `/extractions/<uuid>`, five metric tiles, screenshot `4-detail.png`.

## Gotchas
- Page shows processing status until the decode job finishes; the drive waits up to 30 s for the tiles.
- Delete is permanent (erases source and cached evidence) — only on throwaway data.
