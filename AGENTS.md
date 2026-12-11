# Agent instructions

## Workflow

Every change runs these stages in order, one stage at a time:

1. **grill**: interview the user until every design decision is settled (`grill-with-docs` skill). Done when the user confirms shared understanding.
2. **to-spec**: write the spec from the settled decisions (`to-spec` skill). Done when the user approves the spec.
3. **to-tickets**: split the approved spec into tickets (`to-tickets` skill). Done when the user approves the tickets.
4. **implement**: build the approved tickets (`implement-spec` skill).

Advance to the next stage only after the current stage's completion condition holds. Skip or merge a stage only when the user explicitly says so for that change.

## Test seams

The user accepts the agent's proposed test seams. In **to-spec**, choose the seams and record them in the spec's Testing Decisions; skip the seam confirmation question.

## Agent skills

### Issue tracker

Issues are tracked in Beads (`bd` CLI, `.beads/`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
