//! HR zone edges for one user (ADR 0010): which source feeds them and the bucket math. The run page
//! (`resolve`) and the coach export (`edges`) read the same `Choice`, so they never disagree.
use crate::error::ApiError;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}

pub async fn user_edges(pool: &sqlx::PgPool, owner: &str) -> Result<Option<Vec<i64>>, ApiError> {
    let edges: Option<Vec<i32>> =
        sqlx::query_scalar("SELECT boundaries_bpm FROM user_hr_zones WHERE owner_id=$1")
            .bind(owner)
            .fetch_optional(pool)
            .await
            .map_err(database)?;
    Ok(edges.map(|edges| edges.into_iter().map(i64::from).collect()))
}

/// LTHR of the current Field-test Threshold (`GET /api/v2/lt/current`), whatever its source.
pub async fn current_lthr(pool: &sqlx::PgPool, owner: &str) -> Result<Option<f64>, ApiError> {
    let owner = uuid::Uuid::parse_str(owner).map_err(|_| ApiError::database_error())?;
    let (current, _) = super::field_test_current::current(pool, owner)
        .await
        .map_err(database)?;
    Ok(current.and_then(|current| current.lthr_bpm))
}

/// Z1 <85%, Z2 85–89%, Z3 90–94%, Z4 95–99%, Z5 ≥100% of LTHR (ADR 0010): the four edges between them.
pub fn lthr_edges(lthr: f64) -> Vec<i64> {
    [85.0, 90.0, 95.0, 100.0]
        .map(|percent| (lthr * percent / 100.0).round() as i64)
        .to_vec()
}

/// Which edges feed the zone bar for one user.
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(tag = "source", content = "boundariesBpm", rename_all = "lowercase")]
pub enum Choice {
    #[default]
    Device,
    Custom(Vec<i64>),
    Lthr(Vec<i64>),
}

/// The stored choice; with none stored, custom edges win over the device (the pre-choice behaviour).
/// An LTHR choice without a current LTHR falls back the same way.
pub async fn choice(pool: &sqlx::PgPool, owner: &str) -> Result<Choice, ApiError> {
    let stored: Option<String> =
        sqlx::query_scalar("SELECT source FROM user_hr_zone_source WHERE owner_id=$1")
            .bind(owner)
            .fetch_optional(pool)
            .await
            .map_err(database)?;
    match stored.as_deref() {
        Some("device") => return Ok(Choice::Device),
        Some("lthr") => {
            if let Some(lthr) = current_lthr(pool, owner).await? {
                return Ok(Choice::Lthr(lthr_edges(lthr)));
            }
        }
        _ => {}
    }
    Ok(user_edges(pool, owner)
        .await?
        .map_or(Choice::Device, Choice::Custom))
}

/// Source label and edges of a `Choice` for one run. A device choice uses the run's own session
/// edges; without any usable edges the source is `unknown`. Labels are long-standing public values.
pub fn edges(choice: &Choice, analysis: &Value) -> (&'static str, Option<Vec<i64>>) {
    match choice {
        Choice::Lthr(edges) => ("lthr", Some(edges.clone())),
        Choice::Custom(edges) => ("user", Some(edges.clone())),
        Choice::Device => {
            match analysis["heartRateZones"]["device"]["boundariesBpm"]
                .as_array()
                .map(|edges| edges.iter().filter_map(Value::as_i64).collect())
            {
                Some(edges) => ("device", Some(edges)),
                None => ("unknown", None),
            }
        }
    }
}

/// The runner's current edges for pages that are not about one run (the calendar): source label and
/// `boundariesBpm`, resolved from the same `Choice`. A device choice has no run to read, so it uses
/// the newest live run that carries device edges; with none the source is `unknown` and no numbers.
pub async fn current(pool: &sqlx::PgPool, owner: &str) -> Result<Value, ApiError> {
    let choice = choice(pool, owner).await?;
    let analysis = if matches!(choice, Choice::Device) {
        let payload: Option<String> = sqlx::query_scalar(
            "SELECT z.payload::text FROM runs_activities a \
             JOIN runs_manifests m ON m.id=a.current_manifest_id AND m.owner_id=a.owner_id \
             JOIN runs_revisions z ON z.id=m.analysis_revision_id \
             WHERE a.owner_id=$1 AND jsonb_typeof(z.payload #> '{heartRateZones,device,boundariesBpm}')='array' \
             AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id) \
             ORDER BY a.start_order DESC, a.id DESC LIMIT 1",
        )
        .bind(owner)
        .fetch_optional(pool)
        .await
        .map_err(database)?;
        payload
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    let (source, edges) = edges(&choice, &analysis);
    Ok(json!({"source":source,"boundariesBpm":edges}))
}

/// Run-detail `hrZones` for the user's `Choice`. Without usable edges the source is
/// `unknown` and no numbers are invented. Seconds are a Derived Analysis of the records.
pub fn resolve(choice: Choice, analysis: &Value) -> Value {
    let zones = &analysis["heartRateZones"];
    let device = &zones["device"];
    let (source, edges) = edges(&choice, analysis);
    let Some(edges) = edges else {
        return json!({"source":"unknown","boundariesBpm":null,"buckets":null});
    };
    let histogram: Option<Vec<(i64, f64)>> = zones["secondsAtBpm"].as_array().map(|rows| {
        rows.iter()
            .filter_map(|r| Some((r[0].as_i64()?, r[1].as_f64()?)))
            .collect()
    });
    let device_seconds = (source == "device")
        .then(|| device["secondsPerBucket"].as_array())
        .flatten();
    let buckets: Vec<Value> = (0..=edges.len())
        .map(|i| {
            let lower = i.checked_sub(1).map(|j| edges[j]);
            let upper = edges.get(i).copied();
            let seconds = histogram.as_ref().map(|rows| {
                rows.iter()
                    .filter(|(bpm, _)| {
                        lower.is_none_or(|l| *bpm >= l) && upper.is_none_or(|u| *bpm < u)
                    })
                    .map(|(_, s)| s)
                    .fold(0.0, |total, s| total + s)
            });
            let mut bucket = json!({"index":i,"lowerBpm":lower,"upperBpmExclusive":upper,"seconds":seconds,
                "deviceSeconds":device_seconds.and_then(|d| d.get(i)?.as_f64())});
            if source == "lthr" {
                bucket["label"] = json!(format!("Z{}", i + 1)); // five zones, none "below Z1"
            }
            bucket
        })
        .collect();
    json!({"source":source,"boundariesBpm":edges,"buckets":buckets,"basis":"derivedFromRecords"})
}
