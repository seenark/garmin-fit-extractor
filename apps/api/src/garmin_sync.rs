//! "Pull from Garmin": one background job per owner that searches Garmin for running activities,
//! downloads each Original FIT ZIP and feeds it through the normal Runs import pipeline.
//! `start_sync` / `job_status` / `latest_job` are the service seam shared by HTTP and the MCP tool.
//! Errors stored on a job are fixed codes only; a key or token never reaches a job row or a response.
#![warn(clippy::map_err_ignore)]
use std::{collections::HashSet, time::Duration};

use chrono::{Days, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::Row;
use uuid::Uuid;

use crate::{
    app::AppState,
    db,
    garmin::{self, GarminError},
    runs::{import, ingest, jobs},
};

/// Garmin documents no maximum range; OpenAthlete pulls at most 28 days at a time.
/// Reason prefix of a skip decided from Garmin's activity list; it is final, the file is never downloaded.
const NOT_RUNNING_TYPE: &str = "NOT_RUNNING_TYPE:";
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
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

    fn parse(text: &str) -> Self {
        if text == "backfill" {
            Kind::Backfill
        } else {
            Kind::Incremental
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum JobState {
    Queued,
    Running,
    Succeeded,
    Partial,
    Failed,
}

impl JobState {
    pub fn is_active(self) -> bool {
        matches!(self, JobState::Queued | JobState::Running)
    }

    fn parse(text: &str) -> Self {
        match text {
            "queued" => JobState::Queued,
            "running" => JobState::Running,
            "succeeded" => JobState::Succeeded,
            "partial" => JobState::Partial,
            _ => JobState::Failed,
        }
    }
}

/// The fixed codes stored in `garmin_sync_jobs.error`; a key or token never becomes one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JobError {
    NotConfigured,
    KeyRejected,
    NotConnected,
    KeyUnreadable,
    Unavailable,
    Database,
    Interrupted,
}

impl JobError {
    pub fn code(self) -> &'static str {
        match self {
            JobError::NotConfigured => "GARMIN_NOT_CONFIGURED",
            JobError::KeyRejected => "GARMIN_KEY_REJECTED",
            JobError::NotConnected => "GARMIN_NOT_CONNECTED",
            JobError::KeyUnreadable => "GARMIN_KEY_UNREADABLE",
            JobError::Unavailable => "GARMIN_UNAVAILABLE",
            JobError::Database => "DATABASE_ERROR",
            JobError::Interrupted => "SYNC_INTERRUPTED",
        }
    }

    fn parse(code: &str) -> Option<Self> {
        [
            JobError::NotConfigured,
            JobError::KeyRejected,
            JobError::NotConnected,
            JobError::KeyUnreadable,
            JobError::Unavailable,
            JobError::Database,
            JobError::Interrupted,
        ]
        .into_iter()
        .find(|error| error.code() == code)
    }
}

impl Serialize for JobError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.code())
    }
}

impl From<&GarminError> for JobError {
    fn from(error: &GarminError) -> Self {
        match error {
            GarminError::NotConfigured => JobError::NotConfigured,
            GarminError::KeyRejected => JobError::KeyRejected,
            GarminError::NotConnected => JobError::NotConnected,
            GarminError::KeyUnreadable => JobError::KeyUnreadable,
            GarminError::Unavailable => JobError::Unavailable,
            GarminError::Database => JobError::Database,
        }
    }
}

impl From<sqlx::Error> for JobError {
    #[track_caller]
    fn from(error: sqlx::Error) -> Self {
        Self::from(&GarminError::from(error))
    }
}

/// Same four buckets as an upload's Import Result.
#[derive(Serialize)]
pub struct Counts {
    imported: i32,
    duplicate: i32,
    unsupported: i32,
    failed: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobFailure {
    garmin_activity_id: i64,
    reason: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncJob {
    pub id: Uuid,
    kind: Kind,
    pub state: JobState,
    from: String,
    to: String,
    found: i32,
    counts: Counts,
    pub error: Option<JobError>,
    /// Activities of this job that counted as `failed`, each with its reason code.
    pub failures: Vec<JobFailure>,
    /// Activities of this job that counted as `unsupported`, each with why (`NOT_RUNNING_TYPE:<typeKey>` or the import's code).
    pub skipped: Vec<JobFailure>,
    created_at: String,
    started_at: Option<String>,
    finished_at: Option<String>,
}

/// The newest job plus when the last succeeded sync happened (null until the first one).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Latest {
    pub job: Option<SyncJob>,
    last_success_sync_at: Option<String>,
    /// When the next incremental sync is allowed (UTC); null when it is allowed now or there is no connection.
    next_incremental_at: Option<String>,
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
    #[track_caller]
    fn from(error: sqlx::Error) -> Self {
        Self::Garmin(error.into())
    }
}

/// `concat!` keeps the query a literal; `$tail` is the part after the column list.
macro_rules! job_sql {
    ($tail:literal) => {
        concat!(
            "SELECT id, kind, range_from::text AS range_from, range_to::text AS range_to, state, found, imported, duplicate, unsupported, failed, error, \
             to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at, \
             to_char(started_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS started_at, \
             to_char(finished_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS finished_at FROM garmin_sync_jobs ",
            $tail
        )
    };
}

fn job_from_row(row: &sqlx::postgres::PgRow) -> SyncJob {
    SyncJob {
        id: row.get("id"),
        kind: Kind::parse(&row.get::<String, _>("kind")),
        state: JobState::parse(&row.get::<String, _>("state")),
        from: row.get("range_from"),
        to: row.get("range_to"),
        found: row.get("found"),
        counts: Counts {
            imported: row.get("imported"),
            duplicate: row.get("duplicate"),
            unsupported: row.get("unsupported"),
            failed: row.get("failed"),
        },
        error: row
            .get::<Option<String>, _>("error")
            .as_deref()
            .and_then(JobError::parse),
        failures: Vec::new(),
        skipped: Vec::new(),
        created_at: row.get("created_at"),
        started_at: row.get("started_at"),
        finished_at: row.get("finished_at"),
    }
}

async fn reap_stale(state: &AppState, owner: &str) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE garmin_sync_jobs SET state='failed', error=$3, finished_at=now() \
         WHERE owner_id=$1 AND state IN ('queued','running') AND heartbeat_at < now() - make_interval(secs => $2)",
    )
    .bind(owner)
    .bind(LEASE_SECONDS as f64)
    .bind(JobError::Interrupted.code())
    .execute(&state.db)
    .await?;
    Ok(())
}

async fn active_job(state: &AppState, owner: &str) -> Result<Option<SyncJob>, sqlx::Error> {
    let job = sqlx::query(job_sql!(
        "WHERE owner_id=$1 AND state IN ('queued','running')"
    ))
    .bind(owner)
    .fetch_optional(&state.db)
    .await?
    .as_ref()
    .map(job_from_row);
    with_failures(state, job).await
}

/// Starts a sync, or returns the owner's job that is already queued or running.
/// Incremental without a range continues from the last succeeded sync, or covers the last 30 days
/// when there is none; backfill needs both dates.
pub async fn start_sync(
    state: &AppState,
    owner: &str,
    kind: Kind,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
) -> Result<SyncJob, SyncError> {
    if state.auth.garmin.encryption_key.is_none() {
        return Err(GarminError::NotConfigured.into());
    }
    let connection =
        sqlx::query("SELECT last_success_sync_at, key_ciphertext, key_nonce FROM garmin_connections WHERE owner_id=$1")
            .bind(owner)
            .fetch_optional(&state.db)
            .await?
            .ok_or(GarminError::NotConnected)?;
    // Fail now instead of in the job: a key that no longer decrypts needs the owner, not a retry.
    garmin::decrypt(
        state,
        owner,
        &connection.get::<Vec<u8>, _>("key_ciphertext"),
        &connection.get::<Vec<u8>, _>("key_nonce"),
    )?;
    let last: Option<String> = connection.get("last_success_sync_at");
    let today = Utc::now().date_naive();
    // Garmin filters on the activity's local date, which runs up to one day ahead of UTC
    // (a Thai morning run is still yesterday in UTC), so syncs may reach one day past today.
    let latest_local_day = today + Days::new(1);
    let (from, to) = match kind {
        Kind::Incremental => {
            // One day of overlap: Garmin filters on local dates; receipts absorb the repeats.
            let from = from.or_else(|| {
                let Some(last) = last.as_deref() else {
                    return today.checked_sub_days(Days::new(FIRST_SYNC_DAYS - 1));
                };
                let last = NaiveDate::parse_from_str(last.get(..10)?, "%Y-%m-%d").ok()?;
                last.checked_sub_days(Days::new(1))
            });
            (from, to.unwrap_or(latest_local_day))
        }
        Kind::Backfill => (from, to.unwrap_or(today)),
    };
    let from = from.ok_or(SyncError::Invalid("A date range is required."))?;
    if from > to || to > latest_local_day || (to - from).num_days() > MAX_RANGE_DAYS {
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
) -> Result<Option<SyncJob>, sqlx::Error> {
    reap_stale(state, owner).await?;
    let job = sqlx::query(job_sql!("WHERE owner_id=$1 AND id=$2"))
        .bind(owner)
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .as_ref()
        .map(job_from_row);
    with_failures(state, job).await
}

pub async fn latest_job(state: &AppState, owner: &str) -> Result<Latest, sqlx::Error> {
    reap_stale(state, owner).await?;
    let job = sqlx::query(job_sql!(
        "WHERE owner_id=$1 ORDER BY created_at DESC, id DESC LIMIT 1"
    ))
    .bind(owner)
    .fetch_optional(&state.db)
    .await?
    .as_ref()
    .map(job_from_row);
    let job = with_failures(state, job).await?;
    let row = sqlx::query(
        "SELECT last_success_sync_at, \
         CASE WHEN last_mcp_sync_at + make_interval(secs => $2) > now() \
         THEN to_char((last_mcp_sync_at + make_interval(secs => $2)) AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS next_incremental_at \
         FROM garmin_connections WHERE owner_id=$1",
    )
    .bind(owner)
    .bind(INCREMENTAL_SYNC_INTERVAL_SECONDS)
    .fetch_optional(&state.db)
    .await?;
    Ok(Latest {
        job,
        last_success_sync_at: row.as_ref().and_then(|r| r.get("last_success_sync_at")),
        next_incremental_at: row.as_ref().and_then(|r| r.get("next_incremental_at")),
    })
}

async fn with_failures(
    state: &AppState,
    job: Option<SyncJob>,
) -> Result<Option<SyncJob>, sqlx::Error> {
    match job {
        Some(mut job) => {
            (job.failures, job.skipped) = reasons_of(state, job.id).await?;
            Ok(Some(job))
        }
        None => Ok(None),
    }
}

/// Whether the owner has a stored key that has not passed its expiry date (the MCP `sync_garmin` precondition).
pub async fn has_usable_key(state: &AppState, owner: &str) -> Result<bool, sqlx::Error> {
    let expires: Option<String> =
        sqlx::query_scalar("SELECT key_expires_on::text FROM garmin_connections WHERE owner_id=$1")
            .bind(owner)
            .fetch_optional(&state.db)
            .await?;
    Ok(expires.is_some_and(|expires| {
        NaiveDate::parse_from_str(&expires, "%Y-%m-%d")
            .map_or(true, |expires| expires >= Utc::now().date_naive())
    }))
}

/// A never-synced owner's first incremental sync covers this many days, today included.
const FIRST_SYNC_DAYS: u64 = 30;

/// Incremental syncs (MCP `sync_garmin` and the web) share one window: at most once per account in this many seconds.
const INCREMENTAL_SYNC_INTERVAL_SECONDS: f64 = 300.0;

/// Records an incremental sync (MCP or web; one shared window), or returns the seconds until the next one is allowed.
pub async fn claim_incremental_sync(
    state: &AppState,
    owner: &str,
) -> Result<Result<(), u64>, sqlx::Error> {
    let claimed = sqlx::query("UPDATE garmin_connections SET last_mcp_sync_at=now() WHERE owner_id=$1 AND (last_mcp_sync_at IS NULL OR last_mcp_sync_at <= now() - make_interval(secs => $2))")
        .bind(owner)
        .bind(INCREMENTAL_SYNC_INTERVAL_SECONDS)
        .execute(&state.db)
        .await?
        .rows_affected();
    if claimed == 1 {
        return Ok(Ok(()));
    }
    let left: Option<f64> = sqlx::query_scalar("SELECT EXTRACT(EPOCH FROM last_mcp_sync_at + make_interval(secs => $2) - now())::float8 FROM garmin_connections WHERE owner_id=$1")
        .bind(owner)
        .bind(INCREMENTAL_SYNC_INTERVAL_SECONDS)
        .fetch_optional(&state.db)
        .await?
        .flatten();
    Ok(Err(left.unwrap_or(1.0).ceil().max(1.0) as u64))
}

/// Polls a job until it leaves queued/running or `limit` passes; returns its latest state.
pub async fn wait_for_job(
    state: &AppState,
    owner: &str,
    id: Uuid,
    limit: Duration,
) -> Result<SyncJob, sqlx::Error> {
    let deadline = tokio::time::Instant::now() + limit;
    loop {
        let job = job_status(state, owner, id)
            .await?
            .ok_or(sqlx::Error::RowNotFound)?;
        if !job.state.is_active() || tokio::time::Instant::now() >= deadline {
            return Ok(job);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Why one Garmin activity counted as `failed`; the code is stored on its receipt and shown to the owner.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Failure {
    /// Garmin answered the file download with this non-2xx status.
    DownloadHttp(u16),
    DownloadTooLarge,
    DownloadReadFailed,
    DownloadEmpty,
    /// `import::stage` refused the file (its error code) or its worker died.
    Staging(&'static str),
    /// The global import slot stayed busy for the whole wait.
    ImportBusy,
    /// Admission or the import call itself failed, or the report named no cause.
    ImportFailed,
    /// The import report's own code for the failed item (INVALID_ZIP, a decode code, ...).
    Item(String),
}

impl Failure {
    fn code(&self) -> String {
        match self {
            Failure::DownloadHttp(status) => format!("DOWNLOAD_HTTP_{status}"),
            Failure::DownloadTooLarge => "DOWNLOAD_TOO_LARGE".into(),
            Failure::DownloadReadFailed => "DOWNLOAD_READ_FAILED".into(),
            Failure::DownloadEmpty => "DOWNLOAD_EMPTY".into(),
            Failure::Staging(code) => (*code).into(),
            Failure::ImportBusy => "IMPORT_BUSY".into(),
            Failure::ImportFailed => "IMPORT_FAILED".into(),
            Failure::Item(code) => code.clone(),
        }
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
            let cause = match sent {
                Ok(response) => {
                    let code = response.status();
                    if code == reqwest::StatusCode::UNAUTHORIZED {
                        if renewed {
                            tracing::warn!("garmin refused a renewed token");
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
                    code.canonical_reason().unwrap_or("server error")
                }
                Err(error) => garmin::transport_cause(&error),
            };
            if attempt >= MAX_RETRIES {
                return Err(garmin::unavailable(cause));
            }
            attempt += 1;
            tokio::time::sleep(wait).await;
        }
    }

    async fn json(&mut self, path: &str) -> Result<Vec<Value>, GarminError> {
        let response = self.get(path).await?;
        if !response.status().is_success() {
            return Err(garmin::unavailable(format_args!(
                "data request status {}",
                response.status().as_u16()
            )));
        }
        let bytes = garmin::read_capped(response, import::MAX_FILE_BYTES).await?;
        // The category only: serde's message can quote the response body.
        serde_json::from_slice(&bytes).map_err(|error| {
            garmin::unavailable(format_args!("unreadable response: {:?}", error.classify()))
        })
    }
}

async fn run_job(state: AppState, owner: String, id: Uuid, from: NaiveDate, to: NaiveDate) {
    let heartbeat = {
        let (state, owner) = (state.clone(), owner.clone());
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(HEARTBEAT_EVERY).await;
                if let Err(error) = sqlx::query("UPDATE garmin_sync_jobs SET heartbeat_at=now() WHERE id=$1 AND owner_id=$2 AND state='running'")
                    .bind(id)
                    .bind(&owner)
                    .execute(&state.db)
                    .await
                {
                    tracing::warn!(
                        job = %id,
                        cause = %garmin::database_cause(&error),
                        "garmin sync heartbeat failed"
                    );
                }
            }
        })
    };
    let started = db::created_at_now();
    let claimed = sqlx::query("UPDATE garmin_sync_jobs SET state='running', started_at=now(), heartbeat_at=now() WHERE id=$1 AND state='queued'")
        .bind(id)
        .execute(&state.db)
        .await
        .map(|r| r.rows_affected() == 1)
        .unwrap_or_else(|error| {
            tracing::error!(
                job = %id,
                cause = %garmin::database_cause(&error),
                "garmin sync job could not start"
            );
            false
        });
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
    result: Result<(), JobError>,
) {
    let (fatal, success) = match result {
        Ok(()) => (None, true),
        Err(error) => (Some(error.code()), false),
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
    if let Err(error) = &finished {
        tracing::error!(
            job = %id,
            cause = %garmin::database_cause(error),
            "garmin sync result could not be saved"
        );
    }
    if success
        && matches!(&finished, Ok(Some(row)) if JobState::parse(&row.get::<String, _>("state")) == JobState::Succeeded)
    {
        let _ =
            sqlx::query("UPDATE garmin_connections SET last_success_sync_at=$2 WHERE owner_id=$1")
                .bind(owner)
                .bind(started)
                .execute(&state.db)
                .await;
    }
}

/// Err carries the fixed code for `garmin_sync_jobs.error`.
async fn execute(
    state: &AppState,
    owner: &str,
    id: Uuid,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<(), JobError> {
    // Hidden: the owner id is the server's own formatted UUID, so the parse error adds nothing.
    let user: Uuid = owner.parse().map_err(|_error| JobError::Database)?;
    let kind: String = sqlx::query_scalar("SELECT kind FROM garmin_sync_jobs WHERE id=$1")
        .bind(id)
        .fetch_one(&state.db)
        .await?;
    let kind = Kind::parse(&kind);
    let fatal = |e: GarminError| JobError::from(&e);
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
            let type_key = activity["activityType"]["typeKey"].as_str();
            let is_running = type_key.is_some_and(|key| running.contains(key));
            let processed = process(&mut api, user, garmin_id, type_key, is_running)
                .await
                .map_err(fatal)?;
            record(state, owner, id, processed.outcome).await?;
            // Backfill and file uploads never get an Auto Shoe Usage.
            if let (Kind::Incremental, Outcome::Imported, Some(Some(run))) =
                (kind, processed.outcome, &processed.new_receipt)
            {
                let mut conn = state.db.acquire().await?;
                crate::shoe_auto::on_sync_import(&mut conn, owner, run).await?;
            }
            if let (Outcome::Failed, Some(reason)) = (processed.outcome, &processed.reason) {
                tracing::warn!(
                    garmin_activity_id = garmin_id,
                    reason = %reason,
                    "garmin activity failed to import"
                );
            }
            if let Some(run) = processed.new_receipt {
                let reason = processed.reason.as_deref().map(|reason| (id, reason));
                receipt(state, owner, garmin_id, processed.outcome, run, reason).await?;
            }
        }
    }
    Ok(())
}

/// What `process` decided for one Garmin activity.
struct Processed {
    outcome: Outcome,
    /// Some = store a receipt (inner = its run activity id); None = the receipt already exists.
    new_receipt: Option<Option<String>>,
    /// Why the activity was not imported: set for `Failed` and for a skip that stores a new receipt.
    reason: Option<String>,
}

impl Processed {
    fn receipt(outcome: Outcome, run: Option<String>) -> Self {
        Self {
            outcome,
            new_receipt: Some(run),
            reason: None,
        }
    }

    fn skipped(reason: String, run: Option<String>) -> Self {
        Self {
            reason: Some(reason),
            ..Self::receipt(Outcome::SkippedUnsupported, run)
        }
    }

    fn failed(failure: Failure) -> Self {
        Self {
            outcome: Outcome::Failed,
            new_receipt: Some(None),
            reason: Some(failure.code()),
        }
    }
}

async fn process(
    api: &mut Garmin<'_>,
    user: Uuid,
    garmin_id: i64,
    type_key: Option<&str>,
    is_running: bool,
) -> Result<Processed, GarminError> {
    let known: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT outcome, reason FROM garmin_activity_receipts WHERE owner_id=$1 AND garmin_activity_id=$2",
    )
    .bind(api.owner)
    .bind(garmin_id)
    .fetch_optional(&api.state.db)
    .await?;
    let existing = |outcome| Processed {
        outcome,
        new_receipt: None,
        reason: None,
    };
    match known
        .as_ref()
        .map(|(outcome, reason)| (outcome.as_str(), reason.as_deref()))
    {
        // Only a skip decided from the list is final; a content skip or a legacy row without a reason is retried.
        Some(("skipped_unsupported", Some(reason))) if reason.starts_with(NOT_RUNNING_TYPE) => {
            return Ok(existing(Outcome::SkippedUnsupported));
        }
        Some(("imported" | "duplicate", _)) => return Ok(existing(Outcome::Duplicate)),
        _ => {}
    }
    if !is_running {
        return Ok(Processed::skipped(
            format!("{NOT_RUNNING_TYPE}{}", type_key.unwrap_or("unknown")),
            None,
        ));
    }
    let response = api
        .get(&format!("/download-service/files/activity/{garmin_id}"))
        .await?;
    if !response.status().is_success() {
        return Ok(Processed::failed(Failure::DownloadHttp(
            response.status().as_u16(),
        )));
    }
    if response
        .content_length()
        .is_some_and(|n| n > import::MAX_FILE_BYTES as u64)
    {
        return Ok(Processed::failed(Failure::DownloadTooLarge));
    }
    let bytes = match garmin::read_capped(response, import::MAX_FILE_BYTES).await {
        Ok(bytes) => bytes,
        Err(_) => return Ok(Processed::failed(Failure::DownloadReadFailed)),
    };
    if bytes.is_empty() {
        return Ok(Processed::failed(Failure::DownloadEmpty));
    }
    let upload = import::Upload {
        name: format!("garmin-{garmin_id}.zip"),
        bytes,
    };
    let staged = match tokio::task::spawn_blocking(move || import::stage(vec![upload])).await {
        Ok(Ok(staged)) => staged,
        Ok(Err(error)) => return Ok(Processed::failed(Failure::Staging(error.code()))),
        Err(error) => {
            tracing::error!(
                garmin_activity_id = garmin_id,
                panicked = error.is_panic(),
                "garmin file staging worker failed"
            );
            return Ok(Processed::failed(Failure::Staging("STAGING_FAILED")));
        }
    };
    let report = match import_with_admission(api.state, user, staged).await {
        Ok(report) => report,
        Err(failure) => return Ok(Processed::failed(failure)),
    };
    let count = |key: &str| report["counts"][key].as_u64().unwrap_or(0);
    let items = report["items"].as_array();
    let run = items
        .and_then(|items| items.iter().find_map(|i| i["activityId"].as_str()))
        .map(str::to_owned);
    if count("imported") > 0 {
        return Ok(Processed::receipt(Outcome::Imported, run));
    }
    if count("duplicate") > 0 {
        return Ok(Processed::receipt(Outcome::Duplicate, run));
    }
    // The import's own per-item code (INVALID_ZIP, UNSUPPORTED_*, a decode error, ...) is the reason.
    let reason_of = |status: &str| {
        items
            .and_then(|items| {
                items
                    .iter()
                    .find(|i| i["status"] == status)
                    .and_then(|i| i["reason"].as_str())
            })
            .map(str::to_owned)
    };
    if count("unsupported") > 0 {
        let reason = reason_of("unsupported").unwrap_or_else(|| "UNSUPPORTED".into());
        tracing::warn!(
            garmin_activity_id = garmin_id,
            reason = %reason,
            "garmin activity skipped as unsupported"
        );
        return Ok(Processed::skipped(reason, run));
    }
    let reason = reason_of("failed");
    Ok(Processed {
        outcome: Outcome::Failed,
        new_receipt: Some(run),
        reason: Some(reason.map_or(Failure::ImportFailed, Failure::Item).code()),
    })
}

/// Waits out other imports (the staging slot is global).
async fn import_with_admission(
    state: &AppState,
    user: Uuid,
    staged: Vec<import::InputItem>,
) -> Result<Value, Failure> {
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
                    ingest::ImportOrigin::GarminSync,
                )
                .await
                .map_err(|error| {
                    tracing::warn!(code = error.code(), "garmin import call failed");
                    Failure::ImportFailed
                });
            }
            Err(error) if error.code() == "IMPORT_BUSY" => {
                tokio::time::sleep(Duration::from_secs(1)).await
            }
            Err(error) => {
                tracing::warn!(code = error.code(), "garmin import admission failed");
                return Err(Failure::ImportFailed);
            }
        }
    }
    Err(Failure::ImportBusy)
}

/// Bumps the job counters; zero rows means the lease was reaped, so the worker stops.
async fn record(state: &AppState, owner: &str, id: Uuid, outcome: Outcome) -> Result<(), JobError> {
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
    .await?;
    if updated.rows_affected() == 0 {
        return Err(JobError::Interrupted);
    }
    Ok(())
}

async fn receipt(
    state: &AppState,
    owner: &str,
    garmin_id: i64,
    outcome: Outcome,
    run: Option<String>,
    reason: Option<(Uuid, &str)>,
) -> Result<(), JobError> {
    sqlx::query(
        "INSERT INTO garmin_activity_receipts(owner_id,garmin_activity_id,outcome,run_activity_id,reason_job_id,reason) VALUES($1,$2,$3,$4,$5,$6) \
         ON CONFLICT (owner_id,garmin_activity_id) DO UPDATE SET outcome=$3, run_activity_id=$4, reason_job_id=$5, reason=$6",
    )
    .bind(owner)
    .bind(garmin_id)
    .bind(outcome.as_str())
    .bind(run)
    .bind(reason.map(|(job, _)| job))
    .bind(reason.map(|(_, reason)| reason))
    .execute(&state.db)
    .await?;
    Ok(())
}

/// The job's failed and skipped activities, each with the reason its receipt recorded.
async fn reasons_of(
    state: &AppState,
    id: Uuid,
) -> Result<(Vec<JobFailure>, Vec<JobFailure>), sqlx::Error> {
    let rows = sqlx::query(
        "SELECT garmin_activity_id, outcome, reason FROM garmin_activity_receipts \
         WHERE reason_job_id=$1 AND outcome IN ('failed','skipped_unsupported') ORDER BY garmin_activity_id",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let (mut failures, mut skipped) = (Vec::new(), Vec::new());
    for row in &rows {
        let entry = JobFailure {
            garmin_activity_id: row.get("garmin_activity_id"),
            reason: row.get("reason"),
        };
        if row.get::<String, _>("outcome") == "failed" {
            failures.push(entry);
        } else {
            skipped.push(entry);
        }
    }
    Ok((failures, skipped))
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

    /// Failure codes the sync itself produces must be listed in the web's reason-codes.json (exact or by prefix).
    #[test]
    fn own_failure_and_skip_codes_are_listed() {
        let list: serde_json::Value =
            serde_json::from_str(include_str!("../../web/src/lib/reason-codes.json")).unwrap();
        let has = |key: &str, hit: &dyn Fn(&str) -> bool| {
            list[key]
                .as_array()
                .unwrap()
                .iter()
                .any(|v| hit(v.as_str().unwrap()))
        };
        for failure in [
            Failure::DownloadHttp(403),
            Failure::DownloadTooLarge,
            Failure::DownloadReadFailed,
            Failure::DownloadEmpty,
            Failure::Staging("STAGING_FAILED"),
            Failure::ImportBusy,
            Failure::ImportFailed,
        ] {
            let code = failure.code();
            assert!(
                has("codes", &|c| c == code) || has("prefixes", &|p| code.starts_with(p)),
                "{code} is not listed"
            );
        }
        let skip = format!("{NOT_RUNNING_TYPE}cycling");
        assert!(
            has("prefixes", &|p| skip.starts_with(p)),
            "{skip} needs a listed prefix"
        );
    }
}
