//! "Pull from Garmin": one background job per owner that searches Garmin for running activities,
//! downloads each Original FIT ZIP and feeds it through the normal Runs import pipeline.
//! `start_sync` / `job_status` / `latest_job` are the service seam shared by HTTP and the MCP tool.
//! Errors stored on a job are fixed codes only; a key or token never reaches a job row or a response.
use std::{collections::HashSet, time::Duration};

use chrono::{Days, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::{
    app::AppState,
    db,
    garmin::{self, GarminError},
    runs::{import, ingest, jobs},
};

/// Garmin documents no maximum range; OpenAthlete pulls at most 28 days at a time.
const CHUNK_DAYS: u64 = 28;
const PAGE_LIMIT: usize = 99;
const MAX_RANGE_DAYS: i64 = 3660;
const MAX_RETRIES: u32 = 3;
const BACKOFF_BASE: Duration = Duration::from_millis(500);
const MAX_RETRY_AFTER: Duration = Duration::from_secs(30);
const HEARTBEAT_EVERY: Duration = Duration::from_secs(10);
/// A running job whose heartbeat is older than this lost its worker (crash or restart).
const LEASE_SECONDS: i64 = 60;
const IMPORT_BUSY_RETRIES: u32 = 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Incremental,
    Backfill,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Incremental => "incremental",
            Kind::Backfill => "backfill",
        }
    }
}

#[derive(Debug)]
pub enum SyncError {
    Garmin(GarminError),
    /// Request cannot be served; the string is a stable user-facing message.
    Invalid(&'static str),
}

impl From<GarminError> for SyncError {
    fn from(error: GarminError) -> Self {
        Self::Garmin(error)
    }
}
impl From<sqlx::Error> for SyncError {
    fn from(_: sqlx::Error) -> Self {
        Self::Garmin(GarminError::Database)
    }
}

/// `concat!` keeps the query a literal; `$tail` is the part after the column list.
macro_rules! job_sql {
    ($tail:literal) => {
        concat!(
            "SELECT id::text AS id, kind, range_from::text AS range_from, range_to::text AS range_to, state, found, imported, duplicate, unsupported, failed, error, \
             to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at, \
             to_char(started_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS started_at, \
             to_char(finished_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS finished_at FROM garmin_sync_jobs ",
            $tail
        )
    };
}

fn job_json(row: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": row.get::<String, _>("id"),
        "kind": row.get::<String, _>("kind"),
        "state": row.get::<String, _>("state"),
        "from": row.get::<String, _>("range_from"),
        "to": row.get::<String, _>("range_to"),
        "found": row.get::<i32, _>("found"),
        // Same four buckets as an upload's Import Result.
        "counts": {
            "imported": row.get::<i32, _>("imported"),
            "duplicate": row.get::<i32, _>("duplicate"),
            "unsupported": row.get::<i32, _>("unsupported"),
            "failed": row.get::<i32, _>("failed"),
        },
        "error": row.get::<Option<String>, _>("error"),
        "createdAt": row.get::<String, _>("created_at"),
        "startedAt": row.get::<Option<String>, _>("started_at"),
        "finishedAt": row.get::<Option<String>, _>("finished_at"),
    })
}

async fn reap_stale(state: &AppState, owner: &str) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE garmin_sync_jobs SET state='failed', error='SYNC_INTERRUPTED', finished_at=now() \
         WHERE owner_id=$1 AND state IN ('queued','running') AND heartbeat_at < now() - make_interval(secs => $2)",
    )
    .bind(owner)
    .bind(LEASE_SECONDS as f64)
    .execute(&state.db)
    .await?;
    Ok(())
}

async fn active_job(state: &AppState, owner: &str) -> Result<Option<Value>, sqlx::Error> {
    sqlx::query(job_sql!(
        "WHERE owner_id=$1 AND state IN ('queued','running')"
    ))
    .bind(owner)
    .fetch_optional(&state.db)
    .await
    .map(|row| row.as_ref().map(job_json))
}

/// Starts a sync, or returns the owner's job that is already queued or running.
/// Incremental without a range continues from the last succeeded sync; backfill needs both dates.
pub async fn start_sync(
    state: &AppState,
    owner: &str,
    kind: Kind,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
) -> Result<Value, SyncError> {
    if state.auth.garmin.encryption_key.is_none() {
        return Err(GarminError::NotConfigured.into());
    }
    let last: Option<String> =
        sqlx::query_scalar("SELECT last_success_sync_at FROM garmin_connections WHERE owner_id=$1")
            .bind(owner)
            .fetch_optional(&state.db)
            .await?
            .ok_or(GarminError::NotConnected)?;
    let today = Utc::now().date_naive();
    let (from, to) = match kind {
        Kind::Incremental => {
            // One day of overlap: Garmin filters on local dates; receipts absorb the repeats.
            let from = from.or_else(|| {
                let last =
                    NaiveDate::parse_from_str(last.as_deref()?.get(..10)?, "%Y-%m-%d").ok()?;
                last.checked_sub_days(Days::new(1))
            });
            (from, to.unwrap_or(today))
        }
        Kind::Backfill => (from, to.unwrap_or(today)),
    };
    let from = from.ok_or(SyncError::Invalid("A date range is required."))?;
    if from > to || to > today + Days::new(1) || (to - from).num_days() > MAX_RANGE_DAYS {
        return Err(SyncError::Invalid("The date range is not valid."));
    }

    reap_stale(state, owner).await?;
    let id = Uuid::now_v7();
    for _ in 0..2 {
        let inserted: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO garmin_sync_jobs(id,owner_id,kind,range_from,range_to,state) VALUES($1,$2,$3,$4::date,$5::date,'queued') \
             ON CONFLICT (owner_id) WHERE state IN ('queued','running') DO NOTHING RETURNING id",
        )
        .bind(id)
        .bind(owner)
        .bind(kind.as_str())
        .bind(from.to_string())
        .bind(to.to_string())
        .fetch_optional(&state.db)
        .await?;
        if inserted.is_some() {
            tokio::spawn(run_job(state.clone(), owner.to_owned(), id, from, to));
            return Ok(job_status(state, owner, id)
                .await?
                .ok_or(GarminError::Database)?);
        }
        if let Some(job) = active_job(state, owner).await? {
            return Ok(job);
        }
    }
    Err(GarminError::Database.into())
}

pub async fn job_status(
    state: &AppState,
    owner: &str,
    id: Uuid,
) -> Result<Option<Value>, sqlx::Error> {
    reap_stale(state, owner).await?;
    sqlx::query(job_sql!("WHERE owner_id=$1 AND id=$2"))
        .bind(owner)
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map(|row| row.as_ref().map(job_json))
}

/// The newest job plus when the last succeeded sync happened (null until the first one).
pub async fn latest_job(state: &AppState, owner: &str) -> Result<Value, sqlx::Error> {
    reap_stale(state, owner).await?;
    let job = sqlx::query(job_sql!(
        "WHERE owner_id=$1 ORDER BY created_at DESC, id DESC LIMIT 1"
    ))
    .bind(owner)
    .fetch_optional(&state.db)
    .await?
    .as_ref()
    .map(job_json);
    let last: Option<String> =
        sqlx::query_scalar("SELECT last_success_sync_at FROM garmin_connections WHERE owner_id=$1")
            .bind(owner)
            .fetch_optional(&state.db)
            .await?
            .flatten();
    Ok(json!({ "job": job, "lastSuccessSyncAt": last }))
}

/// Why the MCP `sync_garmin` tool cannot start; the web app has a button for each fix.
pub enum Blocker {
    /// No stored key, or it is past its expiry date.
    NoKey,
    /// Incremental sync continues from a finished import, and there is none yet.
    FirstSyncNeeded,
}

pub async fn mcp_blocker(state: &AppState, owner: &str) -> Result<Option<Blocker>, sqlx::Error> {
    let row = sqlx::query("SELECT key_expires_on::text AS key_expires_on, last_success_sync_at FROM garmin_connections WHERE owner_id=$1")
        .bind(owner)
        .fetch_optional(&state.db)
        .await?;
    let Some(row) = row else {
        return Ok(Some(Blocker::NoKey));
    };
    let expires = NaiveDate::parse_from_str(&row.get::<String, _>("key_expires_on"), "%Y-%m-%d");
    if expires.is_ok_and(|expires| expires < Utc::now().date_naive()) {
        return Ok(Some(Blocker::NoKey));
    }
    Ok(row
        .get::<Option<String>, _>("last_success_sync_at")
        .is_none()
        .then_some(Blocker::FirstSyncNeeded))
}

/// MCP `sync_garmin` runs at most once per account in this many seconds.
const MCP_SYNC_INTERVAL_SECONDS: f64 = 300.0;

/// Records an AI-triggered sync, or returns the seconds until the next one is allowed.
pub async fn claim_mcp_sync(state: &AppState, owner: &str) -> Result<Result<(), u64>, sqlx::Error> {
    let claimed = sqlx::query("UPDATE garmin_connections SET last_mcp_sync_at=now() WHERE owner_id=$1 AND (last_mcp_sync_at IS NULL OR last_mcp_sync_at <= now() - make_interval(secs => $2))")
        .bind(owner)
        .bind(MCP_SYNC_INTERVAL_SECONDS)
        .execute(&state.db)
        .await?
        .rows_affected();
    if claimed == 1 {
        return Ok(Ok(()));
    }
    let left: Option<f64> = sqlx::query_scalar("SELECT EXTRACT(EPOCH FROM last_mcp_sync_at + make_interval(secs => $2) - now())::float8 FROM garmin_connections WHERE owner_id=$1")
        .bind(owner)
        .bind(MCP_SYNC_INTERVAL_SECONDS)
        .fetch_one(&state.db)
        .await?;
    Ok(Err(left.unwrap_or(1.0).ceil().max(1.0) as u64))
}

/// Polls a job until it leaves queued/running or `limit` passes; returns its latest state.
pub async fn wait_for_job(
    state: &AppState,
    owner: &str,
    id: Uuid,
    limit: Duration,
) -> Result<Value, sqlx::Error> {
    let deadline = tokio::time::Instant::now() + limit;
    loop {
        let job = job_status(state, owner, id)
            .await?
            .ok_or(sqlx::Error::RowNotFound)?;
        if !matches!(job["state"].as_str(), Some("queued" | "running"))
            || tokio::time::Instant::now() >= deadline
        {
            return Ok(job);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[derive(Clone, Copy)]
enum Outcome {
    Imported,
    Duplicate,
    SkippedUnsupported,
    Failed,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Outcome::Imported => "imported",
            Outcome::Duplicate => "duplicate",
            Outcome::SkippedUnsupported => "skipped_unsupported",
            Outcome::Failed => "failed",
        }
    }
}

fn error_code(error: &GarminError) -> &'static str {
    match error {
        GarminError::NotConfigured => "GARMIN_NOT_CONFIGURED",
        GarminError::KeyRejected => "GARMIN_KEY_REJECTED",
        GarminError::NotConnected => "GARMIN_NOT_CONNECTED",
        GarminError::Unavailable => "GARMIN_UNAVAILABLE",
        GarminError::Database => "DATABASE_ERROR",
    }
}

/// Inclusive date windows of at most `CHUNK_DAYS` days covering `from..=to`.
fn chunks(from: NaiveDate, to: NaiveDate) -> Vec<(NaiveDate, NaiveDate)> {
    let mut windows = Vec::new();
    let mut start = from;
    while start <= to {
        let end = (start + Days::new(CHUNK_DAYS - 1)).min(to);
        windows.push((start, end));
        start = end + Days::new(1);
    }
    windows
}

/// Garmin data calls with backoff on 429/5xx and a single token renewal on 401 per request.
struct Garmin<'a> {
    state: &'a AppState,
    owner: &'a str,
    token: String,
}

impl Garmin<'_> {
    /// Returns any response that is not a retryable failure; callers judge 2xx vs per-item 4xx.
    async fn get(&mut self, path: &str) -> Result<reqwest::Response, GarminError> {
        let url = format!("{}{path}", self.state.auth.garmin.base_url);
        let (mut renewed, mut attempt) = (false, 0u32);
        loop {
            let sent = self
                .state
                .auth
                .client
                .get(&url)
                .bearer_auth(&self.token)
                .send()
                .await;
            let mut wait = BACKOFF_BASE * 2u32.pow(attempt);
            if let Ok(response) = sent {
                let code = response.status();
                if code == reqwest::StatusCode::UNAUTHORIZED {
                    if renewed {
                        return Err(GarminError::KeyRejected);
                    }
                    renewed = true;
                    self.token = garmin::renew_token(self.state, self.owner).await?;
                    continue;
                }
                if code != reqwest::StatusCode::TOO_MANY_REQUESTS && !code.is_server_error() {
                    return Ok(response);
                }
                if let Some(seconds) = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok()?.parse::<u64>().ok())
                {
                    wait = Duration::from_secs(seconds).min(MAX_RETRY_AFTER);
                }
            }
            if attempt >= MAX_RETRIES {
                return Err(GarminError::Unavailable);
            }
            attempt += 1;
            tokio::time::sleep(wait).await;
        }
    }

    async fn json(&mut self, path: &str) -> Result<Vec<Value>, GarminError> {
        let response = self.get(path).await?;
        if !response.status().is_success() {
            return Err(GarminError::Unavailable);
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|_| GarminError::Unavailable)?;
        serde_json::from_slice(&bytes).map_err(|_| GarminError::Unavailable)
    }
}

async fn run_job(state: AppState, owner: String, id: Uuid, from: NaiveDate, to: NaiveDate) {
    let heartbeat = {
        let (state, owner) = (state.clone(), owner.clone());
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(HEARTBEAT_EVERY).await;
                let _ = sqlx::query("UPDATE garmin_sync_jobs SET heartbeat_at=now() WHERE id=$1 AND owner_id=$2 AND state='running'")
                    .bind(id)
                    .bind(&owner)
                    .execute(&state.db)
                    .await;
            }
        })
    };
    let started = db::created_at_now();
    let claimed = sqlx::query("UPDATE garmin_sync_jobs SET state='running', started_at=now(), heartbeat_at=now() WHERE id=$1 AND state='queued'")
        .bind(id)
        .execute(&state.db)
        .await
        .map(|r| r.rows_affected() == 1)
        .unwrap_or(false);
    if claimed {
        let result = execute(&state, &owner, id, from, to).await;
        finish(&state, id, &owner, &started, result).await;
    }
    heartbeat.abort();
}

async fn finish(
    state: &AppState,
    id: Uuid,
    owner: &str,
    started: &str,
    result: Result<(), &'static str>,
) {
    let (fatal, success) = match result {
        Ok(()) => (None, true),
        Err(code) => (Some(code), false),
    };
    // 'partial' keeps the sync cursor where it was so the next incremental retries the failures.
    let finished = sqlx::query(
        "UPDATE garmin_sync_jobs SET finished_at=now(), error=$2, \
         state=CASE WHEN $2::text IS NOT NULL THEN 'failed' WHEN failed>0 THEN 'partial' ELSE 'succeeded' END \
         WHERE id=$1 AND state='running' RETURNING state",
    )
    .bind(id)
    .bind(fatal)
    .fetch_optional(&state.db)
    .await;
    if success && matches!(&finished, Ok(Some(row)) if row.get::<String, _>("state") == "succeeded")
    {
        let _ =
            sqlx::query("UPDATE garmin_connections SET last_success_sync_at=$2 WHERE owner_id=$1")
                .bind(owner)
                .bind(started)
                .execute(&state.db)
                .await;
    }
}

/// Err carries a fixed code for `garmin_sync_jobs.error`.
async fn execute(
    state: &AppState,
    owner: &str,
    id: Uuid,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<(), &'static str> {
    let user: Uuid = owner.parse().map_err(|_| "DATABASE_ERROR")?;
    let fatal = |e: GarminError| error_code(&e);
    let token = garmin::access_token(state, owner).await.map_err(fatal)?;
    let mut api = Garmin {
        state,
        owner,
        token,
    };
    // Running = `running` plus every type whose parent is `running`; Garmin's list is the source of truth.
    let running: HashSet<String> = api
        .json("/activity-service/activity/activityTypes/simple")
        .await
        .map_err(fatal)?
        .iter()
        .filter(|t| t["key"] == "running" || t["parent"] == "running")
        .filter_map(|t| t["key"].as_str().map(str::to_owned))
        .collect();

    for (chunk_from, chunk_to) in chunks(from, to) {
        let mut activities = Vec::new();
        loop {
            let page = api
                .json(&format!(
                    "/activitylist-service/activities/search/activities?startDate={chunk_from}&endDate={chunk_to}&start={}&limit={PAGE_LIMIT}",
                    activities.len()
                ))
                .await
                .map_err(fatal)?;
            let last_page = page.len() < PAGE_LIMIT;
            activities.extend(page);
            if last_page {
                break;
            }
        }
        for activity in activities {
            let Some(garmin_id) = activity["activityId"].as_i64() else {
                continue;
            };
            let is_running = activity["activityType"]["typeKey"]
                .as_str()
                .is_some_and(|key| running.contains(key));
            let (outcome, new_receipt) = process(&mut api, user, garmin_id, is_running)
                .await
                .map_err(fatal)?;
            record(state, owner, id, outcome).await?;
            if let Some(run) = new_receipt {
                receipt(state, owner, garmin_id, outcome, run).await?;
            }
        }
    }
    Ok(())
}

/// Returns the counted outcome and, when a receipt must be stored, its run activity id (None = receipt exists).
async fn process(
    api: &mut Garmin<'_>,
    user: Uuid,
    garmin_id: i64,
    is_running: bool,
) -> Result<(Outcome, Option<Option<String>>), GarminError> {
    let known: Option<String> = sqlx::query_scalar(
        "SELECT outcome FROM garmin_activity_receipts WHERE owner_id=$1 AND garmin_activity_id=$2",
    )
    .bind(api.owner)
    .bind(garmin_id)
    .fetch_optional(&api.state.db)
    .await?;
    match known.as_deref() {
        Some("skipped_unsupported") => return Ok((Outcome::SkippedUnsupported, None)),
        Some("imported" | "duplicate") => return Ok((Outcome::Duplicate, None)),
        _ => {}
    }
    if !is_running {
        return Ok((Outcome::SkippedUnsupported, Some(None)));
    }
    let failed = || Ok((Outcome::Failed, Some(None)));
    let response = api
        .get(&format!("/download-service/files/activity/{garmin_id}"))
        .await?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|n| n > import::MAX_FILE_BYTES as u64)
    {
        return failed();
    }
    let Ok(bytes) = response.bytes().await else {
        return failed();
    };
    if bytes.is_empty() {
        return failed();
    }
    let upload = import::Upload {
        name: format!("garmin-{garmin_id}.zip"),
        bytes: bytes.to_vec(),
    };
    let Ok(Ok(staged)) = tokio::task::spawn_blocking(move || import::stage(vec![upload])).await
    else {
        return failed();
    };
    let Some(report) = import_with_admission(api.state, user, staged).await else {
        return failed();
    };
    let count = |key: &str| report["counts"][key].as_u64().unwrap_or(0);
    let outcome = if count("imported") > 0 {
        Outcome::Imported
    } else if count("duplicate") > 0 {
        Outcome::Duplicate
    } else if count("unsupported") > 0 {
        Outcome::SkippedUnsupported
    } else {
        Outcome::Failed
    };
    let run = report["items"]
        .as_array()
        .and_then(|items| items.iter().find_map(|i| i["activityId"].as_str()))
        .map(str::to_owned);
    Ok((outcome, Some(run)))
}

/// Waits out other imports (the staging slot is global); None means the import did not complete.
async fn import_with_admission(
    state: &AppState,
    user: Uuid,
    staged: Vec<import::InputItem>,
) -> Option<Value> {
    for _ in 0..IMPORT_BUSY_RETRIES {
        match jobs::import_admission(&state.db).await {
            Ok(mut admission) => {
                let (_keep_open, cancellation) = tokio::sync::watch::channel(false);
                return ingest::import_staged(
                    state,
                    user,
                    staged,
                    &mut admission,
                    cancellation,
                    true,
                )
                .await
                .ok();
            }
            Err(error) if error.code() == "IMPORT_BUSY" => {
                tokio::time::sleep(Duration::from_secs(1)).await
            }
            Err(_) => return None,
        }
    }
    None
}

/// Bumps the job counters; zero rows means the lease was reaped, so the worker stops.
async fn record(
    state: &AppState,
    owner: &str,
    id: Uuid,
    outcome: Outcome,
) -> Result<(), &'static str> {
    let bump = |o: fn(Outcome) -> bool| i32::from(o(outcome));
    let updated = sqlx::query(
        "UPDATE garmin_sync_jobs SET found=found+1, imported=imported+$3, duplicate=duplicate+$4, unsupported=unsupported+$5, failed=failed+$6, heartbeat_at=now() \
         WHERE id=$1 AND owner_id=$2 AND state='running'",
    )
    .bind(id)
    .bind(owner)
    .bind(bump(|o| matches!(o, Outcome::Imported)))
    .bind(bump(|o| matches!(o, Outcome::Duplicate)))
    .bind(bump(|o| matches!(o, Outcome::SkippedUnsupported)))
    .bind(bump(|o| matches!(o, Outcome::Failed)))
    .execute(&state.db)
    .await
    .map_err(|_| "DATABASE_ERROR")?;
    if updated.rows_affected() == 0 {
        return Err("SYNC_INTERRUPTED");
    }
    Ok(())
}

async fn receipt(
    state: &AppState,
    owner: &str,
    garmin_id: i64,
    outcome: Outcome,
    run: Option<String>,
) -> Result<(), &'static str> {
    sqlx::query(
        "INSERT INTO garmin_activity_receipts(owner_id,garmin_activity_id,outcome,run_activity_id) VALUES($1,$2,$3,$4) \
         ON CONFLICT (owner_id,garmin_activity_id) DO UPDATE SET outcome=$3, run_activity_id=$4",
    )
    .bind(owner)
    .bind(garmin_id)
    .bind(outcome.as_str())
    .bind(run)
    .execute(&state.db)
    .await
    .map_err(|_| "DATABASE_ERROR")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seventy_days_split_into_three_windows() {
        let d = |s: &str| s.parse::<NaiveDate>().unwrap();
        let windows = chunks(d("2026-01-01"), d("2026-03-11"));
        assert_eq!(windows.len(), 3);
        assert_eq!(windows[0], (d("2026-01-01"), d("2026-01-28")));
        assert_eq!(windows[1].0, d("2026-01-29"));
        assert_eq!(windows[2].1, d("2026-03-11"));
        assert_eq!(chunks(d("2026-01-01"), d("2026-01-01")).len(), 1);
    }
}
