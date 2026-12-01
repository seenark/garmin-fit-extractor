//! Light run-detail view of a normalized archive: only what the run page shows.
//! Extensions, source references and identity metadata never leave the archive.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeSet;

/// Samples further apart than this, or either side of a timer pause, break a line.
const GAP_SECONDS: f64 = 5.0;
/// Soft cap on returned points; each line adds at most one partial bucket on top.
const MAX_POINTS: usize = 1000;
const METRICS: usize = 5;

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Archive {
    samples: Vec<Sample>,
    laps: Vec<Lap>,
    timer_events: Vec<TimerEvent>,
    device_reported_thresholds: Value,
    warnings: Value,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Sample {
    elapsed_seconds: Option<f64>,
    speed_mps: Option<f64>,
    pace_seconds_per_km: Option<f64>,
    heart_rate_bpm: Option<f64>,
    power_watts: Option<f64>,
    cadence_steps_per_minute: Option<f64>,
    altitude_meters: Option<f64>,
    distance_meters: Option<f64>,
    timer_running: Option<bool>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Lap {
    index: Option<i64>,
    start_time: Option<String>,
    end_time: Option<String>,
    start_elapsed_seconds: Option<f64>,
    end_elapsed_seconds: Option<f64>,
    /// FIT lap trigger name (manual, distance, session_end, ...).
    trigger: Option<String>,
    summary: LapSummary,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct LapSummary {
    distance_meters: Option<f64>,
    timer_time_seconds: Option<f64>,
    elapsed_time_seconds: Option<f64>,
    moving_time_seconds: Option<f64>,
    average_speed_mps: Option<f64>,
    average_pace_seconds_per_km: Option<f64>,
    average_heart_rate_bpm: Option<f64>,
    average_power_watts: Option<f64>,
    average_cadence_steps_per_minute: Option<f64>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct TimerEvent {
    index: Option<i64>,
    timestamp: Option<String>,
    elapsed_seconds: Option<f64>,
    event: Option<i64>,
    event_type: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Point {
    elapsed_seconds: f64,
    distance_meters: Option<f64>,
    pace_seconds_per_km: Option<f64>,
    heart_rate_bpm: Option<f64>,
    power_watts: Option<f64>,
    cadence_steps_per_minute: Option<f64>,
    altitude_meters: Option<f64>,
}

impl Point {
    fn metrics(&self) -> [Option<f64>; METRICS] {
        [
            self.pace_seconds_per_km,
            self.heart_rate_bpm,
            self.power_watts,
            self.cadence_steps_per_minute,
            self.altitude_meters,
        ]
    }
}

/// A missing or invalid reading is `None`, never 0.
fn point(elapsed_seconds: f64, sample: &Sample) -> Point {
    let finite = |value: Option<f64>| value.filter(|value| value.is_finite());
    let positive = |value: Option<f64>| finite(value).filter(|value| *value > 0.0);
    let non_negative = |value: Option<f64>| finite(value).filter(|value| *value >= 0.0);
    let moving = finite(sample.speed_mps).is_none_or(|speed| speed > 0.0);
    Point {
        elapsed_seconds,
        distance_meters: non_negative(sample.distance_meters),
        pace_seconds_per_km: positive(sample.pace_seconds_per_km).filter(|_| moving),
        heart_rate_bpm: positive(sample.heart_rate_bpm),
        power_watts: non_negative(sample.power_watts),
        cadence_steps_per_minute: non_negative(sample.cadence_steps_per_minute),
        altitude_meters: finite(sample.altitude_meters),
    }
}

/// Continuous lines of timed, running samples. Timer pauses, untimed samples,
/// non-increasing time and gaps over `GAP_SECONDS` start a new line.
fn lines(archive: &Archive) -> Vec<Vec<Point>> {
    let mut events: Vec<(f64, Option<i64>)> = archive
        .timer_events
        .iter()
        .filter(|event| event.event == Some(0))
        .filter_map(|event| {
            Some((
                event.elapsed_seconds.filter(|t| t.is_finite())?,
                event.event_type,
            ))
        })
        .collect();
    events.sort_by(|left, right| left.0.total_cmp(&right.0));
    let mut next = 0;
    let mut running: Option<bool> = None;
    let mut previous: Option<f64> = None;
    let mut lines: Vec<Vec<Point>> = Vec::new();
    for sample in &archive.samples {
        let Some(seconds) = sample
            .elapsed_seconds
            .filter(|t| t.is_finite() && *t >= 0.0)
        else {
            previous = None;
            continue;
        };
        while next < events.len() && events[next].0 <= seconds {
            running = match events[next].1 {
                Some(0) => Some(true),
                Some(1 | 4 | 8 | 9) => Some(false),
                _ => None,
            };
            next += 1;
        }
        let paused = sample
            .timer_running
            .map_or(running == Some(false), |on| !on);
        if paused {
            previous = None;
            continue;
        }
        if previous.is_none_or(|p| seconds <= p || seconds - p > GAP_SECONDS) {
            lines.push(Vec::new());
        }
        lines
            .last_mut()
            .expect("line was just opened")
            .push(point(seconds, sample));
        previous = Some(seconds);
    }
    lines
}

/// Per bucket keeps the first and last point and the min and max of every metric.
/// No smoothing; line starts and ends always survive.
fn downsample(lines: Vec<Vec<Point>>) -> Vec<Vec<Point>> {
    let total: usize = lines.iter().map(Vec::len).sum();
    if total <= MAX_POINTS {
        return lines;
    }
    let size = total.div_ceil(MAX_POINTS / (2 + 2 * METRICS));
    lines
        .into_iter()
        .map(|line| {
            let mut keep = BTreeSet::new();
            for (bucket, points) in line.chunks(size).enumerate() {
                let base = bucket * size;
                keep.insert(base);
                keep.insert(base + points.len() - 1);
                for metric in 0..METRICS {
                    let values = points
                        .iter()
                        .enumerate()
                        .filter_map(|(i, p)| Some((i, p.metrics()[metric]?)));
                    if let Some((i, _)) = values.clone().min_by(|a, b| a.1.total_cmp(&b.1)) {
                        keep.insert(base + i);
                    }
                    if let Some((i, _)) = values.max_by(|a, b| a.1.total_cmp(&b.1)) {
                        keep.insert(base + i);
                    }
                }
            }
            line.into_iter()
                .enumerate()
                .filter_map(|(i, p)| keep.contains(&i).then_some(p))
                .collect()
        })
        .collect()
}

/// Builds the view from the raw archive document bytes.
pub fn build(document: &[u8]) -> Result<Value, serde_json::Error> {
    let archive: Archive = serde_json::from_slice(document)?;
    let original_count = archive.samples.len();
    let lines = downsample(lines(&archive));
    Ok(json!({
        "laps": archive.laps,
        "timerEvents": archive.timer_events,
        "series": {"gapSeconds": GAP_SECONDS, "originalCount": original_count, "lines": lines},
        "deviceReportedThresholds": without_references(archive.device_reported_thresholds),
        "warnings": without_references(archive.warnings),
    }))
}

/// Drops every `sourceReferences` key: the page never shows where a value sits in the FIT bytes.
pub fn without_references(value: Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .filter(|(key, _)| key != "sourceReferences")
                .map(|(key, value)| (key, without_references(value)))
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.into_iter().map(without_references).collect()),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn document(samples: Vec<Value>, events: Value) -> Vec<u8> {
        json!({"samples": samples, "timerEvents": events, "extensions": [{"big": "x"}]})
            .to_string()
            .into_bytes()
    }
    fn sample(t: f64) -> Value {
        json!({"elapsedSeconds": t, "speedMps": 3.0, "paceSecondsPerKm": 333.0, "heartRateBpm": 140.0,
            "powerWatts": 0.0, "cadenceStepsPerMinute": null, "distanceMeters": t * 3.0, "sourceReferences": {"x": 1}})
    }

    #[test]
    fn pause_gap_and_missing_values_break_lines_and_stay_null() {
        let samples = (0..4)
            .chain(9..11)
            .chain(20..23)
            .map(|t| sample(f64::from(t)))
            .collect();
        let events = json!([
            {"event": 0, "eventType": 0, "elapsedSeconds": 0.0},
            {"event": 0, "eventType": 4, "elapsedSeconds": 21.0},
        ]);
        let view = build(&document(samples, events)).unwrap();
        let lines = view["series"]["lines"].as_array().unwrap();
        // 3 -> 9 is a gap > 5 s; 10 -> 20 is a gap; the stop at 21 removes 21 and 22.
        assert_eq!(
            lines
                .iter()
                .map(|l| l.as_array().unwrap().len())
                .collect::<Vec<_>>(),
            [4, 2, 1]
        );
        let first = &lines[0][0];
        assert_eq!(first["powerWatts"], 0.0);
        assert!(first["cadenceStepsPerMinute"].is_null());
        assert!(first.get("sourceReferences").is_none());
        assert_eq!(view["series"]["originalCount"], 9);
    }

    #[test]
    fn downsampling_keeps_extremes_and_line_ends() {
        let samples = (0..5000)
            .map(|t| {
                let mut s = sample(f64::from(t));
                if t == 1234 {
                    s["heartRateBpm"] = json!(199.0);
                }
                s
            })
            .collect();
        let view = build(&document(samples, json!([]))).unwrap();
        let line = view["series"]["lines"][0].as_array().unwrap();
        assert!(line.len() < 1100);
        assert_eq!(line[0]["elapsedSeconds"], 0.0);
        assert_eq!(line.last().unwrap()["elapsedSeconds"], 4999.0);
        assert!(line.iter().any(|p| p["heartRateBpm"] == 199.0));
    }
}
