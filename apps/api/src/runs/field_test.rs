//! Field-test Threshold preview (ADR 0009): Normalized Data of one run -> test window, LTHR, LT pace,
//! and the checks that decide whether the result needs the runner's confirmation.
//! Pure. Selection sources extend the enums.
use serde::{Deserialize, Serialize};

/// Samples further apart than this are a recording gap, not moving time.
const GAP_SECONDS: f64 = 5.0;
/// The window between the 2nd and 3rd manual lap must last 18-22 minutes.
const WINDOW_SECONDS: std::ops::RangeInclusive<f64> = 1080.0..=1320.0;
/// A single manual lap of 28-32 minutes holds the test as its last 20 minutes.
const LONG_LAP_SECONDS: std::ops::RangeInclusive<f64> = 1680.0..=1920.0;
const TEST_SECONDS: f64 = 1200.0;
/// More missing heart-rate time than this share of the window needs confirmation.
const HR_GAP_SHARE: f64 = 0.1;
/// Second half slower than the first by more than this share is a warning.
const DRIFT_SHARE: f64 = 0.05;
/// Speed variation across one-minute slices above this share is a warning.
const VARIATION_SHARE: f64 = 0.1;
const SLICE_SECONDS: f64 = 60.0;

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Archive {
    samples: Vec<Sample>,
    laps: Vec<Lap>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Sample {
    elapsed_seconds: Option<f64>,
    speed_mps: Option<f64>,
    heart_rate_bpm: Option<f64>,
    distance_meters: Option<f64>,
    timer_running: Option<bool>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Lap {
    trigger: Option<String>,
    start_elapsed_seconds: Option<f64>,
    end_elapsed_seconds: Option<f64>,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum WindowMethod {
    #[serde(rename = "manual-lap-20")]
    ManualLap20,
    #[serde(rename = "manual-lap-30-last-20")]
    ManualLap30Last20,
    #[serde(rename = "user-start")]
    UserStart,
}

impl WindowMethod {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ManualLap20 => "manual-lap-20",
            Self::ManualLap30Last20 => "manual-lap-30-last-20",
            Self::UserStart => "user-start",
        }
    }
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub method: WindowMethod,
    pub start_seconds: f64,
    pub end_seconds: f64,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Ok,
    OkWithWarnings,
    NeedsConfirmation,
    Unusable,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::OkWithWarnings => "ok-with-warnings",
            Self::NeedsConfirmation => "needs-confirmation",
            Self::Unusable => "unusable",
        }
    }
}

/// Reason codes; the web maps each to Thai copy.
#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Check {
    NoWindow,
    NoHeartRate,
    NoPace,
    /// A timer pause inside the window, as seconds from the window start and its length.
    PauseInWindow {
        offset_seconds: f64,
        length_seconds: f64,
    },
    HeartRateGaps,
    PaceSlowsDown,
    PaceVaries,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub window: Option<Window>,
    pub lthr_bpm: Option<f64>,
    pub lt_pace_seconds_per_km: Option<f64>,
    pub moving_seconds: f64,
    pub checks: Vec<Check>,
    pub status: Status,
}

impl Preview {
    /// Permanent note stored with a saved result; `None` when nothing needs explaining.
    pub fn note(&self, confirmed: bool) -> Option<String> {
        let mut notes = Vec::new();
        if let Some(window) = self.window.filter(|w| w.method == WindowMethod::UserStart) {
            let minute = window.start_seconds / 60.0;
            notes.push(format!(
                "ผู้ใช้ระบุช่วงเทสต์เริ่มนาทีที่ {}",
                (minute * 10.0).round() / 10.0
            ));
        }
        if confirmed {
            notes.push("ผู้ใช้ยืนยันใช้ผลนี้ต่อ แม้ข้อมูลในช่วงเทสต์ยังไม่ครบตามเกณฑ์".to_owned());
        }
        (!notes.is_empty()).then(|| notes.join(" · "))
    }
}

/// A user-chosen start wins. Otherwise the span from the end of the 2nd to the end of the 3rd manual
/// lap, then the last 20 minutes of any span between consecutive manual boundaries (the start of the
/// first manual lap, then the end of each) lasting 28-32 minutes: with Lap #2 forgotten, Auto Laps
/// inside the effort split it into laps that are each shorter. Auto Laps (distance, time, ...) are
/// not boundaries the runner pressed.
fn find_window(laps: &[Lap], user_start: Option<f64>) -> Option<Window> {
    let window = |method, start_seconds, end_seconds| Window {
        method,
        start_seconds,
        end_seconds,
    };
    if let Some(start) = user_start {
        return Some(window(WindowMethod::UserStart, start, start + TEST_SECONDS));
    }
    let manual = || {
        laps.iter()
            .filter(|lap| lap.trigger.as_deref() == Some("manual"))
    };
    let ends: Vec<f64> = manual()
        .filter_map(|lap| lap.end_elapsed_seconds.filter(|t| t.is_finite()))
        .collect();
    if let [_, start, end, ..] = ends[..]
        && WINDOW_SECONDS.contains(&(end - start))
    {
        return Some(window(WindowMethod::ManualLap20, start, end));
    }
    let first_start = manual()
        .next()
        .and_then(|lap| lap.start_elapsed_seconds.filter(|t| t.is_finite()));
    let bounds: Vec<f64> = first_start.into_iter().chain(ends).collect();
    bounds
        .windows(2)
        .rfind(|pair| LONG_LAP_SECONDS.contains(&(pair[1] - pair[0])))
        .map(|pair| {
            window(
                WindowMethod::ManualLap30Last20,
                pair[1] - TEST_SECONDS,
                pair[1],
            )
        })
}

type Points<'a> = Vec<(f64, &'a Sample)>;

#[derive(Default, Clone, Copy)]
struct Measure {
    moving: f64,
    hr_seconds: f64,
    hr_sum: f64,
    distance: f64,
}

impl Measure {
    fn lthr(&self) -> Option<f64> {
        (self.hr_seconds > 0.0).then_some(self.hr_sum / self.hr_seconds)
    }
    fn pace(&self) -> Option<f64> {
        (self.moving > 0.0 && self.distance > 0.0).then_some(self.moving / self.distance * 1000.0)
    }
}

/// Moving time, time-weighted HR and distance of the timer-running sample intervals in [from, to].
fn measure(points: &Points, from: f64, to: f64) -> Measure {
    let mut m = Measure::default();
    for pair in points.windows(2) {
        let ((t0, s0), (t1, s1)) = (pair[0], pair[1]);
        let step = t1 - t0;
        if s0.timer_running == Some(false) || !(step > 0.0 && step <= GAP_SECONDS) {
            continue;
        }
        let (a, b) = (t0.max(from), t1.min(to));
        if b <= a {
            continue;
        }
        let seconds = b - a;
        m.moving += seconds;
        if let Some(hr) = s0.heart_rate_bpm.filter(|hr| *hr > 0.0) {
            m.hr_seconds += seconds;
            m.hr_sum += hr * seconds;
        }
        m.distance += match (s0.distance_meters, s1.distance_meters) {
            (Some(d0), Some(d1)) if d1 >= d0 => (d1 - d0) * seconds / step,
            _ => s0.speed_mps.filter(|v| *v > 0.0).unwrap_or(0.0) * seconds,
        };
    }
    m
}

/// Timer pauses overlapping [from, to] as (start, length) in elapsed seconds; adjacent intervals merge.
fn pauses(points: &Points, from: f64, to: f64) -> Vec<(f64, f64)> {
    let mut found: Vec<(f64, f64)> = Vec::new();
    for pair in points.windows(2) {
        let ((t0, s0), (t1, _)) = (pair[0], pair[1]);
        let (a, b) = (t0.max(from), t1.min(to));
        if s0.timer_running != Some(false) || b <= a {
            continue;
        }
        match found.last_mut() {
            Some((start, length)) if *start + *length == a => *length += b - a,
            _ => found.push((a, b - a)),
        }
    }
    found
}

/// Coefficient of variation of the speed over one-minute slices; `None` below five usable slices.
fn speed_variation(points: &Points, window: Window) -> Option<f64> {
    let slices = ((window.end_seconds - window.start_seconds) / SLICE_SECONDS) as usize;
    let speeds: Vec<f64> = (0..slices)
        .filter_map(|i| {
            let from = window.start_seconds + i as f64 * SLICE_SECONDS;
            measure(points, from, from + SLICE_SECONDS)
                .pace()
                .map(|p| 1000.0 / p)
        })
        .collect();
    if speeds.len() < 5 {
        return None;
    }
    let mean = speeds.iter().sum::<f64>() / speeds.len() as f64;
    let variance = speeds.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / speeds.len() as f64;
    Some(variance.sqrt() / mean)
}

pub fn preview(
    archive: &[u8],
    user_start_seconds: Option<f64>,
) -> Result<Preview, serde_json::Error> {
    let archive: Archive = serde_json::from_slice(archive)?;
    let Some(window) = find_window(&archive.laps, user_start_seconds) else {
        return Ok(Preview {
            window: None,
            lthr_bpm: None,
            lt_pace_seconds_per_km: None,
            moving_seconds: 0.0,
            checks: vec![Check::NoWindow],
            status: Status::Unusable,
        });
    };
    let points: Points = archive
        .samples
        .iter()
        .filter_map(|s| Some((s.elapsed_seconds.filter(|t| t.is_finite())?, s)))
        .collect();
    let whole = measure(&points, window.start_seconds, window.end_seconds);
    let (lthr_bpm, lt_pace_seconds_per_km) = (whole.lthr(), whole.pace());
    let mut checks: Vec<Check> = pauses(&points, window.start_seconds, window.end_seconds)
        .into_iter()
        .map(|(start, length)| Check::PauseInWindow {
            offset_seconds: start - window.start_seconds,
            length_seconds: length,
        })
        .collect();
    match lthr_bpm {
        None => checks.push(Check::NoHeartRate),
        Some(_) if whole.hr_seconds < whole.moving * (1.0 - HR_GAP_SHARE) => {
            checks.push(Check::HeartRateGaps)
        }
        Some(_) => {}
    }
    if lt_pace_seconds_per_km.is_none() {
        checks.push(Check::NoPace);
    }
    let middle = (window.start_seconds + window.end_seconds) / 2.0;
    let halves = (
        measure(&points, window.start_seconds, middle).pace(),
        measure(&points, middle, window.end_seconds).pace(),
    );
    if matches!(halves, (Some(first), Some(second)) if second > first * (1.0 + DRIFT_SHARE)) {
        checks.push(Check::PaceSlowsDown);
    }
    if speed_variation(&points, window).is_some_and(|cv| cv > VARIATION_SHARE) {
        checks.push(Check::PaceVaries);
    }
    let needs_confirmation = |c: &Check| {
        matches!(
            c,
            Check::NoPace | Check::NoHeartRate | Check::PauseInWindow { .. } | Check::HeartRateGaps
        )
    };
    let status = if lthr_bpm.is_none() && lt_pace_seconds_per_km.is_none() {
        Status::Unusable
    } else if checks.iter().any(needs_confirmation) {
        Status::NeedsConfirmation
    } else if checks.is_empty() {
        Status::Ok
    } else {
        Status::OkWithWarnings
    };
    Ok(Preview {
        window: Some(window),
        lthr_bpm,
        lt_pace_seconds_per_km,
        moving_seconds: whole.moving,
        checks,
        status,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn archive(laps: &[(&str, f64)], pause: Option<(f64, f64)>) -> Vec<u8> {
        let samples: Vec<_> = (0..=3000)
            .map(|t| {
                let t = f64::from(t);
                let paused = pause.is_some_and(|(a, b)| t >= a && t < b);
                json!({"elapsedSeconds": t, "speedMps": 3.0, "heartRateBpm": if t < 1500.0 { 120 } else { 160 },
                    "distanceMeters": t * 3.0, "timerRunning": !paused})
            })
            .collect();
        let laps: Vec<_> = laps
            .iter()
            .map(|(trigger, end)| json!({"trigger": trigger, "endElapsedSeconds": end}))
            .collect();
        json!({"samples": samples, "laps": laps})
            .to_string()
            .into_bytes()
    }

    #[test]
    fn window_is_between_2nd_and_3rd_manual_lap_and_ignores_auto_laps() {
        let laps = [
            ("distance", 300.0),
            ("manual", 900.0),
            ("distance", 1200.0),
            ("manual", 1500.0),
            ("manual", 2700.0),
        ];
        let result = preview(&archive(&laps, None), None).unwrap();
        let window = result.window.unwrap();
        assert_eq!((window.start_seconds, window.end_seconds), (1500.0, 2700.0));
        assert_eq!(result.status, Status::Ok);
        assert_eq!(result.lthr_bpm, Some(160.0));
        assert_eq!(
            result.lt_pace_seconds_per_km.map(|p| p.round()),
            Some(333.0)
        );
    }

    #[test]
    fn forgotten_lap_2_is_found_across_auto_laps_inside_the_effort() {
        let laps = [
            ("distance", 300.0),
            ("manual", 900.0),
            ("distance", 1500.0),
            ("distance", 2100.0),
            ("manual", 2700.0),
        ];
        let window = preview(&archive(&laps, None), None)
            .unwrap()
            .window
            .unwrap();
        assert_eq!(
            (window.method, window.start_seconds, window.end_seconds),
            (WindowMethod::ManualLap30Last20, 1500.0, 2700.0)
        );
    }

    #[test]
    fn auto_laps_alone_give_no_window() {
        let laps = [
            ("distance", 900.0),
            ("distance", 1500.0),
            ("distance", 2700.0),
        ];
        let result = preview(&archive(&laps, None), None).unwrap();
        assert!(result.window.is_none());
        assert_eq!(result.checks, vec![Check::NoWindow]);
        assert_eq!(result.status, Status::Unusable);
    }

    #[test]
    fn paused_time_is_not_moving_time() {
        let laps = [("manual", 900.0), ("manual", 1500.0), ("manual", 2700.0)];
        let result = preview(&archive(&laps, Some((2000.0, 2100.0))), None).unwrap();
        assert_eq!(result.moving_seconds, 1100.0);
    }

    #[test]
    fn pause_in_window_needs_confirmation_and_is_described() {
        let laps = [("manual", 900.0), ("manual", 1500.0), ("manual", 2700.0)];
        let result = preview(&archive(&laps, Some((2000.0, 2100.0))), None).unwrap();
        assert_eq!(result.status, Status::NeedsConfirmation);
        assert_eq!(
            result.checks,
            vec![Check::PauseInWindow {
                offset_seconds: 500.0,
                length_seconds: 100.0
            }]
        );
    }

    #[test]
    fn user_start_gives_a_20_minute_window() {
        let result = preview(&archive(&[("distance", 900.0)], None), Some(1500.0)).unwrap();
        let window = result.window.unwrap();
        assert_eq!(
            (window.method, window.start_seconds, window.end_seconds),
            (WindowMethod::UserStart, 1500.0, 2700.0)
        );
        assert_eq!(result.status, Status::Ok);
    }
}
