---
when: Building or changing a training block, or giving past runs a Run Type.
scopes: activities:read plan:write
---
# Plan training

Reply in the runner's language. Write titles and Workout Purposes in it too. Point to screens by their Thai names: แผนซ้อม (plan), หน้า LT (threshold).

## Read first

- `get_plan` for the date range you will touch: existing Planned Workouts, Training Phases and the runner's Run Types.
- `get_race_cabinet` for the races the runner has entered: an entry still planned is a date to build toward.
- `get_thresholds` for the Field-test Threshold and zones. Use the pace and heart rate only when a Field-test Threshold exists.
- `list_activities` for the recent weeks, to size the load. Do not plan from nothing.

## Concepts

- A Training Phase is a named date range with one shared purpose (for example recovery or test). It groups workouts; the app does not use it to match runs.
- A Planned Workout is one dated item of kind Run, Strength or Rest. The app matches a Run Activity to a Run workout.
- A Workout Purpose is a short text saying what the workout is for. Write one for every workout. Do not invent a reason you cannot support.
- A Run Type is the runner's own label (Easy, Race, ...), shared by Planned Workouts and Run Activities. It is not an intensity.

## Building a block

1. Say the shape first (phases, weekly rhythm, key workouts) and let the runner correct it.
2. Give every Planned Workout of kind Run a Run Type. Prefer a type that already exists in `get_plan`; create one with `upsert_run_type` only when none fits.
3. Save the whole block in one `apply_plan_changes` call: `upsert_phase`, `upsert_workout` and `upsert_run_type` operations together. Give a creating upsert `apply_plan_changes.operations.ref` and use it as `apply_plan_changes.operations.id` later in the same batch.
4. On an error, fix the listed indexes and send the corrected batch again. For more than 100 operations, split by whole weeks.
5. Keep the plan descriptive: most running easy (Z1-Z2), one short tempo at LT pace per week at most. The runner decides; offer and explain.

## Past runs

Find runs with no Run Type: `list_activities.missingRunType` true. Set them in one `set_run_types` call. Pick the type from the matched workout, then from what the runner told you; leave a run unset when you would be guessing, and ask.

## Whose items are whose

- Items you created are labelled AI. You may edit them.
- Items the runner wrote are theirs. Change them only when the runner asked in this chat, and then pass `apply_plan_changes.operations.userConfirmed`. They cannot be deleted over MCP: tell the runner to delete them in แผนซ้อม.
- A Run Type the runner set on a run stays. Replace it only when they asked in this chat, with `set_run_types.items.confirm`.
