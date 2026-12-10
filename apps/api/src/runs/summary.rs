//! Per-run projections stored at processing time: the icon outline and what the Summary Card needs
//! (elevation gain, Route Shape, its geographic frame). Both derive from the pinned archives.
use super::{route_shape, view};
use serde_json::{Value, json};

pub struct Projections {
    pub icon: Option<Value>,
    pub summary: Value,
}

/// Same rule as the run page's `elevationGain` (apps/web/src/lib/run-detail.ts): the sum of positive
/// altitude steps along each line of the light view's series, missing readings skipped; `None` without any.
pub fn elevation_gain(view: &Value) -> Option<f64> {
    let mut gain = 0.0;
    let mut seen = false;
    for line in view["series"]["lines"].as_array()? {
        let mut previous: Option<f64> = None;
        for point in line.as_array()? {
            let Some(altitude) = point["altitudeMeters"].as_f64() else {
                continue;
            };
            seen = true;
            gain += previous.map_or(0.0, |before| (altitude - before).max(0.0));
            previous = Some(altitude);
        }
    }
    seen.then_some(gain)
}

/// `normalized` is the normalized archive document; without it (or when unreadable) elevation is null.
pub fn project(decoded: &[u8], normalized: Option<&[u8]>) -> Projections {
    let points = route_shape::positions(decoded).unwrap_or_default();
    let outline = route_shape::outline(&points);
    let elevation = normalized
        .and_then(|bytes| view::build(bytes).ok())
        .and_then(|view| elevation_gain(&view));
    Projections {
        icon: route_shape::icon(&points).map(|points| json!(points)),
        summary: json!({
            "elevationGainMeters": elevation,
            "routeShape": outline.as_ref().map(|(shape, _)| shape),
            "frame": outline.as_ref().map(|(_, frame)| frame),
            "covered": route_shape::within_coverage(&points),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elevation_sums_climbs_per_line_and_skips_missing() {
        let view = json!({"series":{"lines":[
            [{"altitudeMeters":10.0},{"altitudeMeters":null},{"altitudeMeters":15.0},{"altitudeMeters":12.0}],
            [{"altitudeMeters":100.0},{"altitudeMeters":101.5}]]}});
        assert_eq!(elevation_gain(&view), Some(6.5));
        assert_eq!(
            elevation_gain(&json!({"series":{"lines":[[{"altitudeMeters":null}]]}})),
            None
        );
    }
}
