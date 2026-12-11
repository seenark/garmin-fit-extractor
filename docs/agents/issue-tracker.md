# Issue tracker: Beads

Issues and specs for this repo live in Beads (`bd` CLI), stored in `.beads/` (embedded Dolt). Run `bd` from the repo root and pass `--json` where supported.

## Conventions

- **Create an issue**: `bd create "Title" -d "..." -t task -p 2 -l <labels>`. Use `--body-file -` with a heredoc for multi-line bodies.
- **Read an issue**: `bd show <id> --json`.
- **List issues**: `bd list --status open --json`, filtered with `--label`. `bd ready --json` lists open, unblocked work.
- **Make an issue a child of a parent**: `bd create ... --parent <parent-id>`; list children with `bd children <parent-id>`.
- **Comment on an issue**: `bd comment <id> "..."`.
- **Apply / remove labels**: `bd label add <id> <label>` / `bd label remove <id> <label>`.
- **Blocking**: `bd dep add <blocked-id> <blocker-id>`.
- **Close**: `bd close <id> --reason "..."`.

Labels are freeform; `bd` needs no label setup before first use.

## When a skill says "publish to the issue tracker"

Create a Beads issue with `bd create`.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is an epic with **child** issues as tickets.

- **Map**: an epic labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `bd create "..." -t epic -l wayfinder:map`.
- **Child ticket**: `bd create "..." --parent <map-id> -l wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`), with the question in the description.
- **Blocking**: `bd dep add <child-id> <blocker-id>`. A ticket is unblocked when every blocker is closed.
- **Frontier query**: `bd ready --parent <map-id> --json` (open, unblocked children); drop claimed ones; first in map order wins.
- **Claim**: `bd update <id> --claim`, the session's first write.
- **Resolve**: `bd comment <id> "<answer>"`, then `bd close <id>`, then append a context pointer (gist + issue id) to the map's Decisions-so-far.
