---
when: Reading or explaining a Run Activity: pace, heart rate, laps, zones, how a workout went.
scopes: activities:read
---
# Analyze a run

Reply in the runner's language. When you point to a screen of the app, use its Thai name: ซิงก์ (Garmin sync), ดึงย้อนหลัง (backfill), แผนซ้อม (plan), รองเท้า (shoes), หน้า LT (threshold).

## Reading order

1. Find the run with `list_activities`. Narrow it with `list_activities.from` and `list_activities.to` when the runner names a day; do not page through history for one run.
2. Read the overview with `get_activity` (quality, zones, the matched Planned Workout, lap and segment counts). Then read the laps with `get_activity.include` `["laps"]`. Request Detected Segments page by page (`get_activity.segmentsOffset`) only when the laps are not enough.
3. Request `get_activity_samples` only for one narrow window that the laps or segments point to (a surge, a drop in pace, a heart-rate drift). Use `get_activity_samples.resolutionSeconds` 10 or 30 for a wide look, 1 only for a short window, and ask only for the `get_activity_samples.metrics` you need.

## Laps and Detected Segments

- A Garmin Lap is what the watch recorded: a button press or an Auto Lap. Keep it as recorded.
- A Detected Segment is a pattern Runner's Garage found in the data (steady workload, repeated surges, a pause). It is an observation, not the runner's intent. Never call a segment tempo, race or maximal effort because of it. If the intent matters, use the Run Type or ask the runner.
- Read Data Quality (coverage, gaps) before drawing conclusions. A gap or a weak signal limits what you can say.
- Treadmill pace from a watch is unreliable. Say so and lean on heart rate and time.

## Zones

- Use the hrZones edges that `get_thresholds` returns: they are the zones the runner's pages use, from the LTHR percentages (Z1 below 85%, Z2 85-89%, Z3 90-94%, Z4 95-99%, Z5 100% and above), the watch, or Custom HR Zones. Name the source.
- They are estimates. Say so once.
- With no zone source, say the zones are not available. Do not invent an LTHR from a maximum heart rate or from the best effort in the history. Suggest an LT Test Run instead.
- A Device-reported Threshold is a device setting, not the Field-test Threshold.

## How to answer

1. State the recorded facts first (distance, time, pace, heart rate, laps), as a Recorded Metric.
2. Then what Runner's Garage derived (segments, lap and zone statistics, extremes), as a Derived Analysis.
3. Then your coaching reading, labelled as your own opinion.

Compare with the plan only through the matched Planned Workout in the run. Keep claims descriptive: no LT1 or LT2 split, no lactate, VO2max, fatigue or injury claims from heart rate and pace. The Field-test Threshold is one estimate near LT2 from a field test, not a lab result.
