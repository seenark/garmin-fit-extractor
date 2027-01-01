//! Route Shape: the outline of a run as unitless 0..1 points. No latitude, longitude, bounding
//! box or scale survives, so the shape can be drawn on a Share Card without locating the run.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BinaryHeap;

/// Most points a Route Shape carries.
pub const MAX_POINTS: usize = 256;
/// Chords shorter than this (in the 0..1 frame) are not worth a point.
const TOLERANCE: f64 = 0.0005;
/// FIT positions are sint32 semicircles: 2^31 semicircles are 180 degrees.
const SEMICIRCLES_TO_DEGREES: f64 = 180.0 / 2_147_483_648.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RouteShape {
    pub points: Vec<[f64; 2]>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Decoded {
    messages: Vec<Message>,
}
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Message {
    global_message_number: u64,
    fields: Vec<Field>,
}
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Field {
    field_number: u64,
    raw_value: Value,
    validity: String,
    role: String,
    developer_identity: Value,
}

/// Reads (latitude, longitude) degrees from the record messages of a decoded archive document.
/// Records without a valid pair of native position fields are skipped.
pub fn positions(decoded_archive: &[u8]) -> Result<Vec<(f64, f64)>, serde_json::Error> {
    let decoded: Decoded = serde_json::from_slice(decoded_archive)?;
    Ok(decoded
        .messages
        .iter()
        .filter(|m| m.global_message_number == 20)
        .filter_map(|m| Some((coordinate(m, 0)?, coordinate(m, 1)?)))
        .collect())
}

/// The raw value of a record's valid native field.
fn raw(message: &Message, number: u64) -> Option<f64> {
    message
        .fields
        .iter()
        .find(|f| {
            f.field_number == number
                && f.role == "native"
                && f.validity == "valid"
                && f.developer_identity.is_null()
        })
        .and_then(|f| f.raw_value.as_f64())
}

fn coordinate(message: &Message, number: u64) -> Option<f64> {
    raw(message, number).map(|semicircles| semicircles * SEMICIRCLES_TO_DEGREES)
}

/// Unix time of the FIT epoch, 1989-12-31T00:00:00Z.
const FIT_EPOCH: i64 = 631_065_600;

/// A run over time, one element of each array per sample. Race Replay draws it (ADR 0024).
#[derive(Default, Serialize)]
pub struct Track {
    /// Unix seconds, strictly rising.
    pub time: Vec<i64>,
    pub lon: Vec<f64>,
    pub lat: Vec<f64>,
    /// Cumulative metres, never falling.
    pub distance: Vec<f64>,
}

/// The records of a decoded archive document that have a time, a position and a distance.
pub fn track(decoded_archive: &[u8]) -> Result<Track, serde_json::Error> {
    let decoded: Decoded = serde_json::from_slice(decoded_archive)?;
    let round = |value: f64, per: f64| (value * per).round() / per;
    let mut track = Track::default();
    for message in decoded
        .messages
        .iter()
        .filter(|m| m.global_message_number == 20)
    {
        let (Some(time), Some(lat), Some(lon), Some(centimetres)) = (
            raw(message, 253),
            coordinate(message, 0),
            coordinate(message, 1),
            raw(message, 5),
        ) else {
            continue;
        };
        let time = FIT_EPOCH + time as i64;
        if track.time.last().is_some_and(|last| time <= *last) {
            continue;
        }
        let before = track.distance.last().copied().unwrap_or(0.0);
        track.time.push(time);
        track.lat.push(round(lat, 1e7));
        track.lon.push(round(lon, 1e7));
        track.distance.push((centimetres / 100.0).max(before));
    }
    Ok(track)
}

/// Projects (latitude, longitude) degrees to a Route Shape.
///
/// Equirectangular, x scaled by cos(mean latitude), north up. The larger span is scaled to
/// exactly 0..1 and the shorter axis is centred, so the aspect ratio survives. The whole route
/// is kept, simplified with Ramer-Douglas-Peucker to at most [`MAX_POINTS`]. Points outside the
/// valid coordinate range are skipped. `None` when fewer than two usable points remain or they
/// all coincide (nothing to draw).
pub fn shape(points: &[(f64, f64)]) -> Option<RouteShape> {
    outline(points).map(|(shape, _)| shape)
}

/// Version of the icon route and Summary Card projection derivation; a change re-runs the icon backfill for every run.
pub const ICON_VERSION: &str = "icon-route-2";
/// Points an icon route carries.
pub const ICON_POINTS: usize = 32;

/// The Route Shape resampled for a run icon: [`ICON_POINTS`] points evenly spaced along the
/// path, refitted so the larger span is exactly 0..1 and the shorter axis is centred. Like the
/// shape it carries no coordinates, scale or start location. `None` when there is no shape.
pub fn icon(points: &[(f64, f64)]) -> Option<Vec<[f64; 2]>> {
    let shape = shape(points)?.points;
    let mut cumulative = vec![0.0];
    for pair in shape.windows(2) {
        let last = *cumulative.last().unwrap();
        cumulative.push(last + (pair[1][0] - pair[0][0]).hypot(pair[1][1] - pair[0][1]));
    }
    let total = *cumulative.last().unwrap();
    if !(total.is_finite() && total > 0.0) {
        return None;
    }
    let mut segment = 0;
    let resampled: Vec<[f64; 2]> = (0..ICON_POINTS)
        .map(|i| {
            let target = total * i as f64 / (ICON_POINTS - 1) as f64;
            while segment + 2 < cumulative.len() && cumulative[segment + 1] < target {
                segment += 1;
            }
            let (from, to) = (shape[segment], shape[segment + 1]);
            let length = cumulative[segment + 1] - cumulative[segment];
            let t = if length > 0.0 {
                ((target - cumulative[segment]) / length).clamp(0.0, 1.0)
            } else {
                0.0
            };
            [
                from[0] + (to[0] - from[0]) * t,
                from[1] + (to[1] - from[1]) * t,
            ]
        })
        .collect();
    let (mut min, mut max) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
    for p in &resampled {
        for axis in 0..2 {
            min[axis] = min[axis].min(p[axis]);
            max[axis] = max[axis].max(p[axis]);
        }
    }
    let span = [max[0] - min[0], max[1] - min[1]];
    let largest = span[0].max(span[1]);
    if largest <= 0.0 {
        return None;
    }
    let margin = [
        (1.0 - span[0] / largest) / 2.0,
        (1.0 - span[1] / largest) / 2.0,
    ];
    let round = |v: f64| (v * 1_000.0).round() / 1_000.0;
    Some(
        resampled
            .iter()
            .map(|p| {
                [
                    round((p[0] - min[0]) / largest + margin[0]),
                    round((p[1] - min[1]) / largest + margin[1]),
                ]
            })
            .collect(),
    )
}

/// Thailand, the area the self-hosted map tiles cover (west, south, east, north in degrees).
/// The tile build script uses the same box.
pub const COVERAGE: [f64; 4] = [97.3, 5.6, 105.7, 20.5];

/// True when every valid point lies inside [`COVERAGE`].
pub fn within_coverage(points: &[(f64, f64)]) -> bool {
    points.iter().all(|&(lat, lon)| {
        (COVERAGE[0]..=COVERAGE[2]).contains(&lon) && (COVERAGE[1]..=COVERAGE[3]).contains(&lat)
    })
}

/// The geographic extent of the Route Shape unit square [0,1]², margins included: the inverse of
/// the normalisation in [`shape`]. A shape point (u, v) is at lon = west + u·(east−west),
/// lat = north − v·(north−south). It is owner-only data and never part of a shared payload.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Frame {
    pub north: f64,
    pub south: f64,
    pub west: f64,
    pub east: f64,
}

/// [`shape`] plus the [`Frame`] it was normalised against.
pub fn outline(points: &[(f64, f64)]) -> Option<(RouteShape, Frame)> {
    let valid: Vec<(f64, f64)> = points
        .iter()
        .copied()
        .filter(|(lat, lon)| {
            lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 && lon.abs() <= 180.0
        })
        .collect();
    if valid.len() < 2 {
        return None;
    }
    let mean_lat = valid.iter().map(|p| p.0).sum::<f64>() / valid.len() as f64;
    let scale = mean_lat.to_radians().cos();
    let projected: Vec<[f64; 2]> = valid.iter().map(|(lat, lon)| [lon * scale, -lat]).collect();
    let (mut min, mut max) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
    for p in &projected {
        for axis in 0..2 {
            min[axis] = min[axis].min(p[axis]);
            max[axis] = max[axis].max(p[axis]);
        }
    }
    let span = [max[0] - min[0], max[1] - min[1]];
    let largest = span[0].max(span[1]);
    if !(largest.is_finite() && largest > 0.0) {
        return None;
    }
    let margin = [
        (1.0 - span[0] / largest) / 2.0,
        (1.0 - span[1] / largest) / 2.0,
    ];
    let unit: Vec<[f64; 2]> = projected
        .iter()
        .map(|p| {
            [
                (p[0] - min[0]) / largest + margin[0],
                (p[1] - min[1]) / largest + margin[1],
            ]
        })
        .collect();
    // Extremes are anchors, so simplification never shrinks the 0..1 extent.
    let mut anchors = vec![0, unit.len() - 1];
    for axis in 0..2 {
        let lowest = (0..unit.len()).fold(0, |best, i| {
            if unit[i][axis] < unit[best][axis] {
                i
            } else {
                best
            }
        });
        let highest = (0..unit.len()).fold(0, |best, i| {
            if unit[i][axis] > unit[best][axis] {
                i
            } else {
                best
            }
        });
        anchors.extend([lowest, highest]);
    }
    anchors.sort_unstable();
    anchors.dedup();
    let round = |v: f64| (v * 10_000.0).round() / 10_000.0;
    let west = (min[0] - margin[0] * largest) / scale;
    let north = margin[1] * largest - min[1];
    let shape = RouteShape {
        points: simplify(&unit, &anchors)
            .into_iter()
            .map(|i| [round(unit[i][0]), round(unit[i][1])])
            .collect(),
    };
    Some((
        shape,
        Frame {
            north,
            south: north - largest,
            west,
            east: west + largest / scale,
        },
    ))
}

/// A chord (first, last) whose farthest interior point is `split`, `distance` away from it.
struct Chord {
    distance: f64,
    first: usize,
    split: usize,
    last: usize,
}
impl PartialEq for Chord {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}
impl Eq for Chord {}
impl PartialOrd for Chord {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Chord {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.distance
            .total_cmp(&other.distance)
            .then(other.first.cmp(&self.first))
    }
}

fn chord(points: &[[f64; 2]], first: usize, last: usize) -> Option<Chord> {
    let (a, b) = (points[first], points[last]);
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let length = dx.hypot(dy);
    let mut best: Option<Chord> = None;
    for (offset, p) in points[first + 1..last].iter().enumerate() {
        let distance = if length == 0.0 {
            (p[0] - a[0]).hypot(p[1] - a[1])
        } else {
            ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx).abs() / length
        };
        if best.as_ref().is_none_or(|c| distance > c.distance) {
            best = Some(Chord {
                distance,
                first,
                split: first + 1 + offset,
                last,
            });
        }
    }
    best.filter(|c| c.distance > TOLERANCE)
}

/// Ramer-Douglas-Peucker, always splitting the worst chord next, stopping at the tolerance or
/// the point budget. Returns kept indices in order, anchors included.
fn simplify(points: &[[f64; 2]], anchors: &[usize]) -> Vec<usize> {
    let mut kept = anchors.to_vec();
    let mut heap: BinaryHeap<Chord> = anchors
        .windows(2)
        .filter_map(|pair| chord(points, pair[0], pair[1]))
        .collect();
    while kept.len() < MAX_POINTS {
        let Some(worst) = heap.pop() else { break };
        kept.push(worst.split);
        heap.extend(chord(points, worst.first, worst.split));
        heap.extend(chord(points, worst.split, worst.last));
    }
    kept.sort_unstable();
    kept
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn extent(shape: &RouteShape) -> ([f64; 2], [f64; 2]) {
        let mut min = [f64::INFINITY; 2];
        let mut max = [f64::NEG_INFINITY; 2];
        for p in &shape.points {
            for axis in 0..2 {
                min[axis] = min[axis].min(p[axis]);
                max[axis] = max[axis].max(p[axis]);
            }
        }
        (min, max)
    }

    #[test]
    fn wide_route_spans_x_fully_keeps_aspect_and_is_centred_vertically() {
        // At 60 degrees latitude 0.4 degrees of longitude are as long as 0.2 degrees of latitude.
        let route = shape(&[(60.0, 10.0), (60.1, 10.2), (60.0, 10.4)]).unwrap();
        let (min, max) = extent(&route);
        assert_eq!((min[0], max[0]), (0.0, 1.0));
        let height = max[1] - min[1];
        assert!((height - 0.5).abs() < 0.01, "{height}");
        assert!(((min[1] + max[1]) / 2.0 - 0.5).abs() < 1e-3);
    }

    #[test]
    fn tall_route_is_north_up_and_spans_y_fully() {
        let route = shape(&[(10.0, 0.0), (10.5, 0.0), (11.0, 0.01)]).unwrap();
        let (min, max) = extent(&route);
        assert_eq!((min[1], max[1]), (0.0, 1.0));
        assert!(route.points.first().unwrap()[1] > route.points.last().unwrap()[1]);
    }

    #[test]
    fn corner_and_endpoints_are_kept() {
        let route = shape(&[(0.0, 0.0), (0.0, 0.05), (0.0, 0.1), (-0.1, 0.1)]).unwrap();
        assert_eq!(route.points, vec![[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]]);
    }

    #[test]
    fn straight_line_collapses_to_its_endpoints() {
        let line: Vec<(f64, f64)> = (0..100).map(|i| (i as f64 * 0.001, 5.0)).collect();
        let route = shape(&line).unwrap();
        assert_eq!(route.points, vec![[0.5, 1.0], [0.5, 0.0]]);
    }

    #[test]
    fn dense_wiggly_loop_is_capped_and_keeps_the_full_extent() {
        let n = 5000;
        let looped: Vec<(f64, f64)> = (0..n)
            .map(|i| {
                let t = i as f64 / (n - 1) as f64 * std::f64::consts::TAU;
                (
                    45.0 + 0.01 * t.sin() + 0.0002 * (50.0 * t).sin(),
                    7.0 + 0.014 * t.cos(),
                )
            })
            .collect();
        let route = shape(&looped).unwrap();
        assert!(route.points.len() <= MAX_POINTS && route.points.len() > 50);
        let (min, max) = extent(&route);
        assert!(min.iter().chain(&max).all(|v| (0.0..=1.0).contains(v)));
        assert!((min[0] == 0.0 && max[0] == 1.0) || (min[1] == 0.0 && max[1] == 1.0));
    }

    #[test]
    fn degenerate_input_yields_no_shape_and_no_nan() {
        assert_eq!(shape(&[]), None);
        assert_eq!(shape(&[(1.0, 2.0)]), None);
        assert_eq!(shape(&[(1.0, 2.0), (1.0, 2.0), (1.0, 2.0)]), None);
        assert_eq!(
            shape(&[
                (f64::NAN, 2.0),
                (1.0, f64::INFINITY),
                (95.0, 0.0),
                (1.0, 2.0)
            ]),
            None
        );
    }

    #[test]
    fn invalid_points_are_skipped_not_fatal() {
        let route = shape(&[(1.0, 1.0), (f64::NAN, 1.0), (1.0, 1.1)]).unwrap();
        assert_eq!(route.points.len(), 2);
    }

    #[test]
    fn positions_read_valid_native_semicircles_only() {
        let semicircles = |degrees: f64| (degrees * 2_147_483_648.0 / 180.0).round() as i64;
        let field = |number: u64, raw: Value, validity: &str| json!({"fieldNumber":number,"rawValue":raw,"validity":validity,"role":"native","developerIdentity":null});
        let archive = json!({"messages":[
            {"globalMessageNumber":20,"fields":[field(0,json!(semicircles(12.5)),"valid"),field(1,json!(semicircles(-98.25)),"valid")]},
            {"globalMessageNumber":20,"fields":[field(0,json!(2147483647),"invalid"),field(1,json!(2147483647),"invalid")]},
            {"globalMessageNumber":20,"fields":[field(3,json!(140),"valid")]},
            {"globalMessageNumber":21,"fields":[field(0,json!(semicircles(1.0)),"valid"),field(1,json!(semicircles(1.0)),"valid")]}
        ]});
        let found = positions(archive.to_string().as_bytes()).unwrap();
        assert_eq!(found.len(), 1);
        assert!((found[0].0 - 12.5).abs() < 1e-6 && (found[0].1 + 98.25).abs() < 1e-6);
    }

    #[test]
    fn frame_inverts_the_normalisation() {
        // A wide, off-centre route in Bangkok: unit margins on the y axis are non-zero.
        let route = [
            (13.70, 100.50),
            (13.72, 100.53),
            (13.71, 100.58),
            (13.73, 100.60),
        ];
        let (shape, frame) = outline(&route).unwrap();
        assert_eq!(shape.points.len(), route.len());
        let round = |v: f64| (v * 10_000.0).round() / 10_000.0;
        for (&(lat, lon), point) in route.iter().zip(&shape.points) {
            let u = (lon - frame.west) / (frame.east - frame.west);
            let v = (frame.north - lat) / (frame.north - frame.south);
            assert!((round(u) - point[0]).abs() < 1e-6, "{u} {point:?}");
            assert!((round(v) - point[1]).abs() < 1e-6, "{v} {point:?}");
        }
    }

    #[test]
    fn coverage_is_the_thailand_box() {
        assert!(within_coverage(&[(13.7, 100.5), (18.8, 98.9)]));
        assert!(!within_coverage(&[(13.7, 100.5), (1.35, 103.8)]));
        assert!(!within_coverage(&[(13.7, 100.5), (f64::NAN, 100.0)]));
    }

    #[test]
    fn icon_has_fixed_point_count_and_fills_the_unit_square() {
        let n = 2000;
        let looped: Vec<(f64, f64)> = (0..n)
            .map(|i| {
                let t = i as f64 / (n - 1) as f64 * std::f64::consts::TAU;
                (13.7 + 0.01 * t.sin(), 100.5 + 0.02 * t.cos())
            })
            .collect();
        let points = icon(&looped).unwrap();
        assert_eq!(points.len(), ICON_POINTS);
        let max = |axis: usize| points.iter().map(|p| p[axis]).fold(f64::MIN, f64::max);
        let min = |axis: usize| points.iter().map(|p| p[axis]).fold(f64::MAX, f64::min);
        assert_eq!((min(0), max(0)), (0.0, 1.0));
        assert!(points.iter().flatten().all(|v| (0.0..=1.0).contains(v)));
        assert_eq!(icon(&[(1.0, 2.0)]), None);
    }
}
