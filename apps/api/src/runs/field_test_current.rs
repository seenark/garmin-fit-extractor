//! The current Field-test Threshold (ADR 0009): latest test unless the runner (or, through MCP, the
//! AI) recorded another choice. `set` is the one writer; routes and the MCP tool both call it.
use serde::Serialize;
use sqlx::{PgPool, Row};
use uuid::Uuid;

/// Two tests this close (by run date) can be averaged.
const AVERAGE_WITHIN_SECONDS: f64 = 14.0 * 86_400.0;
const LTHR_BPM: std::ops::RangeInclusive<f64> = 80.0..=230.0;
const PACE_SECONDS_PER_KM: std::ops::RangeInclusive<f64> = 120.0..=900.0;
const REASON_MAX_CHARS: usize = 500;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Source {
    LatestTest,
    AverageOfTwo,
    Manual,
    Ai,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Current {
    pub source: Source,
    pub lthr_bpm: Option<f64>,
    pub lt_pace_seconds_per_km: Option<f64>,
    /// Run date the value comes from (latest test; the newer test of an average); none for typed values.
    pub tested_at: Option<String>,
    /// When a recorded choice (average, manual, ai) was made.
    pub updated_at: Option<String>,
    pub reason: Option<String>,
    /// The test's own note (a user-chosen window, a confirmed flawed result); an average joins both. None for typed values.
    pub note: Option<String>,
    /// Runs the value was computed from; the latest test has one, an average two, typed values none.
    pub activity_ids: Vec<String>,
}

pub enum Selection {
    Latest,
    Average,
    Manual {
        lthr_bpm: Option<f64>,
        lt_pace_seconds_per_km: Option<f64>,
        reason: Option<String>,
    },
    Ai {
        lthr_bpm: Option<f64>,
        lt_pace_seconds_per_km: Option<f64>,
        reason: String,
    },
}

#[derive(Debug)]
pub enum SetError {
    /// Needs two tests no more than 14 days apart.
    NoAverage,
    /// No value, a value out of range, or a missing/oversized reason.
    Invalid,
    Database(sqlx::Error),
}

impl From<sqlx::Error> for SetError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

struct Test {
    activity_id: String,
    tested_at: String,
    epoch: f64,
    lthr_bpm: Option<f64>,
    lt_pace_seconds_per_km: Option<f64>,
    note: Option<String>,
}

/// Latest test first: by run date, then by when it was saved.
async fn tests(pool: &PgPool, owner: Uuid) -> Result<Vec<Test>, sqlx::Error> {
    let rows = sqlx::query("SELECT t.activity_id,a.start_time,EXTRACT(EPOCH FROM a.start_order)::float8 AS epoch,t.lthr_bpm,t.lt_pace_seconds_per_km,t.note FROM lt_field_tests t JOIN runs_activities a ON a.id=t.activity_id AND a.owner_id=t.owner_id WHERE t.owner_id=$1 ORDER BY a.start_order DESC,t.created_at DESC,t.id")
        .bind(owner.to_string())
        .fetch_all(pool)
        .await?;
    rows.iter()
        .map(|row| {
            Ok(Test {
                activity_id: row.try_get("activity_id")?,
                tested_at: row.try_get("start_time")?,
                epoch: row.try_get("epoch")?,
                lthr_bpm: row.try_get("lthr_bpm")?,
                lt_pace_seconds_per_km: row.try_get("lt_pace_seconds_per_km")?,
                note: row.try_get("note")?,
            })
        })
        .collect()
}

/// The notes of the given tests, in order, joined; none when all are empty.
fn joined<'a>(tests: impl IntoIterator<Item = &'a Test>) -> Option<String> {
    let notes: Vec<&str> = tests
        .into_iter()
        .filter_map(|test| test.note.as_deref().filter(|note| !note.is_empty()))
        .collect();
    (!notes.is_empty()).then(|| notes.join(" · "))
}

fn latest(tests: &[Test]) -> Option<Current> {
    tests.first().map(|test| Current {
        source: Source::LatestTest,
        lthr_bpm: test.lthr_bpm,
        lt_pace_seconds_per_km: test.lt_pace_seconds_per_km,
        tested_at: Some(test.tested_at.clone()),
        updated_at: None,
        reason: None,
        note: joined([test]),
        activity_ids: vec![test.activity_id.clone()],
    })
}

/// Mean of the two latest tests when they are within 14 days; a metric is averaged only if both have it.
fn average(tests: &[Test]) -> Option<Current> {
    let [newer, older, ..] = tests else {
        return None;
    };
    if newer.epoch - older.epoch > AVERAGE_WITHIN_SECONDS {
        return None;
    }
    let mean = |a: Option<f64>, b: Option<f64>| Some((a? + b?) / 2.0);
    let lthr_bpm = mean(newer.lthr_bpm, older.lthr_bpm);
    let lt_pace_seconds_per_km = mean(newer.lt_pace_seconds_per_km, older.lt_pace_seconds_per_km);
    if lthr_bpm.is_none() && lt_pace_seconds_per_km.is_none() {
        return None;
    }
    Some(Current {
        source: Source::AverageOfTwo,
        lthr_bpm,
        lt_pace_seconds_per_km,
        tested_at: Some(newer.tested_at.clone()),
        updated_at: None,
        reason: None,
        note: joined([newer, older]),
        activity_ids: vec![newer.activity_id.clone(), older.activity_id.clone()],
    })
}

/// The current value and, when two tests are close enough, the average the runner may choose.
pub async fn current(
    pool: &PgPool,
    owner: Uuid,
) -> Result<(Option<Current>, Option<Current>), sqlx::Error> {
    let tests = tests(pool, owner).await?;
    let offered = average(&tests);
    let chosen = sqlx::query("SELECT source,lthr_bpm,lt_pace_seconds_per_km,reason,test_activity_ids,to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at FROM lt_current WHERE owner_id=$1")
        .bind(owner.to_string())
        .fetch_optional(pool)
        .await?;
    if let Some(row) = chosen {
        let source: String = row.try_get("source")?;
        let activity_ids: Vec<String> = row.try_get("test_activity_ids")?;
        // An average whose tests were deleted no longer stands; the latest remaining test is current.
        let alive = activity_ids
            .iter()
            .all(|id| tests.iter().any(|test| &test.activity_id == id));
        if source != "average-of-two" || alive {
            let tested_at = activity_ids
                .first()
                .and_then(|id| tests.iter().find(|test| &test.activity_id == id))
                .map(|test| test.tested_at.clone());
            let current = Current {
                source: match source.as_str() {
                    "average-of-two" => Source::AverageOfTwo,
                    "ai" => Source::Ai,
                    _ => Source::Manual,
                },
                lthr_bpm: row.try_get("lthr_bpm")?,
                lt_pace_seconds_per_km: row.try_get("lt_pace_seconds_per_km")?,
                tested_at,
                updated_at: Some(row.try_get("updated_at")?),
                reason: row.try_get("reason")?,
                note: (source == "average-of-two")
                    .then(|| {
                        joined(
                            activity_ids
                                .iter()
                                .filter_map(|id| tests.iter().find(|test| &test.activity_id == id)),
                        )
                    })
                    .flatten(),
                activity_ids,
            };
            return Ok((Some(current), offered));
        }
    }
    Ok((latest(&tests), offered))
}

fn valid(value: Option<f64>, range: &std::ops::RangeInclusive<f64>) -> bool {
    value.is_none_or(|value| range.contains(&value))
}

/// Records the runner's (or the AI's) choice. `Latest` forgets any recorded choice.
pub async fn set(pool: &PgPool, owner: Uuid, selection: Selection) -> Result<(), SetError> {
    let (source, lthr_bpm, pace, reason, ids) = match selection {
        Selection::Latest => {
            sqlx::query("DELETE FROM lt_current WHERE owner_id=$1")
                .bind(owner.to_string())
                .execute(pool)
                .await?;
            return Ok(());
        }
        Selection::Average => {
            let average = average(&tests(pool, owner).await?).ok_or(SetError::NoAverage)?;
            (
                "average-of-two",
                average.lthr_bpm,
                average.lt_pace_seconds_per_km,
                None,
                average.activity_ids,
            )
        }
        Selection::Manual {
            lthr_bpm,
            lt_pace_seconds_per_km,
            reason,
        } => (
            "manual",
            lthr_bpm,
            lt_pace_seconds_per_km,
            reason,
            Vec::new(),
        ),
        Selection::Ai {
            lthr_bpm,
            lt_pace_seconds_per_km,
            reason,
        } => (
            "ai",
            lthr_bpm,
            lt_pace_seconds_per_km,
            Some(reason),
            Vec::new(),
        ),
    };
    let reason = reason
        .map(|reason| reason.trim().to_owned())
        .filter(|reason| !reason.is_empty());
    if (lthr_bpm.is_none() && pace.is_none())
        || !valid(lthr_bpm, &LTHR_BPM)
        || !valid(pace, &PACE_SECONDS_PER_KM)
        || (source == "ai" && reason.is_none())
        || reason
            .as_ref()
            .is_some_and(|reason| reason.chars().count() > REASON_MAX_CHARS)
    {
        return Err(SetError::Invalid);
    }
    sqlx::query("INSERT INTO lt_current(owner_id,source,lthr_bpm,lt_pace_seconds_per_km,reason,test_activity_ids) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(owner_id) DO UPDATE SET source=$2,lthr_bpm=$3,lt_pace_seconds_per_km=$4,reason=$5,test_activity_ids=$6,updated_at=now()")
        .bind(owner.to_string())
        .bind(source)
        .bind(lthr_bpm)
        .bind(pace)
        .bind(reason)
        .bind(ids)
        .execute(pool)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests_of_average {
    use super::*;

    fn test(id: &str, day: f64, lthr: Option<f64>, pace: Option<f64>) -> Test {
        Test {
            activity_id: id.into(),
            tested_at: id.into(),
            epoch: day * 86_400.0,
            lthr_bpm: lthr,
            lt_pace_seconds_per_km: pace,
            note: Some(format!("note {id}")).filter(|_| id != "plain"),
        }
    }

    #[test]
    fn averages_two_tests_within_14_days_only() {
        let near = [
            test("b", 20.0, Some(170.0), Some(300.0)),
            test("a", 6.0, Some(160.0), None),
        ];
        let mean = average(&near).unwrap();
        assert_eq!(
            (mean.lthr_bpm, mean.lt_pace_seconds_per_km),
            (Some(165.0), None)
        );
        let far = [
            test("b", 21.0, Some(170.0), None),
            test("a", 6.0, Some(160.0), None),
        ];
        assert!(average(&far).is_none());
        assert!(average(&near[..1]).is_none());
    }

    #[test]
    fn notes_travel_with_the_value_and_an_empty_average_has_none() {
        let tests = [
            test("b", 20.0, Some(170.0), None),
            test("a", 6.0, Some(160.0), None),
        ];
        assert_eq!(latest(&tests).unwrap().note.as_deref(), Some("note b"));
        assert_eq!(
            average(&tests).unwrap().note.as_deref(),
            Some("note b · note a")
        );
        let plain = [
            test("plain", 20.0, Some(170.0), None),
            test("plain", 6.0, Some(160.0), None),
        ];
        assert_eq!(average(&plain).unwrap().note, None);
    }
}
