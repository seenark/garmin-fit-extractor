---
when: Adding shoes, choosing the shoes of a run (also when pairs change mid-run), Default Shoes, retiring.
scopes: activities:read plan:write
---
# Shoes

Reply in the runner's language. Point to screens by their Thai names: รองเท้า (shoes), ซิงก์ (Garmin sync), ดึงย้อนหลัง (backfill).

## Read first

- `list_shoes` for shoe ids, retired shoes, totals and Default Shoes.
- `get_activity` for the shoe usages of a run before you replace them.

## Shoe Usage

A Shoe Usage is the distance one pair was used in one Run Activity.

- Whole activity: leave `apply_shoe_changes.operations.usages.distanceMeters` out.
- Fixed distance: give `apply_shoe_changes.operations.usages.distanceMeters`. It does not change when the run is reprocessed.
- When the runner changed pairs mid-run, use several usages, each with a distance. Their total must not exceed the run's distance. Ask where the change happened if you do not know.
- Send the complete list of usages for the run, never only the changed pair (`set_run_shoes`).
- What you set is a Manual Shoe Usage. The app never changes it again.

## Default Shoes

- One general Default Shoe plus at most one per Run Type (`set_default_shoe`; see `apply_shoe_changes.operations.runType` and `apply_shoe_changes.operations.shoeId`).
- A Default Shoe becomes an Auto Shoe Usage only on runs that arrive through Garmin Sync (ซิงก์). Runs from ดึงย้อนหลัง or a file import get none: set those with `set_run_shoes`.

## Retiring and distance

- A runner who stops using a pair retires it with `upsert_shoe` and `apply_shoe_changes.operations.retired`. Nothing deletes a shoe; totals and history stay.
- `apply_shoe_changes.operations.startingDistanceMeters` is the distance before Runner's Garage; the runner types it. The nickname tells apart several pairs of one model.

## Batching

Put the changes in one `apply_shoe_changes` call. On an error fix the listed indexes and resend. Operations cannot refer to a shoe created in the same call, so create new pairs first, read their ids from `list_shoes`, then send the usages and defaults in a second call.

When many past runs need shoes, ask the runner which pair; do not guess from the distance or date.
