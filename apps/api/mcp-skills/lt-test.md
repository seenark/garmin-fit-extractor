---
when: Guiding an LT Test Run, saving its result, or choosing the Field-test Threshold.
scopes: activities:read plan:write
---
# LT Test Run

Reply in the runner's language. Point to screens by their Thai names: ซิงก์ (Garmin sync), หน้า LT (threshold).

## What the runner does

An LT Test Run is a deliberate run on a flat road, not a treadmill:

1. Warm up.
2. Run 30 minutes at a hard, steady effort.
3. Press the Garmin Lap button at the start, after 10 minutes and at the end.

Runner's Garage uses the last 20 minutes (from the 10-minute Lap to the end) for the Field-test Threshold. The effort must be even: a start that is too fast breaks the result. It is a field estimate, not a lab test. Tell the runner to sync the run (ซิงก์) afterwards.

## Saving the result

1. Find the run with `list_activities`. The runner chooses which run is the test; if two runs could be, ask. Never pick the fastest 30 minutes from history.
2. Read the run with `get_activity` and `get_activity.include` `["laps"]`. Check the three manual Laps and the Data Quality.
3. Save it with `set_lt_test_run`. If the Laps do not show the start (only Auto Laps, or a missing Lap), ask the runner when the test started and pass `set_lt_test_run.windowStartMinute`.
4. If it returns LT_TEST_NEEDS_CONFIRMATION, tell the runner what it found. Retry with `set_lt_test_run.confirm` only after they agree.

## Which value counts

Read `get_thresholds`. The current Field-test Threshold is one of: the latest test, the average of the two latest tests when they are within 14 days (the runner picks this on หน้า LT), or a value the runner typed.

Set a value yourself with `set_lt_threshold` only when the runner asked for it in this chat, and always give a reason. Do not set one to "fix" a test you doubt; explain instead.

## Claims

The Field-test Threshold is a single estimate near LT2. Do not name an LT1 or LT2 pair, and do not describe it as measured or lab-grade. Tests on a treadmill are not supported.
