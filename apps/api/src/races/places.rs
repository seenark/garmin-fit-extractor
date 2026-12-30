//! Thai provinces, from the boundaries Year Provinces draws: a port of `apps/web/src/lib/year-wrap/provinces-map.ts`.
//! Boundaries are OpenStreetMap data through geoBoundaries, ODbL 1.0.
use serde::Deserialize;
use std::sync::LazyLock;

/// A start this close to a province still counts as in it: a beach run can begin just past the simplified coastline.
const EDGE_METERS: f64 = 250.0;
const METERS_PER_DEGREE: f64 = 111_320.0;

/// A TopoJSON topology: quantized, delta-encoded arcs, and rings that list arcs (`!i` is arc i reversed).
#[derive(Deserialize)]
struct Data {
    transform: Transform,
    arcs: Vec<Vec<[f64; 2]>>,
    provinces: Vec<Encoded>,
}
#[derive(Deserialize)]
struct Transform {
    scale: [f64; 2],
    translate: [f64; 2],
}
#[derive(Deserialize)]
struct Encoded {
    iso: String,
    name: String,
    polygons: Vec<Vec<Vec<i64>>>,
}

/// (longitude, latitude).
type Ring = Vec<(f64, f64)>;
struct Polygon {
    rings: Vec<Ring>,
    west: f64,
    east: f64,
    south: f64,
    north: f64,
}
struct Province {
    iso: String,
    name: String,
    polygons: Vec<Polygon>,
}

static PROVINCES: LazyLock<Vec<Province>> = LazyLock::new(|| {
    let data: Data = serde_json::from_str(include_str!(
        "../../../web/src/lib/year-wrap/provinces.json"
    ))
    .expect("provinces.json is checked in");
    let [sx, sy] = data.transform.scale;
    let [tx, ty] = data.transform.translate;
    let lines: Vec<Ring> = data
        .arcs
        .iter()
        .map(|arc| {
            let (mut x, mut y) = (0.0, 0.0);
            arc.iter()
                .map(|[dx, dy]| {
                    x += dx;
                    y += dy;
                    (x * sx + tx, y * sy + ty)
                })
                .collect()
        })
        .collect();
    let ring = |indices: &[i64]| {
        let mut ring = Ring::new();
        for (position, &index) in indices.iter().enumerate() {
            // Each arc starts where the one before it ended.
            let skip = usize::from(position > 0);
            if index < 0 {
                ring.extend(lines[!index as usize].iter().rev().skip(skip));
            } else {
                ring.extend(lines[index as usize].iter().skip(skip));
            }
        }
        ring
    };
    data.provinces
        .into_iter()
        .map(|province| Province {
            iso: province.iso,
            name: province.name,
            polygons: province
                .polygons
                .iter()
                .map(|polygon| {
                    let rings: Vec<Ring> = polygon.iter().map(|indices| ring(indices)).collect();
                    let (mut west, mut south) = (f64::INFINITY, f64::INFINITY);
                    let (mut east, mut north) = (f64::NEG_INFINITY, f64::NEG_INFINITY);
                    for &(x, y) in &rings[0] {
                        (west, east) = (west.min(x), east.max(x));
                        (south, north) = (south.min(y), north.max(y));
                    }
                    Polygon {
                        rings,
                        west,
                        east,
                        south,
                        north,
                    }
                })
                .collect(),
        })
        .collect()
});

/// The edges of a ring, closing edge included.
fn edges(ring: &[(f64, f64)]) -> impl Iterator<Item = ((f64, f64), (f64, f64))> + '_ {
    let previous = ring.iter().cycle().skip(ring.len().saturating_sub(1));
    ring.iter().copied().zip(previous.copied())
}

fn inside(rings: &[Ring], x: f64, y: f64) -> bool {
    let mut found = false;
    for ring in rings {
        for ((ax, ay), (bx, by)) in edges(ring) {
            if (ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax {
                found = !found;
            }
        }
    }
    found
}

fn edge_distance(rings: &[Ring], lon: f64, lat: f64, lon_meters: f64) -> f64 {
    let mut best = f64::INFINITY;
    for ring in rings {
        for ((ix, iy), (jx, jy)) in edges(ring) {
            let (ax, ay) = ((jx - lon) * lon_meters, (jy - lat) * METERS_PER_DEGREE);
            let dx = (ix - lon) * lon_meters - ax;
            let dy = (iy - lat) * METERS_PER_DEGREE - ay;
            let length = dx * dx + dy * dy;
            let t = if length > 0.0 {
                (-(ax * dx + ay * dy) / length).clamp(0.0, 1.0)
            } else {
                0.0
            };
            best = best.min((ax + t * dx).hypot(ay + t * dy));
        }
    }
    best
}

/// ISO code of the province holding the point, else of the one whose boundary is nearest within `EDGE_METERS`.
pub fn province_at(lat: f64, lon: f64) -> Option<&'static str> {
    let lon_meters = METERS_PER_DEGREE * lat.to_radians().cos();
    let (pad_x, pad_y) = (EDGE_METERS / lon_meters, EDGE_METERS / METERS_PER_DEGREE);
    let mut nearest = None;
    let mut best = EDGE_METERS;
    for province in PROVINCES.iter() {
        for polygon in &province.polygons {
            if lon < polygon.west - pad_x
                || lon > polygon.east + pad_x
                || lat < polygon.south - pad_y
                || lat > polygon.north + pad_y
            {
                continue;
            }
            if inside(&polygon.rings, lon, lat) {
                return Some(&province.iso);
            }
            let distance = edge_distance(&polygon.rings, lon, lat, lon_meters);
            if distance <= best {
                nearest = Some(province.iso.as_str());
                best = distance;
            }
        }
    }
    nearest
}

fn find(iso: &str) -> Option<&'static Province> {
    PROVINCES.iter().find(|province| province.iso == iso)
}

pub fn is_province(iso: &str) -> bool {
    find(iso).is_some()
}

pub fn name(iso: &str) -> Option<&'static str> {
    find(iso).map(|province| province.name.as_str())
}
