# Agent instructions

## Workflow

Every change runs these stages in order, one stage at a time:

1. **grill**: interview the user until every design decision is settled (`grill-with-docs` skill). Done when the user confirms shared understanding.
2. **to-spec**: write the spec from the settled decisions (`to-spec` skill). The user accepts the proposed test seams: choose them, record them in the spec's Testing Decisions, and skip the seam confirmation question. Done when the user approves the spec.
3. **to-tickets**: split the approved spec into tickets (`to-tickets` skill). Done when the user approves the tickets.
4. **implement**: build the approved tickets with `/poteto`.

The stage skills are user-invoked: a stage starts when the user (or chief-mate) sends `/skill:<name>`. When the next stage's skill is not loaded in your context, stop and ask the user to run `/skill:<name>`; the stage still runs.

Advance to the next stage only after the current stage's completion condition holds. Skip or merge a stage only when the user explicitly says so for that change; "fix it and deploy" asks for the outcome and still runs every stage. A message from chief-mate that says "I agree" or "I approve" counts as the user's approval for that stage.

In grill, ask only when a choice changes what the user sees, costs money, is hard to reverse, or affects privacy. List every other decision as "I will do this" for the user to object to.

## Tests

- The second random failure of the same test opens a ticket before anyone reruns it again.
- Name a temporary browser spec `apps/web/e2e/zz-*`; Git ignores it.
- A bug caused by an unusual data shape adds that shape to the synthetic dataset (`apps/api/tests/fixtures/runs/year_dataset.py`).

## Agent skills

### Issue tracker

Issues are tracked in Beads (`bd` CLI, `.beads/`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Deploy

Deploy and server access details are in `ssh.md` at the repo root (local only, gitignored; it holds no secrets). Read it before any deploy, server log check, or production DB query. Deploy with `scripts/deploy.sh`.
