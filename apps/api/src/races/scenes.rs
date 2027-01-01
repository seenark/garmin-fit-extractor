//! Race Scenes: the races the web app can replay in 3D (ADR 0024), and which runs are of one.
use super::matching::meters;
use std::ops::RangeInclusive;

pub struct Scene {
    pub id: &'static str,
    /// Local date, YYYY-MM-DD.
    day: &'static str,
    /// (latitude, longitude).
    start: (f64, f64),
    meters: RangeInclusive<f64>,
}

/// How far a run's stored start may be from the scene's.
const START_METERS: f64 = 300.0;

const SCENES: [Scene; 1] = [Scene {
    id: "bangsaen21-2026",
    day: "2026-12-20",
    start: (13.2923028, 100.9086402),
    meters: 19_000.0..=23_500.0,
}];

/// The scene a run of this local date, stored start and recorded distance is of.
pub fn of(day: &str, start: Option<(f64, f64)>, distance: Option<f64>) -> Option<&'static Scene> {
    let (start, distance) = start.zip(distance)?;
    SCENES.iter().find(|scene| {
        scene.day == day
            && scene.meters.contains(&distance)
            && meters(start, scene.start) <= START_METERS
    })
}
