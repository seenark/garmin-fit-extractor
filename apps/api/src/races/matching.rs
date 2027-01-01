//! Which Race Event a run belongs to (ADR 0022). Automatic choices are computed when read and never stored.
//! `decide` is pure and owns every threshold.
use super::{database, entries, events, places, scenes, starts};
use crate::{
    error::ApiError,
    routes::{
        activity_run_type::{self, Source},
        race_name::{RaceName, is_race, stored_start},
        run_types,
    },
};
use chrono::{Days, NaiveDate};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::collections::HashMap;

/// An event is chosen only for a start this close to a known start of one of its distances.
const CHOSEN_METERS: f64 = 1_000.0;
/// An event outside the run's province is still suggested this close to its start.
const SUGGEST_METERS: f64 = 30_000.0;
/// How far the recorded distance may be from the official one, as a share of it.
const ROAD_TOLERANCE: f64 = 0.05;
const TRAIL_TOLERANCE: f64 = 0.10;
const MAX_SUGGESTIONS: usize = 3;
/// A Planned Workout title and an event name agree when they share this many letters in a row.
const TITLE_LETTERS: usize = 4;
/// Words many event names and workout titles have, which therefore say nothing.
const COMMON_WORDS: [&str; 17] = [
    "international",
    "marathon",
    "trail",
    "ultra",
    "half",
    "mini",
    "race",
    "run",
    "มาราธอน",
    "ฮาล์ฟ",
    "มินิ",
    "เทรล",
    "ฟันรัน",
    "วิ่ง",
    "แข่ง",
    "ซ้อม",
    "งาน",
];

/// What matching knows about one run.
struct RunFacts {
    pub activity_id: String,
    /// Local date, YYYY-MM-DD.
    pub day: String,
    pub start: Option<(f64, f64)>,
    pub distance_meters: Option<f64>,
    /// Title of the matched Planned Workout.
    pub workout_title: Option<String>,
    pub is_race: bool,
    /// Events its owner said it is not.
    pub rejected: Vec<String>,
}

/// An event a run may belong to.
struct Candidate {
    pub id: String,
    pub name: String,
    pub first_date: NaiveDate,
    pub last_date: NaiveDate,
    pub province: Option<String>,
    pub trail: bool,
    pub distances: Vec<Goal>,
}

struct Goal {
    pub id: String,
    pub meters: i32,
    pub date: Option<NaiveDate>,
    /// Learned from confirmed runs, else the event's pin.
    pub start: Option<(f64, f64)>,
}

struct Suggestion {
    pub event: String,
    pub distance_id: Option<String>,
    pub reasons: Vec<&'static str>,
}

enum Decision {
    /// The evidence is strong. For a run that is not a Race this is a question, not a choice.
    Chosen {
        event: String,
        distance_id: Option<String>,
    },
    Suggested(Vec<Suggestion>),
    None,
}

/// One distance of an event whose date is within a day of the run.
struct Fit<'a> {
    goal: &'a Goal,
    same_day: bool,
    start_meters: Option<f64>,
    /// Difference from the official distance, as a share of it.
    off: f64,
}

struct Ranked {
    other_day: bool,
    not_near: bool,
    other_title: bool,
    start_meters: f64,
    off: f64,
    suggestion: Suggestion,
}

/// Great-circle distance between two (latitude, longitude) points.
pub(super) fn meters(a: (f64, f64), b: (f64, f64)) -> f64 {
    let (from, to) = (a.0.to_radians(), b.0.to_radians());
    let h = ((to - from) / 2.0).sin().powi(2)
        + from.cos() * to.cos() * ((b.1 - a.1).to_radians() / 2.0).sin().powi(2);
    2.0 * 6_371_008.8 * h.sqrt().asin()
}

fn letters(text: &str) -> Vec<char> {
    let mut text = text.to_lowercase();
    for word in COMMON_WORDS {
        if text.contains(word) {
            text = text.replace(word, " ");
        }
    }
    text.chars().filter(|c| c.is_alphabetic()).collect()
}

fn decide<'a>(run: &RunFacts, events: impl IntoIterator<Item = &'a Candidate>) -> Decision {
    let Ok(day) = run.day.parse::<NaiveDate>() else {
        return Decision::None;
    };
    let province = run
        .start
        .and_then(|(lat, lon)| places::province_at(lat, lon));
    let title = run.workout_title.as_deref().map(letters);
    let mut strong = Vec::new();
    let mut ranked = Vec::new();
    for event in events {
        if run.rejected.contains(&event.id) {
            continue;
        }
        let tolerance = if event.trail {
            TRAIL_TOLERANCE
        } else {
            ROAD_TOLERANCE
        };
        let fits: Vec<Fit> = event
            .distances
            .iter()
            .filter_map(|goal| {
                let (first, last) = goal
                    .date
                    .map_or((event.first_date, event.last_date), |date| (date, date));
                let gap = (first - day).num_days().max((day - last).num_days()).max(0);
                (gap <= 1).then(|| Fit {
                    goal,
                    same_day: gap == 0,
                    start_meters: run.start.zip(goal.start).map(|(a, b)| meters(a, b)),
                    off: run.distance_meters.map_or(f64::INFINITY, |recorded| {
                        (recorded - f64::from(goal.meters)).abs() / f64::from(goal.meters)
                    }),
                })
            })
            .collect();
        let Some(best) = fits
            .iter()
            .min_by(|a, b| b.same_day.cmp(&a.same_day).then(a.off.total_cmp(&b.off)))
        else {
            continue;
        };
        if let Some(fit) = fits
            .iter()
            .filter(|fit| {
                fit.same_day
                    && fit.off <= tolerance
                    && fit.start_meters.is_some_and(|m| m <= CHOSEN_METERS)
            })
            .min_by(|a, b| a.off.total_cmp(&b.off))
        {
            strong.push((event.id.clone(), fit.goal.id.clone()));
        }
        let start_meters = fits
            .iter()
            .filter_map(|fit| fit.start_meters)
            .fold(f64::INFINITY, f64::min);
        let same_province = province.is_some() && province == event.province.as_deref();
        // Without GPS there is no place to disagree with.
        if run.start.is_some() && !same_province && start_meters > SUGGEST_METERS {
            continue;
        }
        let near = start_meters <= CHOSEN_METERS;
        let titled = title.as_ref().is_some_and(|title| {
            let name = letters(&event.name);
            title
                .windows(TITLE_LETTERS)
                .any(|part| name.windows(TITLE_LETTERS).any(|other| other == part))
        });
        let reasons = [
            (best.same_day, "วันตรงกัน"),
            (near, "จุดเริ่มใกล้กัน"),
            (best.off <= tolerance, "ระยะใกล้เคียง"),
            (titled, "ชื่อตรงกับแผนซ้อม"),
            (same_province, "จังหวัดเดียวกัน"),
        ]
        .into_iter()
        .filter_map(|(holds, reason)| holds.then_some(reason))
        .collect();
        ranked.push(Ranked {
            other_day: !best.same_day,
            not_near: !near,
            other_title: !titled,
            start_meters,
            off: best.off,
            suggestion: Suggestion {
                event: event.id.clone(),
                distance_id: (best.off <= tolerance || event.distances.len() == 1)
                    .then(|| best.goal.id.clone()),
                reasons,
            },
        });
    }
    // A run its owner once rejected an event for is theirs to decide.
    if run.rejected.is_empty() && strong.len() == 1 {
        let (event, distance) = strong.remove(0);
        return Decision::Chosen {
            event,
            distance_id: Some(distance),
        };
    }
    if !run.is_race || ranked.is_empty() {
        return Decision::None;
    }
    ranked.sort_by(|a, b| {
        (a.other_day, a.not_near, a.other_title)
            .cmp(&(b.other_day, b.not_near, b.other_title))
            .then(a.start_meters.total_cmp(&b.start_meters))
            .then(a.off.total_cmp(&b.off))
            .then_with(|| a.suggestion.event.cmp(&b.suggestion.event))
    });
    ranked.truncate(MAX_SUGGESTIONS);
    Decision::Suggested(ranked.into_iter().map(|r| r.suggestion).collect())
}

struct Confirmed {
    entry_id: String,
    event_id: String,
    distance_id: Option<String>,
    name: String,
    meters: Option<i32>,
}

struct Stored {
    run: RunFacts,
    own: Option<String>,
    confirmed: Option<Confirmed>,
}

/// The owner's runs among `ids`, and whether the library holds any event at all.
async fn stored(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    ids: &[String],
) -> Result<(Vec<Stored>, bool), ApiError> {
    let rows = sqlx::query(
        "SELECT a.id, a.local_date::text AS day, a.race_name, COALESCE(own.name,pt.name) AS run_type, p.title AS workout, \
         (a.summary->>'distanceMeters')::float8 AS recorded, \
         (a.summary_projection->'routeShape'->'points'->0)::text AS point, (a.summary_projection->'frame')::text AS frame, \
         ARRAY(SELECT r.event_id FROM race_rejections r WHERE r.activity_id=a.id) AS rejected, \
         e.id AS entry_id, e.event_id, e.distance_id, ev.name AS event_name, d.meters AS official, \
         EXISTS(SELECT 1 FROM race_events) AS library \
         FROM runs_activities a \
         LEFT JOIN run_types own ON own.id=a.run_type_id AND own.owner_id=a.owner_id \
         LEFT JOIN LATERAL (SELECT title, run_type_id FROM planned_workouts WHERE owner_id=a.owner_id AND matched_run_activity_id=a.id LIMIT 1) p ON true \
         LEFT JOIN run_types pt ON pt.id=p.run_type_id AND pt.owner_id=a.owner_id \
         LEFT JOIN race_entries e ON e.activity_id=a.id AND e.owner_id=a.owner_id \
         LEFT JOIN race_events ev ON ev.id=e.event_id \
         LEFT JOIN race_distances d ON d.id=e.distance_id \
         WHERE a.owner_id=$1 AND a.id = ANY($2) AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id)",
    )
    .bind(owner)
    .bind(ids)
    .fetch_all(conn)
    .await
    .map_err(database)?;
    let mut library = false;
    let runs = rows
        .iter()
        .map(|row| -> Result<Stored, sqlx::Error> {
            library = row.try_get("library")?;
            let run_type: Option<String> = row.try_get("run_type")?;
            let confirmed = match row.try_get::<Option<String>, _>("entry_id")? {
                Some(entry_id) => Some(Confirmed {
                    entry_id,
                    event_id: row.try_get("event_id")?,
                    distance_id: row.try_get("distance_id")?,
                    name: row.try_get("event_name")?,
                    meters: row.try_get("official")?,
                }),
                None => None,
            };
            Ok(Stored {
                run: RunFacts {
                    activity_id: row.try_get("id")?,
                    day: row.try_get("day")?,
                    start: stored_start(row.try_get("point")?, row.try_get("frame")?),
                    distance_meters: row.try_get("recorded")?,
                    workout_title: row.try_get("workout")?,
                    is_race: run_type.is_some_and(|name| is_race(&name)),
                    rejected: row.try_get("rejected")?,
                },
                own: row.try_get("race_name")?,
                confirmed,
            })
        })
        .collect::<Result<Vec<_>, _>>()
        .map_err(database)?;
    Ok((runs, library))
}

/// The first and last local date of `runs`.
fn span<'a>(runs: impl Iterator<Item = &'a Stored>) -> Option<(&'a str, &'a str)> {
    runs.map(|stored| stored.run.day.as_str())
        .fold(None::<(&'a str, &'a str)>, |range, day| {
            let (from, to) = range.unwrap_or((day, day));
            Some((from.min(day), to.max(day)))
        })
}

/// The candidates, found by the days a run may be on to be one of them: theirs and one either side.
#[derive(Default)]
struct Candidates {
    all: Vec<Candidate>,
    by_day: HashMap<NaiveDate, Vec<usize>>,
}

impl Candidates {
    fn new(all: Vec<Candidate>) -> Self {
        let mut by_day: HashMap<NaiveDate, Vec<usize>> = HashMap::new();
        for (at, candidate) in all.iter().enumerate() {
            let days = (candidate.last_date - candidate.first_date).num_days() as usize + 3;
            for day in candidate
                .first_date
                .pred_opt()
                .into_iter()
                .flat_map(|before| before.iter_days().take(days))
            {
                by_day.entry(day).or_default().push(at);
            }
        }
        Self { all, by_day }
    }

    fn decide(&self, run: &RunFacts) -> Decision {
        let near = run
            .day
            .parse()
            .ok()
            .and_then(|day: NaiveDate| self.by_day.get(&day));
        decide(run, near.into_iter().flatten().map(|&at| &self.all[at]))
    }
}

/// The events near the dates from `span`, with each as a candidate. One round of queries for any number of runs.
async fn around(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    span: Option<(&str, &str)>,
) -> Result<(Vec<events::Event>, Candidates), ApiError> {
    let Some((from, to)) = span else {
        return Ok(Default::default());
    };
    let day = |text: &str| text.parse::<NaiveDate>().ok();
    let (Some(from), Some(to)) = (
        day(from).and_then(|d| d.checked_sub_days(Days::new(1))),
        day(to).and_then(|d| d.checked_add_days(Days::new(1))),
    ) else {
        return Ok(Default::default());
    };
    let mut found = events::on_days(conn, owner, &from.to_string(), &to.to_string()).await?;
    // The calendar keeps a hidden event for runners who entered it; nothing new is matched to one.
    found.retain(|event| !event.hidden);
    let distances: Vec<String> = found
        .iter()
        .flat_map(|event| event.distances.iter().map(|d| d.id.clone()))
        .collect();
    let learned = if distances.is_empty() {
        HashMap::new()
    } else {
        starts::known(conn, &distances).await?
    };
    let candidates = found
        .iter()
        .filter_map(|event| {
            Some(Candidate {
                id: event.id.clone(),
                name: event.name.clone(),
                first_date: day(&event.first_date)?,
                last_date: day(&event.last_date)?,
                province: event.province.clone(),
                trail: event.surface.as_deref() == Some("trail"),
                distances: event
                    .distances
                    .iter()
                    .map(|d| Goal {
                        id: d.id.clone(),
                        meters: d.meters,
                        date: d.start_date.as_deref().and_then(day),
                        start: learned.get(&d.id).copied().or(event.pin),
                    })
                    .collect(),
            })
        })
        .collect();
    Ok((found, Candidates::new(candidates)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventRef {
    pub id: String,
    pub distance_meters: Option<i32>,
    /// `confirmed` or `auto`.
    pub link: &'static str,
}

/// What a list or a run page shows of a run's event.
pub struct RunRace {
    /// Races only: the runner's own name, else the event's.
    pub name: Option<RaceName>,
    pub event: Option<EventRef>,
}

fn race_name(run: &RunFacts, own: Option<String>, event: Option<&str>) -> Option<RaceName> {
    if !run.is_race {
        return None;
    }
    match own {
        Some(name) => Some(RaceName {
            name,
            source: "own",
        }),
        None => event.map(|name| RaceName {
            name: name.to_owned(),
            source: "event",
        }),
    }
}

/// The Race Name and event of each of the owner's runs `ids`; runs with neither are absent.
pub async fn for_runs(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    ids: &[String],
) -> Result<HashMap<String, RunRace>, ApiError> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let (runs, library) = stored(conn, owner, ids).await?;
    let unsettled = |s: &&Stored| {
        library && s.run.is_race && s.confirmed.is_none() && s.run.rejected.is_empty()
    };
    let (found, candidates) = around(conn, owner, span(runs.iter().filter(unsettled))).await?;
    let mut result = HashMap::new();
    for stored in runs {
        let mut name = None;
        let mut event = None;
        if let Some(confirmed) = stored.confirmed {
            name = Some(confirmed.name);
            event = Some(EventRef {
                id: confirmed.event_id,
                distance_meters: confirmed.meters,
                link: "confirmed",
            });
        } else if unsettled(&&stored)
            && let Decision::Chosen {
                event: chosen,
                distance_id,
            } = candidates.decide(&stored.run)
            && let Some(found) = found.iter().find(|e| e.id == chosen)
        {
            name = Some(found.name.clone());
            event = Some(EventRef {
                distance_meters: found
                    .distances
                    .iter()
                    .find(|d| Some(&d.id) == distance_id.as_ref())
                    .map(|d| d.meters),
                id: chosen,
                link: "auto",
            });
        }
        let name = race_name(&stored.run, stored.own, name.as_deref());
        if name.is_some() || event.is_some() {
            result.insert(stored.run.activity_id, RunRace { name, event });
        }
    }
    Ok(result)
}

/// The full `Race` answer of each of the owner's runs among `ids`.
pub async fn race(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    ids: &[String],
) -> Result<HashMap<String, Value>, ApiError> {
    let (runs, library) = stored(conn, owner, ids).await?;
    let open = span(runs.iter().filter(|s| library && s.confirmed.is_none()));
    let (found, candidates) = around(conn, owner, open).await?;
    let mut shown: HashMap<String, Value> = found
        .iter()
        .map(|event| (event.id.clone(), events::event_json(event)))
        .collect();
    let mut result = HashMap::new();
    for stored in runs {
        let mut answer = json!({
            "raceName": null, "event": null, "distanceId": null, "entryId": null,
            "link": null, "suggestions": [], "question": null,
            "raceReplay": scenes::of(&stored.run.day, stored.run.start, stored.run.distance_meters).is_some(),
        });
        let mut name = None;
        if let Some(confirmed) = stored.confirmed {
            if !shown.contains_key(&confirmed.event_id) {
                let event = events::load_any(conn, &confirmed.event_id).await?;
                shown.insert(confirmed.event_id.clone(), events::event_json(&event));
            }
            answer["event"] = shown[&confirmed.event_id].clone();
            answer["distanceId"] = json!(confirmed.distance_id);
            answer["entryId"] = json!(confirmed.entry_id);
            answer["link"] = json!("confirmed");
            name = Some(confirmed.name);
        } else {
            match candidates.decide(&stored.run) {
                Decision::Chosen { event, distance_id } if stored.run.is_race => {
                    answer["event"] = shown[&event].clone();
                    answer["distanceId"] = json!(distance_id);
                    answer["link"] = json!("auto");
                    name = found.iter().find(|e| e.id == event).map(|e| e.name.clone());
                }
                Decision::Chosen { event, distance_id } => {
                    answer["question"] = json!({"event": shown[&event], "distanceId": distance_id});
                }
                Decision::Suggested(suggestions) => {
                    answer["suggestions"] = suggestions
                        .into_iter()
                        .map(|s| {
                            json!({"event": shown[&s.event], "distanceId": s.distance_id, "reasons": s.reasons})
                        })
                        .collect();
                }
                Decision::None => {}
            }
        }
        answer["raceName"] = json!(race_name(&stored.run, stored.own, name.as_deref()));
        result.insert(stored.run.activity_id, answer);
    }
    Ok(result)
}

/// The runner says this run is that event: the run joins their Race Entry, and becomes a Race if it was not one.
/// Returns the entry id. The caller owns the transaction.
#[allow(clippy::too_many_arguments)]
pub async fn confirm(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    activity: &str,
    event_id: &str,
    distance_id: Option<&str>,
    replace: bool,
    source: Source,
) -> Result<String, ApiError> {
    let entry = entries::confirm_run(conn, owner, activity, event_id, distance_id, replace).await?;
    let (runs, _) = stored(conn, owner, &[activity.to_owned()]).await?;
    if runs.first().is_some_and(|s| !s.run.is_race) {
        let types = run_types::list_in(conn, owner).await?;
        let race = match types.into_iter().find(|t| is_race(&t.name)) {
            Some(found) => found.id,
            None => run_types::create_in(conn, owner, "Race", None, None).await?["id"]
                .as_str()
                .ok_or_else(ApiError::database_error)?
                .to_owned(),
        };
        activity_run_type::set_in(conn, owner, activity, Some(&race), source).await?;
    }
    Ok(entry)
}

/// The runner says this run is not the event it shows: a confirmed link is cleared, an automatic choice or
/// question is turned down. The caller owns the transaction.
pub async fn reject(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    activity: &str,
) -> Result<(), ApiError> {
    let (runs, library) = stored(conn, owner, &[activity.to_owned()]).await?;
    let Some(stored) = runs.into_iter().next() else {
        return Err(ApiError::not_found());
    };
    if stored.confirmed.is_some() {
        return entries::unlink_run(conn, owner, activity).await;
    }
    if !library {
        return Ok(());
    }
    let (_, candidates) = around(conn, owner, span(std::iter::once(&stored))).await?;
    if let Decision::Chosen { event, .. } = candidates.decide(&stored.run) {
        entries::reject(conn, owner, activity, &event).await?;
    }
    Ok(())
}
